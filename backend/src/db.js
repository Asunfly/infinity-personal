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
db.exec("PRAGMA busy_timeout = 5000;");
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
CREATE TABLE IF NOT EXISTS sync_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT, type TEXT,
  record_id TEXT, fresh_json TEXT, ts INTEGER, note_hash TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_events_uid ON sync_events(uid, type, id);
CREATE TABLE IF NOT EXISTS sync_store_revs(
  uid TEXT, type TEXT, store_key TEXT, record_id TEXT, ts INTEGER,
  PRIMARY KEY(uid, type, store_key)
);
CREATE TABLE IF NOT EXISTS sync_fresh_revs(
  uid TEXT, type TEXT, store_key TEXT, record_id TEXT, ts INTEGER,
  PRIMARY KEY(uid, type, store_key)
);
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
CREATE TABLE IF NOT EXISTS icon_sources(hash TEXT PRIMARY KEY, url TEXT, ts INTEGER);
CREATE TABLE IF NOT EXISTS verify_codes(
  target TEXT, purpose TEXT, code_hash TEXT, created_at INTEGER,
  attempts INTEGER DEFAULT 0, PRIMARY KEY(target, purpose)
);
CREATE TABLE IF NOT EXISTS pending_upload_deletes(
  uid TEXT, storage_key TEXT, created_at INTEGER,
  PRIMARY KEY(uid, storage_key)
);
CREATE INDEX IF NOT EXISTS idx_pending_upload_deletes_uid ON pending_upload_deletes(uid);
`);
// Lightweight migration for DBs created before the notifications.expand
// column existed (M1 created the table without it).
try { db.exec("ALTER TABLE notifications ADD COLUMN expand INTEGER DEFAULT 0"); } catch (e) { /* already there */ }
// users.token_epoch: bumped whenever the password changes, so every access
// token issued before that moment stops verifying (see auth.js).
try { db.exec("ALTER TABLE users ADD COLUMN token_epoch INTEGER DEFAULT 0"); } catch (e) { /* already there */ }
// backups.fresh_json: the keys the client uploaded for that record. keys_json
// lists the whole snapshot (uploaded + carried over from the previous one).
// NULL on rows written before snapshots existed: there, keys_json is exactly
// what was uploaded.
try { db.exec("ALTER TABLE backups ADD COLUMN fresh_json TEXT"); } catch (e) { /* already there */ }
// refresh_tokens.revoked_at: when a token was exchanged for its successor
// (0 / NULL when it was revoked outright). See rotateRefreshToken().
try { db.exec("ALTER TABLE refresh_tokens ADD COLUMN revoked_at INTEGER DEFAULT 0"); } catch (e) { /* already there */ }
// sync_events.note_hash: canonical SHA-256 of note.list for legacy stale click-overwrite detection.
try { db.exec("ALTER TABLE sync_events ADD COLUMN note_hash TEXT"); } catch (e) { /* already there */ }

let txSavepointSeq = 0;
/** Run synchronous `fn` inside an atomic SQLite `BEGIN IMMEDIATE` transaction
 * (or a nested `SAVEPOINT` if already inside a transaction). Calling
 * `abort(value)` rolls back all writes made inside `fn` and returns `value`
 * without throwing. */
function withImmediateTransaction(fn) {
  const nested = !!db.isTransaction;
  const sp = nested ? `sp_tx_${++txSavepointSeq}` : null;
  const abortSentinel = Symbol("tx_abort");
  let abortValue;
  const abort = (val) => {
    abortValue = val;
    throw abortSentinel;
  };
  db.exec(nested ? `SAVEPOINT ${sp}` : "BEGIN IMMEDIATE");
  try {
    const out = fn({ abort });
    db.exec(nested ? `RELEASE SAVEPOINT ${sp}` : "COMMIT");
    return out;
  } catch (e) {
    if (db.isTransaction) {
      if (nested) {
        db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        db.exec(`RELEASE SAVEPOINT ${sp}`);
      } else {
        db.exec("ROLLBACK");
      }
    }
    if (e === abortSentinel) return abortValue;
    throw e;
  }
}

function kvGet(key) {
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(key);
  return row ? row.value : null;
}
function kvSet(key, value) {
  db.prepare("INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
/** Drop cache rows under `prefix` whose stored {ts} is older than maxAgeMs.
 * The kv table doubles as a cache for per-URL lookups; without this an
 * endless stream of distinct hosts/URLs grows the database forever. */
function pruneKvCache(prefix, maxAgeMs) {
  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;
  const del = db.prepare("DELETE FROM kv WHERE key = ?");
  const rows = db.prepare("SELECT key, value FROM kv WHERE key >= ? AND key < ?")
    .all(prefix, prefix + "\uffff");
  for (const r of rows) {
    let ts = 0;
    try { ts = Number(JSON.parse(r.value).ts) || 0; } catch (e) { ts = 0; }
    if (ts < cutoff) { del.run(r.key); removed += 1; }
  }
  return removed;
}
function putIconSource(hash, url) {
  db.prepare(`INSERT INTO icon_sources(hash, url, ts) VALUES(?, ?, ?)
    ON CONFLICT(hash) DO UPDATE SET url = excluded.url, ts = excluded.ts`)
    .run(String(hash), String(url), Date.now());
}
function getIconSource(hash) {
  const row = db.prepare("SELECT url FROM icon_sources WHERE hash = ?").get(String(hash || ""));
  return row ? row.url : null;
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
    token_epoch: Number(r.token_epoch) || 0,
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
    gender: "", avatar: "", third_account: {}, renderAI: false, token_epoch: 0,
  };
  db.prepare(`INSERT INTO users(uid, email, phone_number, password, name, gender,
    avatar, third_account, renderAI, secret, created_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(u.uid, u.email, u.phone_number, u.password, u.name, u.gender, u.avatar,
      JSON.stringify(u.third_account), 0, u.secret, Date.now());
  return u;
}
/* E-mail addresses are compared without regard to case, so "A@x.com" and
 * "a@x.com" are one account for sign-in, registration and binding. */
