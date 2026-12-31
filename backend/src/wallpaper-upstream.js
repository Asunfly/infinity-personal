"use strict";
/**
 * Wallpaper upstream proxy (the one intentional exception to the
 * "no Infinity official domains at runtime" rule).
 *
 * The wallpaper-source picker has 13 named catalogs. The official catalog is
 * the only practical source for most of them (the original client never
 * contacts Unsplash/Pixabay/etc. directly; Infinity curates those feeds).
 * This module performs read-only GETs to the catalog and to the image host,
 * caches metadata + images locally, and rewrites every image URL to a
 * same-origin /wallpaper/img/<hash> path. Browsers never talk to Infinity.
 *
 * Disable with WALLPAPER_UPSTREAM=off (or wallpaper.upstreamEnabled=false in
 * config.json). The local eight-wallpaper fallback remains in content.js.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { cfg } = require("./config");
const { kvGet, kvSet, putWallpaperImage, getWallpaperImage } = require("./db");

const DEFAULT_UPSTREAM_BASE = "https://api.inftab.com/v2";
const IMAGE_HOSTS = new Set([
  "infinitypro-img.infinitynewtab.com",
  "infinityicon.infinitynewtab.com",
]);
const SOURCES = new Set([
  "", "InfinityLandscape", "Infinity", "bing", "Unsplash", "Life Of Pix",
  "MMT", "Realistic Shots", "Jay Mantri", "Free Nature Stock",
  "Skitter Photo", "Startup Stock Photos", "Barn Images", "Picography",
]);
const LIST_CACHE_PREFIX = "wp:list:v2:";
const IMAGE_QUERY_RE = /^[A-Za-z0-9/_.\-=|,&]+$/;
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif"]);
const inflight = new Map();
let imageWrites = 0;

function enabled() {
  return !!(cfg.wallpaper && cfg.wallpaper.upstreamEnabled);
}
/** The picker uses "all" for "all sources"; the upstream catalog calls that "". */
function normalizeSource(source) {
  const s = String(source || "").trim();
  return s === "all" ? "" : s;
}
function allowedSource(source) {
  return SOURCES.has(normalizeSource(source));
}
function upstreamBase() {
  return String((cfg.wallpaper && cfg.wallpaper.upstreamBase) || DEFAULT_UPSTREAM_BASE).replace(/\/+$/, "");
}
function hashUrl(url) {
  return crypto.createHash("sha256").update(String(url)).digest("hex").slice(0, 32);
}
function extForUrl(url) {
  let ext = "";
  try { ext = path.extname(new URL(url).pathname).replace(/^\./, "").toLowerCase(); } catch (e) { /* ignore */ }
  if (ext === "jpeg") ext = "jpg";
  return IMAGE_EXT.has(ext) ? ext : "jpg";
}
function localImageUrl(hash, ext) {
  return `${cfg.base}/wallpaper/img/${hash}.${ext}`;
}

/** Normalize one upstream wallpaper item; returns null for non-proxyable URLs. */
function normalizeItem(item, fallbackSource) {
  if (!item || typeof item !== "object") return null;
  const raw = (item.src && (item.src.rawSrc || item.src.originalSrc)) || item.rawUrl || item.url;
  if (typeof raw !== "string" || !/^https?:\/\//i.test(raw)) return null;
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  if (!IMAGE_HOSTS.has(u.hostname.toLowerCase())) return null;
  const hash = hashUrl(raw);
  const ext = extForUrl(raw);
  putWallpaperImage(hash, raw, ext);
  const local = localImageUrl(hash, ext);
  return {
    _id: item._id || item.imgId || hash,
    source: item.source || fallbackSource || "",
    src: { rawSrc: local, smallSrc: local, mediumSrc: local, bigSrc: local, originalSrc: local },
    rawUrl: local,
    url: local,
    name: item.name || item.imgId || item._id || hash,
    colors: Array.isArray(item.colors) ? item.colors : [],
    like: Number(item.like) || 0,
    dimensions: item.dimensions || "",
    imgId: item.imgId || "",
  };
}

async function fetchUpstream(pathname, params) {
  const u = new URL(upstreamBase() + pathname);
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v));
  }
  const r = await fetch(u, {
    signal: AbortSignal.timeout(cfg.wallpaper.timeoutMs),
    headers: { accept: "application/json" },
  });
  if (!r.ok) throw new Error(`upstream ${pathname} HTTP ${r.status}`);
  const j = await r.json();
  if (!j || j.code !== 0) throw new Error(`upstream ${pathname} code ${j && j.code}`);
  return j.data;
}

