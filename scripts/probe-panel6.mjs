#!/usr/bin/env node
/**
 * probe-panel6.mjs — ground truth for the tab switch.
 * (1) count side-profile hosts + Me spans; read side-profile.tabsActive and
 *     which of side-icons / side-user / side-setting is hidden;
 * (2) JS-click the Me div.item (the element carrying @click), re-read the
 *     state, and dump SIDE-USER visible text;
 * (3) if Me opens, JS-click the To-dos entry, dump SIDE-TODOS, and drive a
 *     todo add via the real input (type + Enter) to prove the flow works.
 * Usage: node probe-panel6.mjs <extension-dir> <profile-dir> <port>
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

  const tabState = async (label) => {
    const st = await evalIn(s, `(() => {
      const hosts = [];
      (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'SIDE-PROFILE') hosts.push(el); if (el.shadowRoot) walk(el.shadowRoot); } })(document);
      const meSpans = [];
      (function walk(root){ for (const el of root.querySelectorAll('*')) {
        if (el.tagName === 'SPAN' && (el.innerText || '').trim() === 'Me') { const r = el.getBoundingClientRect(); meSpans.push([Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]); }
        if (el.shadowRoot) walk(el.shadowRoot);
      } })(document);
      const sp = hosts[0];
      let tabs = null;
      if (sp && sp.shadowRoot) {
        const icons = sp.shadowRoot.querySelector('side-icons');
        const user = sp.shadowRoot.querySelector('side-user');
        const setting = sp.shadowRoot.querySelector('side-setting');
        tabs = { tabsActive: sp.tabsActive, iconsHidden: icons ? icons.hasAttribute('hidden') : 'no-el', userHidden: user ? user.hasAttribute('hidden') : 'no-el', settingHidden: setting ? setting.hasAttribute('hidden') : 'no-el' };
      }
      return { hosts: hosts.length, meSpans, tabs };
    })()`);
    console.log("TAB STATE", label, ":", JSON.stringify(st));
    return st;
  };
  await tabState("after gear");

  // JS-click the Me div.item (the element with @click)
  const clicked = await evalIn(s, `(() => {
    const sp = document.querySelector('side-profile');
    if (!sp || !sp.shadowRoot) return 'no side-profile';
    const items = sp.shadowRoot.querySelectorAll('div.item');
    for (const it of items) {
      if ((it.innerText || '').trim() === 'Me') { it.click(); return 'clicked div.item Me'; }
    }
    return 'no Me div.item';
  })()`);
  console.log("DIV.ITEM JS CLICK:", clicked);
  await sleep(1800);
  await tabState("after div.item Me click");

  // dump SIDE-USER visible text
  const userDump = await evalIn(s, `(() => {
    const sp = document.querySelector('side-profile');
    if (!sp || !sp.shadowRoot) return 'no side-profile';
    const user = sp.shadowRoot.querySelector('side-user');
    if (!user) return 'no side-user';
    const out = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.height > 0) { const t = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 25); if (t) out.push(el.tagName.toLowerCase() + ':' + t); }
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(user.shadowRoot || user);
    return out.slice(0, 20).join(' | ') || '(empty)';
  })()`);
  console.log("SIDE-USER dump after Me click:", userDump);

  // if Me is open, click the To-dos entry (JS) and drive a todo add
  if (userDump !== '(empty)' && /To-dos/.test(userDump)) {
    const todosClicked = await evalIn(s, `(() => {
      const sp = document.querySelector('side-profile');
      const user = sp.shadowRoot.querySelector('side-user');
      let target = null;
      (function walk(root){ for (const el of root.querySelectorAll('*')) {
        if ((el.innerText || '').trim() === 'To-dos') { target = el; break; }
        if (el.shadowRoot) walk(el.shadowRoot);
        if (target) break;
      } })(user.shadowRoot || user);
      if (!target) return 'no To-dos entry';
      target.click();
      return 'clicked To-dos entry';
    })()`);
    console.log("TODOS ENTRY:", todosClicked);
    await sleep(1800);
    // find the todo input and type via real CDP events
    const inputRect = await evalIn(s, `(() => {
      let found = null;
      (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && (el.className || '').toString().includes('side-todos-input')) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(document);
      if (!found) return null;
      const r = found.getBoundingClientRect();
      return {x: r.x + r.width/2, y: r.y + r.height/2, w: r.width, h: r.height, ph: found.placeholder};
    })()`);
    console.log("TODO INPUT:", JSON.stringify(inputRect));
    if (inputRect && inputRect.w > 0) {
      await clickAt(s, inputRect.x, inputRect.y);
      await typeText(s, "probe todo");
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, s);
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, s);
      await sleep(1500);
      const hasTodo = await evalIn(s, `(() => document.body.innerText.includes('probe todo'))()`);
      console.log("TODO VISIBLE AFTER ADD:", hasTodo);
    }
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
