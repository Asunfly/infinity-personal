// Backend unit tests (zero dependencies, Node built-in node:test).
// Covers auth (JWT), db (SQLite CRUD), http helpers, content lists and config.
// Uses a throwaway DATA_DIR so the real backend/data is never touched.
// Run: node --test test/unit.test.js   (also wired into `npm test`)
"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "inf-unit-"));
process.env.DATA_DIR = TMP; // must be set before requiring the backend modules
process.env.JWT_SECRET = ""; // force the generated-secret path (kv-backed)

const { signJwt, verifyJwt, issueTokens, rotateRefreshToken, signFileToken, verifyFileToken, authUid, hashPassword, verifyPassword } = require("../src/auth");
const db = require("../src/db");
const { sendJson, envelope, errEnvelope, b64url, parseBody } = require("../src/http");
const { wallpaperList, ENGINES, iconPool } = require("../src/content");
const { siteCatalog, iconCatalog, findSiteByHost } = require("../src/site-catalog");
const { cfg } = require("../src/config");
const { generateCode, newToken, renderCaptcha, CAPTCHA_TTL_MS } = require("../src/captcha");
const { createZip, crc32 } = require("../src/zip");
const wallpaperUpstream = require("../src/wallpaper-upstream");
const legacyIconUpstream = require("../src/legacy-icon-upstream");
const iconCache = require("../src/icon-cache");

after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* best effort */ } });

function mockReq(headers = {}) { return { headers }; }
function mockRes() {
  const r = { status: null, headers: {}, body: null,
    writeHead(s, h) { r.status = s; r.headers = h; },
    end(b) { r.body = b; } };
  return r;
}

/* ---------------- auth ---------------- */
test("auth: sign/verify round-trip", () => {
  const t = signJwt("u123", 3600);
  assert.equal(t.split(".").length, 3);
  const p = verifyJwt(t);
  assert.equal(p.uid, "u123");
  assert.ok(p.exp * 1000 > Date.now());
  assert.ok(p.iat * 1000 <= Date.now());
});
test("auth: tampered signature rejected", () => {
  const t = signJwt("u123", 3600);
  const [h, p] = t.split(".");
  assert.equal(verifyJwt(`${h}.${p}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`), null);
});
test("auth: expired token rejected", () => {
  assert.equal(verifyJwt(signJwt("u123", -10)), null);
});
test("auth: malformed tokens rejected", () => {
  for (const bad of ["", "abc", "a.b", "a.b.c.d", null, undefined]) assert.equal(verifyJwt(bad), null);
});
test("auth: issueTokens shape and refresh rotation", () => {
  const { token, refreshToken } = issueTokens("uABC");
  assert.equal(verifyJwt(token).uid, "uABC");
  assert.match(refreshToken, /^rt_[0-9a-f]{64}$/);
  assert.equal(rotateRefreshToken(refreshToken), "uABC");
  assert.equal(rotateRefreshToken(refreshToken), null); // one-time use
  assert.equal(rotateRefreshToken("rt_uABC_0123456789abcdef01234567"), null); // forged pattern
});
test("auth: file tokens are bound to the exact key", () => {
  const t = signFileToken("sync/uABC/auto/123/note.json", 60);
  assert.equal(verifyFileToken("sync/uABC/auto/123/note.json", t), true);
  assert.equal(verifyFileToken("sync/other/auto/123/note.json", t), false);
});
test("auth: authUid from Authorization and i-token", () => {
  const { token } = issueTokens("u9");
  assert.equal(authUid(mockReq({ authorization: `Bearer ${token}` })), "u9");
  assert.equal(authUid(mockReq({ "i-token": `Bearer ${token}` })), "u9");
  assert.equal(authUid(mockReq({})), null);
  assert.equal(authUid(mockReq({ authorization: "Bearer nope" })), null);
  assert.equal(authUid(mockReq({ authorization: "Basic abc" })), null);
});
test("auth: passwords are stored as scrypt, never as the client digest", () => {
  const stored = hashPassword("2c9341ca4cf3d87b9e4eb905d6a3ec45");
  assert.match(stored, /^scrypt\$\d+\$\d+\$\d+\$[0-9a-f]+\$[0-9a-f]+$/);
  assert.equal(stored.includes("2c9341ca4cf3d87b9e4eb905d6a3ec45"), false);
  assert.equal(verifyPassword(stored, "2c9341ca4cf3d87b9e4eb905d6a3ec45").ok, true);
  assert.equal(verifyPassword(stored, "wrong").ok, false);
  assert.equal(verifyPassword("", "anything").ok, false); // OAuth-only user: no password
});
test("auth: legacy plaintext/MD5 rows verify and request a rehash", () => {
  const legacy = "2c9341ca4cf3d87b9e4eb905d6a3ec45";
  const v = verifyPassword(legacy, legacy);
  assert.equal(v.ok, true);
  assert.match(v.rehash, /^scrypt\$/);
  assert.equal(verifyPassword(legacy, "different").ok, false);
});

