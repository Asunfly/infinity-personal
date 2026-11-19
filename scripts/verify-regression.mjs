#!/usr/bin/env node
/**
 * verify-regression.mjs — drive the major user flows on the clean extension
 * with REAL mouse/keyboard events and report PASS/FAIL per flow, with the
 * console exceptions and failed network requests seen during each flow.
 * Usage: node verify-regression.mjs <extension-dir> <profile-dir> <port>
 * Exit code 0 only when every flow passes.
 *
 * Notes from probing the UI (2026-11-13):
 * - The app renders in English under headless Chrome (en-US locale):
 *   search placeholder is "Enter search", side nav is "Add / Me / Settings".
 * - The side panels are hidden until opened via the gear (img.btn-setting,
 *   top-right). The topbar is collapsed (height 0) until its trigger.
 * - Sync requests go through the service worker (slave bridge), so they do
 *   NOT appear in a page session's network log — the sync flow is checked
 *   against the backend access log instead.
 * - A flow that cannot find its UI element FAILS with "not found" (it does
 *   not abort the run); the summary at the end is the verdict.
 * - 2026-11-14 driver fix (round 3): CDP coordinate clicks cannot reach
 *   elements inside the i-side2 sliding panels (their .content is
 *   transformed; elementsFromPoint at a nav span's centre returns the
 *   side-profile host). Panel controls are therefore driven with JS
 *   .click()/.focus() on the element itself — the app's own handlers run,
 *   and typing stays real CDP keyboard events into the focused input.
 *   Tab switches click the nav div.item (Lit's @click target), Me entries
 *   live in SIDE-USER, the logout button in USER-PROFILE, the wallpaper
 *   picker opens from the Settings tab's wallpaper card.
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const CHROME = process.env.CHROME || "/opt/meta-chromium/chrome";
const [extDir, profileDir, portStr] = process.argv.slice(2);
const port = parseInt(portStr, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) { const r = await fetch(url); return r.json(); }
const ACCESS_LOG = fileURLToPath(new URL("../backend/data/access.log", import.meta.url));
const BACKEND_DB = fileURLToPath(new URL("../backend/data/backend.db", import.meta.url));
const countSyncInLog = () => {
  try { return fs.readFileSync(ACCESS_LOG, "utf8").split("\n").filter((l) => l.includes("/v2/sync/")).length; }
  catch (e) { return -1; }
};
// Backup loop check (2026-11-16): counting sync lines alone is a false
// positive — the auto-backup used to "call" sync while every /oss-upload
// was rejected with 403 (the /sync/token url was a download URL, not the
// storage key the client posts as the upload key). So verify the upload
// actually succeeded (200) and /sync/done ran, and that no new 403 appeared.
const countBackupOkInLog = () => {
  try {
    const lines = fs.readFileSync(ACCESS_LOG, "utf8").split("\n");
    return {
      upOk: lines.filter((l) => l.includes("POST /oss-upload -> 200")).length,
      doneOk: lines.filter((l) => l.includes("POST /v2/sync/done -> 200")).length,
      upFail: lines.filter((l) => l.includes("POST /oss-upload -> 403")).length,
    };
  } catch (e) { return { upOk: -1, doneOk: -1, upFail: -1 }; }
};

const policyFile = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policySha = fs.existsSync(policyFile)
  ? createHash("sha256").update(fs.readFileSync(policyFile)).digest("hex")
  : null;
const EMAIL = `reg${Date.now()}@example.com`;
const PASSWORD = "Test1234";
const results = [];
function report(flow, pass, detail = "") {
  results.push({ flow, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${flow}${detail ? " — " + detail : ""}`);
}

const WIN_W = 1920; // window width: the side panel docks in view at 1920
function launch() {
  const args = [
    "--headless", "--no-sandbox", "--disable-gpu", "--no-first-run",
    "--lang=en-US", "--accept-lang=en-US",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
    `--window-size=${WIN_W},900`, `--load-extension=${extDir}`,
    ...(policySha ? [
      `--hatch-webgl-allowed-domains-file=${policyFile}`,
      `--hatch-webgl-allowed-domains-sha256=${policySha}`,
    ] : []),
    "--ignore-certificate-errors",
  ];
  const env = { ...process.env };
  delete env.http_proxy; delete env.HTTP_PROXY;
  delete env.https_proxy; delete env.HTTPS_PROXY;
  delete env.all_proxy; delete env.ALL_PROXY;
  env.NO_PROXY = "127.0.0.1,localhost";
  env.no_proxy = "127.0.0.1,localhost";
  // On macOS, launching the Chrome for Testing app activates it and brings
  // any existing Chrome for Testing window to the front. Launch hidden and
  // in the background instead so a test run never disturbs the user.
  const appBundle = CHROME.includes(".app/")
    ? CHROME.slice(0, CHROME.indexOf(".app/") + 4)
    : null;
  if (process.platform === "darwin" && appBundle) {
    execFileSync("/usr/bin/open", ["-gj", "-na", appBundle, "--args", ...args], { env });
    return null;
  }
  return spawn(CHROME, args, { env, stdio: ["ignore", "pipe", "pipe"] });
}

fs.rmSync(profileDir, { recursive: true, force: true });
const syncBefore = countSyncInLog();
const backupBefore = countBackupOkInLog();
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
  console.log("extension id:", extId, "| test email:", EMAIL, "| sync log lines before:", syncBefore);

  const version = await getJson(`http://127.0.0.1:${port}/json/version`);
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0;
  const pending = new Map();
  const events = [];
  const failedReqs = [];
  const reqUrls = {};
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) {
      events.push(m);
      if (m.method === "Network.loadingFailed") failedReqs.push(m.params);
      if (m.method === "Network.requestWillBeSent") reqUrls[m.params.requestId] = m.params.request.url;
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const evalIn = async (sessionId, expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 400) };
    return r.result?.result?.value;
  };
  const mark = () => ({ ev: events.length, fr: failedReqs.length });
  const errsSince = (m) => events.slice(m.ev).filter((e) => e.method === "Runtime.exceptionThrown").length;
  const failedSince = (m) => failedReqs.slice(m.fr);

  // ---- shared DOM helpers (pierce shadow DOM) ----
  // Finder for a custom-element host by tag name (document level, possibly
  // inside a shadow root): prefer one that is actually rendered.
  const hostJsFor = (tag) => `(function(){let hosts=[];(function walk(root){for(const el of root.querySelectorAll('*')){if(el.tagName==='${tag}')hosts.push(el);if(el.shadowRoot)walk(el.shadowRoot);}})(document);return hosts.find(h=>h.getBoundingClientRect().width>0)||hosts[0]||null;})()`;
  const mk = (s) => ({
    rectOf: async (predicateJs) => evalIn(s, `(() => {
      let found = null;
      (function walk(root){ for (const el of root.querySelectorAll('*')) { if (${predicateJs}) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(document);
      if (!found) return null;
      const r = found.getBoundingClientRect();
      return {x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, vis: r.width > 0 && r.height > 0};
    })()`),
    clickAt: async (x, y) => {
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, s);
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, s);
    },
    clickEl: async (predicateJs, label) => {
      const r = await mk(s).rectOf(predicateJs);
      if (!r || !r.vis) { console.log("  target not found/invisible:", label); return false; }
      await mk(s).clickAt(r.x, r.y);
      return true;
    },
    typeText: async (text) => { await send("Input.insertText", { text }, s); },
    // Read the CURRENT graphic captcha code from the backend DB, keyed by
    // the captcha_token cookie this page holds. A machine cannot read the
    // digits off the PNG the way a person does, so the driver reads the
    // stored code instead — the server-side verification is still fully
    // exercised (wrong/expired/used codes are rejected with 3021), and no
    // debug endpoint leaks the code. Falls back to the most recent unused
    // captcha minted in the last 2 minutes if the cookie is not visible.
    captchaCode: async () => {
      const readCode = (token) => {
        try {
          const db = new DatabaseSync(BACKEND_DB, { readOnly: true });
          const row = db.prepare("SELECT code FROM captchas WHERE token = ?").get(token);
          db.close();
          return row ? row.code : null;
        } catch (e) { return null; }
      };
      try {
        const r = await send("Network.getCookies", { urls: ["http://127.0.0.1:17841/"] }, s);
        const cookies = r.result?.cookies || r.result?.result?.cookies || [];
        const c = cookies.find((x) => x.name === "captcha_token");
        if (c) {
          const code = readCode(c.value);
          if (code) return code;
          console.log("  captcha cookie present but no DB row for its token");
        } else {
          console.log("  no captcha_token cookie visible to CDP");
        }
      } catch (e) { console.log("  Network.getCookies failed:", e.message); }
      try {
        const db = new DatabaseSync(BACKEND_DB, { readOnly: true });
        const row = db.prepare("SELECT code FROM captchas WHERE used = 0 AND created_at > ? ORDER BY created_at DESC LIMIT 1").get(Date.now() - 120000);
        db.close();
        if (row) { console.log("  captcha code via latest-row fallback"); return row.code; }
      } catch (e) { /* fall through */ }
      return null;
    },
    // Real key events (keydown/keyup per char) — needed where the app listens
    // for keydown/keypress/keyup rather than plain input events: todo add
    // fires on keypress, the note title saves on keyup.
    typeReal: async (text) => {
      for (const ch of text) {
        const code = ch === " " ? "Space" : "Key" + ch.toUpperCase();
        const vk = ch.charCodeAt(0);
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code, text: ch, windowsVirtualKeyCode: vk }, s);
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code, windowsVirtualKeyCode: vk }, s);
      }
    },
    keyEnter: async () => {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, s);
      // a "char" event is what produces the keypress the todo input listens for
      await send("Input.dispatchKeyEvent", { type: "char", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 }, s);
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, s);
    },
    text: async () => evalIn(s, `(() => {
      const out = [];
      (function collect(root){ for (const n of root.childNodes){ if (n.nodeType === 3) { const t = n.textContent.trim(); if (t) out.push(t); } else if (n.nodeType === 1) { if (n.shadowRoot) collect(n.shadowRoot); else collect(n); } } })(document.body);
      return out.join(' | ').slice(0, 1500);
    })()`),
    // smallest visible element whose whole text is the keyword (nav tabs,
    // list entries). Containers have long innerText, so exact-match + smallest
    // area picks the tab/entry itself, not its panel.
    clickByText: async (keyword) => {
      const r = await evalIn(s, `(() => {
        let best = null, bestArea = Infinity;
        (function walk(root){ for (const el of root.querySelectorAll('*')) {
          const t = (el.innerText || '').trim();
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && (t === ${JSON.stringify(keyword)} || t.startsWith(${JSON.stringify(keyword)} + ' ') || t.startsWith(${JSON.stringify(keyword)} + '\\n'))) {
            const area = r.width * r.height;
            if (area < bestArea) { best = {x: r.x + r.width/2, y: r.y + r.height/2, area}; bestArea = area; }
          }
          if (el.shadowRoot) walk(el.shadowRoot);
        } })(document);
        return best;
      })()`);
      if (!r) { console.log("  text not found:", keyword); return false; }
      await mk(s).clickAt(r.x, r.y);
      return true;
    },
    visibleTexts: async () => evalIn(s, `(() => {
      const out = new Set();
      (function walk(root){ for (const el of root.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) { const t = (el.innerText || '').replace(/\\s+/g, ' ').trim(); if (t && t.length < 60) out.add(t); }
        if (el.shadowRoot) walk(el.shadowRoot);
      } })(document);
      return [...out].slice(0, 60).join(' || ');
    })()`),
    // ---- host-scoped helpers: each panel lives in its own custom element
    // (SIDE-PROFILE nav, USER-PROFILE Me tab, SIDE-TODOS / SIDE-NOTES
    // panels, MODAL-WALLPAPER-DEFAULT picker). Scope every search to the
    // right host: the same label also exists on the home page.
    hostRect: async (tag) => evalIn(s, `(() => {
      const host = ${hostJsFor(tag)};
      if (!host) return null;
      const r = host.getBoundingClientRect();
      return {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height)};
    })()`),
    sideRect: async () => mk(s).hostRect('SIDE-PROFILE'),
    // The panel docks to the right edge of the window; at 1920 wide it is
    // in view on its own. If it is ever off-view, slide it in with a
    // transform (a no-op when it is already where it belongs).
    nudgePanelIntoView: async () => evalIn(s, `(() => {
      const host = ${hostJsFor('SIDE-PROFILE')};
      if (!host) return null;
      const r = host.getBoundingClientRect();
      const targetX = ${WIN_W} - r.width;
      if (Math.abs(r.x - targetX) > 2) host.style.transform = 'translateX(' + (targetX - r.x) + 'px)';
      const r2 = host.getBoundingClientRect();
      return {x: Math.round(r2.x), y: Math.round(r2.y), w: Math.round(r2.width), h: Math.round(r2.height)};
    })()`),
    // Make sure the side panel is open AND in view: if closed, click the
    // gear and nudge; if open but off-screen, just nudge.
    ensurePanelOpen: async () => {
      const r0 = await mk(s).sideRect();
      if (!r0 || r0.w === 0) {
        await mk(s).clickEl(`el.tagName === 'IMG' && (el.className || '').toString().includes('btn-setting')`, "settings gear");
        await sleep(1500);
      }
      const r1 = await mk(s).nudgePanelIntoView();
      await sleep(800);
      return r1;
    },
    // Same smallest-area exact-text match as clickByText, but rooted at the
    // given host element's subtree.
    clickByTextInHost: async (tag, keyword) => {
      const r = await evalIn(s, `(() => {
        const host = ${hostJsFor(tag)};
        if (!host) return null;
        let best = null, bestArea = Infinity;
        (function walk(root){ for (const el of root.querySelectorAll('*')) {
          const t = (el.innerText || '').trim();
          const b = el.getBoundingClientRect();
          if (b.width > 0 && b.height > 0 && (t === ${JSON.stringify(keyword)} || t.startsWith(${JSON.stringify(keyword)} + ' ') || t.startsWith(${JSON.stringify(keyword)} + '\\n'))) {
            const area = b.width * b.height;
            if (area < bestArea) { best = {x: b.x + b.width/2, y: b.y + b.height/2, area}; bestArea = area; }
          }
          if (el.shadowRoot) walk(el.shadowRoot);
        } })(host.shadowRoot || host);
        return best;
      })()`);
      if (!r) { console.log("  text not found in " + tag + ":", keyword); return false; }
      await mk(s).clickAt(r.x, r.y);
      return true;
    },
    // ---- JS-click helpers: CDP coordinate clicks do NOT reach elements
    // inside the i-side2 sliding panels (their .content is transformed:
    // translateX/scale). document.elementsFromPoint at a nav span's centre
    // returns the side-profile host, never the span — so a coordinate click
    // lands on the host and the tab never switches. The app's own handlers
    // are fine (a JS .click() on the nav div.item flips tabsActive 0->1 and
    // renders the Me tab), so panel interactions go through .click() /
    // .focus() on the element itself, while typing stays real CDP keyboard
    // events (Input.insertText + Enter) into the focused input.
    jsClickByTextInHost: async (tag, keyword) => {
      const ok = await evalIn(s, `(() => {
        const host = ${hostJsFor(tag)};
        if (!host) return false;
        let best = null, bestArea = Infinity;
        (function walk(root){ for (const el of root.querySelectorAll('*')) {
          const t = (el.innerText || '').trim();
          const b = el.getBoundingClientRect();
          if (b.width > 0 && b.height > 0 && (t === ${JSON.stringify(keyword)} || t.startsWith(${JSON.stringify(keyword)} + ' ') || t.startsWith(${JSON.stringify(keyword)} + '\\n'))) {
            const area = b.width * b.height;
            if (area < bestArea) { best = el; bestArea = area; }
          }
          if (el.shadowRoot) walk(el.shadowRoot);
        } })(host.shadowRoot || host);
        if (!best) return false;
        best.click();
        return true;
      })()`);
      if (!ok) console.log("  JS text click not found in " + tag + ":", keyword);
      return !!ok;
    },
    jsClickElInHost: async (tag, predicateJs, label) => {
      const ok = await evalIn(s, `(() => {
        const host = ${hostJsFor(tag)};
        if (!host) return false;
        let found = null;
        (function walk(root){ for (const el of root.querySelectorAll('*')) { if (${predicateJs}) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(host.shadowRoot || host);
        if (!found) return false;
        found.click();
        return true;
      })()`);
      if (!ok) console.log("  JS element click not found in " + tag + ":", label);
      return !!ok;
    },
    // Focus an input/editor inside a host (JS .focus() + .click()), so the
    // real CDP typing that follows lands in it.
    jsFocusElInHost: async (tag, predicateJs, label) => {
      const ok = await evalIn(s, `(() => {
        const host = ${hostJsFor(tag)};
        if (!host) return false;
        let found = null;
        (function walk(root){ for (const el of root.querySelectorAll('*')) { if (${predicateJs}) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(host.shadowRoot || host);
        if (!found) return false;
        const b = found.getBoundingClientRect();
        if (b.width === 0 || b.height === 0) return false;
        found.focus();
        found.click();
        return true;
      })()`);
      if (!ok) console.log("  JS focus not found in " + tag + ":", label);
      return !!ok;
    },
    // Switch a side-panel tab by clicking its nav div.item (the element
    // carrying Lit's @click -> activeThis). The span inside it is NOT the
    // handler, and coordinate clicks never reach it (see above).
    clickNavTab: async (label) => {
      const ok = await evalIn(s, `(() => {
        const host = ${hostJsFor('SIDE-PROFILE')};
        if (!host) return false;
        let found = null;
        (function walk(root){ for (const el of root.querySelectorAll('*')) {
          if (el.tagName === 'DIV' && (el.className || '').toString().split(' ').includes('item') && (el.innerText || '').trim() === ${JSON.stringify(label)}) { found = el; return; }
          if (el.shadowRoot) walk(el.shadowRoot);
          if (found) return;
        } })(host.shadowRoot || host);
        if (!found) return false;
        found.click();
        return true;
      })()`);
      if (!ok) console.log("  nav tab not found:", label);
      return !!ok;
    },
    // Click a home-page shortcut icon (div.icon-item whose
    // section.icon-name is the label). The icon grid is a carousel with
    // several instances of each icon — pick the one inside the viewport.
    // A real CDP click (the icon lives outside any transformed panel);
    // falls back to a JS .click() if no instance is in view.
    clickHomeIcon: async (label) => {
      const r = await evalIn(s, `(() => {
        let best = null;
        (function walk(root){ for (const el of root.querySelectorAll('*')) {
          if (el.tagName === 'DIV' && (el.className || '').toString().split(' ').includes('icon-item')) {
            const name = el.querySelector('section.icon-name');
            if (name && (name.innerText || '').trim() === ${JSON.stringify(label)}) {
              const b = el.getBoundingClientRect();
              if (b.width > 0 && b.height > 0 && b.x >= 0 && b.x + b.width <= ${WIN_W} && b.y >= 0 && b.y + b.height <= 900) best = {x: b.x + b.width/2, y: b.y + b.height/2};
            }
          }
          if (el.shadowRoot) walk(el.shadowRoot);
        } })(document);
        return best;
      })()`);
      if (r) { await mk(s).clickAt(r.x, r.y); return true; }
      console.log("  home icon not in viewport, JS fallback:", label);
      const ok = await evalIn(s, `(() => {
        let best = null;
        (function walk(root){ for (const el of root.querySelectorAll('*')) {
          if (el.tagName === 'DIV' && (el.className || '').toString().split(' ').includes('icon-item')) {
            const name = el.querySelector('section.icon-name');
            if (name && (name.innerText || '').trim() === ${JSON.stringify(label)}) { const b = el.getBoundingClientRect(); if (b.width > 0 && b.height > 0) { best = el; return; } }
          }
          if (el.shadowRoot) walk(el.shadowRoot);
          if (best) return;
        } })(document);
        if (!best) return false;
        best.click();
        return true;
      })()`);
      if (!ok) console.log("  home icon not found:", label);
      return !!ok;
    },
    // JS-focus an element anywhere in the document (for modal inputs that
    // may sit inside a transformed container).
    jsFocusEl: async (predicateJs, label) => {
      const ok = await evalIn(s, `(() => {
        let found = null;
        (function walk(root){ for (const el of root.querySelectorAll('*')) { if (${predicateJs}) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(document);
        if (!found) return false;
        const b = found.getBoundingClientRect();
        if (b.width === 0 || b.height === 0) return false;
        found.focus();
        found.click();
        return true;
      })()`);
      if (!ok) console.log("  JS focus not found:", label);
      return !!ok;
    },
    // Same as clickEl, but the predicate only runs inside the given host.
    clickElInHost: async (tag, predicateJs, label) => {
      const r = await evalIn(s, `(() => {
        const host = ${hostJsFor(tag)};
        if (!host) return null;
        let found = null;
        (function walk(root){ for (const el of root.querySelectorAll('*')) { if (${predicateJs}) { found = el; break; } if (el.shadowRoot) walk(el.shadowRoot); if (found) break; } })(host.shadowRoot || host);
        if (!found) return null;
        const b = found.getBoundingClientRect();
        return {x: b.x + b.width/2, y: b.y + b.height/2, vis: b.width > 0 && b.height > 0};
      })()`);
      if (!r || !r.vis) { console.log("  target not found/invisible in " + tag + ":", label); return false; }
      await mk(s).clickAt(r.x, r.y);
      return true;
    },
    clickElInSide: async (predicateJs, label) => mk(s).clickElInHost('SIDE-PROFILE', predicateJs, label),
    // Diagnostic dump of a host's subtree: walk ALL visible elements
    // (not just inputs/buttons) and recurse shadow roots.
    dumpHost: async (tag, label) => {
      const d = await evalIn(s, `(() => {
        const host = ${hostJsFor(tag)};
        if (!host) return 'no ' + ${JSON.stringify(tag)} + ' host';
        const out = [];
        (function walk(root){ for (const el of root.querySelectorAll('*')) {
          const b = el.getBoundingClientRect();
          if (b.width > 0 && b.height > 0) {
            const cls = (el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className || '').toString();
            const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 30);
            const bg = (el.style && el.style.backgroundImage) || '';
            if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'BUTTON' || el.getAttribute('contenteditable') === 'true' || bg.length > 5 || txt) out.push(el.tagName.toLowerCase() + ' cls=' + cls.slice(0, 40) + ' txt=' + txt + ' ph=' + (el.placeholder || '') + (bg ? ' bg=' + bg.slice(0, 50) : ''));
          }
          if (el.shadowRoot) walk(el.shadowRoot);
        } })(host.shadowRoot || host);
        return out.slice(0, 40).join('\\n') || '(empty)';
      })()`);
      console.log(`  dump [${tag} / ${label}]:\n${d}`);
      return d;
    },
    sideDump: async (label) => mk(s).dumpHost('SIDE-PROFILE', label),
    // Close the topmost sliding panel (i-side2): its .close button lives in
    // the i-side2 shadow root; hidden panels report a 0 rect, so only the
    // visible one matches. JS .click() — the button sits inside the
    // transformed i-side2 content, unreachable by coordinate clicks.
    // Close the topmost panel by clicking its full-screen mask (the mask is
    // always sized while the panel is shown; div.close is 0x0 until the
    // panel's show animation finishes, so it is only the fallback).
    closeTopPanel: async () => {
      const how = await evalIn(s, `(() => {
        let mask = null, closeBtn = null;
        (function walk(root){ for (const el of root.querySelectorAll('*')) {
          if (el.tagName === 'I-SIDE2' && el.shadowRoot) {
            const m = el.shadowRoot.querySelector('div.mask');
            if (m) { const b = m.getBoundingClientRect(); if (b.width > 0 && b.height > 0) mask = m; }
            const c = el.shadowRoot.querySelector('div.close');
            if (c) { const b = c.getBoundingClientRect(); if (b.width > 0 && b.height > 0) closeBtn = c; }
          }
          if (el.shadowRoot) walk(el.shadowRoot);
        } })(document);
        if (mask) { mask.click(); return 'mask'; }
        if (closeBtn) { closeBtn.click(); return 'close'; }
        return false;
      })()`);
      if (!how) console.log("  no visible panel close button/mask");
      else await sleep(1200);
      return !!how;
    },
    keyEscape: async () => {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, s);
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, s);
    },
  });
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

  // ================= Phase 1: register =================
  // Account+password page shared with the web build: no email code, no
  // graphic captcha, no third-party login.
  let s = await openPage("user-register/index.html");
  let h = mk(s);
  let m = mark();
  const formReady = await evalIn(s, `!!document.getElementById('register-form')`);
  report("register page loaded", formReady === true, String(formReady));
  await h.clickEl(`el.id === 'email'`, "email");
  await h.typeText(EMAIL);
  await h.clickEl(`el.id === 'password'`, "password");
  await h.typeText(PASSWORD);
  await h.clickEl(`el.id === 'confirm'`, "confirm");
  await h.typeText(PASSWORD);
  await h.clickEl(`el.id === 'submit'`, "register");
  await sleep(6000);
  let registered = false;
  const su = await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return null; const j = JSON.parse(v); return j.token && j.userInfo && j.userInfo.uid ? j.userInfo.uid : null; })()`);
  registered = !!su;
  report("register new account", registered && errsSince(m) === 0, registered ? `uid ok, ${errsSince(m)} exceptions, ${failedSince(m).length} failed reqs` : "register did not complete");

  // ================= Phase 2: newtab flows =================
  // The register page already navigated this tab to a fresh new-tab page.
  // Reuse it instead of opening a second tab: two live new-tab documents
  // split the sync master/slave lock and can skip the first auto-backup.
  await sleep(9000);
  h = mk(s);
  m = mark();
  const loggedIn = await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return false; const j = JSON.parse(v); return !!j.token && !!j.userInfo.uid; })()`);
  report("newtab logged-in after register", loggedIn === true, `token present: ${loggedIn}`);

  // search box (class-based: .search-card-input, placeholder "Enter search")
  m = mark();
  const searchClicked = await h.clickEl(`el.tagName === 'INPUT' && (el.className || '').toString().includes('search-card-input')`, "search input");
  let searchVal = null;
  if (searchClicked) {
    await h.typeText("test");
    await sleep(2500);
    searchVal = await evalIn(s, `(() => { const el = document.querySelector('newtab-main')?.shadowRoot?.querySelector('newtab-search')?.shadowRoot?.querySelector('.search-card-input'); return el ? el.value : null; })()`);
  }
  report("search box accepts input", searchClicked && searchVal === "test" && errsSince(m) === 0, `value=${searchVal}, ${errsSince(m)} exceptions`);
  await h.clickAt(720, 700); // click empty area to dismiss suggestions
  await sleep(800);

  // open the side panel via the gear (img.btn-setting, top-right). At 1920
  // wide the panel docks at x=1500, in view on its own; ensurePanelOpen
  // only nudges it if it ever lands off-screen. It opens on the "Add" tab,
  // so switch tabs explicitly for each flow below.
  m = mark();
  const panelRect = await h.ensurePanelOpen();
  const inView = panelRect && panelRect.w > 0 && panelRect.x >= 0 && panelRect.x + panelRect.w <= WIN_W;
  const sideText = await h.visibleTexts();
  console.log("  side panel rect:", JSON.stringify(panelRect), "| visible texts:", sideText.slice(0, 400));
  report("side panel opens via gear", !!inView && errsSince(m) === 0 && /Settings|Me|Add/.test(sideText), `rect=${JSON.stringify(panelRect)}`);

  // settings panel (nav "Settings" in the side panel header) — diagnostic:
  // dump the nav items' structure so a mismatch is visible, not silent.
  m = mark();
  let setOk = false;
  const navDump = await evalIn(s, `(() => {
    const out = [];
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      const cls = (el.className || '').toString();
      if (cls.includes('side-header') || cls.includes('side-nav') || cls.includes('nav-item') || cls.includes('side-tab')) {
        out.push(el.tagName.toLowerCase() + '.' + cls.slice(0, 50) + ' txt=' + JSON.stringify((el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 40)));
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(document);
    return out.slice(0, 12).join(' | ');
  })()`);
  console.log("  side nav dump:", navDump);
  if (await h.clickNavTab("Settings")) {
    await sleep(1500);
    const d = await h.dumpHost("SIDE-SETTING", "settings panel");
    setOk = /Show search suggestions|Language|Layout|Minimalist|Standard mode/i.test(d);
  }
  report("settings panel opens", setOk && errsSince(m) === 0, setOk ? `${errsSince(m)} exceptions` : "Settings nav/panel not found");

  // user panel ("Me" tab) — dump what it offers, then drive todos/notes/logout from it
  m = mark();
  let meOk = false;
  if (await h.clickNavTab("Me")) {
    await sleep(1500);
    const d = await h.dumpHost("SIDE-USER", "Me tab");
    // the Me tab is the user/account panel (user card, sync, backup) —
    // To-dos/Notes are home-page shortcuts, not entries here.
    meOk = /Sync with other devices|Backup and recovery|v11\.0\.41/.test(d);
  }
  report("Me tab opens", meOk && errsSince(m) === 0, meOk ? `${errsSince(m)} exceptions` : "Me nav not found");

  // the About card is kept for the extension (version only, no download)
  const aboutCard = await evalIn(s, `(() => {
    const host = ${hostJsFor('SIDE-USER')};
    if (!host) return null;
    let card = null;
    (function walk(root){ for (const el of root.querySelectorAll('*')) {
      if (el.tagName === 'INFINITO-CARD' && /About|关于/.test(el.cTitle || '')) card = el;
      if (el.shadowRoot) walk(el.shadowRoot);
    } })(host.shadowRoot || host);
    if (!card) return null;
    const v = card.querySelector('.version');
    return {title: card.cTitle, version: v ? v.textContent.trim() : null,
            download: !!card.querySelector('a[href*="extension/download"]')};
  })()`);
  report("about card: version, no download", !!(aboutCard && /^v11\.0\.41/.test(aboutCard.version || "") && !aboutCard.download), JSON.stringify(aboutCard));

  // todos: To-dos is a HOME-PAGE shortcut icon (div.icon-item), not a Me
  // tab entry. Clicking it opens a separate i-side2 panel holding
  // <side-todos>, whose input is input.side-todos-input ("use Enter key to
  // add"). Close the side panel first — its full-screen mask would
  // intercept the icon click — and close the todos panel after.
  m = mark();
  let todoOk = false;
  await h.closeTopPanel();
  if (await h.clickHomeIcon("To-dos")) {
    await sleep(1800);
    await h.dumpHost("SIDE-TODOS", "todos panel");
    const focused = await h.jsFocusElInHost("SIDE-TODOS", `el.tagName === 'INPUT' && (el.className || '').toString().includes('side-todos-input')`, "todo input");
    if (focused) {
      await h.typeReal("regression todo");
      await h.keyEnter();
      await sleep(1500);
      // Read the todo items directly: the global text() helper is capped at
      // 1500 chars and the panel renders past that cut, so a global
      // substring check is a false negative even when the item was added.
      const items = await evalIn(s, `(() => {
        const host = ${hostJsFor('SIDE-TODOS')};
        if (!host) return [];
        const out = [];
        (function walk(root){ for (const el of root.querySelectorAll('*')) { if ((el.className || '').toString().includes('side-todos-item-text')) out.push((el.innerText || '').trim()); if (el.shadowRoot) walk(el.shadowRoot); } })(host.shadowRoot || host);
        return out;
      })()`);
      todoOk = (items || []).some((t) => t.includes("regression todo"));
    }
    await h.closeTopPanel();
  }
  report("todo add", todoOk && errsSince(m) === 0, todoOk ? `${errsSince(m)} exceptions` : "To-dos icon/input not found or item not visible");

  // notes: same shape — Notes is a home-page shortcut icon; clicking it
  // opens <side-notes> (780px wide) with a title input (name=title) and a
  // contenteditable div.note-editor. If no note is open yet, create one
  // with the panel's "New" control first.
  m = mark();
  let noteOk = false;
  await h.closeTopPanel();
  if (await h.clickHomeIcon("Notes")) {
    await sleep(1800);
    await h.dumpHost("SIDE-NOTES", "notes panel");
    for (let attempt = 0; attempt < 2 && !noteOk; attempt++) {
      const titled = await h.jsFocusElInHost("SIDE-NOTES", `el.tagName === 'INPUT' && el.name === 'title'`, "note title input");
      if (titled) {
        await h.typeReal("regression note");
        const ed = await h.jsFocusElInHost("SIDE-NOTES", `el.getAttribute('contenteditable') === 'true'`, "note editor");
        if (ed) {
          await h.typeReal("regression note body");
          await sleep(1500);
          // Read the note list titles + editor directly (same 1500-char
          // truncation reason as the todo check above).
          const noteTexts = await evalIn(s, `(() => {
            const host = ${hostJsFor('SIDE-NOTES')};
            if (!host) return [];
            const out = [];
            (function walk(root){ for (const el of root.querySelectorAll('*')) {
              if (el.tagName === 'H3' && (el.className || '').toString().includes('title')) out.push((el.innerText || '').trim());
              if (el.getAttribute && el.getAttribute('contenteditable') === 'true') out.push((el.innerText || '').trim());
              if (el.shadowRoot) walk(el.shadowRoot);
            } })(host.shadowRoot || host);
            return out;
          })()`);
          noteOk = (noteTexts || []).some((t) => t.includes("regression note"));
        }
      } else if (attempt === 0) {
        await h.jsClickByTextInHost("SIDE-NOTES", "New note") || await h.jsClickByTextInHost("SIDE-NOTES", "New");
        await sleep(1200);
      }
    }
    await h.closeTopPanel();
  }
  report("note add", noteOk && errsSince(m) === 0, noteOk ? `${errsSince(m)} exceptions` : "Notes icon/editor not found or text not visible");

  // wallpaper: the picker lives in the Settings tab — the wallpaper card
  // (infinito-card in SIDE-SETTING) has a hover mask with a "Change
  // wallpaper" button; it opens <modal-wallpaper-default>, whose thumbnails
  // switch the background. ("Wallpapers library" is only a home-page
  // shortcut, not a panel entry.)
  m = mark();
  let wpOk = false;
  const wpBg = async () => evalIn(s, `(() => {
    let el = null;
    (function walk(root){ for (const e of root.querySelectorAll('*')) { if ((e.className || '').toString().includes('wallpaper')) { el = e; return; } if (e.shadowRoot) walk(e.shadowRoot); if (el) return; } })(document);
    if (!el) return 'no-el';
    const cs = getComputedStyle(el);
    return el.style.backgroundImage || cs.backgroundImage || '';
  })()`);
  const wpBefore = await wpBg();
  await h.ensurePanelOpen();
  let modalRect = null;
  if (await h.clickNavTab("Settings")) {
    await sleep(1500);
    await h.dumpHost("SIDE-SETTING", "settings panel (wallpaper card)");
    // hover the wallpaper card so the mask/button reveals itself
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
    const opened = await h.jsClickElInHost("SIDE-SETTING", `el.tagName === 'INPUT' && (el.className || '').toString().includes('wph-mask-button')`, "change wallpaper button")
      || await h.jsClickElInHost("SIDE-SETTING", `el.tagName === 'DIV' && (el.className || '').toString().includes('wp-hover-mask')`, "wallpaper hover mask");
    await sleep(2000);
    // The modal's real content is teleported by <infinito-portal-entrance>
    // into <infinito-portal-destination> in the body — the
    // modal-wallpaper-default host's own shadow only holds the portal
    // marker, so judge by the <wallpaper-default> element itself.
    const modalOpen = opened && await evalIn(s, `(() => {
      let wd = null;
      (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'WALLPAPER-DEFAULT') { wd = el; return; } if (el.shadowRoot) walk(el.shadowRoot); if (wd) return; } })(document);
      if (!wd) return false;
      const r = wd.getBoundingClientRect();
      return wd.open === true && r.width > 0;
    })()`);
    console.log("  wallpaper modal open:", modalOpen, "| open click:", opened);
    modalRect = modalOpen ? { w: 1 } : { w: 0 };
  }
  if (modalRect && modalRect.w > 0) {
    // The thumbnails are <wp-item> (carrying data-index/data-wp, which the
    // grid's delegated click handler reads) inside <cloud-wallpaper>'s
    // shadow DOM, itself inside <wallpaper-default>'s shadow DOM.
    const clicked = await evalIn(s, `(() => {
      let wd = null;
      (function walk(root){ for (const el of root.querySelectorAll('*')) { if (el.tagName === 'WALLPAPER-DEFAULT') { wd = el; return; } if (el.shadowRoot) walk(el.shadowRoot); if (wd) return; } })(document);
      if (!wd || !wd.shadowRoot) return false;
      const cloud = wd.shadowRoot.querySelector('cloud-wallpaper');
      if (!cloud || !cloud.shadowRoot) return false;
      const item = cloud.shadowRoot.querySelector('wp-item');
      if (!item) return false;
      const r = item.getBoundingClientRect();
      item.click();
      return { clicked: true, rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] };
    })()`);
    console.log("  wallpaper thumb click:", JSON.stringify(clicked));
    await sleep(2500);
    const wpAfter = await wpBg();
    wpOk = clicked && wpAfter !== wpBefore;
    console.log("  wallpaper before:", String(wpBefore).slice(0, 120), "| after:", String(wpAfter).slice(0, 120));
    // close the picker so the next flow can reach the gear
    await h.keyEscape();
    await sleep(1000);
  }
  report("wallpaper switch", wpOk && errsSince(m) === 0, wpOk ? `background changed, ${errsSince(m)} exceptions` : "wallpaper modal/thumb not found or background unchanged");

  // logout + login: the Me tab is the account panel (no logout button
  // there). Click the user-info area (avatar/name) to open the profile
  // modal (<user-profile>), click its "Log out" button, confirm in the
  // logout-confirm dialog, then log back in through the login modal.
  m = mark();
  let loginOk = false;
  await h.ensurePanelOpen();
  if (await h.clickNavTab("Me")) {
    await sleep(1500);
    // avatar/name area -> openProfileModal()
    const profileOpened = await h.jsClickElInHost("SIDE-USER", `el.tagName === 'DIV' && (el.className || '').toString().includes('avatar-img')`, "avatar")
      || await h.jsClickElInHost("SIDE-USER", `el.tagName === 'DIV' && (el.className || '').toString().includes('user-info')`, "user info");
    await sleep(1800);
    await h.dumpHost("USER-PROFILE", "profile modal");
    const loggedOutClicked = profileOpened && await h.jsClickElInHost("USER-PROFILE", `el.tagName === 'INFINITO-BUTTON' && (el.className || '').toString().includes('logout')`, "logout button");
    if (loggedOutClicked) {
      await sleep(1500);
      await h.dumpHost("LOGOUT-CONFIRM", "logout confirm dialog");
      // primary button in the confirm dialog -> exitAccount()
      const confirmed = await h.jsClickElInHost("LOGOUT-CONFIRM", `el.tagName === 'INFINITO-BUTTON' && el.hasAttribute('primary')`, "confirm logout button");
      await sleep(2500);
      const loggedOut = await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return true; const j = JSON.parse(v); return !j.token; })()`);
      console.log("  logout confirmed:", confirmed, "| token cleared:", loggedOut);
      if (loggedOut) {
        await sleep(1500);
        // the Me panel (logged out) offers the login entry; the login modal
        // is <user-login> inside an infinito-modal.
        await h.ensurePanelOpen();
        await h.clickNavTab("Me");
        await sleep(1200);
        if (await h.jsClickByTextInHost("SIDE-USER", "Log in") || await h.jsClickByTextInHost("SIDE-USER", "Sign in") || await h.jsClickByTextInHost("USER-PROFILE", "Log in")) {
          await sleep(1500);
          const em = await h.jsFocusEl(`el.tagName === 'INPUT' && (el.name === 'email' || el.type === 'email')`, "login email")
            || await h.clickEl(`el.tagName === 'INPUT' && (el.name === 'email' || el.type === 'email')`, "login email");
          if (em) {
            await h.typeText(EMAIL);
            const pw = await h.jsFocusEl(`el.tagName === 'INPUT' && (el.name === 'password' || el.type === 'password')`, "login password")
              || await h.clickEl(`el.tagName === 'INPUT' && (el.name === 'password' || el.type === 'password')`, "login password");
            if (pw) {
              await h.typeText(PASSWORD);
              await h.jsClickElInHost("USER-LOGIN", `el.tagName === 'INFINITO-BUTTON' && el.hasAttribute('primary')`, "login submit")
                || await h.clickEl(`el.tagName === 'BUTTON'`, "login submit");
              await sleep(4000);
              const back = await evalIn(s, `(() => { const v = localStorage.getItem('store-user'); if (!v) return false; const j = JSON.parse(v); return !!j.token; })()`);
              loginOk = back === true;
            }
          }
        }
      }
    }
  }
  report("logout + login via modal", loginOk && errsSince(m) === 0, loginOk ? `${errsSince(m)} exceptions` : "logout/login flow did not complete");

  // sync: check the backend access log (SW-originated requests are invisible to the page session)
  const syncAfter = countSyncInLog();
  const backupAfter = countBackupOkInLog();
  const backupOk = backupAfter.upOk > backupBefore.upOk && backupAfter.doneOk > backupBefore.doneOk && backupAfter.upFail === backupBefore.upFail;
  report("sync called on login (backend log)", syncAfter > syncBefore, `sync lines ${syncBefore} -> ${syncAfter}`);
  report("backup upload succeeds (oss-upload 200 + sync/done 200, no new 403)", backupOk, `uploads ${backupBefore.upOk}->${backupAfter.upOk}, done ${backupBefore.doneOk}->${backupAfter.doneOk}, 403s ${backupBefore.upFail}->${backupAfter.upFail}`);

  // ================= Phase 3: popup page =================
  m = mark();
  const ps = await openPage("popup/index.html");
  const ph = mk(ps);
  await sleep(3000);
  const popupText = await ph.text();
  report("popup page loads", popupText.length > 0 && errsSince(m) === 0, `${popupText.slice(0, 60)} | ${errsSince(m)} exceptions, ${failedSince(m).length} failed reqs`);

  // ================= summary =================
  console.log("--- summary ---");
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.flow} — ${r.detail}`);
  const failed = results.filter((r) => !r.pass);
  console.log(`flows: ${results.length}, passed: ${results.length - failed.length}, failed: ${failed.length}`);
  console.log("total console exceptions:", events.filter((e) => e.method === "Runtime.exceptionThrown").length);
  console.log("total failed network requests:", failedReqs.length);
  for (const f of failedReqs.slice(0, 5)) console.log("FAILED:", reqUrls[f.requestId] || f.requestId, "|", f.errorText);
  if (failed.length) exitCode = 1;
} catch (e) {
  console.log("REGRESSION SCRIPT ERROR:", e.message);
  exitCode = 1;
} finally {
  try { chrome && chrome.kill("SIGKILL"); } catch (e) {}
  await sleep(800);
  try {
    const { execSync } = await import("node:child_process");
    execSync(`pkill -f "user-data-dir=${profileDir}" || true`);
  } catch (e) {}
  process.exit(exitCode);
}
