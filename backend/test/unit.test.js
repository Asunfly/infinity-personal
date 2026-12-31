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
  const t0 = Date.now();
  assert.equal(rotateRefreshToken(refreshToken, t0), "uABC");
  // Several pages of one browser hold the same token and ask together:
  // the ones that lose the race are still served for a moment...
  assert.equal(rotateRefreshToken(refreshToken, t0 + 5 * 1000), "uABC");
  // ...but an exchanged token is dead after that.
  assert.equal(rotateRefreshToken(refreshToken, t0 + 21 * 1000), null);
  assert.equal(rotateRefreshToken(refreshToken, t0 - 1000), null);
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
  db.addBackup(u.uid, "auto", "r1", "chrome", ["site", "note"], 1, ["site", "note"]);
  db.setLiked(u.uid, "wp1", true);
  assert.equal(db.listSyncEvents(u.uid, "auto").length, 1);
  assert.deepEqual(db.getStoreRevs(u.uid, "auto"), { site: "r1", note: "r1" });
  db.deleteUser(u.uid);
  assert.equal(db.findUserByUid(u.uid), null);
  assert.equal(db.listBackups(u.uid, "auto").length, 0);
  assert.equal(db.listSyncEvents(u.uid, "auto").length, 0);
  assert.deepEqual(db.getStoreRevs(u.uid, "auto"), {});
  assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM sync_events WHERE uid = ?").get(u.uid).n, 0);
  assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM sync_store_revs WHERE uid = ?").get(u.uid).n, 0);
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

/* ---------------- weather (pure mappings + timezone=auto + honest fallback) ---------------- */
test("weather: wmoToCond mapping and timezone=auto URL", () => {
  const weather = require("../src/weather");
  const { wmoToCond, windDir, beaufort, resolveCity, defaultCity, forecastUrl } = weather;
  assert.equal(weather.cannedForecast, undefined, "deceptive cannedForecast must be removed");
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
  const nycUrl = forecastUrl(resolveCity("geo:40.7128,-74.006"));
  assert.ok(nycUrl.includes("timezone=auto"), nycUrl);
  assert.ok(!nycUrl.includes("Asia%2FShanghai") && !nycUrl.includes("Asia/Shanghai"), nycUrl);
  const bjUrl = forecastUrl(resolveCity("101010100"));
  assert.ok(bjUrl.includes("timezone=auto"), bjUrl);
});

test("weather: timezone=auto live fetch, stale expired-cache fallback, and honest cold-cache outage", async () => {
  const weather = require("../src/weather");
  const origFetch = global.fetch;
  const origDisabled = process.env.WEATHER_UPSTREAM;
  delete process.env.WEATHER_UPSTREAM;
  const seenUrls = [];
  const sampleDaily = (dates, maxs, mins, codes) => ({
    timezone: "America/New_York",
    daily: {
      time: dates,
      weathercode: codes,
      temperature_2m_max: maxs,
      temperature_2m_min: mins,
      windspeed_10m_max: [12, 14, 10, 8, 22, 15, 9],
      winddirection_10m_dominant: [90, 180, 270, 0, 45, 135, 315],
    },
  });
  try {
    // 1. Live fetch uses timezone=auto and caches real forecast.
    const nycCid = "geo:40.7128,-74.006";
    const nycKey = `${weather.FORECAST_CACHE_PREFIX}${nycCid}`;
    db.db.prepare("DELETE FROM kv WHERE key LIKE ?").run(`${weather.FORECAST_CACHE_PREFIX}%`);
    global.fetch = async (url) => {
      seenUrls.push(String(url));
      return {
        ok: true,
        status: 200,
        json: async () => sampleDaily(
          ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"],
          [5, 6, 4, 2, 1, 3, 7],
          [-2, -1, -3, -5, -4, -2, 0],
          [0, 2, 3, 71, 61, 1, 0],
        ),
      };
    };
    const live = await weather.getForecast(nycCid);
    assert.equal(seenUrls.length, 1);
    assert.ok(seenUrls[0].includes("timezone=auto"), seenUrls[0]);
    assert.ok(!seenUrls[0].includes("Shanghai"), seenUrls[0]);
    assert.equal(live.stale, false);
    assert.equal(live.source, "open-meteo");
    assert.equal(live.timezone, "America/New_York");
    assert.ok(Number.isFinite(live.updatedAt) && live.updatedAt > 0);
    assert.equal(live.forecast.cid, nycCid);
    assert.equal(live.forecast.items.length, 7);
    assert.equal(live.forecast.items[0].time, "2026-12-29");
    assert.equal(live.forecast.items[0].tmpMax, 5);
    assert.equal(live.forecast.items[4].conditionCode, "305");
    assert.equal(live.forecast.items[4].cond_txt_d, "小雨");

    // 2. Fresh cache hit avoids redundant upstream calls.
    const freshHit = await weather.getForecast(nycCid);
    assert.equal(seenUrls.length, 1);
    assert.equal(freshHit.stale, false);
    assert.equal(freshHit.source, "cache");
    assert.equal(freshHit.updatedAt, live.updatedAt);
    assert.equal(freshHit.forecast.cid, nycCid);

    // 3. Backdate cache past FORECAST_TTL_MS + simulate upstream failure -> stale cached real forecast.
    const oldTs = Date.now() - weather.FORECAST_TTL_MS - 10 * 60 * 1000;
    const rawEntry = JSON.parse(db.kvGet(nycKey));
    rawEntry.ts = oldTs;
    db.kvSet(nycKey, JSON.stringify(rawEntry));
    const staleEntry = weather.cacheGetStale(nycKey);
    assert.ok(staleEntry && staleEntry.ts === oldTs);

    global.fetch = async () => { throw new Error("network unreachable"); };
    const staleOut = await weather.getForecast(nycCid);
    assert.equal(staleOut.stale, true);
    assert.equal(staleOut.source, "cache");
    assert.equal(staleOut.updatedAt, oldTs);
    assert.equal(staleOut.unavailable, undefined);
    assert.equal(staleOut.forecast.items[0].time, "2026-12-29");
    assert.equal(staleOut.forecast.items[0].tmpMax, 5);

    // 4. Cold cache + upstream failure across different cities -> honest unavailable (never fake 18-28C).
    for (const cid of ["101010100", "101280601", "geo:51.5074,-0.1278"]) {
      const cold = await weather.getForecast(cid);
      assert.equal(cold.forecast, null);
      assert.equal(cold.unavailable, true);
      assert.equal(cold.error, "weather_unavailable");
      assert.equal(cold.message, weather.WEATHER_UNAVAILABLE_MESSAGE);
      assert.equal(cold.source, "none");
    }
  } finally {
    global.fetch = origFetch;
    if (origDisabled !== undefined) process.env.WEATHER_UPSTREAM = origDisabled;
    else delete process.env.WEATHER_UPSTREAM;
    db.db.prepare("DELETE FROM kv WHERE key LIKE ?").run(`${weather.FORECAST_CACHE_PREFIX}%`);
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
test("auth: the refresh token outlives the access token", () => {
  const before = Date.now();
  const { token, refreshToken } = issueTokens("uTTL");
  const day = 24 * 3600 * 1000;
  const accessMs = verifyJwt(token).exp * 1000 - before;
  assert.ok(Math.abs(accessMs - cfg.jwtExpiresDays * day) < 5000);
  assert.ok(cfg.refreshExpiresDays > cfg.jwtExpiresDays);
  // usable after the access token has lapsed, not after its own lifetime
  assert.equal(rotateRefreshToken(refreshToken, before + (cfg.jwtExpiresDays + 1) * day), "uTTL");
  const late = issueTokens("uTTL").refreshToken;
  assert.equal(rotateRefreshToken(late, Date.now() + (cfg.refreshExpiresDays + 1) * day), null);
});
test("auth: revoking a user's refresh tokens leaves no grace period", () => {
  const { refreshToken } = issueTokens("uREV");
  const t0 = Date.now();
  assert.equal(rotateRefreshToken(refreshToken, t0), "uREV"); // exchanged...
  db.revokeRefreshTokens("uREV"); // ...then the password changes
  assert.equal(rotateRefreshToken(refreshToken, t0 + 1000), null);
  const other = issueTokens("uREV").refreshToken;
  db.revokeRefreshTokens("uREV");
  assert.equal(rotateRefreshToken(other, Date.now()), null);
});
test("db: backups are ordered by commit, not by token timestamp", () => {
  // Two devices: the one whose upload token is older finishes last. Its
  // record is the newest state, so it heads the list and survives pruning.
  const uid = "u-order";
  db.addBackup(uid, "auto", "2000", "pc", ["site"], 2000);
  db.addBackup(uid, "auto", "3000", "pc", ["site"], 3000);
  db.addBackup(uid, "auto", "1000", "pc", ["site", "note"], 1000); // committed last
  assert.deepEqual(db.listBackups(uid, "auto").map((r) => r.id), ["1000", "3000", "2000"]);
  db.addBackup(uid, "auto", "4000", "pc", ["site"], 4000);
  assert.deepEqual(db.pruneBackups(uid, "auto", 3), ["2000"]);
  assert.deepEqual(db.listBackups(uid, "auto").map((r) => r.id), ["4000", "1000", "3000"]);
});
test("db: a backup records what was uploaded apart from what it holds", () => {
  const uid = "u-fresh";
  db.addBackup(uid, "auto", "1", "pc", ["site", "note", "todo"], 1, ["site"]);
  assert.deepEqual(db.findBackup(uid, "auto", "1").keys, ["site", "note", "todo"]);
  assert.deepEqual(db.findBackup(uid, "auto", "1").fresh, ["site"]);
  // rows written before snapshots existed: everything listed was uploaded
  db.addBackup(uid, "auto", "2", "pc", ["setting"], 2);
  assert.deepEqual(db.listBackups(uid, "auto")[0].fresh, ["setting"]);
  assert.deepEqual(db.listBackupRecordIds(uid, "auto").sort(), ["1", "2"]);
});
test("db: sync_events outlives 3-snapshot backup pruning and prunes to rolling window", () => {
  const uid = "u-sync-events";
  assert.equal(db.SYNC_EVENTS_KEEP, 500);
  for (let i = 1; i <= 10; i++) {
    db.addBackup(uid, "auto", String(2000 + i), "pc", ["site", "setting"], 2000 + i, ["setting"]);
  }
  db.pruneBackups(uid, "auto", 3);
  assert.deepEqual(db.listBackups(uid, "auto").map((r) => r.id), ["2010", "2009", "2008"]);
  const events = db.listSyncEvents(uid, "auto");
  assert.equal(events.length, 10);
  assert.equal(events[0].id, "2010");
  assert.equal(events[9].id, "2001");
  db.pruneSyncEvents(uid, "auto", 4);
  assert.deepEqual(db.listSyncEvents(uid, "auto").map((r) => r.id), ["2010", "2009", "2008", "2007"]);
});
test("db: sync_store_revs tracks all written keys while sync_fresh_revs tracks fresh keys only", () => {
  const uid = "u-store-revs";
  db.addBackup(uid, "auto", "10", "pc", ["site", "note", "setting"], 10, ["site", "note", "setting"], ["site", "note", "setting"]);
  db.addBackup(uid, "auto", "20", "pc", ["site", "note", "setting"], 20, ["note"], ["note"]);
  db.addBackup(uid, "auto", "30", "pc", ["site", "note", "setting"], 30, ["setting"], ["setting"]);
  // Missing-store restoration: fresh=[], written=["todo"]
  db.addBackup(uid, "auto", "40", "pc", ["site", "note", "setting", "todo"], 40, [], ["todo"]);
  assert.deepEqual(db.getFreshRevs(uid, "auto"), { site: "10", note: "20", setting: "30" });
  assert.deepEqual(db.getStoreRevs(uid, "auto"), { site: "10", note: "20", setting: "30", todo: "40" });

  // Wave-4 -> Wave-5 DB upgrade backfill: sync_events & sync_store_revs exist (from Wave 4),
  // sync_fresh_revs is empty, and a Wave-4 backup restored `note` with fresh=[].
  const uidUpgrade = "u-wave4-upgrade";
  db.db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts, fresh_json) VALUES(?, 'auto', ?, 'pc', ?, ?, ?)")
    .run(uidUpgrade, "501", JSON.stringify(["setting"]), 501, JSON.stringify(["setting"]));
  db.db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts, fresh_json) VALUES(?, 'auto', ?, 'pc', ?, ?, ?)")
    .run(uidUpgrade, "502", JSON.stringify(["setting", "note"]), 502, JSON.stringify([]));
  db.db.prepare("INSERT INTO sync_events(uid, type, record_id, fresh_json, ts) VALUES(?, 'auto', ?, ?, ?)")
    .run(uidUpgrade, "501", JSON.stringify(["setting"]), 501);
  db.db.prepare("INSERT INTO sync_events(uid, type, record_id, fresh_json, ts) VALUES(?, 'auto', ?, ?, ?)")
    .run(uidUpgrade, "502", JSON.stringify([]), 502);
  db.db.prepare("INSERT INTO sync_store_revs(uid, type, store_key, record_id, ts) VALUES(?, 'auto', 'setting', '501', 501)")
    .run(uidUpgrade);
  assert.deepEqual(db.getFreshRevs(uidUpgrade, "auto"), { setting: "501" });
  assert.deepEqual(db.getStoreRevs(uidUpgrade, "auto"), { setting: "501", note: "502" });
  db.deleteUser(uidUpgrade);
  assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM sync_fresh_revs WHERE uid = ?").get(uidUpgrade).n, 0);
});
test("db: pre-migration backups backfill sync_events and sync_store_revs on read and before prune", () => {
  const uid1 = "u-legacy-read";
  db.db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts) VALUES(?, 'auto', ?, 'pc', ?, ?)")
    .run(uid1, "101", JSON.stringify(["setting", "todo"]), 101);
  db.db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts) VALUES(?, 'auto', ?, 'pc', ?, ?)")
    .run(uid1, "102", JSON.stringify(["site"]), 102);
  db.db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts) VALUES(?, 'auto', ?, 'pc', ?, ?)")
    .run(uid1, "103", JSON.stringify(["site"]), 103);
  assert.deepEqual(db.getStoreRevs(uid1, "auto"), { setting: "101", todo: "101", site: "103" });
  assert.deepEqual(db.listSyncEvents(uid1, "auto").map((e) => e.id), ["103", "102", "101"]);

  // Pre-migration snapshot rows where oldest row already carries forward older stores
  const uid2 = "u-legacy-prune";
  const all = ["site", "setting", "note", "todo"];
  db.db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts, fresh_json) VALUES(?, 'auto', ?, 'pc', ?, ?, ?)")
    .run(uid2, "201", JSON.stringify(all), 201, JSON.stringify(["setting"]));
  db.db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts, fresh_json) VALUES(?, 'auto', ?, 'pc', ?, ?, ?)")
    .run(uid2, "202", JSON.stringify(all), 202, JSON.stringify(["note"]));
  db.db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts, fresh_json) VALUES(?, 'auto', ?, 'pc', ?, ?, ?)")
    .run(uid2, "203", JSON.stringify(all), 203, JSON.stringify(["setting"]));
  db.db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts, fresh_json) VALUES(?, 'auto', ?, 'pc', ?, ?, ?)")
    .run(uid2, "204", JSON.stringify(all), 204, JSON.stringify(["site"]));
  // Pruning BEFORE any read must still backfill all 4 rows into sync_events & sync_store_revs
  assert.deepEqual(db.pruneBackups(uid2, "auto", 3), ["201"]);
  assert.deepEqual(db.listSyncEvents(uid2, "auto").map((e) => e.id), ["204", "203", "202", "201"]);
  assert.deepEqual(db.getStoreRevs(uid2, "auto"), { todo: "201", note: "202", setting: "203", site: "204" });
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
  assert.equal(wallpaperUpstream.allowedSource("all"), true);
  assert.equal(wallpaperUpstream.allowedSource("InfinityLandscape"), true);
  assert.equal(wallpaperUpstream.allowedSource("Unsplash"), true);
  assert.equal(wallpaperUpstream.allowedSource("evil"), false);
  assert.equal(wallpaperUpstream.normalizeSource("all"), "");
  assert.equal(wallpaperUpstream.normalizeSource(""), "");
  assert.equal(wallpaperUpstream.normalizeSource("Unsplash"), "Unsplash");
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

