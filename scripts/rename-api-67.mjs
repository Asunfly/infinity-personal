#!/usr/bin/env node
/**
 * rename-api-67.mjs — make the API layer (chunks 6 and 7) readable by
 * renaming minified locals to meaningful names.
 *
 * Scope: clean/6.js (i18n + sync stores) and clean/7.js (search-engine
 * config + API helpers + stores). Only LOCALS inside each webpack module
 * factory function are renamed, via Babel's scope.rename().
 *
 * Why this is safe, and what is NOT touched (same rules as rename-5js.mjs):
 * - Each module's locals live in ONE function scope, so scope.rename()
 *   updates every reference to that binding and nothing else.
 * - Object property names, export key strings (e.d(t,"X",...) and every
 *   `.a` / `.y` property access in other chunks) are the cross-file
 *   interface and are NEVER renamed. String literals, chrome.* API
 *   names and webpack runtime params (e/t/i) are never renamed.
 * - Only names whose meaning is verified from the value or usage are
 *   renamed. Unverified bindings (e.g. module 5's Promise interop `o`/`s`,
 *   module 162's flag `d`, module 36's `f.a`) are left alone.
 * - Modules are located by their numeric module id in the webpack push
 *   object, then sanity-checked against a marker string/method that must
 *   occur inside that module. If any module, marker or binding is
 *   missing the script exits non-zero WITHOUT writing the file.
 *
 * Usage: node rename-api-67.mjs <path-to-clean/6.js> [path-to-clean/7.js ...]
 * Exits non-zero if any expected module/marker/binding is missing.
 */
import fs from "node:fs";
import path from "node:path";
import * as parser from "@babel/parser";
import _traverse from "@babel/traverse";
import _generate from "@babel/generator";

const traverse = _traverse.default || _traverse;
const generate = _generate.default || _generate;

