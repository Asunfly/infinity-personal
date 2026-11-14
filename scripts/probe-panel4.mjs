#!/usr/bin/env node
/**
 * probe-panel4.mjs — find what intercepts the side-panel nav clicks.
 * Registers fresh, opens the newtab at 1920, opens the side panel, then:
 * (1) elementFromPoint at the Me / Settings span centers and the gear;
 * (2) the wp-hover-mask state (rect, computed style) before/after hover;
 * (3) tries the lift fix (position:fixed at current x + z-index 9999),
 * re-checks elementFromPoint, clicks Me, and reports whether USER-PROFILE
 * gains visible content.
 * Usage: node probe-panel4.mjs <extension-dir> <profile-dir> <port>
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
  const regUid = await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return null; const j = JSON.parse(v); return j.token ? j.userInfo.uid : null; })()`);
  console.log("registered uid:", regUid);

  // ---- newtab, open panel ----
  s = await openPage("newtab/index.html");
  await sleep(9000);
  const loggedIn = await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return false; const j = JSON.parse(v); return !!j.token; })()`);
  console.log("newtab logged in:", loggedIn);
  await clickEl(s, `el.tagName === 'IMG' && (el.className || '').toString().includes('btn-setting')`, "settings gear");
  await sleep(2500);

  // (1) what is on top of the Me / Settings spans?
  const hit = await evalIn(s, `(() => {
    function describeAt(x, y) {
      const el = document.elementFromPoint(x, y);
      if (!el) return 'nothing';
      const chain = [];
      let p = el, hops = 0;
      while (p && hops < 5) {
        chain.push(p.tagName.toLowerCase() + '.' + (p.className || '').toString().slice(0, 30) + ' txt=' + JSON.stringify((p.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 20)));
        p = p.parentElement; hops++;
        if (!p) { const root = el.getRootNode(); if (root instanceof ShadowRoot) chain.push('SHADOW-HOST:' + root.host.tagName.toLowerCase()); break; }
      }
      return chain.join(' < ');
    }
    // find the Me / Settings span centers first
    let me = null, set = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const t = (el.innerText || '').trim();
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && el.tagName === 'SPAN' && (t === 'Me' || t === 'Settings')) {
        if (t === 'Me' && !me) me = {x: r.x + r.width/2, y: r.y + r.height/2};
        if (t === 'Settings' && !set) set = {x: r.x + r.width/2, y: r.y + r.height/2};
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(document);
    return {
      meSpan: me, settingsSpan: set,
      hitAtMe: me ? describeAt(me.x, me.y) : 'no Me span',
      hitAtSettings: set ? describeAt(set.x, set.y) : 'no Settings span',
    };
  })()`);
  console.log("HIT TEST:", JSON.stringify(hit, null, 1));

  // (2) wp-hover-mask state before/after hover
  const maskInfo = async (label) => {
    const m = await evalIn(s, `(() => {
      let found = null;
      (function walk(root){ for (const el of root.querySelectorAll('*')) { if ((el.className || '').toString().includes('wp-hover-mask')) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(document);
      if (!found) return 'no wp-hover-mask element';
      const r = found.getBoundingClientRect();
      const cs = getComputedStyle(found);
      return { rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], display: cs.display, opacity: cs.opacity, pointerEvents: cs.pointerEvents, visibility: cs.visibility };
    })()`);
    console.log("MASK", label, ":", JSON.stringify(m));
    return m;
  };
  await maskInfo("before hover");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 960, y: 450 }, s);
  await sleep(1500);
  await maskInfo("after hover at (960,450)");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 300, y: 700 }, s);
  await sleep(1500);
  await maskInfo("after hover at (300,700)");
  // what is at (960,450)?
  const hitWall = await evalIn(s, `(() => {
    const el = document.elementFromPoint(960, 450);
    if (!el) return 'nothing';
    const chain = [];
    let p = el, hops = 0;
    while (p && hops < 5) { chain.push(p.tagName.toLowerCase() + '.' + (p.className || '').toString().slice(0, 30)); p = p.parentElement; hops++; }
    return chain.join(' < ');
  })()`);
  console.log("HIT at (960,450):", hitWall);

  // (3) lift fix: position:fixed at CURRENT x + z-index 9999, then re-test
  const lifted = await evalIn(s, `(() => {
    const host = document.querySelector('side-profile');
    if (!host) return 'no host';
    const r = host.getBoundingClientRect();
    host.style.position = 'fixed';
    host.style.left = Math.round(r.x) + 'px';
    host.style.top = '0px';
    host.style.zIndex = '9999';
    const r2 = host.getBoundingClientRect();
    return { before: [Math.round(r.x), Math.round(r.width)], after: [Math.round(r2.x), Math.round(r2.width)] };
  })()`);
  console.log("LIFTED:", JSON.stringify(lifted));
  await sleep(800);
  const hit2 = await evalIn(s, `(() => {
    function describeAt(x, y) {
      const el = document.elementFromPoint(x, y);
      if (!el) return 'nothing';
      return el.tagName.toLowerCase() + '.' + (el.className || '').toString().slice(0, 30) + ' txt=' + JSON.stringify((el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 20));
    }
    let me = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const t = (el.innerText || '').trim();
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && el.tagName === 'SPAN' && t === 'Me' && !me) me = {x: r.x + r.width/2, y: r.y + r.height/2};
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(document);
    return { meSpan: me, hitAtMe: me ? describeAt(me.x, me.y) : 'no Me span' };
  })()`);
  console.log("HIT TEST AFTER LIFT:", JSON.stringify(hit2));
  if (hit2.meSpan) {
    await clickAt(s, hit2.meSpan.x, hit2.meSpan.y);
    await sleep(1800);
    const userCount = await evalIn(s, `(() => {
      let host = null;
      (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'USER-PROFILE') { host = el; return; } if (el.shadowRoot) walk(el.shadowRoot); if (host) return; } })(document);
      if (!host) return 'no user-profile host';
      let n = 0;
      (function walk(root){ for (const el of root.querySelectorAll('*')) { const b = el.getBoundingClientRect(); if (b.width > 0 && b.height > 0 && (el.innerText || '').trim()) n++; if (el.shadowRoot) walk(el.shadowRoot); } })(host.shadowRoot || host);
      return n;
    })()`);
    console.log("USER-PROFILE visible text elements after Me click (post-lift):", userCount);
  }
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
