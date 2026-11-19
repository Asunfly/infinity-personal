#!/usr/bin/env node
/**
 * export-icon-catalog.mjs — one-time build-time snapshot of the official
 * add-panel catalog.
 *
 * The private service must not call the official catalog at runtime. This
 * script fetches the first N pages of each category once, sanitizes the
 * entries (drops tracking/affiliate URLs, chrome:// and infinity:// items),
 * and writes backend/src/site-catalog.snapshot.json. The backend loads that
 * file as its default discovery catalog; internal apps are defined locally
 * in site-catalog.js.
 *
 * Usage:
 *   node scripts/export-icon-catalog.mjs [--pages 3] [--out path]
 *
 * The output is committed. Re-run only when intentionally refreshing the
 * snapshot; runtime never talks to api.inftab.com.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};
const PAGES = Math.max(1, parseInt(getArg("--pages", "3"), 10) || 3);
const OUT = path.resolve(ROOT, getArg("--out", "backend/src/site-catalog.snapshot.json"));
const CLEAN_ONLY = args.includes("--clean-only");
const BASE = "https://api.inftab.com/get-icons";
const LANG = "zh-CN";
const VERSION = "11.0.41";
const CATEGORIES = [
  "popular", "app", "news", "music", "photos", "shopping", "social",
  "sports", "life", "games", "education", "tech", "finance", "read", "others",
];
const TRACKING_PARAMS = [
  "isource", "iname", "src", "euid", "utm_source", "utm_medium", "utm_campaign",
  "utm_term", "utm_content", "spm", "scm", "from_source",
  // click ids / share / referral tracking seen in the official catalog
  "fbclid", "gclid", "msclkid", "yclid", "igshid", "mc_cid", "mc_eid",
  "tuin", "mref", "from_channel", "referer", "ref", "ADTAG", "adtag",
  // affiliate-network parameters
  "campid", "mkcid", "mkrid", "siteid", "toolid", "customid", "_trkparms",
  "aff_id", "affid", "affiliate_id", "partner_id", "clickid", "click_id",
  "irclickid", "irgwc", "wickedid",
];
const SHARE_FROM_VALUES = new Set([
  "singlemessage", "timeline", "groupmessage", "wechat", "wx", "qq",
]);
const BLOCKED_HOSTS = new Set([
  "s.click.taobao.com", "ai.taobao.com", "sovrn.co", "c.duomai.com",
  "redirect.viglink.com", "union.dangdang.com", "click.union.vip.com",
  "homepage.inftab.com", "api.inftab.com", "infinitynewtab.com",
  "inftab.com", "infinitytab.com", "m.inftab.com",
  // link shorteners / affiliate redirectors: no trustworthy canonical target
  "u.jd.com", "3.cn", "m.tb.cn", "tb.cn", "amzn.to", "ebay.us",
  "bit.ly", "goo.gl", "t.cn", "url.cn", "dwz.cn", "suo.im",
]);
// A small number of affiliate redirectors still have an unambiguous official
// destination. Rewrite those instead of dropping the site from the catalog.
const HOST_REWRITES = new Map([
  ["tracking.vcommission.com", (u) =>
    u.searchParams.get("offer_id") === "647" ? "https://www.makemytrip.com/" : null],
  ["s.click.aliexpress.com", () => "https://www.aliexpress.com/"],
]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanUrl(raw) {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s)) return null;
  if (/[\s　-鿿]/.test(s)) return null; // malformed / Chinese title in url
  let u;
  try { u = new URL(s); } catch (e) { return null; }
  const host = u.hostname.toLowerCase();
  if (HOST_REWRITES.has(host)) {
    const rewritten = HOST_REWRITES.get(host)(u);
    if (!rewritten) return null;
    try { u = new URL(rewritten); } catch (e) { return null; }
  }
  if (BLOCKED_HOSTS.has(u.hostname.toLowerCase())) return null;
  for (const p of TRACKING_PARAMS) u.searchParams.delete(p);
  if (SHARE_FROM_VALUES.has((u.searchParams.get("from") || "").toLowerCase())) {
    u.searchParams.delete("from");
  }
  const finalHost = u.hostname.toLowerCase();
  // Host-specific affiliate parameters (Amazon tag, eBay campaign ids,
  // Booking.com aid, Ctrip alliance id, iQIYI referral, Baidu tn, etc.).
  if (/(^|\.)amazon\.[a-z.]+$/.test(finalHost)) {
    ["tag", "linkCode", "linkId", "ref_", "pf_rd_p", "pf_rd_r"].forEach((p) =>
      u.searchParams.delete(p));
  }
  if (/(^|\.)ebay\.[a-z.]+$/.test(finalHost)) {
    ["_trkparms", "mkcid", "mkrid", "campid", "siteid", "toolid", "customid"]
      .forEach((p) => u.searchParams.delete(p));
  }
  if (finalHost === "booking.com") u.searchParams.delete("aid");
  if (finalHost === "ctrip.com") {
    ["allianceid", "sid", "ouid"].forEach((p) => u.searchParams.delete(p));
  }
  if (finalHost === "iqiyi.com") u.searchParams.delete("vfm");
  if (finalHost === "papercat.pro") u.searchParams.delete("pic");
  if (finalHost === "baidu.com") u.searchParams.delete("tn");
  u.hash = "";
  let out = u.toString();
  if (out.endsWith("/")) out = out.slice(0, -1);
  return out;
}
function normKey(url) {
  try {
    const u = new URL(url);
    return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search).toLowerCase();
  } catch (e) { return url.toLowerCase(); }
}
function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return ""; }
}
function cleanKeyword(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  // The official keyword field sometimes concatenates a name with a tracking
  // URL (e.g. "少数派https://sspai.com/?utm_source=..."). Drop the URL/query
  // part entirely; keep the human-readable name.
  s = s.replace(/https?:\/\/\S+/gi, "");
  s = s.replace(/\?[^\s]*/g, "");
  s = s.replace(/(?:^|[?&])(?:isource|iname|src|euid|utm_[a-z]+)=[^\s&]*/gi, "");
  return s.trim();
}
function splitKeywords(item, url) {
  const raw = [];
  if (typeof item.keyword === "string") raw.push(...item.keyword.split(/[,，;；]/));
  raw.push(item.name || "", hostOf(url));
  return [...new Set(raw.map(cleanKeyword).filter(Boolean))].slice(0, 20);
}

