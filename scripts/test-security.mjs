#!/usr/bin/env node
/**
 * Security regression test for the private backend.
 *
 * Starts its own backend on a throwaway port and DATA_DIR (never the dev or
 * production data), then checks every issue fixed in the 2026-11-22 review:
 * path traversal on the static/file routes, upload key/filename traversal,
 * unauthenticated uploads, cross-account upload prefixes, non-image uploads,
 * backup parameter injection (including the recursive-delete path), token
 * kind confusion, the fixed-code password reset, the mock third-party login,
 * session invalidation on password change, request size limits and the SSRF
 * guard.
 *
 *   node scripts/test-security.mjs
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 18000 + Math.floor(Math.random() * 1500);
const B = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "inf-sec-"));
const CANARY = path.join(DATA, "canary.txt");
fs.writeFileSync(CANARY, "must-never-be-served-or-deleted");

let failed = 0;
let passed = 0;
function check(name, cond, detail) {
  if (cond) { passed += 1; console.log(`  ok   ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${detail !== undefined ? ` -> ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); }
}
const md5 = (s) => crypto.createHash("md5").update(s).digest("hex");
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001" +
  "e221bc330000000049454e44ae426082", "hex");

/** Raw request: the path is sent exactly as given (fetch would normalise it). */
function rawGet(pathname, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: PORT, path: pathname, method: "GET", headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}
async function api(method, pathname, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const r = await fetch(B + pathname, { method, headers, body: payload });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not json */ }
  return { status: r.status, json, text, headers: r.headers };
}
function multipart(fields, file) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  if (file) fd.append("file", new Blob([file.data], { type: file.type || "application/octet-stream" }), file.name);
  return fd;
}
async function register(email, password = "secret-pass-1") {
  const r = await api("POST", "/v2/user/register", { body: { email, password: md5(password) } });
  if (!r.json || r.json.code !== 0) throw new Error(`register ${email} failed: ${r.text}`);
  return r.json.data;
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

const server = spawn(process.execPath, ["server.js"], {
  cwd: path.join(ROOT, "backend"),
  env: Object.assign({}, process.env, {
    PORT: String(PORT), HOST: "127.0.0.1", DATA_DIR: DATA,
    PUBLIC_BASE_URL: B, WALLPAPER_UPSTREAM: "off", MAX_UPLOAD_MB: "1", MAX_BODY_MB: "1",
    ALLOW_REGISTER: "", MOCK_OAUTH: "", TRUST_PROXY: "",
    // What a deployed server does (on loopback the default is "open"); the
    // policy itself is covered by test-upload.mjs.
    ANON_UPLOAD: "extension", EXTENSION_KEY: "", ANON_UPLOAD_QUOTA_MB: "", ANON_UPLOAD_MAX_KB: "",
  }),
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => { serverLog += d; });
server.stderr.on("data", (d) => { serverLog += d; });

async function main() {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${B}/health`)).ok) break; } catch (e) { /* not up yet */ }
    await sleep(100);
  }

  console.log("== path traversal on read routes ==");
  for (const p of [
    "/files/..%2Fbackend.db", "/files/..%2F..%2Fpackage.json", "/files/uploads%2F..%2F..%2Fbackend.db",
    "/files/x%2F..%2Fsync%2Fu%2Fauto%2F1%2Fsite.json", "/files/%2E%2E/backend.db", "/files/..%5Cbackend.db",
    "/files/canary.txt", "/files/%00", "/files/%E0%A4%A",
    "/assets/..%2Fpackage.json", "/assets/..%2Fdata%2Fbackend.db", "/assets/..%2F..%2FREADME.md",
    "/assets/bing/..%2F..%2Fpackage.json",
    "/cdn/..%2F..%2Fconfig.json", "/cdn/..%2F..%2Fsrc%2Froutes.js", "/cdn/..%2Fplaceholder.png%00.js",
    "/favicon/..%2F..%2Fbackend.db.png", "/favicon/example.com%2F..%2F..%2Fx.png",
  ]) {
    const r = await rawGet(p);
    const body = r.body.toString("latin1");
    const leaked = body.startsWith("SQLite format") || body.includes("must-never-be-served") ||
      body.includes('"publicBaseUrl"') || body.includes("infinity-pro-tab-backend") || body.includes("use strict");
    check(`no leak via ${p} (HTTP ${r.status})`, !leaked, body.slice(0, 60));
  }
  const okAsset = await rawGet("/assets/placeholder.png");
  check("legitimate asset still served", okAsset.status === 200 && okAsset.headers["x-content-type-options"] === "nosniff");

  console.log("== accounts ==");
  const alice = await register(`alice-${PORT}@test.local`);
  const bob = await register(`bob-${PORT}@test.local`);
  check("register returns a session", !!alice.token && !!alice.refreshToken && !!alice.user.uid);
  const dupe = await api("POST", "/v2/user/register", { body: { email: `ALICE-${PORT}@test.local`, password: md5("x-pass-123") } });
  check("e-mail uniqueness ignores case", dupe.json.code === 4002, dupe.json);

  console.log("== unauthenticated uploads ==");
  const anonWp = await api("POST", "/v2/upload_wallpaper", { form: multipart({}, { name: "a.png", data: PNG }) });
  check("upload_wallpaper requires a session", anonWp.json && anonWp.json.code === 3010, anonWp.text.slice(0, 80));
  const anonTok = await api("GET", "/v2/upload/token?type=custom-icon");
  check("no upload token without a session or this server's extension", anonTok.json.code === 4012 && !anonTok.json.data, anonTok.json);
  const anonNote = await api("GET", "/v2/upload/public_private_token?type=infinity-notes-img");
  check("note-image and wallpaper-library tokens require a session", anonNote.json.code === 3010);
  const anonOss = await api("POST", "/oss-upload", { form: multipart({ token: "x.y", key: "uploads/custom-icon/a.png" }, { name: "a.png", data: PNG }) });
  check("oss-upload rejects a forged token", anonOss.status === 403);

  console.log("== upload keys, prefixes and content ==");
  const tokA = (await api("GET", "/v2/upload/token?type=custom-icon", { token: alice.token })).json.data;
  const tokB = (await api("GET", "/v2/upload/token?type=custom-icon", { token: bob.token })).json.data;
  check("upload prefix is scoped to the account", tokA.prefix === `uploads/custom-icon/${alice.user.uid}/` && tokA.prefix !== tokB.prefix, tokA.prefix);
  const badType = await api("GET", "/v2/upload/token?type=..%2F..%2Fsync", { token: alice.token });
  check("upload type cannot carry a path", badType.json.code === 4000, badType.json);
  const up = await api("POST", "/oss-upload", { form: multipart({ token: tokA.token, key: `${tokA.prefix}icon-1.png` }, { name: "icon-1.png", data: PNG }) });
  check("image upload accepted", up.status === 200 && up.json.url === `${B}/files/${tokA.prefix}icon-1.png`, up.text);
  const got = await rawGet(new URL(up.json.url).pathname);
  check("uploaded icon is served as an image with nosniff + sandbox",
    got.status === 200 && got.headers["content-type"] === "image/png" &&
    got.headers["x-content-type-options"] === "nosniff" && /sandbox/.test(got.headers["content-security-policy"] || ""),
    got.headers);
  for (const key of [
    `${tokA.prefix}../../../../canary.txt`, `${tokA.prefix}../${bob.user.uid}/x.png`,
    `${tokB.prefix}steal.png`, `uploads/custom-icon/${alice.user.uid}`, "../canary.txt", "/etc/passwd",
    `${tokA.prefix}.htaccess`, `${tokA.prefix}a/../../b.png`, `${tokA.prefix}`, `sync/${alice.user.uid}/auto/1/site.json`,
  ]) {
    const r = await api("POST", "/oss-upload", { form: multipart({ token: tokA.token, key }, { name: "x.png", data: PNG }) });
    check(`key rejected: ${key.replace(alice.user.uid, "<alice>").replace(bob.user.uid, "<bob>")}`, r.status === 403, `${r.status} ${r.text.slice(0, 80)}`);
  }
  const html = await api("POST", "/oss-upload", { form: multipart({ token: tokA.token, key: `${tokA.prefix}x.png` }, { name: "x.png", data: Buffer.from("<html><script>alert(1)</script></html>"), type: "image/png" }) });
  check("non-image upload rejected (415)", html.status === 415, `${html.status} ${html.text.slice(0, 80)}`);
  const svg = await api("POST", "/oss-upload", { form: multipart({ token: tokA.token, key: `${tokA.prefix}x.svg` }, { name: "x.svg", data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), type: "image/svg+xml" }) });
  check("svg upload rejected (415)", svg.status === 415);
  const big = await api("POST", "/oss-upload", { form: multipart({ token: tokA.token, key: `${tokA.prefix}big.png` }, { name: "big.png", data: Buffer.concat([PNG, Buffer.alloc(1024 * 1024 + 4096)]) }) }).catch((e) => ({ status: 0, text: String(e) }));
  check("oversized upload refused", big.status === 413 || big.status === 0, big.status);
  const noFile = await api("POST", "/oss-upload", { form: multipart({ token: tokA.token, key: `${tokA.prefix}nofile.png` }) });
  check("upload without a file part rejected", noFile.status === 400);
  check("canary untouched by upload attempts", fs.readFileSync(CANARY, "utf8") === "must-never-be-served-or-deleted");

  console.log("== avatar ==");
  const av = await api("POST", "/v2/upload/avatar", { token: alice.token, form: multipart({}, { name: "../../../../evil.png", data: PNG }) });
  check("avatar stored under the account with a server-chosen name",
    av.json.code === 0 && new RegExp(`/files/avatars/${alice.user.uid}/\\d+\\.png$`).test(av.json.data.url), av.text);
  const avBad = await api("POST", "/v2/upload/avatar", { token: alice.token, form: multipart({}, { name: "a.png", data: Buffer.from("<html></html>") }) });
  check("non-image avatar rejected", avBad.json.code === 4015, avBad.json);

  console.log("== sync parameters ==");
  const st = await api("GET", "/v2/sync/token?type=auto&keys=site,setting", { token: alice.token });
  check("sync token issued", st.json.code === 0 && st.json.data.length === 2, st.json);
  for (const qs of ["type=..%2F..&keys=site", "type=auto&keys=..%2F..%2Fx", "type=evil&keys=site", "type=auto&keys="]) {
    const r = await api("GET", `/v2/sync/token?${qs}`, { token: alice.token });
    check(`sync token rejects ${qs}`, r.json.code === 4000, r.json);
  }
  const ts = st.json.data[0].timestamp;
  for (const item of st.json.data) {
    const r = await api("POST", "/oss-upload", { form: multipart({ token: item.token, key: item.url }, { name: `${item.key}.json`, data: Buffer.from(JSON.stringify({ k: item.key })), type: "application/json" }) });
    check(`backup file ${item.key} uploaded`, r.status === 200, r.text);
  }
  const crossKey = await api("POST", "/oss-upload", { form: multipart({ token: st.json.data[0].token, key: st.json.data[1].url }, { name: "x.json", data: Buffer.from("{}") }) });
  check("backup token is bound to its exact key", crossKey.status === 403);
  // The pre-fix server stored record_time verbatim and later rm -rf'd
  // sync/<uid>/<type>/<record_time>: "../../../.." walked out of the data dir.
  for (const rt of ["../../../..", "../../../../..", "1/../../..", "", -5, 1.5, "zzz"]) {
    const r = await api("POST", "/v2/sync/done", { token: alice.token, body: { type: "auto", keys: ["site"], record_time: rt } });
    check(`sync done rejects record_time ${JSON.stringify(rt)}`, r.json.code === 4000, r.json);
  }
  const badType2 = await api("POST", "/v2/sync/done", { token: alice.token, body: { type: "../..", keys: ["site"], record_time: ts } });
  check("sync done rejects a path as type", badType2.json.code === 4000);
  const done = await api("POST", "/v2/sync/done", { token: alice.token, body: { type: "auto", keys: ["site", "setting", "../../x"], record_time: ts } });
  check("sync done accepts the real upload", done.json.code === 0 && done.json.meta.length === 1, done.json);
  const dl = await api("GET", "/v2/sync/download_url?id=latest&type=auto", { token: alice.token });
  check("download urls only for valid keys", dl.json.code === 0 && dl.json.data.length === 2 && dl.json.data.every((d) => /^(site|setting)$/.test(d.fileKey)), dl.json);
  const signed = new URL(dl.json.data[0].url);
  const okFile = await rawGet(signed.pathname + signed.search);
  check("signed backup download works", okFile.status === 200 && okFile.body.toString().includes('"k"'));
  const noSig = await rawGet(signed.pathname);
  check("backup download without signature refused", noSig.status === 403);
  const otherKey = await rawGet(signed.pathname.replace("site.json", "setting.json") + signed.search);
  check("signature is bound to one file", otherKey.status === 403);
  const bobDl = await api("GET", `/v2/sync/download_url?id=${ts}&type=auto`, { token: bob.token });
  check("another account cannot mint download urls for the backup", bobDl.json.code === 4004, bobDl.json);
  // Token kind confusion: a file-read signature must not work as an upload token.
  const sig = signed.searchParams.get("sig");
  const confuse = await api("POST", "/oss-upload", { form: multipart({ token: sig, key: `files/sync/${alice.user.uid}/auto/${ts}/site.json` }, { name: "x.json", data: Buffer.from("{}") }) });
  check("a file signature is not an upload token", confuse.status === 403, `${confuse.status} ${confuse.text.slice(0, 60)}`);
  check("data dir intact after backup tests", fs.existsSync(CANARY) && fs.existsSync(path.join(DATA, "backend.db")));

  console.log("== password reset ==");
  const victimEmail = `alice-${PORT}@test.local`;
  const fixed = await api("POST", "/v2/user/reset_password", { body: { email: victimEmail, code: "123456", password: md5("attacker-pass") } });
  check("fixed code 123456 no longer resets a password", fixed.json.code === 4001, fixed.json);
  const fixedStep = await api("POST", "/v2/user/forget_password", { body: { email: victimEmail, code: "123456" } });
  check("fixed code refused at the confirm step", fixedStep.json.code === 4001);
  const stillOld = await api("POST", "/v2/user/login", { body: { email: victimEmail, password: md5("secret-pass-1") } });
  check("victim password unchanged", stillOld.json.code === 0);
  // Real flow: captcha -> one-time code in the server log -> reset.
  const cap = (await api("GET", "/v2/verify/get_token_img")).json.data;
  check("captcha response never contains the code", cap.code === undefined && !!cap.token);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path.join(DATA, "backend.db"), { readOnly: true });
  const capCode = db.prepare("SELECT code FROM captchas WHERE token = ?").get(cap.token).code;
  const send = await api("POST", "/v2/get_code2", { body: { email: victimEmail, code: capCode, token: cap.token } });
  check("send-code response carries no code", send.json.code === 0 && send.json.data.code === undefined, send.json);
  await sleep(150);
  const m = /\[reset-code\] password reset code for email:[^:]+: (\d{6})/.exec(serverLog);
  check("one-time code reached the server log only", !!m);
  const stored = db.prepare("SELECT code_hash FROM verify_codes WHERE purpose = 'reset'").get();
  check("only a hash of the code is stored", !!stored && !!m && !stored.code_hash.includes(m[1]));
  const wrong = await api("POST", "/v2/user/reset_password", { body: { email: victimEmail, code: "000000", password: md5("attacker-pass") } });
  check("wrong one-time code refused", wrong.json.code === 4001);
  const otherAccount = await api("POST", "/v2/user/reset_password", { body: { email: `bob-${PORT}@test.local`, code: m ? m[1] : "", password: md5("attacker-pass") } });
  check("code is bound to its account", otherAccount.json.code === 4001);
  const confirm = await api("POST", "/v2/user/forget_password", { body: { email: victimEmail, code: m ? m[1] : "" } });
  check("confirm step accepts the real code without consuming it", confirm.json.code === 0, confirm.json);
  const reset = await api("POST", "/v2/user/reset_password", { body: { email: victimEmail, code: m ? m[1] : "", password: md5("new-pass-2") } });
  check("reset with the real code returns a session", reset.json.code === 0 && !!reset.json.data.token && reset.json.data.user.uid === alice.user.uid, reset.json);
  const replay = await api("POST", "/v2/user/reset_password", { body: { email: victimEmail, code: m ? m[1] : "", password: md5("again-pass-3") } });
  check("one-time code cannot be replayed", replay.json.code === 4001);
  const oldSession = await api("GET", "/v2/user/get_user_profile", { token: alice.token });
  check("sessions from before the reset are dead", oldSession.json.code === 3010, oldSession.json);
  const oldRefresh = await api("POST", "/v2/refresh_token", { body: { refresh_token: alice.refreshToken } });
  check("refresh tokens from before the reset are dead", oldRefresh.json.code === 3010);
  const newSession = await api("GET", "/v2/user/get_user_profile", { token: reset.json.data.token });
  check("the session returned by reset works", newSession.json.code === 0);
  // Brute force: five wrong guesses burn the code.
  const cap2 = (await api("GET", "/v2/verify/get_token_img")).json.data;
  const cap2Code = db.prepare("SELECT code FROM captchas WHERE token = ?").get(cap2.token).code;
  const before = serverLog.length;
  await api("POST", "/v2/get_code2", { body: { email: `bob-${PORT}@test.local`, code: cap2Code, token: cap2.token } });
  await sleep(150);
  const m2 = /\[reset-code\] password reset code for email:[^:]+: (\d{6})/.exec(serverLog.slice(before));
  for (let i = 0; i < 5; i++) await api("POST", "/v2/user/forget_password", { body: { email: `bob-${PORT}@test.local`, code: "999999" === (m2 && m2[1]) ? "111111" : "999999" } });
  const burned = await api("POST", "/v2/user/reset_password", { body: { email: `bob-${PORT}@test.local`, code: m2 ? m2[1] : "", password: md5("x-pass-456") } });
  check("code is void after five wrong attempts", burned.json.code === 4001, burned.json);
  db.close();

  console.log("== password change ==");
  const carol = await register(`carol-${PORT}@test.local`, "carol-pass-1");
  const second = (await api("POST", "/v2/user/login", { body: { email: `carol-${PORT}@test.local`, password: md5("carol-pass-1") } })).json.data;
  const change = await api("POST", `/v2/user/modify_password/${carol.user.uid}`, { token: carol.token, body: { originPassword: md5("carol-pass-1"), newPassword: md5("carol-pass-2") } });
  check("modify_password returns the new session the page stores",
    change.json.code === 0 && !!change.json.data.token && !!change.json.data.refreshToken && change.json.data.user.uid === carol.user.uid, change.json);
  check("the other device is signed out", (await api("GET", "/v2/check_token", { token: second.token })).json.code === 3010);
  check("the changing device stays signed in", (await api("GET", "/v2/check_token", { token: change.json.data.token })).json.code === 0);

  console.log("== mock third-party login ==");
  const mock = await api("GET", "/v2/mock-oauth-token?channel=google");
  check("mock oauth hands out no session", mock.json.code === 4004 && !mock.json.data, mock.json);
  const mockUid = await api("POST", "/v2/user/login_uid", { body: { email: "mock-google@mock.local", mockToken: "x.y" } });
  check("login_uid disabled", mockUid.json.code === 4004);

  console.log("== account data ==");
  const bindDup = await api("POST", "/v2/bind/email", { token: bob.token, body: { email: `carol-${PORT}@test.local` } });
  check("cannot bind another account's e-mail", bindDup.json.code === 4002, bindDup.json);
  const proto = await api("POST", "/v2/bind/__proto__", { token: bob.token, body: { access_code: "x" } });
  check("unknown bind provider refused", proto.json.code === 4004);
  const jsAvatar = await api("POST", `/v2/user/update_profile/${bob.user.uid}`, { token: bob.token, body: { avatar: "javascript:alert(1)" } });
  check("avatar must be an http(s) url", jsAvatar.json.code === 4000);
  const bobFiles = path.join(DATA, "uploads", "uploads", "custom-icon", bob.user.uid);
  await api("POST", "/oss-upload", { form: multipart({ token: tokB.token, key: `${tokB.prefix}icon-b.png` }, { name: "icon-b.png", data: PNG }) });
  check("bob has an uploaded file", fs.existsSync(path.join(bobFiles, "icon-b.png")));
  await api("POST", `/v2/user/delete/${bob.user.uid}`, { token: bob.token });
  check("deleting an account removes its files", !fs.existsSync(bobFiles));
  check("a deleted account's token stops working", (await api("GET", "/v2/check_token", { token: bob.token })).json.code === 3010);

  console.log("== ssrf guard ==");
  for (const u of ["http://127.0.0.1:" + PORT + "/ssrf-probe-direct", "http://localhost:" + PORT + "/ssrf-probe-name",
    "http://localtest.me:" + PORT + "/ssrf-probe-dns", "http://[::1]:" + PORT + "/ssrf-probe-v6", "http://[::1]/", "http://169.254.169.254/latest/meta-data/", "http://192.168.1.1/", "http://localhost/", "http://2130706433/", "http://[::ffff:127.0.0.1]/", "file:///etc/passwd", "http://user:pw@example.com/"]) {
    const r = await api("GET", `/v2/icon/title?url=${encodeURIComponent(u)}`);
    let host = u;
    try { host = new URL(u).hostname; } catch (e) { /* keep raw */ }
    check(`no fetch of ${u}`, r.json.code === 0 && (r.json.data.title === host || r.json.data.title === u.slice(0, 200)), r.json.data);
  }
  await sleep(100);
  check("no probe request ever reached a loopback listener",
    !/ssrf-probe/.test(fs.readFileSync(path.join(DATA, "access.log"), "utf8").replace(/\/v2\/icon\/title\?[^\n]*/g, "")));
  for (const h of ["127.0.0.1", "localhost", "192.168.0.1:8080", "evil.com/../../x", "a b", "[::1]"]) {
    const r = await api("GET", `/v2/icon/get_icon_urls?host=${encodeURIComponent(h)}`);
    check(`icon lookup refuses host ${JSON.stringify(h)}`, r.json.code === 0 && r.json.data.length === 0, r.json.data);
  }

  console.log("== request limits ==");
  const hugeJson = await api("POST", "/v2/user/login", { body: { email: "x@y.z", password: "a".repeat(1024 * 1024 + 2048) } }).catch(() => ({ status: 413 }));
  check("oversized json body refused", hugeJson.status === 413);
  const nullBody = await fetch(`${B}/v2/user/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "null" });
  check("a JSON null body does not crash the handler", nullBody.status === 200);
  const logFile = fs.readFileSync(path.join(DATA, "access.log"), "utf8");
  check("access log masks signatures and tokens", !logFile.includes(sig) && !logFile.includes(cap.token) && /sig=\*\*\*/.test(logFile));
  check("server still healthy", (await fetch(`${B}/health`)).ok);
  check("no handler crashed", !/handler error/.test(serverLog), serverLog.split("\n").filter((l) => /handler error|Error:/.test(l)).slice(0, 3));
}

main().catch((e) => { failed += 1; console.error("test crashed:", e); })
  .finally(() => {
    server.kill();
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) { /* best effort */ }
    console.log(`\nsecurity: ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  });
