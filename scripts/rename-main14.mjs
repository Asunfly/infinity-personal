#!/usr/bin/env node
/**
 * rename-main14.mjs — rename confirmed-meaning locals in clean/14.js
 * (newtab main app: 224 webpack modules in one chunk file).
 *
 * Same rules as rename-5js.mjs, extended to many modules:
 * - Only Babel scope.rename, never regex/sed. Renaming a binding updates
 *   every reference of that binding inside its own module function and
 *   nothing else.
 * - Only names whose meaning was confirmed by reading the code are listed.
 *   The custom-element tag a class registers as IS its identity
 *   (e.g. the class registered as "side-weather" is the weather panel);
 *   store classes/instances are confirmed by their fields and by the
 *   export key that returns them.
 * - NEVER renamed: object property names, export key strings, string
 *   literals (incl. tag names, CSS classes, i18n keys), chrome.* APIs,
 *   lit-html template contents.
 * - Each entry is { module, old, new, why }. A module is located by its
 *   index in the chunk's module array (base offset read from the
 *   Array(N).concat(...) call). Re-runs are safe: an entry whose old
 *   binding is gone but whose new binding exists is skipped as already
 *   done; an entry where neither exists aborts with an error.
 *
 * Usage: node rename-main14.mjs <path-to-clean/14.js>
 * Run `node --check clean/14.js` after every batch.
 */
import fs from "node:fs";
import * as parser from "@babel/parser";
import _traverse from "@babel/traverse";
import _generate from "@babel/generator";

const traverse = _traverse.default || _traverse;
const generate = _generate.default || _generate;

