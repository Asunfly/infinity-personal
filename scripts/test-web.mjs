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
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BASE = (process.env.BASE_URL || "http://127.0.0.1:17841").replace(/\/+$/, "");
const LOG = path.join(ROOT, "backend", "data", "access.log");
const DB = path.join(ROOT, "backend", "data", "backend.db");
const UPLOADS = path.join(ROOT, "backend", "data", "uploads");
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
  const candidates = [
    process.env.CHROME,
    `${home}/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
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
  try {
    const health = await getJson(`${BASE}/health`);
    if (!health.ok) throw new Error("health not ok");
  } catch (e) {
    console.error(`FAIL backend is not reachable at ${BASE}/health (${e.message})`);
    process.exit(1);
  }

  fs.rmSync(PROFILE, { recursive: true, force: true });
  const env = { ...process.env };
  for (const k of ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"]) delete env[k];
  env.NO_PROXY = "127.0.0.1,localhost";
  env.no_proxy = env.NO_PROXY;
  const chrome = spawn(chromePath, [
    "--headless=new", "--no-first-run", "--no-default-browser-check",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
    "--window-size=1440,900", "--ignore-certificate-errors", "about:blank",
  ], { env, stdio: ["ignore", "pipe", "pipe"] });
  chrome.stderr.on("data", () => {});

  let version;
  for (let i = 0; i < 40; i++) {
    try { version = await getJson(`http://127.0.0.1:${PORT}/json/version`); break; } catch (e) {}
    await sleep(500);
  }
  if (!version) {
    console.error("FAIL isolated Chrome never exposed a CDP endpoint");
    chrome.kill("SIGTERM");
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
    const homeExceptions = events.slice(markHome).filter((e) => e.method === "Runtime.exceptionThrown").length;
    report("home: no console exception", homeExceptions === 0, String(homeExceptions));
    report("home: no failed request", failed.length === 0, String(failed.length));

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

    // 4. initial auto backup (backend ledger + files)
    const backup = await waitFor(async () => {
      try {
        const db = new DatabaseSync(DB, { readOnly: true });
        const row = db.prepare("SELECT record_id, keys_json, ts FROM backups WHERE uid = ? AND type = 'auto' ORDER BY ts DESC LIMIT 1").get(session.userInfo.uid);
        db.close();
        if (!row) return null;
        return { id: row.record_id, keys: JSON.parse(row.keys_json || "[]"), ts: row.ts };
      } catch (e) { return null; }
    }, 25000, "auto backup record");
    report("sync: backup record created", true, `id=${backup.id} keys=${backup.keys.length}`);
    const missingKeys = SYNC_KEYS.filter((k) => !backup.keys.includes(k));
    report("sync: all seven keys present", missingKeys.length === 0, missingKeys.join(",") || "ok");
    let emptyFiles = [];
    for (const k of backup.keys) {
      const f = path.join(UPLOADS, "sync", session.userInfo.uid, "auto", String(backup.id), `${k}.json`);
      try {
        const st = fs.statSync(f);
        if (!st.size) emptyFiles.push(k);
      } catch (e) { emptyFiles.push(k + "(missing)"); }
    }
    report("sync: uploaded files non-empty", emptyFiles.length === 0, emptyFiles.join(",") || "ok");
    const logText = fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8") : "";
    report("sync: /oss-upload 200s", (logText.match(/POST \/oss-upload -> 200/g) || []).length >= 7);
    report("sync: /v2/sync/done 200", logText.includes("POST /v2/sync/done -> 200"));

    const regExceptions = events.slice(markReg).filter((e) => e.method === "Runtime.exceptionThrown");
    report("register: no console exception", regExceptions.length === 0, String(regExceptions.length));
    report("register: no failed request", failed.length === failedMark, String(failed.length - failedMark));
    const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId);
    if (shot.result?.data) fs.writeFileSync("/tmp/infinity-web-test.png", Buffer.from(shot.result.data, "base64"));
    console.log(`test account: ${EMAIL} (password ${PASSWORD})`);
    console.log("screenshot: /tmp/infinity-web-test.png");
  } catch (e) {
    report("run", false, e.message);
  } finally {
    chrome.kill("SIGTERM");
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