/* ---------------- db: users ---------------- */
test("db: create/find user round-trip", () => {
  const u = db.createUser({ email: "unit@test.local", phone_number: "13800000001", password: "md5hash", name: "Unit" });
  assert.ok(u.uid.startsWith("u"));
  assert.ok(u.secret.length === 32);
  assert.equal(db.findUserByEmail("unit@test.local").uid, u.uid);
  assert.equal(db.findUserByPhone("13800000001").uid, u.uid);
  assert.equal(db.findUserByUid(u.uid).name, "Unit");
  assert.equal(db.findUserByEmail("nobody@test.local"), null);
});
test("db: publicUser strips password", () => {
  const u = db.findUserByEmail("unit@test.local");
  const pub = db.publicUser(u);
  assert.equal("password" in pub, false);
  assert.equal(pub.email, "unit@test.local");
});
test("db: duplicate email throws", () => {
  assert.throws(() => db.createUser({ email: "unit@test.local", password: "x", name: "Dup" }));
});
test("db: kv get/set + jwt secret stable", () => {
  assert.equal(db.kvGet("no-such-key"), null);
  db.kvSet("k1", "v1");
  assert.equal(db.kvGet("k1"), "v1");
  db.kvSet("k1", "v2");
  assert.equal(db.kvGet("k1"), "v2");
  const s1 = db.getJwtSecret();
  const s2 = db.getJwtSecret();
  assert.equal(s1, s2);
  assert.match(s1, /^[0-9a-f]{64}$/);
});
test("db: saveUser updates", () => {
  const u = db.findUserByEmail("unit@test.local");
  u.name = "Renamed";
  db.saveUser(u);
  assert.equal(db.findUserByUid(u.uid).name, "Renamed");
});

