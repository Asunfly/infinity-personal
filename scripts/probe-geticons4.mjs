#!/usr/bin/env node
/**
 * probe-geticons4.mjs — drive the REAL icon-picker flow: open newtab, click
 * the "Add" shortcut tile, find the icon picker / popular tab, click it,
 * and capture console errors + failed requests. This exercises the
 * extension's own getIcons (Axios, _single/_delay) call to /get-icons.
 * Usage: node probe-geticons4.mjs clean /tmp/<fresh-profile> 9227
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
const pageFailedReqs = [];
const getIconsReqs = [];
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
  console.log("extension id:", extId);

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
    } else if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) {
      const txt = m.params.args.map((a) => a.value ?? a.description ?? JSON.stringify(a)).join(" ").slice(0, 300);
      pageConsole.push(`${m.params.type.toUpperCase()}: ${txt}`);
    } else if (m.method === "Network.loadingFailed") {
      pageFailedReqs.push(`${m.params.errorText} type=${m.params.type}`);
    } else if (m.method === "Network.requestWillBeSent") {
      const r = m.params.request;
      if (r.url.includes("/get-icons")) getIconsReqs.push(`REQ ${r.method} ${r.url.slice(0, 160)}`);
    } else if (m.method === "Network.responseReceived") {
      const r = m.params.response;
      if (r.url.includes("/get-icons")) getIconsReqs.push(`RESP HTTP ${r.status} ${r.url.slice(0, 160)}`);
      else if (r.status >= 400) pageFailedReqs.push(`HTTP ${r.status} ${r.url.slice(0, 160)}`);
    }
  };
  const evalIn = async (sessionId, expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 600) };
    return r.result?.result?.value;
  };
  const clickAt = async (s, x, y) => {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, s);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, s);
  };

  const { result } = await send("Target.createTarget", { url: `chrome-extension://${extId}/newtab/index.html` });
  const att = await send("Target.attachToTarget", { targetId: result.targetId, flatten: true });
  const s = att.result.sessionId;
  await send("Runtime.enable", {}, s);
  await send("Page.enable", {}, s);
  await send("Network.enable", {}, s);
  await send("Log.enable", {}, s);
  await sleep(8000);

  // Click the "Add" shortcut tile (real coordinate click).
  const addRect = await evalIn(s, `(() => {
    let found = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      if (el.tagName === 'SPAN' && (el.innerText || '').trim() === 'Add') { found = el; break; }
      if (el.shadowRoot) walk(el.shadowRoot);
      if (found) break;
    } })(document);
    if (!found) return null;
    const r = found.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  console.log("Add tile:", JSON.stringify(addRect));
  if (addRect) await clickAt(s, addRect.x, addRect.y);
  await sleep(2500);

  // What dialog opened? Dump visible dialog/modal text + icon-picker bits.
  const dialog = await evalIn(s, `(() => {
    const out = { texts: [], tabs: [], icons: 0 };
    const seen = new Set();
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) { if (el.shadowRoot) walk(el.shadowRoot); continue; }
      const t = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      if (t && t.length < 60 && !seen.has(t)) { seen.add(t); out.texts.push(t); }
      if (/popular|hot|推荐|热门/i.test(t) && t.length < 40) out.tabs.push({ tag: el.tagName.toLowerCase(), txt: t, rect: [Math.round(r.x), Math.round(r.y)] });
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(document);
    out.texts = out.texts.slice(0, 40);
    return out;
  })()`);
  console.log("DIALOG:", JSON.stringify(dialog, null, 1));

  // If a "Popular" tab exists, click it.
  const pop = (dialog.tabs || [])[0];
  if (pop) {
    await clickAt(s, pop.rect[0] + 5, pop.rect[1] + 5);
    await sleep(3000);
  }
  await sleep(2000);
  console.log("get-icons traffic:", JSON.stringify(getIconsReqs, null, 1));
  console.log("PAGE console:", JSON.stringify(pageConsole.slice(0, 15), null, 1));
  console.log("PAGE failed reqs:", JSON.stringify(pageFailedReqs.slice(0, 15), null, 1));
} catch (e) {
  console.log("PROBE ERROR:", e.message);
  exitCode = 1;
} finally {
  try { chrome.kill("SIGKILL"); } catch (e) {}
  await sleep(800);
  try {
    const { execSync } = await import("node:child_process");
    execSync(`pkill -f "user-data-dir=${profileDir}" || true`);
  } catch (e) {}
  process.exit(exitCode);
}
