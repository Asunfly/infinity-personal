/*
 * Account + password registration for the private web and extension builds.
 *
 * No e-mail/SMS code and no third-party login (deferred by user decision).
 * On success the page writes the app's `store-user` session. The web build
 * keeps it in localforage/IndexedDB; the extension build keeps `store-user`
 * in localStorage and `store-sync` in IndexedDB, so both are written here.
 */
(function () {
  "use strict";

  var isExtension = typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id;
  // Canonical development base. The backend's extension packager rewrites
  // this literal to PUBLIC_BASE_URL while zipping, and scripts/patch.py
  // rewrites it when the extension is built for another base.
  var EXT_BASE_URL = "http://127.0.0.1:17841";
  var API_BASE = isExtension ? EXT_BASE_URL : "";
  var form = document.getElementById("register-form");
  var emailInput = document.getElementById("email");
  var passwordInput = document.getElementById("password");
  var confirmInput = document.getElementById("confirm");
  var nameInput = document.getElementById("name");
  var button = document.getElementById("submit");
  var message = document.getElementById("message");
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function show(text, isError) {
    message.textContent = text || "";
    message.className = isError ? "message error" : "message ok";
  }
  function decorate() {
    var art = document.querySelector(".art");
    if (art) {
      var bg = isExtension ? EXT_BASE_URL + "/cdn/icon/assets/background_image/login-bg.png" : "/cdn/icon/assets/background_image/login-bg.png";
      art.style.backgroundImage = 'linear-gradient(180deg, rgba(0, 0, 0, .05), rgba(0, 0, 0, .05)), url("' + bg + '")';
      art.style.backgroundSize = "cover";
      art.style.backgroundPosition = "center";
      art.style.backgroundRepeat = "no-repeat";
    }
    var back = document.getElementById("back-link");
    if (back && isExtension) {
      back.href = chrome.runtime.getURL("newtab/index.html");
    }
  }
  function openDB() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open("localforage");
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("keyvaluepairs")) {
          db.createObjectStore("keyvaluepairs");
        }
      };
      req.onsuccess = function () {
        resolve(req.result);
      };
      req.onerror = function () {
        reject(req.error);
      };
    });
  }
  function saveSession(data) {
    var user = data.user || {};
    var session = {
      userInfo: {
        uid: user.uid || "",
        secret: user.secret || "",
        name: user.name || "",
        gender: user.gender || "",
        avatar: user.avatar || "",
        email: user.email || ""
      },
      isLogin: true,
      token: data.token || "",
      refreshToken: data.refreshToken || "",
      wpColorUpdate: 0
    };
    // Start with cross-device sync enabled. The official web defaults it off
    // for new visitors; on this private service the extension and web are
    // meant to share one backup, so the first sync is enabled explicitly.
    var sync = {
      autoBackupPipe: {
        data: {},
        websocketKeys: [],
        timestamp: 0
      },
      syncId: "",
      lastSyncTime: 0,
      isOpenSync: true,
      isRecovered: false,
      recoverErrorTimes: 0,
      prerender: [],
      waitMergeData: null,
      waitMergeId: null,
      manualSyncList: {},
      autosSyncList: []
    };
    // The extension's userStore is localStorage-backed; the web app reads
    // IndexedDB. Write both so the same page works in either context.
    try {
      localStorage.setItem("store-user", JSON.stringify(session));
    } catch (e) {/* private mode / quota: the IndexedDB write may still work */}
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("keyvaluepairs", "readwrite");
        var store = tx.objectStore("keyvaluepairs");
        store.put(session, "store-user");
        store.put(sync, "store-sync");
        tx.oncomplete = function () {
          db.close();
          resolve();
        };
        tx.onerror = function () {
          db.close();
          reject(tx.error);
        };
      });
    });
  }
  function returnToApp() {
    if (isExtension) {
      // The registration page replaced the new-tab tab (openUrl same-tab),
      // so navigate that tab to a fresh new-tab page with the session.
      var url = chrome.runtime.getURL("newtab/index.html");
      if (chrome.tabs && chrome.tabs.getCurrent && chrome.tabs.update) {
        chrome.tabs.getCurrent(function (tab) {
          if (tab) chrome.tabs.update(tab.id, {
            url: url
          });else window.location.replace(url);
        });
        return;
      }
      window.location.replace(url);
      return;
    }
    // The web login modal opens this page in a new tab. Reload the opener so
    // it picks up the session, then close this tab if the browser allows it.
    if (window.opener) {
      try {
        window.opener.location.reload();
      } catch (e) {/* ignore */}
      setTimeout(function () {
        window.close();
      }, 300);
    }
    setTimeout(function () {
      if (!window.closed) window.location.replace("/");
    }, 700);
  }
  decorate();
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var email = emailInput.value.trim();
    var password = passwordInput.value;
    var confirm = confirmInput.value;
    var name = nameInput.value.trim();
    if (!EMAIL_RE.test(email)) return show("请输入有效的邮箱地址", true);
    if (password.length < 6) return show("密码至少 6 位", true);
    if (password !== confirm) return show("两次输入的密码不一致", true);
    button.disabled = true;
    show("正在创建账号…", false);
    fetch(API_BASE + "/v2/user/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email: email,
        password: md5(password),
        name: name || email.split("@")[0]
      })
    }).then(function (resp) {
      return resp.json();
    }).then(function (json) {
      if (!json || json.code !== 0) {
        throw new Error(json && json.message || "注册失败");
      }
      return saveSession(json.data);
    }).then(function () {
      show("注册成功，正在登录…", false);
      returnToApp();
    }).catch(function (err) {
      button.disabled = false;
      show(err && err.message ? err.message : "注册失败，请稍后重试", true);
    });
  });
})();