/* ---------------- db: backups / libraries / likes / colors ---------------- */
test("db: backups add/list/find", () => {
  const u = db.findUserByEmail("unit@test.local");
  db.addBackup(u.uid, "full", "rec1", "chrome", ["site", "todo"], 1000);
  db.addBackup(u.uid, "full", "rec2", "chrome", ["site"], 2000);
  const all = db.listBackups(u.uid, "full");
  assert.equal(all.length, 2);
  assert.ok(db.findBackup(u.uid, "full", "rec1"));
  assert.equal(db.findBackup(u.uid, "full", "nope"), null);
  assert.equal(db.listBackups(u.uid, "other-type").length, 0);
});
test("db: libraries upsert/list/delete", () => {
  const u = db.findUserByEmail("unit@test.local");
  db.upsertLibrary(u.uid, { libraryId: "lib1", libraryName: "My Lib", wallpapers: [{ url: "x" }] });
  const libs = db.listLibraries(u.uid);
  assert.equal(libs.length, 1);
  assert.equal(libs[0].libraryName, "My Lib");
  assert.equal(libs[0].wallpapers.length, 1);
  db.upsertLibrary(u.uid, { libraryId: "lib1", libraryName: "Renamed Lib", wallpapers: [] });
  assert.equal(db.listLibraries(u.uid)[0].libraryName, "Renamed Lib");
  db.deleteLibrary(u.uid, "lib1");
  assert.equal(db.listLibraries(u.uid).length, 0);
});
test("db: likes and collections", () => {
  const u = db.findUserByEmail("unit@test.local");
  db.setLiked(u.uid, "wp1", true);
  db.setLiked(u.uid, "wp2", true);
  assert.deepEqual(db.listLiked(u.uid).sort(), ["wp1", "wp2"]);
  db.setLiked(u.uid, "wp1", false);
  assert.deepEqual(db.listLiked(u.uid), ["wp2"]);
  db.setCollected(u.uid, "wp9", true);
  assert.deepEqual(db.listCollected(u.uid), ["wp9"]);
  db.setCollected(u.uid, "wp9", false);
  assert.deepEqual(db.listCollected(u.uid), []);
});
test("db: colors add/list/set/delete", () => {
  const u = db.findUserByEmail("unit@test.local");
  db.addColor(u.uid, { id: "c1", value: "#ff0000" });
  assert.equal(db.listColors(u.uid).length, 1);
  db.setColors(u.uid, [{ id: "c2", value: "#00ff00" }, { id: "c3", value: "#0000ff" }]);
  assert.equal(db.listColors(u.uid).length, 2);
  db.deleteColor(u.uid, "c2");
  assert.equal(db.listColors(u.uid).length, 1);
});
test("db: deleteUser cascades", () => {
  const u = db.createUser({ email: "gone@test.local", password: "x", name: "Gone" });
  db.addBackup(u.uid, "full", "r1", "chrome", [], 1);
  db.setLiked(u.uid, "wp1", true);
  db.deleteUser(u.uid);
  assert.equal(db.findUserByUid(u.uid), null);
  assert.equal(db.listBackups(u.uid, "full").length, 0);
  assert.equal(db.listLiked(u.uid).length, 0);
});

/* ---------------- zip writer ---------------- */
test("zip: crc32 and a minimal deflated archive", () => {
  assert.equal(crc32(Buffer.from("hello")), 0x3610a686);
  const zip = createZip([
    { name: "manifest.json", data: JSON.stringify({ version: "1.2.3" }) },
    { name: "dir/file.txt", data: "hello" },
  ]);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 22 + 8), 2); // entries
  assert.ok(zip.includes(Buffer.from("manifest.json")));
  assert.ok(zip.includes(Buffer.from("dir/file.txt")));
});

/* ---------------- http helpers ---------------- */
test("http: envelope / errEnvelope shapes", () => {
  assert.deepEqual(envelope({ a: 1 }), { code: 0, message: "ok", data: { a: 1 } });
  assert.deepEqual(envelope([1, 2], { total: 2 }), { code: 0, message: "ok", data: [1, 2], meta: { total: 2 } });
  assert.deepEqual(errEnvelope(3010, "token expired"), { code: 3010, message: "token expired", data: null });
});
test("http: b64url has no +/= and round-trips", () => {
  const s = b64url(Buffer.from("hello world \xff\xfe", "binary"));
  assert.equal(/[+/=]/.test(s), false);
  const back = Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("binary");
  assert.equal(back, "hello world \xff\xfe");
});
test("http: sendJson echoes Origin + credentials", () => {
  const res = mockRes();
  sendJson(res, 200, envelope({ ok: true }), "https://example.com");
  assert.equal(res.status, 200);
  assert.equal(res.headers["Access-Control-Allow-Origin"], "https://example.com");
  assert.equal(res.headers["Access-Control-Allow-Credentials"], "true");
  assert.match(res.headers["Content-Type"], /application\/json/);
  assert.deepEqual(JSON.parse(res.body), { code: 0, message: "ok", data: { ok: true } });
  const res2 = mockRes();
  sendJson(res2, 200, envelope({}), undefined);
  assert.equal(res2.headers["Access-Control-Allow-Origin"], "*");
});
test("http: parseBody json / urlencoded / bad json", () => {
  assert.deepEqual(parseBody(mockReq({ "content-type": "application/json" }), Buffer.from('{"a":1}')), { a: 1 });
  assert.deepEqual(parseBody(mockReq({ "content-type": "application/x-www-form-urlencoded" }), Buffer.from("a=1&b=hi%20there")), { a: "1", b: "hi there" });
  assert.deepEqual(parseBody(mockReq({ "content-type": "application/json" }), Buffer.from("{bad")), {});
  assert.deepEqual(parseBody(mockReq({}), Buffer.from("x")), {});
});