function listCacheKey(params) {
  return LIST_CACHE_PREFIX + crypto.createHash("sha256")
    .update(`${cfg.base}|${JSON.stringify(params)}`).digest("hex").slice(0, 32);
}
function readListCache(key) {
  try {
    const raw = kvGet(key);
    if (!raw) return null;
    const o = JSON.parse(raw);
    return o && o.data ? o : null;
  } catch (e) { return null; }
}

/** Paged list for one source. Returns null when upstream is disabled. */
async function getWallpapers({ source, page, order, tag, color }) {
  if (!enabled()) return null;
  source = normalizeSource(source);
  page = Math.max(0, parseInt(page || "0", 10) || 0);
  if (!allowedSource(source)) {
    return { count: 0, totalPages: 1, nextPage: 1, page, list: [], unknownSource: true };
  }
  const params = { client: "pc", source, page };
  if (order) params.order = order;
  if (tag) params.tag = tag;
  if (color) params.color = color;
  const key = listCacheKey(params);
  const cached = readListCache(key);
  if (cached && Date.now() - cached.ts < cfg.wallpaper.listTtlMs) {
    return Object.assign({}, cached.data, { cached: true });
  }
  try {
    const data = await fetchUpstream("/get_wallpaper_list", params);
    const list = (Array.isArray(data && data.list) ? data.list : [])
      .map((it) => normalizeItem(it, source)).filter(Boolean);
    const out = {
      count: Math.max(list.length, Number(data && data.count) || 0),
      totalPages: Math.max(1, Number(data && data.totalPages) || 1),
      nextPage: Math.max(1, Number(data && data.nextPage) || page + 1),
      page,
      list,
    };
    kvSet(key, JSON.stringify({ ts: Date.now(), data: out }));
    return out;
  } catch (e) {
    if (cached && Date.now() - cached.ts < cfg.wallpaper.staleTtlMs) {
      return Object.assign({}, cached.data, { stale: true, error: String(e && e.message || e) });
    }
    throw e;
  }
}

/** One wallpaper for auto-rotation, preferring the requested source. */
async function getNextWallpaper({ source, type, id }) {
  if (!enabled()) return null;
  source = normalizeSource(source);
  if (!allowedSource(source)) return null;
  if (source === "") {
    // The upstream next endpoint requires a concrete source; for "all"
    // (empty source) sample across the full catalogue instead, otherwise
    // the first-page fallback toggles between the same two wallpapers.
    try {
      const first = await getWallpapers({ source: "", page: 0 });
      const firstList = (first && first.list) || [];
      const pages = Math.max(1, Number(first && first.totalPages) || 1);
      const page = pages > 1 ? Math.floor(Math.random() * pages) : 0;
      const data = page === 0 ? first : await getWallpapers({ source: "", page });
      let list = ((data && data.list) || []).filter((it) => it && it._id !== id);
      if (!list.length) list = firstList.filter((it) => it && it._id !== id);
      if (!list.length) list = firstList;
      return list[Math.floor(Math.random() * list.length)] || null;
    } catch (err) { return null; }
  }
  try {
    const data = await fetchUpstream("/get_next_wallpaper", {
      source, type: type || "library", _id: id || "",
    });
    const item = normalizeItem(data, source);
    if (!item) throw new Error("upstream next wallpaper is not proxyable");
    return item;
  } catch (e) {
    // Fall back to the first cached page for this source.
    try {
      const first = await getWallpapers({ source, page: 0 });
      const list = (first && first.list) || [];
      return list.find((it) => it._id !== id) || list[0] || null;
    } catch (err) { return null; }
  }
}

