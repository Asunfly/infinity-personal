#!/usr/bin/env node
/**
 * rename-account-core.mjs — rename confirmed locals in clean/22-26.js
 * (the five near-identical account-page cores: register/login/verify/
 * wallpaper-library/sync API layers + HTTP client + storage).
 *
 * Why the map is derived per file instead of hardcoded:
 * the five files are the same code minified with DIFFERENT local letters
 * (e.g. 26.js has C=getIcon, D=getUrlTitle, N=titleRegex, j=
 * getUrlInfoWithPermission, while 24.js has D=getIcon, N=getUrlTitle,
 * C=titleRegex, P=getUrlInfoWithPermission). A shared letter map would
 * rename the wrong bindings. Meanings are therefore anchored per file by
 * stable evidence — export keys (readable names), URL string literals,
 * webpack module ids in n(N) require calls, and structural markers —
 * and every resolution is asserted before any rename runs.
 *
 * Rules (see docs/reference/client-config.md):
 * - Only Babel scope.rename, never regex/sed. Only module-local bindings.
 * - NEVER rename: object property names, export-key strings in
 *   n.d(t,"X",...) calls, string literals, chrome.* API names, URLs.
 * - Only names whose meaning was confirmed by reading the code are
 *   renamed; unconfirmed names are left alone and listed at the end.
 * - Any failed assertion aborts with a non-zero exit BEFORE writing.
 *
 * Usage: node rename-account-core.mjs <path-to-clean/2N.js>
 */
import fs from "node:fs";
import * as parser from "@babel/parser";
import _traverse from "@babel/traverse";
import _generate from "@babel/generator";

const traverse = _traverse.default || _traverse;
const generate = _generate.default || _generate;

const file = process.argv[2];
if (!file) { console.error("usage: node rename-account-core.mjs <path-to-clean/2N.js>"); process.exit(2); }
const code = fs.readFileSync(file, "utf8");
const ast = parser.parse(code, { sourceType: "script" });

function fail(msg) { console.error(`ABORT ${file}: ${msg}`); process.exit(1); }

// ---------------------------------------------------------------------------
// factory discovery: module factories are FunctionExpressions that are direct
// elements of the webpack chunk's module array.
// ---------------------------------------------------------------------------
const factories = [];
traverse(ast, {
  FunctionExpression(path) {
    if (path.parent && path.parent.type === "ArrayExpression") factories.push(path);
  },
});
function factoryByMarker(marker, name) {
  const hits = factories.filter(p => code.slice(p.node.start, p.node.end).includes(marker));
  if (hits.length !== 1) fail(`${name}: marker ${JSON.stringify(marker)} matched ${hits.length} factories (want 1)`);
  return hits[0];
}

// --- per-factory rename bookkeeping ---------------------------------------
const renames = []; // {scope, oldName, newName, why}
const usedNewNames = new Map(); // scope -> Set(newName)
function planRename(scope, oldName, newName, why) {
  const binding = scope.getBinding(oldName);
  if (!binding) fail(`binding ${oldName} (-> ${newName}, ${why}) not found in its module scope`);
  if (scope.getBinding(newName)) fail(`new name ${newName} already bound in the same scope as ${oldName} (${why})`);
  const used = usedNewNames.get(scope) || new Set();
  if (used.has(newName)) fail(`duplicate new name ${newName} in one module scope (${why})`);
  used.add(newName); usedNewNames.set(scope, used);
  // shadowing check: no scope between a reference and the target scope may
  // bind the new name, or the reference would be captured after renaming.
  for (const ref of binding.referencePaths) {
    let s = ref.scope;
    while (s && s !== scope) {
      if (s.bindings[newName]) fail(`renaming ${oldName} -> ${newName} would be captured by inner binding ${newName} (${why})`);
      s = s.parent;
    }
  }
  renames.push({ scope, oldName, newName, why });
  return binding;
}
function planRenameOnce(scope, oldName, newName, why) {
  // Like planRename, but tolerates the binding already being planned under
  // the same new name (e.g. a helper that is also a namespace export).
  const existing = renames.find(r => r.scope === scope && r.oldName === oldName);
  if (existing) {
    if (existing.newName !== newName) fail(`conflicting planned renames for ${oldName}: ${existing.newName} vs ${newName} (${why})`);
    return;
  }
  planRename(scope, oldName, newName, why);
}
function applyRenames() {
  for (const r of renames) {
    r.scope.rename(r.oldName, r.newName);
    console.log(`  ${r.oldName} -> ${r.newName} (${r.why})`);
  }
}
function unrenamedReport(scope, label) {
  const renamed = new Set(renames.filter(r => r.scope === scope).map(r => r.oldName));
  const left = Object.keys(scope.bindings).filter(b => !["t", "e", "n"].includes(b) && !renamed.has(b));
  console.log(`  [${label}] intentionally left: ${left.join(", ") || "(none)"}`);
}

