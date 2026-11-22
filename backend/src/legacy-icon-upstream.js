"use strict";
/**
 * Migration-only cache for icons referenced by old Infinity backups.
 *
 * Old profiles store icon URLs on the official image CDNs. The private
 * rebuild intentionally has no client-side Infinity dependency, and the
 * favicon fallback cannot reproduce uploaded/custom icons or intranet-only
 * sites. This module is the second audited exception (after
 * wallpaper-upstream.js): the backend fetches an allow-listed official icon
 * once, caches the bytes under data/legacy-icon-cache, and serves them through
 * /legacy-icon?u=<encoded-url>. Clients never contact the official host.
 *
 * The allow-list is exact and HTTPS-only. Redirects are rejected so a
 * compromised host cannot bounce the request to an arbitrary target.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { cfg } = require("./config");
const { TYPES, sniffExt, sniffType } = require("./image");

const HOSTS = new Set([
  "infinityicon.infinitynewtab.com",
  "infinitypro-img.infinitynewtab.com",
  "infinity-permanent.infinitynewtab.com",
]);
const CACHE_DIR = path.join(cfg.dataDir, "legacy-icon-cache");
const MAX_BYTES = 2 * 1024 * 1024;

function allowedUrl(raw) {
  try {
    const u = new URL(String(raw || ""));
    return u.protocol === "https:" &&
      HOSTS.has(u.hostname.toLowerCase()) &&
      !u.username && !u.password;
  } catch (e) {
    return false;
  }
}

function cacheKey(raw) {
  return crypto.createHash("sha256").update(String(raw)).digest("hex");
}

function readCache(key) {
  for (const ext of Object.keys(TYPES)) {
    const file = path.join(CACHE_DIR, `${key}.${ext}`);
    if (fs.existsSync(file)) {
      try { return { data: fs.readFileSync(file), type: TYPES[ext] }; } catch (e) { return null; }
    }
  }
  return null;
}

/** Cache-only lookup: never touches the network. */
function peek(raw) {
  return allowedUrl(raw) ? readCache(cacheKey(raw)) : null;
}

async function get(raw) {
  if (!allowedUrl(raw)) return null;
  const key = cacheKey(raw);
  const cached = readCache(key);
  if (cached) return cached;

  try {
    const r = await fetch(raw, {
      signal: AbortSignal.timeout(12000),
      redirect: "error",
      headers: { accept: "image/*", "user-agent": "infinity-personal/0.0.1" },
    });
    if (!r.ok) return null;
    const declared = Number(r.headers.get("content-length") || 0);
    if (declared > MAX_BYTES) return null;
    const data = Buffer.from(await r.arrayBuffer());
    if (!data.length || data.length > MAX_BYTES) return null;
    // The stored type comes from the bytes, never from the upstream header.
    const ext = sniffExt(data);
    const type = TYPES[ext];
    if (!type) return null;
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(path.join(CACHE_DIR, `${key}.${ext}`), data);
    } catch (e) { /* cache write is best effort */ }
    return { data, type };
  } catch (e) {
    return null;
  }
}

module.exports = { allowedUrl, cacheKey, get, peek, sniff: sniffType, cacheDir: CACHE_DIR, maxBytes: MAX_BYTES };
