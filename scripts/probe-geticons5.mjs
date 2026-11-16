#!/usr/bin/env node
/**
 * probe-geticons5.mjs — decisive stale-vs-sticky test.
 * 1) Stop the backend, open newtab, fetch /get-icons -> expect FAIL
 *    (reproduce the user's exact error while the backend is down).
 * 2) Start the backend, fetch /get-icons again from the SAME page
 *    (no reload) -> does it recover?
 * 3) Reload the newtab, fetch again -> does it recover?
 * If (2)/(3) succeed, the user's errors are transient (backend was down
 * when the extension first fetched) and a reload clears them. If they
 * still fail, there is a sticky bug.
 * Usage: node probe-geticons5.mjs clean /tmp/<fresh-profile> 9228
 */
import { spawn, execSync } from "node:child_process";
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
const PROJ = "/home/hatch/workspace/infinity-pro-tab";

function backendDown() { try { execSync(`pkill -f "node server.js" || true`, { cwd: PROJ }); } catch (e) {} }
function backendUp() {
  execSync(`./backend/start.sh`, { cwd: PROJ, stdio: "ignore" });
}
async function waitHealth(timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const r = await fetch("http://127.0.0.1:17841/health"); if (r.ok) return true; } catch (e) {}
    await sleep(500);
  }
  return false;
}

fs.rmSync(profileDir, { recursive: true, force: true });
backendDown();
await sleep(1500);
console.log("backend down:", await (async () => { try { await fetch("http://127.0.0.1:17841/health"); return false; } catch (e) { return true; } })());

const chrome = launch();
let exitCode = 0;
const pageConsole = [];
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
      pageConsole.push(`EXCEPTION: ${(d.exception?.description || d.text || "").slice(0, 250)}`);
    } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
      const txt = m.params.args.map((a) => a.value ?? a.description ?? JSON.stringify(a)).join(" ").slice(0, 250);
      pageConsole.push(`ERROR: ${txt}`);
    }
  };
  const evalIn = async (sessionId, expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 400) };
    return r.result?.result?.value;
  };
  const fetchIcons = (s) => evalIn(s, `fetch(${JSON.stringify(ICONS_URL)}).then(async r => 'HTTP ' + r.status + ' ' + (await r.text()).slice(0,80)).catch(e => 'FETCH-FAIL ' + e.message)`);

  const { result } = await send("Target.createTarget", { url: `chrome-extension://${extId}/newtab/index.html` });
  const att = await send("Target.attachToTarget", { targetId: result.targetId, flatten: true });
  const s = att.result.sessionId;
  await send("Runtime.enable", {}, s);
  await send("Page.enable", {}, s);
  await send("Log.enable", {}, s);
  await sleep(7000);

  console.log("STEP1 backend DOWN, page fetch /get-icons:", JSON.stringify(await fetchIcons(s)));
  await sleep(1000);
  console.log("STEP1 page console:", JSON.stringify(pageConsole.slice(0, 8)));

  backendUp();
  const up = await waitHealth();
  console.log("backend back up:", up);
  await sleep(1000);
  console.log("STEP2 backend UP, same page fetch /get-icons:", JSON.stringify(await fetchIcons(s)));

  await send("Page.reload", {}, s);
  await sleep(7000);
  console.log("STEP3 after page reload, fetch /get-icons:", JSON.stringify(await fetchIcons(s)));
  await sleep(1000);
  console.log("STEP3 page console:", JSON.stringify(pageConsole.slice(0, 8)));
} catch (e) {
  console.log("PROBE ERROR:", e.message);
  exitCode = 1;
} finally {
  try { chrome.kill("SIGKILL"); } catch (e) {}
  await sleep(800);
  try { execSync(`pkill -f "user-data-dir=${profileDir}" || true`); } catch (e) {}
  // leave the backend running (it was running before this probe)
  process.exit(exitCode);
}
