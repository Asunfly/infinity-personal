(window.webpackJsonp = window.webpackJsonp || []).push([[40], {
  601: function (e, t, r) {
    "use strict";

    r.r(t), r.d(t, "LocalSync", function () {
      return localSyncModule.a;
    }), r.d(t, "syncTabsStore", function () {
      return localSyncModule.b;
    }), r.d(t, "pluginStore", function () {
      return pluginStoreModule.pluginStore;
    }), r.d(t, "userStore", function () {
      return userStoreModule.userStore;
    }), r.d(t, "settingStore", function () {
      return settingStoreModule.b;
    }), r.d(t, "requestCalcSize", function () {
      return settingStoreModule.a;
    }), r.d(t, "siteStore", function () {
      return siteStoreModule.a;
    }), r.d(t, "searchStore", function () {
      return searchStoreModule.a;
    }), r.d(t, "wallpaperStore", function () {
      return wallpaperStoreModule.a;
    }), r.d(t, "todoStore", function () {
      return todoStoreModule.a;
    }), r.d(t, "noteStore", function () {
      return noteStoreModule.a;
    }), r.d(t, "weatherStore", function () {
      return weatherStoreModule.weatherStore;
    }), r.d(t, "gmailStore", function () {
      return gmailStore;
    }), r.d(t, "syncStore", function () {
      return syncStoreModule.syncStore;
    }), r.d(t, "privacyStore", function () {
      return privacyStore;
    });
    var mobx = r(2),
      localSyncModule = r(309),
      pluginStoreModule = r(431),
      userStoreModule = r(429),
      settingStoreModule = r(430),
      siteStoreModule = r(612),
      searchStoreModule = r(613),
      wallpaperStoreModule = r(609),
      todoStoreModule = r(383),
      noteStoreModule = r(614),
      weatherStoreModule = r(610),
      storageManagers = r(13),
      __decorate = function (e, t, r, n) {
        var o,
          a = arguments.length,
          u = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, r) : n;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) u = Reflect.decorate(e, t, r, n);else for (var c = e.length - 1; c >= 0; c--) (o = e[c]) && (u = (a < 3 ? o(u) : a > 3 ? o(t, r, u) : o(t, r)) || u);
        return a > 3 && u && Object.defineProperty(t, r, u), u;
      };
    class GmailStore extends localSyncModule.a {
      constructor() {
        super(...arguments), this.unreadEmailCount = null;
      }
      update(e) {
        this.unreadEmailCount !== e && (this.unreadEmailCount = e);
      }
    }
    __decorate([mobx.g], GmailStore.prototype, "unreadEmailCount", void 0), __decorate([mobx.b], GmailStore.prototype, "update", null);
    const gmailStore = new GmailStore();
    gmailStore.initSyncStore(storageManagers.c, ["unreadEmailCount"]);
    var syncStoreModule = r(602),
      __decorate2 = function (e, t, r, n) {
        var o,
          a = arguments.length,
          u = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, r) : n;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) u = Reflect.decorate(e, t, r, n);else for (var c = e.length - 1; c >= 0; c--) (o = e[c]) && (u = (a < 3 ? o(u) : a > 3 ? o(t, r, u) : o(t, r)) || u);
        return a > 3 && u && Object.defineProperty(t, r, u), u;
      };
    class PrivacyStore extends localSyncModule.a {
      constructor() {
        super(...arguments), this.userDate = 0, this.collectData = 0;
      }
      agreeUserData() {
        this.userDate = 1;
      }
      refuseUserData() {
        this.userDate = -1;
      }
      resetUserData() {
        this.userDate = 0;
      }
      agreeCollectData() {
        this.collectData = 1;
      }
      refuseCollectData() {
        this.collectData = -1;
      }
    }
    __decorate2([mobx.g], PrivacyStore.prototype, "userDate", void 0), __decorate2([mobx.g], PrivacyStore.prototype, "collectData", void 0), __decorate2([mobx.b], PrivacyStore.prototype, "agreeUserData", null), __decorate2([mobx.b], PrivacyStore.prototype, "refuseUserData", null), __decorate2([mobx.b], PrivacyStore.prototype, "resetUserData", null), __decorate2([mobx.b], PrivacyStore.prototype, "agreeCollectData", null), __decorate2([mobx.b], PrivacyStore.prototype, "refuseCollectData", null);
    const privacyStore = new PrivacyStore();
    privacyStore.initSyncStore(storageManagers.f, ["userDate", "collectData"]), Object(mobx.f)({
      enforceActions: "observed"
    });
  }
}]);