if (CLEAN_ONLY) {
  // Re-run the sanitizer over an existing snapshot. Useful when the filter
  // gains a new affiliate host/parameter: no network fetch, deterministic
  // output, and duplicate entries created by URL rewrites are merged.
  const data = JSON.parse(fs.readFileSync(OUT, "utf8"));
  const kept = new Map();
  const entries = [];
  let dropped = 0;
  for (const entry of data.entries || []) {
    const url = cleanUrl(entry.url);
    if (!url) { dropped++; continue; }
    const key = normKey(url);
    const existing = kept.get(key);
    if (existing) {
      existing.keywords = [...new Set([...existing.keywords, ...(entry.keywords || [])])].slice(0, 20);
      if (entry.popularRank != null) {
        existing.popularRank = existing.popularRank == null
          ? entry.popularRank : Math.min(existing.popularRank, entry.popularRank);
      }
      for (const [type, rank] of Object.entries(entry.categoryRank || {})) {
        existing.categoryRank[type] = existing.categoryRank[type] == null
          ? rank : Math.min(existing.categoryRank[type], rank);
        if (!existing.types.includes(type)) existing.types.push(type);
      }
      continue;
    }
    const copy = { ...entry, url };
    kept.set(key, copy);
    entries.push(copy);
  }
  data.entries = entries;
  data.cleanedAt = new Date().toISOString();
  data.cleaning = "affiliate/tracking hosts and parameters removed";
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(data, null, 2) + "\n");
  console.log(`cleaned ${entries.length} entries (${dropped} dropped as affiliate/shortener URLs)`);
  process.exit(0);
}

async function fetchPage(type, page) {
  const u = new URL(BASE);
  u.searchParams.set("lang", LANG);
  u.searchParams.set("page", String(page));
  u.searchParams.set("type", type);
  u.searchParams.set("version", VERSION);
  const r = await fetch(u, { signal: AbortSignal.timeout(15000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (!j || !j.success || !Array.isArray(j.icons)) throw new Error(`bad response (success=${j && j.success})`);
  return j.icons;
}

const byKey = new Map();
let fetched = 0;
for (const type of CATEGORIES) {
  for (let page = 0; page < PAGES; page++) {
    let icons;
    try {
      icons = await fetchPage(type, page);
    } catch (e) {
      console.error(`  ! ${type} page ${page}: ${e.message}`);
      break;
    }
    fetched += icons.length;
    icons.forEach((item, idx) => {
      if (!item || item.source === "infinity" || item.isInfinity) return;
      const url = cleanUrl(item.url);
      if (!url) return;
      const types = Array.isArray(item.type)
        ? item.type.filter((t) => CATEGORIES.includes(t) && t !== "popular")
        : [];
      const key = normKey(url);
      let entry = byKey.get(key);
      if (!entry) {
        entry = {
          uid: item.uid || item._id || crypto.createHash("sha1").update(url).digest("hex").slice(0, 16),
          name: String(item.name || hostOf(url)).trim().slice(0, 120),
          url,
          types: [],
          keywords: splitKeywords(item, url),
          popularRank: null,
          categoryRank: {},
        };
        byKey.set(key, entry);
      } else {
        entry.keywords = [...new Set([...entry.keywords, ...splitKeywords(item, url)])].slice(0, 20);
      }
      if (type === "popular") {
        const rank = page * 50 + idx;
        entry.popularRank = entry.popularRank == null ? rank : Math.min(entry.popularRank, rank);
      } else {
        const rank = page * 50 + idx;
        entry.categoryRank[type] = entry.categoryRank[type] == null
          ? rank : Math.min(entry.categoryRank[type], rank);
        if (!entry.types.includes(type)) entry.types.push(type);
      }
    });
    if (icons.length < 50) break; // last page
    await sleep(200);
  }
  const n = [...byKey.values()].filter((e) =>
    type === "popular" ? e.popularRank != null : e.categoryRank[type] != null).length;
  console.log(`${type}: ${n} entries`);
}

const entries = [...byKey.values()]
  .filter((e) => e.name && e.url)
  .sort((a, b) => (a.popularRank ?? 1e9) - (b.popularRank ?? 1e9) || a.name.localeCompare(b.name));
const out = {
  generatedAt: new Date().toISOString(),
  source: "official get-icons snapshot (build-time only)",
  lang: LANG,
  pagesPerCategory: PAGES,
  categories: CATEGORIES,
  fetchedItems: fetched,
  entries,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(`\nwrote ${entries.length} unique entries to ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
