"use strict";
/**
 * Real site fetching for the icon/title endpoints: fetch a page and parse
 * its <title>, find its favicon <link> tags (else /favicon.ico), with a
 * 7-day kv cache. SSRF guard: only http/https, and the host must resolve
 * to public IPs only (loopback / private / link-local ranges are refused
 * and fall back to the local pool without ever fetching).
 */
const dns = require("node:dns/promises");
const { kvGet, kvSet } = require("./db");

const FETCH_TIMEOUT_MS = 3000;
const MAX_BODY_BYTES = 1024 * 1024;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function isPrivateIp(addr) {
  if (!addr) return true;
  if (addr.includes(":")) {
    const a = addr.toLowerCase();
    if (a === "::1" || a === "::") return true;
    if (a.startsWith("fe8") || a.startsWith("fe9") || a.startsWith("fea") || a.startsWith("feb")) return true; // fe80::/10
    if (a.startsWith("fc") || a.startsWith("fd")) return true; // fc00::/7 unique local
    return false;
  }
  const p = addr.split(".").map((x) => parseInt(x, 10));
  if (p.length !== 4 || p.some((x) => Number.isNaN(x))) return true;
  if (p[0] === 127 || p[0] === 10 || p[0] === 0) return true;
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
  if (p[0] === 192 && p[1] === 168) return true;
  if (p[0] === 169 && p[1] === 254) return true;
  return false;
}
async function hostIsPublic(hostname) {
  try {
    const addrs = await dns.lookup(hostname, { all: true });
    if (!addrs || addrs.length === 0) return false;
    return addrs.every((a) => !isPrivateIp(a.address));
  } catch (e) { return false; }
}
function cacheGet(key) {
  try {
    const raw = kvGet(key);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (Date.now() - o.ts > CACHE_TTL_MS) return null;
    return o.data;
  } catch (e) { return null; }
}
function cacheSet(key, data) {
  try { kvSet(key, JSON.stringify({ ts: Date.now(), data })); } catch (e) { /* best-effort */ }
}
function decodeBody(buf, contentType) {
  let charset = "utf-8";
  const m = /charset=([\w-]+)/i.exec(contentType || "");
  if (m) charset = m[1].toLowerCase();
  else {
    const head = buf.subarray(0, 4096).toString("latin1");
    const mm = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head);
    if (mm) charset = mm[1].toLowerCase();
  }
  try { return new TextDecoder(charset).decode(buf); }
  catch (e) { return buf.toString("utf8"); }
}
async function fetchText(url, contentTypeOut) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36" },
    redirect: "follow",
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (contentTypeOut) contentTypeOut.value = r.headers.get("content-type") || "";
  return decodeBody(buf.subarray(0, MAX_BODY_BYTES), r.headers.get("content-type") || "");
}
function parseTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m) return null;
  const t = m[1].replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, 200) : null;
}
function parseIconLinks(html, pageUrl) {
  const out = [];
  const seen = new Set();
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = /rel=["']([^"']*)["']/i.exec(tag[0]);
    const href = /href=["']([^"']*)["']/i.exec(tag[0]);
    if (!rel || !href) continue;
    if (!/icon/i.test(rel[1])) continue;
    try {
      const u = new URL(href[1], pageUrl).toString();
      if (!seen.has(u)) { seen.add(u); out.push(u); }
    } catch (e) { /* bad href, skip */ }
  }
  return out;
}

async function fetchTitle(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch (e) { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!(await hostIsPublic(u.hostname))) return null;
  const key = `site:title:${u.toString()}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const html = await fetchText(u.toString());
  const title = parseTitle(html);
  if (!title) return null;
  const out = { title };
  cacheSet(key, out);
  return out;
}
async function fetchIconUrls(host) {
  const h = String(host || "").trim();
  if (!h) return [];
  const key = `site:icons:${h.toLowerCase()}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  if (!(await hostIsPublic(h))) return [];
  const pageUrl = `https://${h}/`;
  let urls = [];
  try {
    const html = await fetchText(pageUrl);
    urls = parseIconLinks(html, pageUrl);
  } catch (e) { /* page fetch failed; try favicon.ico below */ }
  if (urls.length === 0) {
    try {
      const r = await fetch(`https://${h}/favicon.ico`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "follow",
      });
      const ct = r.headers.get("content-type") || "";
      if (r.ok && ct.startsWith("image/")) urls = [`https://${h}/favicon.ico`];
    } catch (e) { /* no favicon */ }
  }
  const out = urls.slice(0, 4).map((url) => ({ url, host: h }));
  if (out.length > 0) cacheSet(key, out);
  return out;
}
async function fetchLogoList(host, limit) {
  const n = Math.max(1, Math.min(10, parseInt(limit, 10) || 2));
  const key = `site:logos:${String(host || "").toLowerCase()}:${n}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const icons = await fetchIconUrls(host);
  const out = icons.slice(0, n).map((ic) => ({ src: ic.url }));
  if (out.length > 0) cacheSet(key, out);
  return out;
}

module.exports = { fetchTitle, fetchIconUrls, fetchLogoList, isPrivateIp, hostIsPublic, parseTitle, parseIconLinks };
