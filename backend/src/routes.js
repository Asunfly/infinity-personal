"use strict";
/**
 * All route handlers for the private backend.
 * Response shapes follow docs/reference/api-map.md: only the fields the extension
 * actually reads are guaranteed; see that file for the evidence.
 *
 * Sections: static/health, OSS upload target, mock OAuth pages,
 * V2 auth & account, profile, sync, wallpaper, upload tokens,
 * secondary (search/icons/notification/collect), weather.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("node:crypto");
const { cfg } = require("./config");
const {
  sendJson, envelope, errEnvelope, parseMultipart, normalizeKey, serveFile,
  safeJoin, safeDecode, UNTRUSTED_CONTENT_HEADERS,
} = require("./http");
const {
  publicUser, createUser, findUserByEmail, findUserByPhone, findUserByUid,
  saveUser, deleteUser, bumpTokenEpoch,
  withImmediateTransaction,
  addBackup, listBackups, findBackup, pruneBackups, listBackupRecordIds,
  listSyncEvents, listNoteHashes, getStoreRevs, getFreshRevs,
  listLibraries, upsertLibrary, deleteLibrary, findLibrary, findLibraryItems,
  addPendingUploadDelete, removePendingUploadDelete, listPendingUploadDeletes,
  setLiked, listLiked, setCollected, listCollected,
  listColors, addColor, setColors, deleteColor,
  createCaptcha, getCaptcha, refreshCaptcha, consumeCaptcha,
  putVerifyCode, getVerifyCode, bumpVerifyAttempts, deleteVerifyCode,
  listNotifications,
} = require("./db");
const {
  issueTokens, rotateRefreshToken, revokeRefreshTokens, authUid,
  signUploadToken, verifyUploadToken, prefixAllows, signFileToken, verifyFileToken,
  hashPassword, verifyPassword, hashVerifyCode, sameString,
} = require("./auth");
const { rateLimit } = require("./ratelimit");
const anon = require("./anon-upload");
const { cleanupRemovedWallpaperUploads, cleanupDiscardedUploads, reclaimPendingUploads } = require("./upload-cleanup");
const { ensurePackage, extensionInfo } = require("./extension-package");
const { wallpaperList, wallpaperListForSource, ENGINES } = require("./content");
const wallpaperUpstream = require("./wallpaper-upstream");
const legacyIconUpstream = require("./legacy-icon-upstream");
const iconCache = require("./icon-cache");
const { iconCatalog, findSiteByHost } = require("./site-catalog");
const { generateCode, newToken, renderCaptcha, CAPTCHA_TTL_MS } = require("./captcha");
const { getForecast, searchCities, getBingWallpaper, defaultCity, bingFile, latestBingFile } = require("./weather");
const { fetchTitle, fetchIconUrls, fetchLogoList, parseHostPort } = require("./sitefetch");
const { safeFetch } = require("./safe-fetch");
const { sniffExt, sniffType, UPLOAD_EXTS } = require("./image");

/* Graphic captcha, cookie-backed: the extension loads the image through an
 * <img> tag and sends the code with withCredentials, so the token travels
 * in a cookie (the client only sends body.token when cookies are
 * unsupported). SameSite=None; Secure is what makes a cross-site cookie
 * flow from chrome-extension:// to this loopback origin; Secure is
 * honoured on loopback because it is a potentially trustworthy origin. */
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function captchaCookieHeader(token) {
  return `captcha_token=${token}; Path=/; HttpOnly; SameSite=None; Secure`;
}
function captchaTokenFrom(req, body) {
  if (body && typeof body.token === "string" && body.token) return body.token;
  return parseCookies(req).captcha_token || null;
}
/* Verify the graphic code the user typed (body.code) against the captcha
 * bound to this session. Returns {ok} or {ok:false, reason}. Consumes the
 * captcha on success (one-time use). */
function verifyGraphicCaptcha(req, body) {
  const token = captchaTokenFrom(req, body);
  if (!token) return { ok: false, reason: "no captcha token" };
  const row = getCaptcha(token);
  if (!row) return { ok: false, reason: "unknown captcha token" };
  if (row.used) return { ok: false, reason: "captcha already used" };
  if (Date.now() - row.created_at > CAPTCHA_TTL_MS) return { ok: false, reason: "captcha expired" };
  if (!body || body.code !== row.code) return { ok: false, reason: "captcha mismatch" };
  consumeCaptcha(token);
  return { ok: true };
}

/* ---- request shaping / abuse guards -------------------------------- */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9][0-9 -]{4,19}$/;
const SYNC_TYPES = new Set(["auto", "manual"]);
const SYNC_KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;
const UPLOAD_TYPE_RE = /^[A-Za-z0-9_-]{1,40}$/;
const UID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const THIRD_PARTIES = new Set(["google", "facebook", "qq", "weibo", "wechat"]);

/** The address rate limits are keyed on. X-Forwarded-For is honoured only
 * when the operator says a trusted reverse proxy sets it (TRUST_PROXY). */
function clientIp(req) {
  if (cfg.trustProxy) {
    const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    if (xff) return xff.slice(0, 64);
  }
  return req.socket.remoteAddress || "unknown";
}
function clientKey(req, scope) {
  return `${scope}:${clientIp(req)}`;
}
/** A request value as a bounded string ("" for anything that is not one). */
function str(v, max) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  return String(v).slice(0, max || 512);
}
/* Resolve wallpaper ids from the upstream cache/proxy first, then local. */
async function resolveWallpaperIds(ids) {
  const wanted = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || "").trim()).filter(Boolean);
  const out = [];
  if (wallpaperUpstream.enabled() && wanted.length) {
    try { out.push(...await wallpaperUpstream.getWallpapersById(wanted)); } catch (e) { /* local fallback */ }
  }
  const local = wallpaperList();
  for (const id of wanted) {
    if (out.some((w) => w._id === id)) continue;
    const one = local.find((w) => w._id === id);
    if (one) out.push(one);
  }
  return out;
}
/* A wallpaper-library image as the client stored it. The id is the client's
 * ("__wp_library_item__…"); the client tells library images from cloud ones
 * by that prefix wherever it keeps ids (recently used, collection), so it is
 * also what `_id` has to be. Thumbnail and display addresses are derived by
 * the client from `url`. */
function libraryImage(w) {
  const id = w.id || w._id || "";
  return Object.assign({}, w, { url: w.url || w.rawUrl || "", id, _id: id });
}
/** The images of a library row, skipping anything that is not an image record. */
function libraryImages(lib) {
  return (lib && Array.isArray(lib.wallpapers) ? lib.wallpapers : [])
    .filter((w) => w && typeof w === "object").map(libraryImage);
}
/** Returns true when the response was already sent (rate limited). */
function tooMany(req, res, scope, limit, windowMs) {
  return tooManyFor(req, res, clientKey(req, scope), limit, windowMs);
}
/** Same, for a caller-chosen key (per-account limits). */
function tooManyFor(req, res, key, limit, windowMs) {
  const r = rateLimit(key, limit, windowMs);
  if (r.ok) return false;
  sendJson(res, 200, errEnvelope(4029, `请求过于频繁，请 ${r.retryAfter} 秒后再试`), req.headers.origin);
  return true;
}
/** True when `key` is over budget; sends nothing (caller answers generically). */
function tooManyQuiet(key, limit, windowMs) {
  return !rateLimit(key, limit, windowMs).ok;
}
/* Outbound fetches on behalf of a caller (titles, icons, favicons) share one
 * budget per client, so this service cannot be used to hammer other sites. */
function fetchBudgetSpent(req) {
  return !rateLimit(clientKey(req, "sitefetch"), 120, 60 * 1000).ok;
}
/* The clients send MD5(password) (32 hex chars). Bound the length so a huge
 * value cannot be fed to scrypt. */
function validPassword(pw) {
  return typeof pw === "string" && pw.length >= 6 && pw.length <= 256;
}

const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(16).toString("hex"));

/* ---- one-time codes for password reset --------------------------------
 * This deployment has no mail/SMS channel, so the code is written to the
 * server log (stdout: `docker compose logs`), where only the operator can
 * read it. It is random per request, bound to the account, single use,
 * short lived and attempt-limited. A fixed, documented code here would let
 * anyone who knows an e-mail address take the account over. */
const RESET_CODE_TTL_MS = 10 * 60 * 1000;
const RESET_CODE_MAX_ATTEMPTS = 5;
function resetTarget(body) {
  const email = str(body.email, 254).trim().toLowerCase();
  if (email) return { target: `email:${email}`, user: findUserByEmail(email) };
  const phone = str(body.phone_number, 32).trim();
  if (phone) return { target: `phone:${phone}`, user: findUserByPhone(phone) };
  return { target: "", user: null };
}
function issueResetCode(target) {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  putVerifyCode(target, "reset", hashVerifyCode(target, "reset", code));
  console.log(`[reset-code] password reset code for ${target}: ${code} (valid 10 minutes, single use)`);
}
function checkResetCode(target, code, consume) {
  if (!target) return false;
  const row = getVerifyCode(target, "reset");
  if (!row) return false;
  if (Date.now() - row.createdAt > RESET_CODE_TTL_MS || row.attempts >= RESET_CODE_MAX_ATTEMPTS) {
    deleteVerifyCode(target, "reset");
    return false;
  }
  const given = str(code, 32).trim();
  if (!given || !sameString(row.codeHash, hashVerifyCode(target, "reset", given))) {
    bumpVerifyAttempts(target, "reset");
    return false;
  }
  if (consume) deleteVerifyCode(target, "reset");
  return true;
}
const RESET_CODE_ERROR = "验证码错误或已过期，请重新获取（验证码输出在服务器日志中，请联系管理员）";

/* [A] endpoints that require a valid Bearer token.
 *
 * The client sends its session only with the calls its upstream code marks
 * `_auth`; every other call arrives without one whether or not someone is
 * signed in, and a "token expired" answer makes it refresh its tokens and
 * repeat the call, again without a session. So a path belongs here only if
 * the client marks the call: listing one it does not mark breaks that
 * feature for everybody. scripts/audit-auth.mjs checks this list against
 * the client bundles. */
const AUTH_PATHS = new Set([
  "/v2/login_code/mobile_code",
  "/v2/user/verify_password",
  "/v2/get_email_bind_code",
  "/v2/bind/email", "/v2/bind/phone",
  "/v2/unbind/email", "/v2/unbind/phone",
  "/v2/user/get_user_profile",
  "/v2/upload/avatar",
  "/v2/sync/list", "/v2/sync/token", "/v2/sync/done", "/v2/sync/download_url",
  "/v2/sync/recover_basic",
  "/v2/like_wallpaper", "/v2/collection_wallpaper",
  "/v2/get_liked_wallpaper", "/v2/get_collection_wallpaper",
  "/v2/create_wallpaper_library", "/v2/get_user_wallpaper_library",
  "/v2/has_wallpaper_library",
  "/v2/remove_wallpaper_library", "/v2/remove_wallpaper_library_item",
  "/v2/add_images_to_library", "/v2/rename_wallpaper_library",
  "/v2/get_custom_color", "/v2/add_custom_color",
  "/v2/set_custom_color_items", "/v2/remove_custom_color",
  "/v2/upload/public_private_token",
  "/v2/upload/discard",
  // No client code calls this one; it stays closed.
  "/v2/upload_wallpaper",
  "/v2/check_token",
]);

/* ---- upload storage ----------------------------------------------------
 * Every path below cfg.uploadDir is derived from a key that went through
 * normalizeKey() (no "..", no absolute paths, storage alphabet only) and is
 * then resolved with safeJoin(), which refuses anything outside the root. */
const FILE_ROOTS = new Set(["sync", "uploads", "avatars", "wallpapers"]);

function uploadPath(key) {
  const rel = normalizeKey(key);
  return rel ? safeJoin(cfg.uploadDir, rel) : null;
}
/** Write `buf` at `key` (atomically); returns the stored key or null. */
function storeUpload(key, buf) {
  const rel = normalizeKey(key);
  const dest = rel ? safeJoin(cfg.uploadDir, rel) : null;
  if (!dest) return null;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, dest);
  return rel;
}
/* The key an upload is answered with (`url` says where the file is served).
 * It goes back into the client, and the note editor reads it: it looks the
 * picture it has just put into the note up by the third segment of that
 * key, which upstream is the file name it sent. Here a file sits in the
 * account's own directory below uploads/ (uploads/<type>/<uid>/<name>), so
 * the third segment of the stored key is the account id: the editor finds
 * no picture, takes it out of the note again and says the upload failed,
 * with the file already stored. A note image is therefore named from below
 * the uploads root, <type>/<uid>/<name>. Nothing else looks into the key:
 * the icon forms use the url, and the wallpaper library keeps the key as
 * it is given. */
const NOTE_IMAGE_ROOT = "uploads/infinity-notes-img/";
function answerKey(rel) {
  return rel.startsWith(NOTE_IMAGE_ROOT) ? rel.slice("uploads/".length) : rel;
}
function removeDir(dir) {
  if (!dir) return;
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* best effort */ }
}
function syncTypeDir(uid, type) {
  if (!UID_RE.test(String(uid)) || !SYNC_TYPES.has(type)) return null;
  return safeJoin(cfg.uploadDir, `sync/${uid}/${type}`);
}
/* recordId reaches here from a database row the client once supplied;
 * only a plain timestamp may name a directory to delete. */