// ---------------------------------------------------------------------------
// Batch 1 — small component modules + store modules (confirmed by reading)
// ---------------------------------------------------------------------------
const RENAME = [
  // mod 106 — message toast component (tag i-message; exports iMessage/message)
  { module: 106, marker: "i-message", old: "d", new: "IMessage", why: "i-message component class" },
  // mod 395 — bubble/toast component (tag i-bubble)
  { module: 395, marker: "i-bubble", old: "b", new: "IBubble", why: "i-bubble component class" },
  // mod 416 — edit-icon panel helpers + components
  { module: 416, marker: "i-editicon", old: "h", new: "IEditImg", why: "i-edit-img component class" },
  { module: 416, marker: "i-editicon", old: "x", new: "TipQuestion", why: "tip-question component class" },
  { module: 416, marker: "i-editicon", old: "O", new: "IEditicon", why: "i-editicon component class (alias _ left alone)" },
  { module: 416, marker: "i-editicon", old: "m", new: "IconEditService", why: "helper class: getTargetInfo(url)/uploadIcon(file)" },
  { module: 416, marker: "i-editicon", old: "b", new: "iconEditService", why: "singleton instance of IconEditService" },
  // mod 417 — image cropper (tag i-cropper, cropperjs)
  { module: 417, marker: "i-cropper", old: "c", new: "ICropper", why: "i-cropper component class" },
  // mod 435 — svg component (tag i-svg)
  { module: 435, marker: "i-svg", old: "r", new: "ISvg", why: "i-svg component class" },
  // mod 468 — confirm dialog (tag i-confirm; exports IConfirm)
  { module: 468, marker: "i-confirm", old: "s", new: "IConfirm", why: "i-confirm component class" },
  // mod 469 — iconfont svg (tag i-usesvg, renders <svg><use>)
  { module: 469, marker: "i-usesvg", old: "r", new: "IUsesvg", why: "i-usesvg component class" },
  // mod 471 — color picker (tag i-colorpicker)
  { module: 471, marker: "i-colorpicker", old: "c", new: "IColorpicker", why: "i-colorpicker component class" },
  // mod 476 — input (tag i-input)
  { module: 476, marker: "i-input", old: "s", new: "IInput", why: "i-input component class" },
  // mod 477 — textarea (tag i-textarea)
  { module: 477, marker: "i-textarea", old: "s", new: "ITextarea", why: "i-textarea component class" },
  // mod 478 — text icon (tag i-texticon)
  { module: 478, marker: "i-texticon", old: "p", new: "ITexticon", why: "i-texticon component class" },
  // mod 479 — image icon (tag i-imgicon)
  { module: 479, marker: "i-imgicon", old: "c", new: "IImgicon", why: "i-imgicon component class" },
  // mod 602 — sync store + first-sync modals
  { module: 602, marker: "modal-first-sync", old: "w", new: "ModalFirstSync", why: "modal-first-sync component class" },
  { module: 602, marker: "modal-first-sync", old: "_", new: "ModalImportType", why: "modal-import-type component class" },
  { module: 602, marker: "modal-first-sync", old: "$", new: "SyncStore", why: "sync store class (initSyncStore: autoBackupPipe/syncId/lastSyncTime/...)" },
  { module: 602, marker: "modal-first-sync", old: "C", new: "syncStore", why: "singleton instance of SyncStore, exported as syncStore" },
  // mod 626 — favicon (tag i-favicon)
  { module: 626, marker: "i-favicon", old: "l", new: "IFavicon", why: "i-favicon component class" },
  // mod 638 — search box helper (tag i-search)
  { module: 638, marker: "i-search", old: "p", new: "ISearch", why: "i-search component class" },
  // mod 309 — sync base (LocalSync) + registries
  { module: 309, marker: "initSyncStore", old: "l", new: "LocalSync", why: "sync-store base class (initSyncStore/initAutoBackup/getBackupData)" },
  { module: 309, marker: "initSyncStore", old: "a", new: "syncStoresByKey", why: "registry: storage key -> store instance" },
  { module: 309, marker: "initSyncStore", old: "s", new: "usedBackupFileKeys", why: "set of registered backup file keys (dup check)" },
  { module: 309, marker: "initSyncStore", old: "c", new: "syncTabsStore", why: "fn(key): rollback store by key; exported as syncTabsStore" },
  // mod 429 — user store (class x has isLogin/token/userInfo; _ = new x())
  { module: 429, marker: "userStore", old: "x", new: "UserStore", why: "user store class" },
  { module: 429, marker: "userStore", old: "_", new: "userStore", why: "singleton instance of UserStore, exported as userStore" },
  // mod 431 — plugin store (registry of side panels)
  { module: 431, marker: "pluginStore", old: "a", new: "PluginOpenedNotifier", why: "tiny observable class with opened(t) hook" },
  { module: 431, marker: "pluginStore", old: "s", new: "pluginOpenedNotifier", why: "observable instance of PluginOpenedNotifier" },
  { module: 431, marker: "pluginStore", old: "c", new: "PluginStore", why: "plugin store class (pluginsMap/pluginsTags/pluginViews/show/hideLast)" },
  { module: 431, marker: "pluginStore", old: "p", new: "pluginStore", why: "singleton instance of PluginStore, exported as pluginStore" },
  // mod 601 — central store registry (re-exports + gmail/privacy stores)
  { module: 601, marker: "LocalSync", old: "m", new: "GmailStore", why: "gmail store class (unreadEmailCount/update)" },
  { module: 601, marker: "LocalSync", old: "b", new: "gmailStore", why: "singleton instance of GmailStore, exported as gmailStore" },
  { module: 601, marker: "LocalSync", old: "w", new: "PrivacyStore", why: "privacy store class (userDate/collectData agree/refuse)" },
  { module: 601, marker: "LocalSync", old: "x", new: "privacyStore", why: "singleton instance of PrivacyStore, exported as privacyStore" },
  // mod 610 — weather store
  { module: 610, marker: "weatherStore", old: "b", new: "WeatherStore", why: "weather store class (localData/list/unit/lastUpdated)" },
  { module: 610, marker: "weatherStore", old: "v", new: "weatherStore", why: "singleton instance of WeatherStore, exported as weatherStore" },
  { module: 610, marker: "weatherStore", old: "y", new: "getCurrentWeather", why: "fn exported as getCurrentWeather" },
  { module: 610, marker: "weatherStore", old: "p", new: "weatherCodeLabels", why: "weather condition code (100-404) -> i18n label map" },

  // ---------------------------------------------------------------------------
  // Batch 2 — mod 811 core newtab components (tag = identity, confirmed by probe)
  // ---------------------------------------------------------------------------
  { module: 811, marker: "newtab-main", old: "Li", new: "NewtabMain", why: "newtab-main component class" },
  { module: 811, marker: "newtab-search", old: "ri", new: "NewtabSearch", why: "newtab-search component class" },
  { module: 811, marker: "newtab-icons", old: "li", new: "NewtabIcons", why: "newtab-icons component class" },
  { module: 811, marker: "newtab-topbar", old: "E", new: "NewtabTopbar", why: "newtab-topbar component class" },
  { module: 811, marker: "newtab-topsite", old: "zi", new: "NewtabTopsite", why: "newtab-topsite component class" },
  { module: 811, marker: "icon-content", old: "dt", new: "IconContent", why: "icon-content component class" },
  { module: 811, marker: "icon-box", old: "ut", new: "IconBox", why: "icon-box component class" },
  { module: 811, marker: "icon-folder", old: "ft", new: "IconFolder", why: "icon-folder component class" },
  { module: 811, marker: "icon-search-icons", old: "hi", new: "IconSearchIcons", why: "icon-search-icons component class" },
  { module: 811, marker: "icon-search", old: "mi", new: "IconSearch", why: "icon-search component class" },
  { module: 811, marker: "bookmark-item", old: "m", new: "BookmarkItem", why: "bookmark-item component class" },
  { module: 811, marker: "bookmarks-popup", old: "j", new: "BookmarksPopup", why: "bookmarks-popup component class" },
  { module: 811, marker: "topbar-bookmarks", old: "C", new: "TopbarBookmarks", why: "topbar-bookmarks component class" },
  { module: 811, marker: "topbar-useful", old: "Ui", new: "TopbarUseful", why: "topbar-useful component class" },
  { module: 811, marker: "i-menu", old: "q", new: "IMenu", why: "i-menu component class" },
  { module: 811, marker: "i-mask", old: "yt", new: "IMask", why: "i-mask component class" },

  // ---------------------------------------------------------------------------
  // Batch 3 — mod 811 side panels: weather / todos / notes (tag = identity;
  // spot-checked: fo uses weatherStore, Zo uses todoStore, Rn uses noteStore)
  // ---------------------------------------------------------------------------
  { module: 811, marker: "side-weather", old: "fo", new: "SideWeather", why: "side-weather component class" },
  { module: 811, marker: "weather-item", old: "Ki", new: "WeatherItem", why: "weather-item component class" },
  { module: 811, marker: "add-weather-modal", old: "po", new: "AddWeatherModal", why: "add-weather-modal component class" },
  { module: 811, marker: "i-datepicker", old: "Ao", new: "IDatepicker", why: "i-datepicker component class" },
  { module: 811, marker: "side-todo-input", old: "Co", new: "SideTodoInput", why: "side-todo-input component class" },
  { module: 811, marker: "side-todo-item", old: "Ho", new: "SideTodoItem", why: "side-todo-item component class" },
  { module: 811, marker: "side-todo-empty", old: "qo", new: "SideTodoEmpty", why: "side-todo-empty component class" },
  { module: 811, marker: "todo-tooltip", old: "Vo", new: "TodoTooltip", why: "todo-tooltip component class" },
  { module: 811, marker: "todo-delete-tips", old: "Yo", new: "TodoDeleteTips", why: "todo-delete-tips component class" },
  { module: 811, marker: "side-todos", old: "Zo", new: "SideTodos", why: "side-todos component class" },
  { module: 811, marker: "i-permission-popup", old: "zo", new: "IPermissionPopup", why: "i-permission-popup component class" },
  { module: 811, marker: "note-delete-tips", old: "sn", new: "NoteDeleteTips", why: "note-delete-tips component class" },
  { module: 811, marker: "side-notes-item", old: "cn", new: "SideNotesItem", why: "side-notes-item component class" },
  { module: 811, marker: "side-notes-list", old: "dn", new: "SideNotesList", why: "side-notes-list component class" },
  { module: 811, marker: "add-note-btn", old: "un", new: "AddNoteBtn", why: "add-note-btn component class" },
  { module: 811, marker: "note-empty", old: "bn", new: "NoteEmpty", why: "note-empty component class" },
  { module: 811, marker: "add-note-link", old: "$n", new: "AddNoteLink", why: "add-note-link component class" },
  { module: 811, marker: "note-editor-options", old: "Tn", new: "NoteEditorOptions", why: "note-editor-options component class" },
  { module: 811, marker: "note-editor", old: "Pn", new: "NoteEditor", why: "note-editor component class" },
  { module: 811, marker: "side-notes", old: "Rn", new: "SideNotes", why: "side-notes component class" },

  // ---------------------------------------------------------------------------
  // Batch 4 — mod 811 search / icons / settings / user panels (tag = identity;
  // spot-checked: nr has default/custom search tabs, ms has donate/QQ/repair,
  // Ns has floatScale, Fs has initIEditicon)
  // ---------------------------------------------------------------------------
  { module: 811, marker: "i-tabs", old: "Nn", new: "ITabs", why: "i-tabs component class" },
  { module: 811, marker: "side-search-default", old: "zn", new: "SideSearchDefault", why: "side-search-default component class" },
  { module: 811, marker: "custom-engine-card", old: "Qn", new: "CustomEngineCard", why: "custom-engine-card component class" },
  { module: 811, marker: "custom-engine", old: "Zn", new: "CustomEngine", why: "custom-engine component class" },
  { module: 811, marker: "custom-engine-add", old: "tr", new: "CustomEngineAdd", why: "custom-engine-add component class" },
  { module: 811, marker: "side-search-custom", old: "ir", new: "SideSearchCustom", why: "side-search-custom component class" },
  { module: 811, marker: "side-search", old: "nr", new: "SideSearch", why: "side-search component class" },
  { module: 811, marker: "icons-default", old: "vr", new: "IconsDefault", why: "icons-default component class" },
  { module: 811, marker: "icons-custom", old: "xr", new: "IconsCustom", why: "icons-custom component class" },
  { module: 811, marker: "side-icons", old: "Ar", new: "SideIcons", why: "side-icons component class" },
  { module: 811, marker: "i-side2", old: "Wi", new: "ISide2", why: "i-side2 component class" },
  { module: 811, marker: "i-side2-header", old: "Qi", new: "ISide2Header", why: "i-side2-header component class" },
  { module: 811, marker: "i-switch", old: "Es", new: "ISwitch", why: "i-switch component class" },
  { module: 811, marker: "side-float-scale", old: "Ls", new: "SideFloatScale", why: "side-float-scale component class" },
  { module: 811, marker: "side-layout-modal", old: "Ms", new: "SideLayoutModal", why: "side-layout-modal component class" },
  { module: 811, marker: "side-setting", old: "Ns", new: "SideSetting", why: "side-setting component class" },
  { module: 811, marker: "side-profile", old: "Bs", new: "SideProfile", why: "side-profile component class" },
  { module: 811, marker: "side-editicon", old: "Fs", new: "SideEditicon", why: "side-editicon component class" },
  { module: 811, marker: "side-tutorial", old: "Js", new: "SideTutorial", why: "side-tutorial component class" },
  { module: 811, marker: "side-user", old: "ms", new: "SideUser", why: "side-user component class" },

  // ---------------------------------------------------------------------------
  // Batch 5a — mod 811 user / login / sync / misc modals (tag = identity;
  // spot-checked: _a is login form w/ userStore, Ea closes logout confirm,
  // Va is profile w/ avatar cropper, Za is sync list w/ manualBackup)
  // ---------------------------------------------------------------------------
  { module: 811, marker: "donate-qrcode", old: "ea", new: "DonateQrcode", why: "donate-qrcode component class" },
  { module: 811, marker: "donate-section", old: "oa", new: "DonateSection", why: "donate-section component class" },
  { module: 811, marker: "qqgroup-section", old: "la", new: "QqgroupSection", why: "qqgroup-section component class" },
  { module: 811, marker: "user-login", old: "_a", new: "UserLogin", why: "user-login component class" },
  { module: 811, marker: "logining-loading", old: "Oa", new: "LoginingLoading", why: "logining-loading component class" },
  { module: 811, marker: "mobile-qrcode", old: "ja", new: "MobileQrcode", why: "mobile-qrcode component class" },
  { module: 811, marker: "logout-confirm", old: "Ea", new: "LogoutConfirm", why: "logout-confirm component class" },
  { module: 811, marker: "i-userinput", old: "Ba", new: "IUserinput", why: "i-userinput component class" },
  { module: 811, marker: "profile-modal", old: "Ha", new: "ProfileModal", why: "profile-modal component class" },
  { module: 811, marker: "user-profile", old: "Va", new: "UserProfile", why: "user-profile component class" },
  { module: 811, marker: "modal-sync-list", old: "Za", new: "ModalSyncList", why: "modal-sync-list component class" },
  { module: 811, marker: "user-card", old: "Ja", new: "UserCard", why: "user-card component class" },
  { module: 811, marker: "user-permission-modal", old: "es", new: "UserPermissionModal", why: "user-permission-modal component class" },
  { module: 811, marker: "user-permission", old: "os", new: "UserPermission", why: "user-permission component class" },
  { module: 811, marker: "modal-repair-contact", old: "as", new: "ModalRepairContact", why: "modal-repair-contact component class" },
  { module: 811, marker: "side-repair-modal", old: "ls", new: "SideRepairModal", why: "side-repair-modal component class" },
  { module: 811, marker: "side-repair-badversion-modal", old: "hs", new: "SideRepairBadversionModal", why: "side-repair-badversion-modal component class" },
  { module: 811, marker: "user-relogin", old: "il", new: "UserRelogin", why: "user-relogin component class" },
  { module: 811, marker: "modal-userdata", old: "rl", new: "ModalUserdata", why: "modal-userdata component class" },
  { module: 811, marker: "modal-collectdata", old: "sl", new: "ModalCollectdata", why: "modal-collectdata component class" },
  { module: 811, marker: "modal-uninstall", old: "cl", new: "ModalUninstall", why: "modal-uninstall component class" },
  { module: 811, marker: "modal-privacy", old: "dl", new: "ModalPrivacy", why: "modal-privacy component class" },
  { module: 811, marker: "modal-notification-cards", old: "Ii", new: "ModalNotificationCards", why: "modal-notification-cards component class" },
  { module: 811, marker: "modal-notification", old: "$i", new: "ModalNotification", why: "modal-notification component class" },

  // ---------------------------------------------------------------------------
  // Batch 5b — mod 811 wallpaper / settings remainder (tag = identity;
  // spot-checked: Yl has _emitCollectEvent, Kl has cloud-wallpaper/auto tabs,
  // Ec is the plugin-box container with on-close -> hide)
  // ---------------------------------------------------------------------------
  { module: 811, marker: "solid-color-items", old: "_l", new: "SolidColorItems", why: "solid-color-items component class" },
  { module: 811, marker: "color-editor-popup", old: "Sl", new: "ColorEditorPopup", why: "color-editor-popup component class" },
  { module: 811, marker: "cloud-wallpaper", old: "jl", new: "CloudWallpaper", why: "cloud-wallpaper component class" },
  { module: 811, marker: "modal-library-edit", old: "Nl", new: "ModalLibraryEdit", why: "modal-library-edit component class" },
  { module: 811, marker: "modal-library-preview", old: "zl", new: "ModalLibraryPreview", why: "modal-library-preview component class" },
  { module: 811, marker: "auto-wallpaper", old: "ql", new: "AutoWallpaper", why: "auto-wallpaper component class" },
  { module: 811, marker: "wp-item-raw", old: "Vl", new: "WallpaperItemRaw", why: "wp-item-raw component class" },
  { module: 811, marker: "wp-item", old: "Yl", new: "WallpaperItem", why: "wp-item component class" },
  { module: 811, marker: "wallpaper-default", old: "Kl", new: "WallpaperDefault", why: "wallpaper-default component class" },
  { module: 811, marker: "modal-wallpaper-default", old: "tc", new: "ModalWallpaperDefault", why: "modal-wallpaper-default component class" },
  { module: 811, marker: "setting-guide", old: "vc", new: "SettingGuide", why: "setting-guide component class" },
  { module: 811, marker: "setting-home", old: "wc", new: "SettingHome", why: "setting-home component class" },
  { module: 811, marker: "login-tips-content", old: "jc", new: "LoginTipsContent", why: "login-tips-content component class" },
  { module: 811, marker: "login-tips", old: "Cc", new: "LoginTips", why: "login-tips component class" },
  { module: 811, marker: "plugin-box", old: "Ec", new: "PluginBox", why: "plugin-box component class" },
  { module: 811, marker: "i-dot-expanded", old: "lc", new: "IDotExpanded", why: "i-dot-expanded component class" },

  // ---------------------------------------------------------------------------
  // Batch 6 — remaining store modules (confirmed by initSyncStore keys +
  // the export that returns the instance; mod 601 registry maps each to its
  // store name: todoStore<-383, settingStore<-430, wallpaperStore<-609,
  // siteStore<-612, searchStore<-613, noteStore<-614)
  // ---------------------------------------------------------------------------
  { module: 383, marker: "todoList", old: "h", new: "TodoStore", why: "todo store class (todoList/listLength, autoBackup 'todo')" },
  { module: 383, marker: "todoList", old: "u", new: "todoStore", why: "singleton instance of TodoStore, exported as a" },
  { module: 430, marker: "updatetime", old: "f", new: "SettingStore", why: "setting store class (setting/permission/updatetime)" },
  { module: 430, marker: "updatetime", old: "m", new: "settingStore", why: "singleton instance of SettingStore, exported as b" },
  { module: 430, marker: "updatetime", old: "v", new: "requestCalcSize", why: "fn: computes layout sizes from settings, exported as a" },
  { module: 609, marker: "wpSource", old: "O", new: "WallpaperStore", why: "wallpaper store class (id/urlInUI/wpSource/color/blur/...)" },
  { module: 609, marker: "wpSource", old: "S", new: "wallpaperStore", why: "singleton instance of WallpaperStore, exported as a" },
  { module: 612, marker: "redirectVersion", old: "f", new: "SiteStore", why: "site store class (sites/redirectVersion/updatedIconVersion)" },
  { module: 612, marker: "redirectVersion", old: "m", new: "siteStore", why: "singleton instance of SiteStore, exported as a" },
  { module: 613, marker: "searchEngine", old: "h", new: "SearchStore", why: "search store class (searchEngine/list/listHash/ignoreSuggest/...)" },
  { module: 613, marker: "searchEngine", old: "u", new: "searchStore", why: "singleton instance of SearchStore, exported as a" },
  { module: 614, marker: "checkedId", old: "h", new: "NoteStore", why: "note store class (list/checkedId, autoBackup 'note')" },
  { module: 614, marker: "checkedId", old: "u", new: "noteStore", why: "singleton instance of NoteStore, exported as a" },

  // ---------------------------------------------------------------------------
  // Batch 7a — mod 811 untagged state/helper classes: bookmarks, icons UI,
  // drag & FLIP animation (confirmed by reading each class + its instance)
  // ---------------------------------------------------------------------------
  { module: 811, marker: "updateBookmarks", old: "k", new: "TopbarBookmarksState", why: "topbar bookmarks state (list/listInTopBar/updateBookmarks via chrome.bookmarks)" },
  { module: 811, marker: "updateBookmarks", old: "O", new: "topbarBookmarksState", why: "singleton instance of TopbarBookmarksState" },
  { module: 811, marker: "setAddIconActiveStatus", old: "M", new: "AddIconActiveState", why: "empty observable class; instance exposes setAddIconActiveStatus -> iconsUiState.changeIconActive" },
  { module: 811, marker: "setAddIconActiveStatus", old: "D", new: "addIconActiveState", why: "observable instance of AddIconActiveState" },
  { module: 811, marker: "folderIndexs", old: "U", new: "IconsUiState", why: "icons UI state (flipStatus/iconEditing/folderIndexs/iconActive/...)" },
  { module: 811, marker: "folderIndexs", old: "B", new: "iconsUiState", why: "singleton instance of IconsUiState" },
  { module: 811, marker: "_animations", old: "Q", new: "FlipAnimator", why: "FLIP animation helper (root/selector/duration/easing/viewBox, _first/_last/_animations)" },
  { module: 811, marker: "dragMergeHolderIndexs", old: "tt", new: "IconDragState", why: "icon drag state (dragId/dragIndexs/dropTargetId/folderTimer/...)" },
  { module: 811, marker: "dragMergeHolderIndexs", old: "et", new: "iconDragState", why: "singleton instance of IconDragState" },
  { module: 811, marker: "mouseup", old: "Fe", new: "MouseDragHandler", why: "mouse drag handler (mousedown/mousemove/mouseup streams)" },
  { module: 811, marker: "mobileStartDelayLimit", old: "ii", new: "TouchDragHandler", why: "touch drag handler (touchstart, mobileStartDelayLimit)" },
  { module: 811, marker: "drag$", old: "oi", new: "DragHandler", why: "unified drag handler: pc=new MouseDragHandler, mobile=new TouchDragHandler" },

  // ---------------------------------------------------------------------------
  // Batch 7b — mod 811 remaining state classes: notifications, top sites,
  // search-engine editing, icon list, custom icon card, settings view model,
  // wallpaper library (confirmed by reading each class + its instance)
  // ---------------------------------------------------------------------------
  { module: 811, marker: "unreadNotifications", old: "Oi", new: "NotificationStore", why: "notification store (notifications/unreadNotifications/retrieveList /notification/list)" },
  { module: 811, marker: "unreadNotifications", old: "Si", new: "notificationStore", why: "singleton instance of NotificationStore" },
  { module: 811, marker: "topSites", old: "Mi", new: "TopSitesState", why: "top sites state (chrome.topSites.get, localStorage 'topSites')" },
  { module: 811, marker: "topSites", old: "Di", new: "topSitesState", why: "singleton instance of TopSitesState" },
  { module: 811, marker: "createEngineAdd", old: "Hn", new: "SearchEngineEditState", why: "search-engine editing state (editing/editData/submit via searchStore.createEngine*)" },
  { module: 811, marker: "createEngineAdd", old: "Wn", new: "searchEngineEditState", why: "singleton instance of SearchEngineEditState" },
  { module: 811, marker: "loadNextPage", old: "pr", new: "IconListState", why: "icon list state (getIcon API pagination/search/changeNav incl. 'app' nav)" },
  { module: 811, marker: "loadNextPage", old: "dr", new: "iconListState", why: "singleton instance of IconListState" },
  { module: 811, marker: "customIconCardShow", old: "kr", new: "CustomIconCardState", why: "custom icon card state (showCustomIconCard/hideCustomIconCard)" },
  { module: 811, marker: "customIconCardShow", old: "Or", new: "customIconCardState", why: "singleton instance of CustomIconCardState" },
  { module: 811, marker: "layoutView", old: "js", new: "SettingViewModel", why: "settings panel nav/view model (layoutView/viewData: wallpaper/link/notice/view)" },
  { module: 811, marker: "layoutView", old: "$s", new: "settingViewModel", why: "singleton instance of SettingViewModel" },
  { module: 811, marker: "idb-wallpaper", old: "yl", new: "WallpaperLibraryState", why: "wallpaper library state (cloudItems/localItems in IndexedDB 'idb-wallpaper'/collectItems/filters)" },
  { module: 811, marker: "idb-wallpaper", old: "wl", new: "wallpaperLibraryState", why: "singleton instance of WallpaperLibraryState" },
  { module: 811, marker: "custom-wallpaper-library", old: "Ll", new: "CustomWallpaperLibrary", why: "custom wallpaper library (customLibraryMap/switch_interval_options/upload queue)" },
  { module: 811, marker: "custom-wallpaper-library", old: "Rl", new: "customWallpaperLibrary", why: "singleton instance of CustomWallpaperLibrary" },

  // ---------------------------------------------------------------------------
  // Batch 8 — viewer components + small utility modules (confirmed by reading)
  // ---------------------------------------------------------------------------
  { module: 811, marker: "i-viewer-root", old: "Vs", new: "IViewerRoot", why: "i-viewer-root component class (image viewer: src/showStatus/originRect/FLIP zoom)" },
  { module: 811, marker: "i-viewer", old: "Xs", new: "IViewer", why: "i-viewer component class (alias Qs left alone)" },
  { module: 315, marker: "listenTask", old: "o", new: "TaskEventBus", why: "task event bus class (_events Map, listenTask/execTask)" },
  { module: 396, marker: "_setCaches", old: "o", new: "MethodCallCache", why: "base class holding _caches + _setCaches (deferred method calls)" },
  { module: 396, marker: "重复注册", old: "r", new: "createDeferredProxy", why: "proxy factory: replays cached calls when a method is registered, warns on duplicate registration" },
  { module: 617, marker: "isShowAppModal", old: "s", new: "ExtensionAppListState", why: "extension & Chrome apps list state (extensionList/appList/getAll/toggleOpen/uninstall)" },
  { module: 617, marker: "isShowAppModal", old: "l", new: "extensionAppListState", why: "singleton instance of ExtensionAppListState (assigned to e.a)" },
  { module: 624, marker: "nextRawURL", old: "s", new: "NextWallpaperState", why: "next-wallpaper state (onlyOneItem/ready/nextId/nextRawURL/nextURL/nextItem, LocalSync)" },
  { module: 624, marker: "nextRawURL", old: "l", new: "nextWallpaperState", why: "singleton instance of NextWallpaperState, exported as a" },

  // ---------------------------------------------------------------------------
  // Batch 9 — small utility modules (confirmed by reading)
  // NOTE: mod 334 (slave<->chatai iframe bridge) is AI-related dead code and
  // is intentionally NOT renamed.
  // ---------------------------------------------------------------------------
  { module: 311, marker: "analytics-status-time", old: "r", new: "analytics", why: "analytics tracker instance (ga/sendPageView/sendEvent, gated by privacyStore.collectData)" },
  { module: 398, marker: "Notification.requestPermission", old: "s", new: "requestNotificationPermission", why: "async fn requesting notification permission (Notification API or extension permission)" },
  { module: 432, marker: "unsafeHTML can only be used", old: "a", new: "unsafeHTML", why: "lit-html unsafeHTML directive (vendored, Polymer license)" },
  { module: 611, marker: "isEmail", old: "o", new: "validators", why: "form validators object (isNonEmpty/minLength/isEmail/isPhone)" },
  { module: 618, marker: "styleMap", old: "r", new: "styleMap", why: "lit-html styleMap directive (vendored, Polymer license)" },
  { module: 620, marker: "getRandomValues", old: "o", new: "generateRandomId", why: "nanoid-style random id fn (default 21 chars, crypto.getRandomValues)" },

  // ---------------------------------------------------------------------------
  // Batch 10 — slave channel (confirmed by reading)
  // ---------------------------------------------------------------------------
  { module: 161, marker: "slave初始化错误", old: "s", new: "slave", why: "slave channel instance (Workbox SW channel or background postTask bridge, TaskEventBus scheduler)" },
];

