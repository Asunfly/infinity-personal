#!/usr/bin/env node
/**
 * verify-no-infinity.mjs — fail if runtime code still references Infinity
 * official domains, affiliate/tracking parameters, store detail pages or
 * telemetry endpoints.
 *
 * Scope: rebuild/ (loaded extension), clean/ (readable generated source),
 * backend/src + backend/*.json. Excludes original/, docs/, deploy/, scripts/,
 * backend/data (user data), docs and this script.
 *
 * Audited exceptions:
 * - backend/src/wallpaper-upstream.js may name the official wallpaper
 *   catalog/image hosts (the deliberate opening for the two wallpaper libraries).
 * - backend/src/legacy-icon-upstream.js may name the official icon CDNs for
 *   the one-time import migration cache; clients only call /legacy-icon.
 * The client never contacts those official hosts; all other files stay clean.
 *
 * Run: node scripts/verify-no-infinity.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCAN = ["rebuild", "clean", "backend", "web"];
const EXT = new Set([".js", ".html", ".json", ".css", ".mjs"]);
const EXCLUDE_DIRS = new Set(["node_modules", "data", "original", "docs", "deploy", "scripts", ".git"]);
// Only the upstream module and its unit test may name the official hosts.
const UPSTREAM_ALLOW = new Set([
  "backend/src/wallpaper-upstream.js",
  "backend/src/legacy-icon-upstream.js",
  "backend/test/unit.test.js",
]);

// Official Infinity infrastructure / store pages / telemetry.
const FORBIDDEN = [
  "infinitynewtab.com",
  "inftab.com",
  "infinitytab.com",
  "wetab.link",
  "mikecrm.com",
  "beian.miit.gov.cn",
  "qzeuoq1yf.hn-bkt.clouddn.com",
  "infinity-new-tab-pro",
  "infinity-new-tab/",
  "infinitynewtab@gmail.com",
  "weibo.com/u/5868302170",
  "itms-apps",
  "id1600202109",
  // Tracking / affiliate identifiers.
  "isource=infinity",
  "src=infinitynewtab",
  "utm_source=infinity",
  "euid=infinity",
  "pid=sogou-site-",
  "tn=75144485_dg",
  "tn=44004473_48_oem_dg",
  "ls=sm2054017",
  "lm_extend=ctype:4",
  "ac=6891140047",
  "sovrn.co",
  "c.duomai.com",
  "redirect.viglink.com",
  "s.click.taobao.com",
  "ai.taobao.com",
  "click.union.vip.com",
  "union.dangdang.com",
  "campid=5339103610",
  "customid=infinity",
  "booking.com/index.html?aid=",
];

function* walk(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const ent of entries) {
    if (ent.isDirectory()) {
      if (EXCLUDE_DIRS.has(ent.name)) continue;
      yield* walk(path.join(dir, ent.name));
    } else if (EXT.has(path.extname(ent.name).toLowerCase())) {
      yield path.join(dir, ent.name);
    }
  }
}

const hits = [];
for (const rel of SCAN) {
  const base = path.join(ROOT, rel);
  if (!fs.existsSync(base)) continue;
  for (const file of walk(base)) {
    let text;
    try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
    const relFile = path.relative(ROOT, file).split(path.sep).join("/");
    const skipHosts = UPSTREAM_ALLOW.has(relFile);
    for (const token of FORBIDDEN) {
      if (skipHosts && (token === "infinitynewtab.com" || token === "inftab.com")) continue;
      let idx = text.indexOf(token);
      while (idx !== -1) {
        const line = text.slice(0, idx).split("\n").length;
        hits.push(`${path.relative(ROOT, file)}:${line}: ${token}`);
        idx = text.indexOf(token, idx + token.length);
        if (hits.length >= 200) break;
      }
      if (hits.length >= 200) break;
    }
    if (hits.length >= 200) break;
  }
}

// Manifest-specific: do not ship an update_url to a public store.
const manifest = path.join(ROOT, "rebuild", "manifest.json");
if (fs.existsSync(manifest)) {
  try {
    const m = JSON.parse(fs.readFileSync(manifest, "utf8"));
    if (m.update_url) hits.push("rebuild/manifest.json: update_url present");
  } catch { /* ignore */ }
}

if (hits.length) {
  console.error(`FAIL: ${hits.length} Infinity official/affiliate reference(s) remain:`);
  for (const h of hits) console.error("  " + h);
  process.exit(1);
}
console.log("OK: no Infinity official domains, store pages, tracking params or telemetry endpoints in runtime code.");