function removeBackupFiles(uid, type, recordId) {
  const base = syncTypeDir(uid, type);
  if (!base || !/^\d{1,16}$/.test(String(recordId))) return;
  removeDir(safeJoin(base, String(recordId)));
}
/* Upload tokens are minted before /v2/sync/done records the backup, so an
 * interrupted (or abusive) client leaves timestamp directories no record
 * points at. Drop those once they are older than the token lifetime. */
function pruneOrphanSyncDirs(uid, type) {
  const base = syncTypeDir(uid, type);
  if (!base) return;
  let names;
  try { names = fs.readdirSync(base); } catch (e) { return; }
  const known = new Set(listBackupRecordIds(uid, type));
  const cutoff = Date.now() - 2 * 3600 * 1000;
  for (const name of names) {
    if (known.has(name)) continue;
    if (/^\d{1,16}$/.test(name) && Number(name) > cutoff) continue;
    removeDir(safeJoin(base, name));
  }
}
/* ---- backup snapshots ---------------------------------------------------
 * After its first backup the client uploads only the stores that changed
 * (site, setting, note, ...). Each record must nevertheless be the complete
 * state at that moment: only three records are kept, so records holding
 * just the changed stores would push every other store out of the cloud,
 * and a newly signed-in device would restore a fraction of the data. */
const RECORD_ID_RE = /^\d{1,16}$/;
const SNAPSHOT_MAX_KEYS = 20;
/* The stores this client backs up. Accounts that were used before records
 * became snapshots can have a cloud that lacks some of them; /v2/sync/list
 * names those so that a client can upload its own copy again. */
const BACKUP_STORES = ["site", "setting", "wallpaper", "searcher", "todo", "note", "weather"];
function validSyncKeys(list) {
  return [...new Set((Array.isArray(list) ? list : []).map((k) => String(k)).filter((k) => SYNC_KEY_RE.test(k)))];
}
/** Check whether `fp` is a regular file. Confirmed absence (ENOENT / ENOTDIR)
 * returns false; any other filesystem error (EACCES, EIO, etc.) is rethrown so
 * callers never mistake a transient I/O or permission error for "missing". */
function statFileStrict(fp) {
  if (!fp) return false;
  try {
    return fs.statSync(fp).isFile();
  } catch (e) {
    if (e && (e.code === "ENOENT" || e.code === "ENOTDIR")) return false;
    throw e;
  }
}
function isFile(fp) {
  try { return !!fp && fs.statSync(fp).isFile(); } catch (e) { return false; }
}
/** Where the newest copy of every backed-up key lives: Map(key -> record id).
 * With complete snapshots that is the newest record for every key; records
 * written before snapshots existed are covered by looking further back. */
function latestSnapshot(uid, type) {
  const base = syncTypeDir(uid, type);
  const out = new Map();
  if (!base) return out;
  for (const rec of listBackups(uid, type)) {
    if (!RECORD_ID_RE.test(String(rec.id))) continue;
    for (const k of validSyncKeys(rec.keys)) {
      if (!out.has(k) && statFileStrict(safeJoin(base, `${rec.id}/${k}.json`))) out.set(k, String(rec.id));
    }
  }
  return out;
}
/** Complete the record being committed in `dir`: every key it did not
 * upload is taken over from the newest copy (a hard link where the
 * filesystem has them, a copy otherwise). Fails loudly if any expected store
 * cannot be linked/copied and verified on disk, so callers abort the commit
 * instead of committing an incomplete snapshot and pruning intact history. */
function carryForward(uid, type, dir, uploaded, snapshot = latestSnapshot(uid, type)) {
  const keys = uploaded.slice();
  const keySet = new Set(keys);
  const base = syncTypeDir(uid, type);
  if (!base) {
    if (snapshot.size > 0) throw new Error("invalid sync directory");
    return keys;
  }
  for (const [k, recordId] of snapshot) {
    if (keys.length >= SNAPSHOT_MAX_KEYS) break;
    if (keySet.has(k)) continue;
    const src = safeJoin(base, `${recordId}/${k}.json`);
    const dst = safeJoin(dir, `${k}.json`);
    if (!src || !dst) {
      throw new Error(`invalid carry-forward path for store ${k}`);
    }
    if (src !== dst) {
      if (!statFileStrict(dst)) {
        try {
          fs.linkSync(src, dst);
        } catch (linkErr) {
          fs.copyFileSync(src, dst);
        }
      }
    }
    if (!statFileStrict(dst)) {
      throw new Error(`carried-forward store ${k} missing after link/copy`);
    }
    keySet.add(k);
    keys.push(k);
  }
  return keys;
}
function canonicalJson(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : canonicalJson(x))).join(",")}]`;
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(",")}}`;
}
/** Canonical SHA-256 hash of a note snapshot's `list` array (ignoring UI-only
 * `checkedId`). Returns null if the file is unreadable or has no `list` array. */
function readNoteListHash(fp) {
  if (!fp) return null;
  try {
    const st = fs.statSync(fp);
    if (!st.isFile() || st.size > 16 * 1024 * 1024) return null;
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.list)) return null;
    return crypto.createHash("sha256").update(canonicalJson(parsed.list)).digest("hex");
  } catch (e) {
    return null;
  }
}
/** Classify a legacy (no `expected_revs`) `note` upload against the current
 * latest snapshot and older snapshots/history:
 * - `"noop"`:  `list` equals the latest snapshot's `list` (selection-only click on latest)
 * - `"stale"`: `list` differs from latest AND equals an older snapshot's `list`
 *              (old extension's `checkedId`-click upload bug on a stale snapshot)
 * - `"edit"`:  genuine content change (or non-list test payload) */
function classifyLegacyNoteUpload(uid, type, dir, known) {
  const uploadedHash = readNoteListHash(safeJoin(dir, "note.json"));
  if (!uploadedHash) return "edit";
  const base = syncTypeDir(uid, type);
  const latestRecId = known && known.get("note");
  if (!base || !latestRecId) return "edit";
  const latestHash = readNoteListHash(safeJoin(base, `${latestRecId}/note.json`));
  if (!latestHash) return "edit";
  if (uploadedHash === latestHash) return "noop";
  for (const rec of listBackups(uid, type)) {
    const rid = String(rec.id);
    if (rid === latestRecId || !RECORD_ID_RE.test(rid)) continue;
    const h = readNoteListHash(safeJoin(base, `${rid}/note.json`));
    if (h && h === uploadedHash) return "stale";
  }
  const historicalHashes = listNoteHashes(uid, type);
  if (historicalHashes.has(uploadedHash)) return "stale";
  return "edit";
}
/* The upload-token timestamp names the record's directory. Two devices of
 * one account asking in the same millisecond must not share it. */
const lastSyncStamp = new Map();
function nextSyncStamp(uid, type) {
  const k = `${uid}:${type}`;
  const ts = Math.max(Date.now(), (lastSyncStamp.get(k) || 0) + 1);
  if (lastSyncStamp.size > 10000) lastSyncStamp.clear();
  lastSyncStamp.set(k, ts);
  return ts;
}
/** Keys uploaded by records committed after `baseId`, or null when `baseId`
 * is missing or unknown (never existed, or fell off the durable sync_events
 * window). When `baseId` is already the newest commit (`at === 0`), returns an
 * empty Set so `download_url?id=latest&base=<latest>` yields `data: []`
 * instead of pushing unchanged stores back over unsynced local edits. */
function changedSince(uid, type, baseId) {
  if (!baseId) return null;
  const target = String(baseId);
  const events = listSyncEvents(uid, type);
  let at = events.findIndex((r) => String(r.id) === target);
  let source = events;
  if (at < 0) {
    // Fallback for any pre-migration backup rows not yet in sync_events.
    const backups = listBackups(uid, type);
    at = backups.findIndex((r) => String(r.id) === target);
    if (at < 0) return null;
    source = backups;
  }
  const changed = new Set();
  for (const rec of source.slice(0, at)) {
    for (const k of validSyncKeys(rec.fresh)) changed.add(k);
  }
  return changed;
}
/** Per-store latest committed record_id map, scoped to keys present in
 * `snapshot` when provided so damaged clouds never report a missing store
 * as present in `store_revs`. */
function activeStoreRevs(uid, type, snapshot) {
  const revs = getStoreRevs(uid, type);
  if (!snapshot) return revs;
  const out = {};
  for (const [k, v] of Object.entries(revs)) {
    if (snapshot.has(k)) out[k] = v;
  }
  return out;
}
/** Per-store download-trigger revision map (ONLY fresh keys — excludes
 * missing-store restorations so already-synced devices keep their local copy),
 * scoped to keys present in `snapshot` when provided. */
function activeFreshRevs(uid, type, snapshot) {
  const revs = getFreshRevs(uid, type);
  if (!snapshot) return revs;
  const out = {};
  for (const [k, v] of Object.entries(revs)) {
    if (snapshot.has(k)) out[k] = v;
  }
  return out;
}

/** Everything a deleted account stored on disk. */
function removeUserFiles(uid) {
  if (!UID_RE.test(String(uid))) return;
  removeDir(safeJoin(cfg.uploadDir, `sync/${uid}`));
  removeDir(safeJoin(cfg.uploadDir, `avatars/${uid}`));
  removeDir(safeJoin(cfg.uploadDir, `wallpapers/${uid}`));
  let types = [];
  try { types = fs.readdirSync(path.join(cfg.uploadDir, "uploads")); } catch (e) { /* none */ }
  for (const t of types) {
    if (UPLOAD_TYPE_RE.test(t)) removeDir(safeJoin(cfg.uploadDir, `uploads/${t}/${uid}`));
  }
  usageCache.delete(uid);
}

/* Per-account disk usage for images (icons, note images, wallpaper library,
 * avatar). Walked at most once a minute per account and adjusted on write. */
const usageCache = new Map();
function dirSize(dir) {
  let total = 0;
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return 0; }
  for (const ent of ents) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) total += dirSize(full);
    else if (ent.isFile()) { try { total += fs.statSync(full).size; } catch (e) { /* raced */ } }
  }
  return total;
}
function userUploadBytes(uid) {
  const now = Date.now();
  const hit = usageCache.get(uid);
  if (hit && now - hit.ts < 60 * 1000) return hit.bytes;
  let bytes = dirSize(path.join(cfg.uploadDir, "avatars", uid)) + dirSize(path.join(cfg.uploadDir, "wallpapers", uid));
  let types = [];
  try { types = fs.readdirSync(path.join(cfg.uploadDir, "uploads")); } catch (e) { /* none */ }
  for (const t of types) bytes += dirSize(path.join(cfg.uploadDir, "uploads", t, uid));
  if (usageCache.size > 5000) usageCache.clear();
  usageCache.set(uid, { bytes, ts: now });
  return bytes;
}
function overQuota(uid, incoming) {
  return userUploadBytes(uid) + incoming > cfg.uploadQuotaMb * 1024 * 1024;
}
function addUsage(uid, bytes) {
  const hit = usageCache.get(uid);
  if (hit) hit.bytes += bytes;
}
function uploadCleanupDeps(user) {
  return {
    uploadDir: cfg.uploadDir,
    listLibraries,
    findUserByUid,
    listBackupRecordIds,
    syncTypeDir,
    addPendingUploadDelete,
    removePendingUploadDelete,
    listPendingUploadDeletes,
    onUnlinked: (ownerUid) => usageCache.delete(ownerUid),
    user,
  };
}
/** An uploaded image must be a raster format we recognise from its bytes;
 * the client-declared type and file name decide nothing. */
function uploadImageExt(data) {
  const ext = sniffExt(data);
  return UPLOAD_EXTS.has(ext) ? ext : "";
}
const IMAGE_ONLY_MESSAGE = "只能上传图片文件（png / jpg / gif / webp / ico）";
const QUOTA_MESSAGE = "上传空间已用完，请删除不用的图片或联系管理员";
const LOGIN_TO_UPLOAD_MESSAGE = "请先登录后再上传图片";
const EXTENSION_ONLY_MESSAGE = "未登录时只能通过本服务器提供的扩展上传图片。请登录后再上传；如果扩展是旧版本，请从本服务器重新下载安装";
const ANON_FULL_MESSAGE = "未登录上传的图片空间已满，请登录后再上传";
const ANON_DAILY_MESSAGE = "今天未登录上传的图片太多了，请登录后再上传，或明天再试";
function anonTooLargeMessage() {
  return `未登录上传的图片不能超过 ${Math.round(cfg.anonUploadMaxBytes / 1024)} KB，请登录后再上传`;
}

