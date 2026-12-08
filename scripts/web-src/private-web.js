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

  // Small-screen adaptation. The upstream desktop drawer uses fixed 420px
  // panels (and 360px cards) that overflow a phone viewport. This stylesheet
  // is injected into the document and every open shadow root; it only applies
  // below 620px, so the desktop layout is untouched.
  var MOBILE_CSS = [
    "@media (max-width: 620px) {",
    "  i-side2 { --side-width: calc(100vw - 50px) !important; }",
    "  .side-header { padding: 16px 20px !important; }",
    "  .container { width: 100% !important; max-width: 100% !important; box-sizing: border-box !important; }",
    "  .global-scrollbar { max-width: 100% !important; }",
    "  side-setting, side-user, side-icons { width: 100% !important; max-width: 100% !important; }",
    "  .side-content { width: 100% !important; }",
    "  .side-setting { width: 100% !important; max-width: 100% !important; }",
    "  .side-setting .header-box { width: 100% !important; }",
    "  .side-setting .header { max-width: 100% !important; margin: 8px 0 !important; }",
    "  .side-setting > .global-scrollbar { padding: 0 12px 20px !important; }",
    "  .side-setting .rule-box .rule-option,",
    "  .side-setting .rule-box.slider-type .rule-option { width: 100% !important; max-width: 100% !important; }",
    "  infinito-card { width: 100% !important; max-width: 100% !important; }",
    "  .profile-side { width: 100% !important; }",
    "  .aside-scrollbar { width: 92px !important; }",
    "  .side-nav { padding-left: 6px !important; padding-right: 2px !important; }",
    "  .side-nav .nav-item { padding: 9px 0 9px 2px !important; font-size: 12px !important; }",
    "  .side-nav .nav-item-logo { width: 14px !important; height: 14px !important; margin-right: 6px !important; }",
    "  .main { width: auto !important; flex: 1 1 auto !important; min-width: 0 !important;",
    "          padding: 16px 8px 10px !important; box-sizing: border-box !important; }",
    "  .main-scrollbar { min-width: 0 !important; }",
    "  .card { padding: 8px 10px 12px !important; }",
    "  .card-header .title { max-width: 96px !important; }",
    "  .card-header .img-box { width: 46px !important; height: 46px !important; }",
    "  .card-footer .add-btn { min-width: 80px !important; }",
    "  .side-editicon .scroll-container-body { width: 100% !important; padding: 0 10px !important;",
    "                                           box-sizing: border-box !important; }",
    "  .side-editicon i-editicon { width: 100% !important; max-width: 100% !important;",
    "                              box-sizing: border-box !important; }",
    // Notes: the list above the note instead of beside it. In a column a
    // flex item is at least as tall as its content, so a long note (a few
    // pictures are enough) made its part of the panel taller than the
    // screen: the rest of the note and the toolbar below it were cut off,
    // out of reach. min-height lets that part keep to the room there is,
    // and the note scrolls inside it.
    "  .side-notes { flex-direction: column !important; }",
    "  .side-notes-left { width: 100% !important; height: 130px !important; }",
    "  .side-notes-right { width: 100% !important; min-height: 0 !important; }",
    "  .note-editor { width: 100% !important; }",
    "  .modal-wallpaper { width: calc(100vw - 24px) !important; max-width: calc(100vw - 24px) !important;",
    "                     height: min(520px, calc(100vh - 24px)) !important; }",
    "  .modal-wallpaper .modal-wallpaper-header { margin-left: 16px !important; margin-right: 16px !important; }",
    "  .cloud-wallpaper .cloud-wallpaper-header { padding: 12px 12px 10px !important; }",
    "  .cloud-wallpaper .cloud-wallpaper-body { padding-left: 12px !important; padding-right: 12px !important; }",
    "  .cloud-wallpaper .cloud-wallpaper-body .cloud-wallpaper-filter { display: none !important; }",
    "  .cloud-wallpaper .cloud-wallpaper-body .cloud-wallpaper-content .wp-items .wp-item,",
    "  .cloud-wallpaper .cloud-wallpaper-body .cloud-wallpaper-content .wp-local-items .pick-local-button {",
    "    width: calc(50% - 6px) !important; height: 92px !important;",
    "    margin-right: 6px !important; margin-bottom: 10px !important;",
    "  }",
    "  .cloud-wallpaper .cloud-wallpaper-body .cloud-wallpaper-content .wp-items .wp-item:nth-child(2n) {",
    "    margin-right: 0 !important;",
    "  }",
    "  img, input, select, textarea, button { max-width: 100% !important; }",
    "}",
  ].join("\n");

  function ensureMobileStyle(root) {
    if (!root || !root.querySelector) return;
    var target = root.head || root;
    if (target.querySelector && target.querySelector("style[data-infinity-mobile]")) return;
    var style = document.createElement("style");
    style.setAttribute("data-infinity-mobile", "1");
    style.textContent = MOBILE_CSS;
    target.appendChild(style);
  }

  function scan(root) {
    if (!root || !root.querySelector) return;
    ensureMobileStyle(root);
    var all = root.querySelectorAll("*");
    for (var i = 0; i < all.length; i++) {
      if (all[i].shadowRoot) scan(all[i].shadowRoot);
    }
  }

  function scanTree(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.shadowRoot) scan(node.shadowRoot);
    if (!node.querySelectorAll) return;
    var all = node.querySelectorAll("*");
    for (var i = 0; i < all.length; i++) {
      if (all[i].shadowRoot) scan(all[i].shadowRoot);
    }
  }

  // Components build their shadow roots lazily (the drawer is created on
  // first open), so cover both the roots that already exist and future ones.
  if (window.Element && Element.prototype.attachShadow) {
    var nativeAttachShadow = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      var root = nativeAttachShadow.call(this, init);
      ensureMobileStyle(root);
      return root;
    };
  }
  scan(document);
  [0, 100, 500, 1500].forEach(function (ms) {
    setTimeout(function () { scan(document); }, ms);
  });
  document.addEventListener("click", function () {
    setTimeout(function () { scan(document); }, 0);
  }, true);
  if (window.MutationObserver) {
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var added = records[i].addedNodes;
        for (var j = 0; j < added.length; j++) scanTree(added[j]);
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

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