/* ---------------- security hardening (2026-11-22 review) ---------------- */
test("http: normalizeKey refuses traversal instead of rewriting it", () => {
  const { normalizeKey } = require("../src/http");
  assert.equal(normalizeKey("uploads/custom-icon/u1/icon-1.png"), "uploads/custom-icon/u1/icon-1.png");
  assert.equal(normalizeKey("uploads/x/我的 图标.png"), "uploads/x/_____.png"); // sanitized, same as storage
  for (const bad of [
    "", null, undefined, 42, "../x", "a/../b", "a/./b", "a//b", "/etc/passwd", "a/", "/",
    "a\\b", "a/..\\b", "a\0b", ".env", "a/.htaccess", "a/..", "x".repeat(600),
    Array(14).fill("a").join("/"),
  ]) {
    assert.equal(normalizeKey(bad), null, `should refuse ${JSON.stringify(bad)}`);
  }
});
test("http: safeJoin, safeSegment, safeDecode", () => {
  const { safeJoin, safeSegment, safeDecode } = require("../src/http");
  const base = path.join(TMP, "root");
  assert.equal(safeJoin(base, "a/b.png"), path.join(base, "a/b.png"));
  assert.equal(safeJoin(base, "/a/b.png"), path.join(base, "a/b.png"));
  assert.equal(safeJoin(base, "../backend.db"), null);
  assert.equal(safeJoin(base, "a/../../x"), null);
  assert.equal(safeJoin(base, "a\0b"), null);
  assert.equal(safeJoin(base, "../root-sibling/x"), null); // prefix-sharing sibling directory
  assert.equal(safeSegment("../../etc/passwd"), "passwd");
  assert.equal(safeSegment("..\\..\\boot.ini"), "boot.ini");
  assert.equal(safeSegment(".hidden"), "hidden");
  assert.equal(safeSegment("", "fallback"), "fallback");
  assert.equal(safeDecode("%E4%BD%A0"), "你");
  assert.equal(safeDecode("%E0%A4%A"), null);
});
test("http: parseBody never returns a non-object", () => {
  const json = (s) => parseBody(mockReq({ "content-type": "application/json" }), Buffer.from(s));
  assert.deepEqual(json("null"), {});
  assert.deepEqual(json("42"), {});
  assert.deepEqual(json('"str"'), {});
  assert.deepEqual(json('{"a":1}'), { a: 1 });
});
test("http: readBody enforces the size limit", async () => {
  const { readBody } = require("../src/http");
  const { EventEmitter } = require("node:events");
  const declared = new EventEmitter();
  declared.headers = { "content-length": "5000" };
  await assert.rejects(readBody(declared, 1000), (e) => e.statusCode === 413);
  const streamed = new EventEmitter();
  streamed.headers = {};
  const p = readBody(streamed, 10);
  streamed.emit("data", Buffer.alloc(8));
  streamed.emit("data", Buffer.alloc(8));
  await assert.rejects(p, (e) => e.statusCode === 413);
  const ok = new EventEmitter();
  ok.headers = {};
  const q = readBody(ok, 100);
  ok.emit("data", Buffer.from("hello"));
  ok.emit("end");
  assert.equal((await q).toString(), "hello");
});
test("image: type comes from the bytes", () => {
  const { sniffExt, sniffType, UPLOAD_EXTS } = require("../src/image");
  assert.equal(sniffExt(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), "png");
  assert.equal(sniffExt(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "jpg");
  assert.equal(sniffExt(Buffer.from("GIF89a....")), "gif");
  assert.equal(sniffExt(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), "webp");
  assert.equal(sniffExt(Buffer.from([0, 0, 1, 0, 1, 0])), "ico");
  assert.equal(sniffExt(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), "svg");
  assert.equal(sniffExt(Buffer.from('<?xml version="1.0"?>\n<svg/>')), "svg");
  assert.equal(sniffExt(Buffer.from("<!DOCTYPE html><html><svg/></html>")), "");
  assert.equal(sniffExt(Buffer.from("<html><body><svg/>")), "");
  assert.equal(sniffExt(Buffer.from('{"json":true}')), "");
  assert.equal(sniffExt(Buffer.alloc(0)), "");
  assert.equal(sniffType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0])), "image/png");
  assert.equal(UPLOAD_EXTS.has("svg"), false); // active content is never an upload
  assert.equal(UPLOAD_EXTS.has("png"), true);
});
test("safe-fetch: non-public addresses in every notation", () => {
  const { isPrivateIp, checkUrl } = require("../src/safe-fetch");
  for (const a of [
    "0.0.0.0", "127.0.0.1", "127.255.255.254", "10.0.0.1", "100.64.0.1", "100.127.255.255",
    "169.254.169.254", "172.16.0.1", "192.168.0.1", "192.0.0.1", "198.18.0.1", "224.0.0.1",
    "255.255.255.255", "::", "::1", "fe80::1", "febf::1", "fc00::1", "fd12:3456::1", "ff02::1",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "::ffff:c0a8:101", "64:ff9b::7f00:1",
    "2002:7f00:1::1", "2001:db8::1", "fec0::1", "not-an-ip", "", null, "1.2.3", "999.1.1.1",
  ]) {
    assert.equal(isPrivateIp(a), true, `${a} must be treated as non-public`);
  }
  for (const a of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111",
    "2001:4860:4860::8888", "::ffff:8.8.8.8", "64:ff9b::808:808"]) {
    assert.equal(isPrivateIp(a), false, `${a} is public`);
  }
  for (const u of ["http://127.0.0.1/", "http://[::1]:8080/x", "http://[::ffff:7f00:1]/", "http://2130706433/",
    "http://0x7f.1/", "http://169.254.169.254/latest/", "ftp://example.com/", "file:///etc/passwd",
    "javascript:alert(1)", "http://user:pw@example.com/", "not a url", "http://"]) {
    assert.throws(() => checkUrl(u), (e) => e.code === "EBLOCKED", `${u} must be refused before any network use`);
  }
  assert.equal(checkUrl("https://example.com/a?b=1").hostname, "example.com");
  assert.equal(checkUrl("http://8.8.8.8/").hostname, "8.8.8.8");
});
test("safe-fetch: the connection-time lookup refuses names that resolve to loopback", async () => {
  const { guardedLookup, safeFetch, hostIsPublic } = require("../src/safe-fetch");
  const err = await new Promise((resolve) => guardedLookup("localhost", { all: true }, (e) => resolve(e)));
  assert.equal(err && err.code, "EBLOCKED");
  assert.equal(await hostIsPublic("localhost"), false);
  assert.equal(await hostIsPublic("127.0.0.1"), false);
  assert.equal(await hostIsPublic("[::1]"), false);
  // A listener on loopback must never see a request, whatever the URL looks like.
  const http = require("node:http");
  let hits = 0;
  const srv = http.createServer((req, res) => { hits += 1; res.end("secret"); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  for (const u of [`http://127.0.0.1:${port}/`, `http://localhost:${port}/`, `http://[::ffff:127.0.0.1]:${port}/`]) {
    await assert.rejects(safeFetch(u, { timeoutMs: 2000 }), (e) => e.code === "EBLOCKED");
  }
  await new Promise((r) => srv.close(r));
  assert.equal(hits, 0);
});
test("sitefetch: parseHostPort accepts only a bare host", () => {
  const { parseHostPort } = require("../src/sitefetch");
  assert.deepEqual(parseHostPort("GitHub.com"), { host: "github.com", hostname: "github.com" });
  assert.deepEqual(parseHostPort("example.com:8443"), { host: "example.com:8443", hostname: "example.com" });
  for (const bad of ["", null, "http://example.com", "example.com/path", "a b", "user@example.com",
    "example.com/../../x", "..", "../x", "[::1]", "example.com?x=1", "example.com#f", "a%2fb", "-bad.com", "x".repeat(300)]) {
    assert.equal(parseHostPort(bad), null, `should refuse ${JSON.stringify(bad)}`);
  }
});
test("auth: scoped tokens carry a purpose and cannot be swapped", () => {
  const { signUploadToken, verifyUploadToken, prefixAllows } = require("../src/auth");
  const upload = signUploadToken("uploads/custom-icon/u1/", 60);
  const file = signFileToken("sync/u1/auto/1/site.json", 60);
  const mock = signUploadToken("mock-oauth/a@b.c", 60, "mock");
  assert.ok(verifyUploadToken(upload));
  assert.equal(verifyUploadToken(file), null); // a read signature is not an upload token
  assert.equal(verifyUploadToken(mock), null);
  assert.equal(verifyUploadToken(upload, "file"), null);
  assert.equal(verifyUploadToken(upload, "mock"), null);
  assert.ok(verifyUploadToken(mock, "mock"));
  assert.equal(verifyFileToken("sync/u1/auto/1/site.json", upload), false);
  // Tokens minted before the purpose field existed are not accepted.
  const crypto = require("node:crypto");
  const legacyPayload = b64url(JSON.stringify({ p: "uploads/x/", e: Math.floor(Date.now() / 1000) + 60 }));
  const legacySig = b64url(crypto.createHmac("sha256", db.getJwtSecret()).update(legacyPayload).digest());
  assert.equal(verifyUploadToken(`${legacyPayload}.${legacySig}`), null);
  assert.equal(prefixAllows("uploads/t/u1/", "uploads/t/u1/a.png"), true);
  assert.equal(prefixAllows("uploads/t/u1/", "uploads/t/u1/"), false);
  assert.equal(prefixAllows("uploads/t/u1/", "uploads/t/u12/a.png"), false);
  assert.equal(prefixAllows("uploads/t/u1/", "uploads/t/u2/a.png"), false);
  assert.equal(prefixAllows("sync/u1/auto/1/site.json", "sync/u1/auto/1/site.json"), true);
  assert.equal(prefixAllows("sync/u1/auto/1/site.json", "sync/u1/auto/1/site.json.bak"), false);
  assert.equal(prefixAllows("", "a"), false);
});
test("auth: a password change invalidates earlier access tokens", () => {
  const u = db.createUser({ email: "epoch@test.local", password: "x", name: "Epoch" });
  const before = issueTokens(u.uid).token;
  assert.equal(authUid(mockReq({ authorization: `Bearer ${before}` })), u.uid);
  assert.equal(db.bumpTokenEpoch(u.uid), 1);
  assert.equal(authUid(mockReq({ authorization: `Bearer ${before}` })), null);
  const after = issueTokens(u.uid).token;
  assert.equal(verifyJwt(after).ep, 1);
  assert.equal(authUid(mockReq({ authorization: `Bearer ${after}` })), u.uid);
});
test("auth: a token without an expiry is not accepted", () => {
  const crypto = require("node:crypto");
  const h = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64url(JSON.stringify({ uid: "u1" }));
  const s = b64url(crypto.createHmac("sha256", db.getJwtSecret()).update(`${h}.${p}`).digest());
  assert.equal(verifyJwt(`${h}.${p}.${s}`), null);
});
test("db: e-mail lookup ignores case", () => {
  db.createUser({ email: "Mixed.Case@Test.Local", password: "x", name: "MC" });
  assert.ok(db.findUserByEmail("mixed.case@test.local"));
  assert.ok(db.findUserByEmail("  MIXED.CASE@TEST.LOCAL "));
  assert.equal(db.findUserByEmail(""), null);
  assert.equal(db.findUserByEmail(null), null);
});
test("db: one-time verification codes", () => {
  const { hashVerifyCode } = require("../src/auth");
  const hash = hashVerifyCode("email:a@b.c", "reset", "123456");
  db.putVerifyCode("email:a@b.c", "reset", hash);
  const row = db.getVerifyCode("email:a@b.c", "reset");
  assert.equal(row.codeHash, hash);
  assert.equal(row.attempts, 0);
  assert.equal(hash.includes("123456"), false);
  assert.notEqual(hash, hashVerifyCode("email:x@y.z", "reset", "123456")); // bound to the target
  db.bumpVerifyAttempts("email:a@b.c", "reset");
  assert.equal(db.getVerifyCode("email:a@b.c", "reset").attempts, 1);
  db.putVerifyCode("email:a@b.c", "reset", hash); // a new code resets the counter
  assert.equal(db.getVerifyCode("email:a@b.c", "reset").attempts, 0);
  db.deleteVerifyCode("email:a@b.c", "reset");
  assert.equal(db.getVerifyCode("email:a@b.c", "reset"), null);
});
test("db: pruneKvCache drops only expired rows under the prefix", () => {
  db.kvSet("site:title:old", JSON.stringify({ ts: Date.now() - 10 * 86400000, data: 1 }));
  db.kvSet("site:title:new", JSON.stringify({ ts: Date.now(), data: 1 }));
  db.kvSet("site:broken", "not json");
  db.kvSet("other:old", JSON.stringify({ ts: 1, data: 1 }));
  assert.equal(db.pruneKvCache("site:", 7 * 86400000), 2);
  assert.equal(db.kvGet("site:title:old"), null);
  assert.ok(db.kvGet("site:title:new"));
  assert.ok(db.kvGet("other:old"));
  assert.ok(db.kvGet("jwt_secret"));
});
test("weather: bing file names cannot leave the image directories", () => {
  const { bingFile } = require("../src/weather");
  for (const bad of ["../../package.json", "bing-../x.jpg", "bing-1.png", "x.jpg", "", null]) {
    assert.equal(bingFile(bad), null);
  }
});
test("config: security defaults", () => {
  assert.equal(cfg.allowRegister, true);
  assert.equal(cfg.mockOauth, false);
  assert.equal(cfg.trustProxy, false);
  assert.equal(cfg.maxBodyBytes, 2 * 1024 * 1024);
  assert.equal(cfg.maxUploadBytes, 20 * 1024 * 1024);
  assert.ok(cfg.bingDir.startsWith(cfg.dataDir));
});
test("scripts: reset-password.mjs sets a password and signs sessions out", () => {
  const { execFileSync } = require("node:child_process");
  const crypto = require("node:crypto");
  const u = db.createUser({ email: "cli@test.local", password: hashPassword("old"), name: "CLI" });
  const before = issueTokens(u.uid);
  const out = execFileSync(process.execPath, [path.join(__dirname, "..", "scripts", "reset-password.mjs"), "CLI@test.local", "brand-new-pass"],
    { env: Object.assign({}, process.env, { DATA_DIR: TMP }), encoding: "utf8" });
  assert.match(out, /password updated for cli@test\.local/);
  const row = db.findUserByEmail("cli@test.local");
  assert.equal(verifyPassword(row.password, crypto.createHash("md5").update("brand-new-pass").digest("hex")).ok, true);
  assert.equal(authUid(mockReq({ authorization: `Bearer ${before.token}` })), null);
  assert.equal(rotateRefreshToken(before.refreshToken), null);
});

/* ---------------- uploads without an account, wallpaper library reads ---------------- */
test("ratelimit: a window can budget a quantity instead of requests", () => {
  const { rateLimit } = require("../src/ratelimit");
  const key = `unit-cost-${Date.now()}`;
  assert.equal(rateLimit(key, 100, 60000, 60).ok, true);
  assert.equal(rateLimit(key, 100, 60000, 40).ok, true, "exactly the limit is still inside it");
  const over = rateLimit(key, 100, 60000, 1);
  assert.equal(over.ok, false);
  assert.ok(over.retryAfter >= 1);
  const plain = `unit-plain-${Date.now()}`;
  assert.equal(rateLimit(plain, 2, 60000).ok && rateLimit(plain, 2, 60000).ok, true);
  assert.equal(rateLimit(plain, 2, 60000).ok, false, "without a cost every call counts once");
});
test("config: uploads without an account default to 'any client' on loopback only", () => {
  assert.equal(cfg.loopbackHost && cfg.loopbackBase, true);
  assert.equal(cfg.anonUpload, "open");
  assert.equal(cfg.anonUploadQuotaMb, 200);
  assert.equal(cfg.anonUploadMaxBytes, 1024 * 1024);
  assert.equal(cfg.extensionKey, null);
  assert.deepEqual(cfg.problems, []);
});
test("anon-upload: the extension key is generated once, kept, and replaceable", () => {
  const anon = require("../src/anon-upload");
  const key = anon.extensionKey();
  assert.match(key, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(anon.extensionKey(), key);
  assert.equal(db.kvGet("extension_key"), key);
  const id = anon.extensionKeyId();
  assert.match(id, /^[a-f0-9]{12}$/);
  assert.ok(!key.includes(id) && !id.includes(key.slice(0, 8)), "the id says nothing about the key");
  assert.equal(anon.fromExtension(mockReq({ "x-extension-key": key })), true);
  for (const bad of [undefined, "", `${key}x`, key.slice(1), "../" + key, [key]]) {
    assert.equal(anon.fromExtension(mockReq({ "x-extension-key": bad })), false, String(bad));
  }
  const next = anon.rotateExtensionKey();
  assert.notEqual(next, key);
  assert.equal(anon.fromExtension(mockReq({ "x-extension-key": key })), false);
  assert.equal(anon.fromExtension(mockReq({ "x-extension-key": next })), true);
  assert.notEqual(anon.extensionKeyId(), id);
});
test("anon-upload: a token's bucket and the keys it may write", () => {
  const anon = require("../src/anon-upload");
  const prefix = anon.anonPrefix("custom-icon");
  assert.match(prefix, /^uploads\/custom-icon\/_anon\/[a-f0-9]{16}\/$/);
  assert.notEqual(anon.anonPrefix("custom-icon"), prefix);
  assert.equal(anon.isAnonKey(`${prefix}icon-AbC_1.png`), true);
  for (const type of ["search-engine-custom", "search-engnie-add"]) {
    assert.equal(anon.isAnonKey(`${anon.anonPrefix(type)}a.png`), true, type);
  }
  for (const bad of [
    prefix, prefix.slice(0, -1), `${prefix}a/b.png`, `${prefix}../x.png`, `${prefix}.hidden`,
    `uploads/infinity-notes-img/_anon/${"a".repeat(16)}/x.png`,
    `uploads/custom-icon/_anon/short/x.png`, `uploads/custom-icon/_anon/${"g".repeat(16)}/x.png`,
    `uploads/custom-icon/u123/x.png`, `sync/_anon/auto/1/site.json`, "", null,
  ]) {
    assert.equal(anon.isAnonKey(bad), false, String(bad));
  }
  assert.equal(db.newUid().startsWith("u"), true, "account ids never collide with the shared directory name");
});
test("anon-upload: the shared space counts files and bytes", () => {
  const anon = require("../src/anon-upload");
  const dir = path.join(cfg.uploadDir, "uploads", "custom-icon", "_anon", "0123456789abcdef");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "a.png"), Buffer.alloc(1000));
  fs.writeFileSync(path.join(dir, "b.png"), Buffer.alloc(500));
  fs.mkdirSync(path.join(cfg.uploadDir, "uploads", "custom-icon", "u-account"), { recursive: true });
  fs.writeFileSync(path.join(cfg.uploadDir, "uploads", "custom-icon", "u-account", "mine.png"), Buffer.alloc(9999));
  const used = anon.poolUsage();
  assert.equal(used.bytes, 1500, "account directories are not part of it");
  assert.equal(used.files, 2);
  const max = anon.poolLimits();
  assert.equal(max.bytes, 200 * 1024 * 1024);
  assert.equal(max.files, 20000);
  assert.equal(anon.poolFull(), false);
  assert.equal(anon.poolFull(max.bytes - 1500), false, "an image that fits exactly is accepted");
  assert.equal(anon.poolFull(max.bytes - 1499), true);
  anon.poolAdd(max.bytes - 1500);
  assert.equal(anon.poolUsage().files, 3);
  assert.equal(anon.poolFull(), true);
  assert.equal(anon.poolFull(1), true);
  fs.rmSync(path.join(cfg.uploadDir, "uploads"), { recursive: true, force: true });
});
test("db: a library is found by its id alone, its images by theirs", () => {
  const a = db.createUser({ email: "lib-a@test.local", password: "x", name: "A" });
  const b = db.createUser({ email: "lib-b@test.local", password: "x", name: "B" });
  const item = (n) => ({ id: `__wp_library_item__${n}`, key: `k/${n}.png`, url: `http://h/${n}.png`, libraryId: "__wp_library__A", similarColor: "aabbcc" });
  db.upsertLibrary(a.uid, { libraryId: "__wp_library__A", libraryName: "A's", wallpapers: [item(1), item(2)] });
  db.upsertLibrary(b.uid, { libraryId: "__wp_library__B", libraryName: "B's", wallpapers: [{ _id: "legacy-1", url: "http://h/l.png" }, item(3)] });
  const lib = db.findLibrary("__wp_library__A");
  assert.equal(lib.uid, a.uid);
  assert.deepEqual(lib.wallpapers, [item(1), item(2)], "images come back as they were stored");
  assert.equal(db.findLibrary("__wp_library__missing"), null);
  assert.equal(db.findLibrary(""), null);
  assert.deepEqual(db.findLibraryItems(["__wp_library_item__3", "nope", "__wp_library_item__1", "legacy-1"]),
    [item(3), item(1), { _id: "legacy-1", url: "http://h/l.png" }], "in the order asked for, across accounts, unknown ids skipped");
  assert.deepEqual(db.findLibraryItems([]), []);
  // Two accounts holding one id can only come from before ids had to be unique.
  db.upsertLibrary(b.uid, { libraryId: "__wp_library__A", libraryName: "clash", wallpapers: [] });
  assert.equal(db.findLibrary("__wp_library__A").uid, a.uid, "the first holder wins");
  assert.equal(db.findLibrary("__wp_library__A", b.uid).uid, b.uid, "unless the caller is the other one");
  db.deleteUser(a.uid);
  db.deleteUser(b.uid);
});
test("db: liked and collected ids come back oldest first", () => {
  const u = db.createUser({ email: "order@test.local", password: "x", name: "O" });
  for (const id of ["zz", "aa", "mm"]) { db.setCollected(u.uid, id, true); db.setLiked(u.uid, id, true); }
  assert.deepEqual(db.listCollected(u.uid), ["zz", "aa", "mm"]);
  assert.deepEqual(db.listLiked(u.uid), ["zz", "aa", "mm"]);
  db.setCollected(u.uid, "zz", false);
  db.setCollected(u.uid, "zz", true);
  assert.deepEqual(db.listCollected(u.uid), ["aa", "mm", "zz"], "collecting again moves it to the end");
  db.deleteUser(u.uid);
});
test("scripts: extension-key.mjs reports and rotates without printing the key", () => {
  const { execFileSync } = require("node:child_process");
  const anon = require("../src/anon-upload");
  const script = path.join(__dirname, "..", "scripts", "extension-key.mjs");
  const env = Object.assign({}, process.env, { DATA_DIR: TMP, EXTENSION_KEY: "", ANON_UPLOAD: "" });
  const before = anon.extensionKey();
  const status = execFileSync(process.execPath, [script], { env, encoding: "utf8" });
  assert.match(status, /icon images without an account: from any client/);
  assert.match(status, /extension key: generated, kept in the database/);
  assert.ok(!status.includes(before));
  const out = execFileSync(process.execPath, [script, "--rotate"], { env, encoding: "utf8" });
  assert.match(out, /extension key replaced/);
  const after = anon.extensionKey();
  assert.notEqual(after, before);
  assert.ok(!out.includes(before) && !out.includes(after));
});

test("deploy: docker-compose.registry.yml forwards every env var from docker-compose.yml", () => {
  const { execFileSync } = require("node:child_process");
  const repoRoot = path.resolve(__dirname, "..", "..");
  function parseComposeEnv(filename) {
    const lines = fs.readFileSync(path.join(repoRoot, filename), "utf8").split(/\r?\n/);
    const env = {};
    let inEnv = false;
    let envIndent = -1;
    for (const line of lines) {
      if (!inEnv) {
        const m = /^(\s*)environment:\s*$/.exec(line);
        if (m) { inEnv = true; envIndent = m[1].length; }
        continue;
      }
      if (/^\s*(#.*)?$/.test(line)) continue;
      const indent = /^(\s*)/.exec(line)[1].length;
      if (indent <= envIndent) break;
      const m = /^\s*([A-Z0-9_]+):\s*(.*?)\s*$/.exec(line);
      assert.ok(m, `unexpected environment line in ${filename}: ${line}`);
      env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
    return env;
  }
  function expandTemplate(template, vars) {
    return template.replace(/\$\{([A-Z0-9_]+)(?::([-?])([^}]*))?\}/g, (_, name, op, arg) => {
      const val = vars[name];
      if (val !== undefined && val !== "") return val;
      if (op === "?") throw new Error(`missing required var ${name}: ${arg}`);
      return op === "-" ? (arg || "") : "";
    });
  }
  const sourceEnv = parseComposeEnv("docker-compose.yml");
  const registryEnv = parseComposeEnv("docker-compose.registry.yml");
  assert.ok(Object.keys(sourceEnv).length >= 13);
  for (const required of ["ANON_UPLOAD", "ANON_UPLOAD_QUOTA_MB", "ANON_UPLOAD_MAX_KB", "EXTENSION_KEY"]) {
    assert.ok(Object.hasOwn(sourceEnv, required), `docker-compose.yml missing ${required}`);
    assert.ok(Object.hasOwn(registryEnv, required), `docker-compose.registry.yml missing ${required}`);
  }
  assert.deepEqual(registryEnv, sourceEnv, "registry compose must forward every environment variable identically");

  const nonDefaults = {
    PUBLIC_BASE_URL: "https://tab.example.com",
    JWT_SECRET: "pinned-jwt-secret-0123456789abcdef",
    ALLOW_REGISTER: "false",
    TRUST_PROXY: "true",
    MAX_UPLOAD_MB: "12",
    UPLOAD_QUOTA_MB: "345",
    ANON_UPLOAD: "off",
    ANON_UPLOAD_QUOTA_MB: "55",
    ANON_UPLOAD_MAX_KB: "777",
    EXTENSION_KEY: "pinned_ext_key_0123456789",
  };
  const cfgDataDir = path.join(TMP, "compose-cfg");
  const loadCfg = (composeEnv) => {
    const rendered = Object.fromEntries(
      Object.entries(composeEnv).map(([k, v]) => [k, expandTemplate(v, nonDefaults)]),
    );
    rendered.DATA_DIR = cfgDataDir;
    const out = execFileSync(process.execPath, [
      "-e",
      "const { cfg } = require('./src/config'); console.log(JSON.stringify(cfg));",
    ], {
      cwd: path.join(repoRoot, "backend"),
      env: Object.assign({}, process.env, rendered),
      encoding: "utf8",
    });
    return JSON.parse(out);
  };
  const fromSource = loadCfg(sourceEnv);
  const fromRegistry = loadCfg(registryEnv);
  assert.deepEqual(fromRegistry, fromSource);
  assert.deepEqual(fromRegistry.problems, []);
  assert.equal(fromRegistry.host, "0.0.0.0");
  assert.equal(fromRegistry.port, 17841);
  assert.equal(fromRegistry.publicBaseUrl, "https://tab.example.com");
  assert.equal(fromRegistry.jwtSecret, "pinned-jwt-secret-0123456789abcdef");
  assert.equal(fromRegistry.allowRegister, false);
  assert.equal(fromRegistry.trustProxy, true);
  assert.equal(fromRegistry.maxUploadBytes, 12 * 1024 * 1024);
  assert.equal(fromRegistry.uploadQuotaMb, 345);
  assert.equal(fromRegistry.anonUpload, "off");
  assert.equal(fromRegistry.anonUploadQuotaMb, 55);
  assert.equal(fromRegistry.anonUploadMaxBytes, 777 * 1024);
  assert.equal(fromRegistry.extensionKey, "pinned_ext_key_0123456789");
});


/* ---------------- upload-cleanup (ownership, symlinks, reference safety) ---------------- */
test("upload-cleanup: strict ownership validation rejects traversal, other users, and non-owned roots", () => {
  const { isOwnedUploadKey, extractOwnedUploadKey, collectOwnedUploadKeysFromItem } = require("../src/upload-cleanup");
  const uidA = "u_alice_01";
  const uidB = "u_bob_02";

  // Valid owned keys & URLs
  assert.equal(isOwnedUploadKey(`uploads/custom-wallpaper-library/${uidA}/lib1/item1.png`, uidA), true);
  assert.equal(isOwnedUploadKey(`wallpapers/${uidA}/pic.jpg`, uidA), true);
  assert.equal(
    extractOwnedUploadKey(`http://127.0.0.1:17841/files/uploads/custom-wallpaper-library/${uidA}/lib1/item1.png?imageView2/2/w/400`, uidA),
    `uploads/custom-wallpaper-library/${uidA}/lib1/item1.png`,
  );
  assert.equal(
    extractOwnedUploadKey(`/files/wallpapers/${uidA}/pic.jpg#frag`, uidA),
    `wallpapers/${uidA}/pic.jpg`,
  );
  assert.equal(
    extractOwnedUploadKey(`infinity-notes-img/${uidA}/note.png`, uidA),
    `uploads/infinity-notes-img/${uidA}/note.png`,
  );

  // Rejected cross-user, traversal, encoded traversal, avatars/sync/_anon
  for (const bad of [
    `uploads/custom-wallpaper-library/${uidB}/lib1/item1.png`,
    `http://127.0.0.1:17841/files/uploads/custom-wallpaper-library/${uidB}/lib1/item1.png`,
    `uploads/custom-wallpaper-library/${uidA}/../${uidB}/item1.png`,
    `http://127.0.0.1:17841/files/uploads/custom-wallpaper-library/${uidA}/../${uidB}/item1.png`,
    `http://127.0.0.1:17841/files/uploads/custom-wallpaper-library/${uidA}/%2e%2e/${uidB}/item1.png`,
    `uploads/custom-wallpaper-library/${uidA}/..\\${uidB}/item1.png`,
    `uploads/custom-wallpaper-library/_anon/abcd/item1.png`,
    `avatars/${uidA}/a.png`,
    `sync/${uidA}/auto/1234/wallpaper.json`,
    `uploads/custom-wallpaper-library/${uidA}/.hidden.png`,
    `uploads/custom-wallpaper-library/${uidA}/bad\0name.png`,
    `uploads/custom-wallpaper-library/${uidA}`,
  ]) {
    assert.equal(extractOwnedUploadKey(bad, uidA), null, `must reject: ${bad}`);
  }
  assert.equal(extractOwnedUploadKey(`uploads/custom-icon/_anon/x/a.png`, "_anon"), null);

  // Collects deduplicated keys across url/rawUrl/rawSrc/thumb/key/src
  const keys = collectOwnedUploadKeysFromItem({
    url: `http://127.0.0.1:17841/files/uploads/custom-wallpaper-library/${uidA}/lib1/a.png`,
    thumb: `http://127.0.0.1:17841/files/uploads/custom-wallpaper-library/${uidA}/lib1/a.png?w=200`,
    rawSrc: `/files/wallpapers/${uidA}/b.jpg`,
    key: `uploads/custom-wallpaper-library/${uidB}/lib1/other.png`,
  }, uidA);
  assert.deepEqual(keys.sort(), [
    `uploads/custom-wallpaper-library/${uidA}/lib1/a.png`,
    `wallpapers/${uidA}/b.jpg`,
  ]);
});

test("upload-cleanup: refuses symlinks, safely prunes empty dirs, and preserves roots", () => {
  const { safeUnlinkOwnedUpload } = require("../src/upload-cleanup");
  const base = path.join(TMP, "cleanup-symlink-test");
  const uploadDir = path.join(base, "uploads");
  const uidA = "u_sym_a";
  const uidB = "u_sym_b";
  fs.mkdirSync(path.join(uploadDir, "uploads", "custom-wallpaper-library", uidA, "lib1"), { recursive: true });
  fs.mkdirSync(path.join(uploadDir, "uploads", "custom-wallpaper-library", uidB), { recursive: true });

  const victim = path.join(uploadDir, "uploads", "custom-wallpaper-library", uidB, "victim.png");
  fs.writeFileSync(victim, "bob-bytes");
  const outside = path.join(base, "outside.txt");
  fs.writeFileSync(outside, "outside-bytes");

  // 1. Symlink file inside uidA pointing at uidB's file must NOT be unlinked.
  const fileLink = path.join(uploadDir, "uploads", "custom-wallpaper-library", uidA, "lib1", "link.png");
  fs.symlinkSync(victim, fileLink);
  const r1 = safeUnlinkOwnedUpload(uploadDir, uidA, `uploads/custom-wallpaper-library/${uidA}/lib1/link.png`);
  assert.equal(r1.unlinked, false);
  assert.equal(r1.reason, "symlink");
  assert.ok(fs.existsSync(victim), "victim must survive");
  assert.ok(fs.lstatSync(fileLink).isSymbolicLink(), "symlink itself is not unlinked");
  fs.unlinkSync(fileLink);

  // 2. Symlink directory inside uidA pointing at uidB's directory must NOT be followed.
  const dirLink = path.join(uploadDir, "uploads", "custom-wallpaper-library", uidA, "linked-dir");
  fs.symlinkSync(path.join(uploadDir, "uploads", "custom-wallpaper-library", uidB), dirLink);
  const r2 = safeUnlinkOwnedUpload(uploadDir, uidA, `uploads/custom-wallpaper-library/${uidA}/linked-dir/victim.png`);
  assert.equal(r2.unlinked, false);
  assert.equal(r2.reason, "symlink");
  assert.ok(fs.existsSync(victim), "victim via symlinked parent must survive");
  fs.unlinkSync(dirLink);

  // 3. Regular owned file is unlinked and empty lib1 + uidA dirs pruned, while uploads/custom-wallpaper-library and uploadDir stay intact.
  const realFile = path.join(uploadDir, "uploads", "custom-wallpaper-library", uidA, "lib1", "real.png");
  fs.writeFileSync(realFile, "alice-bytes");
  const r3 = safeUnlinkOwnedUpload(uploadDir, uidA, `uploads/custom-wallpaper-library/${uidA}/lib1/real.png`);
  assert.equal(r3.unlinked, true);
  assert.equal(fs.existsSync(realFile), false);
  assert.equal(fs.existsSync(path.join(uploadDir, "uploads", "custom-wallpaper-library", uidA, "lib1")), false);
  assert.equal(fs.existsSync(path.join(uploadDir, "uploads", "custom-wallpaper-library", uidA)), false);
  assert.equal(fs.existsSync(path.join(uploadDir, "uploads", "custom-wallpaper-library")), true);
  assert.equal(fs.existsSync(path.join(uploadDir, "uploads")), true);
  assert.equal(fs.existsSync(uploadDir), true);
  assert.equal(fs.existsSync(outside), true);
});

test("routes: /weather/forecast returns HTTP 200 with stale metadata on expired cache and HTTP 503 on cold-cache outage", async () => {
  const { handle } = require("../src/routes");
  const weather = require("../src/weather");
  const origFetch = global.fetch;
  const origDisabled = process.env.WEATHER_UPSTREAM;
  delete process.env.WEATHER_UPSTREAM;

  const callForecast = async (cid) => {
    let status = 0;
    let body = "";
    const req = { method: "GET", headers: { host: "127.0.0.1:17841" }, socket: { remoteAddress: "127.0.0.1" } };
    const res = {
      writeHead(code) { status = code; },
      end(chunk) { body = chunk ? String(chunk) : ""; },
    };
    const u = new URL(`http://127.0.0.1:17841/weather/forecast?lang=zh-CN&cid=${encodeURIComponent(cid)}`);
    await handle(req, res, u, {}, Buffer.alloc(0));
    return { status, json: JSON.parse(body) };
  };

  try {
    db.db.prepare("DELETE FROM kv WHERE key LIKE ?").run(`${weather.FORECAST_CACHE_PREFIX}%`);
    // 1. Cold-cache upstream failure -> HTTP 503, no fabricated temperatures.
    global.fetch = async () => { throw new Error("upstream down"); };
    const coldBj = await callForecast("101010100");
    const coldNyc = await callForecast("geo:40.7128,-74.006");
    assert.equal(coldBj.status, 503);
    assert.equal(coldNyc.status, 503);
    assert.equal(coldBj.json.forecast, null);
    assert.equal(coldBj.json.unavailable, true);
    assert.equal(coldBj.json.error, "weather_unavailable");
    assert.equal(coldBj.json.message, weather.WEATHER_UNAVAILABLE_MESSAGE);
    assert.equal(coldNyc.json.forecast, null);
    assert.equal(coldNyc.json.unavailable, true);

    // 2. Seed an expired cached real forecast for New York -> HTTP 200 with stale: true & original updatedAt.
    const oldTs = Date.now() - weather.FORECAST_TTL_MS - 300_000;
    const nycKey = `${weather.FORECAST_CACHE_PREFIX}geo:40.7128,-74.006`;
    db.kvSet(nycKey, JSON.stringify({
      ts: oldTs,
      data: {
        timezone: "America/New_York",
        forecast: {
          items: [{ time: "2026-12-29", date: "2026-12-29", conditionCode: "100", tmpMax: 4, tmpMin: -3, windScale: "2级" }],
        },
      },
    }));
    const staleNyc = await callForecast("geo:40.7128,-74.006");
    assert.equal(staleNyc.status, 200);
    assert.equal(staleNyc.json.stale, true);
    assert.equal(staleNyc.json.source, "cache");
    assert.equal(staleNyc.json.updatedAt, oldTs);
    assert.equal(staleNyc.json.forecast.cid, "geo:40.7128,-74.006");
    assert.equal(staleNyc.json.forecast.items[0].tmpMax, 4);
  } finally {
    global.fetch = origFetch;
    if (origDisabled !== undefined) process.env.WEATHER_UPSTREAM = origDisabled;
    else delete process.env.WEATHER_UPSTREAM;
    db.db.prepare("DELETE FROM kv WHERE key LIKE ?").run(`${weather.FORECAST_CACHE_PREFIX}%`);
  }
});

test("db: withImmediateTransaction commits, aborts cleanly, rolls back on throw, and supports nested savepoints", () => {
  const uid = "u-tx-test";
  // 1. Normal commit (including addBackup's inner SAVEPOINT sp_add_backup)
  const committed = db.withImmediateTransaction(() => {
    db.addBackup(uid, "auto", "3001", "pc", ["note"], 3001, ["note"]);
    return "ok";
  });
  assert.equal(committed, "ok");
  assert.equal(db.db.isTransaction, false);
  assert.deepEqual(db.getStoreRevs(uid, "auto"), { note: "3001" });

  // 2. Clean abort rolls back inner writes and returns the abort value
  const aborted = db.withImmediateTransaction(({ abort }) => {
    db.addBackup(uid, "auto", "3002", "pc", ["note"], 3002, ["note"]);
    assert.equal(db.getStoreRevs(uid, "auto").note, "3002");
    abort({ conflict: true });
  });
  assert.deepEqual(aborted, { conflict: true });
  assert.equal(db.db.isTransaction, false);
  assert.equal(db.findBackup(uid, "auto", "3002"), null);
  assert.deepEqual(db.getStoreRevs(uid, "auto"), { note: "3001" });

  // 3. Thrown error rolls back writes and rethrows
  assert.throws(() => {
    db.withImmediateTransaction(() => {
      db.addBackup(uid, "auto", "3003", "pc", ["note"], 3003, ["note"]);
      throw new Error("boom");
    });
  }, /boom/);
  assert.equal(db.db.isTransaction, false);
  assert.equal(db.findBackup(uid, "auto", "3003"), null);

  // 4. Nested transaction uses SAVEPOINT: inner abort rolls back only inner writes
  const nestedRes = db.withImmediateTransaction(() => {
    db.addBackup(uid, "auto", "3004", "pc", ["setting"], 3004, ["setting"]);
    const inner = db.withImmediateTransaction(({ abort }) => {
      db.addBackup(uid, "auto", "3005", "pc", ["todo"], 3005, ["todo"]);
      abort("inner-aborted");
    });
    assert.equal(inner, "inner-aborted");
    return "outer-committed";
  });
  assert.equal(nestedRes, "outer-committed");
  assert.equal(db.db.isTransaction, false);
  assert.ok(db.findBackup(uid, "auto", "3004"));
  assert.equal(db.findBackup(uid, "auto", "3005"), null);
  assert.deepEqual(db.getStoreRevs(uid, "auto"), { note: "3001", setting: "3004" });
});

test("routes: POST /v2/sync/done optimistic CAS (expected_revs), conflict cleanup, and idempotent retry", async () => {
  const { handle } = require("../src/routes");
  const user = db.createUser({ email: "cas-unit@test.local", password: "x", name: "CAS" });
  const { token } = issueTokens(user.uid);
  const syncBase = path.join(cfg.uploadDir, "sync", user.uid, "auto");

  const stageFiles = (recId, map) => {
    const dir = path.join(syncBase, String(recId));
    fs.mkdirSync(dir, { recursive: true });
    for (const [k, v] of Object.entries(map)) {
      fs.writeFileSync(path.join(dir, `${k}.json`), JSON.stringify(v));
    }
    return dir;
  };
  const callDone = async (body) => {
    const req = {
      method: "POST",
      headers: { host: "127.0.0.1:17841", authorization: `Bearer ${token}` },
      socket: { remoteAddress: "127.0.0.1" },
    };
    const res = mockRes();
    const u = new URL("http://127.0.0.1:17841/v2/sync/done");
    await handle(req, res, u, body, Buffer.from(JSON.stringify(body)));
    return { status: res.status, json: JSON.parse(res.body) };
  };

  // T0 initial commit with expected_revs: ""
  stageFiles(1700000000000, { note: { v: 0 }, setting: { v: 0 } });
  const r0 = await callDone({
    type: "auto", keys: "note,setting", record_time: 1700000000000,
    expected_revs: { note: "", setting: "" },
  });
  assert.equal(r0.status, 200);
  assert.equal(r0.json.code, 0);
  assert.deepEqual(r0.json.data.store_revs, { note: "1700000000000", setting: "1700000000000" });

  // T1 Device A updates note with matching expected_revs
  stageFiles(1700000000100, { note: { v: "A1" } });
  const r1 = await callDone({
    type: "auto", keys: "note", record_time: 1700000000100,
    expected_revs: { note: "1700000000000" },
  });
  assert.equal(r1.json.code, 0);
  assert.deepEqual(r1.json.data.store_revs, { note: "1700000000100", setting: "1700000000000" });

  // Stale Device B tries to upload note with T0 -> 4009 + rejected dir removed + A's snapshot intact
  const staleDir = stageFiles(1700000000200, { note: { v: "B-stale" } });
  const rStale = await callDone({
    type: "auto", keys: "note", record_time: 1700000000200,
    expected_revs: { note: "1700000000000" },
  });
  assert.equal(rStale.status, 200);
  assert.equal(rStale.json.code, 4009);
  assert.equal(rStale.json.message, "sync conflict");
  assert.deepEqual(rStale.json.data.conflict_keys, ["note"]);
  assert.deepEqual(rStale.json.data.store_revs, { note: "1700000000100", setting: "1700000000000" });
  assert.deepEqual(rStale.json.meta.map((m) => m._id), ["1700000000100", "1700000000000"]);
  assert.equal(fs.existsSync(staleDir), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(syncBase, "1700000000100", "note.json"), "utf8")), { v: "A1" });

  // Empty expected_revs ("") when cloud has T1 -> 4009 + dir removed
  const emptyDir = stageFiles(1700000000250, { note: { v: "B-empty" } });
  const rEmpty = await callDone({
    type: "auto", keys: "note", record_time: 1700000000250,
    expected_revs: { note: "" },
  });
  assert.equal(rEmpty.json.code, 4009);
  assert.deepEqual(rEmpty.json.data.conflict_keys, ["note"]);
  assert.equal(fs.existsSync(emptyDir), false);

  // Partial non-conflicting upload: Device B uploads setting at T0 -> succeeds with note=T1, setting=T2
  stageFiles(1700000000300, { setting: { v: "B2" } });
  const r2 = await callDone({
    type: "auto", keys: "setting", record_time: 1700000000300,
    expected_revs: { setting: "1700000000000" },
  });
  assert.equal(r2.json.code, 0);
  assert.deepEqual(r2.json.data.store_revs, { note: "1700000000100", setting: "1700000000300" });

  // Idempotent duplicate retry of T1 with original expected_revs -> code 0 (not 4009)
  const rRetry = await callDone({
    type: "auto", keys: "note", record_time: 1700000000100,
    expected_revs: { note: "1700000000000" },
  });
  assert.equal(rRetry.json.code, 0);
  assert.equal(rRetry.json.meta.filter((m) => m._id === "1700000000100").length, 1);
  assert.equal(fs.existsSync(path.join(syncBase, "1700000000100", "note.json")), true);

  // Omitted & invalid expected_revs -> legacy backward-compatible commit
  stageFiles(1700000000400, { note: { v: "legacy" } });
  const rLegacy = await callDone({ type: "auto", keys: "note", record_time: 1700000000400 });
  assert.equal(rLegacy.json.code, 0);
  assert.equal(rLegacy.json.data.store_revs.note, "1700000000400");

  stageFiles(1700000000500, { note: { v: "legacy-invalid-rev" } });
  const rBadRev = await callDone({
    type: "auto", keys: "note", record_time: 1700000000500,
    expected_revs: "invalid",
  });
  assert.equal(rBadRev.json.code, 0);
  assert.equal(rBadRev.json.data.store_revs.note, "1700000000500");
});

test("weather: forecast.cid backfill, strict upstream validation (null/short/NaN/bad-date rejected, 0C accepted), and recovery", async () => {
  const weather = require("../src/weather");
  const origFetch = global.fetch;
  const origDisabled = process.env.WEATHER_UPSTREAM;
  delete process.env.WEATHER_UPSTREAM;

  const dates = ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-05"];
  const makeDaily = (overrides = {}) => Object.assign({
    time: dates.slice(),
    weathercode: dates.map(() => 2),
    temperature_2m_max: dates.map(() => 19),
    temperature_2m_min: dates.map(() => 12),
    windspeed_10m_max: dates.map(() => 8),
    winddirection_10m_dominant: dates.map(() => 15),
  }, overrides);
  const respondDaily = (daily) => async () => ({
    ok: true,
    status: 200,
    json: async () => ({ timezone: "Asia/Shanghai", daily }),
  });

  try {
    db.db.prepare("DELETE FROM kv WHERE key LIKE ?").run(`${weather.FORECAST_CACHE_PREFIX}%`);

    // 1. All-null daily numeric fields must be rejected (never cached as 0C) and recover on next valid call.
    global.fetch = respondDaily(makeDaily({
      weathercode: dates.map(() => null),
      temperature_2m_max: dates.map(() => null),
      temperature_2m_min: dates.map(() => null),
      windspeed_10m_max: dates.map(() => null),
      winddirection_10m_dominant: dates.map(() => null),
    }));
    const nullRes = await weather.getForecast("101020100");
    assert.equal(nullRes.unavailable, true);
    assert.equal(nullRes.forecast, null);
    assert.equal(weather.cacheGetStale(`${weather.FORECAST_CACHE_PREFIX}101020100`), null);

    global.fetch = respondDaily(makeDaily());
    const recoveredNull = await weather.getForecast("101020100");
    assert.equal(recoveredNull.unavailable, undefined);
    assert.equal(recoveredNull.source, "open-meteo");
    assert.equal(recoveredNull.forecast.cid, "101020100");
    assert.equal(recoveredNull.forecast.items[0].tmpMax, 19);

    // 2. Empty / truncated numeric arrays must be rejected (no NaN) and recover on next valid call.
    global.fetch = respondDaily(makeDaily({
      weathercode: [],
      temperature_2m_max: [],
      temperature_2m_min: [],
      windspeed_10m_max: [],
      winddirection_10m_dominant: [],
    }));
    const gapRes = await weather.getForecast("101210101");
    assert.equal(gapRes.unavailable, true);
    assert.equal(gapRes.forecast, null);
    assert.equal(weather.cacheGetStale(`${weather.FORECAST_CACHE_PREFIX}101210101`), null);

    global.fetch = respondDaily(makeDaily({ temperature_2m_max: [19, 20] })); // short array (< 7)
    const shortRes = await weather.getForecast("101210101");
    assert.equal(shortRes.unavailable, true);
    assert.equal(shortRes.forecast, null);

    global.fetch = respondDaily(makeDaily());
    const recoveredGap = await weather.getForecast("101210101");
    assert.equal(recoveredGap.forecast.cid, "101210101");
    assert.equal(recoveredGap.forecast.items[0].tmpMax, 19);
    assert.equal(recoveredGap.forecast.items[0].tmp_max, "19");

    // 3. Valid numeric 0 values (0C, WMO 0, 0 km/h, 0 deg) MUST be accepted and cached.
    global.fetch = respondDaily(makeDaily({
      weathercode: dates.map(() => 0),
      temperature_2m_max: dates.map(() => 0),
      temperature_2m_min: dates.map(() => 0),
      windspeed_10m_max: dates.map(() => 0),
      winddirection_10m_dominant: dates.map(() => 0),
    }));
    const zeroRes = await weather.getForecast("101010100");
    assert.equal(zeroRes.unavailable, undefined);
    assert.equal(zeroRes.source, "open-meteo");
    assert.equal(zeroRes.forecast.cid, "101010100");
    assert.equal(zeroRes.forecast.items[0].tmpMax, 0);
    assert.equal(zeroRes.forecast.items[0].tmpMin, 0);
    assert.equal(zeroRes.forecast.items[0].tmp_max, "0");
    assert.equal(zeroRes.forecast.items[0].conditionCode, "100");
    assert.equal(zeroRes.forecast.items[0].windScale, "0级");
    assert.equal(zeroRes.forecast.items[0].wind_dir, "北风");

    // 4. Invalid calendar date / string / non-finite values fall back to valid expired stale cache without overwriting it.
    const oldTs = Date.now() - weather.FORECAST_TTL_MS - 120_000;
    const szKey = `${weather.FORECAST_CACHE_PREFIX}101280601`;
    db.kvSet(szKey, JSON.stringify({
      ts: oldTs,
      data: {
        timezone: "Asia/Shanghai",
        forecast: {
          // Legacy entry intentionally missing `cid` to verify backfill.
          items: [{ time: "2026-12-30", date: "2026-12-30", conditionCode: "101", tmpMax: 21, tmpMin: 15, windScale: "2级" }],
        },
      },
    }));
    for (const badDaily of [
      makeDaily({ time: ["2026-02-30", ...dates.slice(1)] }),
      makeDaily({ temperature_2m_max: ["19", ...dates.slice(1).map(() => 19)] }),
      makeDaily({ windspeed_10m_max: [undefined, ...dates.slice(1).map(() => 8)] }),
      makeDaily({ winddirection_10m_dominant: [Number.POSITIVE_INFINITY, ...dates.slice(1).map(() => 15)] }),
    ]) {
      global.fetch = respondDaily(badDaily);
      const staleFallback = await weather.getForecast("101280601");
      assert.equal(staleFallback.stale, true);
      assert.equal(staleFallback.source, "cache");
      assert.equal(staleFallback.updatedAt, oldTs);
      assert.equal(staleFallback.forecast.cid, "101280601");
      assert.equal(staleFallback.forecast.items[0].tmpMax, 21);
    }

    // 5. Poisoned legacy cache entry with NaN / null tmpMax is ignored rather than served.
    const whKey = `${weather.FORECAST_CACHE_PREFIX}101200101`;
    db.kvSet(whKey, JSON.stringify({
      ts: Date.now(),
      data: {
        forecast: {
          items: [{ time: "2026-12-30", date: "2026-12-30", conditionCode: "101", tmpMax: null, tmpMin: null, tmp_max: "NaN" }],
        },
      },
    }));
    global.fetch = respondDaily(makeDaily({ temperature_2m_max: dates.map(() => 17) }));
    const cleanedWh = await weather.getForecast("101200101");
    assert.equal(cleanedWh.source, "open-meteo");
    assert.equal(cleanedWh.forecast.cid, "101200101");
    assert.equal(cleanedWh.forecast.items[0].tmpMax, 17);
  } finally {
    global.fetch = origFetch;
    if (origDisabled !== undefined) process.env.WEATHER_UPSTREAM = origDisabled;
    else delete process.env.WEATHER_UPSTREAM;
    db.db.prepare("DELETE FROM kv WHERE key LIKE ?").run(`${weather.FORECAST_CACHE_PREFIX}%`);
  }
});

test("upload-cleanup: fail-closed on unreadable/oversized backups, in-flight backup protection, and unlink_error retry", () => {
  const {
    findReferencedKeys,
    cleanupRemovedWallpaperUploads,
    reclaimPendingUploads,
  } = require("../src/upload-cleanup");
  const base = path.join(TMP, "cleanup-failclosed-test");
  const uploadDir = path.join(base, "uploads");
  const uid = "u_fc_1";
  const pending = new Set();
  const committed = { auto: [], manual: [] };
  const makeDeps = (extra = {}) => Object.assign({
    uploadDir,
    listLibraries: () => [],
    findUserByUid: () => ({ uid, avatar: "" }),
    listBackupRecordIds: (_uid, type) => committed[type] || [],
    syncTypeDir: (_uid, type) => path.join(uploadDir, "sync", uid, type),
    addPendingUploadDelete: (_uid, key) => pending.add(key),
    removePendingUploadDelete: (_uid, key) => pending.delete(key),
    listPendingUploadDeletes: () => [...pending],
  }, extra);
  const putUpload = (name) => {
    const rel = `uploads/custom-wallpaper-library/${uid}/lib1/${name}`;
    const fp = path.join(uploadDir, rel);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, "img-bytes");
    return { rel, fp, item: { key: rel, url: `http://127.0.0.1:17841/files/${rel}` } };
  };

  // 1. Oversized backup file (> maxBackupScanBytes) -> uncertain -> fail-closed deferral.
  const fBig = putUpload("big-ref.png");
  const bigDir = path.join(uploadDir, "sync", uid, "auto", "1700000001000");
  fs.mkdirSync(bigDir, { recursive: true });
  fs.writeFileSync(path.join(bigDir, "wallpaper.json"), JSON.stringify({ url: "http://127.0.0.1/other.png", pad: "x".repeat(64) }));
  committed.auto = ["1700000001000"];
  const refBig = findReferencedKeys(uid, new Set([fBig.rel]), makeDeps({ maxBackupScanBytes: 16 }));
  assert.equal(refBig.uncertain.has(fBig.rel), true);
  const cBig = cleanupRemovedWallpaperUploads(uid, [fBig.item], makeDeps({ maxBackupScanBytes: 16 }));
  assert.deepEqual(cBig.unlinked, []);
  assert.deepEqual(cBig.deferred, [fBig.rel]);
  assert.equal(pending.has(fBig.rel), true);
  assert.equal(fs.existsSync(fBig.fp), true);
  // Once normal limit applies and backup does not reference fBig, reclaim unlinks it.
  const rBig = reclaimPendingUploads(uid, makeDeps());
  assert.deepEqual(rBig.unlinked, [fBig.rel]);
  assert.equal(pending.has(fBig.rel), false);
  assert.equal(fs.existsSync(fBig.fp), false);
  fs.rmSync(bigDir, { recursive: true, force: true });
  committed.auto = [];

  // 2. In-flight unconfirmed backup on disk (NOT in committed DB list) protects image.
  const fInf = putUpload("inflight.png");
  const infDir = path.join(uploadDir, "sync", uid, "auto", "1700000002000");
  fs.mkdirSync(infDir, { recursive: true });
  fs.writeFileSync(path.join(infDir, "wallpaper.json"), JSON.stringify({ url: fInf.item.url }));
  const refInf = findReferencedKeys(uid, new Set([fInf.rel]), makeDeps());
  assert.equal(refInf.elsewhere.has(fInf.rel), true);
  assert.equal(refInf.uncertain.size, 0);
  const cInf = cleanupRemovedWallpaperUploads(uid, [fInf.item], makeDeps());
  assert.deepEqual(cInf.unlinked, []);
  assert.deepEqual(cInf.deferred, [fInf.rel]);
  assert.equal(fs.existsSync(fInf.fp), true);
  // Once the in-flight dir is removed (pruned or rejected), reclaim unlinks it.
  fs.rmSync(infDir, { recursive: true, force: true });
  const rInf = reclaimPendingUploads(uid, makeDeps());
  assert.deepEqual(rInf.unlinked, [fInf.rel]);
  assert.equal(fs.existsSync(fInf.fp), false);

  // 3. Unreadable backup .json file & transient unlink_error (non-root POSIX permission test).
  if (typeof process.getuid === "function" && process.getuid() !== 0) {
    const fUnr = putUpload("unreadable.png");
    const unrDir = path.join(uploadDir, "sync", uid, "auto", "1700000003000");
    const unrFile = path.join(unrDir, "wallpaper.json");
    fs.mkdirSync(unrDir, { recursive: true });
    fs.writeFileSync(unrFile, JSON.stringify({ url: fUnr.item.url }));
    committed.auto = ["1700000003000"];
    const origFileMode = fs.statSync(unrFile).mode & 0o777;
    try {
      fs.chmodSync(unrFile, 0o000);
      const refUnr = findReferencedKeys(uid, new Set([fUnr.rel]), makeDeps());
      assert.equal(refUnr.uncertain.has(fUnr.rel), true);
      const cUnr = cleanupRemovedWallpaperUploads(uid, [fUnr.item], makeDeps());
      assert.deepEqual(cUnr.unlinked, []);
      assert.deepEqual(cUnr.deferred, [fUnr.rel]);
      assert.equal(pending.has(fUnr.rel), true);
      assert.equal(fs.existsSync(fUnr.fp), true);
    } finally {
      fs.chmodSync(unrFile, origFileMode);
      fs.rmSync(unrDir, { recursive: true, force: true });
      committed.auto = [];
    }
    const rUnr = reclaimPendingUploads(uid, makeDeps());
    assert.deepEqual(rUnr.unlinked, [fUnr.rel]);
    assert.equal(fs.existsSync(fUnr.fp), false);

    // 4. Transient unlink_error on upload parent dir queues pending delete and retries cleanly once writable.
    const fRetry = putUpload("retry.png");
    const parentDir = path.dirname(fRetry.fp);
    const origDirMode = fs.statSync(parentDir).mode & 0o777;
    try {
      fs.chmodSync(parentDir, 0o500);
      const cRetry = cleanupRemovedWallpaperUploads(uid, [fRetry.item], makeDeps());
      assert.deepEqual(cRetry.unlinked, []);
      assert.deepEqual(cRetry.deferred, [fRetry.rel]);
      assert.equal(pending.has(fRetry.rel), true);
      assert.equal(fs.existsSync(fRetry.fp), true);
    } finally {
      fs.chmodSync(parentDir, origDirMode);
    }
    const rRetry = reclaimPendingUploads(uid, makeDeps());
    assert.deepEqual(rRetry.unlinked, [fRetry.rel]);
    assert.equal(pending.has(fRetry.rel), false);
    assert.equal(fs.existsSync(fRetry.fp), false);
  }
});