/** Send bytes this service did not author (uploads, fetched icons). */
function sendBytes(res, data, type, cacheControl, head) {
  res.writeHead(200, Object.assign({
    "Content-Type": type,
    "Content-Length": data.length,
    "Cache-Control": cacheControl,
    "Access-Control-Allow-Origin": "*",
  }, UNTRUSTED_CONTENT_HEADERS));
  res.end(head ? undefined : data);
}
// Log the first request for each missing static asset. Missing /cdn/ files
// are served the gray placeholder, which is otherwise indistinguishable from
// a real asset in the browser; this makes gaps auditable from server.log.
const missingAssets = new Set();
function logMissingAsset(p) {
  if (missingAssets.has(p) || missingAssets.size >= 2000) return;
  missingAssets.add(p);
  console.log(`[missing-asset] ${p}`);
}

/* ---- web edition (web/, generated by scripts/patch-web.py) ---------- */
const WEB_PREFIXES = [
  "/vendor/", "/newtab/", "/images/", "/icon/", "/_locales/",
  "/user-register/", "/user-setting/", "/find-password/",
  "/reset-password/", "/modify-password/",
];
const WEB_ROOT_FILES = new Set([
  "/serviceworker.js", "/BUILD-INFO.json", "/manifest.json", "/private-web.js", "/private-sites.js",
]);
const WEB_CHUNK_RE = /^\/(?:\d+\.[0-9a-f]{12,}|level\.[0-9a-f]{12,})\.js$/;
function isWebRequest(p) {
  if (p === "/" || p === "/index.html") return true;
  if (WEB_ROOT_FILES.has(p)) return true;
  if (WEB_CHUNK_RE.test(p)) return true;
  return WEB_PREFIXES.some((pre) => p.startsWith(pre));
}
/** Serve a file from web/, falling back to rebuild/ for shared assets. */
function serveWeb(req, res, p, url) {
  let rel;
  try { rel = decodeURIComponent(p.replace(/^\/+/, "")); } catch (e) { return false; }
  if (!rel) rel = "index.html";
  const hasVersion = !!(url && url.searchParams && url.searchParams.get("v"));
  const bases = [cfg.webDir];
  if (rel.startsWith("images/") || rel.startsWith("icon/")) bases.push(cfg.rebuildDir);
  if (rel.startsWith("_locales/")) bases.unshift(cfg.rebuildDir);
  for (const base of bases) {
    let fp = safeJoin(base, rel);
    if (!fp || !fs.existsSync(fp)) continue;
    if (fs.statSync(fp).isDirectory()) fp = safeJoin(base, rel.replace(/\/?$/, "/index.html"));
    if (fp && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      const isHtml = /\.html?$/i.test(fp);
      const isJson = /\.json$/i.test(fp);
      const isScriptOrStyle = /\.(?:js|css)$/i.test(fp);
      const cacheControl = (isHtml || isJson || rel === "serviceworker.js" || (isScriptOrStyle && !hasVersion))
        ? "no-cache"
        : "public, max-age=600";
      // Pages must not be framed by another site (clickjacking) and should
      // not leak full URLs to the sites the user opens from them.
      const headers = isHtml
        ? { "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": "strict-origin-when-cross-origin" }
        : undefined;
      return serveFile(res, fp, null, { cacheControl, head: req.method === "HEAD", headers });
    }
  }
  return false;
}

