#!/usr/bin/env node
/**
 * probe-panel5.mjs — why CDP clicks miss the side-panel nav.
 * (1) elementsFromPoint stack at the Me span center;
 * (2) pointer-events along the span's ancestor chain;
 * (3) does span.click() (JS) switch the tab? does USER-PROFILE gain content?
 * (4) wallpaper entry points: wp-hover-mask parent chain, the
 *     wph-mask-button rect, any /wallpaper/i labelled control.
 * Usage: node probe-panel5.mjs <extension-dir> <profile-dir> <port>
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
    if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 500) };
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

  // ---- register ----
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

  // ---- newtab, open panel ----
  s = await openPage("newtab/index.html");
  await sleep(9000);
  await clickEl(s, `el.tagName === 'IMG' && (el.className || '').toString().includes('btn-setting')`, "settings gear");
  await sleep(2500);

  // (1)+(2) elementsFromPoint stack + pointer-events chain for the Me span
  const stack = await evalIn(s, `(() => {
    let span = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const t = (el.innerText || '').trim();
      const r = el.getBoundingClientRect();
      if (!span && el.tagName === 'SPAN' && t === 'Me' && r.width > 0 && r.height > 0) span = el;
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(document);
    if (!span) return 'no Me span';
    const r = span.getBoundingClientRect();
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const els = document.elementsFromPoint(cx, cy).slice(0, 8).map((e) => {
      const root = e.getRootNode();
      return e.tagName.toLowerCase() + '.' + (e.className || '').toString().slice(0, 25) + ' txt=' + JSON.stringify((e.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 15)) + (root instanceof ShadowRoot ? ' [shadow-of:' + root.host.tagName.toLowerCase() + ']' : '');
    });
    const pe = [];
    let p = span, hops = 0;
    while (p && hops < 7) {
      pe.push(p.tagName.toLowerCase() + '.' + (p.className || '').toString().slice(0, 25) + ' pe=' + getComputedStyle(p).pointerEvents + ' vis=' + getComputedStyle(p).visibility + ' op=' + getComputedStyle(p).opacity);
      p = p.parentElement; hops++;
      if (!p) { const root = span.getRootNode(); if (root instanceof ShadowRoot) { pe.push('SHADOW-HOST:' + root.host.tagName.toLowerCase() + ' pe=' + getComputedStyle(root.host).pointerEvents); } break; }
    }
    const root = span.getRootNode();
    return { spanRect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], center: [Math.round(cx), Math.round(cy)], inShadowOf: root instanceof ShadowRoot ? root.host.tagName : 'document', elementsFromPoint: els, pointerEventsChain: pe };
  })()`);
  console.log("STACK AT ME SPAN:", JSON.stringify(stack, null, 1));

  // (3) JS .click() on the Me span — does the tab switch?
  const jsClick = await evalIn(s, `(() => {
    let span = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const t = (el.innerText || '').trim();
      const r = el.getBoundingClientRect();
      if (!span && el.tagName === 'SPAN' && t === 'Me' && r.width > 0 && r.height > 0) span = el;
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(document);
    if (!span) return 'no Me span';
    span.click();
    return 'clicked via JS';
  })()`);
  console.log("JS CLICK:", jsClick);
  await sleep(1800);
  const userAfterJs = await evalIn(s, `(() => {
    let host = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'USER-PROFILE') { host = el; return; } if (el.shadowRoot) walk(el.shadowRoot); if (host) return; } })(document);
    if (!host) return 'no user-profile host';
    const out = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.height > 0) { const t = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 25); if (t) out.push(el.tagName.toLowerCase() + ':' + t); }
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(host.shadowRoot || host);
    return out.slice(0, 15).join(' | ') || '(empty)';
  })()`);
  console.log("USER-PROFILE after JS Me click:", userAfterJs);

  // (4) wallpaper entry points
  const wp = await evalIn(s, `(() => {
    const out = {};
    // the mask and its button, with parent chain
    let mask = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if ((el.className || '').toString().includes('wp-hover-mask')) { mask = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (mask) break; } })(document);
    if (mask) {
      const chain = [];
      let p = mask, hops = 0;
      while (p && hops < 6) { const b = p.getBoundingClientRect(); chain.push(p.tagName.toLowerCase() + '.' + (p.className || '').toString().slice(0, 30) + ' rect=' + Math.round(b.x) + ',' + Math.round(b.y) + ',' + Math.round(b.width) + 'x' + Math.round(b.height)); p = p.parentElement; hops++; }
      out.maskChain = chain;
      const btn = mask.querySelector('input.wph-mask-button');
      if (btn) { const b = btn.getBoundingClientRect(); out.maskButton = { rect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)], value: btn.value }; }
    } else out.maskChain = 'no mask element';
    // any element whose text/value mentions wallpaper (change wallpaper)
    const hits = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const t = ((el.innerText || '') + ' ' + (el.value || '') + ' ' + (el.placeholder || '')).trim();
      if (/wallpaper/i.test(t) && t.length < 60) { const b = el.getBoundingClientRect(); if (b.width > 0 && b.height > 0) hits.push(el.tagName.toLowerCase() + '.' + (el.className || '').toString().slice(0, 30) + ' txt=' + JSON.stringify(t.slice(0, 40)) + ' rect=' + Math.round(b.x) + ',' + Math.round(b.y)); }
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(document);
    out.wallpaperTextHits = hits.slice(0, 10);
    return out;
  })()`);
  console.log("WALLPAPER:", JSON.stringify(wp, null, 1));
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
