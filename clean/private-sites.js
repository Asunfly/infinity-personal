/*
 * Private build: folders for added links, and the "secret garden".
 *
 * One file, three hosts: the new-tab page (extension and web), the toolbar
 * popup, and the extension service worker (importScripts). The upstream
 * bundles are minified, so scripts/patch.py and scripts/patch-web.py only
 * add small null-safe call sites (window.__IPS && ...); the behaviour lives
 * here.
 *
 * Folder choice: the add-link and edit-link forms get a folder field. The
 * choice travels with the submitted value as `__ipFolder` and is removed
 * again before the value is stored: "" keeps the link on the grid, a folder
 * id puts it into that folder, GARDEN_KEY into the secret garden.
 *
 * Secret garden: a folder with a fixed identity. While the setting
 * (setting.view.secretGarden) is on it sits in siteStore.sites like any
 * folder. While it is off the folder is taken out of `sites` and kept in
 * siteStore.secretGarden = {folder, pos}, so nothing that reads `sites`
 * (grid, search, first paint, "added" badges) can show it; `pos` puts it
 * back where it was. Both keys are persisted and backed up together.
 * normalize() keeps that invariant whatever changed it (the switch, a sync
 * merge, another tab, a link added from the popup).
 *
 * Sync: once a client is in step with the cloud, the cloud's garden simply
 * replaces the local one, like any other data. When the two meet for the
 * first time (sign-in, sync switched back on) there is no common history,
 * and the garden is usually hidden: whichever side "loses" the first-sync
 * choice would have its hidden links thrown away without the user ever
 * seeing them. So on a first sync both gardens are kept, whatever the
 * choice for the visible data.
 *
 * A stored link that still carries `__ipFolder` was saved by a part of the
 * client that does not know this helper: after an upgrade Chrome keeps
 * running the previous service worker until the extension is reloaded, and
 * that one appends a link added from the toolbar popup to the grid, choice
 * attached. normalize() carries such a choice out as soon as a page sees
 * it, so a link meant for the hidden garden does not stay on the grid.
 *
 * Uploading an icon image (uploadToken): upstream asks for the upload token
 * without a session, signed in or not. Here a signed-in client asks with
 * its session, so the image lands in the account's own space. Signed out,
 * the extension asks without one and names itself with the key the server
 * wrote into this file when it packaged the extension; the server accepts
 * such uploads only from its own package. The web edition is used signed
 * in and has no key, so there the request is not repeated.
 *
 * A picture into a note (attachNotes): upstream has a toolbar button for
 * it. With a mouse and a keyboard the notes panel also takes a picture that
 * is pasted into the note and image files that are dropped on the panel;
 * both end in the editor's own routine for the button.
 */
