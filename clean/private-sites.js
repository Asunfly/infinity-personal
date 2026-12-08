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
      notePictureOnly: "只能插入 PNG、JPG、GIF、WebP 图片"
    },
    "zh-TW": {
      folder: "資料夾",
      noFolder: "不放入資料夾",
      secretGarden: "秘密花園",
      addedHidden: "已加入秘密花園（目前已隱藏，可在「設定 → 檢視」中開啟顯示）",
      loginToUpload: "請先登入後再上傳圖片",
      notePictureHint: "插入圖片（也可以按 {key} 貼上，或把圖片拖進筆記）",
      notePictureDrop: "放開滑鼠，把圖片插入筆記",
      notePictureOnly: "只能插入 PNG、JPG、GIF、WebP 圖片"
    },
    en: {
      folder: "Folder",
      noFolder: "No folder",
      secretGarden: "Secret Garden",
      addedHidden: "Added to the Secret Garden (hidden now; turn it on in Settings → View)",
      loginToUpload: "Please sign in to upload images",
      notePictureHint: "Insert a picture (or paste one with {key}, or drop it on the note)",
      notePictureDrop: "Drop to put the picture into the note",
      notePictureOnly: "Only PNG, JPG, GIF and WebP pictures can be added"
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
  function act(fn) {
    return deps && deps.mobx && deps.mobx.i ? deps.mobx.i(fn) : fn();
  }
  /** Called by the bundle once the sync store exists. `stores` are the
   * stores it backs up (site, setting, note, ...). */
  function attachSync(syncStore, getUserStore, stores) {
    if (syncStore) syncDeps = {
      sync: syncStore,
      user: getUserStore,
      stores: stores || []
    };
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
  /**
   * The server names the stores the cloud has no copy of. That happens to
   * accounts used before backup records were complete snapshots: the
   * unchanged stores were pruned away with the old records. Once this
   * client is in step with the cloud, queue its own copy of each such
   * store for the next backup, the same way "keep my local data" does.
   */
  var requeued = {};
  var requeueRetries = 0;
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
  function insertPictures(panel, files, place) {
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
        if (placed) panel.saveCursorPosition();else place();
        placed = true;
        return panel.handleInsertImg({
          detail: {
            file: file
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
    attachSync: attachSync,
    cloudMissing: cloudMissing,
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
      isPicture: isPicture
    }
  };
})(typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : this);