const file = process.argv[2];
if (!file) { console.error("usage: node rename-main14.mjs <path-to-14.js>"); process.exit(2); }
const code = fs.readFileSync(file, "utf8");
const ast = parser.parse(code, { sourceType: "script" });

// locate the chunk's module functions: push([[ids], Array(N).concat([fn...])])
// IMPORTANT: only functions that are direct elements of THAT concat array
// are modules. (An earlier version matched any FunctionExpression whose
// parent was an ArrayExpression and mis-aimed one rename into an unrelated
// nested array function. Never do that again.)
let moduleArrayPath = null;
let base = 0;
traverse(ast, {
  CallExpression(path) {
    const callee = path.node.callee;
    if (callee.type === "MemberExpression" && callee.property.name === "push") {
      const args = path.node.arguments;
      if (args.length === 1 && args[0].type === "ArrayExpression" && args[0].elements.length === 2) {
        const mods = args[0].elements[1];
        if (mods.type === "CallExpression" && mods.callee.type === "MemberExpression"
          && mods.callee.property.name === "concat") {
          const obj = mods.callee.object;
          if (obj.type === "CallExpression" && obj.callee.name === "Array"
            && obj.arguments[0]?.type === "NumericLiteral") base = obj.arguments[0].value;
          // find the ArrayExpression argument of the concat call as a PATH
          path.traverse({
            ArrayExpression(p) {
              if (!moduleArrayPath && p.parent === mods && p.node.elements.some((e) => e && e.type === "FunctionExpression")) {
                moduleArrayPath = p;
              }
            },
          });
        }
      }
    }
  },
});
if (!moduleArrayPath) { console.error("module array not found in", file); process.exit(1); }
const byId = new Map();
moduleArrayPath.get("elements").forEach((elPath, idx) => {
  if (elPath.node && elPath.node.type === "FunctionExpression") byId.set(base + idx, elPath);
});
if (byId.size === 0) { console.error("no module functions found in", file); process.exit(1); }
console.log(`modules found: ${byId.size} (base ${base})`);

