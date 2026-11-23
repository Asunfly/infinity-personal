"use strict";
/**
 * Icon images uploaded without an account.
 *
 * The official service hands an upload token for icon images to anyone who
 * asks; its policy is "an image, at most 1 MB, a new key under the type's
 * prefix, valid for an hour". This server keeps the files on its own disk,
 * so it adds two things:
 *
 *   - A say in who may ask. In "extension" mode the request has to carry
 *     the key this server writes into the extension package it hands out
 *     (/extension/download). That keeps out whatever is not this
 *     deployment's extension: scripts, other sites, and the web edition,
 *     which is used signed in. Anyone who unpacks the package can read the
 *     key, so it is a gate, not a secret, which is why
 *   - everything stored this way is bounded, per client address and in
 *     total, and can be switched off (ANON_UPLOAD=off).
 *
 * Signed-in clients do not come through here: they send their session and
 * upload into their own account's directory and quota.
 *
 * Files live at uploads/<type>/_anon/<bucket>/<name>. The bucket is random
 * and belongs to one token, so one token can neither overwrite nor guess
 * what another stored. "_anon" can never be an account id (see newUid()).
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { cfg } = require("./config");
const { kvGet, kvSet } = require("./db");
const { sameString } = require("./auth");

/* The upload types the upstream client requests without a session. Note
 * images and the wallpaper library use /upload/public_private_token. */
const ANON_TYPES = new Set(["custom-icon", "search-engine-custom", "search-engnie-add"]);
const ANON_SEGMENT = "_anon";
const KEY_HEADER = "x-extension-key";
const KEY_RE = /^[A-Za-z0-9_-]{16,128}$/;
const KV_KEY = "extension_key";
const ANON_KEY_RE = /^uploads\/([A-Za-z0-9_-]{1,40})\/_anon\/[a-f0-9]{16}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$/;

/* Budgets per client address. Several people behind one office address
 * share them, so they are sized for a small team adding icons by hand. */
const LIMITS = {
  tokensPer10Min: 30,
  filesPer10Min: 60,
  kbPerDay: 30 * 1024,
};

/** The key packaged into this deployment's extension. */
function extensionKey() {
  if (cfg.extensionKey) return cfg.extensionKey;
  const stored = kvGet(KV_KEY);
  return stored && KEY_RE.test(stored) ? stored : rotateExtensionKey();
}
/** Replace the stored key. Packages downloaded earlier stop being accepted. */
function rotateExtensionKey() {
  const key = crypto.randomBytes(24).toString("base64url");
  kvSet(KV_KEY, key);
  return key;
}
/** Short, non-reversible name for the current key (cache keys, logs). */
function extensionKeyId() {
  return crypto.createHash("sha256").update(`extension-key\n${extensionKey()}`).digest("hex").slice(0, 12);
}
function fromExtension(req) {
  const got = req.headers[KEY_HEADER];
  return typeof got === "string" && KEY_RE.test(got) && sameString(got, extensionKey());
}

function anonPrefix(type) {
  return `uploads/${type}/${ANON_SEGMENT}/${crypto.randomBytes(8).toString("hex")}/`;
}
/** True for a key an anonymous token may write: one file, directly in its bucket. */
function isAnonKey(key) {
  const m = ANON_KEY_RE.exec(String(key || ""));
  return !!m && ANON_TYPES.has(m[1]);
}

/* ---- the shared pool ----------------------------------------------------
 * Walked at most every ten minutes and adjusted on every write. The file
 * count is capped as well: thousands of tiny valid images would stay under
 * any byte quota and still exhaust inodes. */
const RESCAN_MS = 10 * 60 * 1000;
let pool = null;
let warned = 0;

function walk(dir, acc) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const ent of ents) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, acc);
    else if (ent.isFile()) {
      try { acc.bytes += fs.statSync(full).size; acc.files += 1; } catch (e) { /* raced with a delete */ }
    }
  }
}
function poolUsage() {
  const now = Date.now();
  if (!pool || now - pool.ts > RESCAN_MS) {
    const acc = { bytes: 0, files: 0, ts: now };
    for (const type of ANON_TYPES) walk(path.join(cfg.uploadDir, "uploads", type, ANON_SEGMENT), acc);
    pool = acc;
  }
  return pool;
}
function poolLimits() {
  return { bytes: cfg.anonUploadQuotaMb * 1024 * 1024, files: Math.max(2000, Math.round(cfg.anonUploadQuotaMb * 100)) };
}
/** Would `incoming` more bytes (one more file) exceed the pool? With no
 * argument: is the pool already full? */
function poolFull(incoming) {
  const used = poolUsage();
  const max = poolLimits();
  if (incoming === undefined) return used.bytes >= max.bytes || used.files >= max.files;
  return used.bytes + incoming > max.bytes || used.files + 1 > max.files;
}
function poolAdd(bytes) {
  const used = poolUsage();
  used.bytes += bytes;
  used.files += 1;
  const max = poolLimits();
  const level = Math.max(used.bytes / max.bytes, used.files / max.files);
  const step = level >= 1 ? 2 : level >= 0.8 ? 1 : 0;
  if (step > warned) {
    console.warn(`[upload] images stored without an account: ${Math.round(used.bytes / 1024 / 1024)} MB in ${used.files} files, ` +
      `${Math.round(level * 100)}% of ANON_UPLOAD_QUOTA_MB=${cfg.anonUploadQuotaMb}` +
      (step === 2 ? "; further uploads need an account until space is freed or the quota raised" : ""));
  }
  warned = step;
}

function describe() {
  const mode = { extension: "only from this server's extension package", open: "from any client", off: "off (an account is required)" }[cfg.anonUpload];
  return cfg.anonUpload === "off" ? mode
    : `${mode}; ${cfg.anonUploadQuotaMb} MB in total, ${Math.round(cfg.anonUploadMaxBytes / 1024)} KB per image`;
}

module.exports = {
  ANON_TYPES, ANON_SEGMENT, KEY_HEADER, LIMITS,
  extensionKey, rotateExtensionKey, extensionKeyId, fromExtension,
  anonPrefix, isAnonKey, poolUsage, poolLimits, poolFull, poolAdd, describe,
};
