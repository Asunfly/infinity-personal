#!/usr/bin/env node
/**
 * rename-pages-workers.mjs — rename confirmed-meaning locals in the clean
 * extension's popup / worker / entry-page files.
 *
 * Like scripts/rename-5js.mjs, but for whole webpack bundles: each job
 * locates ONE function scope (inside one module of the file) and renames
 * bindings in it via Babel scope.rename(). Only locals are renamed, never
 * object properties, export keys, string literals, chrome.* APIs or
 * manifest keys. Only names whose meaning was confirmed by reading the
 * code are listed; anything unconfirmed is left alone.
 *
 * Locators (all searched inside one module, or inside an earlier job's
 * scope when `parent` is set):
 *   { type: "module" }               — the module factory function itself
 *   { type: "directChildFunction" }  — the single function directly inside
 *                                      the module factory body
 *   { type: "function", name }       — function declaration/expression
 *                                      with that name
 *   { type: "variable", name }       — variable whose init is a function
 *   { type: "method", name }         — class/object method with that key
 *   { type: "property", name }       — class property whose value is a
 *                                      function (arrow-function property)
 *   { type: "assignedProperty", name } — this.<name> = <function> assignment
 *                                      (e.g. inside a constructor)
 *   { type: "containsString", value }— smallest function containing a
 *                                      StringLiteral === value
 *   { type: "containsMember", name } — smallest function containing a
 *                                      MemberExpression with that property
 *   { type: "blockContainsMember", name } — smallest BlockStatement
 *                                      containing a MemberExpression with
 *                                      that property (for block-scoped
 *                                      consts, e.g. inside an if-block)
 *   { type: "callArg", callee, argIndex } — function passed as an argument
 *                                      to a call whose callee source matches
 *
 * Usage: node rename-pages-workers.mjs <file> [...]
 * Exits non-zero if a scope can't be found, a binding is missing, or the
 * new name already exists in that scope. Re-running on an already-renamed
 * file fails loudly (binding not found) instead of corrupting anything;
 * restore from backup first if you need to re-run.
 */
import fs from "node:fs";
import * as parser from "@babel/parser";
import _traverse from "@babel/traverse";
import _generate from "@babel/generator";

const traverse = _traverse.default || _traverse;
const generate = _generate.default || _generate;