// module id -> { strings: [marker string literals], methods: [marker method names],
//                renames: [[old, new], ...] }
const TABLES = {
  "6.js": {
    106: { // i-message component
      strings: ["i-message"],
      methods: [],
      renames: [
        ["h", "IMessage"],
        ["d", "message"],
        ["p", "__decorate"],
        ["s", "lit"],
        ["o", "bubbleModule"],
      ],
    },
    161: { // slave: message bridge to service worker / background
      strings: ["master:bordcast-message"],
      methods: [],
      renames: [
        ["a", "slave"],
        ["n", "schedulerModule"],
        ["r", "runtimeContext"],
      ],
    },
    309: { // sync-store base class (initSyncStore, storageSync, ...)
      strings: ["storage key 重复"],
      methods: [],
      renames: [
        ["c", "SyncStoreBase"],
        ["l", "storageSync"],
        ["r", "syncStoreRegistry"],
        ["a", "registeredBackupFileKeys"],
        ["n", "__decorate"],
        ["o", "mobx"],
        ["s", "slaveModule"],
      ],
    },
    311: { // analytics (ga, sendPageView/Event/Status)
      strings: ["analytics-status-time"],
      methods: [],
      renames: [
        ["n", "analytics"],
        ["o", "config"],
        ["s", "apiModule"],
      ],
    },
    315: { // message scheduler (listenTask / execTask)
      strings: [],
      methods: ["listenTask", "execTask"],
      renames: [
        ["o", "MessageScheduler"],
      ],
    },
    334: { // iframe message types + iframe messenger (AI-chat related strings kept)
      strings: ["master:openIframeAi"],
      methods: [],
      renames: [
        ["o", "iframeMessageTypes"],
        ["s", "iframeMessenger"],
      ],
    },
    383: { // todoStore
      strings: ["todo_welcome"],
      methods: [],
      renames: [
        ["h", "defaultTodoList"],
        ["d", "TodoStore"],
        ["u", "todoStore"],
        ["g", "skippedInitialTodoSync"],
        ["p", "__decorate"],
        ["r", "syncStoreBase"],
        ["a", "utilsModule"],
        ["c", "storage"],
        ["l", "slaveModule"],
        ["o", "mobx"],
      ],
    },
    395: { // i-bubble toast component
      strings: ["i-bubble"],
      methods: [],
      renames: [
        ["f", "IBubble"],
        ["d", "__decorate"],
        ["u", "networkErrorIcon"],
        ["g", "errorIcon"],
        ["b", "successIcon"],
        ["m", "loadingIcon"],
        ["l", "bubbleStyles"],
        ["h", "assetUrls"],
        ["p", "utilsModule"],
        ["r", "userStoreModule"],
        ["a", "lit"],
        ["c", "mobx"],
        ["n", "litMobxBase"],
      ],
    },
    396: { // deferred-call cache + proxy factory
      strings: ["失败：重复注册"],
      methods: [],
      renames: [
        ["o", "DeferredCallCache"],
        ["n", "createDeferredProxy"],
      ],
    },
    398: { // notification permission request
      strings: ["notifications"],
      methods: [],
      renames: [
        ["a", "requestNotificationPermission"],
        ["n", "config"],
        ["r", "permissions"],
      ],
    },
    429: { // userStore
      strings: ["获取token失败"],
      methods: [],
      renames: [
        ["v", "UserStore"],
        ["S", "userStore"],
        ["k", "__decorate"],
        ["n", "mobx"],
        ["r", "syncStoreBase"],
        ["a", "apiModule"],
        ["c", "config"],
        ["l", "messageModule"],
        ["u", "slaveModule"],
        ["g", "pluginStoreModule"],
        ["b", "settingStoreModule"],
        ["m", "storage"],
        ["y", "iframeBridge"],
        ["w", "i18nModule"],
      ],
    },
    430: { // settingStore
      strings: ["changeLayoutCb 未注册"],
      methods: [],
      renames: [
        ["b", "SettingStore"],
        ["m", "settingStore"],
        ["y", "updateLayout"],
        ["f", "applyCssVars"],
        ["g", "__decorate"],
        ["o", "mobx"],
        ["s", "syncStoreBase"],
        ["n", "utilsModule"],
        ["r", "permissions"],
        ["a", "defaultSettingsModule"],
        ["c", "layoutModule"],
        ["l", "config"],
        ["p", "todoStoreModule"],
        ["h", "notificationPermission"],
        ["d", "analyticsModule"],
        ["u", "storage"],
      ],
    },
    431: { // plugin store (pluginViews, openPlugin)
      strings: ["infinity://weather"],
      methods: [],
      renames: [
        ["r", "PluginBase"],
        ["a", "pluginOpenedNotifier"],
        ["c", "__decorate"],
        ["l", "PluginStore"],
        ["p", "pluginStore"],
        ["o", "mobx"],
        ["s", "permissions"],
        // NOTE: was "proxyModule" in the first run; corrected to
        // "deferredCallModule" because module 396 is the deferred-call
        // module (DeferredCallCache / createDeferredProxy), not a proxy.
        ["n", "deferredCallModule"],
      ],
    },
  },
  "7.js": {
    164: { // wallpaper helpers (blob / local file / cloud normalize)
      strings: ["image/gif"],
      methods: [],
      renames: [
        ["l", "fetchAsBlob"],
        ["d", "checkImageLoadable"],
        ["u", "saveWallpaperImage"],
        ["p", "getWallpaperImage"],
        ["h", "isLocalFileTooLarge"],
        ["g", "normalizeCloudWallpapers"],
        ["b", "normalizeUserLibraryWallpapers"],
        ["a", "localForage"],
        ["c", "wallpaperConsts"],
        ["r", "wallpaperApi"],
      ],
    },
    251: { // search-engine config + default sites (data module)
      strings: ["dd3af9cc97ad7de8984baaf59514bb52"],
      methods: [],
      renames: [
        ["c", "myChromeSearchEngine"],
        ["r", "baiduEngine"],
        ["l", "googleEngine"],
        ["d", "bingEngine"],
        ["u", "defaultSearchEngines"],
        ["p", "jdUuid"],
        ["h", "jdPromoUrlLegacy"],
        ["g", "jdPromoUrl"],
        ["b", "infinityGamesUuid"],
        ["y", "gamesUrlLegacy"],
        ["m", "gamesUrl"],
        ["f", "defaultSitesByLocale"],
        ["w", "weatherSiteEntry"],
        ["v", "aiSiteEntry"],
        ["O", "buildDefaultSites"],
        ["j", "wallpaperSources"],
        ["k", "presetWallpaperColors"],
        ["I", "getDefaultSearchEngine"],
        ["_", "getDefaultSearchEngines"],
        ["n", "i18nModule"],
        ["s", "config"],
        ["a", "assetUrls"],
        ["o", "wallpaperConsts"],
      ],
    },
    254: { // wallpaper DOM helpers
      strings: ["--wallpaper-alpha"],
      methods: [],
      renames: [
        ["s", "setWallpaperFilter"],
        ["a", "wallpaperEl"],
        ["o", "setWallpaperColor"],
        ["c", "setWallpaperImage"],
        ["n", "wallpaperConsts"],
      ],
    },
    384: { // wallpaper data helpers (Bing, custom colors, intervals)
      strings: ["per-hour"],
      methods: [],
      renames: [
        ["r", "wallpaperIntervalMs"],
        ["l", "blobToDataUrl"],
        ["d", "getBingWallpaperItem"],
        ["u", "getCustomColors"],
        ["a", "config"],
        ["o", "wallpaperHelpers"],
        ["c", "wallpaperApi"],
      ],
    },
    602: { // syncStore (first-sync modal, import modal, sync coordination)
      strings: ["modal-first-sync"],
      methods: [],
      renames: [
        ["v", "ModalFirstSync"],
        ["w", "decorateModalFirstSync"],
        ["j", "ModalImportType"],
        ["O", "decorateModalImportType"],
        ["x", "decorateSyncStore"],
        ["f", "modalStyles"],
        ["C", "backupStores"],
        ["R", "SyncStore"],
        ["E", "syncStore"],
        ["k", "slaveModule"],
        ["I", "wallpaperHelpers"],
        ["_", "analyticsModule"],
        ["S", "storage"],
        ["y", "lit"],
        ["m", "litMobxBase"],
        ["o", "apiModule"],
        ["c", "syncStoreBase"],
        ["r", "siteStoreModule"],
        ["l", "settingStoreModule"],
        ["d", "searchStoreModule"],
        ["u", "wallpaperStoreModule"],
        ["p", "todoStoreModule"],
        ["h", "noteStoreModule"],
        ["g", "userStoreModule"],
        ["b", "weatherStoreModule"],
        ["a", "mobx"],
      ],
    },
    609: { // wallpaperStore
      strings: ["slave:bg-run-clear-wallpaper-timer-task"],
      methods: [],
      renames: [
        ["I", "WallpaperStore"],
        ["_", "wallpaperStore"],
        ["j", "__decorate"],
        ["p", "clearWallpaperTimer"],
        ["k", "defaultWallpaperAsset"],
        ["n", "mobx"],
        ["s", "wallpaperConsts"],
        ["a", "syncStoreBase"],
        ["o", "messageModule"],
        ["c", "config"],
        ["r", "storage"],
        ["l", "slaveModule"],
        ["d", "wallpaperDom"],
        ["u", "wallpaperData"],
        ["h", "wallpaperHelpers"],
        ["g", "userStoreModule"],
        ["b", "wallpaperApi"],
        ["w", "nanoid"],
        ["v", "bubbleModule"],
        ["O", "nextWallpaperStore"],
        ["f", "utilsModule"],
        ["y", "mimeTypes"],
      ],
    },
    610: { // weatherStore
      strings: ["w_100"],
      methods: [],
      renames: [
        ["d", "weatherConditionText"],
        ["u", "weatherDisplayHelpers"],
        ["p", "formatTemperature"],
        ["h", "analyticsModule"],
        ["g", "storage"],
        ["b", "__decorate"],
        ["y", "__rest"],
        ["m", "WeatherStore"],
        ["f", "weatherStore"],
        ["w", "getCurrentWeather"],
        ["a", "mobx"],
        ["o", "apiModule"],
        ["c", "utilsModule"],
        ["r", "syncStoreBase"],
        ["l", "config"],
      ],
    },
    612: { // siteStore (uids getter incl. infinity://chatai reference)
      strings: ["siteId-"],
      methods: [],
      renames: [
        ["b", "SiteStore"],
        ["y", "siteStore"],
        ["g", "__decorate"],
        ["m", "cleanupEmptySites"],
        ["n", "mobx"],
        ["o", "syncStoreBase"],
        ["c", "settingStoreModule"],
        ["r", "utilsModule"],
        ["l", "config"],
        ["d", "builtinConfig"],
        ["u", "pluginStoreModule"],
        ["p", "weatherStoreModule"],
        ["h", "storage"],
      ],
    },
    613: { // searchStore
      strings: ["custom-search-"],
      methods: [],
      renames: [
        ["p", "SearchStore"],
        ["h", "searchStore"],
        ["u", "__decorate"],
        ["n", "mobx"],
        ["s", "syncStoreBase"],
        ["a", "searchConfig"],
        ["o", "utilsModule"],
        ["c", "apiModule"],
        ["r", "config"],
        ["l", "userStoreModule"],
        ["d", "storage"],
      ],
    },
    614: { // noteStore
      strings: ["infinity-notes-img"],
      methods: [],
      renames: [
        ["u", "defaultNoteList"],
        ["p", "NoteStore"],
        ["h", "noteStore"],
        ["d", "__decorate"],
        ["n", "mobx"],
        ["o", "syncStoreBase"],
        ["c", "apiModule"],
        ["r", "utilsModule"],
        ["l", "storage"],
      ],
    },
    624: { // next-wallpaper state store
      strings: ["onlyOneItem"],
      methods: [],
      renames: [
        ["c", "NextWallpaperStore"],
        ["r", "nextWallpaperStore"],
        ["o", "__decorate"],
        ["n", "storage"],
        ["s", "mobx"],
        ["a", "syncStoreBase"],
      ],
    },
  },
};

