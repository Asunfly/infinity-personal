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

  // ---- newtab, open todos panel, debug typing + Enter ----
  s = await openPage("newtab/index.html");
  await sleep(9000);
  // helper: find an element by predicate across shadow DOM, return a handle-ish descriptor
  const findEl = async (predicateJs) => evalIn(s, `(() => {
    let found = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (${predicateJs}) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(document);
    return found ? { tag: found.tagName, cls: (found.className || '').toString().slice(0, 40) } : null;
  })()`);
  const clickHomeIcon = async (name) => {
    const r = await evalIn(s, `(() => {
      let best = null, bestArea = Infinity;
      (function walk(root){ for (const el of root.querySelectorAll('*')) {
        if (el.tagName === 'DIV' && (el.className || '').toString().includes('icon-item')) {
          const t = (el.innerText || '').trim();
          const b = el.getBoundingClientRect();
          if (b.width > 0 && b.height > 0 && (t === ${JSON.stringify(name)} || t.startsWith(${JSON.stringify(name)} + ' ') || t.startsWith(${JSON.stringify(name)} + '\\n'))) {
            const area = b.width * b.height;
            if (area < bestArea) { best = {x: b.x + b.width/2, y: b.y + b.height/2, area}; bestArea = area; }
          }
        }
        if (el.shadowRoot) walk(el.shadowRoot);
      } })(document);
      return best;
    })()`);
    if (!r) { console.log("  home icon not found:", name); return false; }
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x, y: r.y, button: "left", clickCount: 1 }, s);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x, y: r.y, button: "left", clickCount: 1 }, s);
    return true;
  };
  const typeReal = async (text) => {
    for (const ch of text) {
      const code = ch === " " ? "Space" : "Key" + ch.toUpperCase();
      const vk = ch.charCodeAt(0);
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code, text: ch, windowsVirtualKeyCode: vk }, s);
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code, windowsVirtualKeyCode: vk }, s);
    }
  };
  const keyEnter = async () => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, s);
    await send("Input.dispatchKeyEvent", { type: "char", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 }, s);
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, s);
  };
  const focusState = async () => evalIn(s, `(() => {
    const a = document.activeElement;
    return a ? { tag: a.tagName, cls: (a.className || '').toString().slice(0, 40), name: a.name || '', value: (a.value || '').slice(0, 40), inShadow: a.getRootNode() instanceof ShadowRoot ? a.getRootNode().host.tagName : null } : null;
  })()`);

  // ---- TODO ----
  console.log("todo icon:", await clickHomeIcon("To-dos"));
  await sleep(2000);
  const todoFocus = await evalIn(s, `(() => {
    const host = document.querySelector('side-todos');
    if (!host) return 'no side-todos';
    let input = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && (el.className || '').toString().includes('side-todos-input')) { input = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (input) break; } })(host.shadowRoot || host);
    if (!input) return 'no todo input';
    input.focus(); input.click();
    return { focused: true, rect: (() => { const b = input.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; })() };
  })()`);
  console.log("TODO FOCUS:", JSON.stringify(todoFocus));
  console.log("TODO activeElement after focus:", JSON.stringify(await focusState()));
  await typeReal("regression todo");
  await sleep(500);
  console.log("TODO input value after typeReal:", JSON.stringify(await evalIn(s, `(() => {
    const host = document.querySelector('side-todos');
    let input = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && (el.className || '').toString().includes('side-todos-input')) { input = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (input) break; } })(host.shadowRoot || host);
    return input ? input.value : 'no input';
  })()`)));
  console.log("TODO activeElement after typing:", JSON.stringify(await focusState()));
  await keyEnter();
  await sleep(1500);
  console.log("TODO items after Enter:", JSON.stringify(await evalIn(s, `(() => {
    const host = document.querySelector('side-todos');
    const items = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if ((el.className || '').toString().includes('side-todos-item-text')) items.push((el.innerText || '').trim().slice(0, 40)); if (el.shadowRoot) walk(el.shadowRoot); } })(host.shadowRoot || host);
    return items;
  })()`)));
  // try insertText as a control, then Enter via a real dispatched keypress event
  console.log("TODO control: insertText + native keypress dispatch");
  await evalIn(s, `(() => {
    const host = document.querySelector('side-todos');
    let input = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && (el.className || '').toString().includes('side-todos-input')) { input = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (input) break; } })(host.shadowRoot || host);
    if (input) { input.focus(); }
    return !!input;
  })()`);
  await send("Input.insertText", { text: "control todo" }, s);
  await sleep(300);
  console.log("TODO input value after insertText:", JSON.stringify(await evalIn(s, `(() => {
    const host = document.querySelector('side-todos');
    let input = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && (el.className || '').toString().includes('side-todos-input')) { input = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (input) break; } })(host.shadowRoot || host);
    return input ? input.value : 'no input';
  })()`)));
  // dispatch a native keypress event directly on the input (bypasses CDP key synthesis)
  console.log("TODO native keypress dispatch result:", JSON.stringify(await evalIn(s, `(() => {
    const host = document.querySelector('side-todos');
    let input = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && (el.className || '').toString().includes('side-todos-input')) { input = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (input) break; } })(host.shadowRoot || host);
    if (!input) return 'no input';
    const ev = new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true });
    input.dispatchEvent(ev);
    return 'dispatched';
  })()`)));
  await sleep(1500);
  console.log("TODO items after native keypress:", JSON.stringify(await evalIn(s, `(() => {
    const host = document.querySelector('side-todos');
    const items = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if ((el.className || '').toString().includes('side-todos-item-text')) items.push((el.innerText || '').trim().slice(0, 40)); if (el.shadowRoot) walk(el.shadowRoot); } })(host.shadowRoot || host);
    return items;
  })()`)));

  // ---- NOTES ----
  await evalIn(s, `(() => {
    let mask = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      if (el.tagName === 'I-SIDE2' && el.shadowRoot) { const m = el.shadowRoot.querySelector('div.mask'); if (m) { const b = m.getBoundingClientRect(); if (b.width > 0) mask = m; } }
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(document);
    if (mask) mask.click();
    return !!mask;
  })()`);
  await sleep(1200);
  console.log("notes icon:", await clickHomeIcon("Notes"));
  await sleep(2000);
  const noteFocus = await evalIn(s, `(() => {
    const host = document.querySelector('side-notes');
    if (!host) return 'no side-notes';
    let input = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && el.name === 'title') { input = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (input) break; } })(host.shadowRoot || host);
    if (!input) return 'no title input';
    input.focus(); input.click();
    return { focused: true };
  })()`);
  console.log("NOTE FOCUS:", JSON.stringify(noteFocus));
  console.log("NOTE activeElement after focus:", JSON.stringify(await focusState()));
  await typeReal("regression note");
  await sleep(500);
  console.log("NOTE title value after typeReal:", JSON.stringify(await evalIn(s, `(() => {
    const host = document.querySelector('side-notes');
    let input = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && el.name === 'title') { input = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (input) break; } })(host.shadowRoot || host);
    return input ? input.value : 'no input';
  })()`)));
  console.log("NOTE list titles after title typing:", JSON.stringify(await evalIn(s, `(() => {
    const host = document.querySelector('side-notes');
    const out = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'H3' && (el.className || '').toString().includes('title')) out.push((el.innerText || '').trim()); if (el.shadowRoot) walk(el.shadowRoot); } })(host.shadowRoot || host);
    return out;
  })()`)));
  const edFocus = await evalIn(s, `(() => {
    const host = document.querySelector('side-notes');
    let ed = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.getAttribute && el.getAttribute('contenteditable') === 'true') { ed = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (ed) break; } })(host.shadowRoot || host);
    if (!ed) return 'no editor';
    ed.focus(); ed.click();
    return { focused: true };
  })()`);
  console.log("NOTE EDITOR FOCUS:", JSON.stringify(edFocus));
  console.log("NOTE activeElement after editor focus:", JSON.stringify(await focusState()));
  await typeReal("regression note body");
  await sleep(800);
  console.log("NOTE editor text after typeReal:", JSON.stringify(await evalIn(s, `(() => {
    const host = document.querySelector('side-notes');
    let ed = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.getAttribute && el.getAttribute('contenteditable') === 'true') { ed = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (ed) break; } })(host.shadowRoot || host);
    return ed ? (ed.innerText || '').slice(0, 80) : 'no editor';
  })()`)));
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


