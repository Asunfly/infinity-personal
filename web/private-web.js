/*
 * Private web build: the "关于" card inside the side drawer's 我的 panel.
 *
 * The backend generates an extension zip whose API/CDN addresses are
 * rewritten to PUBLIC_BASE_URL, so the downloaded package always matches
 * this server. The card is injected at runtime because the app bundle is a
 * minified upstream build; no bundle text is edited for this entry.
 */
(function () {
  "use strict";

  var CARD_ID = "infinity-about-card";
  var webVersion = "";
  var extensionInfo = null;

  function deepFind(tagName) {
    var stack = [document];
    while (stack.length) {
      var root = stack.pop();
      var all = root.querySelectorAll("*");
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        if (el.tagName === tagName) return el;
        if (el.shadowRoot) stack.push(el.shadowRoot);
      }
    }
    return null;
  }

  function getContainer() {
    // plugin-box renders into light DOM, so SIDE-PROFILE is reachable from
    // document; side-profile/side-user themselves use open shadow roots.
    var sp = deepFind("SIDE-PROFILE");
    if (!sp || !sp.shadowRoot) return null;
    var user = sp.shadowRoot.querySelector("side-user");
    if (!user || !user.shadowRoot) return null;
    return user.shadowRoot.querySelector(".container");
  }

  function makeCard() {
    var card = document.createElement("infinito-card");
    card.id = CARD_ID;
    card.cTitle = (window.i18n && window.i18n("about")) || "关于";

    var version = document.createElement("p");
    version.className = "infinity-about-version";
    version.style.cssText = "margin:12px 0 10px;font-size:14px;color:#333;";

    var download = document.createElement("a");
    download.className = "infinity-about-download";
    download.href = "/extension/download";
    download.setAttribute("download", "");
    download.textContent = "下载浏览器扩展";
    download.style.cssText =
      "display:flex;align-items:center;justify-content:center;height:36px;" +
      "margin-top:12px;background:#efefef;border:1px solid #ebebeb;border-radius:6px;" +
      "color:#333;font-size:14px;text-decoration:none;transition:background .3s;";
    download.addEventListener("mouseenter", function () {
      download.style.background = "#dfdfdf";
    });
    download.addEventListener("mouseleave", function () {
      download.style.background = "#efefef";
    });

    card.appendChild(version);
    card.appendChild(download);
    return card;
  }

  function update() {
    var container = getContainer();
    if (!container) return false;
    // Setting cTitle before the custom element upgrades would shadow the Lit
    // accessor, so wait until the component is registered.
    if (!window.customElements || !window.customElements.get("infinito-card")) return false;

    var card = container.querySelector("#" + CARD_ID);
    if (!card) {
      card = makeCard();
      container.appendChild(card);
    }

    var version = card.querySelector(".infinity-about-version");
    if (version) version.textContent = webVersion ? "v" + webVersion : "";

    var download = card.querySelector(".infinity-about-download");
    if (download && extensionInfo) {
      download.title =
        "扩展版本 " + extensionInfo.version + "，将连接 " + extensionInfo.baseUrl +
        "。解压后在 chrome://extensions 开启开发者模式并加载已解压的扩展程序。";
    }
    return true;
  }

  fetch("/BUILD-INFO.json")
    .then(function (r) { return r.json(); })
    .then(function (j) { webVersion = (j && j.version) || ""; update(); })
    .catch(function () { /* version line stays empty */ });

  fetch("/extension/info")
    .then(function (r) { return r.json(); })
    .then(function (j) { extensionInfo = (j && j.data) || null; update(); })
    .catch(function () { /* keep the generic link title */ });

  // side-profile is created lazily (idle callback / pluginStore.show), and
  // its shadow tree may appear only when the drawer is first opened.
  var timer = setInterval(function () {
    if (update()) {
      clearInterval(timer);
      // The app may rebuild the drawer (login/logout, sync); keep a slow
      // guard so the card comes back if it is ever replaced.
      setInterval(update, 5000);
    }
  }, 500);
  document.addEventListener("click", function () {
    setTimeout(update, 0);
    setTimeout(update, 600);
  }, true);
})();
