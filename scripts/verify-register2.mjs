#!/usr/bin/env node
/**
 * verify-register2.mjs — drive the register page with REAL mouse/keyboard
 * events (Input.dispatchMouseEvent / Input.insertText), the way a user does.
 * Usage: node verify-register2.mjs <extension-dir> <profile-dir> <port>
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const BACKEND_DB = fileURLToPath(new URL("../backend/data/backend.db", import.meta.url));

const CHROME = process.env.CHROME || "/opt/meta-chromium/chrome";
const [extDir, profileDir, portStr] = process.argv.slice(2);
const port = parseInt(portStr, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) { const r = await fetch(url); return r.json(); }

const policyFile = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policySha = fs.existsSync(policyFile)
  ? createHash("sha256").update(fs.readFileSync(policyFile)).digest("hex")
  : null;
const EMAIL = `uitest${Date.now()}@example.com`;

function launch() {
  const args = [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
    "--window-size=1440,900", `--load-extension=${extDir}`,
    ...(policySha ? [
      `--hatch-webgl-allowed-domains-file=${policyFile}`,
      `--hatch-webgl-allowed-domains-sha256=${policySha}`,
    ] : []),
    "--ignore-certificate-errors",
  ];
  const env = { ...process.env };
  delete env.http_proxy; delete env.HTTP_PROXY;
  delete env.https_proxy; delete env.HTTPS_PROXY;
  delete env.all_proxy; delete env.ALL_PROXY;
  env.NO_PROXY = "127.0.0.1,localhost";
  env.no_proxy = "127.0.0.1,localhost";
  return spawn(CHROME, args, { env, stdio: ["ignore", "pipe", "pipe"] });
}

fs.rmSync(profileDir, { recursive: true, force: true });
const chrome = launch();
try {
  let extId = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
      const ext = targets.find((t) => /chrome-extension:\/\/[^/]+\/serviceworker\.js/.test(t.url));
      if (ext) { extId = ext.url.split("/")[2]; break; }
    } catch (e) {}
  }
  if (!extId) throw new Error("extension target never appeared");
  console.log("extension id:", extId, "| test email:", EMAIL);

  const version = await getJson(`http://127.0.0.1:${port}/json/version`);
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0;
  const pending = new Map();
  const events = [];
  const failedReqs = [];
  const allReqs = [];
  const reqUrls = {};
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) {
      events.push(m);
      if (m.method === "Network.loadingFailed") failedReqs.push(m.params);
      if (m.method === "Network.requestWillBeSent") { allReqs.push(m.params.request.url); reqUrls[m.params.requestId] = m.params.request.url; }
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const evalIn = async (sessionId, expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 400) };
    return r.result?.result?.value;
  };

  const { result } = await send("Target.createTarget", { url: `chrome-extension://${extId}/user-register/index.html` });
  const att = await send("Target.attachToTarget", { targetId: result.targetId, flatten: true });
  const s = att.result.sessionId;
  await send("Runtime.enable", {}, s);
  await send("Page.enable", {}, s);
  await send("Network.enable", {}, s);
  await sleep(6000);

  // find an element (piercing shadow DOM) and return its viewport center
  const rectOf = async (predicateJs) => evalIn(s, `(() => {
    let found = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (${predicateJs}) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(document);
    if (!found) return null;
    const r = found.getBoundingClientRect();
    return {x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height};
  })()`);
  const clickAt = async (x, y) => {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, s);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, s);
  };
  const clickEl = async (predicateJs, label) => {
    const r = await rectOf(predicateJs);
    if (!r) { console.log("CLICK TARGET NOT FOUND:", label); return false; }
    console.log(`click ${label} at ${Math.round(r.x)},${Math.round(r.y)}`);
    await clickAt(r.x, r.y);
    return true;
  };
  const typeText = async (text) => {
    await send("Input.insertText", { text }, s);
  };
  // The graphic captcha is real now: read the code the server stored for
  // this page's captcha_token cookie (see verify-regression.mjs). A machine
  // cannot read the digits off the PNG, so the driver reads the stored code;
  // server-side verification is still fully exercised.
  const captchaCode = async () => {
    const readCode = (token) => {
      try {
        const db = new DatabaseSync(BACKEND_DB, { readOnly: true });
        const row = db.prepare("SELECT code FROM captchas WHERE token = ?").get(token);
        db.close();
        return row ? row.code : null;
      } catch (e) { return null; }
    };
    try {
      const r = await send("Network.getCookies", { urls: ["http://127.0.0.1:17841/"] }, s);
      const cookies = r.result?.cookies || [];
      const c = cookies.find((x) => x.name === "captcha_token");
      if (c) { const code = readCode(c.value); if (code) return code; }
    } catch (e) { console.log("  Network.getCookies failed:", e.message); }
    try {
      const db = new DatabaseSync(BACKEND_DB, { readOnly: true });
      const row = db.prepare("SELECT code FROM captchas WHERE used = 0 AND created_at > ? ORDER BY created_at DESC LIMIT 1").get(Date.now() - 120000);
      db.close();
      if (row) { console.log("  captcha code via latest-row fallback"); return row.code; }
    } catch (e) { /* fall through */ }
    return null;
  };
  const dumpText = async () => evalIn(s, `(() => {
    const out = [];
    (function collect(root){ for (const n of root.childNodes){ if (n.nodeType === 3) { const t = n.textContent.trim(); if (t) out.push(t); } else if (n.nodeType === 1) { if (n.shadowRoot) collect(n.shadowRoot); else collect(n); } } })(document.body);
    return JSON.stringify(out.slice(0, 50));
  })()`);
  const inputValues = async () => evalIn(s, `(() => {
    const out = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT') out.push(el.name + '=' + el.value); if (el.shadowRoot) walk(el.shadowRoot); } })(document);
    return JSON.stringify(out);
  })()`);

  console.log("--- page text at load ---");
  console.log(await dumpText());
  // imgcode (real graphic captcha — read from the backend DB, see above)
  await clickEl(`el.tagName === 'INPUT' && el.name === 'imgcode'`, "imgcode input");
  const imgCode = await captchaCode();
  console.log("graphic captcha code:", imgCode);
  await typeText(imgCode || "0000");
  // email
  await clickEl(`el.tagName === 'INPUT' && el.name === 'email'`, "email input");
  await typeText(EMAIL);
  console.log("input values now:", await inputValues());
  // send-code button (first button in DOM order)
  await clickEl(`el.tagName === 'BUTTON'`, "first button (send code)");
  await sleep(4000);
  console.log("--- after send code ---");
  console.log("text:", await dumpText());
  console.log("input values:", await inputValues());
  console.log("backend reqs so far:", JSON.stringify(allReqs.filter((u) => u.includes("17841"))));
  // code
  await clickEl(`el.tagName === 'INPUT' && el.name === 'code'`, "code input");
  await typeText("123456");
  console.log("input values:", await inputValues());
  // second button (register/next) — click the 2nd button in DOM order
  const secondBtn = await evalIn(s, `(() => {
    const btns = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'BUTTON') btns.push(el); if (el.shadowRoot) walk(el.shadowRoot); } })(document);
    if (btns.length < 2) return null;
    const r = btns[1].getBoundingClientRect();
    return {x: r.x + r.width / 2, y: r.y + r.height / 2};
  })()`);
  if (secondBtn) { console.log("click second button at", Math.round(secondBtn.x), Math.round(secondBtn.y)); await clickAt(secondBtn.x, secondBtn.y); }
  else console.log("second button NOT FOUND");
  await sleep(5000);
  console.log("--- after code submit ---");
  console.log("text:", await dumpText());
  console.log("input values:", await inputValues());
  console.log("backend reqs so far:", JSON.stringify(allReqs.filter((u) => u.includes("17841"))));
  console.log("store-user:", await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return 'ABSENT'; const j = JSON.parse(v); return 'keys=' + Object.keys(j).join(',') + ' userInfo=' + JSON.stringify(j.userInfo) + ' hasToken=' + !!j.token; })()`));
  console.log("current url:", await evalIn(s, `location.href`));

  // ---- password step (the register page re-renders with password fields) ----
  const hasPw = await evalIn(s, `(() => { const names = []; (function walk(r){ for (const el of r.querySelectorAll('*')) { if (el.tagName === 'INPUT') names.push(el.name); if (el.shadowRoot) walk(el.shadowRoot); } })(document); return names.includes('password'); })()`);
  if (hasPw) {
    console.log("--- password step ---");
    await clickEl(`el.tagName === 'INPUT' && el.name === 'password'`, "password input");
    await typeText("Test1234");
    await clickEl(`el.tagName === 'INPUT' && el.name === 'repeatPassword'`, "repeatPassword input");
    await typeText("Test1234");
    console.log("input values:", await inputValues());
    await clickEl(`el.tagName === 'BUTTON'`, "register button");
    await sleep(5000);
    console.log("--- after register submit ---");
    console.log("text:", await dumpText());
    console.log("backend reqs so far:", JSON.stringify(allReqs.filter((u) => u.includes("17841"))));
    console.log("store-user:", await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return 'ABSENT'; const j = JSON.parse(v); return 'keys=' + Object.keys(j).join(',') + ' userInfo=' + JSON.stringify(j.userInfo) + ' hasToken=' + !!j.token; })()`));
    console.log("current url:", await evalIn(s, `location.href`));
  } else {
    console.log("--- no password step appeared ---");
  }

  // ---- open newtab in the same profile, check logged-in state ----
  const nt = await send("Target.createTarget", { url: `chrome-extension://${extId}/newtab/index.html` });
  const natt = await send("Target.attachToTarget", { targetId: nt.result.targetId, flatten: true });
  const ns = natt.result.sessionId;
  await send("Runtime.enable", {}, ns);
  await send("Page.enable", {}, ns);
  await sleep(15000);
  const shot = await send("Page.captureScreenshot", { format: "png" }, ns);
  fs.writeFileSync("/tmp/shot-loggedin.png", Buffer.from(shot.result.data, "base64"));
  console.log("newtab screenshot: /tmp/shot-loggedin.png");
  console.log("newtab store-user:", await evalIn(ns, `(() => { const v = localStorage.getItem('store-user'); if (!v) return 'ABSENT'; const j = JSON.parse(v); return 'userInfo=' + JSON.stringify(j.userInfo) + ' hasToken=' + !!j.token; })()`));
  console.log("newtab chatai-first-opened:", await evalIn(ns, `localStorage.getItem('chatai-first-opened')`));
  console.log("newtab chatai-home-shown:", await evalIn(ns, `localStorage.getItem('chatai-home-shown')`));
  console.log("newtab has AI site icon:", await evalIn(ns, `(() => { try { const v = JSON.parse(localStorage.getItem('store-site') || '{}'); const flat = JSON.stringify(v); return /chatai|Infinity AI/i.test(flat) ? 'YES' : 'no'; } catch(e){ return 'parse err'; } })()`));
  console.log("backend reqs total:", JSON.stringify(allReqs.filter((u) => u.includes("17841/v2/user/get_user_profile") || u.includes("17841/v2/sync/"))));
  const errs = events.filter((e) => e.method === "Runtime.exceptionThrown");
  console.log("console exceptions:", errs.length);
  for (const e of errs.slice(0, 3)) console.log(JSON.stringify(e.params.exceptionDetails).slice(0, 300));
  console.log("failed network requests:", failedReqs.length);
  for (const f of failedReqs.slice(0, 5)) console.log("FAILED:", reqUrls[f.requestId] || f.requestId, "|", f.errorText);
} finally {
  try { chrome.kill("SIGKILL"); } catch (e) {}
  await sleep(800);
  try {
    const { execSync } = await import("node:child_process");
    execSync(`pkill -f "user-data-dir=${profileDir}" || true`);
  } catch (e) {}
}
