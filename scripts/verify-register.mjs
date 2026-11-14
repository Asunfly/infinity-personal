#!/usr/bin/env node
/**
 * verify-register.mjs — drive the REAL register page in headless Chromium:
 * fill the graphic captcha + email, send the email code, fill the code,
 * set a password, submit, then open the newtab and check the logged-in
 * state (no AI entry, no auto-added AI icon, sync endpoints hit).
 * Usage: node verify-register.mjs <extension-dir> <profile-dir> <port>
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";

const CHROME = process.env.CHROME || "/opt/meta-chromium/chrome";
const [extDir, profileDir, portStr] = process.argv.slice(2);
const port = parseInt(portStr, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) { const r = await fetch(url); return r.json(); }

const policyFile = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policySha = createHash("sha256").update(fs.readFileSync(policyFile)).digest("hex");
const EMAIL = `uitest${Date.now()}@local`;

function launch() {
  const args = [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
    "--window-size=1440,900", `--load-extension=${extDir}`,
    `--hatch-webgl-allowed-domains-file=${policyFile}`,
    `--hatch-webgl-allowed-domains-sha256=${policySha}`,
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
let failed = 0;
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
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) {
      events.push(m);
      if (m.method === "Network.loadingFailed") failedReqs.push(m.params);
      if (m.method === "Network.requestWillBeSent") allReqs.push(m.params.request.url);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const evalIn = async (sessionId, expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 500) };
    return r.result?.result?.value;
  };

  // ---- open register page ----
  const { result } = await send("Target.createTarget", { url: `chrome-extension://${extId}/user-register/index.html` });
  const att = await send("Target.attachToTarget", { targetId: result.targetId, flatten: true });
  const s = att.result.sessionId;
  await send("Runtime.enable", {}, s);
  await send("Page.enable", {}, s);
  await send("Network.enable", {}, s);
  await sleep(6000);

  const dumpFn = `(() => {
    const texts = [];
    const inputs = [];
    function walk(root, path) {
      for (const el of root.querySelectorAll('*')) {
        const tag = el.tagName.toLowerCase();
        if (tag === 'input' || tag === 'button' || tag === 'select' || tag === 'textarea') {
          inputs.push({path, tag, type: el.type || '', name: el.name || '', ph: el.placeholder || '', text: (el.textContent || '').trim().slice(0,30), disabled: !!el.disabled, value: (el.value || '').slice(0,20)});
        }
        if (el.shadowRoot) walk(el.shadowRoot, path + '>' + tag + '#sh');
      }
    }
    walk(document, 'doc');
    const allText = [];
    (function collect(root){ for (const n of root.childNodes){ if (n.nodeType === 3) { const t = n.textContent.trim(); if (t) allText.push(t); } else if (n.nodeType === 1) { if (n.shadowRoot) collect(n.shadowRoot); else collect(n); } } })(document.body);
    return JSON.stringify({inputs, text: allText.slice(0, 40)}, null, 1);
  })()`;
  const setInputFn = (name, value) => `(() => {
    let found = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && el.name === ${JSON.stringify(name)}) found = el; if (el.shadowRoot) walk(el.shadowRoot); } })(document);
    if (!found) return 'NOT FOUND: ' + ${JSON.stringify(name)};
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(found, ${JSON.stringify(value)});
    found.dispatchEvent(new Event('input', {bubbles: true, composed: true}));
    found.dispatchEvent(new Event('change', {bubbles: true, composed: true}));
    return 'set ' + ${JSON.stringify(name)} + ' = ' + found.value;
  })()`;
  const clickButtonFn = (idx) => `(() => {
    const btns = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'BUTTON') btns.push(el); if (el.shadowRoot) walk(el.shadowRoot); } })(document);
    if (!btns[${idx}]) return 'NO BUTTON ' + ${idx} + ' (have ' + btns.length + ')';
    btns[${idx}].click();
    return 'clicked button ' + ${idx} + ' text=' + (btns[${idx}].textContent || '').trim();
  })()`;

  console.log("--- step 0: initial register page ---");
  console.log(await evalIn(s, dumpFn));
  console.log(await evalIn(s, setInputFn("imgcode", "123456")));
  console.log(await evalIn(s, setInputFn("email", EMAIL)));
  console.log("--- click send-code (button 0) ---");
  console.log(await evalIn(s, clickButtonFn(0)));
  await sleep(4000);
  console.log("--- step 1: after send code ---");
  console.log(await evalIn(s, dumpFn));
  console.log(await evalIn(s, setInputFn("code", "123456")));
  console.log("--- click next/register (button 1) ---");
  console.log(await evalIn(s, clickButtonFn(1)));
  await sleep(4000);
  console.log("--- step 2: after code submit ---");
  console.log(await evalIn(s, dumpFn));
  // password step (if the form re-rendered with password fields)
  const pw = await evalIn(s, `(() => { const names = []; (function walk(r){ for (const el of r.querySelectorAll('*')) { if (el.tagName === 'INPUT') names.push(el.name); if (el.shadowRoot) walk(el.shadowRoot); } })(document); return JSON.stringify(names); })()`);
  console.log("input names now:", pw);
  if (typeof pw === "string" && pw.includes("password")) {
    console.log(await evalIn(s, setInputFn("password", "Test1234")));
    console.log(await evalIn(s, setInputFn("repeatPassword", "Test1234")));
    console.log("--- click register (last button) ---");
    console.log(await evalIn(s, clickButtonFn(1)));
    await sleep(5000);
    console.log("--- step 3: after register submit ---");
    console.log(await evalIn(s, dumpFn));
  }
  console.log("store-user:", await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return 'ABSENT'; const j = JSON.parse(v); return 'keys=' + Object.keys(j).join(',') + ' userInfoKeys=' + (j.userInfo ? Object.keys(j.userInfo).join(',') : 'NONE') + ' userKeys=' + (j.user ? Object.keys(j.user).join(',') : 'NONE') + ' hasToken=' + !!j.token; })()`));
  console.log("current url:", await evalIn(s, `location.href`));

  // ---- open newtab in same profile, wait for startup + auto-add window ----
  const nt = await send("Target.createTarget", { url: `chrome-extension://${extId}/newtab/index.html` });
  const natt = await send("Target.attachToTarget", { targetId: nt.result.targetId, flatten: true });
  const ns = natt.result.sessionId;
  await send("Runtime.enable", {}, ns);
  await send("Page.enable", {}, ns);
  await sleep(15000);
  const shot = await send("Page.captureScreenshot", { format: "png" }, ns);
  fs.writeFileSync("/tmp/shot-loggedin.png", Buffer.from(shot.result.data, "base64"));
  console.log("newtab screenshot: /tmp/shot-loggedin.png");
  console.log("newtab localStorage store-user:", await evalIn(ns, `(() => { const v = localStorage.getItem('store-user'); if (!v) return 'ABSENT'; const j = JSON.parse(v); return 'uid=' + (j.userInfo && j.userInfo.uid) + ' email=' + (j.userInfo && j.userInfo.email) + ' token=' + !!j.token; })()`));
  console.log("newtab chatai-first-opened:", await evalIn(ns, `localStorage.getItem('chatai-first-opened')`));
  console.log("newtab chatai-home-shown:", await evalIn(ns, `localStorage.getItem('chatai-home-shown')`));
  console.log("newtab topbar buttons:", await evalIn(ns, `(() => { const els = document.querySelectorAll('.btn-chatai, .btn-setting, .btn-update'); return JSON.stringify([...els].map(e => e.className + ' visible=' + !!(e.offsetWidth || e.offsetHeight))); })()`));
  console.log("newtab sites count:", await evalIn(ns, `(() => { try { const v = JSON.parse(localStorage.getItem('store-site') || '{}'); return JSON.stringify(v); } catch(e){ return 'parse err'; } })()`));
  const errs = events.filter((e) => e.method === "Runtime.exceptionThrown");
  console.log("console exceptions total:", errs.length);
  for (const e of errs.slice(0, 5)) console.log(JSON.stringify(e.params.exceptionDetails).slice(0, 400));
  console.log("failed network requests:", failedReqs.length);
  for (const f of failedReqs.slice(0, 5)) console.log(JSON.stringify(f).slice(0, 300));
  console.log("--- backend-bound requests seen in this run ---");
  for (const u of allReqs.filter((u) => u.includes("127.0.0.1:17841"))) console.log(" ", u);
  failed = errs.length + failedReqs.length;
} finally {
  try { chrome.kill("SIGKILL"); } catch (e) {}
  await sleep(800);
  try {
    const { execSync } = await import("node:child_process");
    execSync(`pkill -f "user-data-dir=${profileDir}" || true`);
  } catch (e) {}
}
console.log(failed === 0 ? "VERIFY-LOGIN: CLEAN" : `VERIFY-LOGIN: ${failed} problems`);