// ---------------------------------------------------------------- jobs
// renames entries: [oldName, newName, meaning]
const JOBS = {
  "serviceworker.js": [
    // ---- module 245: SW entry (inner IIFE starts the services)
    { id: "sw245", module: 245, within: { type: "directChildFunction" }, renames: [
      ["e", "messageHub", "n(244): SW message router (onMessage/onInstalled)"],
      ["r", "slaveServices", "n(243): slave services assembly, .a is initSlaveServices"],
      ["o", "bookmarksWatcher", "n(82): bookmarks watcher, .a.start()"],
      ["i", "gmailNotifier", "n(83): Gmail notifier, .a.start()"],
      ["s", "i18nModule", "n(21): i18n module, .a is the i18n function"],
      ["a", "config", "n(0): config module"],
      ["c", "uninstallModule", "n(86): uninstall-URL setter, .a is setUninstallUrl"],
      ["t", "globalObject", "n(14): webpack global-object shim; t.i18n is set on it"],
    ]},
    // ---- module 244: SW message router
    { id: "sw244", module: 244, within: { type: "module" }, renames: [
      ["r", "messageBridge", "n(1): master/slave message bridge (sendMessage/execTasks)"],
      ["o", "gmailNotifier", "n(83): Gmail notifier (updateSetting/registClick)"],
      ["i", "bookmarksWatcher", "n(82): bookmarks watcher (startWatchBookmarks)"],
      ["s", "config", "n(0): config module (flags, api bases)"],
      ["a", "loginHandler", "anonymous class instance: firefoxLogin/cancelLogin"],
      ["c", "uninstallModule", "n(86): .b is the install-time no-op, .a sets uninstall URL"],
    ]},
    { id: "sw244-firefoxLogin", module: 244, within: { type: "method", name: "firefoxLogin" }, renames: [
      ["t", "loginData", "payload forwarded with master:login"],
    ]},
    { id: "sw244-onMessage", module: 244, within: { type: "containsString", value: "bg-notice-gmail-updated" }, renames: [
      ["t", "messageKey", "destructured message key"],
      ["e", "messageData", "destructured message data"],
      ["n", "messageType", "destructured message type (slave:* tasks)"],
      ["s", "messagePayload", "destructured message payload"],
      ["c", "sender", "chrome.runtime MessageSender"],
      ["u", "sendResponse", "onMessage sendResponse callback"],
      ["f", "senderTab", "sender.tab (or undefined), .id is passed to execTasks"],
    ]},
    { id: "sw244-onInstalled", module: 244, within: { type: "containsString", value: "install" }, renames: [
      ["t", "installReason", "onInstalled reason"],
    ]},
    // ---- module 82: bookmarks watcher
    { id: "sw82", module: 82, within: { type: "module" }, renames: [
      ["r", "config", "n(0): config module (flag g gates onChildrenReordered)"],
      ["o", "messageBridge", "n(1): sendMessage master:tabs-update-bookmarks"],
      ["i", "throttleModule", "n(85): lodash throttle factory module"],
      ["s", "throttle", "n.n(i): interop accessor; s() returns the throttle fn"],
      ["a", "bookmarksWatcher", "anonymous class instance: start/_watchBookmarks/onBookmarksChange"],
    ]},
    { id: "sw82-startCb", module: 82, within: { type: "containsMember", name: "_watchBookmarks" }, renames: [
      ["t", "hasBookmarksPermission", "chrome.permissions.contains result (boolean)"],
    ]},
    // ---- module 83: Gmail notifier
    { id: "sw83-fetchFeed", module: 83, within: { type: "function", name: "i" }, renames: [
      ["t", "instanceId", "zx query value = this.instanceId, cache-buster for the Atom feed"],
    ]},
    { id: "sw83-feedResponse", module: 83, within: { type: "containsMember", name: "ok" }, renames: [
      ["t", "response", "fetch Response (checked .ok, read .text())"],
    ]},
    { id: "sw83-feedXml", module: 83, within: { type: "containsMember", name: "fullcount" }, renames: [
      ["t", "atomXml", "Atom feed XML text"],
      ["e", "feed", "parsed feed object (.title/.fullcount/.entry)"],
      ["n", "account", "feed title, parsed to an email address"],
      ["r", "unreadCount", "parseInt(feed.fullcount, 10)"],
      ["i", "entries", "feed.entry || []"],
      ["s", "emails", "normalized email list"],
      ["a", "latestIssuedTime", "max issued timestamp seen (-1 initially)"],
    ]},
    { id: "sw83-feedEntry", module: 83, parent: "sw83-feedXml", within: { type: "containsMember", name: "href" }, renames: [
      ["t", "entry", "one Atom feed entry"],
      ["e", "email", "normalized email object (id/issued/title/summary/link/author)"],
    ]},
    { id: "sw83-checkThen", module: 83, within: { type: "containsMember", name: "sendGmailNumber" }, renames: [
      ["t", "feedResult", "{count, account, lastIssuedTime, emails} from fetchGmailFeed"],
    ]},
    { id: "sw83-start", module: 83, within: { type: "assignedProperty", name: "start" }, renames: [
      ["t", "gmailEnabled", "noticeConf.gmail"],
      ["e", "gmailNumberEnabled", "noticeConf.gmailNumber"],
    ]},
    { id: "sw83-sendNumber", module: 83, within: { type: "assignedProperty", name: "sendGmailNumber" }, renames: [
      ["t", "unreadCount", "gmail unread count sent to master"],
    ]},
    { id: "sw83-setNotification", module: 83, within: { type: "assignedProperty", name: "setNotification" }, renames: [
      ["t", "feedResult", "{count, account, lastIssuedTime, emails} from fetchGmailFeed"],
      ["e", "newEmails", "emails with issued > lastIssuedTime"],
    ]},
    { id: "sw83-notifyFilter", module: 83, parent: "sw83-setNotification", within: { type: "containsMember", name: "issued" }, renames: [
      ["t", "email", "one new email, kept when issued > lastIssuedTime"],
    ]},
    { id: "sw83-notifyEach", module: 83, within: { type: "containsString", value: "basic" }, renames: [
      ["t", "email", "one new email to notify about"],
      ["e", "noticeId", "notification id (t.id, or generated notice id)"],
      ["n", "noticeType", '"link' + '" (notification id segment)'],
      ["o", "noticeUrl", "notification link (t.link, notification id segment)"],
    ]},
    { id: "sw83-splitId", module: 83, within: { type: "containsString", value: "@infinity@" }, renames: [
      ["t", "notificationIdString", "id@infinity@type@infinity@url string to split"],
    ]},
    { id: "sw83-clickListener", module: 83, within: { type: "callArg", callee: "chrome.notifications.onClicked.addListener", argIndex: 0 }, renames: [
      ["t", "notificationId", "clicked notification id"],
      ["e", "noticeId", "split[0]: notification id"],
      ["n", "noticeType", "split[1]: notification type ('link')"],
      ["r", "noticeUrl", "split[2]: notification url"],
    ]},
    { id: "sw83-updateSetting", module: 83, within: { type: "method", name: "updateSetting" }, renames: [
      ["t", "noticeSettings", "settings object {gmail, gmailVoice, gmailNumber}"],
    ]},
    // the destructured consts live in the if-block, not the method scope
    { id: "sw83-updateSettingBlock", module: 83, parent: "sw83-updateSetting", within: { type: "blockContainsMember", name: "noticeConf" }, renames: [
      ["e", "gmailEnabled", "settings.gmail"],
      ["n", "gmailVoiceEnabled", "settings.gmailVoice"],
      ["r", "gmailNumberEnabled", "settings.gmailNumber"],
    ]},
    { id: "sw83-saveLastTime", module: 83, within: { type: "assignedProperty", name: "saveLastTime" }, renames: [
      ["t", "issuedTime", "latest issued timestamp to remember"],
    ]},
    { id: "sw83", module: 83, within: { type: "module" }, renames: [
      ["r", "config", "n(0): config module"],
      ["o", "xmlParser", "n(238): xml2js parseStringPromise"],
      ["s", "notificationSoundModule", "n(239): ring mp3 asset module"],
      ["a", "notificationSound", "n.n(s): interop accessor; a.a is the mp3 URL"],
      ["c", "notificationIconModule", "n(240): gmail png asset module"],
      ["u", "notificationIcon", "n.n(c): interop accessor; u.a is the icon URL"],
      ["f", "utils", "n(47): id generator (.b) + date converter (.a)"],
      ["l", "messageBridge", "n(1): sendMessage master:gmail-number-updated"],
      ["h", "offscreenHelpers", "n(48): .b plays audio via the offscreen document"],
      ["p", "gmailNotifier", "anonymous class instance: start/check/setNotification/..."],
      ["i", "fetchGmailFeed", "fetches + parses the Gmail Atom feed"],
    ]},
    // ---- module 86: uninstall URL
    { id: "sw86", module: 86, within: { type: "module" }, renames: [
      ["r", "config", "n(0): config module (lang/isZh/edition)"],
      ["o", "noop", "exported b: empty function (install-time placeholder)"],
      ["i", "setUninstallUrl", "exported a: sets the uninstall URL by locale"],
    ]},
    // ---- module 21: i18n (same source as chunk 5 module 6)
    { id: "sw21-i18nFn", module: 21, within: { type: "variable", name: "a" }, renames: [
      ["t", "messageKey", "i18n message key"],
      ["e", "substitutions", "placeholder substitution value(s)"],
      ["n", "messageEntry", "messages[key] entry (or undefined)"],
    ]},
    // o/i/a/c/u are declared inside the if (r.i || r.h) block, not the fn scope
    { id: "sw21-i18nFnBlock", module: 21, parent: "sw21-i18nFn", within: { type: "blockContainsMember", name: "getMessage" }, renames: [
      ["o", "messageText", "entry.message (the template string)"],
      ["i", "substitutionValues", "substitution values array"],
      ["a", "placeholderPattern", "regex /(\\$.+?\\$)/g for $placeholders$"],
      ["c", "placeholderMatch", "current regex exec() match"],
      ["u", "translatedText", "message text with substitutions applied"],
    ]},
    { id: "sw21-initMaster", module: 21, within: { type: "function", name: "u" }, renames: [
      ["t", "loadedMessages", "messages loaded from local storage"],
    ]},
    { id: "sw21", module: 21, within: { type: "module" }, renames: [
      ["r", "config", "n(0): config module (flags, environment)"],
      ["o", "storageModule", "n(22): storage (idb/localStorage wrapper) module"],
      ["i", "storage", "n.n(o): interop accessor; i.a.getItem reads local storage"],
      ["s", "messages", "loaded message dictionary {key: {message}}"],
      ["a", "i18n", "the i18n translate function"],
      ["c", "getLanguage", "returns environment.lang || ''"],
      ["u", "initMasterI18n", "loads messages from local storage into the dictionary"],
      ["f", "getLangFromLocal", "reads 'current-language' from storage"],
    ]},
    // ---- module 0: config copy (own minified names in this bundle;
    // meanings confirmed from values/usages, same source as 5.js module 0)
    { id: "sw0-detectBrowser", module: 0, within: { type: "function", name: "T" }, renames: [
      ["t", "detectedVersions", "UA match results by browser"],
      ["e", "userAgentLower", "navigator.userAgent lowercased"],
      ["n", "match", "current regex match result"],
    ]},
    { id: "sw0-formatLocale", module: 0, within: { type: "function", name: "w" }, renames: [
      ["t", "locale", "locale string to normalize"],
      ["e", "separator", "separator, default '_'"],
      ["n", "parts", "locale split on the separator"],
    ]},
    { id: "sw0-resolveLocale", module: 0, within: { type: "function", name: "_" }, renames: [
      ["t", "locale", "locale string to resolve"],
      ["e", "normalizedLocale", "normalized locale (or fallback)"],
    ]},
    // the stored-lang const lives in the if (!o) block, not the getter scope
    { id: "sw0-langBlock", module: 0, within: { type: "blockContainsMember", name: "getItem" }, renames: [
      ["t", "storedLang", "langCode read from localStorage"],
    ]},
    { id: "sw0-vendorGetter", module: 0, within: { type: "method", name: "vendor" }, renames: [
      ["t", "browser", "browser name (possibly from UA detection)"],
    ]},
    { id: "sw0", module: 0, within: { type: "module" }, renames: [
      ["o", "isNoWindow", '"object" != typeof window (worker/SW context)'],
      ["s", "isWebBuild", "web build: location.origin, 'web' version, localStorage lang"],
      ["l", "browserName", '"chrome"'],
      ["p", "apiBaseV2", "patched local v2 base http://127.0.0.1:17841/v2"],
      ["d", "legacyApiBase", "patched local legacy base http://127.0.0.1:17841/inf"],
      ["y", "siteOrigin", '"https://inftab.com"'],
      ["m", "weatherApiBase", "patched local weather base http://127.0.0.1:17841/weather"],
      ["g", "gmailUrl", '"https://mail.google.com"'],
      ["v", "supportedLocales", '["cs","da","de",...,"zh-CN","zh-TW"]'],
      ["b", "hasAbpExtension", "!!(globalThis.chrome?.abp), 360-browser ABP detection"],
      ["w", "formatLocale", 'fn: "zh_CN" -> "zh-CN" style normalizer'],
      ["_", "resolveLocale", "fn: locale string -> supported locale or fallback"],
      ["x", "environment", "{lang, extVersion, extId, platform, ...} getters"],
      ["T", "detectBrowser", "fn: UA sniffing -> {broswer, version}"],
      ["r", "chromeGlobal", "temp holding globalThis.chrome for the abp check"],
    ]},
    // ---- module 243: SW slave services assembly
    { id: "sw243-init", module: 243, within: { type: "variable", name: "V" }, renames: [
      ["t", "workerScope", "service worker global scope (self), passed to messageBus.created"],
    ]},
    { id: "sw243", module: 243, within: { type: "module" }, renames: [
      ["r", "messageBus", "n(1): master/slave message bus (listenTasks/sendMessage/created)"],
      ["i", "i18nModule", "n(21): i18n module (.a translates, .b is master init)"],
      ["s", "notificationIconModule", "n(87): notification icon asset module"],
      ["a", "notificationIcon", "n.n(s): interop accessor; a.a is the icon URL"],
      ["c", "utils", "n(47): date converter (.a) + id generator (.b)"],
      ["l", "config", "n(0): config module (flags, api bases)"],
      ["h", "promiseModule", "n(6): Promise module"],
      ["p", "PromiseCtor", "n.n(h): interop accessor; p.a is the Promise constructor"],
      ["d", "env", "n(13): environment module (.b compared with 'serviceworker')"],
      ["y", "idbModule", "n(22): IndexedDB wrapper module"],
      ["m", "idbStore", "n.n(y): interop accessor; m.a.getItem/setItem/removeItem"],
      ["g", "localStorageHelpers", "n(48): localStorage read (.a) / write (.d) / delete (.c) via offscreen"],
      ["j", "debounce", "n(85): lodash debounce factory"],
      ["C", "cloneDeep", "n(242): deep clone"],
      ["k", "isEqual", "n(153): deep equality check"],
      ["o", "slaveFetchProxy", "anonymous class: proxyFetch + parseResponse, listens slave:fetch"],
      ["u", "splitInfinityId", "splits 'id@infinity@type@infinity@url' notification ids"],
      ["v", "setStorage", "write storage (idb / localstorage / storage.local), logs 'setStorage -> error'"],
      ["b", "clearStorage", "delete storage, logs 'clearStorage -> error'"],
      ["f", "storeKeys", "store key constants (store-notes, store-search, ...)"],
      ["w", "PersistedStore", "persistent store base class (create/read/update/delete/...)"],
      ["I", "readStoredValue", "generic read (idb or localStorage)"],
      ["A", "writeStoredValue", "generic write"],
      ["_", "settingStore", "setting store instance"],
      ["x", "siteStore", "site store instance"],
      ["T", "syncStore", "sync store (updateSyncPipe, injectUserStore, injectSendTabsSync)"],
      ["E", "todoStore", "todo store instance, read/written by the todo notifier"],
      ["O", "userStore", "user store instance, read before sync"],
      ["S", "weatherStore", "weather store instance, read/written by the weather refresher"],
      ["R", "alarmManager", "persisted alarm/timer manager (tasksQueue by execTime, setTimeout driven)"],
      ["L", "todoNotifier", "todo reminders via notifications"],
      ["M", "wallpaperSwitchTimer", "wallpaper auto-switch timer"],
      ["F", "messageBroadcaster", "relays slave:bordcast-message to all tabs (SW only)"],
      ["B", "weatherRefresher", "weather refresh every 30 minutes"],
      ["U", "i18nInitializer", "inits i18n on slave:master-init-i18n"],
      ["q", "addIconHandler", "adds an icon to the site store on slave:add-icon"],
      ["W", "prefetchHandler", "one-shot prefetch reply (true once, then false)"],
      ["V", "initSlaveServices", "module entry: starts all slave services, called with self"],
    ]},
  ],
  "off_screen.js": [
    { id: "off593", module: 593, within: { type: "module" }, renames: [
      ["r", "messageBus", "e(34): offscreen message bus (listen + action constants)"],
    ]},
    { id: "off593-playAudio", module: 593, within: { type: "containsMember", name: "audioUrl" }, renames: [
      ["t", "message", "play-audio message ({audioUrl})"],
    ]},
    { id: "off593-getStorage", module: 593, within: { type: "containsMember", name: "getItem" }, renames: [
      ["t", "message", "get-local-storage message ({key})"],
    ]},
    { id: "off593-setStorage", module: 593, within: { type: "containsMember", name: "setItem" }, renames: [
      ["t", "message", "set-local-storage message ({key, valueStr})"],
    ]},
    { id: "off593-removeStorage", module: 593, within: { type: "containsMember", name: "removeItem" }, renames: [
      ["t", "message", "remove-local-storage message ({key})"],
    ]},
  ],
  "content_scripts.js": [
    // the window message handler is a named function expression `function e(r)`
    { id: "cs560-handler", module: 560, within: { type: "function", name: "e" }, renames: [
      ["e", "relayLoginMessage", "the window message handler itself (self-removes after one relay)"],
      ["r", "messageEvent", "window message event (source/data/key checked)"],
      ["n", "messageKey", "destructured r.data.key"],
      ["t", "messageData", "destructured r.data.message"],
    ]},
  ],
  "popup.js": [
    // ---- module 0: config copy (own minified names; inner fns first)
    { id: "pop0-formatLocale", module: 0, within: { type: "function", name: "R" }, renames: [
      ["t", "text", "locale string to normalize"],
      ["e", "separator", "separator, default '_'"],
      ["n", "parts", "locale split on the separator"],
    ]},
    { id: "pop0-resolveLocale", module: 0, within: { type: "function", name: "N" }, renames: [
      ["t", "locale", "locale string to resolve"],
      ["e", "normalizedLocale", "normalized locale (or fallback)"],
    ]},
    { id: "pop0-detectBrowser", module: 0, within: { type: "function", name: "M" }, renames: [
      ["t", "versions", "UA match results by browser"],
      ["e", "lowerUserAgent", "navigator.userAgent lowercased"],
      ["n", "match", "current regex match result"],
    ]},
    { id: "pop0-langBlock", module: 0, within: { type: "blockContainsMember", name: "getItem" }, renames: [
      ["t", "storedLang", "langCode read from localStorage"],
    ]},
    { id: "pop0-vendorGetter", module: 0, within: { type: "method", name: "vendor" }, renames: [
      ["t", "vendorName", "browser name (possibly from UA detection)"],
    ]},
    { id: "pop0", module: 0, within: { type: "module" }, renames: [
      ["i", "isNoWindow", '"object" != typeof window'],
      ["s", "isProduction", "production switch, !0"],
      ["a", "isWebBuild", "web build switch, !1"],
      ["d", "edition", '"pro"'],
      ["f", "browserName", '"chrome"'],
      ["g", "extensionVersion", "project version"],
      ["y", "buildId", '"1783058950124"'],
      ["v", "isMac", 'navigator.platform.indexOf("Mac") >= 0'],
      ["x", "tutorialCdnHost", "production/test tutorial CDN host"],
      ["_", "iconCdnBase", "patched local icon CDN base http://127.0.0.1:17841/cdn/icon/assets"],
      ["O", "apiBaseV2", "patched local v2 base http://127.0.0.1:17841/v2"],
      ["T", "apiBase", "patched local base http://127.0.0.1:17841"],
      ["S", "privacyUrl", '"https://privacy.inftab.com/privacy"'],
      ["E", "legacyApiBase", "patched local legacy base http://127.0.0.1:17841/inf"],
      ["j", "siteOrigin", '"https://inftab.com" (production)'],
      ["k", "weatherApiBase", "patched local weather base http://127.0.0.1:17841/weather"],
      ["A", "gmailUrl", '"https://mail.google.com"'],
      ["C", "baiduSuggestUrl", '"https://suggestion.baidu.com"'],
      ["I", "googleUrl", '"https://google.com"'],
      ["P", "supportedLocales", "33 supported locale codes"],
      ["D", "hasAbpExtension", "!!(globalThis.chrome?.abp), 360-browser ABP detection"],
      ["R", "formatLocale", 'fn: "zh_CN" -> "zh-CN" style normalizer'],
      ["N", "resolveLocale", "fn: locale string -> supported locale or fallback"],
      ["L", "environment", "{lang, extVersion, extId, platform, ...} getters"],
      ["M", "detectBrowser", "fn: UA sniffing -> {broswer, version}"],
    ]},
    // ---- module 600: popup entry
    { id: "pop600-submit", module: 600, within: { type: "method", name: "submit" }, renames: [
      ["t", "iconData", "icon object submitted to the slave (uuid/id/type/updatetime added)"],
    ]},
    { id: "pop600", module: 600, within: { type: "module" }, renames: [
      ["o", "promiseModule", "n(5): Promise module (core-js forwarding chain)"],
      ["s", "promiseDefault", "n.n(o): interop accessor; s.a is the Promise constructor"],
      ["c", "utils", "n(24): generic utils (randomId/getTargetLogDomain/...)"],
      ["u", "slaveModule", "n(161): master/slave message bus client; u.slave.postTask"],
      ["i", "litMobxBase", "n(225): Lit + MobX reactive component base class"],
      ["d", "editIcon", "n(416): i-editicon form component class; d.a.defaultValue"],
      ["f", "analytics", "n(311): GA analytics singleton (sendPageView/sendEvent)"],
      ["h", "AddIconService", "service class: getTabInfo (active tab) + submit (slave:add-icon)"],
      ["p", "addIconService", "singleton instance of AddIconService"],
      ["y", "PopupAddIcon", "popup-add-icon component class"],
      ["b", "PopupAddSuccess", "popup-add-success component class"],
    ]},
  ],
  "newtab.js": [
    // ---- module 0: config copy (own minified names; inner fns first)
    { id: "nt0-formatLocale", module: 0, within: { type: "function", name: "R" }, renames: [
      ["t", "text", "locale string to normalize"],
      ["e", "separator", "separator, default '_'"],
      ["n", "parts", "locale split on the separator"],
    ]},
    { id: "nt0-resolveLocale", module: 0, within: { type: "function", name: "L" }, renames: [
      ["t", "locale", "locale string to resolve"],
      ["e", "normalizedLocale", "normalized locale (or fallback)"],
    ]},
    { id: "nt0-detectBrowser", module: 0, within: { type: "function", name: "M" }, renames: [
      ["t", "versions", "UA match results by browser"],
      ["e", "lowerUserAgent", "navigator.userAgent lowercased"],
      ["n", "match", "current regex match result"],
    ]},
    { id: "nt0-langBlock", module: 0, within: { type: "blockContainsMember", name: "getItem" }, renames: [
      ["t", "storedLang", "langCode read from localStorage"],
    ]},
    { id: "nt0-vendorGetter", module: 0, within: { type: "method", name: "vendor" }, renames: [
      ["t", "vendorName", "browser name (possibly from UA detection)"],
    ]},
    { id: "nt0", module: 0, within: { type: "module" }, renames: [
      ["i", "isNoWindow", '"object" != typeof window'],
      ["a", "isProduction", "production switch, !0"],
      ["s", "isWebBuild", "web build switch, !1"],
      ["p", "edition", '"pro"'],
      ["d", "browserName", '"chrome"'],
      ["m", "extensionVersion", "project version"],
      ["g", "buildId", '"1783058950124"'],
      ["w", "isMac", 'navigator.platform.indexOf("Mac") >= 0'],
      ["_", "tutorialCdnHost", "production/test tutorial CDN host"],
      ["E", "iconCdnBase", "patched local icon CDN base http://127.0.0.1:17841/cdn/icon/assets"],
      ["x", "apiBaseV2", "patched local v2 base http://127.0.0.1:17841/v2"],
      ["T", "apiBase", "patched local base http://127.0.0.1:17841"],
      ["I", "privacyUrl", '"https://privacy.inftab.com/privacy"'],
      ["O", "legacyApiBase", "patched local legacy base http://127.0.0.1:17841/inf"],
      ["S", "siteOrigin", '"https://inftab.com" (production)'],
      ["A", "weatherApiBase", "patched local weather base http://127.0.0.1:17841/weather"],
      ["N", "gmailUrl", '"https://mail.google.com"'],
      ["j", "baiduSuggestUrl", '"https://suggestion.baidu.com"'],
      ["C", "googleUrl", '"https://google.com"'],
      ["k", "hasAbpExtension", "!!(globalThis.chrome?.abp), 360-browser ABP detection"],
      ["D", "supportedLocales", "33 supported locale codes"],
      ["R", "formatLocale", 'fn: "zh_CN" -> "zh-CN" style normalizer'],
      ["L", "resolveLocale", "fn: locale string -> supported locale or fallback"],
      ["P", "environment", "{lang, extVersion, extId, platform, ...} getters"],
      ["M", "detectBrowser", "fn: UA sniffing -> {broswer, version}"],
    ]},
    // ---- module 598: newtab entry / startup + data migration
    { id: "nt598-u", module: 598, within: { type: "function", name: "u" }, renames: [
      ["t", "fallbackImages", "candidate default wallpaper images [n(474), s.b]"],
    ]},
    { id: "nt598-l", module: 598, within: { type: "function", name: "l" }, renames: [
      ["t", "wallpaperBase64", "local wallpaper base64 from c.c()"],
    ]},
    { id: "nt598-lIf", module: 598, parent: "nt598-l", within: { type: "blockContainsMember", name: "createObjectURL" }, renames: [
      ["e", "wallpaperBlob", "base64 converted to Blob"],
      ["n", "objectUrl", "object URL of the wallpaper blob"],
    ]},
    { id: "nt598-f", module: 598, within: { type: "function", name: "f" }, renames: [
      ["t", "wallpaper", "wallpaper record ({urlInUI, ...})"],
      ["e", "urlInUI", "wallpaper URL to check and apply"],
    ]},
    { id: "nt598-h", module: 598, within: { type: "variable", name: "h" }, renames: [
      ["t", "wallpaperRecord", "wallpaper store read result"],
      ["e", "wallpaperData", "wallpaper data (type/opacity/blur/...)"],
    ]},
    { id: "nt598-underscore", module: 598, within: { type: "variable", name: "_" }, renames: [
      ["t", "target", "icon target (e.g. infinity://todos, infinity://gmail)"],
      ["e", "setting", "setting (reads e.notice)"],
    ]},
    { id: "nt598-E", module: 598, within: { type: "variable", name: "E" }, renames: [
      ["t", "sites", "site icons to render"],
      ["e", "setting", "setting (reads e.font.shadow)"],
      ["n", "shouldRenderAI", "render-AI flag passed to the visibility filter"],
    ]},
    // locate-only: xAnim renames t->setting, which would collide with x's
    // own t->setting if x ran first, so xAnim must precede the x job
    { id: "nt598-xLocate", module: 598, within: { type: "variable", name: "x" }, renames: [] },
    { id: "nt598-xAnim", module: 598, parent: "nt598-xLocate", within: { type: "containsString", value: "start-animate" }, renames: [
      ["t", "setting", "setting passed to the opening-animation IIFE"],
      ["e", "miniMode", "destructured t.icon.miniMode"],
      ["n", "startAnimation", "destructured t.icon.startAnimation"],
    ]},
    { id: "nt598-x", module: 598, within: { type: "variable", name: "x" }, renames: [
      ["t", "setting", "setting (icon/view/font)"],
      ["n", "miniMode", "destructured t.icon.miniMode"],
      ["r", "showPagination", "destructured t.view.pagin"],
      ["i", "siteStore", 'p.a("store-site")'],
      ["o", "userStore", 'p.a("store-user")'],
      ["a", "shouldRenderAI", "!s.a || (isLogin && userInfo.renderAI)"],
      ["c", "firstPageSites", "i.sites[0]"],
      ["u", "siteItemsEl", 'document.querySelector(".site-items")'],
      ["l", "paginationEl", 'document.querySelector(".swiper-pagination")'],
      ["f", "sitesHtml", "items-card HTML string"],
    ]},
    { id: "nt598-T", module: 598, within: { type: "variable", name: "T" }, renames: [
      ["t", "setting", "setting (t.view.*)"],
    ]},
    { id: "nt598-N", module: 598, within: { type: "function", name: "N" }, renames: [
      ["t", "url", "URL to render a favicon img for"],
    ]},
    { id: "nt598-j", module: 598, within: { type: "function", name: "j" }, renames: [
      ["t", "title", "bookmark title"],
      ["e", "kind", '"star" / "folder" / item kind'],
      ["r", "url", "bookmark URL (favicon via N)"],
    ]},
    { id: "nt598-C", module: 598, within: { type: "function", name: "C" }, renames: [
      ["t", "setting", "setting (default O.b)"],
      ["e", "permission", "{topUseful, topBookmark}"],
      ["r", "shouldShowBookmarks", "t.view.topBookmark && 1 === e.topBookmark"],
      ["i", "shouldShowTopSites", "t.view.topUseful && 1 === e.topUseful"],
      ["o", "bookmarkBarEl", 'document.querySelector(".top-bookmark")'],
    ]},
    // locate-only: DInner renames t->setting before D's own t->setting
    { id: "nt598-DLocate", module: 598, within: { type: "variable", name: "D" }, renames: [] },
    { id: "nt598-DInner", module: 598, parent: "nt598-DLocate", within: { type: "containsString", value: "--search-height" }, renames: [
      ["t", "setting", "setting (default O.b)"],
      ["e", "permission", "{topUseful, topBookmark}"],
      ["i", "row", "destructured t.layout.row"],
      ["o", "col", "destructured t.layout.col"],
      ["a", "rowGap", "destructured t.layout.rowGap"],
      ["s", "colGap", "destructured t.layout.colGap"],
      ["l", "layoutInput", "object passed to I.a (layout calculator)"],
      ["f", "computedLayout", "I.a(l) result (searchHeight/iconBoxWidth/...)"],
      ["h", "topBarHeight", "top bookmark bar height (36 when shown)"],
      ["p", "cssVars", "CSS variable map written to document.body.style"],
    ]},
    { id: "nt598-D", module: 598, within: { type: "variable", name: "D" }, renames: [
      ["t", "setting", 'destructured from p.a("store-setting")'],
      ["e", "permission", 'destructured from p.a("store-setting")'],
    ]},
    { id: "nt598-P", module: 598, within: { type: "function", name: "P" }, renames: [
      ["t", "collectedStores", "IndexedDB stores collected by key"],
    ]},
    { id: "nt598-M", module: 598, within: { type: "function", name: "M" }, renames: [
      ["t", "collectedStores", "localStorage stores collected by key"],
    ]},
    { id: "nt598-V", module: 598, within: { type: "function", name: "V" }, renames: [
      ["t", "html", "HTML string to strip to a plain-text snippet"],
    ]},
    // locate-only: YInner must precede the Y rename (different bindings,
    // but keep inner-first ordering for safety)
    { id: "nt598-YLocate", module: 598, within: { type: "variable", name: "Y" }, renames: [] },
    { id: "nt598-YInner", module: 598, parent: "nt598-YLocate", within: { type: "function", name: "t" }, renames: [
      ["e", "v1Icon", "one v1 icon to convert"],
      ["r", "v2Icon", "converted v2 icon record"],
    ]},
    { id: "nt598-Y", module: 598, within: { type: "variable", name: "Y" }, renames: [
      ["t", "v1IconPages", "v1 icon pages array"],
    ]},
    { id: "nt598-H", module: 598, within: { type: "variable", name: "H" }, renames: [
      ["t", "v1Data", "destructured {data} (v1 data by key)"],
      ["e", "v1Icons", "destructured {icon} (v1 icon pages)"],
      ["n", "v1Wallpaper", "destructured {wallpaper} (v1 wallpaper)"],
    ]},
    { id: "nt598-XGetCb", module: 598, within: { type: "containsString", value: "infinity-wallpaper" }, renames: [
      ["e", "storageItems", "chrome.storage.local.get result object"],
    ]},
    { id: "nt598-XTry", module: 598, parent: "nt598-XGetCb", within: { type: "blockContainsMember", name: "originalSrc" }, renames: [
      ["n", "wallpaperData", 'JSON.parse(e["infinity-wallpaper"])'],
      ["r", "bingData", 'JSON.parse(e["infinity-bing-wallpaper-md5"])'],
      ["i", "wallpaperInfo", "{src, bing} wallpaper info"],
    ]},
    { id: "nt598-K", module: 598, within: { type: "variable", name: "K" }, renames: [
      ["t", "v2Records", "v2 store records to write"],
      ["e", "storeKeys", "Object.keys(t)"],
    ]},
    { id: "nt598-Q", module: 598, within: { type: "function", name: "Q" }, renames: [
      ["t", "loginData", "login result ({isLogin, refreshToken, token, user})"],
    ]},
    // locate-only: ZInner must precede any rename of Z's own t
    { id: "nt598-ZLocate", module: 598, within: { type: "variable", name: "Z" }, renames: [] },
    { id: "nt598-ZInner", module: 598, parent: "nt598-ZLocate", within: { type: "directChildFunction" }, renames: [
      ["t", "v1User", 'G.b("infinity-user") result'],
      ["e", "loginResult", "J.f.loginWithUid(t) result"],
    ]},
    { id: "nt598-tt", module: 598, within: { type: "function", name: "tt" }, renames: [
      ["t", "savedCityNames", "saved weather city names"],
      ["e", "cityIds", "city {cid, city} list"],
      ["n", "forecasts", "per-city forecast list"],
      ["r", "localCity", "local city from getLocalCity()"],
      ["a", "v1Settings", 'G.b("infinity-settings") (tempUnitC)'],
      ["s", "tempUnit", '"celsius" or "fahrenheit"'],
    ]},
    // locate-only: et block jobs must precede the et rename
    { id: "nt598-etLocate", module: 598, within: { type: "variable", name: "et" }, renames: [] },
    { id: "nt598-etTry", module: 598, parent: "nt598-etLocate", within: { type: "blockContainsMember", name: "read" }, renames: [
      ["t", "userData", "destructured data from o.l.read()"],
      ["n", "readError", "destructured error from o.l.read()"],
    ]},
    { id: "nt598-etIf", module: 598, parent: "nt598-etLocate", within: { type: "blockContainsMember", name: "backupOldData" }, renames: [
      ["e", "shouldRestoreLogin", '"updating-manual" && isLogin -> false, else true'],
    ]},
    { id: "nt598-et", module: 598, within: { type: "variable", name: "et" }, renames: [
      ["t", "storedDataVersion", "stored data-version string"],
      ["e", "majorVersion", 't.split(".")[0]'],
    ]},
    // locate-only: ot block jobs must precede the ot rename
    { id: "nt598-otLocate", module: 598, within: { type: "variable", name: "ot" }, renames: [] },
    { id: "nt598-otSnapshot", module: 598, parent: "nt598-otLocate", within: { type: "containsString", value: "data-record" }, renames: [
      ["t", "version", "snapshot version (default '0.0.0')"],
      ["e", "snapshotStore", 'R.a.getItem("data-record") result'],
      ["n", "indexedData", "P() result"],
      ["r", "localData", "M() result"],
      ["o", "snapshotRecord", "{indexedData, localData, time, version, dataVersion}"],
    ]},
    { id: "nt598-otHook", module: 598, parent: "nt598-otLocate", within: { type: "containsMember", name: "checkNeedUpdate" }, renames: [
      ["n", "hook", "migration hook ({name, checkNeedUpdate, onUpdate})"],
    ]},
    // const r lives in the if (hook.checkNeedUpdate(...)) block, not the arrow scope
    { id: "nt598-otHookIf", module: 598, parent: "nt598-otHook", within: { type: "blockContainsMember", name: "dataVersion" }, renames: [
      ["r", "updateResult", "onUpdate() result ({dataVersion})"],
    ]},
    { id: "nt598-ot", module: 598, within: { type: "variable", name: "ot" }, renames: [
      ["t", "fromVersion", "migration source version"],
      ["e", "toVersion", "migration target version"],
      ["n", "runHook", "hook runner factory result"],
    ]},
    // locate-only: atDoUpdate renames e->currentVersion before at's e->updaterLockName
    { id: "nt598-atLocate", module: 598, within: { type: "variable", name: "at" }, renames: [] },
    { id: "nt598-atDoUpdate", module: 598, parent: "nt598-atLocate", within: { type: "containsString", value: "begin ~ tabUpdater:" }, renames: [
      ["e", "currentVersion", 'localStorage.getItem("data-version") || t'],
    ]},
    { id: "nt598-at", module: 598, within: { type: "variable", name: "at" }, renames: [
      ["t", "storedDataVersion", 'localStorage.getItem("data-version")'],
      ["e", "updaterLockName", '"tabUpdater" lock name'],
      ["n", "doUpdate", "update function run inside the navigator.locks request"],
    ]},
    { id: "nt598-startup", module: 598, within: { type: "containsString", value: "updater" }, renames: [
      ["t", "runLevel1", "destructured level1 from module 811"],
      ["e", "runLevel2", "destructured level2 from module 811"],
    ]},
    { id: "nt598-startupIf", module: 598, parent: "nt598-startup", within: { type: "blockContainsMember", name: "bind" }, renames: [
      ["t", "initI18n", "destructured initI18n from module 6"],
    ]},
    { id: "nt598-preRender", module: 598, parent: "nt598-startup", within: { type: "containsString", value: "pre-render" }, renames: [
      ["t", "resolve", "Promise resolve for the pre-render step"],
    ]},
    // ---- module 598 module-level: imports + top-level functions (LAST)
    { id: "nt598", module: 598, within: { type: "module" }, renames: [
      ["r", "promiseLib", "n(5): Promise library module"],
      ["i", "promiseModule", "n.n(r): interop accessor; i.a is the Promise constructor"],
      ["o", "stores", "n(13): store registry (o.n/o.m/o.l/o.o are wallpaper/rotate/user/weather stores)"],
      ["a", "wallpaperStyle", "n(254): applies wallpaper image/color/opacity/blur"],
      ["c", "wallpaperImageUtils", "n(164): local wallpaper base64/Blob/URL helpers"],
      ["p", "storeReader", "n(308): p.a(key) reads a parsed store object"],
      ["m", "config", "n(0): config module"],
      ["y", "htmlEscape", "n(255): escapes user-controlled text for icon HTML"],
      ["b", "imageUrlResolver", "n(51): resolves icon bgImage/bgColorImage URLs"],
      ["w", "iconSvgRenderer", "n(253): renders color-icon SVG"],
      ["v", "iconVisibilityFilter", "n(418): decides whether an icon is shown"],
      ["I", "layoutCalculator", "n(313): computes layout from setting (search/icon sizes)"],
      ["O", "defaultSettings", "n(109): O.b is the default setting object"],
      ["S", "faviconUtils", "n(24): S.a.getFavIconSrc builds favicon URLs"],
      ["A", "faviconFallback", "n(460): favicon fallback when config flags are off"],
      ["k", "localForageModule", "n(23): localForage module"],
      ["R", "localForage", "n.n(k): interop accessor; R.a is localForage"],
      ["F", "semverModule", "n(167): semver module"],
      ["U", "semver", "n.n(F): interop accessor; U.a.lt/valid"],
      ["q", "dataMigration", "n(256): backupOldData/clearAllData/track"],
      ["G", "legacyDataReader", "n(163): reads v1 data (G.b)"],
      ["W", "wallpaperDataHelper", "n(384): custom color list / wallpaper URL parsing"],
      ["J", "apiClient", "n(22): login + weather API client"],
      ["u", "loadFallbackWallpaper", "loads a default wallpaper image, first load wins"],
      ["l", "loadLocalWallpaper", "loads the local wallpaper from base64"],
      ["f", "loadOnlineWallpaper", "loads an online wallpaper URL if reachable, else local"],
      ["h", "initWallpaper", "initializes wallpaper by type (local/bing/cloud/color/auto/default)"],
      ["_", "renderCountBadge", "renders the red count badge (todos/gmail)"],
      ["E", "renderSiteIconsHtml", "renders the site icon grid HTML"],
      ["x", "renderSiteGrid", "renders the first-screen site grid + pagination"],
      ["T", "revealTopBarButtons", "reveals top-bar buttons (setting/home/AI/ICP/update)"],
      ["N", "renderFaviconImg", "renders a favicon <img> for a URL"],
      ["j", "renderBookmarkItem", "renders one top bookmark item"],
      ["C", "renderTopBars", "renders the top bookmark / top-sites bars"],
      ["D", "applyLayoutAndRenderFirstScreen", "computes layout CSS vars + renders the first screen"],
      ["L", "legacyStoreKeys", "store keys read for migration snapshots"],
      ["P", "readIndexedDbStores", "reads legacy stores from IndexedDB"],
      ["M", "readLocalStorageStores", "reads legacy stores from localStorage"],
      ["B", "migrateHook10063", 'migration hook "hook10063" (v10.0.63)'],
      ["$", "migrateHook10070", 'migration hook "hook10070" (v10.0.70)'],
      ["V", "plainTextSnippet", "first 20 chars of plain text from HTML"],
      ["z", "defaultV2Settings", "default _v2Setting {searchSuggest, startAnimation, isHideIconName}"],
      ["Y", "migrateV1IconsToSites", "converts v1 icon pages to v2 sites"],
      ["H", "migrateV1DataToV2Stores", "converts v1 data to v2 store records"],
      ["X", "readV1Data", "reads v1 data (chrome.storage + legacy reader)"],
      ["K", "writeV2Stores", "writes v2 records into the stores"],
      ["Q", "saveUserStore", "writes the user store record"],
      ["Z", "restoreLoginSession", "restores the login session via loginWithUid"],
      ["tt", "refreshWeatherStore", "refreshes the weather store from saved cities"],
      ["et", "migratePreV10Data", "pre-v10 data migration (X -> H -> K)"],
      ["nt", "migrateHook10", 'migration hook "hook10" (v10.0.0)'],
      ["rt", "migrateHook1036", 'migration hook "hook1036" (v10.0.36)'],
      ["it", "migrateHook1040", 'migration hook "hook1040" (v10.0.40)'],
      ["ot", "runDataMigrations", "snapshots data then runs the 5 migration hooks in order"],
      ["at", "runTabUpdater", "tab updater: runs migrations under the tabUpdater lock"],
    ]},
  ],
  "user-register.js": [
    { id: "reg-entry", module: 596, within: { type: "directChildFunction" }, renames: [
      ["t", "initI18n", "destructured initI18n from i18n chunk (module 6)"],
    ]},
  ],
  "user-setting.js": [
    { id: "set-entry", module: 597, within: { type: "directChildFunction" }, renames: [
      ["t", "initI18n", "destructured initI18n from i18n chunk (module 6)"],
    ]},
  ],
  "find-password.js": [
    { id: "find-entry", module: 561, within: { type: "directChildFunction" }, renames: [
      ["t", "initI18n", "destructured initI18n from i18n chunk (module 6)"],
    ]},
  ],
  "modify-password.js": [
    { id: "mod-entry", module: 562, within: { type: "directChildFunction" }, renames: [
      ["t", "initI18n", "destructured initI18n from i18n chunk (module 6)"],
    ]},
  ],
  "reset-password.js": [
    { id: "reset-entry", module: 595, within: { type: "directChildFunction" }, renames: [
      ["t", "initI18n", "destructured initI18n from i18n chunk (module 6)"],
    ]},
  ],
};

