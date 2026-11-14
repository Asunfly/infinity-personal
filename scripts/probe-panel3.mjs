#!/usr/bin/env node
/**
 * probe-panel3.mjs — logged-in DOM map for the regression driver.
 * Registers a fresh account, opens the newtab at 1920 wide, opens the side
 * panel, and dumps where the Me-tab entries (To-dos/Notes/Log out) and the
 * Add-tab entry (Wallpapers library) actually live, with rects.
 * Usage: node probe-panel3.mjs <extension-dir> <profile-dir> <port>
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
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const evalIn = async (sessionId, expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 400) };
    return r.result?.result?.value;
  };
  const openPage = async (path) => {
    const { result } = await send("Target.createTarget", { url: `chrome-extension://${extId}/${path}` });
    const att = await send("Target.attachToTarget", { targetId: result.targetId, flatten: true });
    const s = att.result.sessionId;
    await send("Runtime.enable", {}, s);
    await send("Page.enable", {}, s);
    await sleep(6000);
    return s;
  };
  const rectOf = async (s, predicateJs) => evalIn(s, `(() => {
    let found = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (${predicateJs}) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(document);
    if (!found) return null;
    const r = found.getBoundingClientRect();
    return {x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height};
  })()`);
  const clickAt = async (s, x, y) => {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, s);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, s);
  };
  const clickEl = async (s, predicateJs, label) => {
    const r = await rectOf(s, predicateJs);
    if (!r || r.w === 0) { console.log("  target not found/invisible:", label); return false; }
    await clickAt(s, r.x, r.y);
    return true;
  };
  const typeText = async (s, text) => { await send("Input.insertText", { text }, s); };

  // ---- register a fresh account ----
  let s = await openPage("user-register/index.html");
  await clickEl(s, `el.tagName === 'INPUT' && el.name === 'imgcode'`, "imgcode");
  await typeText(s, "123456");
  await clickEl(s, `el.tagName === 'INPUT' && el.name === 'email'`, "email");
  await typeText(s, EMAIL);
  await clickEl(s, `el.tagName === 'BUTTON'`, "send code");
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
  const regUid = await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return null; const j = JSON.parse(v); return j.token ? j.userInfo.uid : null; })()`);
  console.log("registered uid:", regUid, "| email:", EMAIL);

  // ---- newtab, open panel ----
  s = await openPage("newtab/index.html");
  await sleep(9000);
  const loggedIn = await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return false; const j = JSON.parse(v); return !!j.token; })()`);
  console.log("newtab logged in:", loggedIn);
  await clickEl(s, `el.tagName === 'IMG' && (el.className || '').toString().includes('btn-setting')`, "settings gear");
  await sleep(2500);
  const panelRect = await evalIn(s, `(() => { const h = document.querySelector('side-profile'); if (!h) return null; const r = h.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })()`);
  console.log("panel rect at 1920 (no pin):", JSON.stringify(panelRect));

  // generic: find exact-text elements anywhere, with chain + rect + host
  const findText = async (label) => {
    const out = await evalIn(s, `(() => {
      function chainOf(el) {
        const out = [];
        let p = el, hops = 0;
        while (p && hops < 7) {
          out.push(p.tagName.toLowerCase() + '.' + (p.className || '').toString().slice(0, 35));
          p = p.parentElement; hops++;
          if (!p) { const root = el.getRootNode(); if (root instanceof ShadowRoot) { out.push('SHADOW-HOST:' + root.host.tagName.toLowerCase() + '.' + (root.host.className || '').toString().slice(0, 35)); } break; }
        }
        return out.join(' < ');
      }
      const hits = [];
      (function walk(root){ for (const el of root.querySelectorAll('*')) {
        const t = (el.innerText || '').trim();
        if (t === ${JSON.stringify(label)}) {
          const r = el.getBoundingClientRect();
          hits.push({ tag: el.tagName.toLowerCase(), cls: (el.className || '').toString().slice(0, 40), rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], chain: chainOf(el) });
        }
        if (el.shadowRoot) walk(el.shadowRoot);
      } })(document);
      return hits.slice(0, 5);
    })()`);
    console.log(`FIND "${label}":`, JSON.stringify(out, null, 1));
    return out;
  };

  // click a nav tab by its div.item (not by smallest text span)
  const clickNav = async (label) => {
    const r = await evalIn(s, `(() => {
      let host = null;
      (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'SIDE-PROFILE') { host = el; return; } if (el.shadowRoot) walk(el.shadowRoot); if (host) return; } })(document);
      if (!host) return null;
      let found = null;
      (function walk(root){ for (const el of root.querySelectorAll('*')) {
        if (el.tagName === 'DIV' && (el.className || '').toString().split(' ').includes('item') && (el.innerText || '').trim() === ${JSON.stringify(label)}) { found = el; break; }
        if (el.shadowRoot) walk(el.shadowRoot);
        if (found) break;
      } })(host.shadowRoot || host);
      if (!found) return null;
      const b = found.getBoundingClientRect();
      return {x: b.x + b.width/2, y: b.y + b.height/2, w: b.width, h: b.height};
    })()`);
    console.log(`nav "${label}" div.item rect:`, JSON.stringify(r));
    if (!r || r.w === 0) return false;
    await clickAt(s, r.x, r.y);
    await sleep(1500);
    return true;
  };

  // ---- Me tab: map To-dos / Notes / Log out ----
  await clickNav("Me");
  await findText("To-dos");
  await findText("Notes");
  await findText("Log out");
  // dump the user-profile subtree (the Me panel)
  const userDump = await evalIn(s, `(() => {
    let host = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'USER-PROFILE') { host = el; return; } if (el.shadowRoot) walk(el.shadowRoot); if (host) return; } })(document);
    if (!host) return 'no user-profile host';
    const out = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.height > 0) {
        const cls = (el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className || '').toString();
        const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 30);
        if (txt || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'BUTTON') out.push(el.tagName.toLowerCase() + ' cls=' + cls.slice(0, 40) + ' txt=' + txt + ' rect=' + Math.round(b.x) + ',' + Math.round(b.y) + ',' + Math.round(b.width) + 'x' + Math.round(b.height));
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(host.shadowRoot || host);
    return out.slice(0, 50).join('\\n') || '(empty)';
  })()`);
  console.log("USER-PROFILE SUBTREE (Me tab active):\n" + userDump);

  // ---- Add tab: map Wallpapers library ----
  await clickNav("Add");
  await findText("Wallpapers library");
  const sideDump = await evalIn(s, `(() => {
    const host = document.querySelector('side-profile');
    if (!host) return 'no side-profile host';
    const out = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.height > 0) {
        const cls = (el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className || '').toString();
        const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 30);
        if (txt) out.push(el.tagName.toLowerCase() + ' cls=' + cls.slice(0, 40) + ' txt=' + txt + ' rect=' + Math.round(b.x) + ',' + Math.round(b.y));
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(host.shadowRoot || host);
    return out.slice(0, 60).join('\\n') || '(empty)';
  })()`);
  console.log("SIDE-PROFILE SUBTREE (Add tab active):\n" + sideDump);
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