test("routes: serveWeb sets no-cache for HTML/serviceworker/unversioned scripts and max-age=600 for versioned scripts", async () => {
  const { handle } = require("../src/routes");
  const headWeb = async (rawPath) => {
    const req = { method: "HEAD", headers: { host: "127.0.0.1:17841" }, socket: { remoteAddress: "127.0.0.1" } };
    const res = mockRes();
    await handle(req, res, new URL(`http://127.0.0.1:17841${rawPath}`), {}, Buffer.alloc(0));
    return res;
  };
  const rIndex = await headWeb("/");
  assert.equal(rIndex.status, 200);
  assert.equal(rIndex.headers["Cache-Control"], "no-cache");

  const rReg = await headWeb("/user-register/");
  assert.equal(rReg.status, 200);
  assert.equal(rReg.headers["Cache-Control"], "no-cache");

  const rSw = await headWeb("/serviceworker.js?v=0.0.5");
  assert.equal(rSw.status, 200);
  assert.equal(rSw.headers["Cache-Control"], "no-cache");

  const rUnver = await headWeb("/private-sites.js");
  assert.equal(rUnver.status, 200);
  assert.equal(rUnver.headers["Cache-Control"], "no-cache");

  const rVer = await headWeb("/private-sites.js?v=0.0.5-1234abcd");
  assert.equal(rVer.status, 200);
  assert.equal(rVer.headers["Cache-Control"], "public, max-age=600");
});