// ---------------------------------------------------------------- helpers
function fail(msg) {
  console.error("ERROR: " + msg);
  process.exit(1);
}

function findModulesContainer(ast) {
  let best = null;
  traverse(ast, {
    CallExpression(path) {
      const callee = path.node.callee;
      if (callee.type !== "FunctionExpression") return;
      const arg = path.node.arguments[0];
      if (!arg) return;
      let count = 0, kind = null;
      if (arg.type === "ObjectExpression") {
        count = arg.properties.filter((p) => p.type === "ObjectProperty" && p.key.type === "NumericLiteral" && p.value.type === "FunctionExpression").length;
        kind = "object";
      } else if (arg.type === "ArrayExpression") {
        count = arg.elements.filter((e) => e && e.type === "FunctionExpression").length;
        kind = "array";
      }
      if (count >= 1 && (!best || count > best.count)) best = { node: arg, kind, count };
    },
  });
  return best;
}


// collect function paths under rootPath (inclusive) matching a predicate
function collectFunctions(rootPath, pred) {
  const out = [];
  if (rootPath.isFunction() && pred(rootPath)) out.push(rootPath);
  rootPath.traverse({
    Function(path) {
      if (pred(path)) out.push(path);
    },
  });
  return out;
}

function smallestByRange(paths) {
  return paths.sort((a, b) => (a.node.end - a.node.start) - (b.node.end - b.node.start))[0];
}

