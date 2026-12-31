#!/usr/bin/env node
/**
 * rename-stores.mjs — rename confirmed locals in the store/sync layer:
 * clean/40.js (central store registry), clean/28.js (storage abstraction),
 * clean/9.js and clean/33.js (slave message bridge).
 *
 * Method (same as scripts/rename-5js.mjs): Babel scope.rename() per module
 * factory scope, with an assertion that every expected binding exists.
 * Modules are located by their numeric key in the chunk's module map
 * (the object literal in the webpackJsonp push call), NOT by string
 * search, so the wrong scope can never be picked up.
 *
 * Hard rules (see docs/reference/client-config.md):
 * - Only LOCAL bindings are renamed (module imports, classes, functions,
 *   instances). NEVER renamed: object property names, export-key strings,
 *   string literals, chrome.* API names.
 * - Only names whose meaning was verified by reading the code (values,
 *   usage sites, and the defining module) are in the maps. Anything
 *   unconfirmed is left alone.
 * - No regex/sed renaming anywhere — scope.rename only.
 *
 * Usage: node rename-stores.mjs <path-to-clean/<file>.js>
 * Exits non-zero if any expected binding or module is missing.
 */
import fs from "node:fs";
import path from "node:path";
import * as parser from "@babel/parser";
import _traverse from "@babel/traverse";
import _generate from "@babel/generator";

const traverse = _traverse.default || _traverse;
const generate = _generate.default || _generate;

