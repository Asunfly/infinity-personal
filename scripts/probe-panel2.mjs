#!/usr/bin/env node
/**
 * probe-panel2.mjs — one-off diagnostic for the regression driver fix.
 * Reuses the logged-in profile from the last regression run.
 * Usage: node probe-panel2.mjs <extension-dir> <profile-dir> <port> <width>
 * Answers: (1) does a wider window (1920) bring the side panel in view?
 * (2) where do the tab contents (To-dos / Notes / Wallpapers library /
 * logout) actually live in the DOM? (3) what positions the side-profile host?
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";

const CHROME = process.env.CHROME || "/opt/meta-chromium/chrome";
const [extDir, profileDir, portStr, widthStr] = process.argv.slice(2);
const port = parseInt(portStr, 10);
const width = parseInt(widthStr, 10) || 1440;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) { const r = await fetch(url); return r.json(); }

const policyFile = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policySha = createHash("sha256").update(fs.readFileSync(policyFile)).digest("hex");

function launch() {
  const args = [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
    `--window-size=${width},900`, `--load-extension=${extDir}`,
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
  console.log("extension id:", extId, "| window width:", width);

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
  const clickAt = async (s, x, y) => {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, s);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, s);
  };

  const { result } = await send("Target.createTarget", { url: `chrome-extension://${extId}/newtab/index.html` });
  const att = await send("Target.attachToTarget", { targetId: result.targetId, flatten: true });
  const s = att.result.sessionId;
  await send("Runtime.enable", {}, s);
  await sleep(9000);
  const loggedIn = await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return false; const j = JSON.parse(v); return !!j.token; })()`);
  console.log("logged in:", loggedIn);

  // click the gear
  const gear = await evalIn(s, `(() => {
    let found = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'IMG' && (el.className || '').toString().includes('btn-setting')) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(document);
    if (!found) return null;
    const r = found.getBoundingClientRect();
    return {x: r.x + r.width/2, y: r.y + r.height/2};
  })()`);
  console.log("gear at:", JSON.stringify(gear));
  if (gear) await clickAt(s, gear.x, gear.y);
  await sleep(2500);

  // (1) all side-profile hosts: rect, computed style, ancestor chain
  const hosts = await evalIn(s, `(() => {
    const hosts = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'SIDE-PROFILE') hosts.push(el); if (el.shadowRoot) walk(el.shadowRoot); } })(document);
    return hosts.map(h => {
      const r = h.getBoundingClientRect();
      const cs = getComputedStyle(h);
      const root = h.getRootNode();
      const chain = [];
      let p = h.parentElement, hops = 0;
      while (p && hops < 6) {
        const pr = p.getBoundingClientRect(); const pcs = getComputedStyle(p);
        chain.push(p.tagName.toLowerCase() + '.' + (p.className || '').toString().slice(0, 30) + ' pos=' + pcs.position + ' transform=' + String(pcs.transform).slice(0, 40) + ' rect=' + Math.round(pr.x) + ',' + Math.round(pr.y) + ',' + Math.round(pr.width) + 'x' + Math.round(pr.height));
        p = p.parentElement; hops++;
        if (!p && root instanceof ShadowRoot) { chain.push('SHADOW-HOST:' + root.host.tagName + '.' + (root.host.className || '').toString().slice(0, 30)); break; }
      }
      return { rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], pos: cs.position, transform: String(cs.transform).slice(0, 60), left: cs.left, right: cs.right, top: cs.top, inShadow: root instanceof ShadowRoot, chain };
    });
  })()`);
  console.log("SIDE-PROFILE HOSTS:", JSON.stringify(hosts, null, 1));

  // (2) where do the tab contents live? exact-text + logout-regex search
  const found = await evalIn(s, `(() => {
    function chainOf(el) {
      const out = [];
      let p = el, hops = 0;
      while (p && hops < 6) {
        out.push(p.tagName.toLowerCase() + '.' + (p.className || '').toString().slice(0, 35));
        p = p.parentElement; hops++;
        if (!p) { const root = el.getRootNode(); if (root instanceof ShadowRoot) { out.push('SHADOW-HOST:' + root.host.tagName.toLowerCase() + '.' + (root.host.className || '').toString().slice(0, 35)); } break; }
      }
      return out.join(' < ');
    }
    function inSideProfile(el) {
      let p = el;
      while (p) { if (p.tagName === 'SIDE-PROFILE') return true; p = p.parentElement || (p.getRootNode() instanceof ShadowRoot ? p.getRootNode().host : null); }
      return false;
    }
    const targets = ['To-dos', 'Notes', 'Wallpapers library'];
    const out = {};
    for (const t of targets) {
      const hits = [];
      (function walk(root){ for (const el of root.querySelectorAll('*')) {
        const txt = (el.innerText || '').trim();
        if (txt === t) {
          const r = el.getBoundingClientRect();
          hits.push({ tag: el.tagName.toLowerCase(), cls: (el.className || '').toString().slice(0, 40), rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], inSideProfile: inSideProfile(el), chain: chainOf(el) });
        }
        if (el.shadowRoot) walk(el.shadowRoot);
      } })(document);
      out[t] = hits.slice(0, 4);
    }
    // logout candidates (any case)
    const lo = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const txt = (el.innerText || '').trim();
      if (/log\\s*out|sign\\s*out|logout/i.test(txt) && txt.length < 30) {
        const r = el.getBoundingClientRect();
        lo.push({ tag: el.tagName.toLowerCase(), cls: (el.className || '').toString().slice(0, 40), txt, rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], inSideProfile: inSideProfile(el), chain: chainOf(el) });
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(document);
    out['LOGOUT?'] = lo.slice(0, 6);
    return out;
  })()`);
  console.log("CONTENT LOCATIONS:", JSON.stringify(found, null, 1));

  // (3) if the panel is still off-view, try transform compensation on the host
  const after = await evalIn(s, `(() => {
    const host = document.querySelector('side-profile');
    if (!host) return 'no host';
    const r = host.getBoundingClientRect();
    const targetX = ${width} - r.width;
    host.style.transform = 'translateX(' + (targetX - r.x) + 'px)';
    const r2 = host.getBoundingClientRect();
    return { before: [Math.round(r.x), Math.round(r.width)], targetX: Math.round(targetX), after: [Math.round(r2.x), Math.round(r2.y), Math.round(r2.width), Math.round(r2.height)] };
  })()`);
  console.log("TRANSFORM COMPENSATION:", JSON.stringify(after));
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