/* ---------------- graphic captcha ---------------- */
test("captcha: generateCode is 4 random digits", () => {
  const codes = new Set();
  for (let i = 0; i < 20; i++) {
    const c = generateCode();
    assert.match(c, /^[1-9][0-9]{3}$/);
    codes.add(c);
  }
  assert.ok(codes.size > 15, "codes must vary");
  assert.equal(CAPTCHA_TTL_MS, 5 * 60 * 1000);
  assert.match(newToken(), /^[0-9a-f]{32}$/);
});
test("captcha: renderCaptcha is a valid 120x40 RGB PNG", () => {
  const zlib = require("node:zlib");
  const png = renderCaptcha("1234");
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.toString("ascii", 12, 16), "IHDR");
  assert.equal(png.readUInt32BE(16), 120);
  assert.equal(png.readUInt32BE(20), 40);
  assert.equal(png[24], 8); // bit depth
  assert.equal(png[25], 2); // color type RGB
  // IDAT must inflate to exactly 40 scanlines of (1 filter byte + 120*3)
  let off = 8, idatLen = 0, idatBuf = null;
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString("ascii", off + 4, off + 8);
    if (type === "IDAT") { idatLen = len; idatBuf = png.subarray(off + 8, off + 8 + len); }
    off += 12 + len;
  }
  assert.ok(idatLen > 0);
  assert.equal(zlib.inflateSync(idatBuf).length, 40 * (1 + 120 * 3));
  // a different code renders different bytes
  assert.notDeepEqual(renderCaptcha("1234"), renderCaptcha("5678"));
});
test("captcha: db create/get/refresh/consume", () => {
  const token = newToken();
  db.createCaptcha(token, "1234");
  let row = db.getCaptcha(token);
  assert.equal(row.code, "1234");
  assert.equal(row.used, false);
  assert.equal(db.getCaptcha("no-such-token"), null);
  db.consumeCaptcha(token);
  assert.equal(db.getCaptcha(token).used, true);
  db.consumeCaptcha(token); // consuming twice is a no-op, stays used
  assert.equal(db.getCaptcha(token).used, true);
  db.refreshCaptcha(token, "5678"); // refresh resets the code and the used flag
  row = db.getCaptcha(token);
  assert.equal(row.code, "5678");
  assert.equal(row.used, false);
  // purge removes only rows older than the cutoff (set one row 1h old
  // directly, then purge with a 30-minute cutoff: it goes, the fresh one stays)
  const old = newToken();
  db.createCaptcha(old, "0000");
  db.db.prepare("UPDATE captchas SET created_at = ? WHERE token = ?").run(Date.now() - 3600000, old);
  db.purgeCaptchas(30 * 60 * 1000);
  assert.equal(db.getCaptcha(old), null);
  assert.ok(db.getCaptcha(token));
});