test("routes: carryForward aborts commit on link+copy failure and statFileStrict distinguishes EACCES from ENOENT", async () => {
  const { handle } = require("../src/routes");
  const user = db.createUser({ email: "carry-strict@test.local", password: "x", name: "CarryStrict" });
  const { token } = issueTokens(user.uid);
  const syncBase = path.join(cfg.uploadDir, "sync", user.uid, "auto");

  const stageFiles = (recId, map) => {
    const dir = path.join(syncBase, String(recId));
    fs.mkdirSync(dir, { recursive: true });
    for (const [k, v] of Object.entries(map)) {
      fs.writeFileSync(path.join(dir, `${k}.json`), JSON.stringify(v));
    }
    return dir;
  };
  const callApi = async (method, urlPath, body = {}) => {
    const req = {
      method,
      headers: { host: "127.0.0.1:17841", authorization: `Bearer ${token}` },
      socket: { remoteAddress: "127.0.0.1" },
    };
    const res = mockRes();
    await handle(req, res, new URL(`http://127.0.0.1:17841${urlPath}`), body, Buffer.from(JSON.stringify(body)));
    return { status: res.status, json: JSON.parse(res.body) };
  };

  stageFiles(1710000000000, { note: { list: [{ id: "n1", title: "keep", content: "<p>keep</p>" }], checkedId: "n1" } });
  const r0 = await callApi("POST", "/v2/sync/done", {
    type: "auto", keys: "note", record_time: 1710000000000, expected_revs: { note: "" },
  });
  assert.equal(r0.status, 200);
  assert.equal(r0.json.code, 0);

  // Simulate both linkSync and copyFileSync failing while carrying forward `note.json`.
  const failDir = stageFiles(1710000000100, { setting: { pagin: true } });
  const origLink = fs.linkSync;
  const origCopy = fs.copyFileSync;
  try {
    fs.linkSync = (src, dst, ...args) => {
      if (String(dst).endsWith("note.json")) throw Object.assign(new Error("ENOTSUP"), { code: "ENOTSUP" });
      return origLink.call(fs, src, dst, ...args);
    };
    fs.copyFileSync = (src, dst, ...args) => {
      if (String(dst).endsWith("note.json")) throw Object.assign(new Error("EIO"), { code: "EIO" });
      return origCopy.call(fs, src, dst, ...args);
    };
    const rFail = await callApi("POST", "/v2/sync/done", {
      type: "auto", keys: "setting", record_time: 1710000000100, expected_revs: { setting: "" },
    });
    assert.equal(rFail.status, 500);
    assert.equal(rFail.json.code, 5000);
  } finally {
    fs.linkSync = origLink;
    fs.copyFileSync = origCopy;
  }
  assert.equal(fs.existsSync(failDir), false);
  assert.deepEqual(db.listBackups(user.uid, "auto").map((r) => r.id), ["1710000000000"]);

  // Simulate transient EIO on statSync during GET /v2/sync/list -> HTTP 500 (never marks `note` missing).
  const origStat = fs.statSync;
  try {
    fs.statSync = (p, ...args) => {
      if (String(p).includes(path.join("sync", user.uid, "auto", "1710000000000", "note.json"))) {
        throw Object.assign(new Error("simulated EIO"), { code: "EIO" });
      }
      return origStat.call(fs, p, ...args);
    };
    const rListErr = await callApi("GET", "/v2/sync/list");
    assert.equal(rListErr.status, 500);
    assert.equal(rListErr.json.code, 5000);
  } finally {
    fs.statSync = origStat;
  }
  const rListOk = await callApi("GET", "/v2/sync/list");
  assert.equal(rListOk.status, 200);
  assert.equal(rListOk.json.meta.missing.includes("note"), false);
});