function findBinding(modulePath, name) {
  // ONLY the binding declared in the module function's own scope.
  // (An earlier fallback also matched same-named bindings in nested scopes
  // and wrongly renamed unrelated locals on re-runs. Never do that again:
  // every rename target so far is module-level, and any future nested
  // target needs its own explicit locator, not a fuzzy fallback.)
  return modulePath.scope.getBinding(name);
}

let renamed = 0, skipped = 0;
for (const e of RENAME) {
  const modulePath = byId.get(e.module);
  if (!modulePath) { console.error(`module ${e.module} not found — aborting`); process.exit(1); }
  // marker check: the module must contain the expected tag/export string,
  // otherwise we are aiming at the wrong module — abort, never guess.
  const moduleCode = generate(modulePath.node, {}).code;
  if (!moduleCode.includes(e.marker)) {
    console.error(`mod ${e.module}: marker "${e.marker}" NOT FOUND in module — wrong module, aborting`);
    process.exit(1);
  }
  const binding = findBinding(modulePath, e.old);
  if (binding) {
    const refs = binding.referencePaths.length;
    try {
      binding.scope.rename(e.old, e.new);
    } catch (err) {
      console.error(`mod ${e.module}: rename ${e.old} -> ${e.new} FAILED: ${err.message}`);
      process.exit(1);
    }
    console.log(`  mod ${e.module}: ${e.old} -> ${e.new} (${refs} refs) — ${e.why}`);
    renamed++;
  } else if (modulePath.scope.getBinding(e.new) || findBinding(modulePath, e.new)) {
    console.log(`  mod ${e.module}: ${e.old} -> ${e.new} already done, skip`);
    skipped++;
  } else {
    console.error(`mod ${e.module}: binding ${e.old} NOT FOUND (and ${e.new} absent) — aborting`);
    process.exit(1);
  }
}

const out = generate(ast, { retainLines: true }).code;
fs.writeFileSync(file, out);
console.log(`renamed ${renamed}, skipped ${skipped}, total entries ${RENAME.length}`);
