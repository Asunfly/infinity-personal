#!/usr/bin/env node
/**
 * probe-geticons.mjs — reproduce the user's /get-icons "Failed to fetch" /
 * "no-response" error in the VM's Chromium.
 *
 * Steps: launch Chromium with clean/ loaded, open the new tab page, then
 * (1) collect console errors/exceptions + failed network requests on the page;
 * (2) run a direct fetch() of the exact /get-icons URL from the newtab page
 *     (this goes through the service worker's Workbox StaleWhileRevalidate
 *     route for /get-icons) and report success/failure;
 * (3) same fetch as a control to /health;
 * (4) attach to the service worker target, collect its console, and run the
 *     same fetch from the SW context (SW -> network, no page involved).
 * Usage: node probe-geticons.mjs clean /tmp/<fresh-profile> 9223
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

const ICONS_URL = "http://127.0.0.1:17841/get-icons?lang=zh-CN&page=0&type=popular&version=11.0.41";

fs.rmSync(profileDir, { recursive: true, force: true });
const chrome = launch();
let exitCode = 0;
const pageConsole = [];
const pageFailedReqs = [];
const swConsole = [];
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
  const sessions = {}; // sessionId -> "page" | "sw"
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    const kind = sessions[m.sessionId];
    if (!kind) return;
    const store = kind === "page" ? pageConsole : swConsole;
    if (m.method === "Runtime.exceptionThrown") {
      const d = m.params.exceptionDetails;
      store.push(`EXCEPTION: ${(d.exception?.description || d.text || "").slice(0, 400)}`);
    } else if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) {
      const txt = m.params.args.map((a) => a.value ?? a.description ?? JSON.stringify(a)).join(" ").slice(0, 400);
      store.push(`${m.params.type.toUpperCase()}: ${txt}`);
    } else if (m.method === "Network.loadingFailed" && kind === "page") {
      pageFailedReqs.push(`${m.params.errorText} ${m.params.canceled ? "(canceled)" : ""} type=${m.params.type}`);
    } else if (m.method === "Network.responseReceived" && kind === "page") {
      const r = m.params.response;
      if (r.status >= 400) pageFailedReqs.push(`HTTP ${r.status} ${r.url.slice(0, 160)}`);
    }
  };
  const evalIn = async (sessionId, expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 600) };
    return r.result?.result?.value;
  };

  // ---- attach to the service worker target ----
  const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
  const swTarget = targets.find((t) => /serviceworker\.js/.test(t.url));
  let swSession = null;
  if (swTarget) {
    const att = await send("Target.attachToTarget", { targetId: swTarget.id, flatten: true });
    swSession = att.result.sessionId;
    sessions[swSession] = "sw";
    await send("Runtime.enable", {}, swSession);
    await send("Log.enable", {}, swSession);
    console.log("SW attached");
  } else console.log("SW target NOT found");

  // ---- open newtab ----
  const { result } = await send("Target.createTarget", { url: `chrome-extension://${extId}/newtab/index.html` });
  const att = await send("Target.attachToTarget", { targetId: result.targetId, flatten: true });
  const pageSession = att.result.sessionId;
  sessions[pageSession] = "page";
  await send("Runtime.enable", {}, pageSession);
  await send("Page.enable", {}, pageSession);
  await send("Network.enable", {}, pageSession);
  await send("Log.enable", {}, pageSession);
  await sleep(8000);

  // ---- direct fetch from the page (goes through SW) ----
  const pageFetchIcons = await evalIn(pageSession, `fetch(${JSON.stringify(ICONS_URL)}).then(async r => 'HTTP ' + r.status + ' ' + (await r.text()).slice(0,120)).catch(e => 'FETCH-FAIL ' + e.message)`);
  console.log("PAGE fetch /get-icons:", JSON.stringify(pageFetchIcons));
  const pageFetchHealth = await evalIn(pageSession, `fetch('http://127.0.0.1:17841/health').then(async r => 'HTTP ' + r.status + ' ' + (await r.text()).slice(0,80)).catch(e => 'FETCH-FAIL ' + e.message)`);
  console.log("PAGE fetch /health:", JSON.stringify(pageFetchHealth));

  // ---- same fetch from the SW context (SW -> network directly) ----
  if (swSession) {
    const swFetchIcons = await evalIn(swSession, `fetch(${JSON.stringify(ICONS_URL)}).then(async r => 'HTTP ' + r.status + ' ' + (await r.text()).slice(0,120)).catch(e => 'FETCH-FAIL ' + e.message)`);
    console.log("SW fetch /get-icons:", JSON.stringify(swFetchIcons));
    const swCache = await evalIn(swSession, `(async () => { try { const c = await caches.open('infinity-data-api'); const keys = await c.keys(); return keys.map(k => k.url).slice(0, 10); } catch (e) { return 'CACHE-ERR ' + e.message; } })()`);
    console.log("SW cache infinity-data-api keys:", JSON.stringify(swCache));
  }
  await sleep(2000);

  console.log("PAGE console errors/warnings:", JSON.stringify(pageConsole.slice(0, 20), null, 1));
  console.log("PAGE failed requests:", JSON.stringify(pageFailedReqs.slice(0, 20), null, 1));
  console.log("SW console:", JSON.stringify(swConsole.slice(0, 20), null, 1));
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