test("routes: missing-store restoration separates store_revs (CAS) from fresh_revs (download trigger)", async () => {
  const { handle } = require("../src/routes");
  const user = db.createUser({ email: "restore-cas@test.local", password: "x", name: "RestoreCAS" });
  const { token } = issueTokens(user.uid);
  const syncBase = path.join(cfg.uploadDir, "sync", user.uid, "auto");

  const stageFiles = (recId, map) => {
    const dir = path.join(syncBase, String(recId));
    fs.mkdirSync(dir, { recursive: true });
    for (const [k, v] of Object.entries(map)) {
      fs.writeFileSync(path.join(dir, `${k}.json`), JSON.stringify(v));
    }
    return dir;
  };
  const callApi = async (method, urlPath, body = {}) => {
    const req = {
      method,
      headers: { host: "127.0.0.1:17841", authorization: `Bearer ${token}` },
      socket: { remoteAddress: "127.0.0.1" },
    };
    const res = mockRes();
    await handle(req, res, new URL(`http://127.0.0.1:17841${urlPath}`), body, Buffer.from(JSON.stringify(body)));
    return { status: res.status, json: JSON.parse(res.body) };
  };

  // Seed cloud with only `setting` so `note` is missing (use current timestamps so in-flight dirB is not treated as an >2h orphan).
  const t0 = Date.now();
  const tA = t0 + 100;
  const tB = t0 + 101;
  stageFiles(t0, { setting: { pagin: true } });
  const rSeed = await callApi("POST", "/v2/sync/done", {
    type: "auto", keys: "setting", record_time: t0, expected_revs: { setting: "" },
  });
  assert.equal(rSeed.json.code, 0);

  // Two concurrent clients restore `note` with expected_revs: { note: "" }.
  stageFiles(tA, { note: { list: [{ id: "a", title: "A" }], checkedId: "a" } });
  const dirB = stageFiles(tB, { note: { list: [{ id: "b", title: "B" }], checkedId: "b" } });
  const rA = await callApi("POST", "/v2/sync/done", {
    type: "auto", keys: "note", record_time: tA, expected_revs: { note: "" },
  });
  assert.equal(rA.json.code, 0);
  assert.deepEqual(rA.json.data.store_revs, { setting: String(t0), note: String(tA) });
  assert.deepEqual(rA.json.data.fresh_revs, { setting: String(t0) });

  const rList = await callApi("GET", "/v2/sync/list");
  assert.deepEqual(rList.json.meta.store_revs, { setting: String(t0), note: String(tA) });
  assert.deepEqual(rList.json.meta.fresh_revs, { setting: String(t0) });
  assert.equal(rList.json.meta.missing.includes("note"), false);

  const rB = await callApi("POST", "/v2/sync/done", {
    type: "auto", keys: "note", record_time: tB, expected_revs: { note: "" },
  });
  assert.equal(rB.json.code, 4009);
  assert.deepEqual(rB.json.data.conflict_keys, ["note"]);
  assert.deepEqual(rB.json.data.store_revs, { setting: String(t0), note: String(tA) });
  assert.deepEqual(rB.json.data.fresh_revs, { setting: String(t0) });
  assert.equal(fs.existsSync(dirB), false);

  // Already-synced device passing base=t0 is not forced to download restored `note`.
  const rDl = await callApi("GET", `/v2/sync/download_url?id=latest&type=auto&keys=all&base=${t0}`);
  assert.equal(rDl.json.code, 0);
  assert.deepEqual(rDl.json.data, []);
});