function findScope(job, moduleFnPath, located) {
  const root = job.parent ? located[job.parent] : moduleFnPath;
  if (!root) fail(`job ${job.id}: parent scope "${job.parent}" not located yet`);
  const w = job.within;
  switch (w.type) {
    case "module":
      return moduleFnPath;
    case "directChildFunction": {
      const cands = collectFunctions(root, (p) => p !== root && p.scope.parent === root.scope);
      if (cands.length !== 1) fail(`job ${job.id}: expected exactly 1 direct child function, found ${cands.length}`);
      return cands[0];
    }
    case "function": {
      const cands = collectFunctions(root, (p) => p.node.id && p.node.id.name === w.name);
      if (cands.length !== 1) fail(`job ${job.id}: expected exactly 1 function named "${w.name}", found ${cands.length}`);
      return cands[0];
    }
    case "variable": {
      let found = null, count = 0;
      root.traverse({
        VariableDeclarator(path) {
          if (path.node.id.type === "Identifier" && path.node.id.name === w.name && path.node.init && path.node.init.type && path.node.init.type.endsWith("FunctionExpression")) {
            found = path.get("init");
            count++;
          }
        },
      });
      if (count !== 1 || !found) fail(`job ${job.id}: expected exactly 1 function variable "${w.name}", found ${count}`);
      return found;
    }
    case "method": {
      let found = null, count = 0;
      root.traverse({
        "ClassMethod|ObjectMethod"(path) {
          const key = path.node.key;
          const name = key.type === "Identifier" ? key.name : key.type === "StringLiteral" ? key.value : null;
          if (name === w.name) { found = path; count++; }
        },
      });
      if (count !== 1 || !found) fail(`job ${job.id}: expected exactly 1 method "${w.name}", found ${count}`);
      return found;
    }
    case "property": {
      let found = null, count = 0;
      root.traverse({
        ClassProperty(path) {
          const key = path.node.key;
          const name = key.type === "Identifier" ? key.name : key.type === "StringLiteral" ? key.value : null;
          if (name === w.name && path.node.value && path.node.value.type.endsWith("FunctionExpression")) {
            found = path.get("value");
            count++;
          }
        },
      });
      if (count !== 1 || !found) fail(`job ${job.id}: expected exactly 1 function property "${w.name}", found ${count}`);
      return found;
    }
    case "assignedProperty": {
      // this.<name> = <function> assignment (e.g. in a constructor)
      let found = null, count = 0;
      root.traverse({
        AssignmentExpression(path) {
          const left = path.node.left;
          if (left.type === "MemberExpression" && left.object.type === "ThisExpression") {
            const prop = left.property;
            const name = prop.type === "Identifier" ? prop.name : prop.type === "StringLiteral" ? prop.value : null;
            if (name === w.name && path.node.right && path.node.right.type.endsWith("FunctionExpression")) {
              found = path.get("right");
              count++;
            }
          }
        },
      });
      if (count !== 1 || !found) fail(`job ${job.id}: expected exactly 1 assigned property "this.${w.name} = fn", found ${count}`);
      return found;
    }
    case "containsString": {
      const cands = collectFunctions(root, (p) => {
        let hit = false;
        p.traverse({ StringLiteral(sp) { if (sp.node.value === w.value) hit = true; } });
        return hit;
      });
      if (!cands.length) fail(`job ${job.id}: no function contains string "${w.value}"`);
      return smallestByRange(cands);
    }
    case "containsMember": {
      const cands = collectFunctions(root, (p) => {
        let hit = false;
        p.traverse({
          MemberExpression(mp) {
            const prop = mp.node.property;
            const name = prop.type === "Identifier" ? prop.name : prop.type === "StringLiteral" ? prop.value : null;
            if (name === w.name) hit = true;
          },
        });
        return hit;
      });
      if (!cands.length) fail(`job ${job.id}: no function contains member ".${w.name}"`);
      return smallestByRange(cands);
    }
    case "blockContainsMember": {
      // smallest BlockStatement in the search root containing a
      // MemberExpression with that property name (e.g. an if-block that
      // declares block-scoped consts)
      const cands = [];
      root.traverse({
        BlockStatement(path) {
          let hit = false;
          path.traverse({
            MemberExpression(mp) {
              const prop = mp.node.property;
              const name = prop.type === "Identifier" ? prop.name : prop.type === "StringLiteral" ? prop.value : null;
              if (name === w.name) hit = true;
            },
          });
          if (hit) cands.push(path);
        },
      });
      if (!cands.length) fail(`job ${job.id}: no block contains member ".${w.name}"`);
      return smallestByRange(cands);
    }
    case "callArg": {
      let found = null, count = 0;
      root.traverse({
        CallExpression(path) {
          if (generate(path.node.callee).code === w.callee) {
            const arg = path.node.arguments[w.argIndex];
            if (arg && (arg.type === "FunctionExpression" || arg.type === "ArrowFunctionExpression")) {
              found = path.get(`arguments.${w.argIndex}`);
              count++;
            }
          }
        },
      });
      if (count !== 1 || !found) fail(`job ${job.id}: expected exactly 1 call "${w.callee}" with function arg ${w.argIndex}, found ${count}`);
      return found;
    }
    default:
      fail(`job ${job.id}: unknown locator type "${w.type}"`);
      return null;
  }
}

