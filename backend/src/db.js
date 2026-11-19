"use strict";
/**
 * SQLite persistence (Node >= 24 built-in node:sqlite, zero dependencies).
 * Tables: users, backups, libraries, likes, collections, colors, kv.
 * First start with a legacy data/db.json present imports it once, then
 * renames the file to db.json.imported so the import never repeats.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");
const { cfg } = require("./config");

const DB_PATH = path.join(cfg.dataDir, "backend.db");
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  uid TEXT PRIMARY KEY, email TEXT UNIQUE, phone_number TEXT,
  password TEXT, name TEXT, gender TEXT, avatar TEXT,
  third_account TEXT, renderAI INTEGER, secret TEXT, created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone_number);
CREATE TABLE IF NOT EXISTS backups(
  id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT, type TEXT,
  record_id TEXT, platform TEXT, keys_json TEXT, ts INTEGER
);
CREATE INDEX IF NOT EXISTS idx_backups_uid ON backups(uid, type, ts);
CREATE TABLE IF NOT EXISTS libraries(
  uid TEXT, libraryId TEXT, name TEXT, wallpapers_json TEXT,
  PRIMARY KEY(uid, libraryId)
);
CREATE TABLE IF NOT EXISTS likes(uid TEXT, wallpaperId TEXT, PRIMARY KEY(uid, wallpaperId));
CREATE TABLE IF NOT EXISTS collections(uid TEXT, wallpaperId TEXT, PRIMARY KEY(uid, wallpaperId));
CREATE TABLE IF NOT EXISTS colors(uid TEXT, id TEXT, data_json TEXT, PRIMARY KEY(uid, id));
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS refresh_tokens(
  token_hash TEXT PRIMARY KEY, uid TEXT, expires_at INTEGER,
  revoked INTEGER DEFAULT 0, created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_refresh_uid ON refresh_tokens(uid);
CREATE TABLE IF NOT EXISTS captchas(token TEXT PRIMARY KEY, code TEXT, created_at INTEGER, used INTEGER);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, content TEXT, url TEXT, time INTEGER, expand INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS error_reports(id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, user_json TEXT, stack TEXT, info_json TEXT, env_json TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS wallpaper_images(hash TEXT PRIMARY KEY, url TEXT, ext TEXT, ts INTEGER);
`);
// Lightweight migration for DBs created before the notifications.expand
// column existed (M1 created the table without it).
try { db.exec("ALTER TABLE notifications ADD COLUMN expand INTEGER DEFAULT 0"); } catch (e) { /* already there */ }