test("routes: legacy stale note click-overwrite guard protects newer notes while keeping real legacy edits working", async () => {
  const { handle } = require("../src/routes");
  const user = db.createUser({ email: "legacy-note@test.local", password: "x", name: "LegacyNote" });
  const { token } = issueTokens(user.uid);
  const syncBase = path.join(cfg.uploadDir, "sync", user.uid, "auto");

  const stageFiles = (recId, map) => {
    const dir = path.join(syncBase, String(recId));
    fs.mkdirSync(dir, { recursive: true });
    for (const [k, v] of Object.entries(map)) {
      fs.writeFileSync(path.join(dir, `${k}.json`), JSON.stringify(v));
    }
    return dir;
  };
  const callDone = async (body) => {
    const req = {
      method: "POST",
      headers: { host: "127.0.0.1:17841", authorization: `Bearer ${token}` },
      socket: { remoteAddress: "127.0.0.1" },
    };
    const res = mockRes();
    await handle(req, res, new URL("http://127.0.0.1:17841/v2/sync/done"), body, Buffer.from(JSON.stringify(body)));
    return { status: res.status, json: JSON.parse(res.body) };
  };

  const list1 = [{ id: "n1", title: "one", content: "<p>one</p>" }, { id: "n2", title: "two", content: "<p>two</p>" }];
  const list2 = [{ id: "n3", title: "new-on-A", content: "<p>new</p>" }, ...list1];
  stageFiles(1730000000000, { note: { list: list1, checkedId: "n1" }, setting: { pagin: false } });
  assert.equal((await callDone({ type: "auto", keys: "note,setting", record_time: 1730000000000, expected_revs: { note: "", setting: "" } })).json.code, 0);

  stageFiles(1730000000100, { note: { list: list2, checkedId: "n3" } });
  assert.equal((await callDone({ type: "auto", keys: "note", record_time: 1730000000100, expected_revs: { note: "1730000000000" } })).json.code, 0);

  // Legacy client clicks `n2` on stale list1 (no expected_revs) -> 4009 and upload dir deleted.
  const staleDir = stageFiles(1730000000200, { note: { list: list1, checkedId: "n2" } });
  const rStale = await callDone({ type: "auto", keys: "note", record_time: 1730000000200 });
  assert.equal(rStale.json.code, 4009);
  assert.deepEqual(rStale.json.data.conflict_keys, ["note"]);
  assert.equal(fs.existsSync(staleDir), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(syncBase, "1730000000100", "note.json"), "utf8")).list.length, 3);

  // Legacy client later toggles setting while stale click-only `note` is still queued -> drops stale note, commits setting, preserves list2.
  stageFiles(1730000000300, { note: { list: list1, checkedId: "n2" }, setting: { pagin: true } });
  const rMixed = await callDone({ type: "auto", keys: "note,setting", record_time: 1730000000300 });
  assert.equal(rMixed.json.code, 0);
  assert.equal(rMixed.json.data.store_revs.note, "1730000000100");
  assert.equal(rMixed.json.data.store_revs.setting, "1730000000300");
  assert.equal(JSON.parse(fs.readFileSync(path.join(syncBase, "1730000000300", "note.json"), "utf8")).list.length, 3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(syncBase, "1730000000300", "setting.json"), "utf8")).pagin, true);

  // Legacy client clicks a note on the newest snapshot (identical list2, only checkedId changed) -> code 0 noop without rotating history.
  const noopDir = stageFiles(1730000000400, { note: { list: list2, checkedId: "n1" } });
  const rNoop = await callDone({ type: "auto", keys: "note", record_time: 1730000000400 });
  assert.equal(rNoop.json.code, 0);
  assert.equal(rNoop.json.meta[0]._id, "1730000000300");
  assert.equal(fs.existsSync(noopDir), false);

  // Genuine legacy content edit (new list3) still succeeds without expected_revs.
  const list3 = [{ id: "n4", title: "legacy-edit", content: "<p>edited</p>" }, ...list2];
  stageFiles(1730000000500, { note: { list: list3, checkedId: "n4" } });
  const rEdit = await callDone({ type: "auto", keys: "note", record_time: 1730000000500 });
  assert.equal(rEdit.json.code, 0);
  assert.equal(rEdit.json.data.store_revs.note, "1730000000500");
  assert.equal(JSON.parse(fs.readFileSync(path.join(syncBase, "1730000000500", "note.json"), "utf8")).list.length, 4);
});