// --- generic resolvers ------------------------------------------------------
// Factory params are (t, e, n): t=module, e=exports, n=require.
function factoryParams(factoryPath) {
  const [t, e, n] = factoryPath.node.params.map(p => p.name);
  return { moduleParam: t, exportsParam: e, requireParam: n };
}
// Map of export-key -> local name, from top-level n.d(e, "key", () => local).
function exportKeyMap(factoryPath) {
  const { exportsParam, requireParam } = factoryParams(factoryPath);
  const map = new Map();
  factoryPath.traverse({
    CallExpression(p) {
      const c = p.node.callee;
      if (c.type !== "MemberExpression" || c.computed) return;
      if (c.object.name !== requireParam || c.property.name !== "d") return;
      const a = p.node.arguments;
      if (a.length < 3 || a[0].type !== "Identifier" || a[0].name !== exportsParam) return;
      if (a[1].type !== "StringLiteral") return;
      const getter = a[2];
      if (!getter || getter.type !== "FunctionExpression") return;
      const body = getter.body.body;
      if (body.length !== 1 || body[0].type !== "ReturnStatement") return;
      const ret = body[0].argument;
      if (!ret || ret.type !== "Identifier") return;
      if (map.has(a[1].value) && map.get(a[1].value) !== ret.name) fail(`export key ${a[1].value} maps to two locals`);
      map.set(a[1].value, ret.name);
    },
  });
  return map;
}
// Namespace objects: n.d(X, "readableName", () => local) grouped by X (X != e).
function namespaceMap(factoryPath) {
  const { exportsParam, requireParam } = factoryParams(factoryPath);
  const map = new Map(); // nsLocal -> Map(exportedName -> local)
  factoryPath.traverse({
    CallExpression(p) {
      const c = p.node.callee;
      if (c.type !== "MemberExpression" || c.computed) return;
      if (c.object.name !== requireParam || c.property.name !== "d") return;
      const a = p.node.arguments;
      if (a.length < 3 || a[0].type !== "Identifier" || a[0].name === exportsParam) return;
      if (a[1].type !== "StringLiteral") return;
      const getter = a[2];
      if (!getter || getter.type !== "FunctionExpression") return;
      const body = getter.body.body;
      if (body.length !== 1 || body[0].type !== "ReturnStatement") return;
      const ret = body[0].argument;
      if (!ret || ret.type !== "Identifier") return;
      if (!map.has(a[0].name)) map.set(a[0].name, new Map());
      map.get(a[0].name).set(a[1].value, ret.name);
    },
  });
  return map;
}
// Top-level declarators of the factory body: [{declPath, name, init}].
function topDeclarators(factoryPath) {
  const out = [];
  for (const st of factoryPath.get("body.body")) {
    if (st.isVariableDeclaration()) {
      for (const d of st.get("declarations")) {
        if (d.node.id.type === "Identifier") out.push({ declPath: d, name: d.node.id.name, init: d.node.init });
      }
    }
  }
  return out;
}
// Local assigned `X = n(<id>)` at the factory top level.
function requireLocal(factoryPath, moduleId) {
  const { requireParam } = factoryParams(factoryPath);
  const hits = topDeclarators(factoryPath).filter(({ init }) =>
    init && init.type === "CallExpression" &&
    init.callee.type === "Identifier" && init.callee.name === requireParam &&
    init.arguments.length === 1 && init.arguments[0].type === "NumericLiteral" &&
    init.arguments[0].value === moduleId);
  if (hits.length !== 1) fail(`require n(${moduleId}) declarator: found ${hits.length} (want 1)`);
  return hits[0].name;
}
// Local assigned `X = n.n(<wrappedLocal>)` at the factory top level.
function interopLocal(factoryPath, wrappedLocal) {
  const { requireParam } = factoryParams(factoryPath);
  const hits = topDeclarators(factoryPath).filter(({ init }) =>
    init && init.type === "CallExpression" &&
    init.callee.type === "MemberExpression" &&
    init.callee.object.name === requireParam && init.callee.property.name === "n" &&
    init.arguments.length === 1 && init.arguments[0].type === "Identifier" &&
    init.arguments[0].name === wrappedLocal);
  if (hits.length !== 1) fail(`interop n.n(${wrappedLocal}) declarator: found ${hits.length} (want 1)`);
  return hits[0].name;
}
// Source text of a node.
const srcOf = (node) => code.slice(node.start, node.end);

