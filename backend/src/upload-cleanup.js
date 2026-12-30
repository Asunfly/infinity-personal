"use strict";
/**
 * Reference-safe cleanup for user-owned upload files removed from wallpaper
 * libraries. Only regular files strictly inside `<uploadDir>/uploads/<type>/<uid>/`
 * or `<uploadDir>/wallpapers/<uid>/` can ever be unlinked, and only when no
 * remaining wallpaper library, profile avatar, or retained backup snapshot for
 * that account still references them.
 */
const fs = require("fs");
const path = require("path");
const { normalizeKey, safeJoin, safeDecode } = require("./http");
const { ANON_SEGMENT } = require("./anon-upload");

const UID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const UPLOAD_TYPE_RE = /^[A-Za-z0-9_-]{1,40}$/;
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const RECORD_ID_RE = /^\d{1,16}$/;
const MAX_BACKUP_SCAN_BYTES = 64 * 1024 * 1024;
const NOTE_IMAGE_PREFIX = "infinity-notes-img/";
const RETRYABLE_UNLINK_REASONS = new Set(["unlink_error", "stat_error", "realpath_error"]);

function isValidOwnerUid(uid) {
  const s = String(uid || "");
  return UID_RE.test(s) && s !== ANON_SEGMENT;
}

/**
 * Validate a canonical storage key owned by `uid` under `uploads/<type>/<uid>/...`
 * or `wallpapers/<uid>/...`. Refuses any non-canonical key (no silent rewriting,
 * no traversal, no dot-leading segments, no backslashes/NULs, no other uids,
 * no `_anon`, no `avatars/`, no `sync/`).
 */
function ownedNamespaceRel(rel, uid) {
  if (!isValidOwnerUid(uid) || typeof rel !== "string" || !rel) return null;
  if (rel.includes("\0") || rel.includes("\\")) return null;
  const canonical = normalizeKey(rel);
  if (!canonical || canonical !== rel) return null;
  const parts = rel.split("/");
  for (const seg of parts) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith(".") || !SEGMENT_RE.test(seg)) {
      return null;
    }
  }
  if (parts[0] === "uploads") {
    if (parts.length < 4 || !UPLOAD_TYPE_RE.test(parts[1]) || parts[2] !== uid) return null;
    return `uploads/${parts[1]}/${uid}`;
  }
  if (parts[0] === "wallpapers") {
    if (parts.length < 3 || parts[1] !== uid) return null;
    return `wallpapers/${uid}`;
  }
  return null;
}

function isOwnedUploadKey(rel, uid) {
  return ownedNamespaceRel(rel, uid) !== null;
}

/**
 * Extract a canonical owned storage key from an HTTP(S) URL, a root-relative
 * `/files/...` path, or a raw storage key (`uploads/...`, `wallpapers/...`, or
 * `infinity-notes-img/<uid>/...`). Returns null if not strictly owned by `uid`.
 */