test("upload-cleanup & routes: POST /v2/upload/discard unlinks unreferenced note images, defers referenced, and enforces auth/ownership", async () => {
  const { handle } = require("../src/routes");
  const { cleanupDiscardedUploads } = require("../src/upload-cleanup");
  const userA = db.createUser({ email: "discard-a@test.local", password: "x", name: "DiscardA" });
  const userB = db.createUser({ email: "discard-b@test.local", password: "x", name: "DiscardB" });
  const { token: tokA } = issueTokens(userA.uid);

  const callDiscard = async (body, authToken) => {
    const req = {
      method: "POST",
      headers: Object.assign({ host: "127.0.0.1:17841" }, authToken ? { authorization: `Bearer ${authToken}` } : {}),
      socket: { remoteAddress: "127.0.0.1" },
    };
    const res = mockRes();
    await handle(req, res, new URL("http://127.0.0.1:17841/v2/upload/discard"), body, Buffer.from(JSON.stringify(body)));
    return { status: res.status, json: JSON.parse(res.body) };
  };

  // Unauthenticated -> 3010
  const rUnauth = await callDiscard({ key: `infinity-notes-img/${userA.uid}/x.png` }, null);
  assert.equal(rUnauth.json.code, 3010);

  // Unreferenced note image -> unlinked immediately
  const relA = `uploads/infinity-notes-img/${userA.uid}/drop1.png`;
  const fpA = path.join(cfg.uploadDir, relA);
  fs.mkdirSync(path.dirname(fpA), { recursive: true });
  fs.writeFileSync(fpA, Buffer.from("pngdata"));
  const rDrop = await callDiscard({ key: `infinity-notes-img/${userA.uid}/drop1.png`, url: `http://127.0.0.1:17841/files/${relA}` }, tokA);
  assert.equal(rDrop.json.code, 0);
  assert.deepEqual(rDrop.json.data, { unlinked: [relA], kept: [], deferred: [] });
  assert.equal(fs.existsSync(fpA), false);

  // Cross-user file and non-owned paths refused
  const relB = `uploads/infinity-notes-img/${userB.uid}/keepb.png`;
  const fpB = path.join(cfg.uploadDir, relB);
  fs.mkdirSync(path.dirname(fpB), { recursive: true });
  fs.writeFileSync(fpB, Buffer.from("pngdata"));
  const rCross = await callDiscard({
    key: `infinity-notes-img/${userB.uid}/keepb.png`,
    keys: [`uploads/custom-icon/_anon/z.png`, `avatars/${userA.uid}/a.png`, `sync/${userA.uid}/auto/1/note.json`],
  }, tokA);
  assert.equal(rCross.json.code, 0);
  assert.deepEqual(rCross.json.data, { unlinked: [], kept: [], deferred: [] });
  assert.equal(fs.existsSync(fpB), true);

  // Direct helper: keeps library-referenced item
  const relLib = `uploads/custom-wallpaper-library/${userA.uid}/inlib.png`;
  const fpLib = path.join(cfg.uploadDir, relLib);
  fs.mkdirSync(path.dirname(fpLib), { recursive: true });
  fs.writeFileSync(fpLib, Buffer.from("pngdata"));
  const keptRes = cleanupDiscardedUploads(userA.uid, [relLib], {
    uploadDir: cfg.uploadDir,
    listLibraries: () => [{ wallpapers: [{ key: relLib }] }],
    findUserByUid: () => ({ avatar: "" }),
    listBackupRecordIds: () => [],
    syncTypeDir: () => path.join(cfg.uploadDir, "sync", userA.uid, "auto"),
  });
  assert.deepEqual(keptRes, { unlinked: [], kept: [relLib], deferred: [] });
  assert.equal(fs.existsSync(fpLib), true);
});
