#!/usr/bin/env node
/**
 * Icon images uploaded without an account.
 *
 * Signed-out users can use a local image as an icon, but only from the
 * extension this server hands out: the package carries a key, the server
 * asks for it, and whatever is stored that way is bounded. Signed-in
 * uploads go to the account's own space as before.
 *
 * Starts its own backends on throwaway ports and DATA_DIRs (never the dev
 * or production data), one per configuration, and checks:
 *   - which mode a server ends up in (deployed, loopback, explicit, bad)
 *   - "extension": who gets a token, what a token may write, the limits
 *     per address and in total, and that the totals survive a restart
 *   - what an upload is answered with: the note editor reads the key
 *   - the key inside the downloaded package, and replacing it
 *   - "off" and "open"
 *
 *   node scripts/test-upload.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BACKEND = path.join(ROOT, "backend");
const KEY = "test-extension-key-0123456789";
const SECRET = crypto.randomBytes(24).toString("hex"); // tokens stay valid across the restarts below
const ICON_TYPES = ["custom-icon", "search-engine-custom", "search-engnie-add"];

let failed = 0;
let passed = 0;
function check(name, cond, detail) {
  if (cond) { passed += 1; console.log(`  ok   ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${detail !== undefined ? ` -> ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const md5 = (s) => crypto.createHash("md5").update(s).digest("hex");
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001" +
  "e221bc330000000049454e44ae426082", "hex");
/** A file the server recognises as a PNG, exactly `bytes` long. */
const png = (bytes) => Buffer.concat([PNG, Buffer.alloc(Math.max(0, bytes - PNG.length))]);

const dirs = [];
function dataDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "inf-upload-"));
  dirs.push(d);
  return d;
}
const baseEnv = (extra) => Object.assign({}, process.env, {
  HOST: "127.0.0.1", WALLPAPER_UPSTREAM: "off", ALLOW_REGISTER: "", MOCK_OAUTH: "", TRUST_PROXY: "",
  JWT_SECRET: SECRET, ANON_UPLOAD: "", ANON_UPLOAD_QUOTA_MB: "", ANON_UPLOAD_MAX_KB: "", EXTENSION_KEY: "",
  PUBLIC_BASE_URL: "",
}, extra);

/** One backend; `env` on top of the defaults. */
async function start(env, data = dataDir()) {
  const port = 18600 + Math.floor(Math.random() * 1200);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: BACKEND, stdio: ["ignore", "pipe", "pipe"],
    env: baseEnv(Object.assign({ PORT: String(port), DATA_DIR: data, PUBLIC_BASE_URL: base }, env)),
  });
  const s = { base, data, log: "", child };
  child.stdout.on("data", (d) => { s.log += d; });
  child.stderr.on("data", (d) => { s.log += d; });
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch (e) { /* not up yet */ }
    await sleep(100);
  }
  s.stop = () => new Promise((resolve) => { child.once("exit", resolve); child.kill(); });
  s.get = async (pathname, headers = {}) => {
    const r = await fetch(base + pathname, { headers });
    return r.json();
  };
  s.token = (type, headers) => s.get(`/v2/upload/token?type=${type}`, headers);
  s.upload = async (token, key, data, name = "icon.png", type = "image/png") => {
    const fd = new FormData();
    fd.append("token", token);
    fd.append("key", key);
    fd.append("file", new Blob([data], { type }), name);
    const r = await fetch(`${base}/oss-upload`, { method: "POST", body: fd });
    let json = null;
    try { json = await r.json(); } catch (e) { /* not json */ }
    return { status: r.status, json };
  };
  s.register = async (email) => {
    const r = await fetch(`${base}/v2/user/register`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: md5("secret-pass-1") }),
    }).then((x) => x.json());
    if (r.code !== 0) throw new Error(`register failed: ${JSON.stringify(r)}`);
    return r.data;
  };
  return s;
}
/** What a server with this environment would do, without starting one. */
function resolved(env) {
  const r = spawnSync(process.execPath, ["-e",
    "const {cfg}=require('./src/config');console.log(JSON.stringify({mode:cfg.anonUpload,problems:cfg.problems}))"],
  { cwd: BACKEND, encoding: "utf8", env: baseEnv(Object.assign({ DATA_DIR: dataDir() }, env)) });
  try { return JSON.parse(r.stdout); } catch (e) { return { error: r.stderr || r.stdout }; }
}
const withKey = { "x-extension-key": KEY };