(function (root) {
  "use strict";

  if (!root || root.__IPS) return;
  var GARDEN_UUID = "folder-secret-garden";
  var GARDEN_ID = "folderId-secret-garden";
  var GARDEN_KEY = "__secret_garden__";
  var FOLDER_FIELD = "__ipFolder";

  /* Replaced by the backend when it builds the extension package
   * (backend/src/extension-package.js). Left as it is in rebuild/ and in
   * the web edition, which therefore have no key. */
  var EXTENSION_KEY = "%%IP_EXTENSION_KEY%%";
  if (EXTENSION_KEY.charAt(0) === "%") EXTENSION_KEY = "";
  var IS_EXTENSION = false;
  try {
    IS_EXTENSION = !!(root.chrome && root.chrome.runtime && root.chrome.runtime.id);
  } catch (e) {/* a plain page */}

  /* ---------------- text ---------------- */
  var TEXT = {
    "zh-CN": {
      folder: "文件夹",
      noFolder: "不放入文件夹",
      secretGarden: "秘密花园",
      addedHidden: "已添加到秘密花园（当前已隐藏，可在“设置 → 视图”中开启显示）",
      loginToUpload: "请先登录后再上传图片",
      notePictureHint: "插入图片（也可以按 {key} 粘贴，或把图片拖进笔记）",
      notePictureDrop: "松开鼠标，把图片插入笔记",
      notePictureOnly: "只能插入 PNG、JPG、GIF、WebP 图片",
      weatherStale: "（缓存数据，可能已过期）"
    },
    "zh-TW": {
      folder: "資料夾",
      noFolder: "不放入資料夾",
      secretGarden: "秘密花園",
      addedHidden: "已加入秘密花園（目前已隱藏，可在「設定 → 檢視」中開啟顯示）",
      loginToUpload: "請先登入後再上傳圖片",
      notePictureHint: "插入圖片（也可以按 {key} 貼上，或把圖片拖進筆記）",
      notePictureDrop: "放開滑鼠，把圖片插入筆記",
      notePictureOnly: "只能插入 PNG、JPG、GIF、WebP 圖片",
      weatherStale: "（快取資料，可能已過期）"
    },
    en: {
      folder: "Folder",
      noFolder: "No folder",
      secretGarden: "Secret Garden",
      addedHidden: "Added to the Secret Garden (hidden now; turn it on in Settings → View)",
      loginToUpload: "Please sign in to upload images",
      notePictureHint: "Insert a picture (or paste one with {key}, or drop it on the note)",
      notePictureDrop: "Drop to put the picture into the note",
      notePictureOnly: "Only PNG, JPG, GIF and WebP pictures can be added",
      weatherStale: " (cached, may be outdated)"
    }
  };
  function lang() {
    var code = "";
    try {
      if (root.chrome && root.chrome.i18n && root.chrome.i18n.getUILanguage) code = root.chrome.i18n.getUILanguage();
    } catch (e) {/* not an extension context */}
    try {
      if (!code && root.localStorage) code = root.localStorage.getItem("langCode") || "";
    } catch (e) {/* storage unavailable */}
    if (!code && root.navigator) code = root.navigator.language || "";
    code = String(code).replace("_", "-");
    if (/^zh-(TW|HK|MO|Hant)/i.test(code)) return "zh-TW";
    if (/^zh/i.test(code)) return "zh-CN";
    return "en";
  }
  function t(key) {
    var table = TEXT[lang()] || TEXT.en;
    return table[key] || TEXT.en[key] || key;
  }

  /* ---------------- plain data ----------------
   * These work on plain arrays and on MobX observables alike; callers that
   * hold observables wrap the mutating ones in an action. */
  function isGarden(item) {
    return !!item && item.uuid === GARDEN_UUID;
  }
  function isFolder(item) {
    return !!item && !!item.children;
  }
  function plain(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }
  function newGarden() {
    return {
      name: t("secretGarden"),
      uuid: GARDEN_UUID,
      id: GARDEN_ID,
      children: [],
      updatetime: Date.now()
    };
  }
  /** [page, index] of the first top-level item matching `test`, or null. */
  function findTop(sites, test) {
    if (!sites) return null;
    for (var p = 0; p < sites.length; p++) {
      var page = sites[p];
      if (!page) continue;
      for (var i = 0; i < page.length; i++) {
        if (page[i] && test(page[i])) return [p, i];
      }
    }
    return null;
  }
  function findGarden(sites) {
    return findTop(sites, isGarden);
  }
  function findFolder(sites, id) {
    return findTop(sites, function (item) {
      return isFolder(item) && item.id === id;
    });
  }
  /** Where a site lives: {indexs:[p,i] | [p,i,c], folder} or null. */
  function locate(sites, id) {
    if (!sites || !id) return null;
    for (var p = 0; p < sites.length; p++) {
      var page = sites[p] || [];
      for (var i = 0; i < page.length; i++) {
        var item = page[i];
        if (!item) continue;
        if (item.id === id) return {
          indexs: [p, i],
          folder: null
        };
        if (item.children) {
          for (var c = 0; c < item.children.length; c++) {
            if (item.children[c] && item.children[c].id === id) return {
              indexs: [p, i, c],
              folder: item
            };
          }
        }
      }
    }
    return null;
  }
  /** Children of both folders, `a` first; for a shared id the newer one wins. */
  function unionGarden(a, b) {
    if (!a) return b ? plain(b) : null;
    if (!b) return plain(a);
    var out = plain(a);
    var other = plain(b);
    if ((other.updatetime || 0) > (out.updatetime || 0)) {
      out.name = other.name;
      out.updatetime = other.updatetime;
    }
    out.children = out.children || [];
    var byId = {};
    out.children.forEach(function (child, index) {
      if (child && child.id) byId[child.id] = index;
    });
    (other.children || []).forEach(function (child) {
      if (!child) return;
      if (child.id && byId[child.id] !== undefined) {
        var mine = out.children[byId[child.id]];
        if ((child.updatetime || 0) > (mine.updatetime || 0)) out.children[byId[child.id]] = child;
      } else {
        out.children.push(child);
      }
    });
    return out;
  }
  /** Remove every garden folder from `sites`; returns {folder, pos} or null. */
  function takeGarden(sites) {
    var found = null;
    var at = findGarden(sites);
    while (at) {
      var removed = sites[at[0]].splice(at[1], 1)[0];
      found = found ? {
        folder: unionGarden(found.folder, removed),
        pos: found.pos
      } : {
        folder: plain(removed),
        pos: [at[0], at[1]]
      };
      at = findGarden(sites);
    }
    return found;
  }
  function stashOf(value) {
    var s = value ? plain(value) : null;
    return s && s.folder && isGarden(s.folder) ? {
      folder: s.folder,
      pos: Array.isArray(s.pos) && s.pos.length === 2 ? s.pos : null
    } : null;
  }
  /** Insert `folder` at `pos`, clamped to what exists now. Returns the page. */
  function insertAt(sites, pos, folder) {
    if (!sites.length) {
      sites.push([folder]);
      return 0;
    }
    var p = pos ? Number(pos[0]) || 0 : sites.length - 1;
    if (p >= sites.length) {
      sites.push([folder]);
      return sites.length - 1;
    }
    if (p < 0) p = 0;
    var page = sites[p];
    var i = pos ? Number(pos[1]) || 0 : page.length;
    page.splice(Math.max(0, Math.min(i, page.length)), 0, folder);
    return p;
  }
  /** Folder choices for a form: [{key, name}], garden last and always there. */
  function folderList(sites) {
    var list = [];
    var seen = {};
    (sites || []).forEach(function (page) {
      (page || []).forEach(function (item) {
        if (!isFolder(item) || isGarden(item) || !item.id) return;
        var name = String(item.name || t("folder"));
        seen[name] = (seen[name] || 0) + 1;
        list.push({
          key: item.id,
          name: seen[name] > 1 ? name + " (" + seen[name] + ")" : name
        });
      });
    });
    return [{
      key: "",
      name: t("noFolder")
    }].concat(list, [{
      key: GARDEN_KEY,
      name: t("secretGarden")
    }]);
  }
  /** Take the transient folder choice off a submitted value. */
  function takeFolder(value) {
    if (!value || typeof value !== "object" || !(FOLDER_FIELD in value)) return undefined;
    var key = value[FOLDER_FIELD];
    delete value[FOLDER_FIELD];
    return typeof key === "string" ? key : undefined;
  }
  function isPending(item) {
    return !!item && item[FOLDER_FIELD] !== undefined;
  }
  function hasPending(sites) {
    return !!findTop(sites, isPending);
  }
  /**
   * Carry out the folder choices still attached to top-level links (see the
   * note at the top). `readStash()` returns the hidden garden as plain data
   * or null, `writeStash(stash)` stores it. Returns true when a link moved.
   */
  function settlePending(sites, readStash, writeStash) {
    var moved = false;
    var at = findTop(sites, isPending);
    for (var guard = 0; at && guard < 1000; guard++) {
      var item = sites[at[0]][at[1]];
      var key = takeFolder(item);
      var toGarden = key === GARDEN_KEY;
      if (key && !isFolder(item) && (toGarden || findFolder(sites, key))) {
        var site = plain(item);
        sites[at[0]].splice(at[1], 1);
        var target = toGarden ? findGarden(sites) : findFolder(sites, key);
        if (target) {
          sites[target[0]][target[1]].children.push(site);
        } else {
          var stash = readStash() || {
            folder: newGarden(),
            pos: null
          };
          stash.folder.children.push(site);
          writeStash(stash);
        }
        moved = true;
      }
      at = findTop(sites, isPending);
    }
    return moved;
  }
  /**
   * Service worker (toolbar popup "add"): put `site` into the chosen folder
   * inside the stored site data {sites, secretGarden}. Returns true when it
   * did; false means "no folder chosen, or it is gone" and the caller keeps
   * its default append. The transient field is removed either way.
   */
  function placeInData(data, site) {
    var key = takeFolder(site);
    if (!key || !data || !Array.isArray(data.sites)) return false;
    if (key === GARDEN_KEY) {
      var at = findGarden(data.sites);
      if (at) {
        data.sites[at[0]][at[1]].children.push(site);
      } else {
        var stash = stashOf(data.secretGarden) || {
          folder: newGarden(),
          pos: null
        };
        stash.folder.children.push(site);
        data.secretGarden = stash;
      }
      return true;
    }
    var folderAt = findFolder(data.sites, key);
    if (!folderAt) return false;
    data.sites[folderAt[0]][folderAt[1]].children.push(site);
    return true;
  }

  /* ---------------- page: stores ---------------- */
  var deps = null;
  var dispose = null;
  var syncDeps = null;
  var watchdogDispose = null;
  var onlineAttached = false;
  var onlineTimer = 0;
  function mobxRef() {
    return deps && deps.mobx || syncDeps && syncDeps.mobx || null;
  }
  function act(fn) {
    var m = mobxRef();
    return m && m.i ? m.i(fn) : fn();
  }
  function toJS(value) {
    var m = mobxRef();
    return m && m.j ? m.j(value) : value;
  }
  function navigatorOnline() {
    try {
      return !(root.navigator && root.navigator.onLine === false);
    } catch (e) {
      return true;
    }
  }
  function triggerBackupNow(syncStore) {
    if (!syncStore) return;
    var pipe = syncStore.autoBackupPipe;
    if (pipe && Array.isArray(pipe.websocketKeys) && pipe.websocketKeys.length) {
      act(function () {
        pipe.timestamp = Math.max(Date.now(), (Number(pipe.timestamp) || 0) + 1);
      });
    }
    if (typeof syncStore.tiggerBackup === "function") syncStore.tiggerBackup();
  }
  function handleOnlineReconnect() {
    if (!syncDeps || !signedInAndSyncing()) return;
    watchdog.pipeAttempt = 0;
    if (onlineTimer && typeof root.clearTimeout === "function") {
      root.clearTimeout(onlineTimer);
      onlineTimer = 0;
    }
    var run = function (retry) {
      if (!syncDeps || !signedInAndSyncing()) return;
      var s = syncDeps.sync;
      if (!s || s.waitMergeId) return;
      activeUid(s);
      if (s.downloading || s.backuping) {
        if (retry < 3 && typeof root.setTimeout === "function") {
          onlineTimer = root.setTimeout(function () {
            onlineTimer = 0;
            run(retry + 1);
          }, 800);
        }
        return;
      }
      try {
        if (root.localStorage) root.localStorage.removeItem("lock-auto-recover");
      } catch (e) {}
      Promise.resolve().then(function () {
        return rehydrateDirtyKeys(s);
      }).then(function () {
        if (typeof s.getAutoLatest === "function") return s.getAutoLatest();
        return null;
      }).then(function () {
        return rehydrateDirtyKeys(s);
      }).then(function () {
        var pipe = s.autoBackupPipe;
        if (s.isRecovered && pipe && Array.isArray(pipe.websocketKeys) && pipe.websocketKeys.length && !s.downloading && !s.backuping) {
          try {
            if (root.localStorage) root.localStorage.removeItem("lock-auto-backup");
          } catch (e) {}
          triggerBackupNow(s);
        }
      }, function () {
        if (retry < 2 && typeof root.setTimeout === "function") {
          onlineTimer = root.setTimeout(function () {
            onlineTimer = 0;
            run(retry + 1);
          }, 1500);
        }
      });
    };
    if (typeof root.setTimeout === "function") {
      onlineTimer = root.setTimeout(function () {
        onlineTimer = 0;
        run(0);
      }, 250);
    } else {
      run(0);
    }
  }
  function attachApi(http, apiBase) {
    if (http && typeof http.post === "function") apiTransport.http = http;
    if (typeof apiBase === "string" && apiBase) apiTransport.apiBase = apiBase;
  }
  /** Called by the bundle once the sync store exists. `stores` are the
   * stores it backs up (site, setting, note, ...). */
  function attachSync(syncStore, getUserStore, stores, mobx, syncApi) {
    if (!syncStore) return;
    syncDeps = {
      sync: syncStore,
      user: getUserStore,
      stores: stores || [],
      mobx: mobx || null,
      api: syncApi || null
    };
    flushPreAttachPipe(syncStore);
    if (!onlineAttached && typeof root.addEventListener === "function") {
      onlineAttached = true;
      root.addEventListener("online", function () {
        handleOnlineReconnect();
      });
    }
    if (watchdogDispose) {
      try {
        watchdogDispose();
      } catch (e) {/* already disposed */}
      watchdogDispose = null;
    }
    if (mobx && typeof mobx.h === "function") {
      watchdogDispose = mobx.h(function () {
        var user = typeof getUserStore === "function" ? getUserStore() : null;
        var pipe = syncStore.autoBackupPipe;
        return [!!(user && user.isLogin), user && user.userInfo && user.userInfo.uid ? String(user.userInfo.uid) : "", !!syncStore.isOpenSync, !!syncStore.firstSync, !!syncStore.isRecovered, !!syncStore.waitMergeId, Array.isArray(syncStore.autosSyncList) ? syncStore.autosSyncList.length : -1, pipe && Array.isArray(pipe.websocketKeys) ? pipe.websocketKeys.length : 0].join("|");
      }, function () {
        flushPreAttachPipe(syncStore);
        ensureRecovered(syncStore);
      }, {
        fireImmediately: true,
        delay: 80
      });
    }
  }
  function signedInAndSyncing() {
    var user = syncDeps && typeof syncDeps.user === "function" ? syncDeps.user() : null;
    return !!(user && user.isLogin && syncDeps.sync.isOpenSync);
  }
  /** True while this client and the cloud have not been merged yet. */
  function firstSync() {
    try {
      return !!syncDeps && signedInAndSyncing() && !syncDeps.sync.isRecovered;
    } catch (e) {
      return false;
    }
  }

  /* ---------------- per-store watermarks, 3-way merge, CAS & two-tab recovery ---------------- */
  var STORE_REVS_PREFIX = "ips-store-revs:";
  var FRESH_REVS_PREFIX = "ips-fresh-revs:";
  var DIRTY_KEYS_PREFIX = "ips-dirty-keys:";
  var SYNC_BASE_PREFIX = "ips-sync-base:";
  var RECOVERED_PREFIX = "ips-recovered:";
  var INIT_LOCK_PREFIX = "ips-init-lock:";
  var BASE_TRACKED_KEYS = ["note", "todo", "weather", "setting"];
  var MAX_CONFLICT_RETRIES = 3;
  var serverStoreRevs = null;
  var serverFreshRevs = null;
  var lastSyncUid = "";
  var pipeKeyTs = {};
  var pipeKeyExpectedRev = {};
  var lastUploadedAttemptTs = {};
  var pendingPreAttachPipe = {};
  var conflictForceMergeKeys = null;
  var conflictKnownAutoIds = null;
  var requeued = {};
  var requeueRetries = 0;
  var stalePullTimer = 0;
  var apiTransport = {
    http: null,
    apiBase: ""
  };
  var watchdog = {
    uid: "",
    recAttempt: 0,
    emptyAttempt: 0,
    pipeAttempt: 0,
    recTimer: 0,
    emptyTimer: 0,
    pipeTimer: 0
  };
  function hashString(str) {
    var s = String(str || "");
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul ? Math.imul(h, 16777619) : h * 16777619 | 0;
    }
    return (h >>> 0).toString(16) + ":" + s.length;
  }
  function noteTimestamp(note) {
    if (!note || typeof note !== "object") return 0;
    var u = Number(note.updatetime);
    if (isFinite(u) && u > 0) return u;
    var t = Number(note.time);
    return isFinite(t) && t > 0 ? t : 0;
  }
  function todoTimestamp(todo) {
    if (!todo || typeof todo !== "object") return 0;
    var u = Number(todo.updatetime);
    if (isFinite(u) && u > 0) return u;
    var t = Number(todo.time);
    return isFinite(t) && t > 0 ? t : 0;
  }
  function noteContentMatchesBase(item, baseItem) {
    if (!item || !baseItem) return false;
    if (String(item.title || "") !== String(baseItem.title || "")) return false;
    if ((Number(item.fontSize) || 14) !== (Number(baseItem.fontSize) || 14)) return false;
    if (typeof baseItem.__contentHash === "string") {
      return hashString(item.content || "") === baseItem.__contentHash;
    }
    return String(item.content || "") === String(baseItem.content || "");
  }
  function noteStickyMatchesBase(item, baseItem) {
    return !!(item && item.sticky) === !!(baseItem && baseItem.sticky);
  }
  function noteChangedSinceBase(item, baseItem) {
    return !noteContentMatchesBase(item, baseItem) || !noteStickyMatchesBase(item, baseItem);
  }
  function todoTextMatchesBase(item, baseItem) {
    if (!item || !baseItem) return false;
    return String(item.text || "") === String(baseItem.text || "") && String(item.dueDate || "") === String(baseItem.dueDate || "") && String(item.dueTime || "") === String(baseItem.dueTime || "") && (Number(item.dueTimestamp) || 0) === (Number(baseItem.dueTimestamp) || 0);
  }
  function todoDoneMatchesBase(item, baseItem) {
    return !!(item && item.done) === !!(baseItem && baseItem.done);
  }
  function todoChangedSinceBase(item, baseItem) {
    return !todoTextMatchesBase(item, baseItem) || !todoDoneMatchesBase(item, baseItem);
  }
  function compactNoteForBase(item, hashOnly) {
    var out = {
      id: item.id,
      title: String(item.title || ""),
      sticky: !!item.sticky,
      updatetime: noteTimestamp(item),
      fontSize: Number(item.fontSize) || 14
    };
    if (hashOnly) out.__contentHash = hashString(item.content || "");else out.content = String(item.content || "");
    return out;
  }
  function compactTodoForBase(item) {
    return {
      todoId: item.todoId,
      text: String(item.text || ""),
      done: !!item.done,
      updatetime: todoTimestamp(item),
      dueDate: String(item.dueDate || ""),
      dueTime: String(item.dueTime || ""),
      dueTimestamp: item.dueTimestamp == null ? null : item.dueTimestamp
    };
  }
  function readSyncBase(uid) {
    if (!uid) return {};
    try {
      var raw = root.localStorage && root.localStorage.getItem(SYNC_BASE_PREFIX + uid);
      var parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (e) {
      return {};
    }
  }
  function readSyncBaseStore(uid, key) {
    if (!uid || !key) return null;
    var all = readSyncBase(uid);
    return all && all[key] && typeof all[key] === "object" ? all[key] : null;
  }
  function isPlainObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function deepEqual(a, b) {
    if (a === b) return true;
    if (a !== a && b !== b) return true; // NaN
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    var aArr = Array.isArray(a);
    var bArr = Array.isArray(b);
    if (aArr !== bArr) return false;
    if (aArr) {
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) {
        if (!deepEqual(a[i], b[i])) return false;
      }
      return true;
    }
    var ak = Object.keys(a);
    var bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    for (var j = 0; j < ak.length; j++) {
      var k = ak[j];
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  function compactWeatherForBase(data) {
    if (!data || typeof data !== "object") return null;
    var list = Array.isArray(data.list) ? toJS(data.list) : [];
    var outList = [];
    list.forEach(function (c) {
      if (!c || typeof c !== "object" || !c.cid) return;
      outList.push({
        cid: String(c.cid),
        name: String(c.name || ""),
        top: c.top ? 1 : 0,
        open: c.open ? 1 : 0
      });
    });
    return {
      unit: data.unit !== undefined && data.unit !== null ? String(data.unit) : "celsius",
      list: outList
    };
  }
  function compactSettingForBase(data) {
    if (!data || typeof data !== "object") return null;
    var s = isPlainObject(data.setting) ? toJS(data.setting) : isPlainObject(data) ? toJS(data) : null;
    return s ? {
      setting: plain(s)
    } : null;
  }
  function isBaseTrackedKey(key) {
    return BASE_TRACKED_KEYS.indexOf(key) >= 0;
  }
  function writeSyncBaseStore(uid, key, data) {
    if (!uid || !key || !data || typeof data !== "object" || !root.localStorage) return;
    if (!isBaseTrackedKey(key)) return;
    var all = readSyncBase(uid);
    if (key === "note") {
      if (!Array.isArray(data.list)) return;
      var list = toJS(data.list).filter(function (n) {
        return n && typeof n === "object" && n.id;
      });
      all.note = {
        list: list.map(function (n) {
          return compactNoteForBase(n, false);
        })
      };
      try {
        root.localStorage.setItem(SYNC_BASE_PREFIX + uid, JSON.stringify(all));
      } catch (e) {
        try {
          all.note = {
            list: list.map(function (n) {
              return compactNoteForBase(n, true);
            })
          };
          root.localStorage.setItem(SYNC_BASE_PREFIX + uid, JSON.stringify(all));
        } catch (e2) {/* storage quota exceeded */}
      }
      return;
    }
    if (key === "todo") {
      if (!Array.isArray(data.todoList)) return;
      var tlist = toJS(data.todoList).filter(function (t) {
        return t && typeof t === "object" && t.todoId;
      });
      all.todo = {
        todoList: tlist.map(compactTodoForBase)
      };
      try {
        root.localStorage.setItem(SYNC_BASE_PREFIX + uid, JSON.stringify(all));
      } catch (e) {/* storage quota exceeded */}
      return;
    }
    if (key === "weather") {
      var wBase = compactWeatherForBase(data);
      if (!wBase) return;
      all.weather = wBase;
      try {
        root.localStorage.setItem(SYNC_BASE_PREFIX + uid, JSON.stringify(all));
      } catch (e) {/* storage quota exceeded */}
      return;
    }
    if (key === "setting") {
      var sBase = compactSettingForBase(data);
      if (!sBase) return;
      all.setting = sBase;
      try {
        root.localStorage.setItem(SYNC_BASE_PREFIX + uid, JSON.stringify(all));
      } catch (e) {/* storage quota exceeded */}
    }
  }
  /**
   * 3-way merge of note snapshots `{list, checkedId}` against an optional
   * last-synced `baseData`. When `baseData` is absent (e.g. legacy upgrade),
   * falls back to Wave 2 non-destructive 2-way merge so drafts are never lost.
   */
  function mergeNotes(localData, remoteData, baseData) {
    var localList = localData && Array.isArray(localData.list) ? localData.list : [];
    var remoteList = remoteData && Array.isArray(remoteData.list) ? remoteData.list : [];
    var hasBase = !!(baseData && Array.isArray(baseData.list));
    var baseById = {};
    if (hasBase) {
      baseData.list.forEach(function (item) {
        if (!item || typeof item !== "object" || !item.id) return;
        baseById[String(item.id)] = item;
      });
    }
    var remoteById = {};
    remoteList.forEach(function (item) {
      if (!item || typeof item !== "object" || !item.id) return;
      var id = String(item.id);
      if (!remoteById[id] || noteTimestamp(item) > noteTimestamp(remoteById[id])) {
        remoteById[id] = item;
      }
    });
    var merged = [];
    var seen = {};
    localList.forEach(function (item) {
      if (!item || typeof item !== "object") return;
      if (!item.id) {
        merged.push(plain(item));
        return;
      }
      var id = String(item.id);
      if (seen[id]) return;
      seen[id] = true;
      var r = remoteById[id];
      var b = hasBase ? baseById[id] : null;
      if (!r) {
        // Present locally, absent remotely.
        if (!b || noteChangedSinceBase(item, b)) {
          // Offline add OR offline edit beating stale online delete.
          merged.push(plain(item));
        }
        return;
      }
      if (!b) {
        merged.push(plain(noteTimestamp(r) > noteTimestamp(item) ? r : item));
        return;
      }
      var lChanged = noteChangedSinceBase(item, b);
      var rChanged = noteChangedSinceBase(r, b);
      if (lChanged && !rChanged) {
        merged.push(plain(item));
      } else if (rChanged && !lChanged) {
        merged.push(plain(r));
      } else if (!lChanged && !rChanged) {
        merged.push(plain(item));
      } else {
        // Both sides changed: preserve orthogonal content edit + sticky toggle.
        var lContent = !noteContentMatchesBase(item, b);
        var lSticky = !noteStickyMatchesBase(item, b);
        var rContent = !noteContentMatchesBase(r, b);
        var rSticky = !noteStickyMatchesBase(r, b);
        if (lContent && !lSticky && !rContent && rSticky) {
          var combinedL = plain(item);
          combinedL.sticky = !!r.sticky;
          combinedL.updatetime = Math.max(noteTimestamp(item), noteTimestamp(r));
          merged.push(combinedL);
        } else if (rContent && !rSticky && !lContent && lSticky) {
          var combinedR = plain(r);
          combinedR.sticky = !!item.sticky;
          combinedR.updatetime = Math.max(noteTimestamp(item), noteTimestamp(r));
          merged.push(combinedR);
        } else {
          merged.push(plain(noteTimestamp(r) > noteTimestamp(item) ? r : item));
        }
      }
    });
    remoteList.forEach(function (item) {
      if (!item || typeof item !== "object") return;
      if (!item.id) {
        merged.push(plain(item));
        return;
      }
      var id = String(item.id);
      if (seen[id]) return;
      seen[id] = true;
      var r = remoteById[id] || item;
      var b = hasBase ? baseById[id] : null;
      // Present remotely, absent locally.
      if (!b || noteChangedSinceBase(r, b)) {
        // Online add OR remote edit beating stale offline delete.
        merged.push(plain(r));
      }
    });
    var hasId = function (id) {
      return !!id && merged.some(function (n) {
        return n && n.id === id;
      });
    };
    var localChecked = localData && localData.checkedId;
    var remoteChecked = remoteData && remoteData.checkedId;
    var checkedId = hasId(localChecked) ? localChecked : hasId(remoteChecked) ? remoteChecked : merged[0] && merged[0].id || "";
    return {
      list: merged,
      checkedId: checkedId
    };
  }
  /**
   * 3-way merge of todo snapshots `{todoList}` against an optional last-synced
   * `baseData`. Falls back to non-destructive 2-way merge when `baseData` is absent.
   */
  function mergeTodos(localData, remoteData, baseData) {
    var localList = localData && Array.isArray(localData.todoList) ? localData.todoList : [];
    var remoteList = remoteData && Array.isArray(remoteData.todoList) ? remoteData.todoList : [];
    var hasBase = !!(baseData && Array.isArray(baseData.todoList));
    var baseById = {};
    if (hasBase) {
      baseData.todoList.forEach(function (item) {
        if (!item || typeof item !== "object" || !item.todoId) return;
        baseById[String(item.todoId)] = item;
      });
    }
    var remoteById = {};
    remoteList.forEach(function (item) {
      if (!item || typeof item !== "object" || !item.todoId) return;
      var id = String(item.todoId);
      if (!remoteById[id] || todoTimestamp(item) > todoTimestamp(remoteById[id])) {
        remoteById[id] = item;
      }
    });
    var merged = [];
    var seen = {};
    localList.forEach(function (item) {
      if (!item || typeof item !== "object") return;
      if (!item.todoId) {
        merged.push(plain(item));
        return;
      }
      var id = String(item.todoId);
      if (seen[id]) return;
      seen[id] = true;
      var r = remoteById[id];
      var b = hasBase ? baseById[id] : null;
      if (!r) {
        if (!b || todoChangedSinceBase(item, b)) {
          merged.push(plain(item));
        }
        return;
      }
      if (!b) {
        merged.push(plain(todoTimestamp(r) > todoTimestamp(item) ? r : item));
        return;
      }
      var lChanged = todoChangedSinceBase(item, b);
      var rChanged = todoChangedSinceBase(r, b);
      if (lChanged && !rChanged) {
        merged.push(plain(item));
      } else if (rChanged && !lChanged) {
        merged.push(plain(r));
      } else if (!lChanged && !rChanged) {
        merged.push(plain(item));
      } else {
        var lText = !todoTextMatchesBase(item, b);
        var lDone = !todoDoneMatchesBase(item, b);
        var rText = !todoTextMatchesBase(r, b);
        var rDone = !todoDoneMatchesBase(r, b);
        if (lText && !lDone && !rText && rDone) {
          var combinedL = plain(item);
          combinedL.done = !!r.done;
          combinedL.updatetime = Math.max(todoTimestamp(item), todoTimestamp(r));
          merged.push(combinedL);
        } else if (rText && !rDone && !lText && lDone) {
          var combinedR = plain(r);
          combinedR.done = !!item.done;
          combinedR.updatetime = Math.max(todoTimestamp(item), todoTimestamp(r));
          merged.push(combinedR);
        } else {
          merged.push(plain(todoTimestamp(r) > todoTimestamp(item) ? r : item));
        }
      }
    });
    remoteList.forEach(function (item) {
      if (!item || typeof item !== "object") return;
      if (!item.todoId) {
        merged.push(plain(item));
        return;
      }
      var id = String(item.todoId);
      if (seen[id]) return;
      seen[id] = true;
      var r = remoteById[id] || item;
      var b = hasBase ? baseById[id] : null;
      if (!b || todoChangedSinceBase(r, b)) {
        merged.push(plain(r));
      }
    });
    return {
      todoList: merged
    };
  }
  function weatherCityMetaChanged(item, baseItem) {
    if (!item || !baseItem) return true;
    if (String(item.name || "") !== String(baseItem.name || "")) return true;
    if (Boolean(item.top) !== Boolean(baseItem.top)) return true;
    if (Boolean(item.open) !== Boolean(baseItem.open)) return true;
    return false;
  }
  function weatherForecastScore(item) {
    if (!item || typeof item !== "object") return -1;
    var hasItems = Array.isArray(item.items) && item.items.length > 0;
    if (!hasItems) return 0;
    var ts = typeof item.updatedAt === "number" && isFinite(item.updatedAt) ? item.updatedAt : 1;
    return ts;
  }
  function mergeWeatherCity(localItem, remoteItem, baseItem) {
    var lScore = weatherForecastScore(localItem);
    var rScore = weatherForecastScore(remoteItem);
    var pickRemoteForecast = false;
    if (rScore > lScore) pickRemoteForecast = true;else if (rScore === lScore && localItem.stale === true && remoteItem.stale !== true) pickRemoteForecast = true;
    var out = plain(pickRemoteForecast ? remoteItem : localItem);
    var cid = String(localItem.cid || remoteItem.cid || "");
    if (cid) out.cid = cid;
    if (baseItem) {
      var lName = String(localItem.name || "");
      var rName = String(remoteItem.name || "");
      var bName = String(baseItem.name || "");
      out.name = rName !== bName && lName === bName ? rName : lName || rName;
      var lTop = localItem.top ? 1 : 0;
      var rTop = remoteItem.top ? 1 : 0;
      var bTop = baseItem.top ? 1 : 0;
      if (rTop !== bTop && lTop === bTop) out.top = rTop;else if (lTop !== bTop && rTop === bTop) out.top = lTop;else if (localItem.top !== undefined) out.top = lTop;else if (remoteItem.top !== undefined) out.top = rTop;
      var lOpen = localItem.open ? 1 : 0;
      var rOpen = remoteItem.open ? 1 : 0;
      var bOpen = baseItem.open ? 1 : 0;
      if (rOpen !== bOpen && lOpen === bOpen) out.open = rOpen;else if (lOpen !== bOpen && rOpen === bOpen) out.open = lOpen;else if (localItem.open !== undefined) out.open = lOpen;else if (remoteItem.open !== undefined) out.open = rOpen;
    } else {
      out.name = String(localItem.name || remoteItem.name || "");
      if (localItem.top !== undefined) out.top = localItem.top ? 1 : 0;else if (remoteItem.top !== undefined) out.top = remoteItem.top ? 1 : 0;
      if (localItem.open !== undefined) out.open = localItem.open ? 1 : 0;else if (remoteItem.open !== undefined) out.open = remoteItem.open ? 1 : 0;
    }
    return out;
  }
  /**
   * Field-level 3-way merge of weather snapshots `{list, unit}` against an
   * optional last-synced `baseData`. Preserves orthogonal unit changes and
   * added/deleted/pinned cities without overwriting the other device.
   */
  function mergeWeather(localData, remoteData, baseData) {
    var lUnit = localData && localData.unit !== undefined && localData.unit !== null ? String(localData.unit) : undefined;
    var rUnit = remoteData && remoteData.unit !== undefined && remoteData.unit !== null ? String(remoteData.unit) : undefined;
    var bUnit = baseData && baseData.unit !== undefined && baseData.unit !== null ? String(baseData.unit) : undefined;
    var unit;
    if (bUnit !== undefined) {
      var lUnitChanged = lUnit !== undefined && lUnit !== bUnit;
      var rUnitChanged = rUnit !== undefined && rUnit !== bUnit;
      if (rUnitChanged && !lUnitChanged) unit = rUnit;else if (lUnitChanged && !rUnitChanged) unit = lUnit;else if (lUnitChanged && rUnitChanged) unit = lUnit;else unit = lUnit !== undefined ? lUnit : rUnit !== undefined ? rUnit : bUnit;
    } else {
      unit = lUnit !== undefined ? lUnit : rUnit !== undefined ? rUnit : "celsius";
    }
    var localList = localData && Array.isArray(localData.list) ? localData.list : [];
    var remoteList = remoteData && Array.isArray(remoteData.list) ? remoteData.list : [];
    var hasBase = !!(baseData && Array.isArray(baseData.list));
    var baseList = hasBase ? baseData.list : [];
    var baseByCid = {};
    baseList.forEach(function (c) {
      if (!c || typeof c !== "object" || !c.cid) return;
      baseByCid[String(c.cid)] = c;
    });
    var remoteByCid = {};
    remoteList.forEach(function (c) {
      if (!c || typeof c !== "object" || !c.cid) return;
      var cid = String(c.cid);
      if (!remoteByCid[cid] || weatherForecastScore(c) > weatherForecastScore(remoteByCid[cid])) {
        remoteByCid[cid] = c;
      }
    });
    var merged = [];
    var seen = {};
    localList.forEach(function (item) {
      if (!item || typeof item !== "object") return;
      if (!item.cid) {
        merged.push(plain(item));
        return;
      }
      var cid = String(item.cid);
      if (seen[cid]) return;
      seen[cid] = true;
      var r = remoteByCid[cid];
      var b = hasBase ? baseByCid[cid] : null;
      if (!r) {
        if (!b || weatherCityMetaChanged(item, b)) {
          merged.push(plain(item));
        }
        return;
      }
      merged.push(mergeWeatherCity(item, r, b));
    });
    remoteList.forEach(function (item) {
      if (!item || typeof item !== "object") return;
      if (!item.cid) {
        merged.push(plain(item));
        return;
      }
      var cid = String(item.cid);
      if (seen[cid]) return;
      seen[cid] = true;
      var r = remoteByCid[cid] || item;
      var b = hasBase ? baseByCid[cid] : null;
      if (!b || weatherCityMetaChanged(r, b)) {
        merged.push(plain(r));
      }
    });
    if (hasBase && merged.length > 1) {
      var baseOrder = baseList.filter(function (c) {
        return c && c.cid;
      }).map(function (c) {
        return String(c.cid);
      });
      var localOrder = localList.filter(function (c) {
        return c && c.cid;
      }).map(function (c) {
        return String(c.cid);
      });
      var remoteOrder = remoteList.filter(function (c) {
        return c && c.cid;
      }).map(function (c) {
        return String(c.cid);
      });
      if (deepEqual(localOrder, baseOrder) && !deepEqual(remoteOrder, baseOrder)) {
        var rIdx = {};
        remoteOrder.forEach(function (cid, i) {
          rIdx[cid] = i;
        });
        merged.sort(function (a, b) {
          var ai = a && a.cid && Object.prototype.hasOwnProperty.call(rIdx, String(a.cid)) ? rIdx[String(a.cid)] : 1e9;
          var bi = b && b.cid && Object.prototype.hasOwnProperty.call(rIdx, String(b.cid)) ? rIdx[String(b.cid)] : 1e9;
          return ai - bi;
        });
      }
      var newlyPinned = merged.filter(function (c) {
        if (!c || !c.cid || !c.top) return false;
        var b = baseByCid[String(c.cid)];
        return !b || !b.top;
      });
      if (newlyPinned.length) {
        var keepCid = String(newlyPinned[0].cid);
        merged.forEach(function (c) {
          if (c && c.cid && String(c.cid) !== keepCid && c.top) c.top = 0;
        });
        merged = merged.filter(function (c) {
          return c && c.top;
        }).concat(merged.filter(function (c) {
          return !c || !c.top;
        }));
      }
    }
    return {
      list: merged,
      unit: unit
    };
  }
  function mergePlainObjects3Way(localVal, remoteVal, baseVal) {
    if (!isPlainObject(localVal) || !isPlainObject(remoteVal)) {
      if (baseVal !== undefined) {
        var lChanged = !deepEqual(localVal, baseVal);
        var rChanged = !deepEqual(remoteVal, baseVal);
        if (rChanged && !lChanged) return plain(remoteVal);
        return plain(localVal);
      }
      return plain(localVal !== undefined ? localVal : remoteVal);
    }
    var hasBaseObj = isPlainObject(baseVal);
    var keysMap = {};
    Object.keys(localVal).forEach(function (k) {
      keysMap[k] = true;
    });
    Object.keys(remoteVal).forEach(function (k) {
      keysMap[k] = true;
    });
    if (hasBaseObj) Object.keys(baseVal).forEach(function (k) {
      keysMap[k] = true;
    });
    var out = {};
    Object.keys(keysMap).forEach(function (k) {
      var hasL = Object.prototype.hasOwnProperty.call(localVal, k);
      var hasR = Object.prototype.hasOwnProperty.call(remoteVal, k);
      var hasB = hasBaseObj && Object.prototype.hasOwnProperty.call(baseVal, k);
      var l = hasL ? localVal[k] : undefined;
      var r = hasR ? remoteVal[k] : undefined;
      var b = hasB ? baseVal[k] : undefined;
      if (hasL && hasR) {
        if (isPlainObject(l) && isPlainObject(r)) {
          out[k] = mergePlainObjects3Way(l, r, isPlainObject(b) ? b : undefined);
        } else if (hasBaseObj) {
          var lc = !hasB || !deepEqual(l, b);
          var rc = !hasB || !deepEqual(r, b);
          out[k] = rc && !lc ? plain(r) : plain(l);
        } else {
          out[k] = plain(l);
        }
      } else if (hasL && !hasR) {
        if (!hasBaseObj || !hasB || !deepEqual(l, b)) out[k] = plain(l);
      } else if (!hasL && hasR) {
        if (!hasBaseObj || !hasB || !deepEqual(r, b)) out[k] = plain(r);
      }
    });
    return out;
  }
  /**
   * Recursive key-level 3-way merge of setting snapshots `{setting}` against an
   * optional last-synced `baseData`. Orthogonal toggles on different devices
   * both survive; true same-key conflicts prefer local.
   */
  function mergeSetting(localData, remoteData, baseData) {
    var lSet = localData && isPlainObject(localData.setting) ? localData.setting : isPlainObject(localData) ? localData : {};
    var rSet = remoteData && isPlainObject(remoteData.setting) ? remoteData.setting : isPlainObject(remoteData) ? remoteData : {};
    var bSet = baseData && isPlainObject(baseData.setting) ? baseData.setting : isPlainObject(baseData) ? baseData : undefined;
    return {
      setting: mergePlainObjects3Way(lSet, rSet, bSet)
    };
  }
  function normalizeStoreRevs(revs) {
    if (!revs || typeof revs !== "object" || Array.isArray(revs)) return null;
    var out = {};
    Object.keys(revs).forEach(function (k) {
      var v = revs[k];
      if (v !== null && v !== undefined && String(v) !== "") out[k] = String(v);
    });
    return out;
  }
  /**
   * Compare local per-store watermarks against server `store_revs`.
   * Returns null when `remoteRevs` is unavailable (legacy server fallback),
   * otherwise the list of store keys whose remote rev differs from local.
   */
  function staleStoreKeys(localRevs, remoteRevs, onlyKeys) {
    var remote = normalizeStoreRevs(remoteRevs);
    if (!remote) return null;
    var local = normalizeStoreRevs(localRevs) || {};
    var keys = Object.keys(remote);
    if (Array.isArray(onlyKeys) && onlyKeys.length) {
      keys = keys.filter(function (k) {
        return onlyKeys.indexOf(k) >= 0;
      });
    }
    return keys.filter(function (k) {
      return local[k] !== remote[k];
    });
  }
  function currentUid(allowLoggedOut) {
    try {
      var user = syncDeps && typeof syncDeps.user === "function" ? syncDeps.user() : null;
      if (!user || !allowLoggedOut && !user.isLogin) return "";
      var u = user.userInfo && user.userInfo.uid;
      return u ? String(u) : "";
    } catch (e) {
      return "";
    }
  }
  function resetSessionSyncMemory(syncStore) {
    serverStoreRevs = null;
    serverFreshRevs = null;
    pipeKeyTs = {};
    pipeKeyExpectedRev = {};
    lastUploadedAttemptTs = {};
    pendingPreAttachPipe = {};
    conflictForceMergeKeys = null;
    conflictKnownAutoIds = null;
    requeued = {};
    requeueRetries = 0;
    clearWatchdogTimers();
    watchdog.uid = "";
    watchdog.recAttempt = 0;
    watchdog.emptyAttempt = 0;
    watchdog.pipeAttempt = 0;
    if (stalePullTimer && typeof root.clearTimeout === "function") {
      root.clearTimeout(stalePullTimer);
      stalePullTimer = 0;
    }
    if (onlineTimer && typeof root.clearTimeout === "function") {
      root.clearTimeout(onlineTimer);
      onlineTimer = 0;
    }
    var s = syncStore || syncDeps && syncDeps.sync;
    if (s) {
      s._serverStoreRevs = null;
      s._serverFreshRevs = null;
    }
  }
  function trackActiveUid(uid, syncStore) {
    if (!uid) return "";
    var sUid = String(uid);
    if (lastSyncUid && lastSyncUid !== sUid) {
      resetSessionSyncMemory(syncStore);
    }
    lastSyncUid = sUid;
    return sUid;
  }
  function activeUid(syncStore) {
    var u = currentUid(false);
    return u ? trackActiveUid(u, syncStore) : "";
  }
  function readLocalStoreRevs(uid) {
    if (!uid) return {};
    try {
      var raw = root.localStorage && root.localStorage.getItem(STORE_REVS_PREFIX + uid);
      return raw ? normalizeStoreRevs(JSON.parse(raw)) || {} : {};
    } catch (e) {
      return {};
    }
  }
  function writeLocalStoreRevs(uid, revs) {
    if (!uid) return;
    try {
      if (root.localStorage) {
        root.localStorage.setItem(STORE_REVS_PREFIX + uid, JSON.stringify(normalizeStoreRevs(revs) || {}));
      }
    } catch (e) {/* storage unavailable */}
  }
  function readLocalFreshRevs(uid) {
    if (!uid) return {};
    try {
      var raw = root.localStorage && root.localStorage.getItem(FRESH_REVS_PREFIX + uid);
      return raw ? normalizeStoreRevs(JSON.parse(raw)) || {} : {};
    } catch (e) {
      return {};
    }
  }
  function writeLocalFreshRevs(uid, revs) {
    if (!uid) return;
    try {
      if (root.localStorage) {
        root.localStorage.setItem(FRESH_REVS_PREFIX + uid, JSON.stringify(normalizeStoreRevs(revs) || {}));
      }
    } catch (e) {/* storage unavailable */}
  }
  function effectiveLocalFreshRevs(uid) {
    var store = readLocalStoreRevs(uid);
    var fresh = readLocalFreshRevs(uid);
    return Object.assign({}, store, fresh);
  }
  function currentExpectedRev(uid, key) {
    if (!uid || !key) return "";
    var s = readLocalStoreRevs(uid);
    return s[key] ? String(s[key]) : "";
  }
  function staleDownloadKeys(uid, onlyKeys) {
    if (serverFreshRevs) {
      return staleStoreKeys(effectiveLocalFreshRevs(uid), serverFreshRevs, onlyKeys);
    }
    return staleStoreKeys(readLocalStoreRevs(uid), serverStoreRevs, onlyKeys);
  }
  function readDirtyKeys(uid) {
    if (!uid) return {};
    try {
      var raw = root.localStorage && root.localStorage.getItem(DIRTY_KEYS_PREFIX + uid);
      var parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      var out = {};
      Object.keys(parsed).forEach(function (k) {
        var v = Number(parsed[k]);
        if (k && isFinite(v) && v > 0) out[k] = v;
      });
      return out;
    } catch (e) {
      return {};
    }
  }
  function writeDirtyKeys(uid, map) {
    if (!uid || !root.localStorage) return;
    try {
      var clean = {};
      Object.keys(map || {}).forEach(function (k) {
        var v = Number(map[k]);
        if (k && isFinite(v) && v > 0) clean[k] = v;
      });
      if (!Object.keys(clean).length) {
        root.localStorage.removeItem(DIRTY_KEYS_PREFIX + uid);
      } else {
        root.localStorage.setItem(DIRTY_KEYS_PREFIX + uid, JSON.stringify(clean));
      }
    } catch (e) {/* storage unavailable */}
  }
  function markDirtyKey(uid, key, ts) {
    if (!uid || !key) return;
    var map = readDirtyKeys(uid);
    var stamp = Math.max(Number(ts) || Date.now(), map[key] || 0);
    map[key] = stamp;
    writeDirtyKeys(uid, map);
  }
  function clearDirtyKey(uid, key, maxTs) {
    if (!uid || !key) return;
    var map = readDirtyKeys(uid);
    if (!Object.prototype.hasOwnProperty.call(map, key)) return;
    if (maxTs && map[key] > maxTs) return;
    delete map[key];
    writeDirtyKeys(uid, map);
  }
  function storeSnapshot(store, key) {
    if (!store || !key) return null;
    if (key === "note") return {
      list: plain(toJS(store.list || [])),
      checkedId: store.checkedId || ""
    };
    if (key === "todo") return {
      todoList: plain(toJS(store.todoList || []))
    };
    if (key === "weather") return {
      list: plain(toJS(store.list || [])),
      unit: store.unit || "celsius"
    };
    if (key === "setting") return {
      setting: plain(toJS(store.setting || {}))
    };
    if (Array.isArray(store.backupValueKeys) && store.backupValueKeys.length) {
      var out = {};
      store.backupValueKeys.forEach(function (bk) {
        out[bk] = plain(toJS(store[bk]));
      });
      return out;
    }
    return null;
  }
  function storeDiffersFromBase(store, key, uid) {
    if (!store || !key || !uid || store.firstSync === false || !isBaseTrackedKey(key)) return false;
    var base = readSyncBaseStore(uid, key);
    if (!base) return false;
    if (key === "note") {
      if (!Array.isArray(base.list)) return false;
      var lList = toJS(store.list || []).filter(function (n) {
        return n && typeof n === "object" && n.id;
      });
      if (lList.length !== base.list.length) return true;
      for (var i = 0; i < lList.length; i++) {
        if (String(lList[i].id) !== String(base.list[i].id)) return true;
        if (noteChangedSinceBase(lList[i], base.list[i])) return true;
      }
      return false;
    }
    if (key === "todo") {
      if (!Array.isArray(base.todoList)) return false;
      var tList = toJS(store.todoList || []).filter(function (t) {
        return t && typeof t === "object" && t.todoId;
      });
      if (tList.length !== base.todoList.length) return true;
      for (var j = 0; j < tList.length; j++) {
        if (String(tList[j].todoId) !== String(base.todoList[j].todoId)) return true;
        if (todoChangedSinceBase(tList[j], base.todoList[j])) return true;
      }
      return false;
    }
    if (key === "weather") {
      var curW = compactWeatherForBase({
        list: toJS(store.list || []),
        unit: store.unit
      });
      var baseW = compactWeatherForBase(base);
      return !deepEqual(curW, baseW);
    }
    if (key === "setting") {
      if (!isPlainObject(base.setting)) return false;
      return !deepEqual(plain(toJS(store.setting || {})), base.setting);
    }
    return false;
  }
  function pushBackup(key, data) {
    try {
      if (!key || typeof key !== "string") return false;
      var snap = plain(toJS(data));
      if (!syncDeps || !syncDeps.sync) {
        pendingPreAttachPipe[key] = {
          data: snap,
          ts: Date.now()
        };
        return true;
      }
      if (!signedInAndSyncing()) return true;
      var uid = activeUid(syncDeps.sync);
      var ts = Date.now();
      if (uid) {
        markDirtyKey(uid, key, ts);
      }
      var pushed = {};
      pushed[key] = snap;
      if (typeof syncDeps.sync.pushAutoBackupPipe === "function") {
        syncDeps.sync.pushAutoBackupPipe(pushed);
        return true;
      }
      return false;
    } catch (e) {
      return false;
    }
  }
  function flushPreAttachPipe(syncStore) {
    try {
      var s = syncStore || syncDeps && syncDeps.sync;
      if (!s || s.firstSync === false) return;
      if (!signedInAndSyncing()) {
        pendingPreAttachPipe = {};
        return;
      }
      var uid = activeUid(s);
      var keys = Object.keys(pendingPreAttachPipe);
      if (!keys.length) return;
      var pushed = {};
      keys.forEach(function (k) {
        var entry = pendingPreAttachPipe[k];
        if (!entry) return;
        pushed[k] = entry.data;
        if (uid) markDirtyKey(uid, k, entry.ts || Date.now());
      });
      pendingPreAttachPipe = {};
      if (Object.keys(pushed).length && typeof s.pushAutoBackupPipe === "function") {
        s.pushAutoBackupPipe(pushed);
      }
    } catch (e) {/* regular sync is unaffected */}
  }
  function rehydrateDirtyKeys(syncStore) {
    try {
      var s = syncStore || syncDeps && syncDeps.sync;
      if (!s || !signedInAndSyncing() || !s.isRecovered || s.waitMergeId) return Promise.resolve(false);
      flushPreAttachPipe(s);
      var uid = activeUid(s);
      if (!uid) return Promise.resolve(false);
      var dirtyMap = readDirtyKeys(uid);
      var stores = syncDeps && Array.isArray(syncDeps.stores) ? syncDeps.stores : [];
      var pipe = s.autoBackupPipe || {
        data: {},
        websocketKeys: []
      };
      var pipeKeys = Array.isArray(pipe.websocketKeys) ? pipe.websocketKeys : [];
      var pipeData = pipe.data || {};
      var toEnqueue = [];
      stores.forEach(function (st) {
        var key = st && st.backupFileKey;
        if (!key || st.firstSync === false) return;
        var alreadyInPipe = pipeKeys.indexOf(key) >= 0 && Object.prototype.hasOwnProperty.call(pipeData, key);
        if (alreadyInPipe) return;
        if (Object.prototype.hasOwnProperty.call(dirtyMap, key) || storeDiffersFromBase(st, key, uid)) {
          toEnqueue.push(st);
        }
      });
      if (!toEnqueue.length) return Promise.resolve(pipeKeys.length > 0);
      return Promise.all(toEnqueue.map(function (st) {
        var key = st.backupFileKey;
        var reader = typeof st.getBackupData === "function" ? Promise.resolve(st.getBackupData()).then(function (d) {
          return d !== undefined ? plain(toJS(d)) : storeSnapshot(st, key);
        }, function () {
          return storeSnapshot(st, key);
        }) : Promise.resolve(storeSnapshot(st, key));
        return reader.then(function (snap) {
          if (snap == null) return;
          markDirtyKey(uid, key, dirtyMap[key] || Date.now());
          if (typeof s.pushAutoBackupPipe === "function") {
            var p = {};
            p[key] = snap;
            s.pushAutoBackupPipe(p);
          } else {
            keepInPipe(s, key, snap);
          }
        });
      })).then(function () {
        return true;
      });
    } catch (e) {
      return Promise.resolve(false);
    }
  }
  function seedCleanSyncBases(syncStore, latestId) {
    try {
      var s = syncStore || syncDeps && syncDeps.sync;
      if (!s || !signedInAndSyncing() || !s.isRecovered || s.waitMergeId) return Promise.resolve();
      var uid = activeUid(s);
      if (!uid) return Promise.resolve();
      var stores = syncDeps && Array.isArray(syncDeps.stores) ? syncDeps.stores : [];
      var needsWait = stores.some(function (st) {
        return st && isBaseTrackedKey(st.backupFileKey) && st.firstSync === false;
      });
      var readyP = needsWait ? waitForStoresLoaded(3000) : Promise.resolve(true);
      return readyP.then(function () {
        if (!signedInAndSyncing() || !s.isRecovered || s.waitMergeId || activeUid(s) !== uid) return;
        var localRevs = readLocalStoreRevs(uid);
        var dirtyMap = readDirtyKeys(uid);
        var effectiveLatest = latestId || Array.isArray(s.autosSyncList) && s.autosSyncList[0] && String(s.autosSyncList[0].id || s.autosSyncList[0]._id || "") || "";
        stores.forEach(function (st) {
          var key = st && st.backupFileKey;
          if (!key || !isBaseTrackedKey(key) || st.firstSync === false) return;
          if (readSyncBaseStore(uid, key)) return;
          if (Object.prototype.hasOwnProperty.call(dirtyMap, key) || isStoreDirty(s, key)) return;
          var localRev = localRevs[key] || "";
          var remoteRev = serverStoreRevs && serverStoreRevs[key] ? String(serverStoreRevs[key]) : "";
          var cleanMatch = localRev && remoteRev && localRev === remoteRev || !remoteRev && s.syncId && effectiveLatest && String(s.syncId) === String(effectiveLatest);
          if (!cleanMatch) return;
          var snap = storeSnapshot(st, key);
          if (snap) writeSyncBaseStore(uid, key, snap);
        });
      });
    } catch (e) {
      return Promise.resolve();
    }
  }
  function fetchHistoricalBase(syncStore, uid, key) {
    try {
      if (!uid || !key || !syncDeps || !syncDeps.api || typeof syncDeps.api.getSyncDetail !== "function") {
        return Promise.resolve(null);
      }
      var baseRecordId = currentExpectedRev(uid, key) || (syncStore && syncStore.syncId ? String(syncStore.syncId) : "");
      if (!baseRecordId) return Promise.resolve(null);
      var remoteRev = serverStoreRevs && serverStoreRevs[key] ? String(serverStoreRevs[key]) : "";
      if (remoteRev && String(baseRecordId) === String(remoteRev)) return Promise.resolve(null);
      var autos = Array.isArray(syncStore && syncStore.autosSyncList) ? syncStore.autosSyncList : [];
      var knownIds = autos.map(function (rec) {
        return rec ? String(rec.id || rec._id || "") : "";
      }).filter(Boolean);
      if (Array.isArray(conflictKnownAutoIds) && conflictKnownAutoIds.length) {
        conflictKnownAutoIds.forEach(function (id) {
          if (id && knownIds.indexOf(id) === -1) knownIds.push(id);
        });
      }
      if (!knownIds.length || knownIds.indexOf(String(baseRecordId)) === -1) {
        return Promise.resolve(null);
      }
      return Promise.resolve(syncDeps.api.getSyncDetail(String(baseRecordId), "auto", key, "")).then(function (res) {
        if (res && !res.error && res.data && res.data[key]) return res.data[key];
        return null;
      }, function () {
        return null;
      });
    } catch (e) {
      return Promise.resolve(null);
    }
  }
  function resolveBaseForMerge(syncStore, uid, key) {
    var base = readSyncBaseStore(uid, key);
    if (base) return Promise.resolve(base);
    return fetchHistoricalBase(syncStore, uid, key);
  }
  var initLockOwned = {};
  function markSessionRecovered(uid) {
    try {
      if (!syncDeps || !signedInAndSyncing()) return;
      if (syncDeps.sync && syncDeps.sync.waitMergeId) return;
      var targetUid = uid ? trackActiveUid(uid, syncDeps.sync) : activeUid(syncDeps.sync);
      if (!targetUid) return;
      if (root.localStorage) root.localStorage.setItem(RECOVERED_PREFIX + targetUid, "1");
    } catch (e) {/* storage unavailable */}
  }
  function clearSessionRecovered(uid) {
    if (!uid) return;
    try {
      if (root.localStorage) root.localStorage.removeItem(RECOVERED_PREFIX + uid);
    } catch (e) {/* storage unavailable */}
  }
  function isSessionRecovered() {
    try {
      if (!syncDeps || !signedInAndSyncing()) return false;
      if (syncDeps.sync && syncDeps.sync.waitMergeId) return false;
      var uid = activeUid(syncDeps.sync);
      if (!uid) return false;
      return !!(root.localStorage && root.localStorage.getItem(RECOVERED_PREFIX + uid) === "1");
    } catch (e) {
      return false;
    }
  }
  function onRecoveredChange(syncStore, isRec) {
    try {
      if (isRec) {
        if (signedInAndSyncing() && !(syncStore && syncStore.waitMergeId)) {
          var uid = activeUid(syncStore);
          if (uid) markSessionRecovered(uid);
        }
      } else if (!signedInAndSyncing()) {
        var oldUid = currentUid(true) || lastSyncUid;
        if (oldUid) clearSessionRecovered(oldUid);
      }
      if (syncStore) ensureRecovered(syncStore);
    } catch (e) {/* regular sync is unaffected */}
  }
  function guardStoreRollback(store, incoming) {
    try {
      if (!incoming || typeof incoming !== "object") return;
      if (!Object.prototype.hasOwnProperty.call(incoming, "isRecovered")) return;
      if (incoming.isOpenSync === false || incoming.waitMergeId) return;
      if (!signedInAndSyncing()) return;
      if (incoming.isRecovered === false && isSessionRecovered()) {
        incoming.isRecovered = true;
      } else if (incoming.isRecovered === true && incoming.isOpenSync !== false && !incoming.waitMergeId) {
        var uid = activeUid(store);
        if (uid) markSessionRecovered(uid);
      }
    } catch (e) {/* regular sync is unaffected */}
  }
  function guardStoreWrite(store, payload) {
    try {
      if (!payload || typeof payload !== "object") return;
      if (!Object.prototype.hasOwnProperty.call(payload, "isRecovered")) return;
      if (payload.isOpenSync === false || payload.waitMergeId) return;
      if (payload.isRecovered === false && isSessionRecovered()) {
        payload.isRecovered = true;
        if (store && !store.isRecovered) {
          act(function () {
            store.isRecovered = true;
          });
        }
      } else if (payload.isRecovered === true && payload.isOpenSync !== false && !payload.waitMergeId && signedInAndSyncing()) {
        var uid = activeUid(store);
        if (uid) markSessionRecovered(uid);
      }
    } catch (e) {/* regular sync is unaffected */}
  }
  function beforeStoreRollback(skey, incoming, store) {
    guardStoreRollback(store, incoming, skey);
  }
  function beforeStoreWrite(skey, payload, store) {
    guardStoreWrite(store, payload, skey);
  }
  function acquireInitLock(uid, ttlMs) {
    if (!uid || !root.localStorage) return true;
    var ttl = ttlMs || 4500;
    try {
      var raw = root.localStorage.getItem(INIT_LOCK_PREFIX + uid);
      if (raw) {
        var own = initLockOwned[uid];
        if (!own || raw !== own) {
          var ts = Number(raw);
          if (!isFinite(ts) || ts <= 0) {
            try {
              ts = Number(JSON.parse(raw).ts) || 0;
            } catch (e) {
              ts = 0;
            }
          }
          if (ts > 0 && Date.now() - ts < ttl) return false;
        }
      }
      var stamp = String(Date.now());
      initLockOwned[uid] = stamp;
      root.localStorage.setItem(INIT_LOCK_PREFIX + uid, stamp);
      return true;
    } catch (e) {
      return true;
    }
  }
  function releaseInitLock(uid) {
    if (!uid || !root.localStorage) return;
    try {
      var raw = root.localStorage.getItem(INIT_LOCK_PREFIX + uid);
      var own = initLockOwned[uid];
      delete initLockOwned[uid];
      if (raw && (!own || raw === own)) {
        root.localStorage.removeItem(INIT_LOCK_PREFIX + uid);
      }
    } catch (e) {/* ignore */}
  }
  function clearWatchdogTimers() {
    if (typeof root.clearTimeout === "function") {
      if (watchdog.recTimer) {
        root.clearTimeout(watchdog.recTimer);
        watchdog.recTimer = 0;
      }
      if (watchdog.emptyTimer) {
        root.clearTimeout(watchdog.emptyTimer);
        watchdog.emptyTimer = 0;
      }
      if (watchdog.pipeTimer) {
        root.clearTimeout(watchdog.pipeTimer);
        watchdog.pipeTimer = 0;
      }
    }
  }
  function waitForStoresLoaded(timeoutMs) {
    var stores = syncDeps && Array.isArray(syncDeps.stores) ? syncDeps.stores : [];
    var ready = function () {
      return stores.every(function (s) {
        return !s || s.firstSync !== false;
      });
    };
    if (ready() || typeof root.setTimeout !== "function") return Promise.resolve(ready());
    return new Promise(function (resolve) {
      var deadline = Date.now() + (timeoutMs || 3000);
      var check = function () {
        if (ready() || Date.now() >= deadline) return resolve(ready());
        root.setTimeout(check, 80);
      };
      root.setTimeout(check, 80);
    });
  }
  function onEmptyCloud(syncStore) {
    if (!syncStore || !signedInAndSyncing()) return Promise.resolve();
    var uid = activeUid(syncStore);
    if (!uid) {
      if (typeof syncStore.tiggerBackup === "function") syncStore.tiggerBackup();
      return Promise.resolve();
    }
    var user = syncDeps && typeof syncDeps.user === "function" ? syncDeps.user() : null;
    var profileWait = Promise.resolve();
    if (user && user.userProfilePromise && typeof user.userProfilePromise.then === "function") {
      if (typeof root.setTimeout === "function") {
        profileWait = Promise.race([user.userProfilePromise.then(null, function () {}), new Promise(function (resolve) {
          root.setTimeout(resolve, 2000);
        })]);
      } else {
        profileWait = user.userProfilePromise.then(null, function () {});
      }
    }
    return profileWait.then(function () {
      return waitForStoresLoaded(3000);
    }).then(function () {
      if (!signedInAndSyncing() || Array.isArray(syncStore.autosSyncList) && syncStore.autosSyncList.length > 0) {
        return null;
      }
      var uInfo = user && user.userInfo || {};
      if (uInfo["auto-backup"] && !uInfo["backup-version-v2"] && typeof syncStore.getV1RemoteData === "function") {
        return syncStore.getV1RemoteData(uInfo.email ? "basic" : "pro");
      }
      markSessionRecovered(uid);
      if (typeof syncStore.changeRecoveredStatus === "function") syncStore.changeRecoveredStatus(true);
      if (!acquireInitLock(uid, 8000)) {
        ensureRecovered(syncStore);
        return null;
      }
      var pipe = syncStore.autoBackupPipe;
      if (pipe && Array.isArray(pipe.websocketKeys) && pipe.websocketKeys.length) {
        if (typeof syncStore.tiggerBackup === "function") syncStore.tiggerBackup();
        return null;
      }
      var stores = syncDeps && Array.isArray(syncDeps.stores) ? syncDeps.stores : [];
      var seedStore = stores.find(function (s) {
        return s && s.backupFileKey === "site";
      }) || stores[0];
      if (!seedStore || typeof seedStore.getBackupData !== "function" || typeof syncStore.pushAutoBackupPipe !== "function") {
        if (typeof syncStore.tiggerBackup === "function") syncStore.tiggerBackup();
        return null;
      }
      return Promise.resolve(seedStore.getBackupData()).then(function (snap) {
        if (!signedInAndSyncing() || Array.isArray(syncStore.autosSyncList) && syncStore.autosSyncList.length > 0) {
          releaseInitLock(uid);
          return null;
        }
        var currentPipe = syncStore.autoBackupPipe;
        if (!syncStore.backuping && (!currentPipe || !Array.isArray(currentPipe.websocketKeys) || !currentPipe.websocketKeys.length)) {
          var pushed = {};
          pushed[seedStore.backupFileKey] = plain(toJS(snap));
          syncStore.pushAutoBackupPipe(pushed);
        }
        if (typeof syncStore.tiggerBackup === "function") syncStore.tiggerBackup();
        return null;
      }, function () {
        releaseInitLock(uid);
      });
    });
  }
  function ensureRecovered(syncStore) {
    try {
      var s = syncStore || syncDeps && syncDeps.sync;
      if (!s) return;
      if (!signedInAndSyncing() || !s.firstSync || s.waitMergeId) {
        clearWatchdogTimers();
        return;
      }
      var uid = activeUid(s);
      if (!uid) return;
      if (watchdog.uid !== uid) {
        clearWatchdogTimers();
        watchdog.uid = uid;
        watchdog.recAttempt = 0;
        watchdog.emptyAttempt = 0;
        watchdog.pipeAttempt = 0;
      }
      var pipe = s.autoBackupPipe;
      var hasPendingPipe = !!(pipe && Array.isArray(pipe.websocketKeys) && pipe.websocketKeys.length > 0);
      var emptyCloud = Array.isArray(s.autosSyncList) && s.autosSyncList.length === 0;
      if (!s.isRecovered) {
        if (isSessionRecovered()) {
          if (typeof s.changeRecoveredStatus === "function") s.changeRecoveredStatus(true);
          if (hasPendingPipe && typeof s.tiggerBackup === "function") s.tiggerBackup();
          if (emptyCloud && !s.downloading && !s.backuping && typeof s.getAutoLatest === "function") {
            s.getAutoLatest();
          }
          return;
        }
        var recDelays = [1500, 3500, 7000];
        if (!watchdog.recTimer && watchdog.recAttempt < recDelays.length && typeof root.setTimeout === "function") {
          var recDelay = recDelays[watchdog.recAttempt];
          watchdog.recTimer = root.setTimeout(function () {
            watchdog.recTimer = 0;
            watchdog.recAttempt += 1;
            if (!signedInAndSyncing() || s.isRecovered || s.waitMergeId) return;
            if (isSessionRecovered()) {
              if (typeof s.changeRecoveredStatus === "function") s.changeRecoveredStatus(true);
              if (s.autoBackupPipe && Array.isArray(s.autoBackupPipe.websocketKeys) && s.autoBackupPipe.websocketKeys.length && typeof s.tiggerBackup === "function") {
                s.tiggerBackup();
              }
              return;
            }
            if (!s.downloading && !s.backuping && navigatorOnline()) {
              try {
                var lockTs = Number(root.localStorage && root.localStorage.getItem("lock-auto-recover")) || 0;
                if (!lockTs || Date.now() - lockTs >= 2500 || watchdog.recAttempt >= 2) {
                  if (root.localStorage) root.localStorage.removeItem("lock-auto-recover");
                }
              } catch (e) {}
              if (typeof s.getAutoLatest === "function") {
                Promise.resolve(s.getAutoLatest()).then(function () {
                  if (!s.isRecovered) ensureRecovered(s);
                }, function () {
                  if (!s.isRecovered) ensureRecovered(s);
                });
                return;
              }
            }
            ensureRecovered(s);
          }, recDelay);
        }
        return;
      }
      if (watchdog.recTimer && typeof root.clearTimeout === "function") {
        root.clearTimeout(watchdog.recTimer);
        watchdog.recTimer = 0;
      }
      watchdog.recAttempt = 0;
      if (emptyCloud) {
        var emptyDelays = [1500, 4000, 7500];
        if (!watchdog.emptyTimer && watchdog.emptyAttempt < emptyDelays.length && typeof root.setTimeout === "function") {
          var emptyDelay = emptyDelays[watchdog.emptyAttempt];
          watchdog.emptyTimer = root.setTimeout(function () {
            watchdog.emptyTimer = 0;
            watchdog.emptyAttempt += 1;
            if (!signedInAndSyncing() || !s.isRecovered || s.waitMergeId) return;
            if (!Array.isArray(s.autosSyncList) || s.autosSyncList.length > 0) return;
            if (!s.downloading && !s.backuping && navigatorOnline()) {
              var curPipe = s.autoBackupPipe;
              if (curPipe && Array.isArray(curPipe.websocketKeys) && curPipe.websocketKeys.length) {
                try {
                  var bLock = Number(root.localStorage && root.localStorage.getItem("lock-auto-backup")) || 0;
                  if (!bLock || Date.now() - bLock >= 3800) {
                    if (root.localStorage) root.localStorage.removeItem("lock-auto-backup");
                  }
                } catch (e) {}
                if (typeof s.tiggerBackup === "function") s.tiggerBackup();
              } else {
                try {
                  var rLock = Number(root.localStorage && root.localStorage.getItem("lock-auto-recover")) || 0;
                  if (!rLock || Date.now() - rLock >= 2500) {
                    if (root.localStorage) root.localStorage.removeItem("lock-auto-recover");
                  }
                } catch (e) {}
                if (typeof s.getAutoLatest === "function") {
                  Promise.resolve(s.getAutoLatest()).then(null, function () {});
                }
              }
            }
            ensureRecovered(s);
          }, emptyDelay);
        }
        return;
      }
      if (watchdog.emptyTimer && typeof root.clearTimeout === "function") {
        root.clearTimeout(watchdog.emptyTimer);
        watchdog.emptyTimer = 0;
      }
      watchdog.emptyAttempt = 0;
      if (!hasPendingPipe && navigatorOnline()) {
        rehydrateDirtyKeys(s).then(function (enqueued) {
          if (enqueued && signedInAndSyncing() && s.isRecovered && !s.waitMergeId && !s.downloading && !s.backuping) {
            triggerBackupNow(s);
          }
        });
      }
      if (hasPendingPipe) {
        if (!watchdog.pipeTimer && watchdog.pipeAttempt < 2 && typeof root.setTimeout === "function") {
          watchdog.pipeTimer = root.setTimeout(function () {
            watchdog.pipeTimer = 0;
            if (!signedInAndSyncing() || !s.isRecovered || s.waitMergeId) return;
            if (!navigatorOnline()) return;
            watchdog.pipeAttempt += 1;
            var curPipe = s.autoBackupPipe;
            if (!curPipe || !Array.isArray(curPipe.websocketKeys) || !curPipe.websocketKeys.length) return;
            if (!s.downloading && !s.backuping && Date.now() - Number(curPipe.timestamp || 0) >= 5500) {
              try {
                var bLock = Number(root.localStorage && root.localStorage.getItem("lock-auto-backup")) || 0;
                if (!bLock || Date.now() - bLock >= 4000) {
                  if (root.localStorage) root.localStorage.removeItem("lock-auto-backup");
                }
              } catch (e) {}
              triggerBackupNow(s);
            }
          }, 6500);
        }
      } else {
        if (watchdog.pipeTimer && typeof root.clearTimeout === "function") {
          root.clearTimeout(watchdog.pipeTimer);
          watchdog.pipeTimer = 0;
        }
        watchdog.pipeAttempt = 0;
      }
    } catch (e) {/* regular sync is unaffected */}
  }
  function clearStoreRevs(explicitUid) {
    resetSessionSyncMemory();
    var uids = {};
    [explicitUid, lastSyncUid, currentUid(false), currentUid(true)].forEach(function (u) {
      if (u) uids[String(u)] = true;
    });
    try {
      if (root.localStorage) {
        Object.keys(uids).forEach(function (u) {
          root.localStorage.removeItem(STORE_REVS_PREFIX + u);
          root.localStorage.removeItem(FRESH_REVS_PREFIX + u);
          root.localStorage.removeItem(DIRTY_KEYS_PREFIX + u);
          root.localStorage.removeItem(SYNC_BASE_PREFIX + u);
          root.localStorage.removeItem(RECOVERED_PREFIX + u);
          root.localStorage.removeItem(INIT_LOCK_PREFIX + u);
        });
      }
    } catch (e) {/* storage unavailable */}
    lastSyncUid = "";
  }
  function buildExpectedRevs(keysArg) {
    try {
      if (!syncDeps || !signedInAndSyncing()) return undefined;
      var uid = activeUid(syncDeps.sync);
      if (!uid) return undefined;
      var keys = Array.isArray(keysArg) ? keysArg.map(function (k) {
        return String(k || "").trim();
      }).filter(Boolean) : String(keysArg || "").split(",").map(function (k) {
        return k.trim();
      }).filter(Boolean);
      if (!keys.length) return undefined;
      var localStore = readLocalStoreRevs(uid);
      var out = {};
      keys.forEach(function (k) {
        out[k] = localStore[k] ? String(localStore[k]) : "";
      });
      return out;
    } catch (e) {
      return undefined;
    }
  }
  function buildExpectedRevsForAttempt(keysArg, usePinnedPipeRev) {
    var base = buildExpectedRevs(keysArg);
    if (!base || !usePinnedPipeRev) return base;
    Object.keys(base).forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(pipeKeyExpectedRev, k)) {
        base[k] = String(pipeKeyExpectedRev[k] || "");
      }
    });
    return base;
  }
  function onSyncList(data) {
    try {
      activeUid(syncDeps && syncDeps.sync);
      var revs = normalizeStoreRevs(data && data.store_revs);
      if (revs) {
        serverStoreRevs = revs;
      } else if (data && Array.isArray(data.auto) && data.auto.length === 0) {
        serverStoreRevs = {};
      }
      var fRevs = normalizeStoreRevs(data && data.fresh_revs);
      if (fRevs) {
        serverFreshRevs = fRevs;
      } else if (data && Array.isArray(data.auto) && data.auto.length === 0) {
        serverFreshRevs = {};
      } else if (revs && !Object.prototype.hasOwnProperty.call(data || {}, "fresh_revs")) {
        serverFreshRevs = null;
      }
      if (syncDeps && syncDeps.sync) {
        syncDeps.sync._serverStoreRevs = serverStoreRevs;
        syncDeps.sync._serverFreshRevs = serverFreshRevs;
      }
      cloudMissing(data && data.missing);
      var latestId = data && Array.isArray(data.auto) && data.auto[0] && (data.auto[0].id || data.auto[0]._id) ? String(data.auto[0].id || data.auto[0]._id) : "";
      if (syncDeps && syncDeps.sync && syncDeps.sync.isRecovered) {
        seedCleanSyncBases(syncDeps.sync, latestId);
      }
    } catch (e) {/* regular sync is unaffected */}
  }
  function onDownloadApplied(syncStore, keys, recordId, remoteMap, mergeType) {
    try {
      var uid = activeUid(syncStore);
      if (!uid || !Array.isArray(keys) || !keys.length) return;
      var localRevs = readLocalStoreRevs(uid);
      var localFresh = readLocalFreshRevs(uid);
      var fallback = recordId ? String(recordId) : "";
      var stores = syncDeps && Array.isArray(syncDeps.stores) ? syncDeps.stores : [];
      keys.forEach(function (k) {
        if (!k) return;
        if (serverStoreRevs && serverStoreRevs[k]) {
          localRevs[k] = String(serverStoreRevs[k]);
        } else if (!serverStoreRevs && fallback) {
          localRevs[k] = fallback;
        }
        if (serverFreshRevs && serverFreshRevs[k]) {
          localFresh[k] = String(serverFreshRevs[k]);
        } else if (!serverFreshRevs) {
          var fVal = serverStoreRevs && serverStoreRevs[k] ? String(serverStoreRevs[k]) : fallback;
          if (fVal) localFresh[k] = fVal;
        }
        delete pipeKeyExpectedRev[k];
        // Record common-ancestor snapshot for 3-way merge of note, todo, weather & setting
        // (skip choice 1 = "keep local", which overwrites cloud on next upload).
        if (mergeType !== 1 && isBaseTrackedKey(k) && remoteMap && remoteMap[k]) {
          if (k === "setting" && !isStoreDirty(syncStore, "setting")) {
            var sStore = stores.find(function (x) {
              return x && x.backupFileKey === "setting";
            });
            writeSyncBaseStore(uid, "setting", sStore && isPlainObject(sStore.setting) ? {
              setting: plain(toJS(sStore.setting))
            } : remoteMap[k]);
          } else {
            writeSyncBaseStore(uid, k, remoteMap[k]);
          }
        }
      });
      writeLocalStoreRevs(uid, localRevs);
      writeLocalFreshRevs(uid, localFresh);
      if (syncStore && !syncStore.waitMergeId && signedInAndSyncing()) {
        markSessionRecovered(uid);
      }
    } catch (e) {/* regular sync is unaffected */}
  }
  function scheduleStalePull(syncStore, latestId, attempt) {
    if (!syncStore || !latestId || typeof root.setTimeout !== "function") return;
    var tries = attempt || 0;
    if (tries > 10) return;
    if (stalePullTimer && typeof root.clearTimeout === "function") {
      root.clearTimeout(stalePullTimer);
      stalePullTimer = 0;
    }
    stalePullTimer = root.setTimeout(function () {
      stalePullTimer = 0;
      if (!signedInAndSyncing() || !syncStore.isRecovered || syncStore.waitMergeId) return;
      var uid = activeUid(syncStore);
      if (!uid) return;
      var stale = staleDownloadKeys(uid);
      if (!stale || !stale.length) return;
      var lockTs = 0;
      try {
        lockTs = Number(root.localStorage && root.localStorage.getItem("lock-auto-recover")) || 0;
      } catch (e) {}
      if (syncStore.downloading || syncStore.backuping || lockTs && Date.now() - lockTs < 3000) {
        scheduleStalePull(syncStore, latestId, tries + 1);
        return;
      }
      try {
        if (root.localStorage) root.localStorage.setItem("lock-auto-recover", "" + Date.now());
      } catch (e) {}
      Promise.resolve().then(function () {
        return syncStore.getDetail(latestId, "auto", stale.join(","), false, true);
      }).then(function () {
        try {
          if (root.localStorage) root.localStorage.removeItem("lock-auto-recover");
        } catch (e) {}
      }, function () {
        try {
          if (root.localStorage) root.localStorage.removeItem("lock-auto-recover");
        } catch (e) {}
      });
    }, tries === 0 ? 60 : 500);
  }
  function onAutoBackupDone(syncStore, uploadedKeys, result, uploadedPayload, attemptStartTs) {
    try {
      var uid = activeUid(syncStore);
      if (!uid) return;
      markSessionRecovered(uid);
      releaseInitLock(uid);
      var remoteRevs = normalizeStoreRevs(result && result.store_revs);
      if (remoteRevs) {
        serverStoreRevs = remoteRevs;
        if (syncStore) syncStore._serverStoreRevs = remoteRevs;
      }
      var remoteFreshRevs = normalizeStoreRevs(result && result.fresh_revs);
      if (remoteFreshRevs) {
        serverFreshRevs = remoteFreshRevs;
        if (syncStore) syncStore._serverFreshRevs = remoteFreshRevs;
      } else if (remoteRevs && !Object.prototype.hasOwnProperty.call(result || {}, "fresh_revs")) {
        serverFreshRevs = null;
        if (syncStore) syncStore._serverFreshRevs = null;
      }
      var latestId = result && Array.isArray(result.data) && result.data[0] && result.data[0].id ? String(result.data[0].id) : syncStore && syncStore.syncId ? String(syncStore.syncId) : "";
      var localRevs = readLocalStoreRevs(uid);
      var localFresh = readLocalFreshRevs(uid);
      (Array.isArray(uploadedKeys) ? uploadedKeys : []).forEach(function (k) {
        if (!k) return;
        if (remoteRevs) {
          if (remoteRevs[k]) localRevs[k] = remoteRevs[k];
        } else if (latestId) {
          localRevs[k] = latestId;
        }
        if (remoteFreshRevs) {
          if (remoteFreshRevs[k]) localFresh[k] = remoteFreshRevs[k];
        } else if (remoteRevs && remoteRevs[k]) {
          localFresh[k] = remoteRevs[k];
        } else if (latestId) {
          localFresh[k] = latestId;
        }
        var hasNewerLocalEdit = !!(attemptStartTs && Object.prototype.hasOwnProperty.call(pipeKeyTs, k) && pipeKeyTs[k] > attemptStartTs);
        if (hasNewerLocalEdit) {
          pipeKeyExpectedRev[k] = localRevs[k] || "";
        } else {
          delete pipeKeyExpectedRev[k];
          clearDirtyKey(uid, k, attemptStartTs || Date.now());
        }
        if (isBaseTrackedKey(k)) {
          var snap = uploadedPayload && uploadedPayload[k];
          if (!snap && syncDeps && Array.isArray(syncDeps.stores)) {
            var st = syncDeps.stores.find(function (x) {
              return x && x.backupFileKey === k;
            });
            if (st) snap = storeSnapshot(st, k);
          }
          if (snap) writeSyncBaseStore(uid, k, snap);
        }
      });
      writeLocalStoreRevs(uid, localRevs);
      writeLocalFreshRevs(uid, localFresh);
      if (syncStore && syncStore.isRecovered && latestId && (remoteFreshRevs || remoteRevs)) {
        var stale = staleDownloadKeys(uid);
        if (stale && stale.length) scheduleStalePull(syncStore, latestId, 0);
      }
    } catch (e) {/* regular sync is unaffected */}
  }
  function refreshPayloadFromStores(payload) {
    var keys = Object.keys(payload || {});
    var stores = syncDeps && Array.isArray(syncDeps.stores) ? syncDeps.stores : [];
    var byKey = {};
    stores.forEach(function (s) {
      if (s && s.backupFileKey) byKey[s.backupFileKey] = s;
    });
    var next = Object.assign({}, payload);
    return Promise.all(keys.map(function (k) {
      var st = byKey[k];
      if (!st || typeof st.getBackupData !== "function") return Promise.resolve();
      return Promise.resolve(st.getBackupData()).then(function (data) {
        if (data !== undefined) next[k] = plain(toJS(data));
      }, function () {});
    })).then(function () {
      return next;
    });
  }
  function runAutoBackup(syncStore, initialPayload, wsKeys, setAutoList) {
    if (!syncStore) return Promise.resolve({
      error: new Error("no sync store")
    });
    var payload = Object.assign({}, toJS(initialPayload) || {});
    var attempt = 0;
    function step() {
      var pipeTsBefore = syncStore.autoBackupPipe && syncStore.autoBackupPipe.timestamp || 0;
      var attemptStartTs = Math.max(Date.now(), pipeTsBefore);
      var prep = attempt === 0 ? Promise.resolve(payload) : refreshPayloadFromStores(payload);
      return prep.then(function (readyPayload) {
        payload = readyPayload;
        var expectedRevs = buildExpectedRevsForAttempt(Object.keys(payload || {}), attempt === 0);
        return syncStore.toSync(true, toJS(payload), wsKeys || "", expectedRevs);
      }).then(function (res) {
        if (!res || !res.error) {
          var uploadedKeys = Object.keys(payload || {});
          uploadedKeys.forEach(function (k) {
            lastUploadedAttemptTs[k] = Math.max(lastUploadedAttemptTs[k] || 0, attemptStartTs);
          });
          if (typeof setAutoList === "function") setAutoList(res && res.data);
          onAutoBackupDone(syncStore, uploadedKeys, res, payload, attemptStartTs);
          return res;
        }
        var err = res.error;
        if (err && err.code === 4009 && attempt < MAX_CONFLICT_RETRIES) {
          try {
            if (root.localStorage) root.localStorage.removeItem("pre-sync-id");
          } catch (e) {}
          act(function () {
            syncStore.syncFail = false;
            syncStore.syncFailMsg = "";
          });
          var errData = err.data && typeof err.data === "object" ? err.data : {};
          var conflictKeys = Array.isArray(errData.conflict_keys) ? errData.conflict_keys.map(function (k) {
            return String(k || "").trim();
          }).filter(Boolean) : [];
          var remoteRevs = normalizeStoreRevs(errData.store_revs);
          if (remoteRevs) {
            serverStoreRevs = remoteRevs;
            syncStore._serverStoreRevs = remoteRevs;
          }
          var remoteFreshRevs = normalizeStoreRevs(errData.fresh_revs);
          if (remoteFreshRevs) {
            serverFreshRevs = remoteFreshRevs;
            syncStore._serverFreshRevs = remoteFreshRevs;
          }
          var metaList = Array.isArray(err.meta) ? err.meta : [];
          conflictKnownAutoIds = metaList.map(function (m) {
            return m ? String(m.id || m._id || "") : "";
          }).filter(Boolean);
          var meta0 = metaList[0];
          var latestId = meta0 && (meta0.id || meta0._id) ? String(meta0.id || meta0._id) : "";
          var revsForLatest = remoteRevs || remoteFreshRevs;
          if (!latestId && revsForLatest) {
            Object.keys(revsForLatest).forEach(function (k) {
              if (!latestId || revsForLatest[k] > latestId) latestId = revsForLatest[k];
            });
          }
          if (!conflictKeys.length || !latestId || typeof syncStore.getDetail !== "function") {
            conflictKnownAutoIds = null;
            return res;
          }
          var forceMap = {};
          conflictKeys.forEach(function (k) {
            if (Object.prototype.hasOwnProperty.call(payload, k)) forceMap[k] = true;
          });
          conflictForceMergeKeys = forceMap;
          attempt += 1;
          return Promise.resolve().then(function () {
            return syncStore.getDetail(latestId, "auto", conflictKeys.join(","), false, true);
          }).then(function () {
            conflictForceMergeKeys = null;
            conflictKnownAutoIds = null;
            conflictKeys.forEach(function (k) {
              delete pipeKeyExpectedRev[k];
            });
            return step();
          }, function (pullErr) {
            conflictForceMergeKeys = null;
            conflictKnownAutoIds = null;
            return {
              error: pullErr || err
            };
          });
        }
        return res;
      });
    }
    return step();
  }
  function pullAutoLatest(syncStore, latest, requestedKeys) {
    if (!syncStore || !latest || !latest.id) return Promise.resolve();
    var latestId = String(latest.id);
    if (syncStore.waitMergeId === latestId) return Promise.resolve();
    var pre = "";
    try {
      pre = root.localStorage && root.localStorage.getItem("pre-sync-id") || "";
    } catch (e) {}
    if (!syncStore.isRecovered) {
      if (latestId === String(syncStore.syncId || "") || pre && latestId === pre) return Promise.resolve();
      return Promise.resolve(syncStore.getDetail(latestId, "auto", requestedKeys || "all", false, true));
    }
    var uid = activeUid(syncStore);
    var onlyKeys = requestedKeys && requestedKeys !== "all" ? String(requestedKeys).split(",").map(function (s) {
      return s.trim();
    }).filter(Boolean) : null;
    return rehydrateDirtyKeys(syncStore).then(function () {
      return seedCleanSyncBases(syncStore, latestId);
    }).then(function () {
      var stale = staleDownloadKeys(uid, onlyKeys);
      if (stale !== null) {
        if (!stale.length) {
          if (!onlyKeys && String(syncStore.syncId || "") !== latestId) {
            act(function () {
              syncStore.syncId = latestId;
            });
          }
          var pipe = syncStore.autoBackupPipe;
          if (pipe && Array.isArray(pipe.websocketKeys) && pipe.websocketKeys.length) {
            triggerBackupNow(syncStore);
          }
          return null;
        }
        return syncStore.getDetail(latestId, "auto", stale.join(","), false, true);
      }
      if (latestId === String(syncStore.syncId || "") || pre && latestId === pre) {
        var curPipe = syncStore.autoBackupPipe;
        if (curPipe && Array.isArray(curPipe.websocketKeys) && curPipe.websocketKeys.length) {
          triggerBackupNow(syncStore);
        }
        return null;
      }
      return syncStore.getDetail(latestId, "auto", requestedKeys || "all", false, true);
    });
  }
  function isStoreDirty(syncStore, key) {
    if (!key) return false;
    if (conflictForceMergeKeys && conflictForceMergeKeys[key]) return true;
    var pipe = syncStore && syncStore.autoBackupPipe;
    if (pipe) {
      if (Array.isArray(pipe.websocketKeys) && pipe.websocketKeys.indexOf(key) >= 0) return true;
      if (pipe.data && Object.prototype.hasOwnProperty.call(pipe.data, key)) return true;
    }
    var uid = activeUid(syncStore);
    if (uid) {
      var dirtyMap = readDirtyKeys(uid);
      if (Object.prototype.hasOwnProperty.call(dirtyMap, key)) return true;
      if (isBaseTrackedKey(key) && syncDeps && Array.isArray(syncDeps.stores)) {
        var st = syncDeps.stores.find(function (x) {
          return x && x.backupFileKey === key;
        });
        if (st && storeDiffersFromBase(st, key, uid)) return true;
      }
    }
    return false;
  }
  function keepInPipe(syncStore, key, data) {
    if (!syncStore || !key) return;
    act(function () {
      var cur = syncStore.autoBackupPipe || {
        data: {},
        websocketKeys: [],
        timestamp: 0
      };
      var nextData = Object.assign({}, toJS(cur.data) || {});
      if (data !== undefined) nextData[key] = plain(data);
      var nextKeys = Array.isArray(cur.websocketKeys) ? toJS(cur.websocketKeys).slice() : [];
      if (nextKeys.indexOf(key) === -1) nextKeys.push(key);
      var uid = activeUid(syncStore);
      var now = Math.max(Date.now(), (cur.timestamp || 0) + 1);
      pipeKeyTs[key] = now;
      if (uid) markDirtyKey(uid, key, now);
      syncStore.autoBackupPipe = {
        data: nextData,
        websocketKeys: nextKeys,
        timestamp: now
      };
    });
  }
  function recordPipePush(syncStore, pushed) {
    if (!syncStore || !pushed || typeof pushed !== "object") return;
    var ts = syncStore.autoBackupPipe && syncStore.autoBackupPipe.timestamp || Date.now();
    var uid = activeUid(syncStore);
    Object.keys(pushed).forEach(function (k) {
      pipeKeyTs[k] = ts;
      if (uid) {
        if (!Object.prototype.hasOwnProperty.call(pipeKeyExpectedRev, k)) {
          pipeKeyExpectedRev[k] = currentExpectedRev(uid, k);
        }
        markDirtyKey(uid, k, ts);
      }
    });
  }
  function cleanupPipe(syncStore, snapTs, uploadedKeys) {
    if (!syncStore || !syncStore.autoBackupPipe) return;
    var uid = activeUid(syncStore);
    var uploaded = {};
    (Array.isArray(uploadedKeys) ? uploadedKeys : []).forEach(function (k) {
      if (k) uploaded[k] = true;
    });
    var cur = syncStore.autoBackupPipe;
    var curTs = cur.timestamp || 0;
    var curData = toJS(cur.data) || {};
    var curKeys = Array.isArray(cur.websocketKeys) ? toJS(cur.websocketKeys).slice() : [];
    var allKeys = {};
    curKeys.forEach(function (k) {
      allKeys[k] = true;
    });
    Object.keys(curData).forEach(function (k) {
      allKeys[k] = true;
    });
    var remainKeys = [];
    var remainData = {};
    Object.keys(allKeys).forEach(function (k) {
      var keyTs = Object.prototype.hasOwnProperty.call(pipeKeyTs, k) ? pipeKeyTs[k] : curTs;
      var effectiveSnapTs = Math.max(snapTs || 0, lastUploadedAttemptTs[k] || 0);
      var canDrop = !!uploaded[k] && (curTs === snapTs || keyTs <= effectiveSnapTs);
      if (canDrop) {
        delete pipeKeyTs[k];
        delete pipeKeyExpectedRev[k];
        delete lastUploadedAttemptTs[k];
        if (uid) clearDirtyKey(uid, k, effectiveSnapTs);
        return;
      }
      if (curKeys.indexOf(k) >= 0) remainKeys.push(k);
      if (Object.prototype.hasOwnProperty.call(curData, k)) remainData[k] = curData[k];
    });
    act(function () {
      if (!remainKeys.length && !Object.keys(remainData).length) {
        syncStore.autoBackupPipe = {
          data: {},
          websocketKeys: [],
          timestamp: 0
        };
      } else {
        var nextTs = curTs === snapTs ? Math.max(Date.now(), curTs + 1) : curTs;
        syncStore.autoBackupPipe = {
          data: remainData,
          websocketKeys: remainKeys,
          timestamp: nextTs
        };
      }
    });
  }
  function applyRemoteStore(syncStore, store, remoteData) {
    if (!store || !remoteData) return Promise.resolve();
    var key = store.backupFileKey;
    var uid = activeUid(syncStore);
    if (!isStoreDirty(syncStore, key)) {
      if (typeof store.stopAutoBackupReaction === "function") store.stopAutoBackupReaction();
      return Promise.resolve().then(function () {
        return store.mergeRemote(remoteData, true);
      }).then(function () {
        if (typeof store.restartAutoBackupReaction === "function") store.restartAutoBackupReaction();
        if (uid && isBaseTrackedKey(key)) {
          if (key === "setting" && isPlainObject(store.setting)) {
            writeSyncBaseStore(uid, "setting", {
              setting: plain(toJS(store.setting))
            });
          } else {
            writeSyncBaseStore(uid, key, remoteData);
          }
        }
      }, function () {
        if (typeof store.restartAutoBackupReaction === "function") store.restartAutoBackupReaction();
      });
    }
    var forcedConflict = !!(conflictForceMergeKeys && conflictForceMergeKeys[key]);
    var localRev = readLocalStoreRevs(uid)[key] || "";
    var remoteRev = serverStoreRevs && serverStoreRevs[key] ? String(serverStoreRevs[key]) : "";
    if (!forcedConflict && localRev && remoteRev && localRev === remoteRev) {
      return Promise.resolve();
    }
    if (key === "note") {
      return resolveBaseForMerge(syncStore, uid, "note").then(function (baseNote) {
        var pipe = syncStore && syncStore.autoBackupPipe;
        var localNote = store.firstSync === false && pipe && pipe.data && pipe.data.note ? toJS(pipe.data.note) : {
          list: toJS(store.list),
          checkedId: store.checkedId
        };
        var merged = mergeNotes(localNote, remoteData, baseNote);
        if (typeof store.stopAutoBackupReaction === "function") store.stopAutoBackupReaction();
        try {
          act(function () {
            store.list = merged.list;
            store.checkedId = merged.checkedId;
          });
        } finally {
          if (typeof store.restartAutoBackupReaction === "function") store.restartAutoBackupReaction();
        }
        if (uid) writeSyncBaseStore(uid, "note", remoteData);
        keepInPipe(syncStore, "note", merged);
      });
    }
    if (key === "todo") {
      return resolveBaseForMerge(syncStore, uid, "todo").then(function (baseTodo) {
        var tPipe = syncStore && syncStore.autoBackupPipe;
        var localTodo = store.firstSync === false && tPipe && tPipe.data && tPipe.data.todo ? toJS(tPipe.data.todo) : {
          todoList: toJS(store.todoList)
        };
        var mergedTodo = mergeTodos(localTodo, remoteData, baseTodo);
        if (typeof store.stopAutoBackupReaction === "function") store.stopAutoBackupReaction();
        try {
          act(function () {
            store.todoList = mergedTodo.todoList;
          });
        } finally {
          if (typeof store.restartAutoBackupReaction === "function") store.restartAutoBackupReaction();
        }
        if (uid) writeSyncBaseStore(uid, "todo", remoteData);
        keepInPipe(syncStore, "todo", mergedTodo);
      });
    }
    if (key === "weather") {
      return resolveBaseForMerge(syncStore, uid, "weather").then(function (baseWeather) {
        var wPipe = syncStore && syncStore.autoBackupPipe;
        var localWeather = store.firstSync === false && wPipe && wPipe.data && wPipe.data.weather ? toJS(wPipe.data.weather) : {
          list: toJS(store.list),
          unit: store.unit
        };
        var mergedWeather = mergeWeather(localWeather, remoteData, baseWeather);
        if (typeof store.stopAutoBackupReaction === "function") store.stopAutoBackupReaction();
        try {
          act(function () {
            store.unit = mergedWeather.unit;
            store.list = mergedWeather.list;
            var ts = weatherLastUpdated(store.list, store.lastUpdated);
            if (typeof ts === "number" && isFinite(ts)) store.lastUpdated = ts;
          });
        } finally {
          if (typeof store.restartAutoBackupReaction === "function") store.restartAutoBackupReaction();
        }
        if (uid) writeSyncBaseStore(uid, "weather", remoteData);
        keepInPipe(syncStore, "weather", mergedWeather);
      });
    }
    if (key === "setting") {
      return resolveBaseForMerge(syncStore, uid, "setting").then(function (baseSetting) {
        var sPipe = syncStore && syncStore.autoBackupPipe;
        var localSetting = store.firstSync === false && sPipe && sPipe.data && sPipe.data.setting ? toJS(sPipe.data.setting) : {
          setting: toJS(store.setting)
        };
        var mergedSetting = mergeSetting(localSetting, remoteData, baseSetting);
        if (typeof store.stopAutoBackupReaction === "function") store.stopAutoBackupReaction();
        try {
          act(function () {
            store.setting = mergedSetting.setting;
            store.updatetime = Date.now();
          });
        } finally {
          if (typeof store.restartAutoBackupReaction === "function") store.restartAutoBackupReaction();
        }
        if (uid) writeSyncBaseStore(uid, "setting", remoteData);
        keepInPipe(syncStore, "setting", mergedSetting);
      });
    }
    if (key === "site") {
      if (typeof store.stopAutoBackupReaction === "function") store.stopAutoBackupReaction();
      return Promise.resolve().then(function () {
        return store.mergeRemote(remoteData, false);
      }).then(function () {
        if (typeof store.restartAutoBackupReaction === "function") store.restartAutoBackupReaction();
        return typeof store.getBackupData === "function" ? store.getBackupData() : undefined;
      }, function () {
        if (typeof store.restartAutoBackupReaction === "function") store.restartAutoBackupReaction();
        return undefined;
      }).then(function (fresh) {
        keepInPipe(syncStore, key, fresh);
      });
    }
    // Scalar stores (wallpaper, searcher): preserve pending local edits.
    return Promise.resolve();
  }
  /**
   * The server names the stores the cloud has no copy of. That happens to
   * accounts used before backup records were complete snapshots: the
   * unchanged stores were pruned away with the old records. Once this
   * client is in step with the cloud, queue its own copy of each such
   * store for the next backup, the same way "keep my local data" does.
   */
  function cloudMissing(keys) {
    try {
      if (!Array.isArray(keys) || !keys.length || !syncDeps) return;
      if (!signedInAndSyncing() || !syncDeps.sync.isRecovered) return;
      var notLoaded = false;
      (syncDeps.stores || []).forEach(function (store) {
        var key = store && store.backupFileKey;
        if (!key || keys.indexOf(key) === -1 || requeued[key]) return;
        if (typeof store.restartAutoBackupReaction !== "function") return;
        // Not before the store has loaded its data: an empty default would
        // become the cloud's copy.
        if (!store.firstSync) {
          notLoaded = true;
          return;
        }
        requeued[key] = true;
        store.restartAutoBackupReaction(true);
      });
      if (notLoaded && requeueRetries < 5 && typeof root.setTimeout === "function") {
        requeueRetries += 1;
        root.setTimeout(function () {
          cloudMissing(keys);
        }, 1500);
      }
    } catch (e) {/* regular backups are unaffected */}
  }
  function gardenOn() {
    var st = deps && deps.settingStore;
    return !!(st && st.setting && st.setting.view && st.setting.view.secretGarden);
  }
  function capacity() {
    var layout = deps && deps.settingStore && deps.settingStore.setting && deps.settingStore.setting.layout;
    return layout ? (Number(layout.col) || 0) * (Number(layout.row) || 0) : 0;
  }
  /** Re-flow pages after a structural change (overflow, empty pages). */
  function reflow(store, page) {
    try {
      store.finishingSites(Math.max(0, page || 0));
    } catch (e) {/* no grid on this page */}
  }
  /* Index-based UI state (an open folder) is stale once items move. */
  function closeOpenFolder() {
    try {
      var main = root.document && root.document.querySelector("newtab-main");
      var folder = main && main.shadowRoot && main.shadowRoot.querySelector("icon-folder");
      if (folder && typeof folder.close === "function") folder.close();
    } catch (e) {/* nothing open */}
  }
  /** Old private builds and the web edition stored some site icons as
   * root-relative backend paths (/favicon/<host>.png, /legacy-icon?u=...,
   * /cdn/...). On the web they resolve against the backend origin; in an
   * extension page they would resolve against chrome-extension:// and fail.
   * When the bundle passes the backend origin (extensions only), put it in
   * front of those paths. Safe to call repeatedly. */
  function fixLegacySiteIcons(store, base) {
    if (!store || typeof base !== "string" || !/^https?:\/\//i.test(base)) return;
    var prefix = base.replace(/\/+$/, "");
    try {
      if (root.location && root.location.origin && root.location.origin !== "null" && String(root.location.origin).replace(/\/+$/, "") === prefix) return;
    } catch (e) {/* no location: keep the prefix */}
    var fix = function (value) {
      if (typeof value !== "string") return value;
      if (/^\/(?!\/)/.test(value) && /^\/(?:favicon\/|legacy-icon(?:\?|$)|cdn\/)/.test(value)) {
        return prefix + value;
      }
      return value;
    };
    var walk = function (item) {
      if (!item || typeof item !== "object") return;
      if (typeof item.bgImage === "string") {
        var bg = fix(item.bgImage);
        if (bg !== item.bgImage) item.bgImage = bg;
      }
      if (typeof item.bgColorImage === "string") {
        var bgi = fix(item.bgColorImage);
        if (bgi !== item.bgColorImage) item.bgColorImage = bgi;
      }
      if (Array.isArray(item.children)) item.children.forEach(walk);
    };
    act(function () {
      (store.sites || []).forEach(function (page) {
        (page || []).forEach(walk);
      });
    });
  }
  /**
   * Make the stores agree with the switch: garden in `sites` when on, in
   * the stash when off. Safe to call at any time; does nothing once the
   * state is consistent.
   */
  function normalize() {
    if (!deps) return;
    var store = deps.siteStore;
    var settings = deps.settingStore;
    if (!store || !settings || !store.firstSync || !settings.firstSync) return;
    fixLegacySiteIcons(store, deps.assetBase);
    var on = gardenOn();
    var at = findGarden(store.sites);
    var readStash = function () {
      return stashOf(deps.mobx.j ? deps.mobx.j(store.secretGarden) : store.secretGarden);
    };
    var stash = readStash();
    var consistent = on ? !!(at && !stash) : !at;
    var pending = hasPending(store.sites);
    if (consistent && !pending) return;
    closeOpenFolder();
    act(function () {
      if (!consistent && on) {
        if (at) {
          // Shown already, but links were added to the stash meanwhile.
          var shown = store.sites[at[0]][at[1]];
          var merged = unionGarden(shown, stash.folder);
          shown.children.replace ? shown.children.replace(merged.children) : shown.children = merged.children;
        } else if (stash && stash.pos) {
          var page = insertAt(store.sites, stash.pos, stash.folder);
          if (capacity() && store.sites[page].length > capacity()) reflow(store, page);
        } else {
          store.addSite(stash ? stash.folder : newGarden(), store.currentPageIndex || 0);
        }
        store.secretGarden = null;
      } else if (!consistent) {
        var taken = takeGarden(store.sites);
        store.secretGarden = {
          folder: unionGarden(taken.folder, stash && stash.folder),
          pos: taken.pos
        };
        reflow(store, taken.pos[0]);
      }
      if (pending && settlePending(store.sites, readStash, function (value) {
        store.secretGarden = value;
      })) {
        reflow(store, 0);
      }
    });
  }
  /** Called by the bundle once the site store exists. */
  function attach(d) {
    if (!d || !d.siteStore || !d.settingStore || !d.mobx) return;
    if (deps && deps.siteStore === d.siteStore) return;
    if (dispose) {
      try {
        dispose();
      } catch (e) {/* already gone */}
    }
    deps = d;
    dispose = d.mobx.h(function () {
      var store = d.siteStore;
      var view = d.settingStore.setting && d.settingStore.setting.view;
      return [store.firstSync, d.settingStore.firstSync, !!(view && view.secretGarden), !!findGarden(store.sites), !!(store.secretGarden && store.secretGarden.folder), hasPending(store.sites)].join("|");
    }, function () {
      normalize();
    }, {
      fireImmediately: true,
      delay: 30
    });
  }

  /* ---------------- page: sync merge ----------------
   * The upstream merge treats a folder with one child as "not a folder" and
   * copies an empty local folder over a remote one, either of which would
   * leak or lose hidden links. So the garden is lifted out of both sides
   * before that code runs and put back afterwards. */
  function beforeMerge(store, remote, overwrite) {
    if (!remote || !Array.isArray(remote.sites)) return null;
    var hasKey = Object.prototype.hasOwnProperty.call(remote, "secretGarden");
    var inRemote = takeGarden(remote.sites);
    var remoteStash = stashOf(remote.secretGarden);
    var inLocal = takeGarden(store.sites);
    var localStash = stashOf(deps && deps.mobx.j ? deps.mobx.j(store.secretGarden) : store.secretGarden);
    var remoteGarden = unionGarden(inRemote && inRemote.folder, remoteStash && remoteStash.folder);
    var localGarden = unionGarden(inLocal && inLocal.folder, localStash && localStash.folder);
    // A backup written by a client that predates the garden says nothing
    // about it: keep the local one rather than treat silence as "deleted".
    var remoteKnows = hasKey || !!inRemote;
    var folder = overwrite && !firstSync() ? remoteKnows ? remoteGarden : localGarden : unionGarden(remoteGarden, localGarden);
    var pos = inRemote && inRemote.pos || remoteStash && remoteStash.pos || inLocal && inLocal.pos || localStash && localStash.pos || null;
    return {
      folder: folder,
      pos: pos
    };
  }
  function afterMerge(store, ctx) {
    if (!ctx) return;
    if (ctx.folder && gardenOn()) {
      var page = insertAt(store.sites, ctx.pos, ctx.folder);
      store.secretGarden = null;
      if (capacity() && store.sites[page].length > capacity()) reflow(store, page);
    } else {
      store.secretGarden = ctx.folder ? {
        folder: ctx.folder,
        pos: ctx.pos
      } : null;
      // Lifting the garden out may have left its page empty.
      if (store.sites.some(function (page) {
        return !page || !page.length;
      })) reflow(store, 0);
    }
  }

  /**
   * First sync, "keep my local data": the upstream code then drops the
   * cloud copy without merging anything. Take the cloud's garden along, so
   * that choice cannot delete hidden links on every other device.
   */
  function adoptGarden(store, remote) {
    if (!deps || store !== deps.siteStore || !remote || !Array.isArray(remote.sites)) return;
    var inRemote = takeGarden(plain(remote.sites));
    var remoteStash = stashOf(remote.secretGarden);
    var theirs = unionGarden(inRemote && inRemote.folder, remoteStash && remoteStash.folder);
    if (!theirs || !theirs.children || !theirs.children.length) return;
    act(function () {
      var at = findGarden(store.sites);
      if (at) {
        var shown = store.sites[at[0]][at[1]];
        var merged = unionGarden(shown, theirs);
        shown.children.replace ? shown.children.replace(merged.children) : shown.children = merged.children;
        return;
      }
      var stash = stashOf(deps.mobx.j ? deps.mobx.j(store.secretGarden) : store.secretGarden);
      store.secretGarden = {
        folder: unionGarden(stash && stash.folder, theirs),
        pos: stash && stash.pos || inRemote && inRemote.pos || remoteStash && remoteStash.pos || null
      };
    });
  }

  /* ---------------- page: add / move ---------------- */
  /** Add a new link to the chosen folder. Returns the page to show. */
  function addToFolder(store, site, key, currentPage) {
    var page = currentPage || 0;
    var hidden = false;
    act(function () {
      if (key === GARDEN_KEY) {
        var at = findGarden(store.sites);
        if (at) {
          store.sites[at[0]][at[1]].children.push(site);
          page = at[0];
        } else {
          var stash = stashOf(deps && deps.mobx.j ? deps.mobx.j(store.secretGarden) : store.secretGarden) || {
            folder: newGarden(),
            pos: null
          };
          stash.folder.children.push(site);
          store.secretGarden = stash;
          hidden = !gardenOn();
        }
        return;
      }
      var folderAt = findFolder(store.sites, key);
      if (folderAt) {
        store.sites[folderAt[0]][folderAt[1]].children.push(site);
        page = folderAt[0];
      } else {
        page = store.addSite(site, page); // the folder is gone: plain add
      }
    });
    if (hidden) toast(t("addedHidden"));
    return page;
  }
  /** Folder key of the site with this id: "" (grid), a folder id, or the garden. */
  function currentFolderKey(siteId) {
    if (!siteId || !deps) return "";
    var where = locate(deps.siteStore.sites, siteId);
    if (!where || !where.folder) return "";
    return isGarden(where.folder) ? GARDEN_KEY : where.folder.id;
  }
  /** After an edit was saved: move the link if another folder was chosen. */
  function afterEdit(store, siteId, key) {
    if (key === undefined || !siteId) return;
    var where = locate(store.sites, siteId);
    if (!where) return;
    var from = where.folder ? isGarden(where.folder) ? GARDEN_KEY : where.folder.id : "";
    if (from === key) return;
    if (key && key !== GARDEN_KEY && !findFolder(store.sites, key)) return; // target vanished
    closeOpenFolder();
    var hidden = false;
    act(function () {
      var p = where.indexs[0];
      var i = where.indexs[1];
      var site;
      if (where.folder) {
        var folder = store.sites[p][i];
        site = plain(deps.mobx.j(folder.children[where.indexs[2]]));
        folder.children.splice(where.indexs[2], 1);
        // Same rule as dragging a link out: an ordinary folder left with one
        // link dissolves, an empty one goes away. The garden always stays.
        if (!isGarden(folder)) {
          if (folder.children.length === 1) store.destroyFolder([p, i]);else if (folder.children.length === 0) store.sites[p].splice(i, 1);
        }
      } else {
        site = plain(deps.mobx.j(store.sites[p][i]));
        store.sites[p].splice(i, 1);
      }
      site.updatetime = Date.now();
      if (key === "") {
        store.addSite(site, Math.min(p, Math.max(0, store.sites.length - 1)));
      } else if (key === GARDEN_KEY) {
        var gardenAt = findGarden(store.sites);
        if (gardenAt) {
          store.sites[gardenAt[0]][gardenAt[1]].children.push(site);
        } else {
          var stash = stashOf(deps.mobx.j(store.secretGarden)) || {
            folder: newGarden(),
            pos: null
          };
          stash.folder.children.push(site);
          store.secretGarden = stash;
          hidden = !gardenOn();
        }
      } else {
        var target = findFolder(store.sites, key);
        store.sites[target[0]][target[1]].children.push(site);
      }
      reflow(store, 0);
    });
    if (hidden) toast(t("addedHidden"));
  }

  /* ---------------- forms ---------------- */
  /* Folder choices: live store on the new-tab page; the popup has no store
   * and reads what the new-tab page persisted. */
  function options() {
    if (deps && deps.siteStore) return folderList(deps.siteStore.sites);
    try {
      var raw = root.localStorage && root.localStorage.getItem("store-site");
      var data = raw ? JSON.parse(raw) : null;
      return folderList(data && data.sites);
    } catch (e) {
      return folderList([]);
    }
  }
  var fields = typeof WeakMap === "function" ? new WeakMap() : null;
  var FONT = "'PingFang SC','Microsoft Yahei',Helvetica,Arial,sans-serif";
  function buildField(variant) {
    var doc = root.document;
    var box = doc.createElement("div");
    var labelBox = doc.createElement("div");
    var label = doc.createElement("span");
    var select = doc.createElement("select");
    box.className = "item ip-folder-field";
    labelBox.className = "label-box";
    label.className = "label";
    label.textContent = t("folder");
    label.style.cssText = "height:20px;font-size:14px;font-weight:500;color:#333;line-height:20px;white-space:nowrap;";
    select.className = "ip-folder-select";
    select.setAttribute("aria-label", t("folder"));
    var selectCss = "display:block;height:32px;box-sizing:border-box;margin:0;" + "border:none;border-bottom:1px solid #eee;border-radius:0;outline:none;background:transparent;" + "color:#333;font-size:14px;font-weight:400;cursor:pointer;font-family:" + FONT + ";";
    if (variant === "popup") {
      // The toolbar popup cannot grow past 600px, and the upstream form
      // already fills it: one row for label and choice, and slightly
      // tighter spacing between the form rows, keeps the button in view.
      box.style.cssText = "position:relative;display:flex;align-items:center;justify-content:space-between;";
      labelBox.style.cssText = "margin:0 12px 0 0;display:flex;align-items:center;flex:none;";
      select.style.cssText = selectCss + "flex:1 1 auto;min-width:0;width:auto;padding:0;";
      var style = doc.createElement("style");
      style.textContent = ".item{margin-bottom:12px !important}";
      box.appendChild(style);
    } else {
      box.style.cssText = variant === "input" ? "display:block;margin-top:20px;" : "position:relative;margin-bottom:20px;";
      labelBox.style.cssText = "max-width:100%;margin-bottom:" + (variant === "input" ? "10px" : "8px") + ";display:flex;align-items:center;";
      select.style.cssText = selectCss + "width:100%;padding:0 0 6px;";
    }
    labelBox.appendChild(label);
    box.appendChild(labelBox);
    box.appendChild(select);
    return {
      el: box,
      select: select,
      sig: "",
      ctx: null,
      touched: false
    };
  }
  /**
   * The folder field for a form component. `host` is the component; the
   * same element is returned on every render, with fresh choices.
   *   opts.variant  "item" (edit form; compact inside the toolbar popup)
   *                 | "input" (add dialog) spacing
   *   opts.siteId   id of the link being edited ("" for a new link)
   *   opts.visible  false while the dialog is closed: resets the choice
   */
  function folderField(host, opts) {
    if (!root.document || !fields || !host) return "";
    opts = opts || {};
    var state = fields.get(host);
    if (!state) {
      state = buildField(opts.variant === "item" && host.popup ? "popup" : opts.variant);
      state.select.addEventListener("change", function () {
        state.touched = true;
      });
      fields.set(host, state);
    }
    var ctx = (opts.siteId || "") + "|" + (opts.visible === false ? "closed" : "open");
    if (state.ctx !== ctx) {
      state.ctx = ctx;
      state.touched = false;
    }
    var list = options();
    var sig = list.map(function (o) {
      return o.key + "\u0001" + o.name;
    }).join("\u0002");
    var wanted = state.touched ? state.select.value : currentFolderKey(opts.siteId);
    if (state.sig !== sig) {
      state.sig = sig;
      while (state.select.firstChild) state.select.removeChild(state.select.firstChild);
      list.forEach(function (o) {
        var option = root.document.createElement("option");
        option.value = o.key;
        option.textContent = o.name;
        state.select.appendChild(option);
      });
    }
    if (!list.some(function (o) {
      return o.key === wanted;
    })) wanted = "";
    if (state.select.value !== wanted) state.select.value = wanted;
    return state.el;
  }
  /** The chosen key for this form, or undefined when it has no folder field. */
  function folderValue(host) {
    var state = fields && host ? fields.get(host) : null;
    return state ? state.select.value : undefined;
  }
  function toast(message) {
    var doc = root.document;
    if (!doc || !doc.body) return;
    var el = doc.createElement("div");
    el.textContent = message;
    el.setAttribute("role", "status");
    el.style.cssText = "position:fixed;left:50%;top:24px;transform:translateX(-50%);z-index:2147483000;" + "max-width:min(520px,calc(100vw - 32px));padding:10px 18px;border-radius:8px;background:rgba(32,32,32,.92);" + "color:#fff;font-size:14px;line-height:20px;box-shadow:0 6px 24px rgba(0,0,0,.2);pointer-events:none;" + "font-family:" + FONT + ";";
    doc.body.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 4200);
  }

  /* ---------------- icon image upload ----------------
   * `http` is the bundle's request helper. With _auth it sends the session
   * and, when nobody is signed in, fails with "error token" before anything
   * is sent; only then does the extension ask again as itself. A session
   * the server rejects is a different failure and is left to the caller. */
  function uploadToken(http, url, params) {
    return http.get(url, params, {
      _auth: true
    }).catch(function (err) {
      if (!IS_EXTENSION || !err || err.message !== "error token") throw err;
      return http.get(url, params, EXTENSION_KEY ? {
        headers: {
          "x-extension-key": EXTENSION_KEY
        }
      } : {});
    });
  }
  /* The bundle keeps a token for most of its hour. One that was issued to
   * somebody else must not be used: after signing out, or signing in as
   * another account, uploads would keep landing in the previous owner's
   * space. The third segment of the token's prefix names that owner, an
   * account id or "_anon". A page that cannot tell who is signed in (the
   * toolbar popup, which lives for one upload) keeps the token. */
  function uploadTokenStale(token) {
    var user = null;
    try {
      user = syncDeps && typeof syncDeps.user === "function" ? syncDeps.user() : null;
    } catch (e) {
      user = null;
    }
    if (!user || !token || typeof token.prefix !== "string") return false;
    var owner = token.prefix.split("/")[2] || "";
    var uid = user.isLogin && user.userInfo && user.userInfo.uid ? String(user.userInfo.uid) : "";
    return uid ? owner !== uid : owner !== "_anon";
  }

  /* ---------------- a picture into a note: paste and drop ----------------
   * Upstream takes a picture for a note from the toolbar button only. The
   * notes panel also takes one that is pasted into the note, and image
   * files that are dropped on the panel. Each goes through the editor's own
   * routine for the button (handleInsertImg), so the upload, its size limit
   * and the sign-in it takes stay what they are.
   *
   * Pasting is the browser's paste event, not a key this file listens for:
   * it comes with Ctrl+V on Windows and Linux, with Command+V on macOS, and
   * from the menu. Only the hint on the button names a key, the one of the
   * platform the page runs on.
   *
   * Both are for a mouse and a keyboard. Without a fine pointer (a phone)
   * the panel is left exactly as upstream has it. */
  var PICTURE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
  var OWN_DRAG = "application/x-ips-drag";
  var notePanels = typeof WeakMap === "function" ? new WeakMap() : null;
  function isPicture(type) {
    return PICTURE_TYPES.indexOf(String(type || "").toLowerCase()) >= 0;
  }
  function finePointer() {
    try {
      return typeof root.matchMedia !== "function" || root.matchMedia("(any-pointer: fine)").matches;
    } catch (e) {
      return true;
    }
  }
  /** The paste key as this platform writes it. */
  function pasteKey() {
    var nav = root.navigator || {};
    var platform = nav.userAgentData && nav.userAgentData.platform || nav.platform || "";
    return /mac|iphone|ipad|ipod/i.test(platform) ? "⌘V" : "Ctrl+V";
  }
  function signedIn() {
    try {
      var user = syncDeps && typeof syncDeps.user === "function" ? syncDeps.user() : null;
      return !!(user && user.isLogin);
    } catch (e) {
      return false;
    }
  }
  /* The page's own bubble at the top, so that these read like the messages
   * of the toolbar button: "error" with a text, or "popupLogin". */
  function bubble(kind, message) {
    var Bubble = root.customElements && root.customElements.get("i-bubble");
    if (Bubble && typeof Bubble[kind] === "function") Bubble[kind](message);else toast(message === undefined ? t("loginToUpload") : message);
  }

  /* A picture on the clipboard does not always mean a picture was copied: a
   * word processor or a spreadsheet puts the text there and a rendering of
   * it as an image as well, and that is a paste of text. A picture copied
   * in a browser has an <img> and nothing else as its HTML form; a
   * screenshot or a copied file has no HTML form at all. */
  function hasText(data) {
    var html = "";
    try {
      html = data.getData("text/html") || "";
    } catch (e) {
      html = "";
    }
    if (!html) return false;
    try {
      var body = new root.DOMParser().parseFromString(html, "text/html").body;
      return !!(body && body.textContent && body.textContent.trim());
    } catch (e) {
      return true;
    }
  }
  /** The caret position under a point, when that is inside the note. */
  function caretAt(box, x, y) {
    var doc = root.document;
    var range = null;
    try {
      if (doc.caretPositionFromPoint) {
        var pos = doc.caretPositionFromPoint(x, y);
        if (pos && pos.offsetNode) {
          range = doc.createRange();
          range.setStart(pos.offsetNode, pos.offset);
          range.collapse(true);
        }
      } else if (doc.caretRangeFromPoint) {
        range = doc.caretRangeFromPoint(x, y);
      }
    } catch (e) {
      range = null;
    }
    return range && box.contains(range.startContainer) ? range : null;
  }
  /* Does the file load as a picture? The editor waits for that before it
   * does anything and has no word for a file that never does (a broken
   * one, or one that is not what its name says), so this looks first. */
  function loads(file) {
    return new Promise(function (resolve) {
      var url = root.URL.createObjectURL(file);
      var img = new root.Image();
      var done = function (ok) {
        root.URL.revokeObjectURL(url);
        resolve(ok);
      };
      img.onload = function () {
        done(true);
      };
      img.onerror = function () {
        done(false);
      };
      img.src = url;
    });
  }
  /* One after the other: the editor puts a picture where its saved caret
   * is, and that caret has to be taken again, now behind the picture,
   * before the next one goes in. Left where it was, it spans the picture
   * and the next one would replace it. `place` sets the caret for the
   * first. */
  function escapeAttr(val) {
    return String(val == null ? "" : val).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function loadImageSize(url) {
    return new Promise(function (resolve, reject) {
      var img = new root.Image();
      img.onload = function () {
        resolve({
          width: img.width,
          height: img.height
        });
      };
      img.onerror = function () {
        reject(new Error("image load failed"));
      };
      img.src = url;
    });
  }
  function findNoteById(store, noteId) {
    if (!store || !noteId || !Array.isArray(store.list)) return null;
    for (var i = 0; i < store.list.length; i++) {
      if (store.list[i] && store.list[i].id === noteId) return store.list[i];
    }
    return null;
  }
  function showNoteError(api, i18nKey, fallbackMsg) {
    var msg = (api && typeof api.i18n === "function" ? api.i18n(i18nKey) : "") || fallbackMsg || i18nKey;
    if (api && api.message && typeof api.message.error === "function") api.message.error(msg);else bubble("error", msg);
  }
  function buildNoteImageHtml(width, height, picName, src) {
    return '<span class="note-img-wrapper" data-width="' + (Number(width) || 0) + '" data-height="' + (Number(height) || 0) + '" data-picture="' + escapeAttr(picName) + '"><img class="main-img" src="' + escapeAttr(src) + '"></span>';
  }
  function appendImageNodeToContainer(container, html) {
    var doc = root.document;
    var tmp = doc.createElement("div");
    tmp.innerHTML = html;
    var node = tmp.firstChild;
    if (!node) return null;
    var lastEl = container.lastElementChild;
    if (lastEl && lastEl.tagName === "P") {
      lastEl.appendChild(node);
    } else {
      container.appendChild(node);
    }
    return node;
  }
  function finalizePlaceholder(el, picName, url) {
    el.classList.remove("uploading");
    el.setAttribute("data-picture", picName);
    var mainImg = el.querySelector(".main-img");
    if (mainImg) mainImg.src = url;
    var upText = el.querySelector(".uploading-text");
    if (upText) upText.remove();
  }
  function restorePlaceholder(el, savedFragment) {
    if (!el || !el.parentNode) return;
    var parent = el.parentNode;
    if (savedFragment && savedFragment.childNodes && savedFragment.childNodes.length) {
      parent.replaceChild(savedFragment, el);
    } else {
      parent.removeChild(el);
    }
    if (typeof parent.normalize === "function") parent.normalize();
  }
  function updateTargetNoteInStore(store, targetNoteId, transformFn) {
    var note = findNoteById(store, targetNoteId);
    if (!note || typeof store.updateNote !== "function") return Promise.resolve();
    var currentHtml = String(note.content || "");
    var nextHtml = transformFn(currentHtml);
    if (nextHtml === null || nextHtml === currentHtml) return Promise.resolve();
    var payload = Object.assign({}, toJS(note), {
      content: nextHtml,
      time: +new Date()
    });
    return Promise.resolve(store.updateNote(payload));
  }
  var activeNotePanels = [];
  var pendingNoteUploads = Object.create(null);
  var switchedDraftHtml = Object.create(null);
  function hasPendingUploadsForNote(noteId) {
    if (!noteId) return false;
    var keys = Object.keys(pendingNoteUploads);
    for (var i = 0; i < keys.length; i++) {
      var entry = pendingNoteUploads[keys[i]];
      if (entry && entry.noteId === noteId && !entry.canceled) return true;
    }
    return false;
  }
  function replaceElementWithHtml(el, html) {
    if (!el || !el.parentNode) return;
    var parent = el.parentNode;
    var doc = root.document;
    if (html && doc && typeof doc.createElement === "function" && typeof doc.createDocumentFragment === "function") {
      var tmp = doc.createElement("div");
      tmp.innerHTML = html;
      var frag = doc.createDocumentFragment();
      while (tmp.firstChild) frag.appendChild(tmp.firstChild);
      parent.replaceChild(frag, el);
    } else {
      parent.removeChild(el);
    }
    if (typeof parent.normalize === "function") parent.normalize();
  }
  /**
   * Strip in-flight uploading placeholders (and any `blob:` image wrappers)
   * before persisting note HTML to storage/cloud, substituting each active
   * upload's original selected `savedHtml` so closing a tab mid-upload never
   * saves broken `blob:` URLs or loses replaced text.
   */
  function sanitizeNoteContent(html) {
    if (typeof html !== "string") return html;
    if (html.indexOf("uploading") === -1 && html.indexOf("blob:") === -1) return html;
    var doc = root.document;
    if (doc && typeof doc.createElement === "function") {
      var div = doc.createElement("div");
      if (div && typeof div.querySelectorAll === "function") {
        div.innerHTML = html;
        var uploading = div.querySelectorAll("span.note-img-wrapper.uploading, span.uploading[data-picture]");
        for (var i = 0; i < uploading.length; i++) {
          var span = uploading[i];
          var pic = typeof span.getAttribute === "function" && span.getAttribute("data-picture") || "";
          var entry = pic && pendingNoteUploads[pic];
          replaceElementWithHtml(span, entry ? entry.savedHtml : "");
        }
        var imgs = div.querySelectorAll("img");
        for (var j = 0; j < imgs.length; j++) {
          var img = imgs[j];
          var src = (typeof img.getAttribute === "function" ? img.getAttribute("src") : img.src) || "";
          if (String(src).indexOf("blob:") === 0) {
            var wrap = img.parentNode;
            if (wrap && wrap.classList && wrap.classList.contains("note-img-wrapper")) {
              var wPic = typeof wrap.getAttribute === "function" && wrap.getAttribute("data-picture") || "";
              var wEntry = wPic && pendingNoteUploads[wPic];
              replaceElementWithHtml(wrap, wEntry ? wEntry.savedHtml : "");
            } else if (wrap) {
              wrap.removeChild(img);
            }
          }
        }
        if (typeof div.normalize === "function") div.normalize();
        return div.innerHTML;
      }
    }
    // Fallback for non-DOM environments (unit tests without full DOM parser).
    return html.replace(/<span\b[^>]*class="[^"]*\buploading\b[^"]*"[^>]*>[\s\S]*?<\/span>/gi, function (match) {
      var m = /data-picture="([^"]+)"/i.exec(match);
      var entry = m && pendingNoteUploads[m[1]];
      return entry && entry.savedHtml ? entry.savedHtml : "";
    }).replace(/<span\b[^>]*class="[^"]*\bnote-img-wrapper\b[^"]*"[^>]*>[\s\S]*?src="blob:[^"]*"[\s\S]*?<\/span>/gi, "");
  }
  function snapshotOutgoingNote(panel, fromNoteId) {
    if (!panel || !panel.editBox || !fromNoteId) return;
    if (switchedDraftHtml[fromNoteId] !== undefined) return;
    var keys = Object.keys(pendingNoteUploads);
    var active = [];
    for (var i = 0; i < keys.length; i++) {
      var entry = pendingNoteUploads[keys[i]];
      if (entry && entry.noteId === fromNoteId && !entry.canceled) active.push(entry);
    }
    if (!active.length) return;
    var box = panel.editBox;
    var anyRemaining = false;
    active.forEach(function (entry) {
      if (entry.insertedInDom) {
        var found = entry.placeholderEl && typeof box.contains === "function" && box.contains(entry.placeholderEl) || typeof box.querySelector === "function" && box.querySelector('span[data-picture="' + entry.placeholderName + '"]');
        if (!found) {
          entry.canceled = true;
          return;
        }
      }
      anyRemaining = true;
    });
    if (anyRemaining) {
      switchedDraftHtml[fromNoteId] = box.innerHTML;
    }
  }
  function beforeNoteSwitch(store, nextId) {
    try {
      var fromNoteId = store && store.checkedId ? String(store.checkedId) : "";
      if (!fromNoteId || fromNoteId === String(nextId || "")) return;
      for (var i = activeNotePanels.length - 1; i >= 0; i--) {
        var panel = activeNotePanels[i];
        if (!panel || panel.isConnected === false && activeNotePanels.length > 4) {
          activeNotePanels.splice(i, 1);
          continue;
        }
        if (panel.store === store && panel.editBox && (!panel._ipsNoteId || panel._ipsNoteId === fromNoteId)) {
          snapshotOutgoingNote(panel, fromNoteId);
        }
      }
    } catch (e) {/* switching notes still proceeds */}
  }
  function syncNoteEditor(panel, storeContent, normFn) {
    if (!panel || !panel.editBox) return;
    var norm = typeof normFn === "function" ? normFn : function (s) {
      return String(s || "");
    };
    var currentNoteId = panel.store && panel.store.checkedNote && panel.store.checkedNote.id ? String(panel.store.checkedNote.id) : "";
    var prevNoteId = panel._ipsNoteId || "";
    if (prevNoteId && currentNoteId && prevNoteId !== currentNoteId) {
      snapshotOutgoingNote(panel, prevNoteId);
    }
    if (currentNoteId && prevNoteId === currentNoteId && hasPendingUploadsForNote(currentNoteId)) {
      if (norm(sanitizeNoteContent(panel.editBox.innerHTML)) === norm(storeContent)) {
        return;
      }
    }
    panel._ipsNoteId = currentNoteId;
    if (currentNoteId && switchedDraftHtml[currentNoteId] !== undefined && hasPendingUploadsForNote(currentNoteId)) {
      panel.editBox.innerHTML = switchedDraftHtml[currentNoteId];
      delete switchedDraftHtml[currentNoteId];
      Object.keys(pendingNoteUploads).forEach(function (k) {
        var entry = pendingNoteUploads[k];
        if (entry && entry.noteId === currentNoteId && !entry.canceled && typeof panel.editBox.querySelector === "function") {
          var el = panel.editBox.querySelector('span[data-picture="' + entry.placeholderName + '"]');
          if (el) entry.placeholderEl = el;
        }
      });
      return;
    }
    if (norm(panel.editBox.innerHTML) !== norm(storeContent)) {
      panel.editBox.innerHTML = storeContent || "<p><br></p>";
    }
  }
  function discardUploadedImage(key, url) {
    try {
      if (!key && !url) return Promise.resolve();
      var body = {};
      if (key) body.key = String(key);
      if (url) body.url = String(url);
      if (apiTransport.http && typeof apiTransport.http.post === "function" && apiTransport.apiBase) {
        return Promise.resolve(apiTransport.http.post(apiTransport.apiBase + "/upload/discard", body, {
          _auth: true
        })).then(function () {}, function () {});
      }
      if (typeof root.fetch !== "function") return Promise.resolve();
      var endpoint = "";
      if (apiTransport.apiBase) {
        endpoint = apiTransport.apiBase.replace(/\/+$/, "") + "/upload/discard";
      } else if (url && /^https?:\/\//i.test(String(url))) {
        var mOrigin = /^https?:\/\/[^\/]+/i.exec(String(url));
        if (mOrigin) endpoint = mOrigin[0] + "/v2/upload/discard";
      } else {
        endpoint = "/v2/upload/discard";
      }
      if (!endpoint) return Promise.resolve();
      var headers = {
        "Content-Type": "application/json"
      };
      try {
        var user = syncDeps && typeof syncDeps.user === "function" ? syncDeps.user() : null;
        var tok = user && user.token;
        if (tok && typeof tok === "string") headers.Authorization = "Bearer " + tok;
      } catch (e) {}
      return Promise.resolve(root.fetch(endpoint, {
        method: "POST",
        headers: headers,
        body: JSON.stringify(body)
      })).then(function () {}, function () {});
    } catch (e) {
      return Promise.resolve();
    }
  }
  /**
   * Safe replacement for SideNotes.handleInsertImg (covers paste, drop, and
   * toolbar button): preserves selected content if upload fails or tab closes,
   * cancels insertion if the user deletes the placeholder, and preserves exact
   * replacement position when switching notes mid-upload.
   */
  function handleInsertImg(panel, detail, api) {
    if (!panel || !panel.store || !detail || !detail.file) return Promise.resolve();
    var file = detail.file;
    var targetNoteId = detail.__targetNoteId || panel.store.checkedNote && panel.store.checkedNote.id || "";
    var isSameNote = function () {
      return !!(panel.store && panel.store.checkedNote && (!targetNoteId || panel.store.checkedNote.id === targetNoteId) && panel.editBox);
    };
    if (file.size > 16048584) {
      showNoteError(api, "note_upload_img_15", "Image exceeds 15MB limit");
      return Promise.resolve();
    }
    var id = api && typeof api.randomId === "function" ? api.randomId("note-") : "note-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
    var placeholderName = id + ".png";
    var blobUrl = root.URL.createObjectURL(file);
    var savedFragment = null;
    var savedHtml = "";
    var placeholderEl = null;
    var width = 0;
    var height = 0;
    var revoked = false;
    var entry = null;
    var revoke = function () {
      if (revoked) return;
      revoked = true;
      try {
        root.URL.revokeObjectURL(blobUrl);
      } catch (e) {/* already revoked */}
    };
    var prep = isSameNote() && typeof panel.reStorePosition === "function" ? Promise.resolve(panel.reStorePosition()) : Promise.resolve();
    return prep.then(function () {
      return loadImageSize(blobUrl);
    }).then(function (dims) {
      width = dims.width;
      height = dims.height;
      var insertedInDom = false;
      if (isSameNote()) {
        var doc = root.document;
        var box = panel.editBox;
        var sel = root.getSelection && root.getSelection();
        var range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
        if (!range || !box.contains(range.commonAncestorContainer)) {
          range = doc.createRange();
          range.selectNodeContents(box);
          range.collapse(false);
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
        if (!range.collapsed) {
          savedFragment = range.extractContents();
          if (savedFragment && typeof savedFragment.cloneNode === "function" && typeof doc.createElement === "function") {
            var tmpSaved = doc.createElement("div");
            tmpSaved.appendChild(savedFragment.cloneNode(true));
            savedHtml = tmpSaved.innerHTML || "";
          }
        }
        var loadingSrc = api && api.loadingSrc ? api.loadingSrc : "";
        var placeholderHtml = '<span class="note-img-wrapper uploading" data-width="' + (Number(width) || 0) + '" data-height="' + (Number(height) || 0) + '" data-picture="' + escapeAttr(placeholderName) + '"><img class="main-img" src="' + escapeAttr(blobUrl) + '" />' + (loadingSrc ? '<img class="uploading-text" src="' + escapeAttr(loadingSrc) + '" />' : "") + '</span>';
        var holder = doc.createElement("div");
        holder.innerHTML = placeholderHtml;
        var frag = doc.createDocumentFragment();
        var child;
        var last = null;
        while (child = holder.firstChild) last = frag.appendChild(child);
        placeholderEl = last;
        range.insertNode(frag);
        insertedInDom = true;
        if (targetNoteId) panel._ipsNoteId = String(targetNoteId);
        if (last && sel) {
          var after = range.cloneRange();
          after.setStartAfter(last);
          after.collapse(true);
          sel.removeAllRanges();
          sel.addRange(after);
        }
        if (typeof panel.debounceHandleScrollCursor === "function") panel.debounceHandleScrollCursor();
      }
      entry = {
        placeholderName: placeholderName,
        noteId: String(targetNoteId || ""),
        savedHtml: savedHtml,
        savedFragment: savedFragment,
        width: width,
        height: height,
        placeholderEl: placeholderEl,
        insertedInDom: insertedInDom,
        canceled: false
      };
      pendingNoteUploads[placeholderName] = entry;
      return panel.store.upload(file, id);
    }).then(function (res) {
      var data = res && res.data;
      if (!data || typeof data !== "object" || !data.url || !Object.keys(data).length) {
        throw new Error(res && res.error || "upload failed");
      }
      var url = data.url;
      var picName = typeof data.key === "string" && data.key.split("/")[2] || placeholderName;
      var finishedHtml = buildNoteImageHtml(width, height, picName, url);
      var currentEntry = pendingNoteUploads[placeholderName] || entry;
      delete pendingNoteUploads[placeholderName];
      revoke();
      if (currentEntry && currentEntry.canceled) {
        if (targetNoteId && !hasPendingUploadsForNote(targetNoteId)) delete switchedDraftHtml[targetNoteId];
        return discardUploadedImage(data.key, url).then(function () {
          return null;
        });
      }
      if (isSameNote()) {
        var box = panel.editBox;
        var node = currentEntry && currentEntry.placeholderEl && box.contains(currentEntry.placeholderEl) ? currentEntry.placeholderEl : box.querySelector('span[data-picture="' + picName + '"]') || box.querySelector('span[data-picture="' + placeholderName + '"]');
        if (node) {
          finalizePlaceholder(node, picName, url);
          return Promise.resolve(panel.updateContent({
            content: box.innerHTML
          }));
        }
        if (currentEntry && currentEntry.insertedInDom) {
          // User explicitly deleted the uploading placeholder while on the note.
          return discardUploadedImage(data.key, url).then(function () {
            return null;
          });
        }
        appendImageNodeToContainer(box, finishedHtml);
        return Promise.resolve(panel.updateContent({
          content: box.innerHTML
        }));
      }
      if (!targetNoteId || !findNoteById(panel.store, targetNoteId)) {
        if (targetNoteId && !hasPendingUploadsForNote(targetNoteId)) delete switchedDraftHtml[targetNoteId];
        return discardUploadedImage(data.key, url).then(function () {
          return null;
        });
      }
      if (switchedDraftHtml[targetNoteId] !== undefined) {
        var draftDiv = root.document.createElement("div");
        draftDiv.innerHTML = switchedDraftHtml[targetNoteId];
        var draftExisting = draftDiv.querySelector('span[data-picture="' + placeholderName + '"]') || draftDiv.querySelector('span[data-picture="' + picName + '"]');
        if (draftExisting) {
          finalizePlaceholder(draftExisting, picName, url);
        } else if (currentEntry && currentEntry.insertedInDom) {
          if (!hasPendingUploadsForNote(targetNoteId)) delete switchedDraftHtml[targetNoteId];
          return discardUploadedImage(data.key, url).then(function () {
            return null;
          });
        } else {
          appendImageNodeToContainer(draftDiv, finishedHtml);
        }
        var updatedDraft = draftDiv.innerHTML;
        if (hasPendingUploadsForNote(targetNoteId)) {
          switchedDraftHtml[targetNoteId] = updatedDraft;
        } else {
          delete switchedDraftHtml[targetNoteId];
        }
        var cleanHtml = sanitizeNoteContent(updatedDraft);
        return updateTargetNoteInStore(panel.store, targetNoteId, function () {
          return cleanHtml;
        });
      }
      var discardedInStore = false;
      return updateTargetNoteInStore(panel.store, targetNoteId, function (html) {
        var div = root.document.createElement("div");
        div.innerHTML = html;
        var existing = div.querySelector('span[data-picture="' + placeholderName + '"]') || div.querySelector('span[data-picture="' + picName + '"]');
        if (existing) {
          finalizePlaceholder(existing, picName, url);
        } else if (currentEntry && currentEntry.insertedInDom) {
          discardedInStore = true;
          return null;
        } else {
          appendImageNodeToContainer(div, finishedHtml);
        }
        return sanitizeNoteContent(div.innerHTML);
      }).then(function (r) {
        if (discardedInStore) return discardUploadedImage(data.key, url).then(function () {
          return null;
        });
        return r;
      });
    }).then(null, function () {
      var currentEntry = pendingNoteUploads[placeholderName] || entry;
      delete pendingNoteUploads[placeholderName];
      revoke();
      showNoteError(api, "upload_image_error", "Failed to upload image");
      if (isSameNote()) {
        var box = panel.editBox;
        var node = currentEntry && currentEntry.placeholderEl && box.contains(currentEntry.placeholderEl) ? currentEntry.placeholderEl : box.querySelector('span[data-picture="' + placeholderName + '"]');
        if (node) restorePlaceholder(node, savedFragment);
        var cur = panel.store.checkedNote && String(panel.store.checkedNote.content || "");
        if (box.innerHTML !== cur) {
          return Promise.resolve(panel.updateContent({
            content: box.innerHTML
          }));
        }
        return null;
      }
      if (!targetNoteId) return null;
      if (switchedDraftHtml[targetNoteId] !== undefined) {
        var draftDiv = root.document.createElement("div");
        draftDiv.innerHTML = switchedDraftHtml[targetNoteId];
        var draftExisting = draftDiv.querySelector('span[data-picture="' + placeholderName + '"]');
        if (draftExisting) replaceElementWithHtml(draftExisting, savedHtml);
        if (hasPendingUploadsForNote(targetNoteId)) {
          switchedDraftHtml[targetNoteId] = draftDiv.innerHTML;
        } else {
          delete switchedDraftHtml[targetNoteId];
        }
      }
      return updateTargetNoteInStore(panel.store, targetNoteId, function (html) {
        if (html.indexOf(placeholderName) === -1) return null;
        var div = root.document.createElement("div");
        div.innerHTML = html;
        var existing = div.querySelector('span[data-picture="' + placeholderName + '"]');
        if (!existing) return null;
        restorePlaceholder(existing, savedFragment);
        return div.innerHTML;
      });
    });
  }
  function insertPictures(panel, files, place) {
    var targetNoteId = panel && panel.store && panel.store.checkedNote && panel.store.checkedNote.id || "";
    var chain = Promise.resolve();
    var placed = false;
    files.forEach(function (file) {
      chain = chain.then(function () {
        return loads(file);
      }).then(function (ok) {
        if (!ok) {
          bubble("error", t("notePictureOnly"));
          return null;
        }
        var stillSame = !targetNoteId || !!(panel.store && panel.store.checkedNote && panel.store.checkedNote.id === targetNoteId);
        if (stillSame) {
          if (placed) panel.saveCursorPosition();else place();
          placed = true;
        }
        return panel.handleInsertImg({
          detail: {
            file: file,
            __targetNoteId: targetNoteId
          }
        });
      }).then(null, function () {/* the editor has said what went wrong */});
    });
    return chain;
  }
  function pastePicture(panel, ev) {
    var box = panel.editBox;
    var data = ev.clipboardData;
    if (!box || !data || !finePointer() || !box.contains(ev.target)) return;
    var files = Array.prototype.slice.call(data.files || []).filter(function (f) {
      return isPicture(f.type);
    });
    if (!files.length || hasText(data)) return;
    // The editor's handler would paste the address of a picture copied
    // from a page, and nothing at all for a screenshot.
    ev.preventDefault();
    ev.stopPropagation();
    if (!signedIn()) {
      bubble("popupLogin");
      return;
    }
    // The caret as it is now, for the moment the first picture goes in.
    panel.saveCursorPosition();
    var caret = panel.prevEditorSelection;
    insertPictures(panel, files, function () {
      panel.prevEditorSelection = caret;
    });
  }

  /* What a drag from outside the page carries. null for everything that is
   * not files: text, a link, or something dragged from this panel itself,
   * to which a browser may attach a file as well (the image of a toolbar
   * button). For files, whether a picture can be among them: before the
   * drop only their types can be read, and where a browser keeps even
   * those to itself the answer has to wait for the drop. */
  function dragged(ev) {
    var dt = ev.dataTransfer;
    var types = dt && dt.types ? Array.prototype.slice.call(dt.types) : [];
    if (types.indexOf("Files") < 0 || types.indexOf(OWN_DRAG) >= 0) return null;
    var named = Array.prototype.slice.call(dt.items || []).filter(function (item) {
      return item.kind === "file" && item.type;
    });
    return {
      pictures: !named.length || named.some(function (item) {
        return isPicture(item.type);
      })
    };
  }
  /* The frame over the panel while files are dragged across it. It lies in
   * the side sheet, which is its containing block and is scaled by the
   * "side panel size" setting, so no measure here is tied to the window. */
  function veil(panel, state, accepted) {
    var el = state.veil;
    if (!el) {
      el = state.veil = root.document.createElement("div");
      el.className = "ip-note-drop";
      el.setAttribute("aria-hidden", "true");
      el.appendChild(root.document.createElement("span"));
    }
    if (state.shown !== accepted) {
      state.shown = accepted;
      var color = accepted ? "#2d6bfe" : "#999";
      el.style.cssText = "position:absolute;left:10px;top:10px;right:10px;bottom:10px;z-index:60;display:flex;" + "align-items:center;justify-content:center;box-sizing:border-box;padding:24px;border-radius:12px;" + "border:2px dashed " + color + ";background:rgba(255,255,255,.9);pointer-events:none;";
      el.firstChild.style.cssText = "max-width:100%;font-size:16px;line-height:24px;font-weight:500;" + "text-align:center;color:" + color + ";font-family:" + FONT + ";";
      el.firstChild.textContent = t(accepted ? "notePictureDrop" : "notePictureOnly");
    }
    if (el.parentNode !== panel) panel.appendChild(el);
    // Should the drag end without telling the panel.
    clearTimeout(state.timer);
    state.timer = setTimeout(function () {
      unveil(state);
    }, 1500);
  }
  function unveil(state) {
    clearTimeout(state.timer);
    if (state.veil && state.veil.parentNode) state.veil.parentNode.removeChild(state.veil);
  }
  function overPanel(panel, state, ev) {
    var load = finePointer() ? dragged(ev) : null;
    if (!load) return;
    // Taken here either way: a file the page lets through, the browser
    // opens by itself.
    ev.preventDefault();
    var accepted = load.pictures && !!panel.editBox;
    try {
      ev.dataTransfer.dropEffect = accepted ? "copy" : "none";
    } catch (e) {/* not settable here */}
    if (panel.editBox) veil(panel, state, accepted);
  }
  function dropPicture(panel, state, ev) {
    var load = finePointer() ? dragged(ev) : null;
    if (!load) return;
    ev.preventDefault();
    unveil(state);
    var box = panel.editBox;
    if (!box) return;
    var all = Array.prototype.slice.call(ev.dataTransfer.files || []);
    var files = all.filter(function (f) {
      return isPicture(f.type);
    });
    if (!files.length) {
      if (all.length) bubble("error", t("notePictureOnly"));
      return;
    }
    if (!signedIn()) {
      bubble("popupLogin");
      return;
    }
    if (files.length < all.length) bubble("error", t("notePictureOnly"));
    // Where it was dropped; next to the text or on the rest of the panel,
    // the end of the note (the editor's own choice without a caret).
    var at = caretAt(box, ev.clientX, ev.clientY);
    insertPictures(panel, files, function () {
      panel.prevEditorSelection = {
        range: at,
        collapsed: true,
        text: ""
      };
    });
  }
  /* The picture button says what else works, when the pointer rests on it. */
  function hint(ev) {
    if (!finePointer()) return;
    var path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    for (var i = 0; i < path.length && i < 4; i++) {
      var el = path[i];
      var parent = el && el.parentNode;
      if (el && el.tagName === "BUTTON" && parent && parent.classList && parent.classList.contains("insert-img-wrapper")) {
        var text = t("notePictureHint").replace("{key}", pasteKey());
        if (el.title !== text) el.title = text;
        return;
      }
    }
  }
  /** `panel` is the notes panel (side-notes), once, when it first renders. */
  function attachNotes(panel) {
    if (!root.document || !notePanels || !panel || typeof panel.addEventListener !== "function" || notePanels.has(panel)) return;
    var state = {
      veil: null,
      shown: null,
      timer: 0
    };
    notePanels.set(panel, state);
    activeNotePanels.push(panel);
    panel._ipsNoteId = panel.store && panel.store.checkedNote && panel.store.checkedNote.id ? String(panel.store.checkedNote.id) : "";
    // Ahead of the editor's own paste handler, which only takes text.
    panel.addEventListener("paste", function (ev) {
      pastePicture(panel, ev);
    }, true);
    panel.addEventListener("dragstart", function (ev) {
      try {
        ev.dataTransfer.setData(OWN_DRAG, "1");
      } catch (e) {/* nothing to mark */}
    }, true);
    panel.addEventListener("dragenter", function (ev) {
      overPanel(panel, state, ev);
    });
    panel.addEventListener("dragover", function (ev) {
      overPanel(panel, state, ev);
    });
    // Leaving one part of the panel for another is not leaving the panel.
    // Its toolbar, list and header keep their content in shadow roots, and
    // what the drag enters is named as it is in there.
    panel.addEventListener("dragleave", function (ev) {
      for (var to = ev.relatedTarget; to; to = to.parentNode || to.host) {
        if (to === panel) return;
      }
      unveil(state);
    });
    panel.addEventListener("drop", function (ev) {
      dropPicture(panel, state, ev);
    });
    panel.addEventListener("mouseover", hint);
  }

  /* ---------------- weather ---------------- */
  /** The windmill normally asks /random-wallpaper, which always returns one
   * of the built-in local wallpapers. When the user has picked a wallpaper
   * source (auto rotation), ask that source for the next wallpaper instead
   * and keep the source/rotation settings. Returns true when it handled the
   * click; false lets the caller fall back to /random-wallpaper. */
  async function windmillSwitch(store) {
    try {
      if (!store || !store.wpSource) return false;
      var type = String(store.type || "");
      if (type.indexOf("Auto") === -1 && type !== "bing") return false;
      if (typeof store.timeToSwitchWallpaper !== "function") return false;
      var before = store.id;
      await store.timeToSwitchWallpaper();
      if (store.id !== before) {
        var word = typeof root.i18n === "function" ? root.i18n("wallpaper_switch_success") : "";
        if (word) {
          try {
            bubble("success", word);
          } catch (e) {/* no bubble on this page */}
        }
        return true;
      }
    } catch (e) {/* fall back to random */}
    return false;
  }
  function normalizeWeatherForecast(resp, cid) {
    var f = resp && resp.forecast;
    if (!f || !Array.isArray(f.items) || !f.items.length) return null;
    var out = Object.assign({}, f);
    if (!out.cid && cid) out.cid = cid;
    if (typeof resp.updatedAt === "number" && isFinite(resp.updatedAt)) {
      out.updatedAt = resp.updatedAt;
    } else if (!(typeof out.updatedAt === "number" && isFinite(out.updatedAt))) {
      delete out.updatedAt;
    }
    if (typeof resp.stale === "boolean") {
      out.stale = resp.stale;
    } else if (typeof out.stale !== "boolean") {
      delete out.stale;
    }
    return out;
  }
  function mergeWeatherEntry(existing, fetched, cid, name) {
    var hasPrev = !!(existing && typeof existing === "object");
    var resolvedCid = hasPrev && existing.cid || cid || fetched && fetched.cid || "";
    var resolvedName = hasPrev && existing.name || name || fetched && fetched.name || "";
    if (fetched && Array.isArray(fetched.items) && fetched.items.length) {
      var merged = Object.assign({}, hasPrev ? existing : {}, fetched, {
        cid: resolvedCid,
        name: resolvedName
      });
      if (typeof fetched.stale === "boolean") merged.stale = fetched.stale;else delete merged.stale;
      if (typeof fetched.updatedAt === "number" && isFinite(fetched.updatedAt)) {
        merged.updatedAt = fetched.updatedAt;
      }
      return merged;
    }
    if (hasPrev && Array.isArray(existing.items) && existing.items.length) {
      return Object.assign({}, existing, {
        cid: resolvedCid,
        name: resolvedName,
        stale: true
      });
    }
    return null;
  }
  function weatherLastUpdated(list, fallback) {
    var staleTs = [];
    var allTs = [];
    if (Array.isArray(list)) {
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (!item || typeof item !== "object") continue;
        if (typeof item.updatedAt === "number" && isFinite(item.updatedAt)) {
          allTs.push(item.updatedAt);
          if (item.stale === true) staleTs.push(item.updatedAt);
        }
      }
    }
    if (staleTs.length) return Math.min.apply(null, staleTs);
    if (allTs.length) return Math.max.apply(null, allTs);
    if (typeof fallback === "number" && isFinite(fallback)) return fallback;
    return Date.now();
  }

  /** Snapshot for tests and debugging. */
  function state() {
    if (!deps) return {
      attached: false
    };
    var store = deps.siteStore;
    var at = findGarden(store.sites);
    var stash = stashOf(deps.mobx.j(store.secretGarden));
    return {
      attached: true,
      ready: !!(store.firstSync && deps.settingStore.firstSync),
      on: gardenOn(),
      shown: at ? {
        pos: at,
        links: store.sites[at[0]][at[1]].children.map(function (c) {
          return c.target;
        })
      } : null,
      stash: stash ? {
        pos: stash.pos,
        links: stash.folder.children.map(function (c) {
          return c.target;
        })
      } : null,
      pages: store.sites.map(function (page) {
        return page.length;
      })
    };
  }
  root.__IPS = {
    GARDEN_UUID: GARDEN_UUID,
    GARDEN_ID: GARDEN_ID,
    GARDEN_KEY: GARDEN_KEY,
    FOLDER_FIELD: FOLDER_FIELD,
    t: t,
    isGarden: isGarden,
    attach: attach,
    attachApi: attachApi,
    attachSync: attachSync,
    pushBackup: pushBackup,
    cloudMissing: cloudMissing,
    onSyncList: onSyncList,
    onAutoBackupDone: onAutoBackupDone,
    runAutoBackup: runAutoBackup,
    buildExpectedRevs: buildExpectedRevs,
    onDownloadApplied: onDownloadApplied,
    onEmptyCloud: onEmptyCloud,
    onRecoveredChange: onRecoveredChange,
    markSessionRecovered: markSessionRecovered,
    isSessionRecovered: isSessionRecovered,
    ensureRecovered: ensureRecovered,
    guardStoreRollback: guardStoreRollback,
    guardStoreWrite: guardStoreWrite,
    beforeStoreRollback: beforeStoreRollback,
    beforeStoreWrite: beforeStoreWrite,
    pullAutoLatest: pullAutoLatest,
    applyRemoteStore: applyRemoteStore,
    recordPipePush: recordPipePush,
    cleanupPipe: cleanupPipe,
    clearStoreRevs: clearStoreRevs,
    mergeNotes: mergeNotes,
    mergeTodos: mergeTodos,
    mergeWeather: mergeWeather,
    mergeSetting: mergeSetting,
    discardUploadedImage: discardUploadedImage,
    adoptGarden: adoptGarden,
    normalize: normalize,
    beforeMerge: beforeMerge,
    afterMerge: afterMerge,
    takeFolder: takeFolder,
    addToFolder: addToFolder,
    afterEdit: afterEdit,
    folderField: folderField,
    folderValue: folderValue,
    placeInData: placeInData,
    uploadToken: uploadToken,
    uploadTokenStale: uploadTokenStale,
    attachNotes: attachNotes,
    handleInsertImg: handleInsertImg,
    windmillSwitch: windmillSwitch,
    sanitizeNoteContent: sanitizeNoteContent,
    beforeNoteSwitch: beforeNoteSwitch,
    syncNoteEditor: syncNoteEditor,
    normalizeWeatherForecast: normalizeWeatherForecast,
    mergeWeatherEntry: mergeWeatherEntry,
    weatherLastUpdated: weatherLastUpdated,
    state: state,
    // exported for tests
    _: {
      findGarden: findGarden,
      findFolder: findFolder,
      locate: locate,
      unionGarden: unionGarden,
      takeGarden: takeGarden,
      insertAt: insertAt,
      folderList: folderList,
      stashOf: stashOf,
      currentFolderKey: currentFolderKey,
      newGarden: newGarden,
      options: options,
      hasPending: hasPending,
      settlePending: settlePending,
      deps: function () {
        return deps;
      },
      sync: function () {
        return syncDeps;
      },
      firstSync: firstSync,
      upload: function () {
        return {
          extension: IS_EXTENSION,
          hasKey: !!EXTENSION_KEY
        };
      },
      notes: function () {
        return {
          pasteKey: pasteKey(),
          finePointer: finePointer(),
          pictureTypes: PICTURE_TYPES.slice()
        };
      },
      isPicture: isPicture,
      mergeNotes: mergeNotes,
      mergeTodos: mergeTodos,
      mergeWeather: mergeWeather,
      mergeSetting: mergeSetting,
      normalizeStoreRevs: normalizeStoreRevs,
      staleStoreKeys: staleStoreKeys,
      readLocalStoreRevs: readLocalStoreRevs,
      writeLocalStoreRevs: writeLocalStoreRevs,
      readLocalFreshRevs: readLocalFreshRevs,
      writeLocalFreshRevs: writeLocalFreshRevs,
      readDirtyKeys: readDirtyKeys,
      writeDirtyKeys: writeDirtyKeys,
      storeDiffersFromBase: storeDiffersFromBase,
      seedCleanSyncBases: seedCleanSyncBases,
      rehydrateDirtyKeys: rehydrateDirtyKeys,
      fetchHistoricalBase: fetchHistoricalBase,
      readSyncBaseStore: readSyncBaseStore,
      writeSyncBaseStore: writeSyncBaseStore,
      serverStoreRevs: function () {
        return serverStoreRevs;
      },
      serverFreshRevs: function () {
        return serverFreshRevs;
      },
      pipeKeyExpectedRev: function () {
        return pipeKeyExpectedRev;
      },
      apiTransport: function () {
        return apiTransport;
      },
      pendingNoteUploads: function () {
        return pendingNoteUploads;
      },
      switchedDraftHtml: function () {
        return switchedDraftHtml;
      },
      insertPictures: insertPictures,
      handleInsertImg: handleInsertImg
    }
  };
})(typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : this);