/* ---------------- weather (pure mappings) ---------------- */
test("weather: wmoToCond mapping", () => {
  const { wmoToCond, windDir, beaufort, resolveCity, defaultCity, cannedForecast } = require("../src/weather");
  assert.deepEqual(wmoToCond(0), { txt: "晴", code: "100" });
  assert.deepEqual(wmoToCond(2), { txt: "多云", code: "101" });
  assert.deepEqual(wmoToCond(3), { txt: "阴", code: "104" });
  assert.deepEqual(wmoToCond(61), { txt: "小雨", code: "305" });
  assert.deepEqual(wmoToCond(95), { txt: "雷阵雨", code: "302" });
  assert.deepEqual(wmoToCond(99), { txt: "冰雹", code: "304" });
  assert.deepEqual(wmoToCond(999), { txt: "多云", code: "101" }); // unknown -> cloudy
  assert.equal(windDir(0), "北风");
  assert.equal(windDir(45), "东北风");
  assert.equal(windDir(90), "东风");
  assert.equal(windDir(180), "南风");
  assert.equal(windDir(270), "西风");
  assert.equal(windDir(359), "北风");
  assert.equal(beaufort(0), "0级");
  assert.equal(beaufort(5), "1级");
  assert.equal(beaufort(10), "2级");
  assert.equal(beaufort(30), "5级");
  assert.equal(beaufort(100), "10级");
  assert.equal(resolveCity("101010100").name, "北京");
  assert.equal(resolveCity("geo:31.2304,121.4737").lat, 31.2304);
  assert.equal(resolveCity("nope"), null);
  assert.equal(defaultCity().cid, "101010100");
  const canned = cannedForecast();
  const items = canned.forecast.items;
  assert.equal(items.length, 7);
  for (const d of items) {
    assert.ok(d.time && d.conditionCode && d.windScale);
    assert.ok(Number.isFinite(d.tmpMax) && Number.isFinite(d.tmpMin));
    assert.ok(d.cond_txt_d && d.tmp_max && d.tmp_min && d.cond_code_d && d.wind_sc);
  }
});

/* ---------------- upload tokens (HMAC, prefix-scoped) ---------------- */
test("upload token: sign/verify round-trip, tamper and expiry rejected", () => {
  const { signUploadToken, verifyUploadToken } = require("../src/auth");
  const tok = signUploadToken("uploads/custom-icon/", 3600);
  const v = verifyUploadToken(tok);
  assert.ok(v && v.prefix === "uploads/custom-icon/" && v.exp > Math.floor(Date.now() / 1000));
  // Tampered payload (change one char in the base64url payload) -> null.
  const parts = tok.split(".");
  const bad = parts[0].slice(0, -1) + (parts[0].slice(-1) === "A" ? "B" : "A") + "." + parts[1];
  assert.equal(verifyUploadToken(bad), null);
  // Forged token with no signature -> null.
  assert.equal(verifyUploadToken("eyJwIjoidXBsb2Fkcy94LyIsImUiOjk5OTk5OTk5OTl9"), null);
  // Expired token (negative TTL) -> null.
  assert.equal(verifyUploadToken(signUploadToken("uploads/x/", -10)), null);
  assert.equal(verifyUploadToken(""), null);
  assert.equal(verifyUploadToken(null), null);
});

/* ---------------- notifications + error reports ---------------- */
test("notifications: add/list returns client fields (id/title/richtext/expand)", () => {
  const id = db.addNotification({ title: "Hello", content: "<p>World</p>", url: "https://example.com", expand: false });
  const rows = db.listNotifications();
  const row = rows.find((r) => r.id === id);
  assert.ok(row);
  assert.equal(row.title, "Hello");
  assert.equal(row.richtext, "<p>World</p>");
  assert.equal(row.expand, false);
  assert.equal(row.url, "https://example.com");
  assert.ok(typeof row.time === "number");
});
test("error reports: objects stored as JSON", () => {
  const id = db.addErrorReport({ type: "test", user: { uid: "u1" }, stack: "boom", info: { a: 1 }, env: { platform: "pc" } });
  const row = db.db.prepare("SELECT * FROM error_reports WHERE id = ?").get(id);
  assert.equal(row.type, "test");
  assert.equal(row.user_json, JSON.stringify({ uid: "u1" }));
  assert.equal(row.info_json, JSON.stringify({ a: 1 }));
  assert.equal(row.stack, "boom");
});