function findUserByEmail(email) {
  const e = String(email || "").trim();
  if (!e) return null;
  return rowToUser(db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE ORDER BY created_at LIMIT 1").get(e));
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
/** Invalidate every access token issued so far for this user. */
function bumpTokenEpoch(uid) {
  db.prepare("UPDATE users SET token_epoch = COALESCE(token_epoch, 0) + 1 WHERE uid = ?").run(uid);
  const row = db.prepare("SELECT token_epoch FROM users WHERE uid = ?").get(uid);
  return row ? Number(row.token_epoch) || 0 : 0;
}
function getTokenEpoch(uid) {
  const row = db.prepare("SELECT token_epoch FROM users WHERE uid = ?").get(uid || "");
  return row ? Number(row.token_epoch) || 0 : null;
}
function countUsers() {
  return db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
}
function deleteUser(uid) {
  db.prepare("DELETE FROM users WHERE uid = ?").run(uid);
  for (const t of ["backups", "sync_events", "sync_store_revs", "sync_fresh_revs", "libraries", "likes", "collections", "colors", "refresh_tokens", "pending_upload_deletes"]) {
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
/* A refresh token is exchanged once. Every open page of a browser holds the
 * same one, though, and when the access token runs out several pages ask
 * at the same moment: the first exchange wins, and refusing the others
 * signs the whole browser out. So a token that was exchanged a moment ago
 * is honoured again for a short while. Tokens revoked outright (password
 * change, account removal) get no such grace. */
const REFRESH_REUSE_MS = 20 * 1000;
/** Validate and rotate one refresh token; returns its uid or null. */
function rotateRefreshToken(token, now = Date.now()) {
  const h = hashRefreshToken(token);
  const row = db.prepare("SELECT uid, expires_at, revoked, revoked_at FROM refresh_tokens WHERE token_hash = ?").get(h);
  if (!row || row.expires_at < now) return null;
  if (row.revoked) {
    const at = Number(row.revoked_at) || 0;
    return at > 0 && now - at >= 0 && now - at <= REFRESH_REUSE_MS ? row.uid : null;
  }
  db.prepare("UPDATE refresh_tokens SET revoked = 1, revoked_at = ? WHERE token_hash = ?").run(now, h);
  return row.uid;
}
function revokeRefreshTokens(uid) {
  db.prepare("UPDATE refresh_tokens SET revoked = 1, revoked_at = 0 WHERE uid = ?").run(uid);
}
function pruneRefreshTokens() {
  const now = Date.now();
  db.prepare("DELETE FROM refresh_tokens WHERE expires_at < ? OR (revoked = 1 AND created_at < ?)")
    .run(now, now - 7 * 24 * 3600 * 1000);
}

/* ---------------- backups ----------------
 * Records are ordered by the moment they were committed (row id), not by
 * the timestamp the upload token was issued with: when two devices back up
 * at once, the one that finishes last is the newest state.
 * Disk snapshots & the `backups` table stay capped at 3 per (uid, type),
 * while `sync_events` retains a 500-commit rolling history and
 * `sync_store_revs` tracks the latest record_id per store key. */
const SYNC_EVENTS_KEEP = 500;
function backupRow(r) {
  const keys = JSON.parse(r.keys_json || "[]");
  let fresh = keys;
  try { if (r.fresh_json) fresh = JSON.parse(r.fresh_json); } catch (e) { fresh = keys; }
  if (!Array.isArray(fresh)) fresh = keys;
  return { id: r.record_id, platform: r.platform || "pc", keys, fresh, ts: r.ts };
}
function syncEventRow(r) {
  let fresh = [];
  try { fresh = JSON.parse(r.fresh_json || "[]"); } catch (e) { fresh = []; }
  if (!Array.isArray(fresh)) fresh = [];
  return { id: String(r.record_id), fresh, ts: r.ts };
}
function pruneSyncEvents(uid, type, keep = SYNC_EVENTS_KEEP) {
  const k = Math.max(0, Number(keep) || 0);
  if (k === 0) {
    db.prepare("DELETE FROM sync_events WHERE uid = ? AND type = ?").run(uid, type);
    return;
  }
  const cutoff = db.prepare("SELECT id FROM sync_events WHERE uid = ? AND type = ? ORDER BY id DESC LIMIT 1 OFFSET ?")
    .get(uid, type, k - 1);
  if (cutoff) {
    db.prepare("DELETE FROM sync_events WHERE uid = ? AND type = ? AND id < ?").run(uid, type, cutoff.id);
  }
}
/** Derive durable sync_events & sync_store_revs once from pre-migration
 * `backups` rows so existing databases upgrade seamlessly on first read/write. */
function backfillSyncHistory(uid, type) {
  const hasEvent = db.prepare("SELECT 1 FROM sync_events WHERE uid = ? AND type = ? LIMIT 1").get(uid, type);
  if (hasEvent) return;
  const rows = db.prepare("SELECT * FROM backups WHERE uid = ? AND type = ? ORDER BY id ASC").all(uid, type);
  if (!rows.length) return;
  const hasRevs = !!db.prepare("SELECT 1 FROM sync_store_revs WHERE uid = ? AND type = ? LIMIT 1").get(uid, type);
  const hasFreshRevs = !!db.prepare("SELECT 1 FROM sync_fresh_revs WHERE uid = ? AND type = ? LIMIT 1").get(uid, type);
  const insEvent = db.prepare("INSERT INTO sync_events(uid, type, record_id, fresh_json, ts) VALUES(?, ?, ?, ?, ?)");
  const upsertRev = db.prepare(`INSERT INTO sync_store_revs(uid, type, store_key, record_id, ts)
    VALUES(?, ?, ?, ?, ?)
    ON CONFLICT(uid, type, store_key) DO UPDATE SET record_id = excluded.record_id, ts = excluded.ts`);
  const insStoreIgnore = db.prepare(`INSERT OR IGNORE INTO sync_store_revs(uid, type, store_key, record_id, ts)
    VALUES(?, ?, ?, ?, ?)`);
  const upsertFreshRev = db.prepare(`INSERT INTO sync_fresh_revs(uid, type, store_key, record_id, ts)
    VALUES(?, ?, ?, ?, ?)
    ON CONFLICT(uid, type, store_key) DO UPDATE SET record_id = excluded.record_id, ts = excluded.ts`);
  db.exec("SAVEPOINT sp_sync_backfill");
  try {
    rows.forEach((r, idx) => {
      const rec = backupRow(r);
      const recId = String(rec.id);
      insEvent.run(uid, type, recId, JSON.stringify(rec.fresh), rec.ts);
      if (!hasRevs) {
        // Seed any store already present in the oldest retained snapshot (its
        // original commit may have been pruned before sync_store_revs existed),
        // then replay each retained record's `fresh` keys in commit order.
        if (idx === 0) {
          for (const k of rec.keys) {
            const key = String(k || "").trim();
            if (key) upsertRev.run(uid, type, key, recId, rec.ts);
          }
        }
        for (const k of rec.fresh) {
          const key = String(k || "").trim();
          if (key) upsertRev.run(uid, type, key, recId, rec.ts);
        }
        for (const k of rec.keys) {
          const key = String(k || "").trim();
          if (key) insStoreIgnore.run(uid, type, key, recId, rec.ts);
        }
      }
      if (!hasFreshRevs) {
        if (idx === 0) {
          for (const k of rec.keys) {
            const key = String(k || "").trim();
            if (key) upsertFreshRev.run(uid, type, key, recId, rec.ts);
          }
        }
        for (const k of rec.fresh) {
          const key = String(k || "").trim();
          if (key) upsertFreshRev.run(uid, type, key, recId, rec.ts);
        }
      }
    });
    pruneSyncEvents(uid, type, SYNC_EVENTS_KEEP);
    db.exec("RELEASE SAVEPOINT sp_sync_backfill");
  } catch (e) {
    db.exec("ROLLBACK TO SAVEPOINT sp_sync_backfill");
    db.exec("RELEASE SAVEPOINT sp_sync_backfill");
    throw e;
  }
}
/** Upgrade databases created before `sync_fresh_revs` existed (where
 * `sync_store_revs` held fresh-only revs): copy existing `sync_store_revs`
 * into `sync_fresh_revs`, then backfill any restored-missing store keys from
 * retained `backups` into `sync_store_revs` so CAS protects them too. */
function backfillFreshRevs(uid, type) {
  const hasFresh = db.prepare("SELECT 1 FROM sync_fresh_revs WHERE uid = ? AND type = ? LIMIT 1").get(uid, type);
  if (hasFresh) return;
  const storeRows = db.prepare("SELECT store_key, record_id, ts FROM sync_store_revs WHERE uid = ? AND type = ?").all(uid, type);
  const backupRows = db.prepare("SELECT * FROM backups WHERE uid = ? AND type = ? ORDER BY id ASC").all(uid, type);
  if (!storeRows.length && !backupRows.length) return;
  const insFresh = db.prepare(`INSERT OR IGNORE INTO sync_fresh_revs(uid, type, store_key, record_id, ts)
    VALUES(?, ?, ?, ?, ?)`);
  const insStore = db.prepare(`INSERT OR IGNORE INTO sync_store_revs(uid, type, store_key, record_id, ts)
    VALUES(?, ?, ?, ?, ?)`);
  db.exec("SAVEPOINT sp_fresh_revs_backfill");
  try {
    for (const r of storeRows) {
      const key = String(r.store_key || "").trim();
      if (key) insFresh.run(uid, type, key, String(r.record_id), r.ts);
    }
    for (const r of backupRows) {
      const rec = backupRow(r);
      const recId = String(rec.id);
      for (const k of rec.keys) {
        const key = String(k || "").trim();
        if (key) insStore.run(uid, type, key, recId, rec.ts);
      }
    }
    db.exec("RELEASE SAVEPOINT sp_fresh_revs_backfill");
  } catch (e) {
    db.exec("ROLLBACK TO SAVEPOINT sp_fresh_revs_backfill");
    db.exec("RELEASE SAVEPOINT sp_fresh_revs_backfill");
    throw e;
  }
}
function addBackup(uid, type, recordId, platform, keys, ts, fresh, written, noteHash) {
  backfillSyncHistory(uid, type);
  backfillFreshRevs(uid, type);
  const recId = String(recordId);
  const allKeys = Array.isArray(keys) ? keys : [];
  const hasFresh = Array.isArray(fresh);
  const freshList = hasFresh ? fresh : allKeys;
  const writtenSet = new Set(freshList);
  if (Array.isArray(written)) {
    for (const k of written) writtenSet.add(k);
  }
  const when = ts == null ? Date.now() : ts;
  const hashVal = typeof noteHash === "string" && noteHash ? noteHash : null;
  db.exec("SAVEPOINT sp_add_backup");
  try {
    db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts, fresh_json) VALUES(?, ?, ?, ?, ?, ?, ?)")
      .run(uid, type, recId, platform || "pc", JSON.stringify(allKeys), when,
        hasFresh ? JSON.stringify(fresh) : null);
    db.prepare("INSERT INTO sync_events(uid, type, record_id, fresh_json, ts, note_hash) VALUES(?, ?, ?, ?, ?, ?)")
      .run(uid, type, recId, JSON.stringify(freshList), when, hashVal);
    // sync_store_revs: authoritative write-CAS revision map (ALL uploaded keys,
    // including restored missing stores, never carried-forward keys).
    const upsertStoreRev = db.prepare(`INSERT INTO sync_store_revs(uid, type, store_key, record_id, ts)
      VALUES(?, ?, ?, ?, ?)
      ON CONFLICT(uid, type, store_key) DO UPDATE SET record_id = excluded.record_id, ts = excluded.ts`);
    for (const k of writtenSet) {
      const key = String(k || "").trim();
      if (key) upsertStoreRev.run(uid, type, key, recId, when);
    }
    // sync_fresh_revs: download-trigger revision map (ONLY fresh keys,
    // excluding restored missing stores so already-synced devices keep theirs).
    const upsertFreshRev = db.prepare(`INSERT INTO sync_fresh_revs(uid, type, store_key, record_id, ts)
      VALUES(?, ?, ?, ?, ?)
      ON CONFLICT(uid, type, store_key) DO UPDATE SET record_id = excluded.record_id, ts = excluded.ts`);
    for (const k of freshList) {
      const key = String(k || "").trim();
      if (key) upsertFreshRev.run(uid, type, key, recId, when);
    }
    pruneSyncEvents(uid, type, SYNC_EVENTS_KEEP);
    db.exec("RELEASE SAVEPOINT sp_add_backup");
  } catch (e) {
    db.exec("ROLLBACK TO SAVEPOINT sp_add_backup");
    db.exec("RELEASE SAVEPOINT sp_add_backup");
    throw e;
  }
}
function listBackups(uid, type) {
  return db.prepare("SELECT * FROM backups WHERE uid = ? AND type = ? ORDER BY id DESC LIMIT 3")
    .all(uid, type).map(backupRow);
}
function listSyncEvents(uid, type, limit = SYNC_EVENTS_KEEP) {
  backfillSyncHistory(uid, type);
  return db.prepare("SELECT record_id, fresh_json, ts FROM sync_events WHERE uid = ? AND type = ? ORDER BY id DESC LIMIT ?")
    .all(uid, type, Math.max(0, Number(limit) || SYNC_EVENTS_KEEP))
    .map(syncEventRow);
}
function listNoteHashes(uid, type, limit = SYNC_EVENTS_KEEP) {
  backfillSyncHistory(uid, type);
  const rows = db.prepare("SELECT note_hash FROM sync_events WHERE uid = ? AND type = ? AND note_hash IS NOT NULL ORDER BY id DESC LIMIT ?")
    .all(uid, type, Math.max(0, Number(limit) || SYNC_EVENTS_KEEP));
  const out = new Set();
  for (const r of rows) {
    if (r.note_hash) out.add(String(r.note_hash));
  }
  return out;
}
function getStoreRevs(uid, type) {
  backfillSyncHistory(uid, type);
  backfillFreshRevs(uid, type);
  const rows = db.prepare("SELECT store_key, record_id FROM sync_store_revs WHERE uid = ? AND type = ?").all(uid, type);
  const out = {};
  for (const r of rows) {
    if (r.store_key) out[String(r.store_key)] = String(r.record_id);
  }
  return out;
}
function getFreshRevs(uid, type) {
  backfillSyncHistory(uid, type);
  backfillFreshRevs(uid, type);
  const rows = db.prepare("SELECT store_key, record_id FROM sync_fresh_revs WHERE uid = ? AND type = ?").all(uid, type);
  const out = {};
  for (const r of rows) {
    if (r.store_key) out[String(r.store_key)] = String(r.record_id);
  }
  return out;
}
function pruneBackups(uid, type, keep = 3) {
  backfillSyncHistory(uid, type);
  backfillFreshRevs(uid, type);
  const rows = db.prepare("SELECT id, record_id FROM backups WHERE uid = ? AND type = ? ORDER BY id DESC")
    .all(uid, type);
  const stale = rows.slice(keep);
  if (!stale.length) return [];
  const del = db.prepare("DELETE FROM backups WHERE id = ?");
  for (const r of stale) del.run(r.id);
  return stale.map((r) => r.record_id);
}
function listBackupRecordIds(uid, type) {
  return db.prepare("SELECT record_id FROM backups WHERE uid = ? AND type = ?").all(uid, type)
    .map((r) => String(r.record_id));
}
function findBackup(uid, type, recordId) {
  const r = db.prepare("SELECT * FROM backups WHERE uid = ? AND type = ? AND record_id = ? ORDER BY id DESC")
    .get(uid, type, String(recordId));
  return r ? backupRow(r) : null;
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
function addPendingUploadDelete(uid, storageKey) {
  db.prepare(`INSERT INTO pending_upload_deletes(uid, storage_key, created_at) VALUES(?, ?, ?)
    ON CONFLICT(uid, storage_key) DO NOTHING`)
    .run(String(uid), String(storageKey), Date.now());
}
function removePendingUploadDelete(uid, storageKey) {
  db.prepare("DELETE FROM pending_upload_deletes WHERE uid = ? AND storage_key = ?")
    .run(String(uid), String(storageKey));
}
function listPendingUploadDeletes(uid) {
  return db.prepare("SELECT storage_key FROM pending_upload_deletes WHERE uid = ? ORDER BY created_at ASC")
    .all(String(uid)).map((r) => String(r.storage_key));
}
function libraryRow(r) {
  return { uid: r.uid, libraryId: r.libraryId, libraryName: r.name, wallpapers: JSON.parse(r.wallpapers_json || "[]") };
}
/** A library by its id alone. The client reads a library's images without
 * a session (as the official one does), so the id is what grants the read.
 * `preferUid` decides when two accounts hold the same id, which only rows
 * written before ids had to be unique can do. */
function findLibrary(libraryId, preferUid) {
  const rows = db.prepare("SELECT * FROM libraries WHERE libraryId = ? ORDER BY rowid").all(String(libraryId || ""));
  if (!rows.length) return null;
  return libraryRow(rows.find((r) => r.uid === preferUid) || rows[0]);
}
/** Library images by item id, in the order asked for; unknown ids are skipped. */
function findLibraryItems(ids) {
  const want = new Set(ids);
  const found = new Map();
  if (!want.size) return [];
  for (const r of db.prepare("SELECT wallpapers_json FROM libraries ORDER BY rowid").all()) {
    let items;
    try { items = JSON.parse(r.wallpapers_json || "[]"); } catch (e) { continue; }
    for (const w of Array.isArray(items) ? items : []) {
      const id = w && (w.id || w._id);
      if (want.has(id) && !found.has(id)) found.set(id, w);
    }
    if (found.size === want.size) break;
  }
  return ids.map((id) => found.get(id)).filter(Boolean);
}
function setLiked(uid, wallpaperId, on) {
  if (on) db.prepare("INSERT OR IGNORE INTO likes(uid, wallpaperId) VALUES(?, ?)").run(uid, wallpaperId);
  else db.prepare("DELETE FROM likes WHERE uid = ? AND wallpaperId = ?").run(uid, wallpaperId);
}
/* Both lists come back oldest first: the client appends what it adds and
 * drops from the front when a list grows too long. */
function listLiked(uid) {
  return db.prepare("SELECT wallpaperId FROM likes WHERE uid = ? ORDER BY rowid").all(uid).map((r) => r.wallpaperId);
}
function setCollected(uid, wallpaperId, on) {
  if (on) db.prepare("INSERT OR IGNORE INTO collections(uid, wallpaperId) VALUES(?, ?)").run(uid, wallpaperId);
  else db.prepare("DELETE FROM collections WHERE uid = ? AND wallpaperId = ?").run(uid, wallpaperId);
}
function listCollected(uid) {
  return db.prepare("SELECT wallpaperId FROM collections WHERE uid = ? ORDER BY rowid").all(uid).map((r) => r.wallpaperId);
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

/* ---------------- one-time verification codes ----------------
 * Used where the server makes a security decision on a code (password
 * reset). Only an HMAC of the code is stored; the code itself reaches the
 * operator through the server log because this deployment has no mail/SMS
 * channel. One row per (target, purpose): a new code replaces the old one. */
function putVerifyCode(target, purpose, codeHash) {
  db.prepare(`INSERT INTO verify_codes(target, purpose, code_hash, created_at, attempts) VALUES(?, ?, ?, ?, 0)
    ON CONFLICT(target, purpose) DO UPDATE SET code_hash = excluded.code_hash,
      created_at = excluded.created_at, attempts = 0`)
    .run(String(target), String(purpose), String(codeHash), Date.now());
}
function getVerifyCode(target, purpose) {
  const r = db.prepare("SELECT code_hash, created_at, attempts FROM verify_codes WHERE target = ? AND purpose = ?")
    .get(String(target || ""), String(purpose || ""));
  return r ? { codeHash: r.code_hash, createdAt: r.created_at, attempts: r.attempts || 0 } : null;
}
function bumpVerifyAttempts(target, purpose) {
  db.prepare("UPDATE verify_codes SET attempts = attempts + 1 WHERE target = ? AND purpose = ?")
    .run(String(target), String(purpose));
}
function deleteVerifyCode(target, purpose) {
  db.prepare("DELETE FROM verify_codes WHERE target = ? AND purpose = ?").run(String(target), String(purpose));
}
function purgeVerifyCodes(olderThanMs) {
  db.prepare("DELETE FROM verify_codes WHERE created_at < ?").run(Date.now() - olderThanMs);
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
        const when = (rec) => rec.ts || parseInt(rec.id, 10) || 0;
        for (const rec of (b[type] || []).slice().sort((x, y) => when(x) - when(y))) {
          addBackup(uid, type, rec.id, rec.platform, rec.keys || [], when(rec) || Date.now());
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
try { purgeCaptchas(24 * 3600 * 1000); purgeVerifyCodes(24 * 3600 * 1000); } catch (e) { /* best effort */ }

module.exports = {
  db, withImmediateTransaction, kvGet, kvSet, getJwtSecret, pruneKvCache,
  putWallpaperImage, getWallpaperImage, putIconSource, getIconSource,
  publicUser, newUid, createUser, findUserByEmail, findUserByPhone, findUserByUid,
  saveUser, deleteUser, bumpTokenEpoch, getTokenEpoch, countUsers,
  createRefreshToken, rotateRefreshToken, revokeRefreshTokens, pruneRefreshTokens,
  SYNC_EVENTS_KEEP, addBackup, listBackups, findBackup, pruneBackups, listBackupRecordIds,
  listSyncEvents, listNoteHashes, pruneSyncEvents, getStoreRevs, getFreshRevs,
  listLibraries, upsertLibrary, deleteLibrary, findLibrary, findLibraryItems,
  addPendingUploadDelete, removePendingUploadDelete, listPendingUploadDeletes,
  setLiked, listLiked, setCollected, listCollected,
  listColors, addColor, setColors, deleteColor,
  createCaptcha, getCaptcha, refreshCaptcha, consumeCaptcha, purgeCaptchas,
  putVerifyCode, getVerifyCode, bumpVerifyAttempts, deleteVerifyCode, purgeVerifyCodes,
  listNotifications, addNotification, addErrorReport,
};