function fail(msg) {
  console.error(`rename-api-67: ${msg}`);
  process.exit(1);
}

function processFile(file) {
  const base = path.basename(file);
  const table = TABLES[base];
  if (!table) fail(`no rename table for ${base} (expected 6.js or 7.js)`);
  const code = fs.readFileSync(file, "utf8");
  const ast = parser.parse(code, { sourceType: "script" });

  // Find the webpack push call and map module id -> factory function path.
  const modules = new Map();
  traverse(ast, {
    CallExpression(p) {
      const callee = p.node.callee;
      if (
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.property.name === "push" &&
        p.node.arguments.length === 1 &&
        p.node.arguments[0].type === "ArrayExpression" &&
        p.node.arguments[0].elements[1] &&
        p.node.arguments[0].elements[1].type === "ObjectExpression"
      ) {
        for (const propPath of p.get("arguments")[0].get("elements")[1].get("properties")) {
          if (!propPath.isObjectProperty()) continue;
          const keyPath = propPath.get("key");
          const key = keyPath.isNumericLiteral() ? String(keyPath.node.value)
            : keyPath.isStringLiteral() ? keyPath.node.value : null;
          const valPath = propPath.get("value");
          if (key !== null && valPath.isFunctionExpression()) {
            modules.set(key, valPath);
          }
        }
        p.stop();
      }
    },
  });
  if (modules.size === 0) fail(`no webpack push object found in ${file}`);

  let total = 0;
  for (const [id, spec] of Object.entries(table)) {
    const fnPath = modules.get(id);
    if (!fnPath) fail(`module ${id} not found in ${file} — upstream changed, aborting (file NOT written)`);
    const fnNode = fnPath.node;

    // Marker sanity check: every listed string literal / method name must
    // occur inside this module factory.
    const strings = new Set();
    const methods = new Set();
    const collect = (node) => {
      if (!node || typeof node.type !== "string") return;
      if (node.type === "StringLiteral") strings.add(node.value);
      if (node.type === "ClassMethod" || node.type === "ObjectMethod") {
        if (node.key.type === "Identifier") methods.add(node.key.name);
      }
      for (const key of Object.keys(node)) {
        const child = node[key];
        if (Array.isArray(child)) child.forEach(collect);
        else if (child && typeof child === "object") collect(child);
      }
    };
    collect(fnNode);
    for (const s of spec.strings) {
      if (!strings.has(s)) fail(`module ${id} in ${file}: marker string ${JSON.stringify(s)} not found — wrong module, aborting (file NOT written)`);
    }
    for (const m of spec.methods) {
      if (!methods.has(m)) fail(`module ${id} in ${file}: marker method ${m} not found — wrong module, aborting (file NOT written)`);
    }

    // Apply renames in this module's scope.
    const scope = fnPath.scope;
    if (!scope) fail(`module ${id} in ${file}: no scope attached`);
    console.log(`module ${id} (${spec.renames.length} renames):`);
    for (const [oldName, newName] of spec.renames) {
      const binding = scope.getBinding(oldName);
      if (!binding) fail(`module ${id} in ${file}: binding ${oldName} not found — upstream changed, aborting (file NOT written)`);
      scope.rename(oldName, newName);
      console.log(`  ${oldName} -> ${newName} (${binding.referencePaths.length} refs)`);
      total++;
    }
  }

  const out = generate(ast, { retainLines: true }).code;
  fs.writeFileSync(file, out);
  console.log(`renamed ${total} locals in ${file}`);
}

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("usage: node rename-api-67.mjs <path-to-clean/6.js> [path-to-clean/7.js ...]");
  process.exit(2);
}
for (const file of files) processFile(file);
