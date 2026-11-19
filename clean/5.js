(window.webpackJsonp = window.webpackJsonp || []).push([[5], {
  0: function (n, t, e) {
    "use strict";

    e.d(t, "t", function () {
      return isNoWindow;
    }), e.d(t, "j", function () {
      return i;
    }), e.d(t, "q", function () {
      return isProduction;
    }), e.d(t, "s", function () {
      return isWebBuild;
    }), e.d(t, "h", function () {
      return c;
    }), e.d(t, "i", function () {
      return s;
    }), e.d(t, "n", function () {
      return f;
    }), e.d(t, "k", function () {
      return d;
    }), e.d(t, "r", function () {
      return g;
    }), e.d(t, "e", function () {
      return edition;
    }), e.d(t, "c", function () {
      return browserName;
    }), e.d(t, "z", function () {
      return extensionVersion;
    }), e.d(t, "d", function () {
      return buildId;
    }), e.d(t, "l", function () {
      return w;
    }), e.d(t, "m", function () {
      return v;
    }), e.d(t, "o", function () {
      return isMac;
    }), e.d(t, "p", function () {
      return y;
    }), e.d(t, "v", function () {
      return tutorialCdnHost;
    }), e.d(t, "a", function () {
      return iconCdnBase;
    }), e.d(t, "y", function () {
      return apiBaseV2;
    }), e.d(t, "w", function () {
      return apiBase;
    }), e.d(t, "u", function () {
      return privacyUrl;
    }), e.d(t, "x", function () {
      return legacyApiBase;
    }), e.d(t, "B", function () {
      return siteOrigin;
    }), e.d(t, "A", function () {
      return weatherApiBase;
    }), e.d(t, "f", function () {
      return gmailUrl;
    }), e.d(t, "b", function () {
      return baiduSuggestUrl;
    }), e.d(t, "g", function () {
      return googleUrl;
    }), e.d(t, "G", function () {
      return hasAbpExtension;
    }), e.d(t, "F", function () {
      return formatLocale;
    }), e.d(t, "C", function () {
      return environment;
    }), e.d(t, "D", function () {
      return P;
    }), e.d(t, "E", function () {
      return q;
    });
    var r;
    e(19), e(64);
    const isNoWindow = "object" != typeof window,
      i = !1,
      isProduction = !0,
      isWebBuild = !1,
      c = !1,
      s = !0,
      f = !1,
      d = !1,
      g = !1,
      edition = "pro",
      browserName = "chrome",
      extensionVersion = "11.0.41",
      buildId = "1783058950124",
      w = s || f || d || c || g,
      v = (s || f || d || g) && !c,
      isMac = navigator.platform.indexOf("Mac") >= 0,
      y = !1,
      tutorialCdnHost = isProduction ? "" : "",
      iconCdnBase = "http://127.0.0.1:17841/cdn/icon/assets",
      apiBaseV2 = isProduction ? "http://127.0.0.1:17841/v2" : "http://127.0.0.1:17841/v2",
      apiBase = isProduction ? "http://127.0.0.1:17841" : "http://127.0.0.1:17841",
      privacyUrl = "about:blank",
      legacyApiBase = "http://127.0.0.1:17841/inf",
      siteOrigin = isWebBuild ? location.origin : isProduction ? "http://127.0.0.1:17841" : "http://127.0.0.1:17841",
      weatherApiBase = "http://127.0.0.1:17841/weather",
      gmailUrl = "https://mail.google.com",
      baiduSuggestUrl = "https://suggestion.baidu.com",
      googleUrl = "https://google.com",
      supportedLocales = ["cs", "da", "de", "el", "en", "en-GB", "en-US", "es", "es-419", "fi", "fr", "hi", "hu", "id", "it", "ja", "ko", "ms", "nl", "no", "pl", "pt-BR", "pt-PT", "ro", "ru", "sk", "sv", "th", "tr", "uk", "vi", "zh-CN", "zh-TW"],
      hasAbpExtension = !!(null === (r = globalThis.chrome) || void 0 === r ? void 0 : r.abp);
    function formatLocale(n = "", t = "_") {
      const e = n.split(t);
      return 2 === e.length ? (e[0] = e[0].toLowerCase(), e[1] = e[1].toUpperCase(), e.join(t)) : n;
    }
    function resolveLocale(n) {
      const t = formatLocale(n.replace("_", "-"), "-");
      return supportedLocales.includes(t) ? t : "zh" === n || 0 === t.indexOf("zh-") ? "zh-CN" : "en-US";
    }
    const environment = {
      get lang() {
        return isWebBuild ? function () {
          if (!isNoWindow) {
            const n = localStorage.getItem("langCode");
            if (null !== localStorage.getItem("setLangCode") && null !== n) return n;
          }
          return resolveLocale(navigator.language || "en-us");
        }() : resolveLocale(chrome.i18n.getUILanguage());
      },
      get extVersion() {
        return isWebBuild ? "web" : chrome.runtime.getManifest().version;
      },
      get extId() {
        return isWebBuild ? "web" : chrome.runtime.id;
      },
      get platform() {
        return isWebBuild ? "web" : "chrome";
      },
      get supportCookie() {
        if (g || "safari" === this.runtimePlatform) return false;
        try {
          var u = new URL(apiBaseV2, location.origin);
          return u.protocol === "https:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
        } catch (e) {
          return true;
        }
      },
      get runtimePlatform() {
        return hasAbpExtension ? "360" : detectBrowser().broswer;
      },
      get platformVersion() {
        return detectBrowser().version;
      },
      get isZh() {
        return "zh-CN" === environment.lang;
      },
      get isEn() {
        return /^(en|en-GB|en-US)$/.test(environment.lang);
      },
      get isWindows() {
        return /windows|win32/i.test(navigator.userAgent);
      },
      get isMac() {
        return -1 !== navigator.platform.toLowerCase().indexOf("mac");
      },
      get vendor() {
        let n = browserName;
        return "web" === browserName && (n = detectBrowser().broswer), n.charAt(0).toUpperCase() + n.slice(1);
      }
    };
    function detectBrowser() {
      const n = {},
        t = navigator.userAgent.toLowerCase();
      let e;
      return (e = t.match(/edg\/([\d.]+)/i)) ? n.edge = e[1] : (e = t.match(/rv:([\d.]+)\) like gecko/)) || (e = t.match(/msie ([\d.]+)/)) ? n.ie = e[1] : (e = t.match(/firefox\/([\d.]+)/)) ? n.firefox = e[1] : (e = t.match(/chrome\/([\d.]+)/)) ? n.chrome = e[1] : (e = t.match(/opera.([\d.]+)/)) ? n.opera = e[1] : (e = t.match(/version\/([\d.]+).*safari/)) && (n.safari = e[1]), n.edge ? {
        broswer: "edge",
        version: n.edge
      } : n.ie ? {
        broswer: "ie",
        version: n.ie
      } : n.firefox ? {
        broswer: "firefox",
        version: n.firefox
      } : n.chrome ? {
        broswer: "chrome",
        version: n.chrome
      } : n.opera ? {
        broswer: "opera",
        version: n.opera
      } : n.safari ? {
        broswer: "safari",
        version: n.safari
      } : {
        broswer: "none",
        version: "0"
      };
    }
    const P = "10.0.107",
      q = "10.0.109";
  },
  6: function (n, t, e) {
    "use strict";

    e.r(t), e.d(t, "i18n", function () {
      return s;
    }), e.d(t, "IS_ZH", function () {
      return d;
    }), e.d(t, "IS_EN", function () {
      return g;
    }), e.d(t, "initMasterI18n", function () {
      return l;
    }), e.d(t, "initI18n", function () {
      return m;
    }), e.d(t, "setLangToLocal", function () {
      return p;
    }), e.d(t, "getLangFromLocal", function () {
      return w;
    });
    e(19), e(64), e(7);
    var r = e(0),
      o = e(107),
      i = e.n(o),
      a = e(23),
      u = e.n(a);
    let c = {};
    const s = function (n, t) {
      var e;
      if (r.l && !r.r) return chrome.i18n.getMessage(n, t) || n;
      if (r.s || r.r) {
        if (r.r && void 0 === t) return chrome.i18n.getMessage(n, t) || n;
        const o = null === (e = c[n]) || void 0 === e ? void 0 : e.message,
          i = [];
        "string" == typeof t ? i.push(t) : Array.isArray(t) && i.push(...t);
        const a = /(\$.+?\$)/g;
        let u = a.exec(o),
          s = o;
        for (; u;) {
          let [n] = i.splice(0, 1);
          void 0 === n && (n = ""), s = s.replace(u[1], n), u = a.exec(o);
        }
        return s || n;
      }
      return n;
    };
    function f() {
      return r.C.lang || "";
    }
    r.t ? globalThis.i18n = s : window.i18n = s;
    const d = "zh-CN" === f(),
      g = f().startsWith("en");
    async function l() {
      const n = await w();
      c = n;
    }
    async function m() {
      if (!r.s && !r.r) return;
      const {
          slave: n
        } = await Promise.all([e.e(27), e.e(33)]).then(e.bind(null, 161)),
        t = r.C.lang;
      try {
        const e = await w(),
          r = localStorage.getItem("setLangCode"),
          o = localStorage.getItem("langCode");
        null !== r && null !== e || o === t && null !== e ? (c = e, h(r ? o : t)) : await h(r ? o : t), n.postTask("slave:master-init-i18n", c);
      } catch (n) {}
    }
    async function h(n) {
      const t = n.replace("-", "_"),
        e = (await i.a.get(`${r.B}/_locales/${Object(r.F)(t)}/messages.json?v=1727661706484`)).data;
      Object.keys(e).length > 50 && (c = e, localStorage.setItem("langCode", n), p(e));
    }
    function p(n) {
      return u.a.setItem("current-language", n);
    }
    function w() {
      return u.a.getItem("current-language");
    }
  }
}]);
