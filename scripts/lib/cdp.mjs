/**
 * Minimal Chrome DevTools Protocol harness for the end-to-end tests.
 *
 * Always drives an ISOLATED Chrome for Testing profile (its own
 * --user-data-dir and debugging port); it never attaches to, or launches
 * inside, the browser the developer is using. Zero dependencies.
 */
import { spawn, execFileSync, execSync } from "node:child_process";
import fs from "node:fs";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findChrome() {
  const home = process.env.HOME || "";
  const candidates = [
    process.env.CHROME,
    `${home}/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
    "/opt/meta-chromium/chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ].filter(Boolean);
  return candidates.find((c) => { try { return fs.existsSync(c); } catch (e) { return false; } }) || null;
}

async function getJson(url) {
  const r = await fetch(url);
  return r.json();
}

/**
 * Launch (or, with reuse:true, attach to) the isolated browser.
 * opts: {profile, port, extensionDir?, headless=true, fresh=true, reuse=false, width, height}
 */
export async function launch(opts) {
  const { profile, port } = opts;
  const chromePath = findChrome();
  if (!chromePath) throw new Error("no Chrome for Testing / Chromium binary found (set CHROME)");
  let version = null;
  if (opts.reuse) {
    try { version = await getJson(`http://127.0.0.1:${port}/json/version`); } catch (e) { version = null; }
  }
  let child = null;
  if (!version) {
    if (opts.fresh !== false) fs.rmSync(profile, { recursive: true, force: true });
    const env = { ...process.env };
    for (const k of ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"]) delete env[k];
    env.NO_PROXY = "127.0.0.1,localhost";
    env.no_proxy = env.NO_PROXY;
    const args = [
      ...(opts.headless === false ? [] : ["--headless=new"]),
      "--no-first-run", "--no-default-browser-check",
      "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
      `--window-size=${opts.width || 1440},${opts.height || 900}`,
      ...(opts.extensionDir ? [`--load-extension=${opts.extensionDir}`, `--disable-extensions-except=${opts.extensionDir}`] : []),
      "about:blank",
    ];
    // On macOS, starting the app bundle directly would activate it and
    // raise its windows; `open -gj` starts it hidden and in the background.
    const bundle = chromePath.includes(".app/") ? chromePath.slice(0, chromePath.indexOf(".app/") + 4) : null;
    if (process.platform === "darwin" && bundle) {
      execFileSync("/usr/bin/open", ["-gj", "-na", bundle, "--args", ...args], { env });
    } else {
      child = spawn(chromePath, ["--no-sandbox", ...args], { env, stdio: "ignore" });
    }
    for (let i = 0; i < 60 && !version; i++) {
      try { version = await getJson(`http://127.0.0.1:${port}/json/version`); } catch (e) { await sleep(500); }
    }
    if (!version) throw new Error("isolated Chrome never exposed a CDP endpoint");
  }

  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) for (const fn of listeners) fn(m);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  async function attach(targetId) {
    const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
    const page = { sessionId, targetId, exceptions: [], failed: [], consoleErrors: [], requests: [] };
    listeners.add((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === "Network.requestWillBeSent") page.requests.push(m.params.request.url);
      if (m.method === "Runtime.exceptionThrown") page.exceptions.push(m.params.exceptionDetails);
      if (m.method === "Network.loadingFailed" && !m.params.canceled) page.failed.push(m.params);
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
        page.consoleErrors.push(m.params.args.map((a) => a.value || a.description || "").join(" "));
      }
    });
    await send("Runtime.enable", {}, sessionId);
    await send("Network.enable", {}, sessionId);
    await send("Page.enable", {}, sessionId);
    page.send = (method, params) => send(method, params, sessionId);
    page.eval = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.result && r.result.exceptionDetails) {
        const d = r.result.exceptionDetails;
        throw new Error(`page eval failed: ${(d.exception && d.exception.description) || d.text}`.slice(0, 800));
      }
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    page.navigate = async (url, waitMs = 0) => {
      await send("Page.navigate", { url }, sessionId);
      if (waitMs) await sleep(waitMs);
    };
    page.waitFor = async (expression, timeoutMs = 15000, label = expression) => {
      const end = Date.now() + timeoutMs;
      let last;
      while (Date.now() < end) {
        try { last = await page.eval(expression); if (last) return last; } catch (e) { last = e.message; }
        await sleep(250);
      }
      throw new Error(`timeout waiting for ${label}${last ? ` (last: ${String(last).slice(0, 200)})` : ""}`);
    };
    /* Make this the active tab. A background tab gets no animation frames,
     * so transitions freeze half-way and screenshots show a layout no user
     * would ever see. (Headless: nothing is raised on the desktop.) */
    page.front = () => send("Page.bringToFront", {}, sessionId);
    page.screenshot = async (file) => {
      await page.front();
      await sleep(600); // let running transitions finish
      const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId);
      if (shot.result && shot.result.data) fs.writeFileSync(file, Buffer.from(shot.result.data, "base64"));
      return file;
    };
    /* Real input, for what depends on where the focus is or on a user
     * gesture: a click at a point of the viewport, and text entered into
     * whatever has the focus. (el.click() from a script moves no focus,
     * and a file chooser does not open for it.) Every one of these makes
     * the tab the active one first: a tab that has gone to the background
     * (an extension may open a page of its own while it starts) is not
     * given any input at all. */
    page.click = async (x, y) => {
      await page.front();
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sessionId);
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, sessionId);
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, sessionId);
    };
    page.insertText = async (text) => {
      await page.front();
      return send("Input.insertText", { text }, sessionId);
    };
    /* Click at a point and give the file chooser the page opens `files`
     * (paths on this machine), as picking them in the dialog does. Resolves
     * false when the click opened no file chooser within `waitMs`. */
    let choosers = null;
    page.chooseFiles = async (x, y, files, waitMs = 3000) => {
      if (!choosers) {
        choosers = [];
        listeners.add((m) => { if (m.sessionId === sessionId && m.method === "Page.fileChooserOpened") choosers.push(m.params); });
        await send("DOM.enable", {}, sessionId);
        await send("Page.setInterceptFileChooserDialog", { enabled: true }, sessionId);
      }
      choosers.length = 0;
      await page.click(x, y);
      const end = Date.now() + waitMs;
      while (!choosers.length && Date.now() < end) await sleep(50);
      if (!choosers.length) return false;
      await send("DOM.setFileInputFiles", { files, backendNodeId: choosers[0].backendNodeId }, sessionId);
      return true;
    };
    /* Files dragged in from outside the browser, as from a file manager:
     * one step of the drag at a point of the viewport. `type` is
     * "dragEnter", "dragOver", "drop" or "dragCancel"; the page gets the
     * events a real drag gives it (file names and contents only on drop). */
    page.dragFiles = async (type, x, y, files) => {
      await page.front();
      return send("Input.dispatchDragEvent", { type, x, y, data: { items: [], files, dragOperationsMask: 1 } }, sessionId);
    };
    /* Move the pointer to a point without pressing anything. */
    page.hover = async (x, y) => {
      await page.front();
      return send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sessionId);
    };
    page.close = () => send("Target.closeTarget", { targetId });
    return page;
  }
  async function newPage(url = "about:blank") {
    const { result: { targetId } } = await send("Target.createTarget", { url });
    const page = await attach(targetId);
    await page.front();
    return page;
  }
  async function targets() {
    return getJson(`http://127.0.0.1:${port}/json/list`);
  }
  /** Id of the unpacked extension (from its service worker target).
   *
   * In a fresh profile the extension has just been installed, and for that
   * it opens a new tab of its own (chrome.tabs.create in onInstalled) as
   * soon as its service worker gets to it: a moment after the browser is
   * up, or seconds. That tab becomes the active one, and a tab that is not
   * active gets neither input nor animation frames. So this waits until
   * the tab is there; opened afterwards, a test's page stays in front. */
  async function extensionId(timeoutMs = 20000) {
    const end = Date.now() + timeoutMs;
    let id = "";
    while (!id && Date.now() < end) {
      try {
        const sw = (await targets()).find((t) => /^chrome-extension:\/\/[^/]+\/serviceworker\.js/.test(t.url));
        if (sw) id = sw.url.split("/")[2];
      } catch (e) { /* not up yet */ }
      if (!id) await sleep(400);
    }
    if (!id) throw new Error("extension service worker never appeared");
    if (opts.fresh !== false) {
      const welcome = (t) => t.type === "page" && (t.url === "chrome://newtab/" || t.url.startsWith(`chrome-extension://${id}/newtab/`));
      for (const until = Date.now() + 10000; Date.now() < until;) {
        try { if ((await targets()).some(welcome)) break; } catch (e) { /* ask again */ }
        await sleep(250);
      }
    }
    return id;
  }
  async function close() {
    // A browser that is already gone never answers; do not wait for it.
    try { await Promise.race([send("Browser.close"), sleep(3000)]); } catch (e) { /* already gone */ }
    try { ws.close(); } catch (e) { /* ignore */ }
    if (child) child.kill("SIGTERM");
    else {
      // Exactly this profile: "/tmp/p" must not also match "/tmp/p-2".
      const exact = `user-data-dir=${profile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`;
      try { execSync(`pkill -f -- '${exact}' || true`); } catch (e) { /* ignore */ }
    }
  }
  return { send, newPage, attach, targets, extensionId, close };
}

/* Runs inside the page: helpers that see through open shadow roots. */
export const PAGE_HELPERS = `
window.__t = window.__t || {
  all(selector, root) {
    const out = [], stack = [root || document];
    while (stack.length) {
      const r = stack.pop();
      if (!r.querySelectorAll) continue;
      r.querySelectorAll(selector).forEach((el) => out.push(el));
      r.querySelectorAll("*").forEach((el) => { if (el.shadowRoot) stack.push(el.shadowRoot); });
    }
    return out;
  },
  one(selector, root) { return this.all(selector, root)[0] || null; },
  text(el) { return ((el && (el.innerText || el.textContent)) || "").trim(); },
  visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    for (let n = el; n; n = n.parentNode || n.host) {
      if (n.nodeType === 1) { const s = getComputedStyle(n); if (s.display === "none" || s.visibility === "hidden") return false; }
    }
    return true;
  },
};
true`;
