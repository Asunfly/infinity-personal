#!/usr/bin/env node
/**
 * verify-ext.mjs — load an unpacked Infinity Pro Tab build in headless
 * Chromium, open its newtab page, screenshot it and report console errors
 * plus what the page actually rendered.
 *
 * Usage: node verify-ext.mjs <extension-dir> <profile-dir> <port> <shot.png> <dom.html>
 * Env: CHROME=/opt/meta-chromium/chrome
 */
import { spawn } from "node:child_process";
import fs from "node:fs";

const CHROME = process.env.CHROME || "/opt/meta-chromium/chrome";
const [extDir, profileDir, portStr, shotPath, domPath] = process.argv.slice(2);
const port = parseInt(portStr, 10);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  const r = await fetch(url);
  return r.json();
}

const policyFile = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policySha = (await import("node:crypto")).createHash("sha256")
  .update(fs.readFileSync(policyFile)).digest("hex");

function launch() {
  const args = [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--no-first-run",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    `--window-size=1440,900`,
    `--load-extension=${extDir}`,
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
  const child = spawn(CHROME, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", () => {});
  child.stderr.on("data", () => {});
  return child;
}

async function main() {
  fs.rmSync(profileDir, { recursive: true, force: true });
  const chrome = launch();
  const logs = [];
  let extId = null;
  try {
    // wait for the extension service worker target to appear (reveals the id).
    // NOTE: /json/list can also contain Chrome component extensions, so only
    // accept a target whose URL is this extension's own serviceworker.js.
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      try {
        const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
        const ext = targets.find((t) => /chrome-extension:\/\/[^/]+\/serviceworker\.js/.test(t.url));
        if (ext) { extId = ext.url.split("/")[2]; break; }
      } catch (e) { /* not up yet */ }
    }
    if (!extId) throw new Error("extension target never appeared");
    console.log("extension id:", extId);

    const version = await getJson(`http://127.0.0.1:${port}/json/version`);
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let msgId = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      else if (m.method) events.push(m);
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve) => {
      const id = ++msgId;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });

    const { result } = await send("Target.createTarget", { url: `chrome-extension://${extId}/newtab/index.html` });
    const targetId = result.targetId;
    const att = await send("Target.attachToTarget", { targetId, flatten: true });
    const sessionId = att.result.sessionId;
    await send("Runtime.enable", {}, sessionId);
    await send("Page.enable", {}, sessionId);
    await send("Log.enable", {}, sessionId);
    await send("Network.enable", {}, sessionId);
    await sleep(12000); // let the newtab boot, hydrate, and fire its startup requests

    const evalRes = await send("Runtime.evaluate", {
      expression: `JSON.stringify({
        title: document.title,
        bodyLen: document.body ? document.body.innerHTML.length : 0,
        hasSearchBox: !!document.querySelector('.search-box'),
        hasSiteBox: !!document.querySelector('.site-box'),
        siteItems: document.querySelectorAll('.site-items .icon, .site-items [class*=icon]').length,
        wallpaperBg: (document.querySelector('.wallpaper')||{style:{}}).style.backgroundImage || '',
        lsKeys: Object.keys(localStorage),
        bodyText: (document.body.innerText||'').slice(0,400)
      })`,
      returnByValue: true,
    }, sessionId);
    const state = JSON.parse(evalRes.result.result.value || "{}");
    console.log("PAGE STATE:", JSON.stringify(state, null, 2));

    const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId);
    fs.writeFileSync(shotPath, Buffer.from(shot.result.data, "base64"));
    console.log("screenshot:", shotPath);

    const dom = await send("Runtime.evaluate", {
      expression: "document.documentElement.outerHTML",
      returnByValue: true,
    }, sessionId);
    fs.writeFileSync(domPath, dom.result.result.value || "");
    console.log("dom bytes:", fs.statSync(domPath).size);

    const errors = events.filter((e) =>
      (e.method === "Log.entryAdded" && e.params.entry.level === "error") ||
      (e.method === "Runtime.exceptionThrown") ||
      (e.method === "Runtime.consoleAPICalled" && e.params.type === "error"));
    console.log(`console/log errors: ${errors.length}`);
    for (const e of errors.slice(0, 20)) {
      if (e.method === "Log.entryAdded") console.log("  LOG:", e.params.entry.text, e.params.entry.url || "");
      else if (e.method === "Runtime.exceptionThrown") console.log("  EXC:", JSON.stringify(e.params.exceptionDetails).slice(0, 500));
      else console.log("  CONSOLE:", JSON.stringify(e.params.args).slice(0, 400));
    }
    const failedReqs = events.filter((e) => e.method === "Network.loadingFailed");
    console.log(`failed network requests: ${failedReqs.length}`);
    for (const e of failedReqs.slice(0, 20)) console.log("  NETFAIL:", e.params.errorText);
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
    await sleep(1000);
    // reap any stragglers from this profile
    try {
      const { execSync } = await import("node:child_process");
      execSync(`pkill -f "user-data-dir=${profileDir}" || true`);
    } catch (e) {}
  }
}

main().catch((e) => { console.error("VERIFY FAILED:", e.message); process.exit(1); });