/* ---------------- site fetching (pure parsers + SSRF guard) ---------------- */
test("sitefetch: parseTitle, parseIconLinks, isPrivateIp", () => {
  const { parseTitle, parseIconLinks, isPrivateIp } = require("../src/sitefetch");
  assert.equal(parseTitle("<html><head><title>  Example &amp; Co </title></head></html>"), "Example &amp; Co");
  assert.equal(parseTitle("<html><head><title><b>Bold</b> Title</title></head></html>"), "Bold Title");
  assert.equal(parseTitle("<html><head></head></html>"), null);
  const links = parseIconLinks(
    '<link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="https://cdn.example.com/touch.png"><link rel="stylesheet" href="/x.css"><link rel="icon" href="/favicon.ico">',
    "https://example.com/page");
  assert.deepEqual(links, ["https://example.com/favicon.ico", "https://cdn.example.com/touch.png"]);
  assert.equal(isPrivateIp("127.0.0.1"), true);
  assert.equal(isPrivateIp("10.1.2.3"), true);
  assert.equal(isPrivateIp("172.16.0.1"), true);
  assert.equal(isPrivateIp("172.31.255.255"), true);
  assert.equal(isPrivateIp("172.32.0.1"), false);
  assert.equal(isPrivateIp("192.168.1.1"), true);
  assert.equal(isPrivateIp("8.8.8.8"), false);
  assert.equal(isPrivateIp("::1"), true);
  assert.equal(isPrivateIp("fe80::1"), true);
  assert.equal(isPrivateIp("2001:4860:4860::8888"), false);
});

