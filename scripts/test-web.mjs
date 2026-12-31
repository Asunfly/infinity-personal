#!/usr/bin/env node
/**
 * test-web.mjs — end-to-end smoke test for the private web edition.
 *
 * Assumes the backend is already running (default http://127.0.0.1:17841).
 * Uses an ISOLATED Chrome for Testing profile; it never touches the user's
 * daily browser. Steps:
 *
 *   1. load / and assert the new-tab app renders with no console exceptions
 *      and no failed requests;
 *   2. open /user-register/index.html, register a fresh account+password
 *      (no e-mail code), then confirm the app redirects to / signed in;
 *   3. wait for the initial auto-backup and assert the backend stored one
 *      auto backup node with all seven non-empty JSON files;
 *   4. fail on any console exception or failed request seen during the run.
 *
 * Env: BASE_URL, CHROME, CDP_PORT.
 */
import { spawn, execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { startBackend } from "./lib/throwaway.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const EXPLICIT_BASE = (process.env.BASE_URL || "").replace(/\/+$/, "");
const PROFILE = "/tmp/infinity-web-test-profile";
const PORT = parseInt(process.env.CDP_PORT || "9353", 10);
const EMAIL = `web-test-${Date.now()}@example.com`;
const PASSWORD = "Test1234";
const SYNC_KEYS = ["setting", "site", "wallpaper", "searcher", "todo", "note", "weather"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function report(step, ok, detail = "") {
  results.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail ? " — " + detail : ""}`);
}

function findChrome() {
  const home = process.env.HOME || "";
  const pwCandidates = [];
  try {
    const cache = path.join(home, "Library", "Caches", "ms-playwright");
    if (fs.existsSync(cache)) {
      const dirs = fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d))
        .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
      for (const d of dirs) {
        pwCandidates.push(path.join(cache, d, `chrome-mac-${process.arch}`, "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"));
      }
    }
  } catch (e) { /* ignore */ }
  const candidates = [
    process.env.CHROME,
    ...pwCandidates,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/opt/meta-chromium/chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ].filter(Boolean);
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch (e) { /* ignore */ }
  }
  return null;
}

async function getJson(url) {
  const r = await fetch(url);
  return r.json();
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) {
    console.error("FAIL no Chrome/Chromium binary found (set CHROME)");
    process.exit(1);
  }
  let ownedBackend = null;
  let BASE = EXPLICIT_BASE;
  let DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "backend", "data");
  if (!BASE) {
    ownedBackend = await startBackend();
    BASE = ownedBackend.base;
    DATA_DIR = ownedBackend.data;
  }
  const DB = path.join(DATA_DIR, "backend.db");
  const UPLOADS = path.join(DATA_DIR, "uploads");
  try {
    const health = await getJson(`${BASE}/health`);
    if (!health.ok) throw new Error("health not ok");
  } catch (e) {
    if (ownedBackend) await ownedBackend.stop();
    console.error(`FAIL backend is not reachable at ${BASE}/health (${e.message})`);
    process.exit(1);
  }

  fs.rmSync(PROFILE, { recursive: true, force: true });
  const env = { ...process.env };
  for (const k of ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"]) delete env[k];
  env.NO_PROXY = "127.0.0.1,localhost";
  env.no_proxy = env.NO_PROXY;
  const args = [
    "--headless", "--no-first-run", "--no-default-browser-check",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
    "--window-size=1440,900", "--ignore-certificate-errors", "about:blank",
  ];
  // On macOS, launching the Chrome for Testing app activates it and brings
  // any existing Chrome for Testing window to the front. Launch hidden and
  // in the background instead so a test run never disturbs the user.
  const appBundle = chromePath.includes(".app/")
    ? chromePath.slice(0, chromePath.indexOf(".app/") + 4)
    : null;
  let chrome = null;
  if (process.platform === "darwin" && appBundle) {
    execFileSync("/usr/bin/open", ["-gj", "-na", appBundle, "--args", ...args], { env });
  } else {
    chrome = spawn(chromePath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    chrome.stderr.on("data", () => {});
  }

  let version;
  for (let i = 0; i < 40; i++) {
    try { version = await getJson(`http://127.0.0.1:${PORT}/json/version`); break; } catch (e) {}
    await sleep(500);
  }
  if (!version) {
    console.error("FAIL isolated Chrome never exposed a CDP endpoint");
    if (chrome) chrome.kill("SIGTERM");
    else { try { execSync(`pkill -f "user-data-dir=${PROFILE}" || true`); } catch (e) {} }
    process.exit(1);
  }

  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0;
  const pending = new Map();
  const events = [];
  const failed = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) {
      events.push(m);
      if (m.method === "Network.loadingFailed") failed.push(m.params);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const { result: { targetId } } = await send("Target.createTarget", { url: "about:blank" });
  const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Runtime.enable", {}, sessionId);
  await send("Network.enable", {}, sessionId);
  await send("Page.enable", {}, sessionId);

  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
    return r.result?.result?.value;
  };
  const waitFor = async (fn, timeoutMs, label) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const v = await fn();
      if (v) return v;
      await sleep(400);
    }
    throw new Error(`timeout waiting for ${label}`);
  };

  try {
    // 1. new-tab page renders
    const markHome = events.length;
    await send("Page.navigate", { url: `${BASE}/` }, sessionId);
    await sleep(8000);
    const home = await evalJs(`(() => ({
      title: document.title,
      tags: [...new Set((function walk(root, out){for(const el of root.querySelectorAll('*')){out.push(el.tagName.toLowerCase());if(el.shadowRoot)walk(el.shadowRoot,out);}return out;})(document,[]))],
      body: document.body.innerText.slice(0,200)
    }))()`);
    report("home: title", home.title.includes("Infinity"), home.title);
    report("home: newtab-main rendered", home.tags.includes("newtab-main"));
    report("home: search rendered", home.tags.includes("newtab-search"));
    const dlEntry = await evalJs(`!!document.getElementById('infinity-download-ext')`);
    report("home: no floating download entry", !dlEntry, String(dlEntry));
    const versionedScripts = await evalJs(`Array.from(document.querySelectorAll('script[src]')).map((s) => s.getAttribute('src'))`);
    const hashedScriptsOk = Array.isArray(versionedScripts) &&
      versionedScripts.some((s) => /\/private-sites\.js\?v=\d+\.\d+\.\d+-[0-9a-f]{8}$/.test(s)) &&
      versionedScripts.some((s) => /\/newtab\/newtab\.[0-9a-f]+\.js\?v=\d+\.\d+\.\d+-[0-9a-f]{8}$/.test(s)) &&
      versionedScripts.some((s) => /\/private-web\.js\?v=\d+\.\d+\.\d+-[0-9a-f]{8}$/.test(s));
    report("home: web scripts use content-hash cache busting", hashedScriptsOk, JSON.stringify(versionedScripts));
    const resourceNames = await evalJs(`performance.getEntriesByType('resource').map((e) => e.name)`);
    const loadedHashedChunk = Array.isArray(resourceNames)
      ? resourceNames.filter((n) => /\/level\.[0-9a-f]+\.js\?v=\d+\.\d+\.\d+-[0-9a-f]{8}$/.test(n))
      : [];
    report("home: lazy webpack chunks use content-hash cache busting", loadedHashedChunk.length > 0, JSON.stringify(loadedHashedChunk));
    const homeExceptions = events.slice(markHome).filter((e) => e.method === "Runtime.exceptionThrown").length;
    report("home: no console exception", homeExceptions === 0, String(homeExceptions));
    report("home: no failed request", failed.length === 0, String(failed.length));
    const sources = await evalJs(`(window.__INFINITY__ && window.__INFINITY__.wallpaper_sources || []).slice(0, 4).map((s) => ({ value: s.value, name: s.name, desc: s.desc }))`);
    const sourcesOk = Array.isArray(sources) && sources.length === 4 &&
      sources.every((s) => s.name && s.desc && !/^[a-z0-9_]+$/.test(s.name) && !/^[a-z0-9_]+$/.test(s.desc));
    report("home: wallpaper sources localized", sourcesOk, JSON.stringify(sources && sources.slice(0, 2)));
    const searchTypes = await evalJs(`(() => {
      const out = [], stack = [document];
      while (stack.length) {
        const root = stack.pop();
        if (root.querySelectorAll) {
          root.querySelectorAll('.search-type-item').forEach((el) => out.push((el.textContent || '').trim()));
          root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) stack.push(el.shadowRoot); });
        }
      }
      return [...new Set(out)];
    })()`);
    const searchTypesOk = Array.isArray(searchTypes) && searchTypes.length >= 5 &&
      !searchTypes.some((n) => /^(html|photos|news|videos|map)$/.test(n));
    report("home: search type labels localized", searchTypesOk, JSON.stringify(searchTypes));

    // 2. account+password registration page
    const markReg = events.length;
    const failedMark = failed.length;
    await send("Page.navigate", { url: `${BASE}/user-register/index.html` }, sessionId);
    await sleep(2500);
    const title = await evalJs("document.title");
    report("register: page loaded", title.includes("注册"), title);
    await evalJs(`(() => {
      document.getElementById('email').value = ${JSON.stringify(EMAIL)};
      document.getElementById('password').value = ${JSON.stringify(PASSWORD)};
      document.getElementById('confirm').value = ${JSON.stringify(PASSWORD)};
      document.getElementById('register-form').requestSubmit();
      return true;
    })()`);
    await waitFor(async () => {
      try {
        const href = await evalJs("location.href");
        return href === `${BASE}/` ? href : null;
      } catch (e) { return null; }
    }, 15000, "redirect to / after registration");
    report("register: auto-login redirect", true, BASE + "/");

    // 3. session persisted in the app's own store
    const session = await waitFor(async () => {
      const s = await evalJs(`(async () => {
        const dbs = await indexedDB.databases();
        if (!dbs.some(d => d.name === 'localforage')) return null;
        const db = await new Promise((res,rej)=>{const r=indexedDB.open('localforage');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});
        if (!db.objectStoreNames.contains('keyvaluepairs')) { db.close(); return null; }
        const v = await new Promise(res=>{const r=db.transaction('keyvaluepairs','readonly').objectStore('keyvaluepairs').get('store-user');r.onsuccess=()=>res(r.result);});
        db.close();
        return v || null;
      })()`);
      return s && s.isLogin && s.userInfo && s.userInfo.uid ? s : null;
    }, 10000, "store-user session");
    report("register: session stored", true, session.userInfo.uid);

    // 3b. the extension download entry now lives in the side drawer's 我的
    //     panel as an expanded 关于 card (the web build requires login).
    const gear = await waitFor(async () => {
      const found = await evalJs(`(() => {
        var stack=[document];
        while(stack.length){
          var root=stack.pop(); var els=root.querySelectorAll('*');
          for(var i=0;i<els.length;i++){
            var el=els[i];
            if(el.classList && el.classList.contains('btn-settings')){ el.click(); return true; }
            if(el.shadowRoot) stack.push(el.shadowRoot);
          }
        }
        return false;
      })()`);
      return found || null;
    }, 15000, "settings gear");
    report("home: settings gear available", !!gear, "clicked");
    const about = await waitFor(async () => {
      const v = await evalJs(`(() => {
        var stack=[document];
        while(stack.length){
          var root=stack.pop(); var els=root.querySelectorAll('*');
          for(var i=0;i<els.length;i++){
            var el=els[i];
            if(el.id==='infinity-about-card'){
              var a=el.querySelector('.infinity-about-download');
              var p=el.querySelector('.infinity-about-version');
              return {href:a&&a.getAttribute('href'), version:p&&p.textContent.trim()};
            }
            if(el.shadowRoot) stack.push(el.shadowRoot);
          }
        }
        return null;
      })()`);
      return v && v.href ? v : null;
    }, 10000, "about card in 我的 drawer");
    report("about: download button in drawer", about.href === "/extension/download", about.href);
    report("about: version shown", /^v\d+\.\d+\.\d+/.test(about.version || ""), about.version);

    // 3c. account UI: email-only login, no phone binding, LinuxDo placeholder,
    //     no per-node restore popup and no official repair-data card.
    const accountUi = await evalJs(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const find = (tag) => {
        const stack = [document];
        while (stack.length) {
          const root = stack.pop();
          if (root.querySelector) { const el = root.querySelector(tag); if (el) return el; }
          if (root.querySelectorAll) root.querySelectorAll("*").forEach((el) => { if (el.shadowRoot) stack.push(el.shadowRoot); });
        }
        return null;
      };
      const u = window.__IPS._.sync().user();
      u.openModal(); await wait(400);
      const login = find("user-login");
      if (login) await login.updateComplete;
      const emailInput = login && login.shadowRoot.querySelector('infinito-input[name="email"]');
      const placeholder = emailInput && (emailInput.placeholder || emailInput.getAttribute("placeholder"));
      const phoneCheck = login && login.checkEmailOrPhone("13800138000");
      const emailCheck = login && login.checkEmailOrPhone("a@b.com");
      u.closeModal(); await wait(250);

      u.openProfileModal(); await u.getUserProfile(); await wait(800);
      const prof = find("user-profile");
      if (prof) await prof.updateComplete;
      const accountTitles = prof ? Array.from(prof.shadowRoot.querySelectorAll(".item-title")).map((el) => (el.textContent || "").trim()) : [];
      if (prof) { prof.switchTab("third"); await prof.updateComplete; await wait(250); }
      const thirdTitles = prof ? Array.from(prof.shadowRoot.querySelectorAll(".item-title")).map((el) => (el.textContent || "").trim()) : [];
      const thirdBtns = prof ? Array.from(prof.shadowRoot.querySelectorAll("infinito-button")).map((el) => ({
        text: (el.textContent || "").trim(), disabled: !!el.disabled,
      })) : [];
      u.closeProfileModal(); await wait(250);

      u.openSyncListModal(); await wait(400);
      const sync = find("modal-sync-list");
      if (sync) await sync.updateComplete;
      const syncText = sync ? (sync.shadowRoot.textContent || "") : "";
      const side = find("side-user");
      const repair = side && side.shadowRoot ? side.shadowRoot.querySelector(".repair-card") : null;
      const repairDisplay = repair ? getComputedStyle(repair).display : "missing";
      if (u.closeSyncListModal) u.closeSyncListModal();
      return { placeholder, phoneError: phoneCheck && phoneCheck.error, emailType: emailCheck && emailCheck.type,
        accountTitles, thirdTitles, thirdBtns, syncHasRestoreText: /从此节点恢复/.test(syncText), repairDisplay };
    })()`);
    report("account: login placeholder is email and validation rejects phone",
      accountUi.placeholder === "邮箱" && accountUi.phoneError === "邮箱格式不正确" && accountUi.emailType === "email",
      JSON.stringify({ placeholder: accountUi.placeholder, phoneError: accountUi.phoneError, emailType: accountUi.emailType }));
    report("account: basic info has no phone row",
      Array.isArray(accountUi.accountTitles) && accountUi.accountTitles.length > 0 &&
      !accountUi.accountTitles.some((t) => /手机|phone|手机号/i.test(t)),
      JSON.stringify(accountUi.accountTitles));
    report("account: settings only show a disabled LinuxDo placeholder",
      JSON.stringify(accountUi.thirdTitles) === JSON.stringify(["LinuxDo"]) &&
      accountUi.thirdBtns.some((b) => b.text === "敬请期待" && b.disabled),
      JSON.stringify({ titles: accountUi.thirdTitles, btns: accountUi.thirdBtns }));
    report("backup: no restore-node popup or official repair card",
      accountUi.syncHasRestoreText === false && accountUi.repairDisplay === "none",
      JSON.stringify({ syncHasRestoreText: accountUi.syncHasRestoreText, repairDisplay: accountUi.repairDisplay }));

    // 4. initial auto backup, verified through the public API so the same
    //    test works against a remote (Docker/LAN) deployment.
    const authHeaders = { Authorization: `Bearer ${session.token}` };
    const api = async (p) => {
      const r = await fetch(`${BASE}${p}`, { headers: authHeaders });
      return r.json();
    };
    const backup = await waitFor(async () => {
      try {
        const list = await api("/v2/sync/list");
        if (!list || list.code !== 0) return null;
        const auto = (list.meta && list.meta.auto) || [];
        if (!auto.length) return null;
        const rec = auto[0];
        const dl = await api(`/v2/sync/download_url?id=${encodeURIComponent(rec._id)}&type=auto`);
        if (!dl || dl.code !== 0 || !Array.isArray(dl.data) || !dl.data.length) return null;
        return { id: rec._id, files: dl.data };
      } catch (e) { return null; }
    }, 25000, "backup + download URLs");
    report("sync: backup record created", true, `id=${backup.id} files=${backup.files.length}`);
    const fileKeys = backup.files.map((f) => f.fileKey).filter(Boolean);
    const missingKeys = SYNC_KEYS.filter((k) => !fileKeys.includes(k));
    report("sync: all seven keys present", missingKeys.length === 0, missingKeys.join(",") || "ok");
    const badFiles = [];
    for (const f of backup.files) {
      try {
        const r = await fetch(f.url);
        const text = await r.text();
        if (!r.ok || !text.trim()) { badFiles.push((f.fileKey || "?") + "(empty)"); continue; }
        JSON.parse(text);
      } catch (e) { badFiles.push((f.fileKey || "?") + "(fetch/json)"); }
    }
    report("sync: uploaded files retrievable and non-empty", badFiles.length === 0, badFiles.join(",") || "ok");

    // Local-only diagnostics (when BASE points at this checkout or our throwaway backend).
    const IS_LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(BASE) && fs.existsSync(DB);
    if (IS_LOCAL) {
      try {
        const dbl = new DatabaseSync(DB, { readOnly: true });
        const row = dbl.prepare("SELECT record_id, keys_json FROM backups WHERE uid = ? AND type = 'auto' ORDER BY ts DESC LIMIT 1").get(session.userInfo.uid);
        dbl.close();
        const keys = row ? JSON.parse(row.keys_json || "[]") : [];
        let localBad = 0;
        if (row) {
          for (const k of keys) {
            const f = path.join(UPLOADS, "sync", session.userInfo.uid, "auto", String(row.record_id), `${k}.json`);
            try { if (!fs.statSync(f).size) localBad++; } catch (e) { localBad++; }
          }
        }
        report("local: backup ledger/files", !!row && localBad === 0, row ? `keys=${keys.length}, bad=${localBad}` : "no row");
      } catch (e) {
        report("local: backup ledger/files", false, e.message);
      }
    }

    const regExceptions = events.slice(markReg).filter((e) => e.method === "Runtime.exceptionThrown");
    report("register: no console exception", regExceptions.length === 0, String(regExceptions.length));
    report("register: no failed request", failed.length === failedMark, String(failed.length - failedMark));

    // 5. Cold-cache weather outage in real browser (self-contained throwaway backend with WEATHER_UPSTREAM=off).
    if (!EXPLICIT_BASE) {
      const outage = await startBackend({ WEATHER_UPSTREAM: "off" });
      try {
        const bjRes = await fetch(`${outage.base}/weather/forecast?lang=zh-CN&cid=101010100`);
        const bjBody = await bjRes.json();
        const nycRes = await fetch(`${outage.base}/weather/forecast?lang=zh-CN&cid=geo:40.7128,-74.006`);
        const nycBody = await nycRes.json();
        report("weather outage: cold-cache returns honest 503 without fake forecast",
          bjRes.status === 503 && bjBody.forecast === null && bjBody.unavailable === true &&
          nycRes.status === 503 && nycBody.forecast === null && nycBody.unavailable === true,
          `bj=${bjRes.status} nyc=${nycRes.status}`);

        const markOutage = events.length;
        const failedOutage = failed.length;
        await send("Page.navigate", { url: `${outage.base}/` }, sessionId);
        await sleep(5000);
        const outageUi = await evalJs(`(async () => {
          const ws = window.__IPS && window.__IPS._.sync && window.__IPS._.sync().stores.find((s) => s.backupFileKey === "weather");
          let addErr = null;
          if (ws) {
            try { await ws.addCity("101010100", "北京"); } catch (e) { addErr = e && e.message ? e.message : String(e); }
          }
          return {
            hasMain: !!document.querySelector("newtab-main"),
            weatherCount: ws ? ws.formateList.length : -1,
            addErr,
          };
        })()`);
        const outageExceptions = events.slice(markOutage).filter((e) => e.method === "Runtime.exceptionThrown").length;
        report("weather outage: new-tab renders with 0 uncaught errors and no fabricated forecast",
          outageUi.hasMain && outageUi.weatherCount === 0 && !!outageUi.addErr && outageExceptions === 0 && failed.length === failedOutage,
          JSON.stringify({ ...outageUi, exceptions: outageExceptions, failed: failed.length - failedOutage }));
      } finally {
        await outage.stop();
      }
    }

    const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId);
    if (shot.result?.data) fs.writeFileSync("/tmp/infinity-web-test.png", Buffer.from(shot.result.data, "base64"));
    console.log(`test account: ${EMAIL} (password ${PASSWORD})`);
    console.log("screenshot: /tmp/infinity-web-test.png");
  } catch (e) {
    report("run", false, e.message);
  } finally {
    if (chrome) chrome.kill("SIGTERM");
    else { try { execSync(`pkill -f "user-data-dir=${PROFILE}" || true`); } catch (e) {} }
    if (ownedBackend) await ownedBackend.stop();
  }

  const failedSteps = results.filter((r) => !r.ok);
  if (failedSteps.length) {
    console.error(`\n${failedSteps.length} web test(s) failed`);
    process.exit(1);
  }
  console.log(`\nOK: ${results.length} web checks passed`);
  process.exit(0);
}

main();