// module id -> Map(oldName -> newName), per file (basename)
const JOBS = {
  "40.js": {
    // module 601: central store registry (re-exports every store)
    601: new Map([
      ["n", "mobx"],               // module 2 = MobX (n.g=observable, n.b=action, n.f=configure)
      ["o", "localSyncModule"],    // module 309: LocalSync base class (o.a) + syncTabsStore (o.b)
      ["a", "pluginStoreModule"],  // module 431: exports pluginStore
      ["u", "userStoreModule"],    // module 429: exports userStore
      ["c", "settingStoreModule"], // module 430: c.b=settingStore, c.a=requestCalcSize
      ["l", "siteStoreModule"],    // module 612: l.a = siteStore
      ["s", "searchStoreModule"],  // module 613: s.a = searchStore
      ["i", "wallpaperStoreModule"], // module 609: i.a = wallpaperStore
      ["f", "todoStoreModule"],    // module 383: f.a = todoStore
      ["p", "noteStoreModule"],    // module 614: p.a = noteStore
      ["d", "weatherStoreModule"], // module 610: d.weatherStore
      ["y", "storageManagers"],   // module 13: StorageManager class + per-store instances (y.c=gmail, y.f=privacy)
      ["h", "syncStoreModule"],    // module 602: h.syncStore
      ["D", "__decorate"],         // TS __decorate helper (1st copy)
      ["S", "GmailStore"],         // class: unreadEmailCount + update()
      ["b", "gmailStore"],         // the GmailStore instance
      ["g", "__decorate2"],        // TS __decorate helper (2nd copy)
      ["w", "PrivacyStore"],       // class: userDate/collectData + agree/refuse
      ["v", "privacyStore"],       // the PrivacyStore instance
    ]),
  },
  "28.js": {
    // module 13: storage abstraction (3 backends: idb / localstorage / chrome.storage.local)
    13: new Map([
      ["n", "require"],            // webpack require (factory param)
      ["a", "promiseModule"],      // module 5 -> 267 -> 268 -> r.Promise (core-js Promise)
      ["o", "promiseInterop"],     // require.n(promiseModule); o.a = Promise
      ["i", "configModule"],       // module 0 (config); i.l / i.i gate localStorage-vs-idb + slave bridge
      ["s", "runtimeEnv"],         // module 50: s.a = isPage
      ["c", "localForageModule"],  // module 23 = localForage (IndexedDB wrapper)
      ["u", "localForage"],        // require.n(localForageModule); u.a.setItem/getItem/removeItem
      ["l", "offscreenStorage"],   // module 166: offscreen-doc localStorage bridge (l.a=get, l.c=remove, l.d=set)
      ["r", "storeKeys"],          // enum: storeNote="store-notes", storeUser="store-user", ...
      ["d", "setStorage"],         // async (key, value, type, raw) — write to one backend
      ["g", "removeStorage"],      // async (key, type) — remove from one backend
      ["f", "StorageManager"],     // base class: create/read/update/delete/deleteWithRetain/deleteForLogout
      ["p", "noteStorage"],        // new StorageManager(storeNote, "idb")
      ["m", "searchStorage"],      // subclass: mirrors writes to localstorage; logout retains "ignoreSuggest"
      ["h", "settingStorage"],     // subclass: logout retains "permission"
      ["w", "siteStorage"],        // subclass: mirrors writes to localstorage
      ["y", "syncStorage"],        // subclass: injectUserStore/injectSendTabsSync/updateSyncPipe
      ["b", "todoStorage"],        // new StorageManager(storeTodo, "idb")
      ["v", "userStorage"],        // new StorageManager(storeUser, localstorage-or-idb)
      ["E", "wallpaperStorage"],   // new StorageManager(storeWallpaper, "idb")
      ["k", "weatherStorage"],     // new StorageManager(storeWeather, "idb")
      ["S", "wallpaperAutoDataStorage"], // new StorageManager(storeWallpaperAutoData, "idb")
      ["x", "bookmarksStorage"],   // localstorage, keepWithLogout
      ["O", "gmailStorage"],       // localstorage, keepWithLogout
      ["C", "privacyStorage"],     // localstorage, keepWithLogout
      ["j", "notificationStorage"],// new StorageManager(storeNotification, "idb")
    ]),
    // module 36: wallpaper-cache helpers
    36: new Map([
      ["n", "require"],            // webpack require (factory param)
      ["r", "wallpaperCacheKey"],  // "store-wallpaper-cache"
      ["a", "base64ImageKey"],     // "infinity-image-base64"
      ["o", "safariVersionMatch"], // UA safari version regex match
      ["i", "webpFormatPrefix"],   // "format/webp/"
      ["s", "defaultWallpaperUrl"],// default find-a-photo image URL (already pointed at local backend)
      ["c", "buildWallpaperCacheUrl"], // () => cache URL with screen width + webp/interlace params
    ]),
    // module 51: icon/CDN URL helpers
    51: new Map([
      ["n", "require"],            // webpack require (factory param)
      ["r", "wallpaperCache"],     // module 36; r.f = safari flag decides URL params
      ["a", "httpUrlPattern"],     // /^http[s]?:\/\//
      ["o", "isHttpUrl"],          // (url) => http(s) test
      ["i", "resolveIconUrl"],     // (name, flag) => local CDN icon URL, optionally with image params
      ["s", "withImageParams"],    // (url) => append imageView2 quality/webp params
      ["c", "withBlurredThumbnail"], // (url) => append thumbnail/blur params
    ]),
    // module 807: image preloader + browser detection + idle preload tasks
    807: new Map([
      ["n", "require"],            // webpack require (factory param)
      ["r", "promiseModule"],      // module 5 -> Promise
      ["a", "promiseInterop"],     // require.n(promiseModule); a.a.all(...)
      ["o", "loadImage"],          // (url) => Promise<Image> (preloads one image)
      ["i", "storageManagers"],    // module 13: i.o/i.g/i.d/i.l.read() for preload lists
      ["s", "iconUrlHelpers"],     // module 51: s.a=resolveIconUrl, s.b=withImageParams
      ["c", "configModule"],       // module 0: c.G (hasAbpExtension), c.C.isZh / c.C.lang
      ["u", "browserInfo"],        // IIFE result {browser, system, isMobile, string}
      ["l", "browserName"],        // u.browser.name, adjusted for qq/sogou/360
      ["d", "defaultAssets"],      // module 162: d.g = default logo URL (avatar fallback)
      ["g", "preloadTasks"],       // array of idle preload jobs, drained via requestIdleCallback
    ]),
  },
  "9.js": {
    // module 161: slave message bridge (page side of the master/slave channel)
    161: new Map([
      ["s", "require"],            // webpack require (factory param)
      ["a", "promiseModule"],      // module 5 -> Promise
      ["n", "promiseInterop"],     // require.n(promiseModule); new n.a(...) = new Promise(...)
      ["i", "messageSchedulerModule"], // module 315: i.a = MessageScheduler class
      ["r", "runtimeEnv"],         // module 50: r.b=context, r.a=isPage, r.d=defaults, r.c=taskId gen
      ["c", "slave"],              // the slave instance (exported as "slave")
    ]),
    // module 315: message scheduler (task registry: listenTask / execTask)
    315: new Map([
      ["s", "require"],            // webpack require (factory param)
      ["a", "MessageScheduler"],   // class with _events Map, listenTask(), execTask()
    ]),
  },
  "33.js": {
    // module 161: slave message bridge (same code as 9.js, different local names)
    161: new Map([
      ["s", "require"],            // webpack require (factory param)
      ["n", "promiseModule"],      // module 5 -> Promise
      ["a", "promiseInterop"],     // require.n(promiseModule); new a.a(...) = new Promise(...)
      ["i", "messageSchedulerModule"], // module 315: i.a = MessageScheduler class
      ["r", "runtimeEnv"],         // module 50: r.b=context, r.a=isPage, r.d=defaults, r.c=taskId gen
      ["o", "slave"],              // the slave instance (exported as "slave")
    ]),
    // module 315: message scheduler
    315: new Map([
      ["s", "require"],            // webpack require (factory param)
      ["n", "MessageScheduler"],   // class with _events Map, listenTask(), execTask()
    ]),
    // module 50: runtime env + task defaults + taskId generator
    50: new Map([
      ["s", "require"],            // webpack require (factory param)
      ["n", "runtimeContext"],     // "serviceworker" (web build) or "background" (extension build)
      ["a", "isPage"],             // whether this context is a page that can receive messages
      ["i", "defaultTaskOptions"], // {timeout: 0, taskId: ""}
      ["r", "generateTaskId"],     // () => 16-char id from timestamp + random
    ]),
  },
};