async function handle(req, res, url, body, raw) {
  const p = url.pathname;
  const q = url.searchParams;
  const method = req.method;
  const B = cfg.base;

  /* ---- static / health ------------------------------------------ */
  if (method === "GET" && p === "/api") {
    return sendJson(res, 200, { ok: true, service: "infinity-pro-tab backend", version: "11.0.41", base: B }, req.headers.origin);
  }
  if (method === "GET" && p === "/health") {
    return sendJson(res, 200, { ok: true, uptime: process.uptime() }, req.headers.origin);
  }
  /* Browser-extension package for this deployment (same process, cached). */
  if ((method === "GET" || method === "HEAD") && p === "/extension/info") {
    try {
      return sendJson(res, 200, envelope(extensionInfo()), req.headers.origin);
    } catch (e) {
      return sendJson(res, 500, errEnvelope(5000, String(e.message || e)), req.headers.origin);
    }
  }
  if ((method === "GET" || method === "HEAD") && p === "/extension/download") {
    if (tooMany(req, res, "extension", 30, 60 * 1000)) return;
    try {
      const pkg = await ensurePackage();
      const size = fs.statSync(pkg.file).size;
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${pkg.filename}"`,
        "Content-Length": size,
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": req.headers.origin || "*",
        "X-Extension-Base": cfg.base,
        "X-Extension-Version": pkg.info.version,
      });
      if (method === "HEAD") return res.end();
      fs.createReadStream(pkg.file).pipe(res);
      return;
    } catch (e) {
      console.error("[extension] package error:", e);
      return sendJson(res, 500, errEnvelope(5000, `extension package failed: ${e.message || e}`), req.headers.origin);
    }
  }
  /* Web edition: /, /user-register/, chunks, vendor/, images/, locales. */
  if ((method === "GET" || method === "HEAD") && isWebRequest(p)) {
    if (serveWeb(req, res, p, url)) return;
    return sendJson(res, 404, { code: 404, message: `web file not found: ${p}`, data: null }, req.headers.origin);
  }
  const placeholder = (jpg) => serveFile(res, path.join(cfg.assetDir, jpg ? "placeholder.jpg" : "placeholder.png"),
    null, { cacheControl: "public, max-age=60" });
  if (method === "GET" && p === "/assets/bing/latest.jpg") {
    // Stable local URL for the legacy V1 migration path (the old client
    // built an Infinity-hosted URL here). Ensures today's Bing file
    // exists, then serves it from disk; never redirects to Bing.
    const bing = await getBingWallpaper();
    if (bing && bing.rawSrc) {
      let file = null;
      try { file = bingFile(new URL(bing.rawSrc).pathname); } catch (e) { /* newest local file below */ }
      if (file && serveFile(res, file)) return;
    }
    const latest = latestBingFile();
    if (latest && serveFile(res, latest)) return;
    return sendJson(res, 404, { code: 404, message: "bing image not available" }, req.headers.origin);
  }
  if (method === "GET" && p.startsWith("/icon-cache/")) {
    const m = /^\/icon-cache\/([a-f0-9]{64})\.[a-z]+$/.exec(p);
    let hit = null;
    if (m) {
      hit = iconCache.getCached(m[1]);
      // An entry evicted by the cache quota is downloaded again from its
      // recorded source; that costs an outbound request, so it is budgeted.
      if (!hit && !fetchBudgetSpent(req)) {
        try { hit = await iconCache.getCachedOrRefetch(m[1]); } catch (e) { hit = null; }
      }
    }
    if (hit) return sendBytes(res, hit.data, hit.type, "public, max-age=31536000, immutable");
    if (placeholder()) return;
    return sendJson(res, 404, { code: 404, message: "icon cache miss" }, req.headers.origin);
  }
  if (method === "GET" && p === "/legacy-icon") {
    // Old backups reference official icon CDNs. Fetch/cache those bytes here
    // so the client still talks only to this backend. Allow-list lives in
    // legacy-icon-upstream.js; failures fall back to the local placeholder.
    const raw = str(q.get("u"), 2048);
    let hit = legacyIconUpstream.peek(raw);
    // Only cache misses reach the upstream; an imported backup can ask for
    // several hundred icons at once, hence the generous separate budget.
    if (!hit && rateLimit(clientKey(req, "legacy-icon"), 600, 60 * 1000).ok) {
      try { hit = await legacyIconUpstream.get(raw); } catch (e) { /* fall through */ }
    }
    if (hit) return sendBytes(res, hit.data, hit.type, "public, max-age=31536000, immutable");
    if (placeholder()) return;
    return sendJson(res, 404, { code: 404, message: "legacy icon not available" }, req.headers.origin);
  }
  if (method === "GET" && p.startsWith("/favicon/") && p.endsWith(".png")) {
    // Local replacement for the former official favicon service. The client
    // builds /favicon/<host>.png; we fetch that site's own icon (no
    // third-party favicon service) through safe-fetch, keep it on disk and
    // fall back to the local placeholder. Third-party dependency: the
    // target site itself (documented in docs/third-party.md).
    const decoded = safeDecode(p.slice("/favicon/".length, -".png".length));
    const parsed = decoded === null ? null : parseHostPort(decoded);
    const notFound = () => placeholder() ||
      sendJson(res, 404, { code: 404, message: "favicon not available" }, req.headers.origin);
    if (!parsed) return notFound();
    const cacheDir = path.join(cfg.dataDir, "favicon-cache");
    // parseHostPort admits only [a-z0-9.-] plus an optional :port.
    const cacheFile = safeJoin(cacheDir, `${parsed.host.replace(/:/g, "_")}.png`);
    if (!cacheFile) return notFound();
    if (fs.existsSync(cacheFile)) {
      let buf = null;
      try { buf = fs.readFileSync(cacheFile); } catch (e) { buf = null; }
      const type = buf ? sniffType(buf) : "";
      if (type) return sendBytes(res, buf, type, "public, max-age=86400");
      try { fs.unlinkSync(cacheFile); } catch (e) { /* stale non-image entry */ }
    }
    if (fetchBudgetSpent(req)) return notFound();
    let icon = null;
    try {
      const icons = await fetchIconUrls(parsed.host);
      for (const ic of icons.slice(0, 3)) {
        try {
          const r = await safeFetch(ic.url, {
            timeoutMs: 3000, maxBytes: 1024 * 1024, headers: { accept: "image/*,*/*;q=0.5" },
          });
          if (r.ok && r.body.length && sniffType(r.body)) { icon = r.body; break; }
        } catch (e) { /* try next icon */ }
      }
    } catch (e) { /* fall back below */ }
    if (icon) {
      try { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cacheFile, icon); } catch (e) { /* best effort */ }
      return sendBytes(res, icon, sniffType(icon), "public, max-age=86400");
    }
    return notFound();
  }
  if (method === "GET" && p.startsWith("/assets/")) {
    const rel = safeDecode(p.slice("/assets/".length));
    if (rel !== null) {
      // Downloaded Bing images live in the data directory (see weather.js).
      const bing = /^bing\/([^/]+)$/.exec(rel);
      const fp = (bing && bingFile(bing[1])) || safeJoin(cfg.assetDir, rel);
      if (fp && serveFile(res, fp)) return;
    }
    logMissingAsset(p);
    return sendJson(res, 404, { code: 404, message: "asset not found" }, req.headers.origin);
  }
  if (method === "GET" && p.startsWith("/cdn/")) {
    const rel = safeDecode(p.slice("/cdn/".length));
    const fp = rel === null ? null : safeJoin(path.join(cfg.assetDir, "cdn"), rel);
    if (fp && serveFile(res, fp)) return;
    logMissingAsset(p);
    if (placeholder(/\.jpe?g$/i.test(p))) return;
    return sendJson(res, 404, { code: 404, message: "cdn asset not found" }, req.headers.origin);
  }
  if ((method === "GET" || method === "HEAD") && p.startsWith("/files/")) {
    const decoded = safeDecode(p.slice("/files/".length));
    const rel = decoded === null ? null : normalizeKey(decoded);
    const root = rel ? rel.split("/")[0] : "";
    if (!rel || !FILE_ROOTS.has(root)) {
      return sendJson(res, 404, { code: 404, message: "file not found" }, req.headers.origin);
    }
    // Sync backups are private personal data: require the HMAC `sig` query
    // minted by /v2/sync/download_url for this exact key. Uploaded images
    // (icons, note images, avatars) are addressed by unguessable URLs
    // because CSS backgrounds and <img> cannot send an Authorization header.
    if (root === "sync" && !verifyFileToken(rel, q.get("sig") || "")) {
      return sendJson(res, 403, { code: 403, message: "file signature required" }, req.headers.origin);
    }
    const fp = safeJoin(cfg.uploadDir, rel);
    let buf = null;
    try { if (fp && fs.statSync(fp).isFile()) buf = fs.readFileSync(fp); } catch (e) { buf = null; }
    if (!buf) return sendJson(res, 404, { code: 404, message: "file not found" }, req.headers.origin);
    if (root === "sync") {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Content-Length": buf.length,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Access-Control-Allow-Origin": "*",
      });
      return res.end(method === "HEAD" ? undefined : buf);
    }
    const type = sniffType(buf);
    if (type) return sendBytes(res, buf, type, "public, max-age=31536000, immutable", method === "HEAD");
    // Not an image we recognise: hand it over as a download, never inline.
    res.writeHead(200, Object.assign({
      "Content-Type": "application/octet-stream",
      "Content-Length": buf.length,
      "Content-Disposition": "attachment",
      "Cache-Control": "private, max-age=0",
      "Access-Control-Allow-Origin": "*",
    }, UNTRUSTED_CONTENT_HEADERS));
    return res.end(method === "HEAD" ? undefined : buf);
  }
  /* OSS-style direct upload target (sync + generic upload token host).
   * The multipart form must carry a valid HMAC-signed upload token whose
   * prefix covers the (normalized) key being written; anything else is
   * rejected with a non-2xx status so the client's HTTP layer treats the
   * upload as failed. The key then decides the content policy: sync keys
   * hold JSON backups, everything under uploads/ must be an image. */
  if (method === "POST" && (p === "/oss-upload" || p === "/upload")) {
    // Refusals are non-2xx: the client reads a 2xx body as {key, url}.
    const deny = (status, code, message) =>
      sendJson(res, status, { code, message, error: message, data: null }, req.headers.origin);
    const busy = (r) => deny(429, 4029, `请求过于频繁，请 ${r.retryAfter} 秒后再试`);
    const all = rateLimit(clientKey(req, "upload"), 240, 60 * 1000);
    if (!all.ok) return busy(all);
    const mp = parseMultipart(req, raw);
    const key = normalizeKey(mp.fields.key);
    const vt = verifyUploadToken(mp.fields.token);
    if (!vt || !key || !prefixAllows(vt.prefix, key)) return deny(403, 4001, "invalid or expired upload token");
    const file = mp.files[0];
    if (!file) return deny(400, 4000, "no file");
    let quotaUid = "";
    let anonymous = false;
    if (/^sync\/[A-Za-z0-9_-]{1,64}\/(?:auto|manual)\/\d{1,16}\/[A-Za-z0-9_-]{1,40}\.json$/.test(key)) {
      // backup payloads are opaque JSON documents
    } else if (key.split("/")[2] === anon.ANON_SEGMENT) {
      // An icon image stored without an account (see anon-upload.js).
      if (cfg.anonUpload === "off" || !anon.isAnonKey(key)) return deny(403, 4001, "invalid upload key");
      const size = file.data.length;
      if (!uploadImageExt(file.data)) return deny(415, 4015, IMAGE_ONLY_MESSAGE);
      if (size > cfg.anonUploadMaxBytes) return deny(413, 4016, anonTooLargeMessage());
      const files = rateLimit(clientKey(req, "anon-upload"), anon.LIMITS.filesPer10Min, 10 * 60 * 1000);
      if (!files.ok) return busy(files);
      const day = rateLimit(clientKey(req, "anon-upload-kb"), anon.LIMITS.kbPerDay, 24 * 3600 * 1000, Math.ceil(size / 1024));
      if (!day.ok) return deny(429, 4029, ANON_DAILY_MESSAGE);
      // The official policy is insert-only as well: a token never replaces a file.
      if (isFile(uploadPath(key))) return deny(409, 4009, "file exists");
      if (anon.poolFull(size)) return deny(413, 4014, ANON_FULL_MESSAGE);
      anonymous = true;
    } else if (/^uploads\/[A-Za-z0-9_-]{1,40}\/[A-Za-z0-9_-]{1,64}\//.test(key)) {
      quotaUid = key.split("/")[2];
      if (!findUserByUid(quotaUid)) return deny(403, 4001, "invalid or expired upload token");
      if (!uploadImageExt(file.data)) return deny(415, 4015, IMAGE_ONLY_MESSAGE);
      if (overQuota(quotaUid, file.data.length)) return deny(413, 4013, QUOTA_MESSAGE);
    } else {
      return deny(403, 4001, "invalid upload key");
    }
    const rel = storeUpload(key, file.data);
    if (!rel) return deny(403, 4001, "invalid upload key");
    if (quotaUid) addUsage(quotaUid, file.data.length);
    if (anonymous) anon.poolAdd(file.data.length);
    return sendJson(res, 200, { key: answerKey(rel), url: `${B}/files/${rel}` }, req.headers.origin);
  }
  /* mock OAuth provider page (opened as popup by the extension) */
  const oauthM = /^\/v2\/login\/(google|facebook|qq|weibo|wechat)$/.exec(p);
  if (method === "GET" && oauthM && !cfg.mockOauth) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff" });
    return res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="font-family:sans-serif;padding:40px"><h2>第三方登录未启用</h2><p>本私有服务未启用第三方登录，请关闭此页，使用账号和密码登录。</p></body></html>`);
  }
  if (method === "GET" && oauthM) {
    const channel = oauthM[1];
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mock ${channel} login</title></head><body style="font-family:sans-serif;padding:40px">
<h2>本地模拟 ${channel} 登录</h2><p>这是私有服务的第三方登录页。点下面的按钮模拟授权成功，扩展会收到登录回传。</p>
<button id="ok" style="font-size:16px;padding:10px 20px">模拟授权成功并返回</button>
<script>
document.getElementById("ok").onclick = function(){ sendBack(); };
function sendBack(){
  fetch("/v2/mock-oauth-token?channel=${channel}").then(r=>r.json()).then(d=>{
    const p = d.data || d;
    const msg = {key:"login", channel:${JSON.stringify(channel)}, user:p.user, token:p.token, refreshToken:p.refreshToken, uid:p.user && p.user.uid, secret:p.user && p.user.secret, email:p.user && p.user.email, mockToken:p.mockToken};
    if (window.opener) window.opener.postMessage(msg, "*");
    window.parent.postMessage(msg, "*");
    document.body.innerHTML = "<h2>已回传登录信息，可以关闭此页</h2>";
    setTimeout(()=>window.close(), 800);
  });
}
</script></body></html>`);
  }
  if (method === "GET" && p === "/v2/mock-oauth-token") {
    // Development aid only: it signs anyone in to a shared account.
    const channel = q.get("channel") || "google";
    if (!cfg.mockOauth || !THIRD_PARTIES.has(channel)) {
      return sendJson(res, 200, errEnvelope(4004, "third-party login is not enabled on this private service"), req.headers.origin);
    }
    if (tooMany(req, res, "login", 60, 60 * 1000)) return;
    const email = `mock-${channel}@mock.local`;
    let u = findUserByEmail(email);
    if (!u) {
      u = createUser({ email, name: `Mock ${channel} User` });
      u.third_account = { [channel]: `mock-${channel}-id` };
      saveUser(u);
    }
    const { token, refreshToken } = issueTokens(u.uid);
    // Short-lived proof that this login came from our own mock provider page.
    // /v2/user/login_uid (legacy QQ/WeChat path) requires this token.
    const mockToken = signUploadToken(`mock-oauth/${email}`, 300, "mock");
    return sendJson(res, 200, envelope({ user: publicUser(u), token, refreshToken, mockToken }), req.headers.origin);
  }
  if (method === "GET" && p === "/oauth/qr") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="font-family:sans-serif;padding:40px"><h2>扫码登录（私有服务）</h2><p>私有服务不支持扫码，请关闭此页，在扩展里使用邮箱登录。</p></body></html>`);
  }
  if (method === "GET" && p === "/v2/bind/to") {
    // The profile "third-party account" tab opens this popup and listens for
    // {key:"bind", message:{type, code}}. The actual bind is a POST /v2/bind/{type}
    // performed by the opener; this page only mints the mock authorization code.
    const type = q.get("type") || "wechat";
    const allowed = new Set(["google", "facebook", "qq", "weibo", "wechat"]);
    if (!allowed.has(type)) {
      return sendJson(res, 200, { code: 4004, message: "unsupported provider", data: null }, req.headers.origin);
    }
    const t = JSON.stringify(type);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mock ${type} bind</title></head>
<body style="font-family:sans-serif;padding:40px">
<h2>本地模拟 ${type} 账号绑定</h2>
<p>私有服务的第三方绑定使用本地模拟流程。点击下面的按钮完成绑定并返回。</p>
<button id="ok" style="font-size:16px;padding:10px 20px">模拟授权并绑定</button>
<script>
document.getElementById("ok").onclick = function(){
  var msg = {key:"bind", message:{type:${t}, code:"mock-bind-" + ${t}}};
  if (window.opener) window.opener.postMessage(msg, "*");
  if (window.parent && window.parent !== window) window.parent.postMessage(msg, "*");
  document.body.innerHTML = "<h2>已返回绑定结果，可以关闭此页</h2>";
  setTimeout(function(){ window.close(); }, 800);
};
</script></body></html>`);
  }

  /* ---- auth guard for [A] endpoints ------------------------------ */
  const needsAuth = (p.startsWith("/v2/") && AUTH_PATHS.has(p)) ||
    /^\/v2\/user\/modify_password\//.test(p) ||
    /^\/v2\/user\/update_profile\//.test(p) ||
    /^\/v2\/user\/delete\//.test(p) ||
    /^\/v2\/bind\//.test(p) || /^\/v2\/unbind\//.test(p);
  let uid = null;
  if (needsAuth) {
    uid = authUid(req);
    if (!uid || !findUserByUid(uid)) {
      return sendJson(res, 200, errEnvelope(3010, "token expired"), req.headers.origin);
    }
  }
  const me = uid ? findUserByUid(uid) : null;

  /* ---- V2 auth & account ---------------------------------------- */
  /** Session payload every sign-in style response carries. */
  const session = (u) => {
    const { token, refreshToken } = issueTokens(u.uid);
    return { user: publicUser(u), token, refreshToken };
  };
  if (method === "POST" && p === "/v2/user/register") {
    if (tooMany(req, res, "register", 30, 60 * 1000)) return;
    if (!cfg.allowRegister) {
      return sendJson(res, 200, errEnvelope(4010, "本服务已关闭注册，请联系管理员"), req.headers.origin);
    }
    const email = str(body.email, 254).trim();
    const { password, code } = body;
    if (!email || !password) return sendJson(res, 200, errEnvelope(4000, "email and password required"), req.headers.origin);
    // The extension registration page still sends the fixed e-mail code;
    // the web registration page (account+password only) sends none.
    if (code !== undefined && code !== null && String(code) !== "" && String(code) !== cfg.verifyCode) {
      return sendJson(res, 200, errEnvelope(4001, `验证码错误（私有服务固定为 ${cfg.verifyCode}）`), req.headers.origin);
    }
    if (!EMAIL_RE.test(email)) {
      return sendJson(res, 200, errEnvelope(4005, "邮箱格式不正确"), req.headers.origin);
    }
    if (!validPassword(password)) {
      return sendJson(res, 200, errEnvelope(4006, "密码至少 6 位"), req.headers.origin);
    }
    if (findUserByEmail(email)) return sendJson(res, 200, errEnvelope(4002, "该邮箱已注册"), req.headers.origin);
    const displayName = str(body.name, 50).trim() || email.split("@")[0].slice(0, 50);
    const u = createUser({ email, password: hashPassword(password), name: displayName });
    return sendJson(res, 200, envelope(session(u)), req.headers.origin);
  }
  if (method === "POST" && (p === "/v2/user/login" || p === "/v2/user/v1_basic_login")) {
    // /v1_basic_login is the old login path with the same contract.
    if (tooMany(req, res, "login", 60, 60 * 1000)) return;
    const email = str(body.email, 254).trim();
    const phone = str(body.phone_number, 32).trim();
    const { password } = body;
    const bad = () => sendJson(res, 200, errEnvelope(4000, "邮箱/手机号或密码错误"), req.headers.origin);
    if (!validPassword(password) || (!email && !phone)) return bad();
    // Per-account budget on top of the per-address one: guessing one
    // account's password from many addresses is throttled as well.
    if (tooManyFor(req, res, `login-account:${(email || phone).toLowerCase()}`, 20, 10 * 60 * 1000)) return;
    const u = (email && findUserByEmail(email)) || (phone && findUserByPhone(phone));
    // Unknown accounts cost one scrypt too, so response time does not tell
    // an existing account from a missing one.
    const v = verifyPassword(u ? u.password : DUMMY_PASSWORD_HASH, password);
    if (!u || !v.ok) return bad();
    if (v.rehash) { u.password = v.rehash; saveUser(u); }
    return sendJson(res, 200, envelope(session(u)), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/user/login_uid") {
    // Legacy QQ/WeChat login path. It must present the short-lived mock
    // token minted by /v2/mock-oauth-token for the same email; never trust a
    // raw uid from the request. Off unless the mock provider is enabled.
    const email = str(body.email, 254);
    const vt = cfg.mockOauth ? verifyUploadToken(body.mockToken, "mock") : null;
    if (!email || !vt || vt.prefix !== `mock-oauth/${email}`) {
      return sendJson(res, 200, errEnvelope(4004, "third-party login requires a valid provider token"), req.headers.origin);
    }
    let u = findUserByEmail(email);
    if (!u) {
      u = createUser({ email, name: str(body.name || body.nickname, 50) || email.split("@")[0] });
    }
    return sendJson(res, 200, envelope(session(u)), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/check_token") {
    // reached only with a valid token (AUTH_PATHS guard above); the client
    // just wants code 0 to know the session is still good
    return sendJson(res, 200, envelope({ valid: true }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/user/user_hash") {
    // called after register/login with the returned uid+secret; the client
    // reads data.mobileuid and tolerates failure, so return a deterministic
    // hash of the pair
    const hash = crypto.createHash("md5")
      .update(`${str(q.get("uid"), 128)}:${str(q.get("secret"), 128)}`).digest("hex");
    return sendJson(res, 200, envelope({ hash, mobileuid: hash }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/refresh_token") {
    if (tooMany(req, res, "refresh", 120, 60 * 1000)) return;
    const rtUid = rotateRefreshToken(str(body.refresh_token, 256));
    if (!rtUid || !findUserByUid(rtUid)) {
      return sendJson(res, 200, errEnvelope(3010, "refresh token invalid"), req.headers.origin);
    }
    const { token, refreshToken } = issueTokens(rtUid);
    return sendJson(res, 200, envelope({ token, refreshToken }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/login_code/mobile_code") {
    // QR login is honestly unsupported on this private service: there is
    // no mobile app to scan a code, so no QR is issued at all. The client
    // (UserStore.getMobileloginUrl) treats a non-zero code as an error and
    // leaves mobileloginUrl empty, so the QR modal renders a blank canvas
    // instead of a scannable code — no fake QR is ever shown.
    return sendJson(res, 200, errEnvelope(4004, "QR code login is not supported by this private service; please sign in with your account and password （本私有服务不支持扫码登录，请使用账号密码登录）"), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/login_code/check") {
    return sendJson(res, 200, errEnvelope(4004, "QR code login is not supported by this private service; please sign in with your account and password （本私有服务不支持扫码登录，请使用账号密码登录）"), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/user/verify_password") {
    if (tooManyFor(req, res, `password-check:${me.uid}`, 20, 10 * 60 * 1000)) return;
    if (!me.password || !verifyPassword(me.password, str(body.password, 256)).ok) {
      return sendJson(res, 200, errEnvelope(4000, "原密码错误"), req.headers.origin);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  /** Store a new password and end every other session of the account. */
  const changePassword = (u, password) => {
    u.password = hashPassword(password);
    saveUser(u);
    revokeRefreshTokens(u.uid);
    bumpTokenEpoch(u.uid);
  };
  const modPw = /^\/v2\/user\/modify_password\/([^/]+)$/.exec(p);
  if (method === "POST" && modPw) {
    if (tooManyFor(req, res, `password-check:${me.uid}`, 20, 10 * 60 * 1000)) return;
    const v = verifyPassword(me.password, str(body.originPassword, 256));
    if (!v.ok) return sendJson(res, 200, errEnvelope(4000, "原密码错误"), req.headers.origin);
    if (!validPassword(body.newPassword)) {
      return sendJson(res, 200, errEnvelope(4006, "密码至少 6 位"), req.headers.origin);
    }
    changePassword(me, body.newPassword);
    // The page stores data.user/token/refreshToken as the new session, so
    // the device that changed the password stays signed in.
    return sendJson(res, 200, envelope(session(me)), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/user/forget_password") {
    // Step two of the find-password page: confirm the code before moving on.
    // The code is consumed only by reset_password below.
    if (tooMany(req, res, "reset", 30, 60 * 1000)) return;
    const { target, user } = resetTarget(body);
    if (!user || !checkResetCode(target, body.code, false)) {
      return sendJson(res, 200, errEnvelope(4001, RESET_CODE_ERROR), req.headers.origin);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/user/reset_password") {
    if (tooMany(req, res, "reset", 30, 60 * 1000)) return;
    const { target, user } = resetTarget(body);
    if (!validPassword(body.password)) return sendJson(res, 200, errEnvelope(4006, "密码至少 6 位"), req.headers.origin);
    if (!user || !checkResetCode(target, body.code, true)) {
      return sendJson(res, 200, errEnvelope(4001, RESET_CODE_ERROR), req.headers.origin);
    }
    changePassword(user, body.password);
    // The reset page signs the user in with the returned session.
    return sendJson(res, 200, envelope(session(user)), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/get_code2") {
    // "Send e-mail code" on the find-password page. The graphic captcha
    // guarding the send is real (wrong/expired/used -> 3021, which makes
    // the client refresh it). The answer is the same whether or not the
    // account exists; a code is only issued (to the server log) when it does.
    if (tooMany(req, res, "code", 30, 60 * 1000)) return;
    const v = verifyGraphicCaptcha(req, body);
    if (!v.ok) return sendJson(res, 200, errEnvelope(3021, `图形验证码错误（${v.reason}），请重新输入`), req.headers.origin);
    const { target, user } = resetTarget({ email: body.email });
    if (user && !tooManyQuiet(`reset-send:${target}`, 5, 60 * 60 * 1000)) issueResetCode(target);
    return sendJson(res, 200, envelope({ sent: true, hint: "验证码已输出到服务器日志，请联系管理员获取" }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/get_register_code2") {
    // Legacy registration page only; registration itself needs no code.
    if (tooMany(req, res, "code", 30, 60 * 1000)) return;
    const v = verifyGraphicCaptcha(req, body);
    if (!v.ok) return sendJson(res, 200, errEnvelope(3021, `图形验证码错误（${v.reason}），请重新输入`), req.headers.origin);
    return sendJson(res, 200, envelope({ sent: true, code: cfg.verifyCode, hint: `私有服务验证码固定为 ${cfg.verifyCode}` }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/phone/send_code") {
    if (tooMany(req, res, "code", 30, 60 * 1000)) return;
    const v = verifyGraphicCaptcha(req, body);
    if (!v.ok) return sendJson(res, 200, errEnvelope(3021, `图形验证码错误（${v.reason}），请重新输入`), req.headers.origin);
    if (body.type === "reset_password") {
      const { target, user } = resetTarget({ phone_number: body.phone_number });
      if (user && !tooManyQuiet(`reset-send:${target}`, 5, 60 * 60 * 1000)) issueResetCode(target);
      return sendJson(res, 200, envelope({ sent: true }), req.headers.origin);
    }
    // Binding a phone number to one's own account: the fixed code remains.
    return sendJson(res, 200, envelope({ sent: true, code: cfg.verifyCode }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/phone/verify_code") {
    // Only the find-password page calls this (phone variant of
    // forget_password), so it checks the one-time reset code.
    if (tooMany(req, res, "reset", 30, 60 * 1000)) return;
    const { target, user } = resetTarget({ phone_number: body.phone_number });
    if (!user || !checkResetCode(target, body.code, false)) {
      return sendJson(res, 200, errEnvelope(4001, RESET_CODE_ERROR), req.headers.origin);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/inspce_code") {
    // verify a code the user typed (legacy register flow); only reject when
    // the caller actually sent a code that is wrong
    if (body.code && body.code !== cfg.verifyCode) {
      return sendJson(res, 200, errEnvelope(4001, `验证码错误（私有服务固定为 ${cfg.verifyCode}）`), req.headers.origin);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/verify/get_img") {
    // Real captcha image, rendered per request from the code bound to this
    // session's token. The client loads it through an <img> tag
    // (/verify/get_img?t=<timestamp>), so the token comes from the query
    // (no-cookie clients) or the captcha_token cookie (Chrome extension).
    // Every load mints a fresh code for the token: clicking the image to
    // refresh, and the client's refresh after a successful send, both get a
    // new code. Never cached, never the same static file.
    if (!rateLimit(clientKey(req, "captcha"), 120, 60 * 1000).ok) {
      res.writeHead(429, { "Cache-Control": "no-store" });
      return res.end();
    }
    let token = str(q.get("token"), 64) || parseCookies(req).captcha_token || null;
    let code;
    if (token && getCaptcha(token)) {
      code = generateCode();
      refreshCaptcha(token, code);
    } else {
      token = newToken();
      code = generateCode();
      createCaptcha(token, code);
    }
    const png = renderCaptcha(code);
    res.writeHead(200, {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
      "Set-Cookie": captchaCookieHeader(token),
    });
    return res.end(png);
  }
  if (method === "GET" && p === "/v2/verify/get_token_img") {
    // No-cookie clients: mint a fresh token+code and hand back the image
    // URL plus the token (the client sends the token back with the code).
    // The code itself is never returned — it is only readable off the image.
    if (tooMany(req, res, "captcha", 120, 60 * 1000)) return;
    const token = newToken();
    createCaptcha(token, generateCode());
    const img = `${B}/v2/verify/get_img?token=${token}`;
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": req.headers.origin || "*",
      "Access-Control-Allow-Credentials": "true",
      "Set-Cookie": captchaCookieHeader(token),
    });
    return res.end(JSON.stringify(envelope({ img, url: img, src: img, token })));
  }
  if (method === "GET" && p === "/v2/phone/area_list") {
    return sendJson(res, 200, envelope([
      { code: "+86", name: "中国 China" }, { code: "+1", name: "美国 USA" },
      { code: "+44", name: "英国 UK" }, { code: "+81", name: "日本 Japan" },
      { code: "+852", name: "香港 Hong Kong" }, { code: "+886", name: "台湾 Taiwan" },
    ]), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/get_email_bind_code") {
    if (tooMany(req, res, "code", 30, 60 * 1000)) return;
    // Same graphic-captcha guard as the other send-code endpoints: the
    // profile modal sends the imgcode it shows next to this button.
    const v = verifyGraphicCaptcha(req, body);
    if (!v.ok) return sendJson(res, 200, errEnvelope(3021, `图形验证码错误（${v.reason}），请重新输入`), req.headers.origin);
    return sendJson(res, 200, envelope({ sent: true, code: cfg.verifyCode }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/bind/email") {
    // The e-mail is a sign-in identifier: it must be well formed and must
    // not already belong to another account.
    const email = str(body.email, 254).trim();
    if (email) {
      if (!EMAIL_RE.test(email)) return sendJson(res, 200, errEnvelope(4005, "邮箱格式不正确"), req.headers.origin);
      const owner = findUserByEmail(email);
      if (owner && owner.uid !== me.uid) return sendJson(res, 200, errEnvelope(4002, "该邮箱已被其他账号使用"), req.headers.origin);
      me.email = email; saveUser(me);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/bind/phone") {
    const phone = str(body.phone_number, 32).trim();
    if (phone) {
      if (!PHONE_RE.test(phone)) return sendJson(res, 200, errEnvelope(4005, "手机号格式不正确"), req.headers.origin);
      const owner = findUserByPhone(phone);
      if (owner && owner.uid !== me.uid) return sendJson(res, 200, errEnvelope(4002, "该手机号已被其他账号使用"), req.headers.origin);
      me.phone_number = phone; saveUser(me);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && (p === "/v2/unbind/email" || p === "/v2/unbind/phone")) {
    const dropEmail = p.endsWith("/email");
    // E-mail is the primary sign-in name (and unique in the database):
    // removing it would lock the account out, so only a phone can go.
    if (dropEmail) {
      return sendJson(res, 200, errEnvelope(4000, "邮箱是登录账号，不能解绑；可以改绑为其他邮箱"), req.headers.origin);
    }
    me.phone_number = "";
    saveUser(me);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  const bindType = /^\/v2\/bind\/([^/]+)$/.exec(p);
  if (method === "POST" && bindType) {
    if (!THIRD_PARTIES.has(bindType[1])) {
      return sendJson(res, 200, errEnvelope(4004, "unsupported provider"), req.headers.origin);
    }
    me.third_account = me.third_account || {};
    me.third_account[bindType[1]] = str(body.access_code, 128) || "mock-bound";
    saveUser(me);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  const unbindType = /^\/v2\/unbind\/([^/]+)$/.exec(p);
  if (method === "POST" && unbindType) {
    if (me.third_account && THIRD_PARTIES.has(unbindType[1])) delete me.third_account[unbindType[1]];
    saveUser(me);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  const delUser = /^\/v2\/user\/delete\/([^/]+)$/.exec(p);
  if (method === "POST" && delUser) {
    deleteUser(me.uid);
    removeUserFiles(me.uid);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }

  /* ---- profile --------------------------------------------------- */
  /* Client UserStore.getUserProfile overwrites userInfo with all profile
   * fields (including email/phone/auto-backup/wp-color-update/backup-version-v2)
   * and expects third_account as an array of {platform, nick_name}. Never
   * include `secret` or `password` in profile or update_profile responses. */
  const formatThirdAccount = (raw) => {
    if (Array.isArray(raw)) return raw;
    if (!raw || typeof raw !== "object") return [];
    return Object.entries(raw).map(([platform, nick_name]) => ({
      platform,
      nick_name: typeof nick_name === "string" ? nick_name : "",
    }));
  };
  const safeProfile = (u) => ({
    uid: u.uid,
    name: u.name || "",
    gender: u.gender || "",
    avatar: u.avatar || "",
    email: u.email || "",
    phone_number: u.phone_number || "",
    third_account: formatThirdAccount(u.third_account),
    renderAI: !!u.renderAI,
    "auto-backup": listBackups(u.uid, "auto").length,
    "wp-color-update": 0,
    "backup-version-v2": 1,
  });
  if (method === "GET" && p === "/v2/user/get_user_profile") {
    return sendJson(res, 200, envelope(safeProfile(me)), req.headers.origin);
  }
  const updProf = /^\/v2\/user\/update_profile\/([^/]+)$/.exec(p);
  if (method === "POST" && updProf) {
    if (body.name !== undefined) me.name = str(body.name, 50);
    if (body.gender !== undefined) me.gender = str(body.gender, 16);
    if (body.avatar !== undefined) {
      const avatar = str(body.avatar, 512);
      if (avatar && !/^https?:\/\//i.test(avatar)) {
        return sendJson(res, 200, errEnvelope(4000, "invalid avatar url"), req.headers.origin);
      }
      me.avatar = avatar;
    }
    saveUser(me);
    if (body.avatar !== undefined) reclaimPendingUploads(uid, uploadCleanupDeps(me));
    const profile = safeProfile(me);
    // Client modifyProfile reads `data.user.{name, gender, avatar}`; keep
    // top-level safe profile fields alongside `user` for older callers.
    return sendJson(res, 200, envelope(Object.assign({}, profile, { user: profile })), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/upload/avatar") {
    const mp = parseMultipart(req, raw);
    const file = mp.files[0];
    if (!file) return sendJson(res, 200, errEnvelope(4000, "no file"), req.headers.origin);
    const ext = uploadImageExt(file.data);
    if (!ext) return sendJson(res, 200, errEnvelope(4015, IMAGE_ONLY_MESSAGE), req.headers.origin);
    if (file.data.length > 5 * 1024 * 1024) return sendJson(res, 200, errEnvelope(4013, "头像不能超过 5 MB"), req.headers.origin);
    // One avatar per account: the name is ours, the old files go away.
    removeDir(safeJoin(cfg.uploadDir, `avatars/${uid}`));
    usageCache.delete(uid);
    const rel = storeUpload(`avatars/${uid}/${Date.now()}.${ext}`, file.data);
    if (!rel) return sendJson(res, 200, errEnvelope(4000, "upload failed"), req.headers.origin);
    const url = `${B}/files/${rel}`;
    me.avatar = url; saveUser(me);
    reclaimPendingUploads(uid, uploadCleanupDeps(me));
    return sendJson(res, 200, envelope({ url }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_concat_info") {
    // Contact details are configured in config.json; empty means the
    // operator has not published a contact channel — never invent one.
    const c = cfg.contact || {};
    return sendJson(res, 200, envelope({ email: c.email || "", qq: c.qq || "", wechat: c.wechat || "" }), req.headers.origin);
  }

  /* ---- sync ------------------------------------------------------- */
  /* type, keys and the record timestamp all end up in storage paths
   * (sync/<uid>/<type>/<ts>/<key>.json), so each is validated against a
   * closed form instead of being sanitized after the fact. */
  const syncType = (v) => (SYNC_TYPES.has(v) ? v : null);
  const syncKeys = (v) => {
    const list = Array.isArray(v) ? v : (v ? String(v).split(",") : []);
    return [...new Set(list.map((k) => String(k).trim()).filter((k) => SYNC_KEY_RE.test(k)))].slice(0, 20);
  };
  if (method === "GET" && p === "/v2/sync/list") {
    // The client and its settings UI keep at most 3 auto + 3 manual
    // backup nodes. Prune legacy extra rows (and their files) on read so an
    // existing database converges without a separate migration.
    for (const t of ["auto", "manual"]) {
      for (const recordId of pruneBackups(uid, t, 3)) {
        removeBackupFiles(uid, t, recordId);
      }
      pruneOrphanSyncDirs(uid, t);
    }
    reclaimPendingUploads(uid, uploadCleanupDeps(me));
    const fmt = (r) => ({ _id: String(r.id), _platform: r.platform || "pc" });
    const auto = listBackups(uid, "auto");
    let have = null;
    if (auto.length) {
      try {
        have = latestSnapshot(uid, "auto");
      } catch (e) {
        console.error("sync/list snapshot stat error:", e.message || e);
        return sendJson(res, 500, errEnvelope(5000, "backup storage error"), req.headers.origin);
      }
    }
    return sendJson(res, 200, envelope({}, {
      auto: auto.map(fmt),
      manual: listBackups(uid, "manual").map(fmt),
      // With no backup at all the client uploads everything by itself.
      missing: have ? BACKUP_STORES.filter((k) => !have.has(k)) : [],
      store_revs: have ? activeStoreRevs(uid, "auto", have) : {},
      fresh_revs: have ? activeFreshRevs(uid, "auto", have) : {},
    }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/sync/token") {
    const type = syncType(q.get("type") || "auto");
    const keys = syncKeys(q.get("keys"));
    if (!type) return sendJson(res, 200, errEnvelope(4000, "invalid backup type"), req.headers.origin);
    if (!keys.length) return sendJson(res, 200, errEnvelope(4000, "no keys"), req.headers.origin);
    if (tooManyFor(req, res, `sync-token:${uid}`, 120, 60 * 1000)) return;
    const ts = nextSyncStamp(uid, type);
    const data = keys.map((k) => {
      const key = `sync/${uid}/${type}/${ts}/${k}.json`;
      // Signed token scoped to exactly this key; the upload host verifies
      // it before writing (see /oss-upload above).
      // NOTE (2026-11-16): `url` MUST be the storage key itself, not a
      // download URL. The client posts FormData{token, key: <url>, file}
      // to `host`, so the url it sends as `key` has to equal the signed
      // key. A full `${B}/files/...` URL does not, and /oss-upload
      // rejected every backup upload with 403.
      // `url` is the upload destination; `key` is the short file key the
      // client uses to look up the payload (`t[key]` is keyed by
      // note/setting/...). Returning the full storage path as `key` made
      // the lookup undefined and uploaded empty 0-byte backup files.
      return { url: key, key: k, token: signUploadToken(key, 3600), host: `${B}/oss-upload`, timestamp: ts };
    });
    return sendJson(res, 200, envelope(data), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/sync/done") {
    const type = syncType(body.type || "auto");
    // record_time is the timestamp /v2/sync/token handed out; it names the
    // directory the files were uploaded to, so it must be exactly that.
    const recordTime = Number(body.record_time);
    const base = type ? syncTypeDir(uid, type) : null;
    const dir = base && Number.isSafeInteger(recordTime) && recordTime > 0
      ? safeJoin(base, String(recordTime)) : null;
    const fmt = (r) => ({ _id: String(r.id), _platform: r.platform || "pc" });
    const recId = String(recordTime);
    // Only what really arrived counts: a key without its file would make
    // every later download of this record fail. Distinguish confirmed ENOENT
    // from I/O or permission failures via statFileStrict.
    let uploaded;
    try {
      uploaded = dir ? syncKeys(body.keys).filter((k) => statFileStrict(safeJoin(dir, `${k}.json`))) : [];
    } catch (e) {
      console.error("sync/done stat error:", e.message || e);
      return sendJson(res, 500, errEnvelope(5000, "backup storage error"), req.headers.origin);
    }
    if (!uploaded.length) {
      return sendJson(res, 200, errEnvelope(4000, "backup upload not found"), req.headers.origin);
    }
    // Optional optimistic CAS map: `{ [storeKey]: "<recordIdOrEmpty>" }`.
    // Omitting it or sending a non-object preserves legacy client behavior,
    // with targeted protection against stale click-only `note` overwrites.
    const expectedRevs = body.expected_revs && typeof body.expected_revs === "object" && !Array.isArray(body.expected_revs)
      ? body.expected_revs : null;

    const outcome = withImmediateTransaction(({ abort }) => {
      // Idempotent retry: if this exact recordTime is already committed, do not
      // treat it as a conflict or insert a duplicate backup row.
      if (!findBackup(uid, type, recId)) {
        let known = null;
        if (type === "auto") {
          try {
            known = latestSnapshot(uid, type);
          } catch (e) {
            abort({ storageError: e });
          }
        }
        let effectiveUploaded = uploaded.slice();
        if (type === "auto" && expectedRevs) {
          const currentRevs = activeStoreRevs(uid, type, known);
          const currentFreshRevs = activeFreshRevs(uid, type, known);
          const conflictKeys = [];
          for (const k of effectiveUploaded) {
            if (!Object.prototype.hasOwnProperty.call(expectedRevs, k)) continue;
            const cur = currentRevs[k] ? String(currentRevs[k]) : "";
            const rawExp = expectedRevs[k];
            const exp = (typeof rawExp === "string" || typeof rawExp === "number") && rawExp
              ? String(rawExp).trim() : "";
            if (cur && cur !== exp) conflictKeys.push(k);
          }
          if (conflictKeys.length > 0) {
            const meta = listBackups(uid, type).map(fmt);
            abort({ conflict: true, conflictKeys, currentRevs, currentFreshRevs, meta });
          }
        } else if (type === "auto" && !expectedRevs && known && known.has("note") && effectiveUploaded.includes("note")) {
          const noteCheck = classifyLegacyNoteUpload(uid, type, dir, known);
          if (noteCheck === "stale") {
            const rest = effectiveUploaded.filter((k) => k !== "note");
            if (!rest.length) {
              const currentRevs = activeStoreRevs(uid, type, known);
              const currentFreshRevs = activeFreshRevs(uid, type, known);
              const meta = listBackups(uid, type).map(fmt);
              abort({ conflict: true, conflictKeys: ["note"], currentRevs, currentFreshRevs, meta });
            }
            // Mixed legacy batch (e.g. stale click-only `note` still queued
            // alongside a real `setting` edit): drop `dir/note.json` so
            // `carryForward` keeps the latest cloud `note` intact while
            // letting the remaining stores commit.
            const staleNotePath = safeJoin(dir, "note.json");
            try { if (staleNotePath) fs.unlinkSync(staleNotePath); } catch (e) {
              if (!e || e.code !== "ENOENT") abort({ carryError: e });
            }
            effectiveUploaded = rest;
          } else if (noteCheck === "noop") {
            const rest = effectiveUploaded.filter((k) => k !== "note");
            if (!rest.length) {
              const store_revs = activeStoreRevs(uid, type, known);
              const fresh_revs = activeFreshRevs(uid, type, known);
              const meta = listBackups(uid, type).map(fmt);
              abort({ noop: true, store_revs, fresh_revs, meta });
            }
            const noopNotePath = safeJoin(dir, "note.json");
            try { if (noopNotePath) fs.unlinkSync(noopNotePath); } catch (e) {
              if (!e || e.code !== "ENOENT") abort({ carryError: e });
            }
            effectiveUploaded = rest;
          }
        }
        let keys;
        if (type === "auto") {
          try {
            keys = carryForward(uid, type, dir, effectiveUploaded, known);
          } catch (e) {
            abort({ carryError: e });
          }
        } else {
          keys = effectiveUploaded;
        }
        // A store the cloud held no copy of (when the cloud already has a snapshot)
        // is being restored, not changed (see BACKUP_STORES): it must not replace
        // what the other devices of the account have, so it does not count as
        // uploaded-after-`base` or advance `sync_fresh_revs`. `sync_store_revs`
        // records every uploaded store (including restorations) so concurrent
        // writers cannot silently overwrite one another via `expected_revs` CAS.
        const fresh = known && known.size ? effectiveUploaded.filter((k) => known.has(k)) : effectiveUploaded;
        const noteHash = type === "auto" && keys.includes("note")
          ? readNoteListHash(safeJoin(dir, "note.json"))
          : null;
        addBackup(uid, type, recId, "pc", keys, recordTime, fresh, effectiveUploaded, noteHash);
      }
      const prunedIds = pruneBackups(uid, type, 3);
      let afterSnap = null;
      if (type === "auto") {
        try {
          afterSnap = latestSnapshot(uid, type);
        } catch (e) {
          abort({ storageError: e });
        }
      }
      const store_revs = type === "auto"
        ? activeStoreRevs(uid, type, afterSnap)
        : getStoreRevs(uid, type);
      const fresh_revs = type === "auto"
        ? activeFreshRevs(uid, type, afterSnap)
        : getFreshRevs(uid, type);
      const meta = listBackups(uid, type).map(fmt);
      return { conflict: false, prunedIds, store_revs, fresh_revs, meta };
    });

    if (outcome.carryError || outcome.storageError) {
      const err = outcome.carryError || outcome.storageError;
      console.error("sync/done snapshot error:", err && err.message ? err.message : err);
      removeBackupFiles(uid, type, recId);
      reclaimPendingUploads(uid, uploadCleanupDeps(me));
      return sendJson(res, 500, errEnvelope(5000, outcome.carryError ? "backup snapshot incomplete" : "backup storage error"), req.headers.origin);
    }

    if (outcome.noop) {
      removeBackupFiles(uid, type, recId);
      reclaimPendingUploads(uid, uploadCleanupDeps(me));
      return sendJson(res, 200, envelope({ store_revs: outcome.store_revs, fresh_revs: outcome.fresh_revs }, outcome.meta), req.headers.origin);
    }

    if (outcome.conflict) {
      // Remove the rejected upload directory so no orphan directory stays behind.
      removeBackupFiles(uid, type, recId);
      reclaimPendingUploads(uid, uploadCleanupDeps(me));
      return sendJson(res, 200, {
        code: 4009,
        message: "sync conflict",
        data: {
          conflict_keys: outcome.conflictKeys,
          store_revs: outcome.currentRevs,
          fresh_revs: outcome.currentFreshRevs,
        },
        meta: outcome.meta,
      }, req.headers.origin);
    }

    for (const recordId of outcome.prunedIds) {
      removeBackupFiles(uid, type, recordId);
    }
    pruneOrphanSyncDirs(uid, type);
    reclaimPendingUploads(uid, uploadCleanupDeps(me));
    return sendJson(res, 200, envelope({ store_revs: outcome.store_revs, fresh_revs: outcome.fresh_revs }, outcome.meta), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/sync/download_url") {
    const id = str(q.get("id"), 32) || "latest";
    const type = syncType(q.get("type") || "auto");
    const wanted = str(q.get("keys"), 900).trim();
    const explicitSubset = !!(wanted && wanted !== "all");
    // key -> id of the record directory that holds it
    let files = new Map();
    try {
      if (type && id === "latest") {
        files = latestSnapshot(uid, type);
        // When the client asks for an explicit subset (`keys=note,...`), honor
        // those keys directly without letting `base` strip them. Otherwise,
        // narrow by durable `sync_events` committed after `base` so unchanged
        // stores are never pushed over unsynced local edits.
        if (!explicitSubset) {
          const changed = changedSince(uid, type, str(q.get("base"), 32));
          if (changed) for (const k of [...files.keys()]) if (!changed.has(k)) files.delete(k);
        }
      } else if (type) {
        const rec = findBackup(uid, type, id);
        const base = syncTypeDir(uid, type);
        if (rec && base && RECORD_ID_RE.test(String(rec.id))) {
          for (const k of validSyncKeys(rec.keys)) {
            if (statFileStrict(safeJoin(base, `${rec.id}/${k}.json`))) files.set(k, String(rec.id));
          }
        }
      }
    } catch (e) {
      console.error("sync/download_url stat error:", e.message || e);
      return sendJson(res, 500, errEnvelope(5000, "backup storage error"), req.headers.origin);
    }
    if (explicitSubset) {
      const only = new Set(syncKeys(wanted));
      for (const k of [...files.keys()]) if (!only.has(k)) files.delete(k);
    }
    if (!type || (!files.size && !(id === "latest" && listBackups(uid, type).length))) {
      return sendJson(res, 200, errEnvelope(4004, "backup not found"), req.headers.origin);
    }
    const data = [...files].map(([k, recordId]) => {
      const key = `sync/${uid}/${type}/${recordId}/${k}.json`;
      return {
        url: `${B}/files/${key}?x=1&sig=${signFileToken(key, 3600)}`,
        fileKey: k,
      };
    });
    return sendJson(res, 200, envelope(data), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/sync/recover_basic") {
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "GET" && p === "/inf/user/recovery-pro") {
    return sendJson(res, 200, { success: true, data: {} }, req.headers.origin);
  }

  /* ---- wallpaper -------------------------------------------------- */
  if ((method === "GET" || method === "HEAD") && p.startsWith("/wallpaper/img/")) {
    // Same-origin image proxy: the client never sees an Infinity host.
    const m = /^\/wallpaper\/img\/([a-f0-9]{32})\.(?:jpg|jpeg|png|webp|gif)$/.exec(p);
    let hit = null;
    if (m) {
      // The client appends a Qiniu path-style query such as
      // ?imageView2/2/w/406/format/webp/interlace/1. URLSearchParams would
      // mangle it (it has no "="), so pass the raw query string through.
      const rawQuery = String(url.search || "").replace(/^\?/, "");
      try { hit = await wallpaperUpstream.getImage(m[1], rawQuery); } catch (e) { hit = null; }
    }
    if (hit && serveFile(res, hit.file, null, {
      cacheControl: "public, max-age=31536000, immutable", head: method === "HEAD",
    })) return;
    if (serveFile(res, path.join(cfg.assetDir, "placeholder.png"), null, {
      cacheControl: "public, max-age=60", head: method === "HEAD",
    })) return;
    res.writeHead(404); res.end(); return;
  }
  /* The catalog endpoints below are relayed to the wallpaper upstream on a
   * cache miss; a per-client budget keeps this server from being used to
   * flood it. */
  const WALLPAPER_PROXY = new Set(["/v2/get_wallpaper_list", "/v2/get_wallpapers_by_id", "/v2/get_next_wallpaper", "/get-wallpaper"]);
  if (method === "GET" && WALLPAPER_PROXY.has(p) && tooMany(req, res, "wallpaper", 240, 60 * 1000)) return;
  if (method === "GET" && p === "/v2/get_wallpaper_list") {
    // Client paging is 0-based: first load sends page=0, then page=nextPage.
    // The source is part of the request; the upstream proxy keeps each source
    // distinct (the old local-only handler returned the same eight images for
    // every source because it never read `source`).
    const page = Math.min(5000, Math.max(0, parseInt(q.get("page") || "0", 10) || 0));
    const source = str(q.get("source"), 64);
    if (wallpaperUpstream.enabled()) {
      try {
        // Each distinct filter combination becomes a cache row; keep the
        // values short and plain so the cache cannot be inflated at will.
        const filter = (name) => {
          const v = str(q.get(name), 40);
          return /^[\w\u4e00-\u9fa5 #,.-]*$/.test(v) ? v : "";
        };
        const data = await wallpaperUpstream.getWallpapers({
          source, page,
          order: filter("order"), tag: filter("tag"), color: filter("color"),
        });
        if (data) {
          return sendJson(res, 200, envelope({
            list: data.list, total: data.count, count: data.count, page,
            nextPage: data.nextPage, totalPages: data.totalPages,
          }), req.headers.origin);
        }
      } catch (e) { /* fall through to local assets */ }
    }
    const all = wallpaperListForSource(source);
    const per = 20;
    const totalPages = Math.max(1, Math.ceil(all.length / per));
    const slice = all.slice(page * per, (page + 1) * per);
    return sendJson(res, 200, envelope({
      list: slice, total: all.length, count: all.length, page,
      nextPage: Math.min(page + 1, totalPages), totalPages,
    }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_wallpapers_by_id") {
    const ids = str(q.get("id"), 2048).split(",").map((x) => x.trim()).filter(Boolean).slice(0, 60);
    return sendJson(res, 200, envelope(await resolveWallpaperIds(ids)), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_next_wallpaper") {
    const source = str(q.get("source"), 128);
    const id = str(q.get("_id"), 128);
    const type = str(q.get("type"), 32) || "library";
    if (type === "userLibrary") {
      // The wallpaper rotates through one of the user's own libraries:
      // the image after the current one, in library order, so every image
      // gets its turn. Like the other library reads this arrives without a
      // session, and the library id is what grants it. The client builds
      // its addresses from rawUrl and stops rotating when it is handed the
      // image it already shows (a library of one).
      const images = libraryImages(findLibrary(source)).filter((w) => w.id && w.url);
      if (!images.length) {
        return sendJson(res, 200, errEnvelope(4004, "wallpaper library not found"), req.headers.origin);
      }
      const one = images[(images.findIndex((w) => w.id === id) + 1) % images.length];
      return sendJson(res, 200, envelope({ _id: one.id, rawUrl: one.url, url: one.url, source }), req.headers.origin);
    }
    if (wallpaperUpstream.enabled()) {
      try {
        const item = await wallpaperUpstream.getNextWallpaper({
          source, type, id,
        });
        if (item) return sendJson(res, 200, envelope(item), req.headers.origin);
      } catch (e) { /* local fallback */ }
    }
    const fallbackSource = source === "all" ? "" : source;
    let all = wallpaperListForSource(fallbackSource).filter((w) => w._id !== id);
    if (!all.length) all = wallpaperList().filter((w) => w._id !== id);
    const one = all[Math.floor(Math.random() * all.length)] || wallpaperList()[0];
    return sendJson(res, 200, envelope(one ? {
      _id: one._id, source: one.source, src: one.src, rawUrl: one.rawUrl, url: one.url,
    } : { rawUrl: "" }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_bing_wallpaper") {
    // Real Bing daily image, downloaded once per day to assets/bing/ and
    // served locally; on failure the previous cached image, else local
    // wallpaper[0]. The client reads data.src.rawSrc and ignores code.
    const bing = await getBingWallpaper();
    if (bing) return sendJson(res, 200, envelope({ src: { rawSrc: bing.rawSrc } }), req.headers.origin);
    const all = wallpaperList();
    const one = all[0] || { src: { rawSrc: "" } };
    return sendJson(res, 200, envelope({ src: { rawSrc: one.src.rawSrc } }), req.headers.origin);
  }
  if (method === "GET" && p === "/random-wallpaper") {
    const all = wallpaperList();
    const one = all[Math.floor(Math.random() * all.length)];
    return sendJson(res, 200, { success: true, data: one ? [{ src: { rawSrc: one.src.rawSrc }, _id: one._id, source: "local" }] : [] }, req.headers.origin);
  }
  if (method === "GET" && p === "/get-wallpaper") {
    const source = str(q.get("source"), 64);
    const page = Math.min(5000, Math.max(0, parseInt(q.get("page") || "0", 10) || 0));
    if (wallpaperUpstream.enabled()) {
      try {
        const data = await wallpaperUpstream.getWallpapers({ source, page });
        if (data) return sendJson(res, 200, {
          success: true, count: data.count, totalPages: data.totalPages,
          nextPage: data.nextPage, data: data.list,
        }, req.headers.origin);
      } catch (e) { /* local fallback */ }
    }
    return sendJson(res, 200, { success: true, data: wallpaperListForSource(source) }, req.headers.origin);
  }
  if (method === "GET" && p === "/get-icons") {
    // The add-site panel reads {uid, name, url, src, _footer, userName?}
    // and the pagination fields totalPages/nextPage. Internal apps are
    // served from the same local catalog as the web sites, so weather/
    // todos/notes/settings remain searchable after their home icons are
    // deleted. `type` and keyword filters mirror the official API enough
    // for the 17 client tabs.
    const source = str(q.get("source"), 64);
    const type = str(q.get("type"), 40).trim();
    const kw = str(q.get("keyword"), 100).trim().toLowerCase();
    const page = Math.min(5000, Math.max(0, parseInt(q.get("page") || "0", 10) || 0));
    const pageSize = 18;
    let icons = iconCatalog(cfg.base);
    if (source === "shareByUser") {
      icons = icons.filter((ic) => ic.shared);
    } else if (type === "popular") {
      const ranked = icons.filter((ic) => !ic.internal && ic.popularRank != null);
      icons = ranked.length ? ranked : icons.filter((ic) => !ic.internal);
      icons.sort((a, b) =>
        (a.popularRank == null ? 1e9 : a.popularRank) -
        (b.popularRank == null ? 1e9 : b.popularRank));
    } else if (type === "app") {
      icons = icons.filter((ic) => (ic.types || []).includes("app"));
      icons.sort((a, b) =>
        Number(!!b.internal) - Number(!!a.internal) ||
        (((a.categoryRank || {}).app == null ? 1e9 : a.categoryRank.app) -
         ((b.categoryRank || {}).app == null ? 1e9 : b.categoryRank.app)));
    } else if (type && type !== "search") {
      icons = icons.filter((ic) => (ic.types || []).includes(type));
      icons.sort((a, b) =>
        (((a.categoryRank || {})[type] == null ? 1e9 : a.categoryRank[type]) -
         ((b.categoryRank || {})[type] == null ? 1e9 : b.categoryRank[type])));
    }
    if (kw) {
      icons = icons.filter((ic) =>
        ic.name.toLowerCase().includes(kw) ||
        ic.url.toLowerCase().includes(kw) ||
        String(ic.description || "").toLowerCase().includes(kw) ||
        (ic.keywords || []).some((k) => String(k).toLowerCase().includes(kw)));
      icons.sort((a, b) =>
        Number(!!b.internal) - Number(!!a.internal) ||
        (a.popularRank == null ? 1e9 : a.popularRank) -
        (b.popularRank == null ? 1e9 : b.popularRank));
    }
    const total = icons.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const slice = icons.slice(page * pageSize, (page + 1) * pageSize).map((ic) => {
      const item = { uid: ic.uid, name: ic.name, url: ic.url, src: ic.src, description: ic.description, _footer: ic._footer, source: ic.source };
      if (source === "shareByUser") item.userName = "本地精选";
      return item;
    });
    return sendJson(res, 200, {
      success: true,
      icons: slice,
      count: total,
      totalPages,
      nextPage: Math.min(page + 1, totalPages),
      iconCategory: type || (source === "shareByUser" ? "shareByUser" : "popular"),
    }, req.headers.origin);
  }
  /* Per-account wallpaper state. Everything here is stored verbatim, so the
   * shapes and sizes are bounded before they reach the database.
   * Ids are the client's: a cloud wallpaper id, or "__wp_library__…" /
   * "__wp_library_item__…" plus two random parts (67 characters). */
  const wpId = (v) => {
    const id = str(v, 128);
    return /^[\w.:-]{1,128}$/.test(id) ? id : "";
  };
  const libraryItems = (v) => (Array.isArray(v) ? v : [])
    .filter((w) => w && typeof w === "object" && JSON.stringify(w).length <= 2048)
    .slice(0, 500);
  const findOwnLibrary = (id) => listLibraries(uid).find((l) => l.libraryId === id);
  if (method === "POST" && p === "/v2/like_wallpaper") {
    const id = wpId(body.id);
    if (id && (!body.state || listLiked(uid).length < 5000)) setLiked(uid, id, !!body.state);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/collection_wallpaper") {
    const id = wpId(body.id);
    if (id && (!body.state || listCollected(uid).length < 5000)) setCollected(uid, id, !!body.state);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  /* Both answer with ids. The client keeps them as the list it tests
   * "is this one liked / collected" against and looks the wallpapers up
   * itself (get_wallpapers_by_id, get_user_wallpaper_library_items_by_id). */
  if (method === "GET" && p === "/v2/get_liked_wallpaper") {
    return sendJson(res, 200, envelope(listLiked(uid)), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_collection_wallpaper") {
    return sendJson(res, 200, envelope(listCollected(uid)), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/create_wallpaper_library") {
    if (listLibraries(uid).length >= 50) {
      return sendJson(res, 200, errEnvelope(4013, "壁纸库数量已达上限"), req.headers.origin);
    }
    const lib = {
      libraryId: wpId(body.libraryId) || `lib-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`,
      libraryName: str(body.libraryName, 60) || "我的壁纸库",
      wallpapers: libraryItems(body.wallpapers),
    };
    // A library is read by its id alone, so an id belongs to one account.
    // 6001 is the code the client shows the message of.
    const taken = findLibrary(lib.libraryId);
    if (taken && taken.uid !== uid) {
      return sendJson(res, 200, errEnvelope(6001, "壁纸库创建失败，请重试"), req.headers.origin);
    }
    upsertLibrary(uid, lib);
    return sendJson(res, 200, envelope(lib), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_user_wallpaper_library") {
    return sendJson(res, 200, envelope(listLibraries(uid)), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/has_wallpaper_library") {
    // The client compares `data` with 1; anything else makes it drop a
    // wallpaper that rotates through this library and fall back to the default.
    return sendJson(res, 200, envelope(findOwnLibrary(q.get("libraryId")) ? 1 : 0), req.headers.origin);
  }
  /* The two reads below arrive without a session (the upstream client does
   * not mark them), signed in or not: what grants them is the id, which is
   * random and only known to whoever holds the library. The official
   * service answers them the same way. The image addresses they return are
   * unguessable public links already (see /files/). */
  if (method === "GET" && p === "/v2/get_user_wallpaper_library_items") {
    if (tooMany(req, res, "library-read", 600, 60 * 1000)) return;
    // The client maps over `data` and wraps {items, count} itself.
    const lib = findLibrary(str(q.get("libraryId"), 128), authUid(req));
    return sendJson(res, 200, envelope(libraryImages(lib)), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_user_wallpaper_library_items_by_id") {
    if (tooMany(req, res, "library-read", 600, 60 * 1000)) return;
    const ids = [...new Set(str(q.get("libraryItemsId"), 16384).split(",").map((s) => wpId(s.trim())).filter(Boolean))].slice(0, 200);
    return sendJson(res, 200, envelope(libraryImages({ wallpapers: findLibraryItems(ids) })), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/remove_wallpaper_library") {
    const libId = str(body.libraryId, 128);
    const existing = libId ? findOwnLibrary(libId) : null;
    deleteLibrary(uid, libId);
    if (existing && Array.isArray(existing.wallpapers) && existing.wallpapers.length) {
      cleanupRemovedWallpaperUploads(uid, existing.wallpapers, uploadCleanupDeps(me));
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/remove_wallpaper_library_item") {
    const lib = findOwnLibrary(str(body.libraryId, 128));
    if (lib) {
      const removed = lib.wallpapers.filter((w) => (w.id || w._id) === body.libraryItemId);
      if (removed.length) {
        lib.wallpapers = lib.wallpapers.filter((w) => (w.id || w._id) !== body.libraryItemId);
        upsertLibrary(uid, lib);
        cleanupRemovedWallpaperUploads(uid, removed, uploadCleanupDeps(me));
      }
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/add_images_to_library") {
    const lib = findOwnLibrary(body.libraryId);
    if (lib) {
      lib.wallpapers = lib.wallpapers.concat(libraryItems(body.wallpapers)).slice(0, 500);
      upsertLibrary(uid, lib);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/rename_wallpaper_library") {
    const lib = findOwnLibrary(body.libraryId);
    if (lib) { lib.libraryName = str(body.libraryName, 60) || lib.libraryName; upsertLibrary(uid, lib); }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  const colorItem = (v) => (v && typeof v === "object" && !Array.isArray(v) && JSON.stringify(v).length <= 2048 ? v : null);
  if (method === "GET" && p === "/v2/get_custom_color") {
    return sendJson(res, 200, envelope(listColors(uid)), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/add_custom_color") {
    const fields = colorItem(body);
    if (!fields || listColors(uid).length >= 200) {
      return sendJson(res, 200, errEnvelope(4000, "invalid color"), req.headers.origin);
    }
    const item = Object.assign({}, fields, { id: wpId(fields.id) || `color-${Date.now()}` });
    addColor(uid, item);
    return sendJson(res, 200, envelope(item), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/set_custom_color_items") {
    const items = (Array.isArray(body) ? body : (Array.isArray(body.items) ? body.items : []))
      .map(colorItem).filter((it) => it && wpId(it.id)).slice(0, 200);
    setColors(uid, items);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/remove_custom_color") {
    deleteColor(uid, str(body.id, 64));
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/upload_wallpaper") {
    const mp = parseMultipart(req, raw);
    const file = mp.files[0];
    if (!file) return sendJson(res, 200, errEnvelope(4000, "no file"), req.headers.origin);
    const ext = uploadImageExt(file.data);
    if (!ext) return sendJson(res, 200, errEnvelope(4015, IMAGE_ONLY_MESSAGE), req.headers.origin);
    if (overQuota(uid, file.data.length)) return sendJson(res, 200, errEnvelope(4013, QUOTA_MESSAGE), req.headers.origin);
    const rel = storeUpload(`wallpapers/${uid}/${Date.now()}_${crypto.randomBytes(6).toString("hex")}.${ext}`, file.data);
    if (!rel) return sendJson(res, 200, errEnvelope(4000, "upload failed"), req.headers.origin);
    addUsage(uid, file.data.length);
    return sendJson(res, 200, envelope({ url: `${B}/files/${rel}` }), req.headers.origin);
  }

  /* ---- upload tokens ----------------------------------------------
   * /upload/public_private_token (note images, wallpaper library) always
   * arrives with a session. /upload/token (icon images) is the call the
   * upstream client makes without one. This build's client sends its
   * session when someone is signed in; signed out, the extension asks
   * again without a session and names itself (see anon-upload.js). */
  if (method === "GET" && (p === "/v2/upload/token" || p === "/v2/upload/public_private_token")) {
    const type = str(q.get("type"), 40) || "default";
    if (!UPLOAD_TYPE_RE.test(type)) {
      return sendJson(res, 200, errEnvelope(4000, "invalid upload type"), req.headers.origin);
    }
    let owner = uid;
    if (!owner && (req.headers.authorization || req.headers["i-token"])) {
      owner = authUid(req);
      // A session that no longer verifies: the client refreshes it and
      // repeats the call, which it marked as one that carries a session.
      if (!owner || !findUserByUid(owner)) {
        return sendJson(res, 200, errEnvelope(3010, "token expired"), req.headers.origin);
      }
    }
    const grant = (prefix) => sendJson(res, 200, envelope({
      token: signUploadToken(prefix, 3600),
      prefix,
      host: `${B}/oss-upload`, expires: 3600,
    }), req.headers.origin);
    if (owner) {
      if (tooManyFor(req, res, `upload-token:${owner}`, 120, 60 * 1000)) return;
      // Signed token scoped to this account's own directory for the type;
      // the client posts key = prefix + filename, and the upload host
      // verifies the prefix. One account can therefore never write (or
      // overwrite) a file under another account's prefix.
      return grant(`uploads/${type}/${owner}/`);
    }
    const refuse = (code, message) => sendJson(res, 200, errEnvelope(code, message), req.headers.origin);
    if (cfg.anonUpload === "off" || !anon.ANON_TYPES.has(type)) return refuse(4011, LOGIN_TO_UPLOAD_MESSAGE);
    if (cfg.anonUpload === "extension" && !anon.fromExtension(req)) return refuse(4012, EXTENSION_ONLY_MESSAGE);
    if (tooMany(req, res, "anon-upload-token", anon.LIMITS.tokensPer10Min, 10 * 60 * 1000)) return;
    if (anon.poolFull()) return refuse(4014, ANON_FULL_MESSAGE);
    return grant(anon.anonPrefix(type));
  }
  if (method === "POST" && p === "/v2/upload/discard") {
    if (tooManyFor(req, res, `upload-discard:${uid}`, 120, 60 * 1000)) return;
    const rawInputs = [];
    if (typeof body.key === "string" && body.key) rawInputs.push(body.key);
    if (typeof body.url === "string" && body.url) rawInputs.push(body.url);
    if (Array.isArray(body.keys)) {
      for (const item of body.keys.slice(0, 50)) {
        if (typeof item === "string" && item) rawInputs.push(item);
      }
    }
    if (Array.isArray(body.urls)) {
      for (const item of body.urls.slice(0, 50)) {
        if (typeof item === "string" && item) rawInputs.push(item);
      }
    }
    const result = cleanupDiscardedUploads(uid, rawInputs.slice(0, 50), uploadCleanupDeps(me));
    return sendJson(res, 200, envelope(result), req.headers.origin);
  }

  /* ---- secondary --------------------------------------------------- */
  if (method === "GET" && p === "/v2/search/list-tn") {
    return sendJson(res, 200, envelope(ENGINES, { version: "1" }), req.headers.origin);
  }
  /* The three endpoints below make this server fetch a caller-named site.
   * They stay usable without an account (adding a link works signed out),
   * so they are budgeted per client and go through safe-fetch. */
  if (method === "GET" && p === "/v2/icon/title") {
    const u = str(q.get("url"), 2048);
    let title = "";
    try { title = new URL(u).hostname; } catch (e) { title = u.slice(0, 200); }
    if (!fetchBudgetSpent(req)) {
      try {
        const real = await fetchTitle(u);
        if (real && real.title) title = real.title;
      } catch (e) { /* fetch failed (offline, private host, bad page) — hostname fallback */ }
    }
    return sendJson(res, 200, envelope({ title }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/icon/get_icon_urls") {
    const host = str(q.get("host"), 260) || "example.com";
    const cached = [];
    if (!fetchBudgetSpent(req)) {
      let urls = [];
      try { urls = await fetchIconUrls(host); } catch (e) { /* catalog fallback below */ }
      for (const ic of urls) {
        const url = await iconCache.cacheRemoteIcon(ic.url);
        if (url) cached.push({ url, host: ic.host || host });
      }
    }
    if (!cached.length) {
      const site = findSiteByHost(host);
      if (site) cached.push({ url: `${cfg.base}/${site.icon}`, host });
    }
    return sendJson(res, 200, envelope(cached), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/icon/get_logo_list") {
    const host = str(q.get("host"), 260) || "example.com";
    const limit = Math.max(1, Math.min(4, parseInt(q.get("limit") || "2", 10) || 2));
    const cached = [];
    if (!fetchBudgetSpent(req)) {
      let logos = [];
      try { logos = await fetchLogoList(host, limit); } catch (e) { /* catalog fallback below */ }
      for (const logo of logos) {
        const url = await iconCache.cacheRemoteIcon(logo.src);
        if (url) cached.push({ src: url });
      }
    }
    if (!cached.length) {
      const site = findSiteByHost(host);
      if (site) cached.push({ src: `${cfg.base}/${site.icon}` });
    }
    return sendJson(res, 200, envelope(cached), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/notification/list") {
    // client reads data.list (retrieveList -> updateNotifications(t.list));
    // items carry {id, title, richtext, expand, time, url} (see db.js).
    return sendJson(res, 200, envelope({ list: listNotifications() }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_ext_version") {
    return sendJson(res, 200, envelope({ version: "11.0.41" }), req.headers.origin);
  }

  /* ---- weather (weatheroffer base, now backed by Open-Meteo) -------- */
  if (method === "GET" && p === "/weather/city/locate") {
    // The configured default city (see config.json): loopback has no real
    // client IP, so this is not IP geolocation and does not pretend to be.
    const c = defaultCity();
    return sendJson(res, 200, { city: { cid: c.cid, city: c.name, name: c.name, country: c.country } }, req.headers.origin);
  }
  if (method === "GET" && p === "/weather/forecast") {
    // No envelope: the client reads .forecast directly. On cold-cache outage
    // answer HTTP 503 with `{ forecast: null, unavailable: true, ... }` instead
    // of fabricating temperatures.
    if (tooMany(req, res, "weather", 120, 60 * 1000)) return;
    const out = await getForecast(str(q.get("cid"), 64));
    return sendJson(res, out && out.unavailable ? 503 : 200, out, req.headers.origin);
  }
  if (method === "GET" && p === "/weather/city/list") {
    if (tooMany(req, res, "weather", 120, 60 * 1000)) return;
    const cities = await searchCities(str(q.get("searchkey"), 64));
    // The extension reads data.status === 200, data.cities, and each item's
    // `city` (display name) / cid / country; keep `name` for compatibility.
    return sendJson(res, 200, {
      status: 200,
      cities: cities.map((c) => Object.assign({ city: c.name }, c)),
    }, req.headers.origin);
  }

  /* ---- not implemented --------------------------------------------- */
  return sendJson(res, 200, { code: 404, message: `backend: not implemented: ${method} ${p.slice(0, 200)}`, data: null }, req.headers.origin);
}

module.exports = { handle };