/** Resolve one or more upstream ids (comma-separated on the official API). */
async function getWallpapersById(ids) {
  if (!enabled()) return [];
  const wanted = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || "").trim()).filter(Boolean);
  if (!wanted.length) return [];
  try {
    const data = await fetchUpstream("/get_wallpapers_by_id", { id: wanted.join(",") });
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.list) ? data.list : []);
    return list.map((it) => normalizeItem(it, "")).filter(Boolean);
  } catch (e) { return []; }
}

function cleanImageQuery(query) {
  const s = String(query || "").replace(/^\?/, "");
  if (!s || s.length > 200 || !IMAGE_QUERY_RE.test(s)) return "";
  return s;
}
function sniffImageExt(buf, contentType) {
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "GIF8") return "gif";
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("webp")) return "webp";
  if (ct.includes("png")) return "png";
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg";
  return null;
}

async function fetchImageUncached(mapping, query) {
  const url = mapping.url + (query ? `?${query}` : "");
  const r = await fetch(url, {
    signal: AbortSignal.timeout(cfg.wallpaper.imageTimeoutMs),
    headers: { accept: "image/avif,image/webp,image/png,image/jpeg,image/*" },
  });
  if (!r.ok) throw new Error(`upstream image HTTP ${r.status}`);
  const ct = r.headers.get("content-type") || "";
  if (!ct.toLowerCase().startsWith("image/")) throw new Error(`upstream image type ${ct}`);
  const len = Number(r.headers.get("content-length") || 0);
  if (len && len > cfg.wallpaper.imageMaxBytes) throw new Error("upstream image too large");
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > cfg.wallpaper.imageMaxBytes) throw new Error("upstream image too large");
  const ext = sniffImageExt(buf, ct);
  if (!ext) throw new Error("upstream image format not recognized");
  return { buf, ext };
}

/**
 * Return a cached local image file for a hash + optional Qiniu query.
 * The hash must already exist in wallpaper_images (created by normalizeItem).
 */
async function getImage(hash, query) {
  if (!enabled()) return null;
  const mapping = getWallpaperImage(String(hash || ""));
  if (!mapping) return null;
  const q = cleanImageQuery(query);
  const qhash = q ? crypto.createHash("sha256").update(q).digest("hex").slice(0, 10) : "orig";
  const dir = path.join(cfg.wallpaper.imageCacheDir, mapping.hash);
  fs.mkdirSync(dir, { recursive: true });
  const existing = (() => {
    try {
      const f = fs.readdirSync(dir).find((name) => name.startsWith(qhash + "."));
      return f ? path.join(dir, f) : null;
    } catch (e) { return null; }
  })();
  if (existing) return { file: existing };
  const key = `${mapping.hash}:${qhash}`;
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    const { buf, ext } = await fetchImageUncached(mapping, q);
    const dest = path.join(dir, `${qhash}.${ext}`);
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);
    imageWrites += 1;
    pruneImageCache();
    return { file: dest };
  })();
  inflight.set(key, p);
  try { return await p; } finally { inflight.delete(key); }
}

function pruneImageCache() {
  if (imageWrites % 20 !== 0) return;
  const root = cfg.wallpaper.imageCacheDir;
  const quota = Math.max(16, Number(cfg.wallpaper.imageQuotaMb) || 1024) * 1024 * 1024;
  const files = [];
  let total = 0;
  const walk = (dir) => {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of ents) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(full); continue; }
      try {
        const st = fs.statSync(full);
        files.push({ full, size: st.size, mtime: st.mtimeMs });
        total += st.size;
      } catch (e) { /* ignore */ }
    }
  };
  walk(root);
  if (total <= quota) return;
  files.sort((a, b) => a.mtime - b.mtime);
  for (const f of files) {
    if (total <= quota * 0.9) break;
    try { fs.unlinkSync(f.full); total -= f.size; } catch (e) { /* ignore */ }
  }
}

module.exports = {
  enabled, allowedSource, normalizeSource, upstreamBase,
  getWallpapers, getNextWallpaper, getWallpapersById, getImage,
  normalizeItem, cleanImageQuery, hashUrl,
};