const file = process.argv[2];
if (!file) { console.error("usage: node rename-stores.mjs <path-to-clean/<file>.js>"); process.exit(2); }
const base = path.basename(file);
const jobs = JOBS[base];
if (!jobs) { console.error(`no rename job for ${base}`); process.exit(2); }

const code = fs.readFileSync(file, "utf8");
const ast = parser.parse(code, { sourceType: "script" });

// Locate the chunk's module map: the object literal in the webpackJsonp
// push call: (window.webpackJsonp = ...).push([[chunkIds], {id: fn, ...}])
let moduleMap = null;
traverse(ast, {
  CallExpression(path) {
    const callee = path.node.callee;
    // .push([[chunkIds], {id: fn, ...}]) — one array argument, 2nd element is the module map
    if (
      callee.type === "MemberExpression" &&
      callee.property.type === "Identifier" &&
      callee.property.name === "push" &&
      path.node.arguments.length === 1 &&
      path.node.arguments[0].type === "ArrayExpression" &&
      path.node.arguments[0].elements[1] &&
      path.node.arguments[0].elements[1].type === "ObjectExpression"
    ) {
      moduleMap = path.get("arguments")[0].get("elements")[1];
    }
  },
});
if (!moduleMap) { console.error(`module map not found in ${file}`); process.exit(1); }

let total = 0;
for (const [moduleId, renames] of Object.entries(jobs)) {
  const prop = moduleMap.get("properties").find(
    (p) =>
      p.node.key.type === "NumericLiteral" &&
      p.node.key.value === Number(moduleId) &&
      p.node.value.type === "FunctionExpression"
  );
  if (!prop) { console.error(`module ${moduleId} not found in ${file}`); process.exit(1); }
  const scope = prop.get("value").scope;
  console.log(`module ${moduleId} (${file}):`);
  for (const [oldName, newName] of renames) {
    const binding = scope.getBinding(oldName);
    if (!binding) {
      console.error(`  binding ${oldName} not found in module ${moduleId} — aborting, file unchanged`);
      process.exit(1);
    }
    const refs = binding.referencePaths.length;
    scope.rename(oldName, newName);
    console.log(`  ${oldName} -> ${newName} (${refs} refs)`);
    total++;
  }
}

const out = generate(ast, { retainLines: true }).code;
fs.writeFileSync(file, out);
console.log(`renamed ${total} locals in ${file}`);
