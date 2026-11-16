#!/usr/bin/env node
/**
 * probe-geticons3.mjs — find the icon-picker UI trigger in the newtab page
 * and drive the real getIcons flow (the one that calls /get-icons with
 * type=popular), capturing console errors and failed requests.
 * Usage: node probe-geticons3.mjs clean /tmp/<fresh-profile> 9225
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
    } else if (m.method === "Network.responseReceived") {
      const r = m.params.response;
      if (r.status >= 400) pageFailedReqs.push(`HTTP ${r.status} ${r.url.slice(0, 160)}`);
    }
  };
  const evalIn = async (sessionId, expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 600) };
    return r.result?.result?.value;
  };

  const { result } = await send("Target.createTarget", { url: `chrome-extension://${extId}/newtab/index.html` });
  const att = await send("Target.attachToTarget", { targetId: result.targetId, flatten: true });
  const s = att.result.sessionId;
  await send("Runtime.enable", {}, s);
  await send("Page.enable", {}, s);
  await send("Network.enable", {}, s);
  await send("Log.enable", {}, s);
  await sleep(8000);

  // Dump candidate elements: add-shortcut / icon related, anywhere incl. shadow DOM.
  const dump = await evalIn(s, `(() => {
    const out = [];
    const re = /add|plus|\\+|icon|图标|添加|快捷|shortcut/i;
    function walk(root, depth) {
      if (depth > 6) return;
      for (const el of root.querySelectorAll('*')) {
        const tag = el.tagName.toLowerCase();
        const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 30);
        const cls = (el.className || '').toString().slice(0, 60);
        const title = (el.getAttribute('title') || '').slice(0, 30);
        const aria = (el.getAttribute('aria-label') || '').slice(0, 30);
        const hay = txt + ' ' + cls + ' ' + title + ' ' + aria;
        if (re.test(hay) && ['button','div','span','a','img'].includes(tag)) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) out.push({ tag, txt, cls, title, aria, rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] });
        }
        if (el.shadowRoot) walk(el.shadowRoot, depth + 1);
      }
    }
    walk(document, 0);
    return out.slice(0, 40);
  })()`);
  console.log("CANDIDATES:", JSON.stringify(dump, null, 1));
  await sleep(1500);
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
