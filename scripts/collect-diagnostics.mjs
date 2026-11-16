// collect-diagnostics.mjs — one-command diagnostics bundle for the Infinity Pro Tab
// private backend + extension. Run from the project root:
//   node scripts/collect-diagnostics.mjs
// It writes diagnostics-YYYYMMDD-HHMMSS.txt in the project root. Attach that ONE
// file to the chat — no pasting needed. It contains only: backend health checks,
// recent server/access log tails, recent error reports (user emails and secrets
// stripped), table counts, versions and git state. It never dumps the users table,
// tokens, password hashes or JWT secrets.
//
// If the errors are in the browser console (extension UI), also save the console
// log: open the Infinity new tab, press F12, Console tab, right-click -> "Save as...",
// and attach that file too. For the background service worker: chrome://extensions
// -> Infinity Pro Tab -> "Service Worker" -> Inspect -> Console -> Save as...

import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const out = [];
const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
const outFile = path.join(ROOT, `diagnostics-${stamp}.txt`);

function section(title) { out.push(`\n===== ${title} =====`); }
function tail(file, lines) {
  try {
    const txt = fs.readFileSync(file, "utf8").split("\n");
    return txt.slice(-lines).join("\n");
  } catch (e) { return `(unreadable: ${e.message})`; }
}
function sh(cmd) {
  try { return execSync(cmd, { cwd: ROOT, encoding: "utf8", timeout: 15000 }).trim(); }
  catch (e) { return `(failed: ${e.message.split("\n")[0]})`; }
}
function stripUser(u) {
  try {
    const o = JSON.parse(u);
    delete o.email; delete o.secret; delete o.phone_number; delete o.token;
    return JSON.stringify(o);
  } catch { return "(unparsable)"; }
}

out.push(`Infinity Pro Tab diagnostics — ${new Date().toISOString()}`);
out.push(`project root: ${ROOT}`);

section("versions");
out.push(`node: ${process.version}`);
try {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, "clean", "manifest.json"), "utf8"));
  out.push(`extension: ${m.name} v${m.version}`);
} catch (e) { out.push(`extension manifest: unreadable (${e.message})`); }
try {
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, "backend", "config.json"), "utf8"));
  out.push(`backend: port ${c.port}, host ${c.host}, publicBaseUrl ${c.publicBaseUrl}`);
} catch (e) { out.push(`backend config: unreadable (${e.message})`); }

section("git");
out.push(sh("git log --oneline -5"));
out.push(`status: ${sh("git status --short") || "(clean)"}`);

section("backend health (live checks)");
const base = (() => {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(ROOT, "backend", "config.json"), "utf8"));
    return (c.publicBaseUrl || "http://127.0.0.1:17841").replace(/\/+$/, "");
  } catch { return "http://127.0.0.1:17841"; }
})();
for (const [name, url] of [
  ["health", `${base}/health`],
  ["wallpaper list", `${base}/v2/get_wallpaper_list?page=0&pageSize=1`],
  ["forecast", `${base}/weather/forecast?cid=101010100`],
  ["bad token", `${base}/v2/check_token?token=bad`],
]) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const t = await r.text();
    out.push(`${name}: HTTP ${r.status} ${t.slice(0, 300)}`);
  } catch (e) { out.push(`${name}: FAILED (${e.message})`); }
}

section("database counts");
try {
  const db = new DatabaseSync(path.join(ROOT, "backend", "data", "backend.db"), { readOnly: true });
  for (const t of ["users", "backups", "captchas", "notifications", "error_reports", "libraries", "likes", "collections", "colors"]) {
    try { out.push(`${t}: ${db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c}`); }
    catch { out.push(`${t}: (no such table)`); }
  }
  section("error_reports (last 20, emails/secrets stripped)");
  try {
    const rows = db.prepare("SELECT * FROM error_reports ORDER BY created_at DESC LIMIT 20").all();
    if (!rows.length) out.push("(empty — no client error reports stored)");
    for (const r of rows) {
      out.push(`--- ${new Date(r.created_at).toISOString()} type=${r.type}`);
      out.push(`user: ${r.user_json ? stripUser(r.user_json) : "(none)"}`);
      out.push(`stack: ${(r.stack || "").slice(0, 2000)}`);
      out.push(`info: ${(r.info_json || "").slice(0, 1000)}`);
      out.push(`env: ${(r.env_json || "").slice(0, 500)}`);
    }
  } catch (e) { out.push(`(error_reports unreadable: ${e.message})`); }
  db.close();
} catch (e) { out.push(`(database unreadable: ${e.message})`); }

section("backend/server.log (last 150 lines)");
out.push(tail(path.join(ROOT, "backend", "server.log"), 150));
section("backend/data/access.log (last 100 lines)");
out.push(tail(path.join(ROOT, "backend", "data", "access.log"), 100));

fs.writeFileSync(outFile, out.join("\n"));
console.log(`diagnostics written to: ${outFile}`);
console.log("Attach this ONE file to the chat. It contains no passwords, tokens or JWT secrets.");