function kvGet(key) {
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(key);
  return row ? row.value : null;
}
function kvSet(key, value) {
  db.prepare("INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
function putWallpaperImage(hash, url, ext) {
  db.prepare(`INSERT INTO wallpaper_images(hash, url, ext, ts) VALUES(?, ?, ?, ?)
    ON CONFLICT(hash) DO UPDATE SET url = excluded.url, ext = excluded.ext, ts = excluded.ts`)
    .run(String(hash), String(url), String(ext || "jpg"), Date.now());
}
function getWallpaperImage(hash) {
  const row = db.prepare("SELECT hash, url, ext, ts FROM wallpaper_images WHERE hash = ?").get(String(hash || ""));
  return row || null;
}
function getJwtSecret() {
  if (cfg.jwtSecret) return cfg.jwtSecret;
  let s = kvGet("jwt_secret");
  if (!s) {
    s = crypto.randomBytes(32).toString("hex");
    kvSet("jwt_secret", s);
  }
  return s;
}

/* ---------------- users ---------------- */
function rowToUser(r) {
  if (!r) return null;
  return {
    uid: r.uid, email: r.email || "", phone_number: r.phone_number || "",
    password: r.password || "", name: r.name || "", gender: r.gender || "",
    avatar: r.avatar || "", third_account: JSON.parse(r.third_account || "{}"),
    renderAI: !!r.renderAI, secret: r.secret,
  };
}
function publicUser(u) {
  return {
    uid: u.uid, secret: u.secret, email: u.email || "",
    phone_number: u.phone_number || "", name: u.name || "",
    gender: u.gender || "", avatar: u.avatar || "",
    third_account: u.third_account || {}, renderAI: !!u.renderAI,
  };
}
function newUid() {
  return "u" + Date.now().toString(36) + crypto.randomBytes(4).toString("hex");
}
function createUser({ email, phone_number, password, name }) {
  const u = {
    uid: newUid(), secret: crypto.randomBytes(16).toString("hex"),
    email: email || "", phone_number: phone_number || "",
    password: password || "", name: name || "",
    gender: "", avatar: "", third_account: {}, renderAI: false,
  };
  db.prepare(`INSERT INTO users(uid, email, phone_number, password, name, gender,
    avatar, third_account, renderAI, secret, created_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(u.uid, u.email, u.phone_number, u.password, u.name, u.gender, u.avatar,
      JSON.stringify(u.third_account), 0, u.secret, Date.now());
  return u;
}
function findUserByEmail(email) {
  return rowToUser(db.prepare("SELECT * FROM users WHERE email = ?").get(email || ""));
}
function findUserByPhone(phone) {
  return rowToUser(db.prepare("SELECT * FROM users WHERE phone_number = ? AND phone_number != ''").get(phone || ""));
}
function findUserByUid(uid) {
  return rowToUser(db.prepare("SELECT * FROM users WHERE uid = ?").get(uid || ""));
}
function saveUser(u) {
  db.prepare(`UPDATE users SET email = ?, phone_number = ?, password = ?, name = ?,
    gender = ?, avatar = ?, third_account = ?, renderAI = ? WHERE uid = ?`)
    .run(u.email, u.phone_number, u.password, u.name, u.gender, u.avatar,
      JSON.stringify(u.third_account || {}), u.renderAI ? 1 : 0, u.uid);
}
function deleteUser(uid) {
  db.prepare("DELETE FROM users WHERE uid = ?").run(uid);
  for (const t of ["backups", "libraries", "likes", "collections", "colors", "refresh_tokens"]) {
    db.prepare(`DELETE FROM ${t} WHERE uid = ?`).run(uid);
  }
}

/* ---------------- refresh tokens (opaque, hashed at rest) ---------------- */
function hashRefreshToken(token) {
  return crypto.createHash("sha256").update(String(token || "")).digest("hex");
}
function createRefreshToken(uid, ttlSec) {
  const token = "rt_" + crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  db.prepare("INSERT INTO refresh_tokens(token_hash, uid, expires_at, revoked, created_at) VALUES(?, ?, ?, 0, ?)")
    .run(hashRefreshToken(token), uid, now + ttlSec * 1000, now);
  return token;
}
/** Validate and revoke/rotate one refresh token; returns uid or null. */
function rotateRefreshToken(token) {
  const h = hashRefreshToken(token);
  const row = db.prepare("SELECT uid, expires_at, revoked FROM refresh_tokens WHERE token_hash = ?").get(h);
  if (!row || row.revoked || row.expires_at < Date.now()) return null;
  db.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ?").run(h);
  return row.uid;
}
function revokeRefreshTokens(uid) {
  db.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE uid = ?").run(uid);
}
function pruneRefreshTokens() {
  const now = Date.now();
  db.prepare("DELETE FROM refresh_tokens WHERE expires_at < ? OR (revoked = 1 AND created_at < ?)")
    .run(now, now - 7 * 24 * 3600 * 1000);
}

/* ---------------- backups ---------------- */
function addBackup(uid, type, recordId, platform, keys, ts) {
  db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts) VALUES(?, ?, ?, ?, ?, ?)")
    .run(uid, type, String(recordId), platform || "pc", JSON.stringify(keys || []), ts);
}
function listBackups(uid, type) {
  return db.prepare("SELECT * FROM backups WHERE uid = ? AND type = ? ORDER BY ts DESC, id DESC LIMIT 3")
    .all(uid, type)
    .map((r) => ({ id: r.record_id, platform: r.platform || "pc", keys: JSON.parse(r.keys_json || "[]"), ts: r.ts }));
}
function pruneBackups(uid, type, keep = 3) {
  const rows = db.prepare("SELECT id, record_id FROM backups WHERE uid = ? AND type = ? ORDER BY ts DESC, id DESC")
    .all(uid, type);
  const stale = rows.slice(keep);
  if (!stale.length) return [];
  const del = db.prepare("DELETE FROM backups WHERE id = ?");
  for (const r of stale) del.run(r.id);
  return stale.map((r) => r.record_id);
}
function findBackup(uid, type, recordId) {
  const r = db.prepare("SELECT * FROM backups WHERE uid = ? AND type = ? AND record_id = ?").get(uid, type, String(recordId));
  return r ? { id: r.record_id, platform: r.platform || "pc", keys: JSON.parse(r.keys_json || "[]"), ts: r.ts } : null;
}

/* ---------------- libraries / likes / collections / colors ---------------- */
function listLibraries(uid) {
  return db.prepare("SELECT * FROM libraries WHERE uid = ?").all(uid)
    .map((r) => ({ libraryId: r.libraryId, libraryName: r.name, wallpapers: JSON.parse(r.wallpapers_json || "[]") }));
}
function upsertLibrary(uid, lib) {
  db.prepare(`INSERT INTO libraries(uid, libraryId, name, wallpapers_json) VALUES(?, ?, ?, ?)
    ON CONFLICT(uid, libraryId) DO UPDATE SET name = excluded.name, wallpapers_json = excluded.wallpapers_json`)
    .run(uid, lib.libraryId, lib.libraryName, JSON.stringify(lib.wallpapers || []));
}
function deleteLibrary(uid, libraryId) {
  db.prepare("DELETE FROM libraries WHERE uid = ? AND libraryId = ?").run(uid, libraryId);
}
function setLiked(uid, wallpaperId, on) {
  if (on) db.prepare("INSERT OR IGNORE INTO likes(uid, wallpaperId) VALUES(?, ?)").run(uid, wallpaperId);
  else db.prepare("DELETE FROM likes WHERE uid = ? AND wallpaperId = ?").run(uid, wallpaperId);
}
function listLiked(uid) {
  return db.prepare("SELECT wallpaperId FROM likes WHERE uid = ?").all(uid).map((r) => r.wallpaperId);
}
function setCollected(uid, wallpaperId, on) {
  if (on) db.prepare("INSERT OR IGNORE INTO collections(uid, wallpaperId) VALUES(?, ?)").run(uid, wallpaperId);
  else db.prepare("DELETE FROM collections WHERE uid = ? AND wallpaperId = ?").run(uid, wallpaperId);
}
function listCollected(uid) {
  return db.prepare("SELECT wallpaperId FROM collections WHERE uid = ?").all(uid).map((r) => r.wallpaperId);
}
function listColors(uid) {
  return db.prepare("SELECT data_json FROM colors WHERE uid = ?").all(uid).map((r) => JSON.parse(r.data_json));
}
function addColor(uid, item) {
  db.prepare("INSERT OR REPLACE INTO colors(uid, id, data_json) VALUES(?, ?, ?)")
    .run(uid, item.id, JSON.stringify(item));
}
function setColors(uid, items) {
  db.prepare("DELETE FROM colors WHERE uid = ?").run(uid);
  for (const it of items) addColor(uid, it);
}
function deleteColor(uid, id) {
  db.prepare("DELETE FROM colors WHERE uid = ? AND id = ?").run(uid, id);
}

/* ---------------- graphic captchas (one-time, 5 min) ---------------- */
function createCaptcha(token, code) {
  db.prepare("INSERT INTO captchas(token, code, created_at, used) VALUES(?, ?, ?, 0)")
    .run(token, code, Date.now());
}
function getCaptcha(token) {
  const r = db.prepare("SELECT * FROM captchas WHERE token = ?").get(token || "");
  return r ? { token: r.token, code: r.code, created_at: r.created_at, used: !!r.used } : null;
}
function refreshCaptcha(token, code) {
  db.prepare("UPDATE captchas SET code = ?, created_at = ?, used = 0 WHERE token = ?")
    .run(code, Date.now(), token);
}
function consumeCaptcha(token) {
  db.prepare("UPDATE captchas SET used = 1 WHERE token = ? AND used = 0").run(token);
}
function purgeCaptchas(olderThanMs) {
  db.prepare("DELETE FROM captchas WHERE created_at < ? OR used = 1")
    .run(Date.now() - (olderThanMs || 0));
}

/* ---------------- notifications (admin-published announcements) ---------------- */
/* The client renders each item's {id, title, richtext, expand}: richtext is
 * HTML shown in the card body, expand=true auto-opens the card on load. */
function listNotifications() {
  return db.prepare("SELECT id, title, content, url, time, expand FROM notifications ORDER BY time DESC LIMIT 50")
    .all().map((r) => ({ id: r.id, title: r.title || "", richtext: r.content || "", expand: !!r.expand, time: r.time, url: r.url || "" }));
}
function addNotification({ title, content, url, expand }) {
  const r = db.prepare("INSERT INTO notifications(title, content, url, time, expand) VALUES(?, ?, ?, ?, ?)")
    .run(title || "", content || "", url || "", Date.now(), expand ? 1 : 0);
  return Number(r.lastInsertRowid);
}

/* ---------------- error reports from the extension ---------------- */
function addErrorReport({ type, user, stack, info, env }) {
  // user/info/env arrive as JSON objects from the client — stringify them
  // for storage (SQLite binds only strings/numbers/buffers).
  const s = (v) => (v == null ? "" : typeof v === "string" ? v : JSON.stringify(v));
  const r = db.prepare("INSERT INTO error_reports(type, user_json, stack, info_json, env_json, created_at) VALUES(?, ?, ?, ?, ?, ?)")
    .run(type || "", s(user), stack || "", s(info), s(env), Date.now());
  return Number(r.lastInsertRowid);
}

/* ---------------- one-time import from legacy db.json ---------------- */
function migrateLegacy() {
  const legacy = path.join(cfg.dataDir, "db.json");
  if (!fs.existsSync(legacy)) return;
  const count = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  if (count > 0) { // already migrated; keep the file untouched
    return;
  }
  try {
    const old = JSON.parse(fs.readFileSync(legacy, "utf8"));
    for (const u of Object.values(old.users || {})) {
      db.prepare(`INSERT OR IGNORE INTO users(uid, email, phone_number, password, name,
        gender, avatar, third_account, renderAI, secret, created_at)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(u.uid, u.email || "", u.phone_number || "", u.password || "", u.name || "",
          u.gender || "", u.avatar || "", JSON.stringify(u.third_account || {}),
          u.renderAI ? 1 : 0, u.secret || "", Date.now());
    }
    for (const [uid, b] of Object.entries(old.backups || {})) {
      for (const type of ["auto", "manual"]) {
        for (const rec of b[type] || []) {
          addBackup(uid, type, rec.id, rec.platform, rec.keys || [], rec.ts || parseInt(rec.id, 10) || Date.now());
        }
      }
    }
    for (const [uid, libs] of Object.entries(old.libraries || {})) {
      for (const lib of libs) upsertLibrary(uid, lib);
    }
    for (const [uid, map] of Object.entries(old.liked || {})) {
      for (const id of Object.keys(map)) setLiked(uid, id, true);
    }
    for (const [uid, map] of Object.entries(old.collected || {})) {
      for (const id of Object.keys(map)) setCollected(uid, id, true);
    }
    for (const [uid, items] of Object.entries(old.colors || {})) {
      for (const it of items) addColor(uid, it);
    }
    fs.renameSync(legacy, legacy + ".imported");
    console.log("migrated legacy db.json into backend.db");
  } catch (e) {
    console.error("legacy db.json migration failed (keeping file):", e.message);
  }
}
migrateLegacy();
try { pruneRefreshTokens(); } catch (e) { /* table may be brand new; best effort */ }

module.exports = {
  db, kvGet, kvSet, getJwtSecret,
  putWallpaperImage, getWallpaperImage,
  publicUser, newUid, createUser, findUserByEmail, findUserByPhone, findUserByUid,
  saveUser, deleteUser,
  createRefreshToken, rotateRefreshToken, revokeRefreshTokens, pruneRefreshTokens,
  addBackup, listBackups, findBackup, pruneBackups,
  listLibraries, upsertLibrary, deleteLibrary,
  setLiked, listLiked, setCollected, listCollected,
  listColors, addColor, setColors, deleteColor,
  createCaptcha, getCaptcha, refreshCaptcha, consumeCaptcha, purgeCaptchas,
  listNotifications, addNotification, addErrorReport,
};
