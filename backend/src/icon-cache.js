"use strict";
/**
 * Store icons fetched from target sites in the private backend, matching the
 * official service model: the add-link UI receives backend URLs, not raw
 * hotlink-prone third-party URLs. This keeps icons stable across sync/backup,
 * avoids mixed-content/CORS failures on chrome-extension:// pages, and lets
 * external icon hosts be resolved server-side once.
 *
 * SSRF: fetching goes through safe-fetch.js (connection pinned to validated
 * public addresses, every redirect hop re-validated). The stored bytes must
 * sniff as a known image type and are capped at 2 MB; the declared
 * Content-Type is never trusted. Each cached icon remembers its source URL,
 * so an entry evicted by the size quota is fetched again on demand instead
 * of turning into a broken icon in someone's saved sites.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { cfg } = require("./config");
const { safeFetch } = require("./safe-fetch");
const { TYPES, sniffExt } = require("./image");
const { putIconSource, getIconSource } = require("./db");

const CACHE_DIR = path.join(cfg.dataDir, "icon-cache");
const MAX_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const inflight = new Map();
let writes = 0;

function quotaBytes() {
  return Math.max(16, Number(cfg.iconCacheQuotaMb) || 1024) * 1024 * 1024;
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
function pruneCache() {
  let total = 0;
  const files = [];
  let names;
  try { names = fs.readdirSync(CACHE_DIR); } catch (e) { return; }
  for (const name of names) {
    try {
      const full = path.join(CACHE_DIR, name);
      const st = fs.statSync(full);
      if (!st.isFile()) continue;
      files.push({ full, size: st.size, mtime: st.mtimeMs });
      total += st.size;
    } catch (e) { /* raced with another prune */ }
  }
  const quota = quotaBytes();
  if (total <= quota) return;
  files.sort((a, b) => a.mtime - b.mtime);
  for (const f of files) {
    if (total <= quota * 0.9) break;
    try { fs.unlinkSync(f.full); total -= f.size; } catch (e) { /* ignore */ }
  }
}
/** Download `raw`, validate it as an image and store it under `key`. */
async function fetchAndStore(key, raw) {
  if (inflight.has(key)) return inflight.get(key);
  const job = (async () => {
    const r = await safeFetch(raw, {
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: MAX_BYTES,
      headers: { accept: "image/*,*/*;q=0.5" },
    });
    if (!r.ok || !r.body.length) return null;
    const ext = sniffExt(r.body);
    if (!ext || !TYPES[ext]) return null;
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const dest = path.join(CACHE_DIR, `${key}.${ext}`);
      const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, r.body);
      fs.renameSync(tmp, dest);
      putIconSource(key, raw);
      writes += 1;
      if (writes % 50 === 0) pruneCache();
    } catch (e) { return null; }
    return { data: r.body, type: TYPES[ext], url: cacheUrl(key, ext) };
  })().catch(() => null).finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

/** Cache one remote icon; resolves its backend URL, or null when the URL is
 * not fetchable (blocked target, not an image, too large, network error). */
async function cacheRemoteIcon(raw) {
  if (typeof raw !== "string" || raw.length > 2048 || !/^https?:\/\//i.test(raw)) return null;
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (raw.startsWith(cfg.base.replace(/\/$/, "") + "/icon-cache/")) return raw;
  const key = cacheKey(raw);
  const hit = readCached(key);
  if (hit) return hit.url;
  const stored = await fetchAndStore(key, raw);
  return stored ? stored.url : null;
}

function getCached(key) {
  if (!/^[a-f0-9]{64}$/.test(String(key || ""))) return null;
  return readCached(key);
}
/** Like getCached, but re-downloads an evicted entry from its recorded source. */
async function getCachedOrRefetch(key) {
  if (!/^[a-f0-9]{64}$/.test(String(key || ""))) return null;
  const hit = readCached(key);
  if (hit) return hit;
  const source = getIconSource(key);
  if (!source) return null;
  return fetchAndStore(key, source);
}

module.exports = {
  cacheRemoteIcon, getCached, getCachedOrRefetch, cacheKey, pruneCache,
  cacheDir: CACHE_DIR, maxBytes: MAX_BYTES,
};