function processFile(file) {
  const base = file.split("/").pop();
  const jobs = JOBS[base];
  if (!jobs) fail(`no jobs defined for ${base}`);
  const code = fs.readFileSync(file, "utf8");
  const ast = parser.parse(code, { sourceType: "script" });
  const container = findModulesContainer(ast);
  if (!container) fail(`${base}: modules container not found`);
  console.log(`${base}: ${container.count} modules (${container.kind})`);

  // locate module function paths by id (cache)
  const modulePaths = new Map();
  function moduleFnPath(id) {
    if (modulePaths.has(id)) return modulePaths.get(id);
    let found = null;
    if (container.kind === "object") {
      for (const prop of container.node.properties) {
        if (prop.type === "ObjectProperty" && prop.key.type === "NumericLiteral" && prop.key.value === id && prop.value.type === "FunctionExpression") {
          // re-find the path via traverse on the container node
          break;
        }
      }
      traverse(ast, {
        ObjectProperty(path) {
          if (path.node.key.type === "NumericLiteral" && path.node.key.value === id && path.node.value.type === "FunctionExpression" && path.parent === container.node) {
            found = path.get("value");
          }
        },
      });
    } else {
      const el = container.node.elements[id];
      if (el && el.type === "FunctionExpression") {
        // find its path: traverse the container array
        traverse(ast, {
          FunctionExpression(path) {
            if (path.node === el) found = path;
          },
        });
      }
    }
    if (!found) fail(`${base}: module ${id} not found`);
    modulePaths.set(id, found);
    return found;
  }

  const located = {};
  let total = 0;
  for (const job of jobs) {
    const modulePath = moduleFnPath(job.module);
    const scopePath = findScope(job, modulePath, located);
    located[job.id] = scopePath;
    const scope = scopePath.scope;
    for (const [oldName, newName, meaning] of job.renames) {
      // getOwnBinding (not getBinding): the binding MUST be owned by this
      // scope. getBinding walks up the scope chain and would silently
      // rename an outer binding (e.g. the module's require function).
      const binding = scope.getOwnBinding(oldName);
      if (!binding) fail(`${base} job ${job.id}: binding "${oldName}" not owned by this scope (${meaning})`);
      if (scope.hasBinding(newName)) fail(`${base} job ${job.id}: new name "${newName}" already bound in this scope chain`);
      scope.rename(oldName, newName);
      console.log(`  [${job.id}] ${oldName} -> ${newName} (${binding.referencePaths.length} refs) // ${meaning}`);
      total++;
    }
  }
  const out = generate(ast, { retainLines: true }).code;
  fs.writeFileSync(file, out);
  console.log(`renamed ${total} locals in ${file}`);
}

// ---------------------------------------------------------------- main
const files = process.argv.slice(2);
if (!files.length) {
  console.error("usage: node rename-pages-workers.mjs <file> [...]");
  process.exit(2);
}
for (const file of files) processFile(file);
