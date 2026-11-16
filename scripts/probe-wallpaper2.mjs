#!/usr/bin/env node
/**
 * probe-wallpaper2.mjs — reproduce the user's wallpaper-change failure.
 * Registers + logs in, opens the wallpaper picker (Settings -> wallpaper
 * card), dumps the picker's tabs/sections and wallpaper items, then tries
 * switching to: (a) a different cloud wallpaper (3rd thumbnail), (b) the
 * Bing wallpaper if a Bing option exists, and reports the background URL,
 * console errors and failed network requests for each.
 * Usage: node probe-wallpaper2.mjs clean /tmp/<fresh-profile> 9235
 */
import { spawn } from "node:child_process";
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
  const hostJsFor = (tag) => `(() => { let f=null; (function walk(r){ for (const el of r.querySelectorAll('*')) { if (el.tagName === '${tag}') { f=el; return; } if (el.shadowRoot) walk(el.shadowRoot); if (f) return; } })(document); return f; })()`;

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
  const wpBg = async () => evalIn(s, `(() => {
    let el = null;
    (function walk(root){ for (const e of root.querySelectorAll('*')) { if ((e.className || '').toString().includes('wallpaper')) { el = e; return; } if (e.shadowRoot) walk(e.shadowRoot); if (el) return; } })(document);
    if (!el) return 'no-el';
    const cs = getComputedStyle(el);
    return el.style.backgroundImage || cs.backgroundImage || '';
  })()`);
  console.log("BG before:", String(await wpBg()).slice(0, 140));

  // Open side panel -> Settings -> wallpaper card -> Change wallpaper.
  await clickEl(s, `el.tagName === 'IMG' && (el.className || '').toString().includes('btn-setting')`, "settings gear");
  await sleep(2500);
  await evalIn(s, `(() => {
    const sp = document.querySelector('side-profile');
    const items = sp.shadowRoot.querySelectorAll('div.item');
    for (const it of items) { if ((it.innerText || '').trim() === 'Settings') { it.click(); return 'Settings clicked'; } }
    return 'no Settings item';
  })()`);
  await sleep(1800);
  const card = await evalIn(s, `(() => {
    const host = ${hostJsFor('SIDE-SETTING')};
    if (!host) return null;
    let found = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INFINITO-CARD') { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(host.shadowRoot || host);
    if (!found) return null;
    const b = found.getBoundingClientRect();
    return {x: b.x + b.width/2, y: b.y + b.height/2, w: b.width, h: b.height};
  })()`);
  if (card && card.w > 0) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: card.x, y: card.y }, s);
    await sleep(1200);
  }
  await evalIn(s, `(() => {
    const host = ${hostJsFor('SIDE-SETTING')};
    let btn = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && (el.className || '').toString().includes('wph-mask-button')) { btn = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (btn) break; } })(host.shadowRoot || host);
    if (btn) btn.click();
    return btn ? 'mask button clicked' : 'no mask button';
  })()`);
  await sleep(2500);

  // Dump the modal: tabs/sections + wallpaper items (tag, data-wp, img src).
  const modal = await evalIn(s, `(() => {
    let wd = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'WALLPAPER-DEFAULT') { wd = el; return; } if (el.shadowRoot) walk(el.shadowRoot); if (wd) return; } })(document);
    if (!wd) return 'no WALLPAPER-DEFAULT';
    const out = { open: wd.open, tabs: [], items: [], bing: null };
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const t = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      if (el.tagName === 'WP-ITEM') {
        const img = el.shadowRoot ? el.shadowRoot.querySelector('img') : null;
        out.items.push({ index: el.getAttribute('data-index'), wp: (el.getAttribute('data-wp') || '').slice(0, 80), img: img ? (img.src || '').slice(0, 110) : '' });
      }
      if (/bing/i.test(t) && t.length < 40) out.bing = { tag: el.tagName.toLowerCase(), txt: t };
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(wd.shadowRoot || wd);
    out.items = out.items.slice(0, 8);
    return out;
  })()`);
  console.log("MODAL:", JSON.stringify(modal, null, 1));

  // (a) click the 3rd cloud thumbnail (different from the regression's 1st).
  const click3rd = await evalIn(s, `(() => {
    let wd = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'WALLPAPER-DEFAULT') { wd = el; return; } if (el.shadowRoot) walk(el.shadowRoot); if (wd) return; } })(document);
    if (!wd || !wd.shadowRoot) return 'no wd';
    const cloud = wd.shadowRoot.querySelector('cloud-wallpaper');
    if (!cloud || !cloud.shadowRoot) return 'no cloud-wallpaper';
    const items = cloud.shadowRoot.querySelectorAll('wp-item');
    if (items.length < 3) return 'only ' + items.length + ' items';
    items[2].click();
    return 'clicked item[2] of ' + items.length;
  })()`);
  console.log("CLICK 3rd thumb:", click3rd);
  await sleep(2500);
  console.log("BG after 3rd thumb:", String(await wpBg()).slice(0, 140));
  console.log("CONSOLE:", JSON.stringify(pageConsole.slice(0, 10)));
  console.log("FAILED REQS:", JSON.stringify(pageFailedReqs.slice(0, 10)));
} catch (e) {
  console.log("PROBE ERROR:", e.message);
  exitCode = 1;
} finally {
  try { chrome.kill("SIGKILL"); } catch (e) {}
  await sleep(800);
  try { execSync(`pkill -f "user-data-dir=${profileDir}" || true`); } catch (e) {}
  process.exit(exitCode);
}