// ===========================================================================
// 1. Config module (copy of module 0; same export keys as 5.js, different
//    local letters per file — resolved via export keys + value checks).
// ===========================================================================
{
  const factory = factoryByMarker('"1783058950124"', "config module");
  const scope = factory.scope;
  const keys = exportKeyMap(factory);
  // key -> [newName, valueCheck] ; valueCheck runs on the initializer source.
  const KEY_MEANINGS = new Map([
    ["t", ["isNoWindow", s => s.includes("typeof window")]],
    ["q", ["isProduction", s => s.trim() === "!0"]],
    ["s", ["isWebBuild", s => s.trim() === "!1"]],
    ["e", ["edition", s => s.includes('"pro"')]],
    ["c", ["browserName", s => s.includes('"chrome"')]],
    ["z", ["extensionVersion", s => /^"\d+\.\d+\.\d+"/.test(s.trim())]],
    ["d", ["buildId", s => s.includes('"1783058950124"')]],
    ["o", ["isMac", s => s.includes("navigator.platform")]],
    ["v", ["tutorialCdnHost", s => s.includes("jiaocheng.inftab.com") || (s.match(/""/g) || []).length >= 2]],
    ["a", ["iconCdnBase", s => s.includes("infinityicon") || s.includes("cdn/icon")]],
    ["y", ["apiBaseV2", s => s.includes("/v2")]],
    ["w", ["apiBase", s => s.includes("api.inftab.com") || s.includes("17841") || s.includes(" ? ")]],
    ["u", ["privacyUrl", s => s.includes("privacy") || s.includes("about:blank")]],
    ["x", ["legacyApiBase", s => s.includes("infinity-api") || s.includes("/inf")]],
    ["B", ["siteOrigin", s => s.includes("inftab.com") || s.includes("location.origin")]],
    ["A", ["weatherApiBase", s => s.includes("weatheroffer") || s.includes("/weather")]],
    ["f", ["gmailUrl", s => s.includes("mail.google.com")]],
    ["b", ["baiduSuggestUrl", s => s.includes("suggestion.baidu.com")]],
    ["g", ["googleUrl", s => s.includes("google.com")]],
    ["G", ["hasAbpExtension", s => s.includes("abp")]],
    ["F", ["formatLocale", s => s.includes("toLowerCase") && s.includes("toUpperCase")]],
    ["C", ["environment", s => s.includes("get lang")]],
  ]);
  const declByName = new Map(topDeclarators(factory).map(d => [d.name, d]));
  // Source text used for value checks: a declarator's initializer, or a
  // function/class declaration's own source (formatLocale is a function).
  const srcByName = (name) => {
    const decl = declByName.get(name);
    if (decl && decl.init) return srcOf(decl.init);
    for (const st of factory.get("body.body")) {
      if ((st.isFunctionDeclaration() || st.isClassDeclaration()) && st.node.id && st.node.id.name === name) {
        return srcOf(st.node);
      }
    }
    return null;
  };
  for (const [key, [newName, check]] of KEY_MEANINGS) {
    const local = keys.get(key);
    if (!local) fail(`config: export key ${JSON.stringify(key)} not found`);
    const src = srcByName(local);
    if (src === null) fail(`config: no source for ${local} (key ${key})`);
    if (!check(src)) fail(`config: value check failed for ${local} -> ${newName} (key ${key}): ${src.slice(0, 80)}`);
    planRename(scope, local, newName, `config export ${JSON.stringify(key)}`);
  }
  // Module-private helpers, resolved structurally:
  // - supportedLocales: the const array containing "zh-CN".
  // - resolveLocale: the function called in environment.lang's getter with
  //   (navigator.language || "en-us").
  // - formatLocale: the function resolveLocale calls with (str, "-").
  // - detectBrowser: the function whose body defines the "broswer" property.
  const envLocal = keys.get("C");
  const envDecl = declByName.get(envLocal);
  let resolveLocal = null;
  factory.traverse({
    ObjectMethod(p) {
      if (p.node.key.name !== "lang") return;
      p.traverse({
        CallExpression(q) {
          if (q.node.callee.type === "Identifier" && q.node.arguments.length >= 1) {
            const first = q.node.arguments[0];
            if (first.type === "LogicalExpression" && srcOf(first).includes("navigator.language")) resolveLocal = q.node.callee.name;
          }
        },
      });
    },
  });
  if (!resolveLocal) fail("config: resolveLocale not found via environment.lang getter");
  planRename(scope, resolveLocal, "resolveLocale", "called by environment.lang with navigator.language");
  // formatLocale: called inside resolveLocale with ("-", ...) second arg "-".
  let formatLocal = null;
  {
    const rScope = scope.getBinding(resolveLocal);
    if (!rScope) fail("config: resolveLocale binding missing");
    const fnPath = rScope.path;
    fnPath.traverse({
      CallExpression(q) {
        if (q.node.arguments.length === 2 && q.node.arguments[1].type === "StringLiteral" && q.node.arguments[1].value === "-" &&
            q.node.callee.type === "Identifier") formatLocal = q.node.callee.name;
      },
    });
  }
  if (!formatLocal) fail("config: formatLocale not found inside resolveLocale");
  // The export loop above already renamed it via key "F"; skip if so.
  const alreadyPlanned = renames.find(r => r.scope === scope && r.oldName === formatLocal);
  if (alreadyPlanned) {
    if (alreadyPlanned.newName !== "formatLocale") fail(`config: formatLocale resolved to ${formatLocal} but export loop renamed it to ${alreadyPlanned.newName}`);
  } else {
    planRename(scope, formatLocal, "formatLocale", "called by resolveLocale with (str, '-') + toLowerCase/toUpperCase");
  }
  // supportedLocales: array literal containing "zh-CN".
  const localeArr = topDeclarators(factory).filter(({ init }) =>
    init && init.type === "ArrayExpression" &&
    init.elements.some(e => e && e.type === "StringLiteral" && e.value === "zh-CN"));
  if (localeArr.length !== 1) fail(`config: locale array declarator: found ${localeArr.length} (want 1)`);
  planRename(scope, localeArr[0].name, "supportedLocales", "array literal containing zh-CN");
  // detectBrowser: top-level function whose body contains the "broswer" key.
  let detectLocal = null;
  for (const st of factory.get("body.body")) {
    if (st.isFunctionDeclaration() && code.slice(st.node.start, st.node.end).includes("broswer")) detectLocal = st.node.id.name;
  }
  if (!detectLocal) fail("config: detectBrowser not found (no top-level function defining 'broswer')");
  planRename(scope, detectLocal, "detectBrowser", "UA sniffing returning {broswer, version}");
  console.log("== config module ==");
  unrenamedReport(scope, "config");
}

