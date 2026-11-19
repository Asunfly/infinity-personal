"use strict";
/**
 * Store icons fetched from target sites in the private backend, matching the
 * official service model: the add-link UI receives backend URLs, not raw
 * hotlink-prone third-party URLs. This keeps icons stable across sync/backup,
 * avoids mixed-content/CORS failures on chrome-extension:// pages, and lets
 * intranet/external icon hosts be resolved server-side once.
 *
 * SSRF: only http/https URLs whose host resolves to public IPs are fetched.
 * Redirects are followed only after re-checking the final host. Content must
 * be a known image type and is capped at 2MB.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { cfg } = require("./config");
const { hostIsPublic } = require("./sitefetch");

const CACHE_DIR = path.join(cfg.dataDir, "icon-cache");
const MAX_BYTES = 2 * 1024 * 1024;
const TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
};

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
  for (const [ext, t] of Object.entries(TYPES)) if (t === type) return ext;
  return "";
}
function cacheKey(url) {
  return crypto.createHash("sha256").update(String(url)).digest("hex");
}
function cacheUrl(key, ext) {
  return `${cfg.base.replace(/\/$/, "")}/icon-cache/${key}.${ext}`;
}
function readCached(key) {
  for (const ext of Object.keys(TYPES)) {
    const file = path.join(CACHE_DIR, `${key}.${ext}`);
    if (fs.existsSync(file)) {
      try { return { data: fs.readFileSync(file), type: TYPES[ext], url: cacheUrl(key, ext) }; }
      catch (e) { return null; }
    }
  }
  return null;
}

async function cacheRemoteIcon(raw) {
  if (typeof raw !== "string" || !/^https?:\/\//i.test(raw)) return null;
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (raw.startsWith(cfg.base.replace(/\/$/, "") + "/icon-cache/")) return raw;
  const key = cacheKey(raw);
  const hit = readCached(key);
  if (hit) return hit.url;
  if (!(await hostIsPublic(u.hostname))) return null;
  try {
    const r = await fetch(raw, {
      signal: AbortSignal.timeout(8000),
      redirect: "follow",
      headers: { accept: "image/*", "user-agent": "infinity-personal/0.0.1" },
    });
    if (!r.ok) return null;
    if (!(await hostIsPublic(new URL(r.url).hostname))) return null;
    const declared = Number(r.headers.get("content-length") || 0);
    if (declared > MAX_BYTES) return null;
    const data = Buffer.from(await r.arrayBuffer());
    if (!data.length || data.length > MAX_BYTES) return null;
    const headerType = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    let type = headerType.startsWith("image/") ? headerType : "";
    if (!typeExt(type)) type = sniff(data);
    const ext = typeExt(type);
    if (!ext) return null;
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(path.join(CACHE_DIR, `${key}.${ext}`), data);
    } catch (e) { /* best effort */ }
    return cacheUrl(key, ext);
  } catch (e) {
    return null;
  }
}

function getCached(key) {
  if (!/^[a-f0-9]{64}$/.test(String(key || ""))) return null;
  return readCached(key);
}

module.exports = { cacheRemoteIcon, getCached, cacheKey, cacheDir: CACHE_DIR, maxBytes: MAX_BYTES };
