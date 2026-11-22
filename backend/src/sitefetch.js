"use strict";
/**
 * Real site fetching for the icon/title endpoints: fetch a page and parse
 * its <title>, find its favicon <link> tags (else /favicon.ico), with a
 * 7-day kv cache. All outbound requests go through safe-fetch.js, which
 * pins the connection to validated public addresses and re-validates every
 * redirect hop (see that file for why a DNS pre-check alone is not enough).
 */
const { kvGet, kvSet } = require("./db");
const { safeFetch, isPrivateIp, hostIsPublic } = require("./safe-fetch");

const FETCH_TIMEOUT_MS = 3000;
const MAX_BODY_BYTES = 1024 * 1024;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/* A DNS name as it may appear in a URL host position: no scheme, path,
 * port, userinfo or whitespace. Anything else is not fetched or cached. */
const HOSTNAME_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

function validHostname(host) {
  return typeof host === "string" && HOSTNAME_RE.test(host);
}
/**
 * Parse the `host[:port]` the clients send (URL.host). Returns
 * {host, hostname} in lower case, or null for anything that is not exactly
 * a host: schemes, paths, userinfo, queries and IPv6 literals are refused.
 */
function parseHostPort(input) {
  const s = String(input == null ? "" : input).trim().toLowerCase();
  if (!s || s.length > 260 || /[\s/\\@?#%]/.test(s)) return null;
  let u;
  try { u = new URL(`https://${s}/`); } catch (e) { return null; }
  if (u.username || u.password || u.pathname !== "/" || u.search || u.hash) return null;
  if (!validHostname(u.hostname)) return null;
  return { host: u.host, hostname: u.hostname };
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
async function fetchText(url) {
  const r = await safeFetch(url, { timeoutMs: FETCH_TIMEOUT_MS, maxBytes: MAX_BODY_BYTES });
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}`);
  return { text: decodeBody(r.body, r.headers["content-type"] || ""), url: r.url };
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
      const u = new URL(href[1], pageUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      const s = u.toString();
      if (!seen.has(s)) { seen.add(s); out.push(s); }
    } catch (e) { /* bad href, skip */ }
  }
  return out;
}

async function fetchTitle(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch (e) { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.toString().length > 2048) return null;
  const key = `site:title:${u.toString()}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const { text } = await fetchText(u.toString());
  const title = parseTitle(text);
  if (!title) return null;
  const out = { title };
  cacheSet(key, out);
  return out;
}
async function fetchIconUrls(host) {
  const parsed = parseHostPort(host);
  if (!parsed) return [];
  const h = parsed.host;
  const key = `site:icons:${h}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const pageUrl = `https://${h}/`;
  let urls = [];
  try {
    const page = await fetchText(pageUrl);
    // Relative icon hrefs resolve against where the page actually lives.
    urls = parseIconLinks(page.text, page.url || pageUrl);
  } catch (e) { /* page fetch failed; try favicon.ico below */ }
  if (urls.length === 0) {
    try {
      const r = await safeFetch(`https://${h}/favicon.ico`, { timeoutMs: FETCH_TIMEOUT_MS, maxBytes: MAX_BODY_BYTES });
      const ct = String(r.headers["content-type"] || "");
      if (r.ok && ct.startsWith("image/")) urls = [`https://${h}/favicon.ico`];
    } catch (e) { /* no favicon */ }
  }
  const out = urls.slice(0, 4).map((url) => ({ url, host: h }));
  if (out.length > 0) cacheSet(key, out);
  return out;
}
async function fetchLogoList(host, limit) {
  const n = Math.max(1, Math.min(10, parseInt(limit, 10) || 2));
  const icons = await fetchIconUrls(host);
  return icons.slice(0, n).map((ic) => ({ src: ic.url }));
}

module.exports = {
  fetchTitle, fetchIconUrls, fetchLogoList, isPrivateIp, hostIsPublic,
  parseTitle, parseIconLinks, validHostname, parseHostPort,
};