async function main() {
  console.log("== which mode a server runs in ==");
  check("a server on loopback accepts any client (the extension is loaded from rebuild/, which has no key)",
    resolved({}).mode === "open", resolved({}));
  check("a deployed server accepts its own extension only",
    resolved({ HOST: "0.0.0.0", PUBLIC_BASE_URL: "http://192.168.1.20:17841" }).mode === "extension");
  check("...also when it is published on a loopback address (Docker on one machine)",
    resolved({ HOST: "0.0.0.0", PUBLIC_BASE_URL: "http://127.0.0.1:17841" }).mode === "extension");
  check("ANON_UPLOAD overrides the default, in both directions",
    resolved({ ANON_UPLOAD: "extension" }).mode === "extension" &&
    resolved({ HOST: "0.0.0.0", PUBLIC_BASE_URL: "http://192.168.1.20:17841", ANON_UPLOAD: "open" }).mode === "open");
  check("the usual spellings of 'no' switch it off",
    ["off", "false", "0", "no", "OFF"].every((v) => resolved({ ANON_UPLOAD: v }).mode === "off"));
  const typo = resolved({ ANON_UPLOAD: "extention" });
  check("a misspelled mode is reported, not guessed", typo.problems.length === 1 && /ANON_UPLOAD/.test(typo.problems[0]), typo);
  const weak = resolved({ EXTENSION_KEY: "short" });
  check("a key that is too short is reported", weak.problems.length === 1 && /EXTENSION_KEY/.test(weak.problems[0]), weak);
  const refused = spawnSync(process.execPath, ["server.js"], {
    cwd: BACKEND, encoding: "utf8", timeout: 15000,
    env: baseEnv({ PORT: "18599", DATA_DIR: dataDir(), ANON_UPLOAD: "extention" }),
  });
  check("the server refuses to start with such a setting", refused.status === 1 && /FATAL: ANON_UPLOAD/.test(refused.stderr), refused.stderr.slice(0, 200));

  console.log("== extension mode: who gets a token ==");
  const data = dataDir();
  let s = await start({ ANON_UPLOAD: "extension", EXTENSION_KEY: KEY, ANON_UPLOAD_QUOTA_MB: "1", ANON_UPLOAD_MAX_KB: "300" }, data);
  check("startup log names the mode", /icon images without an account: only from this server's extension package/.test(s.log), s.log.slice(-300));
  check("...and never the key", !s.log.includes(KEY));
  const none = await s.token("custom-icon");
  check("no key: refused with a message, not with 'token expired'", none.code === 4012 && !none.data && /扩展/.test(none.message), none);
  check("a wrong key is refused", (await s.token("custom-icon", { "x-extension-key": `${KEY}x` })).code === 4012);
  check("a malformed key is refused", (await s.token("custom-icon", { "x-extension-key": "../../x" })).code === 4012 &&
    (await s.token("custom-icon", { "x-extension-key": "" })).code === 4012);
  const t1 = await s.token("custom-icon", withKey);
  check("the extension's key gets a token for its own bucket",
    t1.code === 0 && /^uploads\/custom-icon\/_anon\/[a-f0-9]{16}\/$/.test(t1.data.prefix) &&
    t1.data.host === `${s.base}/oss-upload` && t1.data.expires === 3600 && !!t1.data.token, t1);
  const t2 = await s.token("custom-icon", withKey);
  check("every token has a bucket of its own", t2.code === 0 && t2.data.prefix !== t1.data.prefix);
  for (const type of ICON_TYPES.slice(1)) {
    const r = await s.token(type, withKey);
    check(`icon type ${type} is served`, r.code === 0 && r.data.prefix.startsWith(`uploads/${type}/_anon/`), r);
  }
  for (const type of ["infinity-notes-img", "custom-wallpaper-library", "default", "avatar"]) {
    check(`${type} needs an account, key or not`, (await s.token(type, withKey)).code === 4011);
  }
  check("a type cannot carry a path", (await s.token("..%2F..%2Fsync", withKey)).code === 4000);
  check("the other token endpoint always needs a session",
    (await s.get("/v2/upload/public_private_token?type=infinity-notes-img", withKey)).code === 3010);

  console.log("== extension mode: what a token may write ==");
  const up = await s.upload(t1.data.token, `${t1.data.prefix}icon-1.png`, PNG);
  check("an image is stored and its address returned",
    up.status === 200 && up.json.url === `${s.base}/files/${t1.data.prefix}icon-1.png`, up);
  const served = await fetch(up.json.url);
  check("...and served as an image that cannot run script",
    served.status === 200 && served.headers.get("content-type") === "image/png" &&
    served.headers.get("x-content-type-options") === "nosniff" && /sandbox/.test(served.headers.get("content-security-policy") || ""));
  check("a stored image is never replaced", (await s.upload(t1.data.token, `${t1.data.prefix}icon-1.png`, PNG)).status === 409);
  check("something that is not an image is refused",
    (await s.upload(t1.data.token, `${t1.data.prefix}x.png`, Buffer.from("<html><script>alert(1)</script></html>"))).status === 415 &&
    (await s.upload(t1.data.token, `${t1.data.prefix}x.svg`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "x.svg", "image/svg+xml")).status === 415);
  const big = await s.upload(t1.data.token, `${t1.data.prefix}big.png`, png(301 * 1024));
  check("an image over the size limit is refused, with the limit in the message",
    big.status === 413 && big.json.code === 4016 && /300 KB/.test(big.json.error), big);
  const alice = await s.register(`upload-a-${Date.now()}@example.com`);
  const other = t2.data.prefix;
  for (const [label, key] of [
    ["another token's bucket", `${other}x.png`],
    ["a folder inside its own bucket", `${t1.data.prefix}deep/x.png`],
    ["the bucket itself", t1.data.prefix.slice(0, -1)],
    ["an account's directory", `uploads/custom-icon/${alice.user.uid}/x.png`],
    ["another upload type", t1.data.prefix.replace("custom-icon", "search-engine-custom") + "x.png"],
    ["a path out of the bucket", `${t1.data.prefix}../../../../canary.png`],
    ["a hidden file", `${t1.data.prefix}.htaccess`],
    ["a backup", `sync/${alice.user.uid}/auto/1/site.json`],
  ]) {
    const r = await s.upload(t1.data.token, key, PNG);
    check(`a token cannot write to ${label}`, r.status === 403, `${r.status}`);
  }

  console.log("== extension mode: signed-in uploads are untouched ==");
  const auth = { Authorization: `Bearer ${alice.token}` };
  const mine = await s.token("custom-icon", auth);
  check("a session gets the account's own directory, no key needed",
    mine.code === 0 && mine.data.prefix === `uploads/custom-icon/${alice.user.uid}/`, mine);
  check("...for the other types as well", (await s.token("infinity-notes-img", auth)).code === 0);
  check("a session that does not verify is 'token expired' (the client refreshes it), not treated as signed out",
    (await s.token("custom-icon", Object.assign({ Authorization: "Bearer not.a.token" }, withKey))).code === 3010);
  check("an account token cannot write into the shared space",
    (await s.upload(mine.data.token, `${t2.data.prefix}x.png`, PNG)).status === 403);
  const big2 = await s.upload(mine.data.token, `${mine.data.prefix}big.png`, png(400 * 1024));
  check("the size limit applies to images without an account only", big2.status === 200, big2);

  console.log("== what an upload is answered with ==");
  // The note editor puts the picture into the note first, uploads it, and
  // then looks for it by the third segment of the key in the answer.
  const noteToken = await s.get("/v2/upload/public_private_token?type=infinity-notes-img", auth);
  check("a note image gets a token for the account's own directory",
    noteToken.code === 0 && noteToken.data.prefix === `uploads/infinity-notes-img/${alice.user.uid}/`, noteToken);
  const note = await s.upload(noteToken.data.token, `${noteToken.data.prefix}note-abc123.png`, PNG, "note-abc123.png");
  check("a note image is stored there, and that is the address the note is given",
    note.status === 200 && note.json.url === `${s.base}/files/${noteToken.data.prefix}note-abc123.png` &&
    fs.existsSync(path.join(s.data, "uploads", noteToken.data.prefix, "note-abc123.png")) && (await fetch(note.json.url)).status === 200, note);
  check("...its key has the file name as third segment, where the note editor looks for the picture it sent",
    note.status === 200 && note.json.key === `infinity-notes-img/${alice.user.uid}/note-abc123.png` &&
    note.json.key.split("/")[2] === "note-abc123.png", note.json);
  const libToken = await s.get("/v2/upload/public_private_token?type=custom-wallpaper-library", auth);
  const lib = await s.upload(libToken.data.token, `${libToken.data.prefix}__wp_library__x/item-1.png`, PNG);
  const icon2 = await s.upload(mine.data.token, `${mine.data.prefix}icon-2.png`, PNG);
  check("every other upload is answered with the key it is stored under (the wallpaper library keeps it)",
    up.json.key === `${t1.data.prefix}icon-1.png` && icon2.status === 200 && icon2.json.key === `${mine.data.prefix}icon-2.png` &&
    lib.status === 200 && lib.json.key === `${libToken.data.prefix}__wp_library__x/item-1.png`,
    { anon: up.json, icon: icon2.json, library: lib.json });

  console.log("== extension mode: everything stored this way is bounded ==");
  // Quota 1 MB. Stored so far: one 70-byte image.
  const fill = await s.token("custom-icon", withKey);
  let stored = PNG.length;
  for (let i = 0; i < 3; i++) {
    const r = await s.upload(fill.data.token, `${fill.data.prefix}f${i}.png`, png(300 * 1024));
    if (r.status === 200) stored += 300 * 1024;
  }
  check("images are accepted while there is room", stored === PNG.length + 900 * 1024);
  const over = await s.upload(fill.data.token, `${fill.data.prefix}over.png`, png(200 * 1024));
  check("an image that would exceed the total is refused", over.status === 413 && over.json.code === 4014 && /登录/.test(over.json.error), over);
  const last = 1024 * 1024 - stored;
  check("...one that fits exactly is accepted", (await s.upload(fill.data.token, `${fill.data.prefix}last.png`, png(last))).status === 200);
  const full = await s.token("custom-icon", withKey);
  check("once the space is full no token is handed out", full.code === 4014 && /登录/.test(full.message), full);
  check("a full shared space does not stop signed-in uploads",
    (await s.token("custom-icon", auth)).code === 0 &&
    (await s.upload(mine.data.token, `${mine.data.prefix}after.png`, PNG)).status === 200);
  check("the server log says the space is full", /images stored without an account: .*100% of ANON_UPLOAD_QUOTA_MB=1/.test(s.log), s.log.slice(-400));
  await s.stop();
  s = await start({ ANON_UPLOAD: "extension", EXTENSION_KEY: KEY, ANON_UPLOAD_QUOTA_MB: "1", ANON_UPLOAD_MAX_KB: "300" }, data);
  check("the total is still known after a restart", (await s.token("custom-icon", withKey)).code === 4014);
  await s.stop();
  s = await start({ ANON_UPLOAD: "extension", EXTENSION_KEY: KEY, ANON_UPLOAD_QUOTA_MB: "2" }, data);
  check("raising ANON_UPLOAD_QUOTA_MB makes room again", (await s.token("custom-icon", withKey)).code === 0);
  await s.stop();

  console.log("== extension mode: limits per client address ==");
  s = await start({ ANON_UPLOAD: "extension", EXTENSION_KEY: KEY });
  const bob = await s.register(`upload-b-${Date.now()}@example.com`);
  let granted = 0;
  let firstRefusal = null;
  let anyToken = null;
  for (let i = 0; i < 32; i++) {
    const r = await s.token("custom-icon", withKey);
    if (r.code === 0) { granted += 1; anyToken = r.data; } else if (!firstRefusal) firstRefusal = r;
  }
  check("30 tokens per ten minutes and address, then 'too many requests'",
    granted === 30 && firstRefusal && firstRefusal.code === 4029, { granted, firstRefusal });
  check("requests without the key do not use up that budget",
    (await s.token("custom-icon")).code === 4012 && (await s.token("custom-icon", { "x-extension-key": `${KEY}x` })).code === 4012);
  check("signed-in requests have their own budget", (await s.token("custom-icon", { Authorization: `Bearer ${bob.token}` })).code === 0);
  let accepted = 0;
  let firstBusy = null;
  for (let i = 0; i < 62; i++) {
    const r = await s.upload(anyToken.token, `${anyToken.prefix}n${i}.png`, PNG);
    if (r.status === 200) accepted += 1; else if (!firstBusy) firstBusy = r;
  }
  check("60 images per ten minutes and address, then HTTP 429 (never a 200 the client would read as a result)",
    accepted === 60 && firstBusy && firstBusy.status === 429 && firstBusy.json.code === 4029, { accepted, firstBusy });

  console.log("== the key inside the extension package ==");
  const unzip = (zip, name) => spawnSync("unzip", ["-p", zip, name], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout || "";
  const download = async (srv, file) => {
    const r = await fetch(`${srv.base}/extension/download`);
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    return r.headers.get("content-disposition") || "";
  };
  const zip1 = path.join(s.data, "ext-1.zip");
  const name1 = await download(s, zip1);
  const helper = unzip(zip1, "private-sites.js");
  check("the package carries this server's key in the helper script",
    helper.split(`var EXTENSION_KEY = "${KEY}";`).length === 2 && !helper.includes("%%IP_EXTENSION_KEY%%"));
  check("...and nowhere else", ["manifest.json", "newtab/newtab.js", "serviceworker.js", "README.txt"].every((f) => !unzip(zip1, f).includes(KEY)));
  check("rebuild/ and the web edition have no key",
    fs.readFileSync(path.join(ROOT, "rebuild", "private-sites.js"), "utf8").includes('var EXTENSION_KEY = "%%IP_EXTENSION_KEY%%";') &&
    fs.readFileSync(path.join(ROOT, "web", "private-sites.js"), "utf8").includes('var EXTENSION_KEY = "%%IP_EXTENSION_KEY%%";'));
  const web = await fetch(`${s.base}/private-sites.js`).then((r) => r.text());
  check("the web edition served by this server has none either", web.includes("%%IP_EXTENSION_KEY%%") && !web.includes(KEY));
  await s.stop();

  // No EXTENSION_KEY: the server makes one up and keeps it.
  const gen = dataDir();
  s = await start({ ANON_UPLOAD: "extension" }, gen);
  const zipA = path.join(gen, "a.zip");
  const nameA = await download(s, zipA);
  const keyA = (/var EXTENSION_KEY = "([A-Za-z0-9_-]{16,128})";/.exec(unzip(zipA, "private-sites.js")) || [])[1];
  check("without EXTENSION_KEY a key is generated", !!keyA && keyA !== KEY && keyA.length >= 24, keyA ? "generated" : "missing");
  check("...and accepted", (await s.token("custom-icon", { "x-extension-key": keyA })).code === 0);
  await s.stop();
  s = await start({ ANON_UPLOAD: "extension" }, gen);
  check("...and the same after a restart (packages already installed keep working)",
    (await s.token("custom-icon", { "x-extension-key": keyA })).code === 0);
  const rotate = spawnSync(process.execPath, ["scripts/extension-key.mjs", "--rotate"],
    { cwd: BACKEND, encoding: "utf8", env: baseEnv({ DATA_DIR: gen, PUBLIC_BASE_URL: s.base, ANON_UPLOAD: "extension" }) });
  check("extension-key.mjs --rotate replaces the key without printing it",
    rotate.status === 0 && /extension key replaced/.test(rotate.stdout) && !rotate.stdout.includes(keyA), rotate.stdout + rotate.stderr);
  check("the running server stops accepting the old key", (await s.token("custom-icon", { "x-extension-key": keyA })).code === 4012);
  const zipB = path.join(gen, "b.zip");
  const nameB = await download(s, zipB);
  const keyB = (/var EXTENSION_KEY = "([A-Za-z0-9_-]{16,128})";/.exec(unzip(zipB, "private-sites.js")) || [])[1];
  check("the next download is a new package with the new key",
    !!keyB && keyB !== keyA && nameB !== nameA && (await s.token("custom-icon", { "x-extension-key": keyB })).code === 0, { nameA, nameB });
  const status = spawnSync(process.execPath, ["scripts/extension-key.mjs"],
    { cwd: BACKEND, encoding: "utf8", env: baseEnv({ DATA_DIR: gen, PUBLIC_BASE_URL: s.base, ANON_UPLOAD: "extension" }) });
  check("extension-key.mjs reports mode and usage, not the key",
    status.status === 0 && /only from this server's extension package/.test(status.stdout) && /stored without an account/.test(status.stdout) &&
    !status.stdout.includes(keyB), status.stdout + status.stderr);
  const pinned = spawnSync(process.execPath, ["scripts/extension-key.mjs", "--rotate"],
    { cwd: BACKEND, encoding: "utf8", env: baseEnv({ DATA_DIR: gen, PUBLIC_BASE_URL: s.base, EXTENSION_KEY: KEY }) });
  check("a key pinned by EXTENSION_KEY is not rotated behind the operator's back", pinned.status === 1 && /EXTENSION_KEY/.test(pinned.stderr));
  await s.stop();
  check("the first package was named after its own key too", /infinity-personal-extension-.*\.zip/.test(name1));

  console.log("== off ==");
  const offData = dataDir();
  s = await start({ ANON_UPLOAD: "open" }, offData);
  const early = await s.token("custom-icon");
  await s.stop();
  s = await start({ ANON_UPLOAD: "off", EXTENSION_KEY: KEY }, offData);
  check("startup log says uploads need an account", /icon images without an account: off/.test(s.log));
  check("no token without a session, key or not",
    (await s.token("custom-icon")).code === 4011 && (await s.token("custom-icon", withKey)).code === 4011);
  check("a token handed out before the switch is no longer honoured",
    early.code === 0 && (await s.upload(early.data.token, `${early.data.prefix}late.png`, PNG)).status === 403);
  const carol = await s.register(`upload-c-${Date.now()}@example.com`);
  const hers = await s.token("custom-icon", { Authorization: `Bearer ${carol.token}` });
  check("signed-in uploads work as before",
    hers.code === 0 && (await s.upload(hers.data.token, `${hers.data.prefix}icon.png`, PNG)).status === 200);
  await s.stop();

  console.log("== open (the loopback default) ==");
  s = await start({});
  check("startup log says any client", /icon images without an account: from any client/.test(s.log), s.log.slice(-300));
  const open = await s.token("custom-icon");
  check("a token without a key", open.code === 0 && /^uploads\/custom-icon\/_anon\//.test(open.data.prefix), open);
  check("a key, right or wrong, changes nothing", (await s.token("custom-icon", { "x-extension-key": "whatever-key-0123456789" })).code === 0);
  check("the image limits are the same", (await s.upload(open.data.token, `${open.data.prefix}x.png`, Buffer.from("not an image"))).status === 415 &&
    (await s.upload(open.data.token, `${open.data.prefix}ok.png`, PNG)).status === 200);
  check("types that need an account still do", (await s.token("infinity-notes-img")).code === 4011);
  await s.stop();

  console.log("== signed-in wallpaper library deletion: quota cleanup, reference safety & cross-user guard ==");
  // Audit repro: tight UPLOAD_QUOTA_MB (~1572 bytes) with 1090-byte valid PNGs.
  s = await start({ UPLOAD_QUOTA_MB: "0.0015" });
  const postJson = async (pathname, body, headers = {}) => {
    const r = await fetch(s.base + pathname, {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json" }, headers),
      body: JSON.stringify(body),
    });
    return r.json();
  };
  const doBackup = async (headers, payloadMap, type = "auto") => {
    const keys = Object.keys(payloadMap);
    const tok = await s.get(`/v2/sync/token?type=${type}&keys=${keys.join(",")}`, headers);
    if (tok.code !== 0) throw new Error(`sync/token failed: ${JSON.stringify(tok)}`);
    const recordTime = tok.data[0].timestamp;
    for (const item of tok.data) {
      const fd = new FormData();
      fd.append("token", item.token);
      fd.append("key", item.url);
      fd.append("file", new Blob([JSON.stringify(payloadMap[item.key])], { type: "application/json" }), `${item.key}.json`);
      const ur = await fetch(item.host, { method: "POST", body: fd });
      if (!ur.ok) throw new Error(`sync upload failed: HTTP ${ur.status}`);
    }
    const done = await postJson("/v2/sync/done", { type, record_time: recordTime, keys }, headers);
    if (done.code !== 0) throw new Error(`sync/done failed: ${JSON.stringify(done)}`);
    return String(recordTime);
  };

  const wpUser = await s.register(`wp-quota-a-${Date.now()}@example.com`);
  const wpAuth = { Authorization: `Bearer ${wpUser.token}` };
  const wpTok = await s.get("/v2/upload/public_private_token?type=custom-wallpaper-library", wpAuth);
  check("wallpaper library token granted", wpTok.code === 0 && wpTok.data.prefix === `uploads/custom-wallpaper-library/${wpUser.user.uid}/`, wpTok);

  // Upload #1 (1090 bytes) -> 200; upload #2 (1090 bytes) -> 413 over quota.
  const img1Key = `${wpTok.data.prefix}__wp_library__A/item-1.png`;
  const img1 = await s.upload(wpTok.data.token, img1Key, png(1090), "item-1.png");
  check("first 1090-byte wallpaper upload succeeds", img1.status === 200 && (await fetch(img1.json.url)).status === 200, img1);
  const libCreate = await postJson("/v2/create_wallpaper_library", {
    libraryId: "__wp_library__A",
    libraryName: "Library A",
    wallpapers: [{ id: "__wp_library_item__1", key: img1.json.key, url: img1.json.url, libraryId: "__wp_library__A" }],
  }, wpAuth);
  check("wallpaper library A created with item 1", libCreate.code === 0, libCreate);

  const img2Key = `${wpTok.data.prefix}__wp_library__A/item-2.png`;
  const blocked1 = await s.upload(wpTok.data.token, img2Key, png(1090), "item-2.png");
  check("second same-size upload hits 413 quota limit", blocked1.status === 413 && blocked1.json.code === 4013, blocked1);

  // Remove single item -> old file immediately 404 AND same-size upload immediately 200 (no 60s wait!).
  const rmItem = await postJson("/v2/remove_wallpaper_library_item", {
    libraryId: "__wp_library__A",
    libraryItemId: "__wp_library_item__1",
    ext: "png",
  }, wpAuth);
  check("remove_wallpaper_library_item succeeds", rmItem.code === 0, rmItem);
  check("removed item file is immediately gone (404)", (await fetch(img1.json.url)).status === 404);
  const img2 = await s.upload(wpTok.data.token, img2Key, png(1090), "item-2.png");
  check("same-size upload immediately succeeds after removing item (usageCache invalidated)", img2.status === 200, img2);

  // Attach img2 to Library A, verify 413 on img3, then remove whole Library A -> 404 & immediate 200!
  await postJson("/v2/add_images_to_library", {
    libraryId: "__wp_library__A",
    wallpapers: [{ id: "__wp_library_item__2", key: img2.json.key, url: img2.json.url, libraryId: "__wp_library__A" }],
  }, wpAuth);
  const img3Key = `${wpTok.data.prefix}__wp_library__A/item-3.png`;
  check("third same-size upload hits 413 while img2 is in Library A", (await s.upload(wpTok.data.token, img3Key, png(1090), "item-3.png")).status === 413);
  const rmLib = await postJson("/v2/remove_wallpaper_library", { libraryId: "__wp_library__A" }, wpAuth);
  check("remove_wallpaper_library succeeds", rmLib.code === 0, rmLib);
  check("removed library image is immediately gone (404)", (await fetch(img2.json.url)).status === 404);
  const img3 = await s.upload(wpTok.data.token, img3Key, png(1090), "item-3.png");
  check("same-size upload immediately succeeds after removing whole library", img3.status === 200, img3);

  // Reference safety 1: image referenced in Library B1 + Library B2 survives removing B1, freed after removing B2.
  await postJson("/v2/create_wallpaper_library", {
    libraryId: "__wp_library__B1",
    libraryName: "Lib B1",
    wallpapers: [{ id: "__wp_library_item__3a", key: img3.json.key, url: img3.json.url, libraryId: "__wp_library__B1" }],
  }, wpAuth);
  await postJson("/v2/create_wallpaper_library", {
    libraryId: "__wp_library__B2",
    libraryName: "Lib B2",
    wallpapers: [{ id: "__wp_library_item__3b", key: img3.json.key, url: img3.json.url, libraryId: "__wp_library__B2" }],
  }, wpAuth);
  await postJson("/v2/remove_wallpaper_library", { libraryId: "__wp_library__B1" }, wpAuth);
  check("file still referenced in Library B2 survives deleting Library B1 (200)", (await fetch(img3.json.url)).status === 200);
  await postJson("/v2/remove_wallpaper_library", { libraryId: "__wp_library__B2" }, wpAuth);
  check("file is deleted once removed from all libraries (404)", (await fetch(img3.json.url)).status === 404);

  // Reference safety 2: image referenced in me.avatar survives library deletion, freed when avatar changes.
  const imgAvKey = `${wpTok.data.prefix}__wp_library__AV/av.png`;
  const imgAv = await s.upload(wpTok.data.token, imgAvKey, png(1090), "av.png");
  check("avatar-ref test upload succeeds", imgAv.status === 200, imgAv);
  await postJson("/v2/create_wallpaper_library", {
    libraryId: "__wp_library__AV",
    libraryName: "Lib AV",
    wallpapers: [{ id: "__wp_library_item__av", key: imgAv.json.key, url: imgAv.json.url, libraryId: "__wp_library__AV" }],
  }, wpAuth);
  await postJson(`/v2/user/update_profile/${wpUser.user.uid}`, { avatar: imgAv.json.url }, wpAuth);
  await postJson("/v2/remove_wallpaper_library", { libraryId: "__wp_library__AV" }, wpAuth);
  check("file referenced by me.avatar survives library deletion (200)", (await fetch(imgAv.json.url)).status === 200);
  await postJson(`/v2/user/update_profile/${wpUser.user.uid}`, { avatar: "" }, wpAuth);
  check("deferred file is reclaimed once me.avatar no longer references it (404)", (await fetch(imgAv.json.url)).status === 404);

  // Reference safety 3: image referenced in a retained backup snapshot survives library deletion,
  // then is reclaimed once pruneBackups removes that snapshot (without touching brand-new unattached uploads).
  const imgBkKey = `${wpTok.data.prefix}__wp_library__BK/bk.png`;
  const imgBk = await s.upload(wpTok.data.token, imgBkKey, png(1090), "bk.png");
  const unattachedKey = `${wpTok.data.prefix}__wp_library__FRESH/new.png`;
  const unattached = await s.upload(wpTok.data.token, unattachedKey, png(200), "new.png");
  check("backup-ref and brand-new unattached uploads succeed", imgBk.status === 200 && unattached.status === 200, { imgBk, unattached });
  await postJson("/v2/create_wallpaper_library", {
    libraryId: "__wp_library__BK",
    libraryName: "Lib BK",
    wallpapers: [{ id: "__wp_library_item__bk", key: imgBk.json.key, url: imgBk.json.url, libraryId: "__wp_library__BK" }],
  }, wpAuth);
  await doBackup(wpAuth, { wallpaper: { url: imgBk.json.url, rawUrl: imgBk.json.url } });
  await postJson("/v2/remove_wallpaper_library", { libraryId: "__wp_library__BK" }, wpAuth);
  check("file referenced in retained backup snapshot survives library deletion (200)", (await fetch(imgBk.json.url)).status === 200);
  // Push 3 newer auto backups without imgBk so pruneBackups removes the old snapshot.
  await doBackup(wpAuth, { wallpaper: { url: "https://example.invalid/clean-1.jpg" } });
  await doBackup(wpAuth, { wallpaper: { url: "https://example.invalid/clean-2.jpg" } });
  await doBackup(wpAuth, { wallpaper: { url: "https://example.invalid/clean-3.jpg" } });
  check("deferred file is reclaimed after pruneBackups drops the snapshot referencing it (404)", (await fetch(imgBk.json.url)).status === 404);
  check("brand-new unattached upload is never touched by backup-prune reclaim (200)", (await fetch(unattached.json.url)).status === 200);
  const imgAfterReclaim = await s.upload(wpTok.data.token, `${wpTok.data.prefix}__wp_library__BK/after.png`, png(1090), "after.png");
  check("quota is immediately available again after backup-prune reclaim", imgAfterReclaim.status === 200, imgAfterReclaim);

  // Cross-user security: User A putting User B's file URL/key in User A's library & deleting it MUST NOT delete User B's file.
  const wpUserB = await s.register(`wp-quota-b-${Date.now()}@example.com`);
  const wpAuthB = { Authorization: `Bearer ${wpUserB.token}` };
  const wpTokB = await s.get("/v2/upload/public_private_token?type=custom-wallpaper-library", wpAuthB);
  const bobImg = await s.upload(wpTokB.data.token, `${wpTokB.data.prefix}__wp_library__BOB/bob.png`, png(1090), "bob.png");
  check("User B uploads own wallpaper image", bobImg.status === 200 && (await fetch(bobImg.json.url)).status === 200, bobImg);
  await postJson("/v2/create_wallpaper_library", {
    libraryId: "__wp_library__EVIL",
    libraryName: "Cross User Attempt",
    wallpapers: [{ id: "__wp_library_item__steal", key: bobImg.json.key, url: bobImg.json.url, libraryId: "__wp_library__EVIL" }],
  }, wpAuth);
  await postJson("/v2/remove_wallpaper_library_item", {
    libraryId: "__wp_library__EVIL",
    libraryItemId: "__wp_library_item__steal",
    ext: "png",
  }, wpAuth);
  check("User B's file survives User A's remove_wallpaper_library_item (200)", (await fetch(bobImg.json.url)).status === 200);
  await postJson("/v2/create_wallpaper_library", {
    libraryId: "__wp_library__EVIL2",
    libraryName: "Cross User Attempt 2",
    wallpapers: [{ id: "__wp_library_item__steal2", key: bobImg.json.key, url: bobImg.json.url, libraryId: "__wp_library__EVIL2" }],
  }, wpAuth);
  await postJson("/v2/remove_wallpaper_library", { libraryId: "__wp_library__EVIL2" }, wpAuth);
  check("User B's file survives User A's remove_wallpaper_library (200)", (await fetch(bobImg.json.url)).status === 200);

  const stageBackup = async (headers, payloadMap, type = "auto") => {
    const keys = Object.keys(payloadMap);
    const tok = await s.get(`/v2/sync/token?type=${type}&keys=${keys.join(",")}`, headers);
    if (tok.code !== 0) throw new Error(`sync/token failed: ${JSON.stringify(tok)}`);
    const recordTime = tok.data[0].timestamp;
    for (const item of tok.data) {
      const fd = new FormData();
      fd.append("token", item.token);
      fd.append("key", item.url);
      fd.append("file", new Blob([JSON.stringify(payloadMap[item.key])], { type: "application/json" }), `${item.key}.json`);
      const ur = await fetch(item.host, { method: "POST", body: fd });
      if (!ur.ok) throw new Error(`sync upload failed: HTTP ${ur.status}`);
    }
    return { recordTime, keys, type };
  };
  const commitBackup = async (headers, staged) => {
    const done = await postJson("/v2/sync/done", { type: staged.type, record_time: staged.recordTime, keys: staged.keys }, headers);
    if (done.code !== 0) throw new Error(`sync/done failed: ${JSON.stringify(done)}`);
    return String(staged.recordTime);
  };

  // Reference safety 4 (Finding #5): in-flight unconfirmed backup protects image before /v2/sync/done commits.
  const wpUserInf = await s.register(`wp-inflight-${Date.now()}@example.com`);
  const wpAuthInf = { Authorization: `Bearer ${wpUserInf.token}` };
  const wpTokInf = await s.get("/v2/upload/public_private_token?type=custom-wallpaper-library", wpAuthInf);
  const infImg = await s.upload(wpTokInf.data.token, `${wpTokInf.data.prefix}__wp_library__INF/inf.png`, png(1090), "inf.png");
  check("in-flight test upload succeeds", infImg.status === 200, infImg);
  await postJson("/v2/create_wallpaper_library", {
    libraryId: "__wp_library__INF",
    libraryName: "Lib INF",
    wallpapers: [{ id: "__wp_library_item__inf", key: infImg.json.key, url: infImg.json.url, libraryId: "__wp_library__INF" }],
  }, wpAuthInf);
  const stagedInf = await stageBackup(wpAuthInf, { wallpaper: { url: infImg.json.url, rawUrl: infImg.json.url } });
  await postJson("/v2/remove_wallpaper_library", { libraryId: "__wp_library__INF" }, wpAuthInf);
  await commitBackup(wpAuthInf, stagedInf);
  check("file referenced by in-flight unconfirmed backup survives library deletion (200)", (await fetch(infImg.json.url)).status === 200);
  check("quota stays held while committed in-flight backup still references image (413)",
    (await s.upload(wpTokInf.data.token, `${wpTokInf.data.prefix}__wp_library__INF/rep.png`, png(1090), "rep.png")).status === 413);
  await doBackup(wpAuthInf, { wallpaper: { url: "https://example.invalid/inf-clean-1.jpg" } });
  await doBackup(wpAuthInf, { wallpaper: { url: "https://example.invalid/inf-clean-2.jpg" } });
  await doBackup(wpAuthInf, { wallpaper: { url: "https://example.invalid/inf-clean-3.jpg" } });
  check("in-flight-protected file is reclaimed once 3 newer backups prune it (404)", (await fetch(infImg.json.url)).status === 404);
  check("quota freed after pruning previously in-flight backup (200)",
    (await s.upload(wpTokInf.data.token, `${wpTokInf.data.prefix}__wp_library__INF/after.png`, png(1090), "after.png")).status === 200);

  if (typeof process.getuid === "function" && process.getuid() !== 0) {
    // Reference safety 5 (Finding #5): unreadable backup file fails closed (defers delete instead of breaking backup).
    const wpUserUnr = await s.register(`wp-unreadable-${Date.now()}@example.com`);
    const wpAuthUnr = { Authorization: `Bearer ${wpUserUnr.token}` };
    const wpTokUnr = await s.get("/v2/upload/public_private_token?type=custom-wallpaper-library", wpAuthUnr);
    const unrImg = await s.upload(wpTokUnr.data.token, `${wpTokUnr.data.prefix}__wp_library__UNR/unr.png`, png(1090), "unr.png");
    check("unreadable-backup test upload succeeds", unrImg.status === 200, unrImg);
    await postJson("/v2/create_wallpaper_library", {
      libraryId: "__wp_library__UNR",
      libraryName: "Lib UNR",
      wallpapers: [{ id: "__wp_library_item__unr", key: unrImg.json.key, url: unrImg.json.url, libraryId: "__wp_library__UNR" }],
    }, wpAuthUnr);
    const unrRecId = await doBackup(wpAuthUnr, { wallpaper: { url: unrImg.json.url, rawUrl: unrImg.json.url } });
    const unrSnapFile = path.join(s.data, "uploads", "sync", wpUserUnr.user.uid, "auto", unrRecId, "wallpaper.json");
    const origSnapMode = fs.statSync(unrSnapFile).mode & 0o777;
    try {
      fs.chmodSync(unrSnapFile, 0o000);
      await postJson("/v2/remove_wallpaper_library", { libraryId: "__wp_library__UNR" }, wpAuthUnr);
    } finally {
      fs.chmodSync(unrSnapFile, origSnapMode);
    }
    check("file survives library deletion when backup snapshot is temporarily unreadable (200)", (await fetch(unrImg.json.url)).status === 200);
    check("quota stays held while deferred unreadable backup still references image (413)",
      (await s.upload(wpTokUnr.data.token, `${wpTokUnr.data.prefix}__wp_library__UNR/rep.png`, png(1090), "rep.png")).status === 413);
    await doBackup(wpAuthUnr, { wallpaper: { url: "https://example.invalid/unr-clean-1.jpg" } });
    await doBackup(wpAuthUnr, { wallpaper: { url: "https://example.invalid/unr-clean-2.jpg" } });
    await doBackup(wpAuthUnr, { wallpaper: { url: "https://example.invalid/unr-clean-3.jpg" } });
    check("deferred file from unreadable backup is reclaimed once pruned (404)", (await fetch(unrImg.json.url)).status === 404);
    check("quota freed after pruning previously unreadable backup (200)",
      (await s.upload(wpTokUnr.data.token, `${wpTokUnr.data.prefix}__wp_library__UNR/after.png`, png(1090), "after.png")).status === 200);

    // Reference safety 6 (Finding #5): transient unlink_error stays queued and retries on regular /v2/sync/done.
    const wpUserRet = await s.register(`wp-retry-${Date.now()}@example.com`);
    const wpAuthRet = { Authorization: `Bearer ${wpUserRet.token}` };
    const wpTokRet = await s.get("/v2/upload/public_private_token?type=custom-wallpaper-library", wpAuthRet);
    const retImg = await s.upload(wpTokRet.data.token, `${wpTokRet.data.prefix}__wp_library__RET/ret.png`, png(1090), "ret.png");
    check("unlink-retry test upload succeeds", retImg.status === 200, retImg);
    await postJson("/v2/create_wallpaper_library", {
      libraryId: "__wp_library__RET",
      libraryName: "Lib RET",
      wallpapers: [{ id: "__wp_library_item__ret", key: retImg.json.key, url: retImg.json.url, libraryId: "__wp_library__RET" }],
    }, wpAuthRet);
    const retDir = path.dirname(path.join(s.data, "uploads", retImg.json.key));
    const origRetMode = fs.statSync(retDir).mode & 0o777;
    try {
      fs.chmodSync(retDir, 0o500);
      await postJson("/v2/remove_wallpaper_library", { libraryId: "__wp_library__RET" }, wpAuthRet);
    } finally {
      fs.chmodSync(retDir, origRetMode);
    }
    check("file remains on disk right after transient unlink EACCES (200)", (await fetch(retImg.json.url)).status === 200);
    // A single regular backup (without pruning 3 snapshots) must trigger pending reclaim.
    await doBackup(wpAuthRet, { wallpaper: { url: "https://example.invalid/ret-regular.jpg" } });
    check("transient unlink_error file is reclaimed on next regular /v2/sync/done (404)", (await fetch(retImg.json.url)).status === 404);
    check("quota is immediately freed after unlink_error retry succeeds (200)",
      (await s.upload(wpTokRet.data.token, `${wpTokRet.data.prefix}__wp_library__RET/again.png`, png(1090), "again.png")).status === 200);
  }
  // Finding #8: POST /v2/upload/discard — immediate quota reclaim for canceled note images,
  // fail-closed backup reference protection, and cross-user isolation.
  console.log("== POST /v2/upload/discard: canceled note image quota reclaim, backup ref guard & isolation ==");
  const unauthDiscard = await postJson("/v2/upload/discard", { key: "infinity-notes-img/nobody/x.png" });
  check("unauthenticated POST /v2/upload/discard is rejected (3010)", unauthDiscard.code === 3010, unauthDiscard);

  const noteUserA = await s.register(`note-discard-a-${Date.now()}@example.com`);
  const noteAuthA = { Authorization: `Bearer ${noteUserA.token}` };
  const noteTokA = await s.get("/v2/upload/public_private_token?type=infinity-notes-img", noteAuthA);
  check("note image upload token granted", noteTokA.code === 0 && noteTokA.data.prefix === `uploads/infinity-notes-img/${noteUserA.user.uid}/`);
  const noteImg1 = await s.upload(noteTokA.data.token, `${noteTokA.data.prefix}cancel1.png`, png(1090), "cancel1.png");
  check("first note image upload succeeds (200)", noteImg1.status === 200 && noteImg1.json.key === `infinity-notes-img/${noteUserA.user.uid}/cancel1.png`, noteImg1);
  const noteImgBlocked = await s.upload(noteTokA.data.token, `${noteTokA.data.prefix}blocked.png`, png(1090), "blocked.png");
  check("second note image hits quota (413) before discard", noteImgBlocked.status === 413, noteImgBlocked);

  const discard1 = await postJson("/v2/upload/discard", { key: noteImg1.json.key, url: noteImg1.json.url }, noteAuthA);
  check("POST /v2/upload/discard unlinks unreferenced note image immediately",
    discard1.code === 0 && discard1.data &&
    discard1.data.unlinked.length === 1 &&
    discard1.data.unlinked[0] === `uploads/infinity-notes-img/${noteUserA.user.uid}/cancel1.png` &&
    discard1.data.kept.length === 0 && discard1.data.deferred.length === 0, discard1);
  check("discarded note image returns 404", (await fetch(noteImg1.json.url)).status === 404);
  const noteImg2 = await s.upload(noteTokA.data.token, `${noteTokA.data.prefix}retry2.png`, png(1090), "retry2.png");
  check("same-size note image immediately succeeds after discard (usageCache invalidated, 200)", noteImg2.status === 200, noteImg2);

  // Discard refusal when referenced in a retained backup + delayed reclaim after pruning.
  await doBackup(noteAuthA, {
    note: { list: [{ id: "n1", title: "pic", content: `<p><img src="${noteImg2.json.url}"></p>` }], checkedId: "n1" },
  });
  const discardRef = await postJson("/v2/upload/discard", { keys: [noteImg2.json.key] }, noteAuthA);
  check("POST /v2/upload/discard defers file still referenced in a backup",
    discardRef.code === 0 && discardRef.data.unlinked.length === 0 &&
    discardRef.data.deferred.includes(`uploads/infinity-notes-img/${noteUserA.user.uid}/retry2.png`), discardRef);
  check("backup-referenced note image survives discard (200)", (await fetch(noteImg2.json.url)).status === 200);
  check("quota remains held while backup references discarded note image (413)",
    (await s.upload(noteTokA.data.token, `${noteTokA.data.prefix}still-full.png`, png(1090), "still-full.png")).status === 413);
  await doBackup(noteAuthA, { note: { list: [{ id: "n1", title: "text1", content: "<p>just text 1</p>" }], checkedId: "n1" } });
  await doBackup(noteAuthA, { note: { list: [{ id: "n1", title: "text2", content: "<p>just text 2</p>" }], checkedId: "n1" } });
  await doBackup(noteAuthA, { note: { list: [{ id: "n1", title: "text3", content: "<p>just text 3</p>" }], checkedId: "n1" } });
  check("deferred discarded note image is reclaimed after backup pruning (404)", (await fetch(noteImg2.json.url)).status === 404);
  check("quota freed after deferred discarded note image is reclaimed (200)",
    (await s.upload(noteTokA.data.token, `${noteTokA.data.prefix}after-prune.png`, png(1090), "after-prune.png")).status === 200);

  // Cross-user isolation & non-owned namespace refusal.
  const noteUserB = await s.register(`note-discard-b-${Date.now()}@example.com`);
  const noteAuthB = { Authorization: `Bearer ${noteUserB.token}` };
  const noteTokB = await s.get("/v2/upload/public_private_token?type=infinity-notes-img", noteAuthB);
  const noteImgB = await s.upload(noteTokB.data.token, `${noteTokB.data.prefix}bob-note.png`, png(1090), "bob-note.png");
  check("User B uploads own note image (200)", noteImgB.status === 200, noteImgB);
  const crossDiscard = await postJson("/v2/upload/discard", {
    key: noteImgB.json.key,
    url: noteImgB.json.url,
    keys: [
      `uploads/custom-icon/_anon/anon.png`,
      `avatars/${noteUserA.user.uid}/a.png`,
      `sync/${noteUserA.user.uid}/auto/1/note.json`,
      `uploads/infinity-notes-img/${noteUserA.user.uid}/../${noteUserB.user.uid}/bob-note.png`,
    ],
  }, noteAuthA);
  check("cross-user and non-owned keys are refused cleanly by POST /v2/upload/discard",
    crossDiscard.code === 0 && crossDiscard.data.unlinked.length === 0 &&
    crossDiscard.data.kept.length === 0 && crossDiscard.data.deferred.length === 0, crossDiscard);
  check("User B's note image survives User A's POST /v2/upload/discard (200)", (await fetch(noteImgB.json.url)).status === 200);

  await s.stop();

  console.log(`\n${failed ? "FAILED" : "OK"}: ${passed} passed, ${failed} failed`);
}

main().catch((e) => { failed += 1; console.error("test crashed:", e); })
  .finally(() => {
    for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* best effort */ } }
    process.exit(failed ? 1 : 0);
  });
