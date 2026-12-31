#!/usr/bin/env node
/**
 * audit-auth.mjs — which API calls does the upstream client make with the
 * session attached, and does the private backend agree?
 *
 * The upstream HTTP layer attaches the access token only when a call passes
 * `_auth: true`. Every other call goes out without a session, signed in or
 * not; when such a call is answered "token expired" (3010) the client
 * refreshes its tokens and repeats the call, again without a session. So
 * the set of `_auth` calls in the pristine bundles (original/) IS the
 * upstream login boundary, and an endpoint the client calls without `_auth`
 * has to be served without a session, or the feature behind it fails for
 * everyone (and a signed-out user is shown "please sign in again").
 *
 * This script
 *   1. parses the pristine bundles and lists every API call with its
 *      `_auth` flag,
 *   2. compares the anonymous ones with the backend's auth guard
 *      (backend/src/routes.js),
 *   3. compares the flags in the bundles we ship (rebuild/, web/) with the
 *      pristine ones, which lists every login requirement our own patches
 *      add or remove.
 *
 *   node scripts/audit-auth.mjs            # table + findings
 *   node scripts/audit-auth.mjs --summary  # findings only
 *   node scripts/audit-auth.mjs --json     # machine-readable
 *   --if-available                         # exit 0 with a notice when Babel is not installed
 *
 * Exit code 1 when the backend requires a login for a call the upstream
 * client makes anonymously, or when our build changes a session flag that
 * is not listed below as intended.
 * Needs the Babel packages of scripts/package.json (`npm install` there).
 * Background and the full record: docs/reference/login-audit.md.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* The backend's own test run has no dependencies; with --if-available this
 * check is skipped, loudly, where the parser is not installed. */
let parser;
let traverse;
try {
  parser = await import("@babel/parser");
  const t = await import("@babel/traverse");
  traverse = (t.default && t.default.default) || t.default || t;
} catch (e) {
  if (!process.argv.includes("--if-available") || e.code !== "ERR_MODULE_NOT_FOUND") throw e;
  console.log("audit-auth: SKIPPED, @babel/parser is not installed (run `npm install` in scripts/)");
  process.exit(0);
}
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const asJson = process.argv.includes("--json");
const summaryOnly = process.argv.includes("--summary");

/* config-module export keys -> where the private backend serves that base */
const BASES = { y: "/v2", w: "", x: "/inf", A: "/weather" };
const METHODS = new Set(["get", "post", "put", "patch", "delete", "jsonp"]);
const SKIP_DIRS = new Set(["chatai", "vendor", "_locales"]); // AI chat is removed from this project

/* API wrappers that exist upstream but that nothing calls. Each entry is
 * re-checked below: the export name must occur once per bundle (its own
 * declaration), so a caller in a newer upstream release brings the
 * endpoint back into the comparison. */
const UNUSED_WRAPPERS = [{ url: "/v2/upload_wallpaper", exportName: "uploadWallpaper" }];

/* Session flags this build changes on purpose. The backend has to serve
 * these both ways, and each needs a reason that still holds. */
const INTENDED_CHANGES = {
  "GET /v2/upload/token":
    "signed in, the client sends its session so the image lands in the account; signed out, the " +
    "extension asks again without one and names itself (uploadToken in private-sites.js)",
};

function listJs(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) out.push(...listJs(full));
    } else if (ent.name.endsWith(".js")) out.push(full);
  }
  return out;
}

/** "X.y + '/path' + more" or `${X.y}/path${more}` -> { base: "y", path: "/path", dynamic: bool } */
function readUrl(node) {
  if (node.type === "TemplateLiteral") {
    const first = node.expressions[0];
    if (!first || node.quasis[0].value.cooked !== "" || first.type !== "MemberExpression" || first.computed ||
      first.property.type !== "Identifier" || !(first.property.name in BASES)) return null;
    const rest = node.quasis[1].value.cooked;
    if (!rest || !rest.startsWith("/")) return null;
    return { base: first.property.name, path: rest, dynamic: node.expressions.length > 1 };
  }
  const parts = [];
  (function flat(n) {
    if (n.type === "BinaryExpression" && n.operator === "+") { flat(n.left); flat(n.right); } else parts.push(n);
  })(node);
  const first = parts[0];
  if (!first || first.type !== "MemberExpression" || first.computed || first.property.type !== "Identifier") return null;
  const base = first.property.name;
  if (!(base in BASES)) return null;
  const lit = parts[1];
  if (!lit) return null;
  let p = null;
  if (lit.type === "StringLiteral") p = lit.value;
  else if (lit.type === "TemplateLiteral" && lit.quasis.length) p = lit.quasis[0].value.cooked;
  if (!p || !p.startsWith("/")) return null;
  return { base, path: p, dynamic: parts.length > 2 || (lit.type === "TemplateLiteral" && lit.expressions.length > 0) };
}
function flag(obj, name) {
  if (!obj || obj.type !== "ObjectExpression") return false;
  return obj.properties.some((pr) => pr.type === "ObjectProperty" && !pr.computed &&
    ((pr.key.type === "Identifier" && pr.key.name === name) || (pr.key.type === "StringLiteral" && pr.key.value === name)) &&
    ((pr.value.type === "UnaryExpression" && pr.value.operator === "!" && pr.value.argument.type === "NumericLiteral" && pr.value.argument.value === 0) ||
      (pr.value.type === "BooleanLiteral" && pr.value.value === true)));
}

