#!/usr/bin/env node
/**
 * probe-panel7.mjs — where do the Me entries and the logout button live?
 * Logged in, Me tab open (div.item JS click), then:
 * (1) full SIDE-USER subtree (no line cap) with rects;
 * (2) find "To-dos" / "Notes" / "Log out" anywhere: rect, chain, and the
 *     nearest scrollable ancestor (scrollTop/scrollHeight/clientHeight);
 * (3) wallpaper: open Settings, JS-click the mask button, report the
 *     modal-wallpaper-default show attribute/property + rect.
 * Usage: node probe-panel7.mjs <extension-dir> <profile-dir> <port>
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

  // ---- newtab, open panel, switch to Settings via div.item JS click ----
  s = await openPage("newtab/index.html");
  await sleep(9000);
  await clickEl(s, `el.tagName === 'IMG' && (el.className || '').toString().includes('btn-setting')`, "settings gear");
  await sleep(2500);
  await evalIn(s, `(() => {
    const sp = document.querySelector('side-profile');
    const items = sp.shadowRoot.querySelectorAll('div.item');
    for (const it of items) { if ((it.innerText || '').trim() === 'Settings') { it.click(); return 'Settings clicked'; } }
    return 'no Settings item';
  })()`);
  await sleep(1800);
  const wpResult = await evalIn(s, `(() => {
    const sp = document.querySelector('side-profile');
    const setting = sp.shadowRoot.querySelector('side-setting');
    if (!setting) return 'no side-setting';
    let btn = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && (el.className || '').toString().includes('wph-mask-button')) { btn = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (btn) break; } })(setting.shadowRoot || setting);
    if (!btn) return 'no mask button in side-setting';
    const b = btn.getBoundingClientRect();
    btn.click();
    return { clicked: true, btnRect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] };
  })()`);
  console.log("WALLPAPER BUTTON CLICK:", JSON.stringify(wpResult));
  await sleep(3000);

  // ---- portal hunt: where does the wallpaper modal content actually live? ----
  const hunt = await evalIn(s, `(() => {
    const out = { wallpaperDefault: [], wallpaperEls: [], modalHosts: [], portalDests: [] };
    function chainOf(el) {
      const out2 = [];
      let p = el, hops = 0;
      while (p && hops < 6) {
        out2.push(p.tagName.toLowerCase() + '.' + (p.className || '').toString().slice(0, 25));
        p = p.parentElement; hops++;
        if (!p) { const root = el.getRootNode(); if (root instanceof ShadowRoot) out2.push('SHADOW-HOST:' + root.host.tagName.toLowerCase()); break; }
      }
      return out2.join(' < ');
    }
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const tag = el.tagName;
      const cls = (el.className || '').toString();
      const r = el.getBoundingClientRect();
      if (tag === 'WALLPAPER-DEFAULT') {
        const shadowKids = el.shadowRoot ? [...el.shadowRoot.querySelectorAll('*')].slice(0, 12).map((k) => k.tagName.toLowerCase() + '.' + (k.className || '').toString().slice(0, 30) + ' rect=' + Math.round(k.getBoundingClientRect().width) + 'x' + Math.round(k.getBoundingClientRect().height) + ' txt=' + (k.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 25)) : null;
        out.wallpaperDefault.push({ rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], openAttr: el.getAttribute('open'), openProp: el.open, chain: chainOf(el), shadowKids });
      }
      if (tag === 'MODAL-WALLPAPER-DEFAULT') {
        out.modalHosts.push({ rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], showProp: el.show, chain: chainOf(el) });
      }
      if (/wallpaper/i.test(cls) && (el.tagName === 'IMG' || (el.style && el.style.backgroundImage) || /item|thumb|card/.test(cls))) {
        out.wallpaperEls.push({ tag: tag.toLowerCase(), cls: cls.slice(0, 40), rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], bg: (el.style && el.style.backgroundImage || '').slice(0, 60), src: (el.src || '').slice(0, 60), txt: (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 20) });
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(document);
    for (const el of document.querySelectorAll('[id*="modal-wallpaper"], [id*="portal"]')) {
      out.portalDests.push({ tag: el.tagName.toLowerCase(), id: el.id, cls: (el.className || '').toString().slice(0, 30), kids: el.children.length, txt: (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 60) });
    }
    out.wallpaperEls = out.wallpaperEls.slice(0, 15);
    return out;
  })()`);
  console.log("PORTAL HUNT:", JSON.stringify(hunt, null, 1));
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