// ===========================================================================
// 2. HTTP client module (module 3): axios wrapper with token refresh.
// ===========================================================================
{
  const factory = factoryByMarker('"/refresh_token"', "HTTP client module");
  const scope = factory.scope;
  const cfg = requireLocal(factory, 0);
  const promiseReexport = requireLocal(factory, 5);
  const axiosModule = requireLocal(factory, 107);
  const runtimeCtx = requireLocal(factory, 50);
  const storageMod = requireLocal(factory, 13);
  const utilsMod = requireLocal(factory, 24);
  const promiseNs = interopLocal(factory, promiseReexport);
  const axiosNs = interopLocal(factory, axiosModule);
  planRename(scope, cfg, "config", "n(0)");
  planRename(scope, promiseReexport, "promiseReexport", "n(5) re-exports core-js Promise");
  planRename(scope, axiosModule, "axiosModule", "n(107)");
  planRename(scope, runtimeCtx, "runtimeContext", "n(50): background vs serviceworker context");
  planRename(scope, storageMod, "storageModule", "n(13)");
  planRename(scope, utilsMod, "utilsModule", "n(24): parseJwt/getTimestamp");
  planRename(scope, promiseNs, "promiseNs", "n.n(promiseReexport): .a is Promise");
  planRename(scope, axiosNs, "axiosNs", "n.n(axiosModule): .a is axios");
  // exports: "a" -> request fn, "b" -> cancel fn.
  const keys = exportKeyMap(factory);
  if (!keys.get("a") || !keys.get("b")) fail("http client: exports a/b not found");
  planRename(scope, keys.get("a"), "request", 'module export "a": wrapped axios call with _auth/_proxy/_single');
  planRename(scope, keys.get("b"), "cancelSingleRequest", 'module export "b": cancels a _single request');
  // refresh function: the function containing "/refresh_token".
  let refreshFn = null;
  for (const st of factory.get("body.body")) {
    if ((st.isVariableDeclaration() || st.isFunctionDeclaration()) && code.slice(st.node.start, st.node.end).includes("/refresh_token")) {
      if (st.isVariableDeclaration()) {
        for (const d of st.get("declarations")) {
          if (code.slice(d.node.start, d.node.end).includes("/refresh_token")) refreshFn = d.node.id.name;
        }
      } else refreshFn = st.node.id.name;
    }
  }
  if (!refreshFn) fail("http client: refreshAccessToken not found");
  planRename(scope, refreshFn, "refreshAccessToken", "POSTs /refresh_token, resolves queued waiters");
  // axios instances by timeout: 3e4 (refresh) vs 6e4 (main). (Object.create
  // is excluded by requiring the <axiosNs>.a.create shape.)
  const axiosInstances = topDeclarators(factory).filter(({ init }) =>
    init && init.type === "CallExpression" &&
    init.callee.type === "MemberExpression" && init.callee.property.name === "create" &&
    init.callee.object.type === "MemberExpression" && init.callee.object.property.name === "a");
  if (axiosInstances.length !== 2) fail(`http client: axios .create declarators: found ${axiosInstances.length} (want 2)`);
  for (const { name, init } of axiosInstances) {
    const argSrc = srcOf(init.arguments[0] || {});
    if (argSrc.includes("3e4")) planRename(scope, name, "refreshAxiosClient", "axios instance, timeout 30s, used only for /refresh_token");
    else if (argSrc.includes("6e4")) planRename(scope, name, "axiosClient", "axios instance, timeout 60s, main transport");
    else fail(`http client: axios .create with unexpected timeout: ${argSrc.slice(0, 60)}`);
  }
  // isRefreshingToken: the sole `let X = !1` in the module.
  const lets = [];
  for (const st of factory.get("body.body")) {
    if (st.isVariableDeclaration() && st.node.kind === "let") {
      for (const d of st.get("declarations")) lets.push(d.node.id.name);
    }
  }
  if (lets.length !== 1) fail(`http client: let-declarators: found ${lets.length} (want 1)`);
  planRename(scope, lets[0], "isRefreshingToken", "sole let flag, guards concurrent refresh");
  // pendingRefreshWaiters: the sole empty-array initializer.
  const emptyArrs = topDeclarators(factory).filter(({ init }) => init && init.type === "ArrayExpression" && init.elements.length === 0);
  if (emptyArrs.length !== 1) fail(`http client: empty-array declarators: found ${emptyArrs.length} (want 1)`);
  planRename(scope, emptyArrs[0].name, "pendingRefreshWaiters", "queued {resolve,reject} while refreshing");
  // singleRequestCancels: Object.create(null).
  const nullProtos = topDeclarators(factory).filter(({ init }) => init && srcOf(init).includes("Object.create(null)"));
  if (nullProtos.length !== 1) fail(`http client: Object.create(null) declarators: found ${nullProtos.length} (want 1)`);
  planRename(scope, nullProtos[0].name, "singleRequestCancels", "cancel fns keyed by _single request id");
  // proxyExcludedKeys: array ["params","data","_auth"].
  const excl = topDeclarators(factory).filter(({ init }) =>
    init && init.type === "ArrayExpression" &&
    init.elements.map(e => e && e.value).join(",") === "params,data,_auth");
  if (excl.length !== 1) fail(`http client: ["params","data","_auth"] declarator: found ${excl.length} (want 1)`);
  planRename(scope, excl[0].name, "proxyExcludedKeys", "keys kept out of the slave:fetch mapping");
  // axiosCancelToken: init is <axiosNs>.a.CancelToken.
  const ct = topDeclarators(factory).filter(({ init }) =>
    init && init.type === "MemberExpression" && init.property.name === "CancelToken");
  if (ct.length !== 1) fail(`http client: CancelToken declarator: found ${ct.length} (want 1)`);
  planRename(scope, ct[0].name, "axiosCancelToken", "axios CancelToken constructor");
  // proxyFetchViaSlave: the function containing "slave:fetch".
  let slaveFn = null;
  for (const st of factory.get("body.body")) {
    if (st.isVariableDeclaration()) {
      for (const d of st.get("declarations")) {
        if (code.slice(d.node.start, d.node.end).includes("slave:fetch")) slaveFn = d.node.id.name;
      }
    }
  }
  if (!slaveFn) fail("http client: proxyFetchViaSlave not found");
  planRename(scope, slaveFn, "proxyFetchViaSlave", "posts slave:fetch to the service worker");
  console.log("== HTTP client module ==");
  unrenamedReport(scope, "http client");
}