function extractOwnedUploadKey(value, uid) {
  if (!isValidOwnerUid(uid) || typeof value !== "string") return null;
  const s = value.trim();
  if (!s || s.length > 4096 || s.includes("\0") || s.includes("\\")) return null;

  let rawRel = null;
  if (/^https?:\/\//i.test(s)) {
    let u;
    try { u = new URL(s); } catch (e) { return null; }
    if (!u.pathname.startsWith("/files/")) return null;
    const rawPathPart = s.replace(/^https?:\/\/[^/?#]*/i, "").split(/[?#]/)[0];
    if (rawPathPart.includes("\\") || /(?:^|\/)\.\.(?:\/|$)/.test(rawPathPart)) return null;
    const decoded = safeDecode(u.pathname.slice("/files/".length));
    if (decoded === null) return null;
    rawRel = decoded;
  } else if (s.startsWith("/files/")) {
    const pathPart = s.split(/[?#]/)[0];
    if (pathPart.includes("\\") || /(?:^|\/)\.\.(?:\/|$)/.test(pathPart)) return null;
    const decoded = safeDecode(pathPart.slice("/files/".length));
    if (decoded === null) return null;
    rawRel = decoded;
  } else {
    if (s.includes("?") || s.includes("#")) return null;
    rawRel = s.startsWith(NOTE_IMAGE_PREFIX) ? `uploads/${s}` : s;
  }

  return isOwnedUploadKey(rawRel, uid) ? rawRel : null;
}

/** Extract all unique owned upload keys referenced by a wallpaper item object. */
function collectOwnedUploadKeysFromItem(item, uid) {
  const out = new Set();
  if (!item || typeof item !== "object" || !isValidOwnerUid(uid)) return [];
  const tryVal = (v) => {
    const k = extractOwnedUploadKey(v, uid);
    if (k) out.add(k);
  };
  for (const field of ["url", "rawUrl", "rawSrc", "thumb", "key"]) {
    tryVal(item[field]);
  }
  if (typeof item.src === "string") {
    tryVal(item.src);
  } else if (item.src && typeof item.src === "object") {
    for (const field of ["url", "rawUrl", "rawSrc", "thumb", "key"]) {
      tryVal(item.src[field]);
    }
  }
  return [...out];
}

function collectOwnedUploadKeysFromItems(items, uid) {
  const out = new Set();
  if (!Array.isArray(items) || !isValidOwnerUid(uid)) return out;
  for (const item of items) {
    for (const k of collectOwnedUploadKeysFromItem(item, uid)) out.add(k);
  }
  return out;
}

function shortKeyVariant(rel) {
  return rel.startsWith("uploads/infinity-notes-img/") ? rel.slice("uploads/".length) : null;
}

function hasUnmarked(candidates, targetSet) {
  for (const k of candidates) if (!targetSet.has(k)) return true;
  return false;
}

/** Mark every key in `candidates` that appears in `text` (raw, escaped, or URL-encoded). */
function markReferencedInText(text, uid, candidates, targetSet) {
  if (typeof text !== "string" || !text || !hasUnmarked(candidates, targetSet)) return;
  const unescaped = text.includes("\\/") ? text.replace(/\\\//g, "/") : text;
  for (const k of candidates) {
    if (targetSet.has(k)) continue;
    if (unescaped.includes(k)) {
      targetSet.add(k);
      continue;
    }
    const shortK = shortKeyVariant(k);
    if (shortK && unescaped.includes(shortK)) {
      targetSet.add(k);
    }
  }
  if (hasUnmarked(candidates, targetSet) && unescaped.includes("%") && unescaped.includes("/files/")) {
    const matches = unescaped.match(/\/files\/[^\s"'<>?#)]+/g) || [];
    for (const m of matches) {
      const k = extractOwnedUploadKey(m, uid);
      if (k && candidates.has(k)) targetSet.add(k);
    }
  }
}

/**
 * Determine which candidate upload keys owned by `uid` are still referenced in:
 *  - `inLibraries`: any remaining wallpaper library row of `uid`,
 *  - `elsewhere`: `me.avatar` or any retained or in-flight `auto`/`manual` backup
 *    snapshot file of `uid`,
 *  - `uncertain`: remaining unconfirmed keys when backup scanning hit any I/O,
 *    permission, symlink, or oversize error (fail-closed: defer instead of delete).
 */
function findReferencedKeys(uid, candidates, deps) {
  const inLibraries = new Set();
  const elsewhere = new Set();
  const uncertain = new Set();
  if (!candidates || !candidates.size || !isValidOwnerUid(uid)) {
    return { inLibraries, elsewhere, uncertain };
  }

  let scanUncertain = false;

  // 1. Remaining wallpaper libraries owned by `uid`.
  let libs = [];
  if (typeof deps.listLibraries === "function") {
    try {
      libs = deps.listLibraries(uid);
    } catch (e) {
      scanUncertain = true;
    }
  }
  for (const lib of Array.isArray(libs) ? libs : []) {
    const wps = lib && Array.isArray(lib.wallpapers) ? lib.wallpapers : [];
    for (const w of wps) {
      for (const k of collectOwnedUploadKeysFromItem(w, uid)) {
        if (candidates.has(k)) inLibraries.add(k);
      }
      if (hasUnmarked(candidates, inLibraries)) {
        try { markReferencedInText(JSON.stringify(w), uid, candidates, inLibraries); } catch (e) { scanUncertain = true; }
      }
    }
  }

  // 2. User avatar (fresh lookup if available, else passed user).
  let user = deps.user || null;
  if (typeof deps.findUserByUid === "function") {
    try {
      user = deps.findUserByUid(uid) || user;
    } catch (e) {
      scanUncertain = true;
    }
  }
  if (user && typeof user.avatar === "string" && user.avatar) {
    const ak = extractOwnedUploadKey(user.avatar, uid);
    if (ak && candidates.has(ak)) elsewhere.add(ak);
    markReferencedInText(user.avatar, uid, candidates, elsewhere);
  }

  // 3. Retained AND in-flight (unconfirmed on-disk) auto & manual backup snapshots for `uid`.
  const remaining = new Set();
  for (const k of candidates) {
    if (!inLibraries.has(k) && !elsewhere.has(k)) remaining.add(k);
  }
  const maxScanBytes = Number.isFinite(deps.maxBackupScanBytes) && deps.maxBackupScanBytes > 0
    ? deps.maxBackupScanBytes
    : MAX_BACKUP_SCAN_BYTES;

  if (remaining.size) {
    if (typeof deps.syncTypeDir !== "function") {
      scanUncertain = true;
    } else {
      for (const type of ["auto", "manual"]) {
        if (!hasUnmarked(remaining, elsewhere)) break;
        const base = deps.syncTypeDir(uid, type);
        if (!base) {
          scanUncertain = true;
          continue;
        }

        const committedIds = new Set();
        if (typeof deps.listBackupRecordIds === "function") {
          try {
            const ids = deps.listBackupRecordIds(uid, type) || [];
            for (const rawId of ids) {
              const rid = String(rawId || "");
              if (!RECORD_ID_RE.test(rid)) {
                scanUncertain = true;
                continue;
              }
              committedIds.add(rid);
            }
          } catch (e) {
            scanUncertain = true;
          }
        }

        // Union committed DB record IDs with every numeric directory physically
        // present under sync/<uid>/<type>/ so in-flight /oss-upload backups are
        // protected before /v2/sync/done commits.
        const recordIds = new Set(committedIds);
        try {
          const baseStat = fs.lstatSync(base);
          if (baseStat.isSymbolicLink() || !baseStat.isDirectory()) {
            scanUncertain = true;
            continue;
          }
          const diskEntries = fs.readdirSync(base);
          for (const entry of diskEntries) {
            if (RECORD_ID_RE.test(entry)) recordIds.add(entry);
          }
        } catch (e) {
          if (e && e.code === "ENOENT") {
            if (committedIds.size > 0) scanUncertain = true;
            continue;
          }
          scanUncertain = true;
        }

        for (const rid of recordIds) {
          if (!hasUnmarked(remaining, elsewhere)) break;
          const dir = safeJoin(base, rid);
          if (!dir) {
            scanUncertain = true;
            continue;
          }
          let dirStat;
          try {
            dirStat = fs.lstatSync(dir);
          } catch (e) {
            scanUncertain = true;
            continue;
          }
          if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
            scanUncertain = true;
            continue;
          }
          let names;
          try {
            names = fs.readdirSync(dir);
          } catch (e) {
            scanUncertain = true;
            continue;
          }
          for (const name of names) {
            if (!hasUnmarked(remaining, elsewhere)) break;
            const isJson = name.endsWith(".json");
            const isTmpJson = /\.json\..+\.tmp$/.test(name);
            if (!isJson && !isTmpJson) continue;
            const fp = safeJoin(dir, name);
            if (!fp) {
              scanUncertain = true;
              continue;
            }
            if (isTmpJson) {
              scanUncertain = true;
              continue;
            }
            try {
              const st = fs.lstatSync(fp);
              if (!st.isFile() || st.isSymbolicLink() || st.size > maxScanBytes) {
                scanUncertain = true;
                continue;
              }
              const raw = fs.readFileSync(fp, "utf8");
              markReferencedInText(raw, uid, remaining, elsewhere);
            } catch (e) {
              scanUncertain = true;
            }
          }
        }
      }
    }
  }

  if (scanUncertain) {
    for (const k of remaining) {
      if (!elsewhere.has(k)) uncertain.add(k);
    }
  }

  return { inLibraries, elsewhere, uncertain };
}

/**
 * Unlink a single regular file strictly inside `<uploadDir>/<namespaceRel>/...`
 * owned by `uid`, refusing any symlink anywhere below `uploadDir`, verifying
 * realpaths, and safely pruning empty parent directories up to `userRoot`
 * (never removing `uploads/<type>`, `uploads/`, `wallpapers/`, or `uploadDir`).
 */
function safeUnlinkOwnedUpload(uploadDir, uid, rel) {
  const nsRel = ownedNamespaceRel(rel, uid);
  if (!nsRel || !uploadDir) return { unlinked: false, reason: "invalid_key" };

  const rootDir = path.resolve(uploadDir);
  const userRoot = safeJoin(rootDir, nsRel);
  const target = safeJoin(rootDir, rel);
  if (!userRoot || !target || !target.startsWith(userRoot + path.sep)) {
    return { unlinked: false, reason: "outside_root" };
  }

  // Verify every component below `uploadDir` via lstat without following symlinks.
  const parts = rel.split("/");
  let cur = rootDir;
  for (let i = 0; i < parts.length; i++) {
    cur = path.join(cur, parts[i]);
    let st;
    try {
      st = fs.lstatSync(cur);
    } catch (e) {
      if (e && e.code === "ENOENT") return { unlinked: false, reason: "missing" };
      return { unlinked: false, reason: "stat_error" };
    }
    if (st.isSymbolicLink()) return { unlinked: false, reason: "symlink" };
    const isLast = i === parts.length - 1;
    if (isLast ? !st.isFile() : !st.isDirectory()) {
      return { unlinked: false, reason: isLast ? "not_file" : "not_dir" };
    }
  }

  // Double-check resolved realpaths stay inside uploadDir -> userRoot.
  let realUploadDir;
  let realUserRoot;
  let realTarget;
  try {
    realUploadDir = fs.realpathSync(rootDir);
    realUserRoot = fs.realpathSync(userRoot);
    realTarget = fs.realpathSync(target);
  } catch (e) {
    if (e && e.code === "ENOENT") return { unlinked: false, reason: "missing" };
    return { unlinked: false, reason: "realpath_error" };
  }
  if (!realUserRoot.startsWith(realUploadDir + path.sep) || !realTarget.startsWith(realUserRoot + path.sep)) {
    return { unlinked: false, reason: "escaped_realpath" };
  }

  try {
    fs.unlinkSync(target);
  } catch (e) {
    if (e && e.code === "ENOENT") return { unlinked: false, reason: "missing" };
    return { unlinked: false, reason: "unlink_error" };
  }

  // Safely prune empty directories strictly within userRoot (stopping at userRoot
  // itself, so uploads/<type>, uploads/, wallpapers/, and uploadDir are never removed).
  let dir = path.dirname(target);
  while (dir === userRoot || dir.startsWith(userRoot + path.sep)) {
    try {
      const st = fs.lstatSync(dir);
      if (!st.isDirectory() || st.isSymbolicLink()) break;
      const realDir = fs.realpathSync(dir);
      if (realDir !== realUserRoot && !realDir.startsWith(realUserRoot + path.sep)) break;
      fs.rmdirSync(dir);
    } catch (e) {
      break;
    }
    if (dir === userRoot) break;
    dir = path.dirname(dir);
  }

  return { unlinked: true, reason: "unlinked" };
}

function collectOwnedUploadKeysFromValues(values, uid) {
  const out = new Set();
  if (!isValidOwnerUid(uid)) return out;
  const list = Array.isArray(values) ? values : [values];
  for (const val of list) {
    const k = extractOwnedUploadKey(val, uid);
    if (k) out.add(k);
  }
  return out;
}

/**
 * Shared reference-safe cleanup core for any set of owned candidate upload keys
 * (wallpaper library removals or explicitly discarded uploads such as canceled
 * note images). Files still referenced by a library stay `kept`; files held by a
 * retained/in-flight backup, avatar, or uncertain scan are `deferred` into
 * `pending_upload_deletes` so pruning that backup can safely reclaim them later.
 */
function cleanupCandidateUploads(uid, candidates, deps) {
  const res = { unlinked: [], kept: [], deferred: [] };
  if (!candidates || !candidates.size || !isValidOwnerUid(uid)) return res;

  const { inLibraries, elsewhere, uncertain } = findReferencedKeys(uid, candidates, deps);
  for (const key of candidates) {
    if (inLibraries.has(key)) {
      res.kept.push(key);
      if (typeof deps.removePendingUploadDelete === "function") deps.removePendingUploadDelete(uid, key);
      continue;
    }
    if (elsewhere.has(key) || uncertain.has(key)) {
      res.deferred.push(key);
      if (typeof deps.addPendingUploadDelete === "function") deps.addPendingUploadDelete(uid, key);
      continue;
    }
    const r = safeUnlinkOwnedUpload(deps.uploadDir, uid, key);
    if (r.unlinked || r.reason === "missing") {
      if (typeof deps.removePendingUploadDelete === "function") deps.removePendingUploadDelete(uid, key);
    } else if (RETRYABLE_UNLINK_REASONS.has(r.reason)) {
      res.deferred.push(key);
      if (typeof deps.addPendingUploadDelete === "function") deps.addPendingUploadDelete(uid, key);
    }
    if (r.unlinked) res.unlinked.push(key);
  }
  if (res.unlinked.length && typeof deps.onUnlinked === "function") {
    deps.onUnlinked(uid);
  }
  return res;
}

/**
 * Clean up candidate upload files after wallpaper library/item removal.
 * Files still referenced by another library are untouched; files held only by a
 * retained backup or avatar are queued in `pending_upload_deletes` so pruning
 * that backup (or changing the avatar) can safely reclaim them later.
 */
function cleanupRemovedWallpaperUploads(uid, removedItems, deps) {
  const candidates = collectOwnedUploadKeysFromItems(removedItems, uid);
  return cleanupCandidateUploads(uid, candidates, deps);
}

/**
 * Clean up user-owned upload files explicitly discarded by the client (e.g. a
 * canceled note-image upload). Accepts raw keys, short note-image keys,
 * `/files/...` paths, or full URLs; strictly validates ownership and fails
 * closed if any library, avatar, or retained/in-flight backup references them.
 */
function cleanupDiscardedUploads(uid, rawKeysOrUrls, deps) {
  const candidates = collectOwnedUploadKeysFromValues(rawKeysOrUrls, uid);
  return cleanupCandidateUploads(uid, candidates, deps);
}

/**
 * Re-check previously deferred wallpaper-library deletions (e.g. after
 * `pruneBackups` removes an old snapshot or `me.avatar` changes). Never touches
 * any upload that was not explicitly removed from a wallpaper library.
 */
function reclaimPendingUploads(uid, deps) {
  const res = { unlinked: [], kept: [] };
  if (!isValidOwnerUid(uid) || typeof deps.listPendingUploadDeletes !== "function") return res;
  const rows = deps.listPendingUploadDeletes(uid);
  if (!rows || !rows.length) return res;

  const valid = new Set();
  for (const rawKey of rows) {
    if (isOwnedUploadKey(rawKey, uid)) {
      valid.add(rawKey);
    } else if (typeof deps.removePendingUploadDelete === "function") {
      deps.removePendingUploadDelete(uid, rawKey);
    }
  }
  if (!valid.size) return res;

  const { inLibraries, elsewhere, uncertain } = findReferencedKeys(uid, valid, deps);
  for (const key of valid) {
    if (inLibraries.has(key)) {
      if (typeof deps.removePendingUploadDelete === "function") deps.removePendingUploadDelete(uid, key);
      res.kept.push(key);
      continue;
    }
    if (elsewhere.has(key) || uncertain.has(key)) {
      res.kept.push(key);
      continue;
    }
    const r = safeUnlinkOwnedUpload(deps.uploadDir, uid, key);
    if (r.unlinked || r.reason === "missing") {
      if (typeof deps.removePendingUploadDelete === "function") deps.removePendingUploadDelete(uid, key);
    } else {
      res.kept.push(key);
    }
    if (r.unlinked) res.unlinked.push(key);
  }
  if (res.unlinked.length && typeof deps.onUnlinked === "function") {
    deps.onUnlinked(uid);
  }
  return res;
}

module.exports = {
  isOwnedUploadKey,
  extractOwnedUploadKey,
  collectOwnedUploadKeysFromItem,
  collectOwnedUploadKeysFromItems,
  findReferencedKeys,
  safeUnlinkOwnedUpload,
  collectOwnedUploadKeysFromValues,
  cleanupRemovedWallpaperUploads,
  cleanupDiscardedUploads,
  reclaimPendingUploads,
};
