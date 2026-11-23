#!/usr/bin/env node
/**
 * test-sites-extension.mjs — end-to-end test for the folder field and the
 * secret garden in the browser extension: the new-tab page, the toolbar
 * popup form and the service worker that stores what the popup adds.
 *
 * Loads rebuild/ as an unpacked extension into an ISOLATED headless Chrome
 * for Testing profile (never the browser you are using). The extension
 * talks to the backend it was built for (http://127.0.0.1:17841), which
 * must be running.
 *
 *   node scripts/test-sites-extension.mjs
 *
 * Env: CHROME, CDP_PORT, EXT_DIR.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch, PAGE_HELPERS, sleep } from "./lib/cdp.mjs";
import { DRIVER } from "./lib/sites-driver.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const EXT_DIR = process.env.EXT_DIR || path.join(ROOT, "rebuild");
const PORT = parseInt(process.env.CDP_PORT || "9359", 10);
const PROFILE = "/tmp/infinity-sites-ext-test-profile";
const GARDEN = "__secret_garden__";

const results = [];
function report(step, ok, detail = "") {
  results.push({ step, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail !== "" ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`);
}

async function main() {
  const browser = await launch({ profile: PROFILE, port: PORT, extensionDir: EXT_DIR });
  let page = null;
  try {
    const extId = await browser.extensionId();
    const origin = `chrome-extension://${extId}`;
    page = await browser.newPage(`${origin}/newtab/index.html`);
    const ev = (code) => page.eval(code);
    const boot = async () => {
      // The app builds its panels in animation frames, which only the
      // active tab gets; closing a popup tab can leave another tab active.
      await page.front();
      await page.waitFor("!!(window.__IPS && window.__IPS.state().ready && customElements.get('icons-custom'))", 40000, "new tab ready");
      await ev(PAGE_HELPERS);
      await ev(DRIVER);
      await page.waitFor("!!__t.one('side-setting') && !!__t.one('icons-custom') && !!__d.gear()", 40000, "panels created");
    };
    await boot();
    report("new tab: helper attached to the live stores", true, origin);

    /* Submit the toolbar popup form (opened as a tab, same page and code). */
    const popupAdd = async (target, name, key) => {
      const popup = await browser.newPage(`${origin}/popup/index.html`);
      try {
        await popup.waitFor("!!(window.__IPS && document.querySelector('i-editicon') && document.querySelector('i-editicon').shadowRoot)", 20000, "popup form");
        await popup.eval(PAGE_HELPERS);
        await sleep(600);
        return await popup.eval(`(async () => {
          const editor = __t.one("i-editicon");
          await editor.updateComplete;
          const select = __t.one(".ip-folder-select", editor.shadowRoot);
          const options = Array.from(select.options).map((o) => o.value);
          const initial = select.value;
          editor.changeValue({ target: ${JSON.stringify(target)}, name: ${JSON.stringify(name)}, bgText: "T" });
          await editor.updateComplete;
          if (${JSON.stringify(key)} !== null) { select.value = ${JSON.stringify(key)}; select.dispatchEvent(new Event("change", { bubbles: true })); }
          const button = __t.all("infinito-button", editor.shadowRoot)[0].getBoundingClientRect();
          const layout = { bodyHeight: document.body.scrollHeight, buttonBottom: Math.round(button.bottom) };
          await editor._submit();
          await new Promise((r) => setTimeout(r, 1200));
          return { options, initial, layout, done: __t.one("popup-add-icon").step === 1, exceptions: 0 };
        })()`);
      } finally {
        report(`popup: no console exception (${name})`, popup.exceptions.length === 0,
          popup.exceptions.slice(0, 2).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 300));
        await popup.close();
        await page.front();
      }
    };
    const untilState = async (expr, label) => page.waitFor(`(() => { const s = __d.state(); return (${expr}) ? s : null; })()`, 15000, label);

    /* ---- new tab: switch + add dialog ------------------------------ */
    const initial = await ev("__d.state()");
    report("garden: off by default, nothing created", !initial.on && !initial.shown && !initial.stash, initial);
    const on = await ev("__d.toggle()");
    report("garden: switching on adds an empty folder", on.on && !!on.shown && on.shown.links.length === 0, on);
    const gardenPos = on.shown.pos;
    await ev(`__d.makeFolder("folderId-test-shopping", "购物", 2)`);
    const options = await ev("(async () => __d.addOptions(await __d.openAdd()))()");
    report("add dialog: folder field lists no-folder, folders, garden",
      options[0][0] === "" && options.some((o) => o[0] === "folderId-test-shopping") && options[options.length - 1][0] === GARDEN, options.map((o) => o[1]));
    await ev(`__d.add("https://in-folder.example/", "In Folder", "folderId-test-shopping")`);
    report("add: chosen folder receives the link",
      (await ev(`__d.folderLinks("folderId-test-shopping")`)).includes("https://in-folder.example/"));
    const gridBefore = await ev("__d.gridUrls().length");
    await ev(`__d.add("https://plain-link.example/", "Plain", undefined)`);
    report("add: default choice behaves as before (appended to the grid)",
      (await ev("__d.gridUrls().includes('https://plain-link.example/')")) && (await ev("__d.gridUrls().length")) === gridBefore + 1);
    const e1 = await ev(`__d.edit("https://plain-link.example/", ${JSON.stringify(GARDEN)})`);
    report("edit: a grid link can be moved into the garden",
      e1.initial === "" && (await ev("__d.state().shown.links.includes('https://plain-link.example/')")));

    /* ---- toolbar popup -> service worker --------------------------- */
    const p1 = await popupAdd("https://popup-folder.example/", "Popup Folder", "folderId-test-shopping");
    report("popup: folder field offers the same choices, default 'no folder'",
      p1.initial === "" && p1.options.includes("folderId-test-shopping") && p1.options[p1.options.length - 1] === GARDEN, p1.options.length);
    report("popup: the form still fits the 600px popup", p1.layout.bodyHeight <= 600 && p1.layout.buttonBottom <= 600, p1.layout);
    await page.waitFor(`(__d.folderLinks("folderId-test-shopping") || []).includes("https://popup-folder.example/")`, 15000, "popup link in folder");
    report("popup: the service worker stores the link in the chosen folder", true);
    await popupAdd("https://popup-garden.example/", "Popup Garden", GARDEN);
    await untilState("s.shown && s.shown.links.includes('https://popup-garden.example/')", "popup link in shown garden");
    report("popup: the garden receives the link while shown", true);
    const gridBeforePopup = await ev("__d.gridUrls().length");
    await popupAdd("https://popup-plain.example/", "Popup Plain", null);
    await page.waitFor("__d.gridUrls().includes('https://popup-plain.example/')", 15000, "popup plain link on grid");
    report("popup: default choice behaves as before (appended to the grid)",
      (await ev("__d.gridUrls().length")) === gridBeforePopup + 1);

    const off = await ev("__d.toggle()");
    report("garden: switching off hides it and its links",
      !off.on && !off.shown && !!off.stash && String(off.stash.pos) === String(gardenPos) &&
      !(await ev("JSON.stringify(__d.deps().mobx.j(__d.deps().siteStore.sites)).includes('popup-garden')")), off.stash);
    await sleep(600);
    const p2 = await popupAdd("https://popup-hidden.example/", "Popup Hidden", GARDEN);
    report("popup: the garden stays selectable while hidden", p2.options.includes(GARDEN));
    const hidden = await untilState("s.stash && s.stash.links.includes('https://popup-hidden.example/')", "popup link in hidden garden");
    report("popup: a link added while hidden goes to the hidden garden",
      !hidden.shown && !(await ev("__d.gridUrls().includes('https://popup-hidden.example/')")), hidden.stash.links);
    report("storage: nothing transient is stored",
      !(await ev("localStorage.getItem('store-site').includes('__ipFolder')")));

    /* ---- an outdated service worker --------------------------------
     * After an upgrade Chrome keeps running the previous service worker
     * until the extension is reloaded. That one knows nothing about folder
     * choices: it appends the popup's link to the grid, choice attached. */
    const stale = await ev(`(async () => {
      const d = __d.deps();
      d.mobx.i(() => { d.siteStore.sites[0].push(Object.assign(__d.link("stale-sw"), { __ipFolder: ${JSON.stringify(GARDEN)} })); });
      await __d.wait(800);
      return { state: __d.state(), onGrid: __d.gridUrls().includes("https://stale-sw.example/") };
    })()`);
    report("outdated service worker: its link still ends up in the hidden garden",
      !stale.onGrid && !stale.state.shown && stale.state.stash.links.includes("https://stale-sw.example/") &&
      !(await ev("JSON.stringify(__d.deps().mobx.j(__d.deps().siteStore.sites)).includes('__ipFolder')")), stale.state.stash.links);

    /* ---- reload: first paint + persistence ------------------------- */
    await page.send("Page.reload", { ignoreCache: true });
    await sleep(2500);
    await boot();
    const reloaded = await ev("__d.state()");
    report("reload: hidden garden and its links survive",
      !reloaded.on && !reloaded.shown && reloaded.stash && reloaded.stash.links.includes("https://popup-hidden.example/"), reloaded.stash);
    const back = await ev("__d.toggle()");
    report("garden: switching on restores it in place with its links",
      back.on && !back.stash && String(back.shown.pos) === String(gardenPos) && back.shown.links.length === 4, back.shown);

    /* ---- sync merge (the patched upstream mergeRemote, 14.js) ------ */
    const m1 = await ev(`(async () => { const r = __d.withoutGarden(); r[0].splice(2, 0, __d.garden(["r1", "r2"])); return __d.merge({ sites: r, secretGarden: null }, true); })()`);
    report("sync: overwrite takes the remote garden at the remote position",
      String(m1.shown.pos) === "0,2" && m1.shown.links.join() === "https://r1.example/,https://r2.example/" && !m1.stash, m1.shown);
    const m2 = await ev(`__d.merge({ sites: __d.withoutGarden() }, true)`);
    report("sync: a backup from a client without the feature does not delete the garden",
      !!m2.shown && m2.shown.links.length === 2, m2.shown);
    const m3 = await ev(`(async () => {
      const r = __d.withoutGarden(); r[0].splice(1, 0, __d.garden(["r2", "r3"]));
      return __d.merge({ sites: r, secretGarden: null }, false);
    })()`);
    report("sync: merge mode unions both gardens without duplicates",
      m3.shown.links.slice().sort().join() === "https://r1.example/,https://r2.example/,https://r3.example/", m3.shown.links);

    /* ---- signed-out custom icon upload ----------------------------- */
    const mark = page.requests.length;
    const upload = await ev(`(async () => {
      const custom = await __d.openAdd();
      const icon = __t.one("i-imgicon.local-img-icon", custom.shadowRoot);
      const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgAAACAAAB4iG8MwAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
      icon.preViewImgData = new Blob([bytes], { type: "image/png" });
      icon.preViewImgUrl = URL.createObjectURL(icon.preViewImgData);
      try {
        const r = await icon.getImg();
        const head = await fetch(r.url);
        return { url: r.url, status: head.status, type: head.headers.get("content-type") };
      } catch (e) { return { error: String(e && e.message || e) }; }
      finally { icon.reset(); custom.close(); }
    })()`);
    // rebuild/ carries no extension key; the development backend is on
    // loopback, where images without an account are accepted from any
    // client. The key and a deployed server are covered by
    // test-upload.mjs and test-upload-extension.mjs.
    report("upload: signed out, a local image is stored without an account and without a token refresh",
      /\/files\/uploads\/custom-icon\/_anon\/[a-f0-9]{16}\/icon-[\w-]+\.png$/.test(upload.url || "") &&
      upload.status === 200 && upload.type === "image/png" &&
      page.requests.slice(mark).some((u) => u.includes("/v2/upload/token")) &&
      !page.requests.slice(mark).some((u) => u.includes("/v2/refresh_token")), upload);

    report("new tab: no console exception", page.exceptions.length === 0,
      page.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
    report("new tab: no failed request", page.failed.length === 0, page.failed.slice(0, 3).map((f) => f.errorText).join(","));
    await page.screenshot("/tmp/infinity-sites-extension.png");
  } catch (e) {
    report("run completed", false, String(e && e.stack || e).slice(0, 700));
    try {
      console.log("  page state:", JSON.stringify(await page.eval(`({ visibility: document.visibilityState, helper: !!window.__IPS,
        state: window.__IPS ? window.__IPS.state() : null, helpers: typeof __t, sideSetting: typeof __t === "object" && !!__t.one("side-setting"),
        iconsCustom: typeof __t === "object" && !!__t.one("icons-custom") })`)));
      console.log("  exceptions:", page.exceptions.slice(0, 3).map((x) => (x.exception && x.exception.description) || x.text).join(" | ").slice(0, 600));
    } catch (err) { /* page gone */ }
    try { if (page) await page.screenshot("/tmp/infinity-sites-extension-fail.png"); } catch (err) { /* ignore */ }
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\nFAILED: ${failed.length} of ${results.length} checks` : `\nOK: ${results.length} extension site checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