// ===========================================================================
// 3. API module (the main account API layer: weather/search/icon/user/
//    diagnostics/sync namespaces + helpers).
// ===========================================================================
{
  const factory = factoryByMarker('"/user/register"', "API module");
  const scope = factory.scope;
  const ns = namespaceMap(factory);
  // Identify each namespace object by the readable names it exports.
  const NS_IDENTITY = [
    [["getLocalCity", "getForecastWeather", "getCityList"], "weatherApi"],
    [["getSearchSuggest", "getEnginesList"], "searchApi"],
    [["getIcon", "getUrlInfoWithPermission", "getUrlIcon", "getFetchiconUrls", "getLogoList"], "iconApi"],
    [["register", "login", "getUserProfile"], "userApi"],
    [["getRepairConcat", "postErrorCollect", "sendLog"], "diagnosticsApi"],
    [["getSyncList", "getSyncDetail", "autoBackup", "manualBackup", "getV2DataFromV1"], "syncApi"],
  ];
  const seenNs = new Set();
  const nsFnMaps = {}; // newName -> Map(exportedName -> old local)
  for (const [members, newName] of NS_IDENTITY) {
    const hits = [...ns.entries()].filter(([, m]) => members.every(x => m.has(x)));
    if (hits.length !== 1) fail(`API: namespace ${newName} (${members.join(",")}): found ${hits.length} candidates (want 1)`);
    const [nsLocal, fnMap] = hits[0];
    if (seenNs.has(nsLocal)) fail(`API: namespace local ${nsLocal} matched twice`);
    seenNs.add(nsLocal);
    nsFnMaps[newName] = fnMap;
    planRename(scope, nsLocal, newName, `namespace exporting ${members.join(", ")}`);
    for (const [exportedName, local] of fnMap) {
      planRename(scope, local, exportedName, `exported as ${exportedName} from ${newName}`);
    }
  }
  // Imports, by webpack module id.
  const cfg = requireLocal(factory, 0);
  const http = requireLocal(factory, 3);
  const utilsMod = requireLocal(factory, 24);
  const md5Mod = requireLocal(factory, 82);
  const jsonpMod = requireLocal(factory, 306);
  const storageMod = requireLocal(factory, 13);
  const promiseMod = requireLocal(factory, 5);
  const wallpaperMod = requireLocal(factory, 165);
  const uploadMod = requireLocal(factory, 316);
  planRename(scope, cfg, "config", "n(0)");
  planRename(scope, http, "httpClient", "n(3): .a is the wrapped request fn");
  planRename(scope, utilsMod, "utilsModule", "n(24): parseJwt/getTimestamp/requestFirefoxThrottle/fmtTime");
  planRename(scope, md5Mod, "md5Module", "n(82): MD5 implementation");
  planRename(scope, interopLocal(factory, md5Mod), "getMd5", "n.n(md5Module): called as getMd5()(str)");
  planRename(scope, jsonpMod, "jsonpAdapterModule", "n(306): axiosJsonpCallback script-tag adapter");
  planRename(scope, interopLocal(factory, jsonpMod), "jsonpAdapterNs", "n.n(jsonpAdapterModule): .a is the adapter fn");
  planRename(scope, storageMod, "storageModule", "n(13): .l is the user store");
  planRename(scope, promiseMod, "promiseModule", "n(5) re-exports core-js Promise");
  planRename(scope, interopLocal(factory, promiseMod), "promiseNs", "n.n(promiseModule): .a is Promise");
  planRename(scope, wallpaperMod, "wallpaperApiModule", "n(165): re-exported as module export 'g'");
  planRename(scope, uploadMod, "uploadFileModule", "n(316): re-exported as module export 'e'");
  // Helpers (not exported by readable name) — structural anchors.
  const cfgLocal = cfg;
  const decls = topDeclarators(factory);
  const findDecl = (pred, what) => {
    const hits = decls.filter(pred);
    if (hits.length !== 1) fail(`API: ${what}: found ${hits.length} (want 1)`);
    return hits[0];
  };
  // currentLang: `const X = config.C.lang`
  planRenameOnce(scope, findDecl(d => d.init && d.init.type === "MemberExpression" &&
    d.init.object.type === "MemberExpression" &&
    d.init.object.object.name === cfgLocal && d.init.object.property.name === "C" &&
    d.init.property.name === "lang", "currentLang").name,
    "currentLang", "const X = config.C.lang");
  // getUrlTitle: the function containing "/icon/title".
  planRenameOnce(scope, findDecl(d => code.slice(d.declPath.node.start, d.declPath.node.end).includes("/icon/title"), "getUrlTitle").name,
    "getUrlTitle", "GETs /icon/title?url=");
  // titleRegex: the regex literal containing "<title".
  planRenameOnce(scope, findDecl(d => d.init && d.init.type === "RegExpLiteral" && d.init.pattern.includes("<title"), "titleRegex").name,
    "titleRegex", "/<title[^>]*>\\s*(.*)\\s*<\\/title>/");
  // getUrlInfoWithPermission: the function containing "hasAllUrlPermission".
  planRenameOnce(scope, findDecl(d => code.slice(d.declPath.node.start, d.declPath.node.end).includes("hasAllUrlPermission"), "getUrlInfoWithPermission").name,
    "getUrlInfoWithPermission", "races /icon/title vs page fetch when __INFINITY__ has all-url permission");
  // rankIconUrlsBySize: the function containing "new Image()".
  const rankLocal = findDecl(d => code.slice(d.declPath.node.start, d.declPath.node.end).includes("new Image()"), "rankIconUrlsBySize").name;
  planRenameOnce(scope, rankLocal, "rankIconUrlsBySize", "loads candidate icon URLs, buckets by size, resolves best-first");
  // orderByReference: the callee invoked 3x with first arg `t` inside rankIconUrlsBySize.
  {
    const binding = scope.getBinding(rankLocal);
    if (!binding) fail("API: rankIconUrlsBySize binding missing");
    const counts = new Map();
    binding.path.traverse({
      CallExpression(q) {
        if (q.node.callee.type === "Identifier" && q.node.arguments.length >= 1 &&
            q.node.arguments[0].type === "Identifier" && q.node.arguments[0].name === "t") {
          counts.set(q.node.callee.name, (counts.get(q.node.callee.name) || 0) + 1);
        }
      },
    });
    const triple = [...counts.entries()].filter(([, c]) => c === 3);
    if (triple.length !== 1) fail(`API: orderByReference callee (3x with first arg t): found ${JSON.stringify([...counts.entries()])}`);
    planRenameOnce(scope, triple[0][0], "orderByReference", "reorders icon URL list to match a reference order");
  }
  // iconFileRegex: the regex literal containing "ico".
  planRenameOnce(scope, findDecl(d => d.init && d.init.type === "RegExpLiteral" && d.init.pattern.includes("ico"), "iconFileRegex").name,
    "iconFileRegex", "/\\.(ico|png|jpg|jpeg|svg|webp)$/");
  // jsonpGet: init calls <utils>.a.getLastReqValue(...).
  planRenameOnce(scope, findDecl(d => d.init && d.init.type === "CallExpression" &&
    d.init.callee.type === "MemberExpression" && d.init.callee.property.name === "getLastReqValue", "jsonpGet").name,
    "jsonpGet", "throttled JSONP caller used for search suggestions");
  // Search-suggest functions: the four single-arg calls inside getSearchSuggest
  // (old local from the search namespace map — renames are only planned, not
  // applied yet, so the binding is still under its old name).
  {
    const suggestOld = nsFnMaps.searchApi.get("getSearchSuggest");
    const suggestBinding = scope.getBinding(suggestOld);
    if (!suggestBinding) fail("API: getSearchSuggest binding missing");
    const callees = [];
    suggestBinding.path.traverse({
      CallExpression(q) {
        if (q.node.callee.type === "Identifier" && q.node.arguments.length === 1 &&
            q.node.arguments[0].type === "Identifier") callees.push(q.node.callee.name);
      },
    });
    if (callees.length !== 4) fail(`API: suggest callees in getSearchSuggest: found ${callees.length} (want 4): ${callees.join(",")}`);
    const [baiduJsonp, baiduGet, googleJsonp, googleGet] = callees;
    const srcByName = (name) => {
      const b = scope.getBinding(name);
      if (!b) fail(`API: suggest fn ${name} binding missing`);
      return code.slice(b.path.node.start, b.path.node.end);
    };
    if (!srcByName(baiduJsonp).includes("/su?ie=utf-8&p=3")) fail(`API: ${baiduJsonp} is not the Baidu JSONP suggest fn`);
    if (!srcByName(baiduGet).includes("/su?p=3&ie=UTF-8&cb=")) fail(`API: ${baiduGet} is not the Baidu GET suggest fn`);
    if (!srcByName(googleJsonp).includes("/complete/search?client=chrome") || !srcByName(googleJsonp).includes("callbackParamName")) fail(`API: ${googleJsonp} is not the Google JSONP suggest fn`);
    if (!srcByName(googleGet).includes("/complete/search?client=chrome") || !srcByName(googleGet).includes("_single")) fail(`API: ${googleGet} is not the Google GET suggest fn`);
    planRenameOnce(scope, baiduJsonp, "getBaiduSuggestJsonp", "Baidu suggest via JSONP (cb)");
    planRenameOnce(scope, baiduGet, "getBaiduSuggestGet", "Baidu suggest via GET, parses s:[...]");
    planRenameOnce(scope, googleJsonp, "getGoogleSuggestJsonp", "Google suggest via JSONP (jsonp)");
    planRenameOnce(scope, googleGet, "getGoogleSuggestGet", "Google suggest via GET, _single/_delay");
  }
  // toJsonBlob: the function containing "application/json;charset=utf-8".
  planRenameOnce(scope, findDecl(d => code.slice(d.declPath.node.start, d.declPath.node.end).includes("application/json;charset=utf-8"), "toJsonBlob").name,
    "toJsonBlob", "JSON.stringify -> Blob(application/json)");
  // formatBackupRecord: the function calling .fmtTime(.
  const fmtFn = findDecl(d => {
    let found = false;
    const node = d.declPath.node;
    const walk = (n) => {
      if (!n || typeof n !== "object" || found) return;
      if (n.type === "CallExpression" && n.callee && n.callee.type === "MemberExpression" && n.callee.property && n.callee.property.name === "fmtTime") found = true;
      for (const k of Object.keys(n)) {
        const v = n[k];
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object" && v.type) walk(v);
      }
    };
    walk(node);
    return found;
  }, "formatBackupRecord").name;
  planRenameOnce(scope, fmtFn, "formatBackupRecord", "formats {_id,_platform} -> {id,time,platform} via fmtTime");
  // groupBackupsByPlatform: the wrapper X in getSyncList's `X(list.map(formatBackupRecord))`.
  {
    const syncListOld = nsFnMaps.syncApi.get("getSyncList");
    const syncBinding = scope.getBinding(syncListOld);
    if (!syncBinding) fail("API: getSyncList binding missing");
    let groupLocal = null;
    syncBinding.path.traverse({
      CallExpression(q) {
        const args = q.node.arguments;
        if (q.node.callee.type === "Identifier" && args.length === 1 && args[0].type === "CallExpression" &&
            args[0].callee.type === "MemberExpression" && args[0].callee.property.name === "map" &&
            args[0].arguments.length === 1 && args[0].arguments[0].type === "Identifier" &&
            args[0].arguments[0].name === fmtFn) {
          groupLocal = q.node.callee.name;
        }
      },
    });
    if (!groupLocal) fail("API: groupBackupsByPlatform not found in getSyncList");
    planRenameOnce(scope, groupLocal, "groupBackupsByPlatform", "groups backup records by platform in getSyncList");
  }
  console.log("== API module ==");
  unrenamedReport(scope, "API");
}

