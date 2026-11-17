/*
 * Account + password registration for the private web build.
 *
 * No e-mail/SMS code and no third-party login (deferred by user decision).
 * On success the page writes the same `store-user` object the app stores in
 * localforage/IndexedDB, so the new tab page is signed in immediately and
 * its auto-backup starts syncing with the extension's data.
 */
(function () {
  "use strict";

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

  function openDB() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open("localforage");
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("keyvaluepairs")) {
          db.createObjectStore("keyvaluepairs");
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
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
      },
      isLogin: true,
      token: data.token || "",
      refreshToken: data.refreshToken || "",
      wpColorUpdate: 0,
    };
    // Start with cross-device sync enabled. The official web defaults it off
    // for new visitors; on this private service the extension and web are
    // meant to share one backup, so the first sync is enabled explicitly.
    var sync = {
      autoBackupPipe: { data: {}, websocketKeys: [], timestamp: 0 },
      syncId: "",
      lastSyncTime: 0,
      isOpenSync: true,
      isRecovered: false,
      recoverErrorTimes: 0,
      prerender: [],
      waitMergeData: null,
      waitMergeId: null,
      manualSyncList: {},
      autosSyncList: [],
    };
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("keyvaluepairs", "readwrite");
        var store = tx.objectStore("keyvaluepairs");
        store.put(session, "store-user");
        store.put(sync, "store-sync");
        tx.oncomplete = function () { db.close(); resolve(); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      });
    });
  }

  function returnToApp() {
    // The login modal opens this page in a new tab. Reload the opener so it
    // picks up the session, then close this tab if the browser allows it.
    if (window.opener) {
      try { window.opener.location.reload(); } catch (e) { /* ignore */ }
      setTimeout(function () { window.close(); }, 300);
    }
    setTimeout(function () {
      if (!window.closed) window.location.replace("/");
    }, 700);
  }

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
    fetch("/v2/user/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: email,
        password: md5(password),
        name: name || email.split("@")[0],
      }),
    })
      .then(function (resp) { return resp.json(); })
      .then(function (json) {
        if (!json || json.code !== 0) {
          throw new Error((json && json.message) || "注册失败");
        }
        return saveSession(json.data);
      })
      .then(function () {
        show("注册成功，正在登录…", false);
        returnToApp();
      })
      .catch(function (err) {
        button.disabled = false;
        show(err && err.message ? err.message : "注册失败，请稍后重试", true);
      });
  });
})();