/** Every API call under `dir`, merged per method + URL. */
function scan(dir, label) {
  const calls = new Map();
  for (const file of listJs(dir)) {
    const code = fs.readFileSync(file, "utf8");
    if (!/\/(v2\/|sync\/|upload\/)|\.y\+"/.test(code)) continue;
    let ast;
    try { ast = parser.parse(code, { sourceType: "unambiguous", errorRecovery: true }); } catch (e) { continue; }
    traverse(ast, {
      CallExpression(p) {
        const { callee, arguments: args } = p.node;
        if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") return;
        const method = callee.property.name;
        if (!METHODS.has(method) || !args.length) return;
        const url = readUrl(args[0]);
        if (!url) return;
        const opts = args[2];
        const key = `${method.toUpperCase()} ${BASES[url.base]}${url.path}`;
        const rec = calls.get(key) || {
          method: method.toUpperCase(), url: BASES[url.base] + url.path, dynamic: url.dynamic,
          auth: new Set(), opaque: false, files: new Set(),
        };
        rec.auth.add(flag(opts, "_auth"));
        // an options argument we cannot read (a variable, a spread) is reported, not guessed
        rec.opaque = rec.opaque || (!!opts && opts.type !== "ObjectExpression");
        rec.files.add(`${label}/${path.relative(dir, file)}`);
        calls.set(key, rec);
      },
    });
  }
  return calls;
}
const flagOf = (rec) => (rec.auth.size === 2 ? "mixed" : (rec.auth.has(true) ? "auth" : "anonymous"));
function mergeInto(target, calls, tree) {
  for (const [key, c] of calls) {
    const m = target.get(key) || { method: c.method, url: c.url, dynamic: c.dynamic, auth: new Set(), opaque: false, files: new Set(), trees: new Set() };
    for (const a of c.auth) m.auth.add(a);
    for (const f of c.files) m.files.add(f);
    m.opaque = m.opaque || c.opaque;
    m.trees.add(tree);
    target.set(key, m);
  }
  return target;
}

/* ---- the backend's guard, read from its source ---------------------- */
const routes = fs.readFileSync(path.join(ROOT, "backend", "src", "routes.js"), "utf8");
const setBody = /const AUTH_PATHS = new Set\(\[([\s\S]*?)\]\);/.exec(routes);
if (!setBody) { console.error("AUTH_PATHS not found in backend/src/routes.js"); process.exit(2); }
const AUTH_PATHS = new Set([...setBody[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]));
const guard = /const needsAuth = ([\s\S]*?);\n/.exec(routes);
const AUTH_PREFIXES = guard ? [...guard[1].matchAll(/\/\^((?:\\\/|[\w-])+)\//g)].map((m) => m[1].replace(/\\\//g, "/")) : [];
function backendNeedsAuth(url) {
  return AUTH_PATHS.has(url) || AUTH_PREFIXES.some((pre) => url.startsWith(pre));
}

/* ---- 1 + 2: the upstream boundary against the backend ---------------- */
const pristine = { extension: scan(path.join(ROOT, "original", "wemark"), "wemark"), web: scan(path.join(ROOT, "original", "web"), "web") };
const merged = mergeInto(mergeInto(new Map(), pristine.extension, "extension"), pristine.web, "web");

/** True while nothing in the pristine bundles refers to the wrapper. */
function wrapperUnused(exportName) {
  let declared = 0;
  for (const tree of ["wemark", "web"]) {
    for (const file of listJs(path.join(ROOT, "original", tree))) {
      const n = fs.readFileSync(file, "utf8").split(exportName).length - 1;
      if (n > 1) return false;
      declared += n;
    }
  }
  return declared > 0;
}
const unused = new Map(UNUSED_WRAPPERS.filter((w) => wrapperUnused(w.exportName)).map((w) => [w.url, w.exportName]));

const rows = [...merged.values()].map((m) => ({
  method: m.method, url: m.url, dynamic: m.dynamic, client: flagOf(m),
  backend: backendNeedsAuth(m.url) ? "auth" : "anonymous",
  trees: [...m.trees].sort().join("+"), opaque: m.opaque, files: [...m.files].sort(),
  unused: unused.has(m.url) ? unused.get(m.url) : null,
})).sort((a, b) => a.url.localeCompare(b.url) || a.method.localeCompare(b.method));

const stricter = rows.filter((r) => r.client !== "auth" && r.backend === "auth");
const blocked = stricter.filter((r) => !r.unused);
const loose = rows.filter((r) => r.client === "auth" && r.backend === "anonymous");

/* ---- 3: what our own patches change ---------------------------------- */
const built = { extension: scan(path.join(ROOT, "rebuild"), "rebuild"), web: scan(path.join(ROOT, "web"), "web") };
const changed = [];
for (const tree of ["extension", "web"]) {
  for (const [key, ours] of built[tree]) {
    const theirs = pristine[tree].get(key);
    if (theirs && flagOf(theirs) !== flagOf(ours)) changed.push({ tree, method: ours.method, url: ours.url, upstream: flagOf(theirs), ours: flagOf(ours) });
  }
}
changed.sort((a, b) => a.url.localeCompare(b.url) || a.tree.localeCompare(b.tree));
for (const c of changed) c.intended = INTENDED_CHANGES[`${c.method} ${c.url}`] || null;
const unexpected = changed.filter((c) => !c.intended);
// An entry nothing matches any more is a leftover to remove.
const stale = Object.keys(INTENDED_CHANGES).filter((k) => !changed.some((c) => `${c.method} ${c.url}` === k));

if (asJson) {
  console.log(JSON.stringify({ rows, blocked: blocked.map((r) => r.url), unused: [...unused.keys()], loose: loose.map((r) => r.url), changed, stale }, null, 1));
} else {
  console.log(`${rows.length} API calls in the pristine bundles (extension + web)${summaryOnly ? "" : "\n"}`);
  if (!summaryOnly) console.log("client      backend     method  url");
  for (const r of summaryOnly ? [] : rows) {
    const mark = r.client !== "auth" && r.backend === "auth"
      ? (r.unused ? `  (backend stricter, but nothing upstream calls ${r.unused})` : "  <-- sent without a session, backend demands one")
      : (r.client === "auth" && r.backend === "anonymous" ? "  (backend does not check)" : "");
    console.log(`${r.client.padEnd(11)} ${r.backend.padEnd(11)} ${r.method.padEnd(7)} ${r.url}${r.dynamic ? "…" : ""}${r.opaque ? "  [options not literal]" : ""}${mark}`);
  }
  console.log(`${summaryOnly ? "" : "\n"}backend demands a session for a call upstream sends without one: ${blocked.length}`);
  for (const r of blocked) console.log(`  ${r.method} ${r.url}  (${r.files.slice(0, 2).join(", ")}${r.files.length > 2 ? ", …" : ""})`);
  console.log(`same, but the upstream wrapper has no caller: ${stricter.length - blocked.length}`);
  for (const r of stricter.filter((x) => x.unused)) console.log(`  ${r.method} ${r.url}  (${r.unused})`);
  console.log(`upstream sends the session but the backend does not require it: ${loose.length}`);
  for (const r of loose) console.log(`  ${r.method} ${r.url}`);
  console.log(`session flags our build changes: ${changed.length} (${unexpected.length} not listed as intended)`);
  for (const c of changed) {
    console.log(`  ${c.tree.padEnd(9)} ${c.method} ${c.url}: upstream ${c.upstream} -> this build ${c.ours}${c.intended ? "" : "  <-- not intended"}`);
  }
  for (const key of Object.keys(INTENDED_CHANGES)) console.log(`  intended: ${key} — ${INTENDED_CHANGES[key]}`);
  for (const key of stale) console.log(`  STALE: ${key} is listed as intended but the build no longer changes it`);
}
process.exit(blocked.length || unexpected.length || stale.length ? 1 : 0);
