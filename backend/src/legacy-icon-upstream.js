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

const HOSTS = new Set([
  "infinityicon.infinitynewtab.com",
  "infinitypro-img.infinitynewtab.com",
  "infinity-permanent.infinitynewtab.com",
]);
const CACHE_DIR = path.join(cfg.dataDir, "legacy-icon-cache");
const MAX_BYTES = 2 * 1024 * 1024;
const TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
};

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

function sniff(buf) {
  if (!buf || !buf.length) return "";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return "image/gif";
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return "image/webp";
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return "image/x-icon";
  const head = buf.subarray(0, 200).toString("utf8").trim().toLowerCase();
  if (head.startsWith("<svg") || head.startsWith("<?xml")) return "image/svg+xml";
  return "";
}

function typeExt(type) {
  if (type === "image/png") return "png";
  if (type === "image/jpeg") return "jpg";
  if (type === "image/gif") return "gif";
  if (type === "image/webp") return "webp";
  if (type === "image/svg+xml") return "svg";
  if (type === "image/x-icon") return "ico";
  return "";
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
    const headerType = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    let type = headerType.startsWith("image/") ? headerType : "";
    if (!TYPES[typeExt(type)]) type = sniff(data);
    const ext = typeExt(type);
    if (!ext) return null;
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(path.join(CACHE_DIR, `${key}.${ext}`), data);
    } catch (e) { /* cache write is best effort */ }
    return { data, type };
  } catch (e) {
    return null;
  }
}

module.exports = { allowedUrl, cacheKey, get, sniff, cacheDir: CACHE_DIR, maxBytes: MAX_BYTES };