// ===========================================================================
// 4. Storage module (module 13): the Store class + one store per localStorage
//    key, plus set/clear helpers.
// ===========================================================================
{
  const factory = factoryByMarker('"store-user"', "storage module");
  const scope = factory.scope;
  // config: `s = (n(7), n(0))` — SequenceExpression ending in n(0).
  const seqCfg = topDeclarators(factory).filter(({ init }) =>
    init && init.type === "SequenceExpression" &&
    init.expressions.length >= 1 &&
    init.expressions[init.expressions.length - 1].type === "CallExpression" &&
    init.expressions[init.expressions.length - 1].callee.name === "n" &&
    init.expressions[init.expressions.length - 1].arguments[0].value === 0);
  if (seqCfg.length !== 1) fail(`storage: config SequenceExpression declarator: found ${seqCfg.length} (want 1)`);
  planRename(scope, seqCfg[0].name, "config", "n(0) via (n(7), n(0))");
  const promiseReexport = requireLocal(factory, 5);
  const runtimeCtx = requireLocal(factory, 50);
  const idbModule = requireLocal(factory, 23);
  planRename(scope, promiseReexport, "promiseReexport", "n(5)");
  planRename(scope, interopLocal(factory, promiseReexport), "promiseNs", "n.n(promiseReexport): .a is Promise");
  planRename(scope, runtimeCtx, "runtimeContext", "n(50)");
  planRename(scope, idbModule, "idbModule", "n(23): IndexedDB wrapper");
  planRename(scope, interopLocal(factory, idbModule), "idbLib", "n.n(idbModule): .a has setItem/getItem/removeItem");
  // storeKeys: the IIFE `!function (t) { t.storeNote = "store-notes"; ... }(X || (X = {}))`.
  let storeKeys = null;
  factory.traverse({
    CallExpression(p) {
      if (p.node.callee.type !== "FunctionExpression") return;
      if (!code.slice(p.node.start, p.node.end).includes('"store-notes"')) return;
      const arg = p.node.arguments[0];
      if (!arg || arg.type !== "LogicalExpression" || arg.operator !== "||") return;
      if (arg.left.type === "Identifier") storeKeys = arg.left.name;
    },
  });
  if (!storeKeys) fail("storage: storeKeys not found via store-notes IIFE");
  planRename(scope, storeKeys, "storeKeys", "enum of localStorage keys (storeNote/storeUser/...)");
  // Store: the sole class declaration in the module.
  const classes = [];
  for (const st of factory.get("body.body")) {
    if (st.isClassDeclaration()) classes.push(st.node.id.name);
  }
  if (classes.length !== 1) fail(`storage: class declarations: found ${classes.length} (want 1)`);
  planRename(scope, classes[0], "Store", "the store class: create/read/update/delete + instanceKeyMapper");
  // writeStorage / removeStorage: functions containing the error log strings.
  const fnByString = (marker, what) => {
    const hits = [];
    for (const st of factory.get("body.body")) {
      if (st.isFunctionDeclaration() && code.slice(st.node.start, st.node.end).includes(marker)) hits.push(st.node.id.name);
    }
    if (hits.length !== 1) fail(`storage: ${what}: found ${hits.length} (want 1)`);
    return hits[0];
  };
  planRename(scope, fnByString("setStorage -> error", "writeStorage"), "writeStorage", "writes a key to idb/localstorage/storage.local");
  planRename(scope, fnByString("clearStorage -> error", "removeStorage"), "removeStorage", "removes a key from idb/localstorage/storage.local");
  // Stores: `X = new f(<storeKeys>.<storeX>, ...)` / `new class extends f {...}(<storeKeys>.<storeX>, ...)`.
  const STORE_NAMES = {
    storeNote: "noteStore", storeSearch: "searchStore", storeSetting: "settingStore",
    storeSite: "siteStore", storeSync: "syncStore", storeTodo: "todoStore",
    storeUser: "userStore", storeWallpaper: "wallpaperStore", storeWeather: "weatherStore",
    storeWallpaperAutoData: "wallpaperAutoDataStore", storeBookmarks: "bookmarkStore",
    storeGmail: "gmailStore", storePrivacy: "privacyStore", storeNotification: "notificationStore",
  };
  const seenStores = new Set();
  for (const { name, init } of topDeclarators(factory)) {
    if (!init || init.type !== "NewExpression" || !init.arguments.length) continue;
    const first = init.arguments[0];
    if (first.type !== "MemberExpression" || first.object.name !== storeKeys) continue;
    const key = first.property.name;
    const newName = STORE_NAMES[key];
    if (!newName) fail(`storage: unknown store key ${key} on ${name}`);
    if (seenStores.has(key)) fail(`storage: store key ${key} seen twice`);
    seenStores.add(key);
    planRename(scope, name, newName, `new Store(storeKeys.${key}, ...)`);
  }
  if (seenStores.size !== Object.keys(STORE_NAMES).length) {
    fail(`storage: resolved ${seenStores.size} stores, want ${Object.keys(STORE_NAMES).length}: missing ${Object.keys(STORE_NAMES).filter(k => !seenStores.has(k)).join(",")}`);
  }
  console.log("== storage module ==");
  unrenamedReport(scope, "storage");
}

