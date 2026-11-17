/*
 * Private web build: a download entry for the browser extension.
 *
 * The backend generates a zip whose API/CDN addresses are rewritten to
 * PUBLIC_BASE_URL, so the downloaded package always matches this server.
 * Kept in a separate file so the minified app bundle is untouched.
 */
(function () {
  "use strict";
  if (document.getElementById("infinity-download-ext")) return;

  var style = document.createElement("style");
  style.textContent = [
    "#infinity-download-ext{position:fixed;left:20px;bottom:18px;z-index:2147483646;",
    "display:inline-flex;align-items:center;gap:6px;padding:9px 14px;border-radius:18px;",
    "background:rgba(0,0,0,.42);color:#fff;font:13px/1 'PingFang SC','Microsoft Yahei',Helvetica,Arial,sans-serif;",
    "text-decoration:none;cursor:pointer;opacity:.85;backdrop-filter:blur(8px);",
    "-webkit-backdrop-filter:blur(8px);transition:opacity .2s,transform .2s;}",
    "#infinity-download-ext:hover{opacity:1;transform:translateY(-1px);}",
    "#infinity-download-ext .dl-arrow{font-size:14px;opacity:.9;}",
    "#infinity-download-toast{position:fixed;left:20px;bottom:64px;z-index:2147483646;",
    "max-width:320px;padding:10px 14px;border-radius:8px;background:rgba(0,0,0,.78);color:#fff;",
    "font:12px/18px 'PingFang SC','Microsoft Yahei',Helvetica,Arial,sans-serif;",
    "opacity:0;pointer-events:none;transition:opacity .2s;}",
    "#infinity-download-toast.show{opacity:1;}",
  ].join("");
  document.head.appendChild(style);

  var toast = document.createElement("div");
  toast.id = "infinity-download-toast";
  toast.textContent = "正在下载扩展包…";
  document.body.appendChild(toast);

  var link = document.createElement("a");
  link.id = "infinity-download-ext";
  link.href = "/extension/download";
  link.setAttribute("download", "");
  link.innerHTML = '<span class="dl-arrow">↓</span><span>下载浏览器扩展</span>';
  link.title = "解压后在 chrome://extensions 开启开发者模式，加载已解压的扩展程序";
  document.body.appendChild(link);

  var info = null;
  fetch("/extension/info")
    .then(function (r) { return r.json(); })
    .then(function (j) {
      info = j && j.data;
      if (!info) return;
      link.title = "版本 " + info.version + "，将连接 " + info.baseUrl +
        "。解压后在 chrome://extensions 开启开发者模式并加载已解压的扩展程序。";
    })
    .catch(function () { /* keep the generic title */ });

  var timer = null;
  link.addEventListener("click", function () {
    toast.textContent = info
      ? "正在下载扩展包（将连接 " + info.baseUrl + "）…解压后在 chrome://extensions 开启开发者模式加载。"
      : "正在下载扩展包…解压后在 chrome://extensions 开启开发者模式加载。";
    toast.classList.add("show");
    clearTimeout(timer);
    timer = setTimeout(function () { toast.classList.remove("show"); }, 6000);
  });
})();
