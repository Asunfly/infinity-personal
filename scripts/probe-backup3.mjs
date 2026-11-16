#!/usr/bin/env node
/**
 * probe-backup3.mjs — click the REAL manual-backup button (div.backup-btn
 * in the Me tab) and capture the /oss-upload request + the backend DEBUG
 * log (Content-Type header + parsed fields) to prove the cause of the 403.
 * Usage: node probe-backup3.mjs clean /tmp/<fresh-profile> 9232
 */
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";

const CHROME = process.env.CHROME || "/opt/meta-chromium/chrome";
const [extDir, profileDir, portStr] = process.argv.slice(2);
const port = parseInt(portStr, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) { const r = await fetch(url); return r.json(); }
const EMAIL = `probe${Date.now()}@example.com`;
const PASSWORD = "Test1234";

const policyFile = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policySha = createHash("sha256").update(fs.readFileSync(policyFile)).digest("hex");

function launch() {
  const args = [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
    "--window-size=1920,900", `--load-extension=${extDir}`,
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
let exitCode = 0;
const pageConsole = [];
const netFlow = [];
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
  const version = await getJson(`http://127.0.0.1:${port}/json/version`);
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0;
  const pending = new Map();
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === "Runtime.exceptionThrown") {
      const d = m.params.exceptionDetails;
      pageConsole.push(`EXCEPTION: ${(d.exception?.description || d.text || "").slice(0, 300)}`);
    } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
      const txt = m.params.args.map((a) => a.value ?? a.description ?? JSON.stringify(a)).join(" ").slice(0, 300);
      pageConsole.push(`ERROR: ${txt}`);
    } else if (m.method === "Network.requestWillBeSent") {
      const r = m.params.request;
      if (r.url.includes("/oss-upload") || r.url.includes("/sync/")) netFlow.push(`REQ ${r.method} ${r.url.slice(0, 120)}`);
    } else if (m.method === "Network.responseReceived") {
      const r = m.params.response;
      if (r.url.includes("/oss-upload") || r.url.includes("/sync/")) netFlow.push(`RESP HTTP ${r.status} ${r.url.slice(0, 120)}`);
    }
  };
  const evalIn = async (sessionId, expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 600) };
    return r.result?.result?.value;
  };
  const openPage = async (path) => {
    const { result } = await send("Target.createTarget", { url: `chrome-extension://${extId}/${path}` });
    const att = await send("Target.attachToTarget", { targetId: result.targetId, flatten: true });
    const s = att.result.sessionId;
    await send("Runtime.enable", {}, s);
    await send("Page.enable", {}, s);
    await send("Network.enable", {}, s);
    await sleep(6000);
    return s;
  };
  const clickAt = async (s, x, y) => {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, s);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, s);
  };
  const rectOf = async (s, predicateJs) => evalIn(s, `(() => {
    let found = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (${predicateJs}) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(document);
    if (!found) return null;
    const r = found.getBoundingClientRect();
    return {x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height};
  })()`);
  const clickEl = async (s, predicateJs, label) => {
    const r = await rectOf(s, predicateJs);
    if (!r || r.w === 0) { console.log("  target not found/invisible:", label); return false; }
    await clickAt(s, r.x, r.y);
    return true;
  };
  const typeText = async (s, text) => { await send("Input.insertText", { text }, s); };

  let s = await openPage("user-register/index.html");
  await clickEl(s, `el.tagName === 'INPUT' && el.name === 'imgcode'`, "imgcode");
  await typeText(s, "123456");
  await clickEl(s, `el.tagName === 'INPUT' && el.name === 'email'`, "email");
  await typeText(s, EMAIL);
  await clickEl(s, `el.tagName === 'INPUT' && el.name === 'code'`, "send code");
  await sleep(4000);
  await clickEl(s, `el.tagName === 'INPUT' && el.name === 'code'`, "code");
  await typeText(s, "123456");
  const secondBtn = await evalIn(s, `(() => {
    const btns = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'BUTTON') btns.push(el); if (el.shadowRoot) walk(el.shadowRoot); } })(document);
    if (btns.length < 2) return null;
    const r = btns[1].getBoundingClientRect();
    return {x: r.x + r.width / 2, y: r.y + r.height / 2};
  })()`);
  if (secondBtn) await clickAt(s, secondBtn.x, secondBtn.y);
  await sleep(5000);
  await clickEl(s, `el.tagName === 'INPUT' && el.name === 'password'`, "password");
  await typeText(s, PASSWORD);
  await clickEl(s, `el.tagName === 'INPUT' && el.name === 'repeatPassword'`, "repeatPassword");
  await typeText(s, PASSWORD);
  await clickEl(s, `el.tagName === 'BUTTON'`, "register");
  await sleep(5000);
  console.log("registered:", await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); return v ? !!JSON.parse(v).token : false; })()`));

  s = await openPage("newtab/index.html");
  await sleep(9000);
  await clickEl(s, `el.tagName === 'IMG' && (el.className || '').toString().includes('btn-setting')`, "settings gear");
  await sleep(2500);
  await evalIn(s, `(() => {
    const sp = document.querySelector('side-profile');
    const items = sp.shadowRoot.querySelectorAll('div.item');
    for (const it of items) { if ((it.innerText || '').trim() === 'Me') { it.click(); return 'Me clicked'; } }
    return 'no Me item';
  })()`);
  await sleep(2000);
  // Click the manual-backup button (div.backup-btn) inside SIDE-USER.
  const backupClicked = await evalIn(s, `(() => {
    const host = document.querySelector('side-profile');
    const user = host && host.shadowRoot && host.shadowRoot.querySelector('side-user');
    if (!user) return 'no side-user';
    let target = null;
    (function walk(r){ for (const el of r.querySelectorAll('*')) {
      if (el.tagName === 'DIV' && (el.className || '').toString().includes('backup-btn')) { target = el; break; }
      if (el.shadowRoot) walk(el.shadowRoot);
      if (target) break;
    } })(user.shadowRoot || user);
    if (!target) return 'no div.backup-btn found';
    const r = target.getBoundingClientRect();
    target.click();
    return 'backup-btn clicked rect=' + [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(',');
  })()`);
  console.log("BACKUP CLICK:", backupClicked);
  await sleep(8000);
  console.log("NET FLOW:", JSON.stringify(netFlow, null, 1));
  console.log("PAGE console:", JSON.stringify(pageConsole.slice(0, 10), null, 1));
  const dbg = execSync(`grep "DEBUG oss-upload" backend/server.log | tail -6`, { cwd: "/home/hatch/workspace/infinity-pro-tab" }).toString();
  console.log("SERVER.LOG DEBUG:\n" + (dbg || "(none)"));
  const acc = execSync(`grep -E "oss-upload|sync/done|sync/token" backend/data/access.log | tail -8`, { cwd: "/home/hatch/workspace/infinity-pro-tab" }).toString();
  console.log("ACCESS LOG:\n" + acc);
} catch (e) {
  console.log("PROBE ERROR:", e.message);
  exitCode = 1;
} finally {
  try { chrome.kill("SIGKILL"); } catch (e) {}
  await sleep(800);
  try { execSync(`pkill -f "user-data-dir=${profileDir}" || true`); } catch (e) {}
  process.exit(exitCode);
}