// ===========================================================================
// 5. Wallpaper API module (module 165): all 26 functions exported by
//    readable name, plus config/http/image-constants imports.
// ===========================================================================
{
  const factory = factoryByMarker('"/get_user_wallpaper_library_items"', "wallpaper API module");
  const scope = factory.scope;
  const keys = exportKeyMap(factory);
  const EXPECTED = ["imgConfig", "getRandomWallpaper", "getBingWallpaper", "getWallpapers", "getWallpaperListByType",
    "likeWallpaper", "collectionWallpaper", "addCustomColor", "setCustomColorItems", "getCustomColor",
    "removeCustomColor", "uploadWallpaper", "getWallpapersById", "createWallpaperLibrary", "getUserWallpaperLibrary",
    "hasWallpaperLibrary", "getLikedWallpaper", "getCollectionWallpaper", "getWallpaperLibraryItems",
    "getUserWallpaperLibraryItemsById", "removeWallpaperLibraryItem", "removeWallpaperLibrary",
    "addImagesToLibrary", "renameWallpaperLibrary", "getNextWallpaper", "convertURL"];
  for (const name of EXPECTED) {
    const local = keys.get(name);
    if (!local) fail(`wallpaper: export ${name} not found`);
    planRename(scope, local, name, `exported as ${name}`);
  }
  const cfg = requireLocal(factory, 0);
  const http = requireLocal(factory, 3);
  const imgConsts = requireLocal(factory, 36);
  planRename(scope, cfg, "config", "n(0)");
  planRename(scope, http, "httpClient", "n(3): .a is the wrapped request fn");
  planRename(scope, imgConsts, "imageConstants", "n(36): webp format flag + default image");
  // Assert module 36 really is the image-constants module in this file.
  {
    let modArray = null;
    traverse(ast, {
      CallExpression(p) {
        if (modArray) return;
        const c = p.node.callee;
        if (c.type === "MemberExpression" && c.property.name === "push" &&
            p.node.arguments[0] && p.node.arguments[0].type === "ArrayExpression" &&
            p.node.arguments[0].elements.length === 2) {
          modArray = p.node.arguments[0].elements[1];
        }
      },
    });
    if (!modArray || modArray.type !== "ArrayExpression") fail("wallpaper: module array is not a plain ArrayExpression");
    const el36 = modArray.elements[36];
    if (!el36 || !code.slice(el36.start, el36.end).includes("format/webp/")) fail("wallpaper: module 36 does not contain 'format/webp/'");
  }
  // screenWidthPx: init contains "screen.width"; smallWidthPx: init has 203 * dpr.
  const widthDecls = topDeclarators(factory).filter(({ init }) => init && srcOf(init).includes("screen.width"));
  if (widthDecls.length !== 1) fail(`wallpaper: screen.width declarator: found ${widthDecls.length} (want 1)`);
  planRename(scope, widthDecls[0].name, "screenWidthPx", "Math.floor(screen.width * devicePixelRatio)");
  const smallDecls = topDeclarators(factory).filter(({ init }) => init && srcOf(init).includes("203") && srcOf(init).includes("devicePixelRatio"));
  if (smallDecls.length !== 1) fail(`wallpaper: 203*dpr declarator: found ${smallDecls.length} (want 1)`);
  planRename(scope, smallDecls[0].name, "smallWidthPx", "Math.floor(203 * devicePixelRatio)");
  console.log("== wallpaper API module ==");
  unrenamedReport(scope, "wallpaper");
}

// ===========================================================================
// Apply + write (only reached if every assertion above passed).
// ===========================================================================
console.log(`== applying ${renames.length} renames ==`);
applyRenames();
const out = generate(ast, { retainLines: true }).code;
fs.writeFileSync(file, out);
console.log(`renamed ${renames.length} locals in ${file}`);