/* ---------------- content + config ---------------- */
test("db: pruneBackups keeps newest 3 per type", () => {
  const uid = "u-prune";
  for (let i = 1; i <= 5; i++) db.addBackup(uid, "auto", String(1000 + i), "pc", ["note"], 1000 + i);
  const removed = db.pruneBackups(uid, "auto", 3);
  assert.deepEqual(removed.sort(), ["1001", "1002"]);
  const rows = db.listBackups(uid, "auto");
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.id), ["1005", "1004", "1003"]);
});
test("content: wallpaperList", () => {  const list = wallpaperList();
  assert.equal(list.length, 8);
  const ids = new Set(list.map((w) => w._id));
  assert.equal(ids.size, 8);
  for (const w of list) {
    assert.ok(w.url.startsWith(cfg.base + "/assets/wallpapers/"));
    assert.ok(w.src.rawSrc === w.url);
    assert.ok(w.name.length > 0);
  }
});
test("content: internal app shortcuts are addable", () => {
  const all = iconCatalog(cfg.base);
  const byUrl = new Map(all.map((s) => [s.url, s]));
  for (const [url, uid, kw] of [
    ["infinity://weather", "eed2a9287b324510678cd5e714888e99", "天气"],
    ["infinity://todos", "c09f31db43d7faca5bf659fadad3967c", "待办"],
    ["infinity://notes", "ea5ac5d9e9e08c1d57ad413e9e38d376", "笔记"],
    ["infinity://settings", "552fa3a378b29375843fa3d021cbe129", "设置"],
    ["infinity://history", "4528cef4f8d66e661cb3143af733694e", "历史"],
    ["infinity://bookmarks", "96646a13688f5bfd0aaf4811a579aee1", "书签"],
    ["infinity://extension", "194dd7b46ac16ac93becf5386f14bcca", "扩展"],
    ["infinity://wallpaper", "76e8e8a1cb47ef88dc9faaf52167aa9a", "壁纸"],
  ]) {
    const s = byUrl.get(url);
    assert.ok(s, `missing ${url}`);
    assert.equal(s.uid, uid);
    assert.equal(s.source, "infinity");
    assert.equal(s.internal, true);
    assert.ok(s.types.includes("app"));
    assert.ok(s.src.startsWith(cfg.base + "/cdn/"));
    assert.ok(s.keywords.some((k) => String(k).includes(kw)));
  }
  const shopping = siteCatalog(cfg.base).filter((s) => s.types.includes("shopping"));
  assert.ok(shopping.length > 0);
  assert.ok(shopping.every((s) => s.keywords.includes("购物")));
});
test("site-catalog: official snapshot is loaded", () => {
  const all = iconCatalog(cfg.base);
  assert.ok(all.length > 500, `catalog too small: ${all.length}`);
  const snapshot = all.filter((s) => s.snapshot);
  assert.ok(snapshot.length > 500);
  assert.ok(snapshot.every((s) => s.types.length > 0 || s.popularRank != null));
  assert.ok(snapshot.every((s) => s.src.includes("/favicon/")));
  const news = all.filter((s) => s.types.includes("news"));
  assert.ok(news.length > 20);
  const app = all.filter((s) => s.types.includes("app"));
  assert.ok(app.length > 20);
  assert.ok(app.some((s) => s.internal && s.url === "infinity://history"));
  assert.ok(app.some((s) => !s.internal && /^https?:\/\//.test(s.url)));
});
test("site-catalog: snapshot has no affiliate/tracking URLs", () => {
  const raw = JSON.parse(fs.readFileSync(
    path.join(__dirname, "../src/site-catalog.snapshot.json"), "utf8"));
  const bannedHosts = new Set([
    "tracking." + "vcommission.com", "s.click." + "taobao.com",
    "ai." + "taobao.com", "s.click." + "aliexpress.com",
    "sovrn." + "co", "c." + "duomai.com", "redirect." + "viglink.com",
    "union." + "dangdang.com", "click.union." + "vip.com",
    "u.jd.com", "3.cn", "m.tb.cn", "tb.cn", "amzn.to", "ebay.us",
    "bit.ly", "goo.gl", "t.cn", "url.cn", "dwz.cn", "suo.im",
  ]);
  const bannedParams = [
    "utm_source", "spm", "scm", "fbclid", "gclid", "msclkid", "tuin",
    "mref", "from_channel", "ref", "referer", "campid", "mkcid", "mkrid",
    "aff_id", "affid", "affiliate_id", "partner_id", "clickid", "ADTAG",
  ];
  for (const entry of raw.entries) {
    const u = new URL(entry.url);
    assert.ok(!bannedHosts.has(u.hostname), `affiliate host: ${entry.url}`);
    for (const p of bannedParams) {
      assert.equal(u.searchParams.has(p), false,
        `tracking parameter ${p}: ${entry.url}`);
    }
    if (/(^|\.)amazon\.[a-z.]+$/.test(u.hostname)) {
      assert.equal(u.searchParams.has("tag"), false, `Amazon tag: ${entry.url}`);
    }
  }
});
test("wallpaper-upstream: allowlist and normalizer", () => {
  assert.equal(wallpaperUpstream.allowedSource(""), true);
  assert.equal(wallpaperUpstream.allowedSource("InfinityLandscape"), true);
  assert.equal(wallpaperUpstream.allowedSource("Unsplash"), true);
  assert.equal(wallpaperUpstream.allowedSource("evil"), false);
  const raw = "https://infinitypro-img.infinitynewtab.com/findaphoto/bigLink/a.jpg";
  const item = wallpaperUpstream.normalizeItem({
    _id: "wp1", source: "InfinityLandscape", imgId: "a",
    src: { rawSrc: raw }, colors: ["#fff"], like: 3, dimensions: "1x1",
  }, "InfinityLandscape");
  assert.ok(item);
  assert.equal(item._id, "wp1");
  assert.equal(item.source, "InfinityLandscape");
  assert.equal(item.src.rawSrc, item.rawUrl);
  assert.ok(item.rawUrl.startsWith(cfg.base + "/wallpaper/img/"));
  assert.equal(item.like, 3);
  const hash = wallpaperUpstream.hashUrl(raw);
  assert.equal(db.getWallpaperImage(hash).url, raw);
  assert.equal(wallpaperUpstream.normalizeItem({
    _id: "x", src: { rawSrc: "https://example.com/a.jpg" },
  }, ""), null);
  assert.equal(wallpaperUpstream.cleanImageQuery("imageView2/2/w/600/format/webp/interlace/1"),
    "imageView2/2/w/600/format/webp/interlace/1");
  assert.equal(wallpaperUpstream.cleanImageQuery("<script>"), "");
});
test("legacy-icon-upstream: allowlist and cache key", () => {
  assert.equal(legacyIconUpstream.allowedUrl(
    "https://infinityicon.infinitynewtab.com/user-share-icon/a.png"), true);
  assert.equal(legacyIconUpstream.allowedUrl(
    "https://infinitypro-img.infinitynewtab.com/custom-icon/a.png"), true);
  assert.equal(legacyIconUpstream.allowedUrl(
    "https://infinity-permanent.infinitynewtab.com/infinity/search-add/a.png"), true);
  assert.equal(legacyIconUpstream.allowedUrl(
    "http://infinityicon.infinitynewtab.com/a.png"), false);
  assert.equal(legacyIconUpstream.allowedUrl(
    "https://example.com/a.png"), false);
  assert.equal(legacyIconUpstream.allowedUrl(
    "https://user@infinityicon.infinitynewtab.com/a.png"), false);
  assert.equal(legacyIconUpstream.allowedUrl("not a url"), false);
  assert.equal(legacyIconUpstream.cacheKey("a"), legacyIconUpstream.cacheKey("a"));
  assert.notEqual(legacyIconUpstream.cacheKey("a"), legacyIconUpstream.cacheKey("b"));
});
test("icon-cache: key and cache lookup guards", () => {
  assert.equal(iconCache.cacheKey("https://example.com/a.png"),
    iconCache.cacheKey("https://example.com/a.png"));
  assert.notEqual(iconCache.cacheKey("https://example.com/a.png"),
    iconCache.cacheKey("https://example.com/b.png"));
  assert.equal(iconCache.getCached("not-a-key"), null);
  assert.equal(iconCache.getCached("0".repeat(64)), null);
  assert.ok(iconCache.maxBytes <= 2 * 1024 * 1024);
});
test("content: ENGINES", () => {
  assert.equal(ENGINES.length, 8);
  const ids = new Set(ENGINES.map((e) => e.seId));
  assert.equal(ids.size, 8);
  for (const e of ENGINES) {
    assert.ok(e.name && e.seId && e.logo);
    assert.ok(e.searchUrl && /^https?:\/\//.test(e.searchUrl));
    assert.ok(Array.isArray(e.types) && e.types.length === 1);
    assert.ok(e.types[0].name && e.types[0].url === e.searchUrl);
  }
});
test("content: iconPool", () => {
  const pool = iconPool();
  assert.ok(pool.length > 0 && pool.length <= 60);
  for (const ic of pool) assert.ok(ic.url && ic.name);
});
test("site-catalog: add-panel fields are complete", () => {
  const list = siteCatalog(cfg.base);
  assert.ok(list.length >= 40);
  assert.equal(new Set(list.map((s) => s.uid)).size, list.length);
  for (const s of list) {
    assert.ok(s.uid && s.name);
    assert.ok(/^https?:\/\//.test(s.url));
    assert.ok(s.src.startsWith(cfg.base + "/cdn/"));
    assert.ok(s.description.length > 0);
    assert.equal(s._footer, s.description);
  }
  assert.equal(findSiteByHost("www.lemurbrowser.com").name, "狐猴");
  assert.equal(findSiteByHost("unknown.invalid"), null);
});
test("http: sendJson disables caching", () => {
  const res = mockRes();
  sendJson(res, 200, { ok: true });
  assert.equal(res.headers["Cache-Control"], "no-store");
});
test("config: defaults", () => {
  assert.equal(cfg.verifyCode, "123456");
  assert.equal(cfg.port, 17841);
  assert.equal(cfg.jwtExpiresDays, 30);
});
