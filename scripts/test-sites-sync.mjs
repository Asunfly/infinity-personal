#!/usr/bin/env node
/**
 * test-sites-sync.mjs — the secret garden across two clients of one account.
 *
 * A web session and an extension session (two ISOLATED headless Chrome for
 * Testing profiles, never the browser you are using) sign in to the same
 * account and exchange real backups through the backend:
 *
 *   web        creates the garden, adds a link to it      -> backup
 *   extension  hides a link of its own, then signs in and
 *              takes the cloud data                       -> garden with both
 *   extension  hides the garden, adds a link via popup    -> backup
 *   web        reloads                                    -> hidden, both links
 *   web        shows the garden again                     -> backup
 *   extension  reloads                                    -> shown, both links
 *   extension  adds a link                                -> backup
 *   web        edits a setting, reloads before its backup -> gets the link,
 *                                                            keeps the edit
 *   extension  sync off; web adds a hidden link; extension
 *              sync on, answers "keep my local data"      -> still gets that link
 *
 * Requires the backend at http://127.0.0.1:17841 (the address rebuild/ was
 * built for).
 *
 *   node scripts/test-sites-sync.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch, PAGE_HELPERS, sleep } from "./lib/cdp.mjs";
import { DRIVER } from "./lib/sites-driver.mjs";
import { startBackend, existingBackend, fetchExtension } from "./lib/throwaway.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const EXT_DIR = "/tmp/infinity-sites-sync-ext-pkg";
const EMAIL = `sites-sync-${Date.now()}@example.com`;
const PASSWORD = "Test1234";
const GARDEN = "__secret_garden__";
const G1 = "https://sync-garden-one.example/";
const G2 = "https://sync-garden-two.example/";
const W1 = "https://sync-plain.example/";
const E1 = "https://sync-from-extension.example/";
const X1 = "https://sync-ext-local-secret.example/";
const G3 = "https://sync-garden-three.example/";
const E2 = "https://sync-ext-while-off.example/";

const results = [];
function report(step, ok, detail = "") {
  results.push({ step, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail !== "" ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`);
}

async function boot(page) {
  await page.front(); // panels are built in animation frames: active tab only
  await page.waitFor("!!(window.__IPS && window.__IPS.state().ready && customElements.get('icons-custom'))", 40000, "app ready");
  await page.eval(PAGE_HELPERS);
  await page.eval(DRIVER);
  await page.waitFor("!!__t.one('side-setting') && !!__t.one('icons-custom') && !!__d.gear()", 40000, "panels created");
}

async function main() {
  const backend = process.env.BASE_URL ? existingBackend(process.env.BASE_URL) : await startBackend();
  const BASE = backend.base;
  const extensionDir = await fetchExtension(BASE, EXT_DIR);
  const webBrowser = await launch({ profile: "/tmp/infinity-sites-sync-web", port: 9361 });
  const extBrowser = await launch({ profile: "/tmp/infinity-sites-sync-ext", port: 9362, extensionDir });
  let web = null;
  let ext = null;
  try {
    /* ---- web: account + garden ------------------------------------- */
    web = await webBrowser.newPage();
    await web.navigate(`${BASE}/user-register/index.html`, 2500);
    await web.eval(`(() => {
      document.getElementById('email').value = ${JSON.stringify(EMAIL)};
      document.getElementById('password').value = ${JSON.stringify(PASSWORD)};
      document.getElementById('confirm').value = ${JSON.stringify(PASSWORD)};
      document.getElementById('register-form').requestSubmit();
      return true;
    })()`);
    await web.waitFor(`location.href === ${JSON.stringify(BASE + "/")}`, 20000, "redirect after sign-up");
    await boot(web);
    await web.eval("__d.toggle()");
    await web.eval(`__d.add(${JSON.stringify(G1)}, "Sync Garden One", ${JSON.stringify(GARDEN)})`);
    await web.eval(`__d.add(${JSON.stringify(W1)}, "Sync Plain", undefined)`);
    const webState = await web.eval("__d.state()");
    report("web: garden shown with one link", webState.on && webState.shown.links.join() === G1, webState.shown);

    const login = await fetch(`${BASE}/v2/user/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: EMAIL, password: (await import("node:crypto")).createHash("md5").update(PASSWORD).digest("hex") }),
    }).then((r) => r.json());
    const token = login.data.token;
    const latestSite = async () => {
      const dl = await fetch(`${BASE}/v2/sync/download_url?id=latest&type=auto`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
      const site = dl && dl.code === 0 && dl.data.find((f) => f.fileKey === "site");
      const setting = dl && dl.code === 0 && dl.data.find((f) => f.fileKey === "setting");
      if (!site || !setting) return null;
      return { site: await fetch(site.url).then((r) => r.json()), setting: await fetch(setting.url).then((r) => r.json()) };
    };
    const untilBackup = async (test, label) => {
      for (let i = 0; i < 90; i++) {
        const b = await latestSite().catch(() => null);
        if (b && test(b)) return b;
        await sleep(1000);
      }
      throw new Error(`timeout waiting for backup: ${label}`);
    };
    const b1 = await untilBackup((b) => JSON.stringify(b.site).includes(G1) && JSON.stringify(b.site).includes(W1) &&
      b.setting.setting.view.secretGarden === true, "web backup with the garden");
    report("web: backup carries the shown garden and the switch",
      b1.site.sites.flat().some((x) => x.uuid === "folder-secret-garden") && b1.site.secretGarden === null);

    /* ---- extension: sign in, take the cloud data ------------------- */
    const extId = await extBrowser.extensionId();
    const origin = `chrome-extension://${extId}`;
    ext = await extBrowser.newPage(`${origin}/newtab/index.html`);
    await boot(ext);
    const before = await ext.eval("__d.state()");
    report("extension: starts without a garden", !before.on && !before.shown && !before.stash);
    // Signed out, it gets a hidden link of its own.
    await ext.eval("__d.toggle()");
    await ext.eval(`__d.add(${JSON.stringify(X1)}, "Ext Local Secret", ${JSON.stringify(GARDEN)})`);
    const own = await ext.eval("__d.toggle()");
    report("extension: a hidden link made before signing in", !own.on && !own.shown && own.stash.links.join() === X1, own.stash);
    await ext.eval(`(async () => {
      await __d.openDrawer();
      const form = __t.one("user-login");
      await form.store.login({ account: ${JSON.stringify(EMAIL)}, password: ${JSON.stringify(PASSWORD)}, type: "email" });
      return true;
    })()`);
    await ext.waitFor("(() => { const m = __t.one('modal-first-sync'); return !!(m && m.show); })()", 30000, "first-sync choice");
    await ext.eval("__t.one('modal-first-sync').handleCheck(2)"); // use the cloud data
    const taken = await ext.waitFor(`(() => { const s = __d.state(); return s.on && s.shown && s.shown.links.includes(${JSON.stringify(G1)}) ? s : null; })()`, 30000, "garden from the cloud");
    report("extension: 'use the cloud data' brings the garden and the switch, and keeps the local hidden link",
      taken.on && !taken.stash && taken.shown.links.join() === [G1, X1].join() && (await ext.eval(`__d.gridUrls().includes(${JSON.stringify(W1)})`)), taken.shown);

    /* ---- extension: hide, add from the popup ----------------------- */
    await sleep(1500);
    const hidden = await ext.eval("__d.toggle()");
    report("extension: hides the garden", !hidden.on && !hidden.shown && hidden.stash.links.join() === [G1, X1].join(), hidden.stash);
    const popup = await extBrowser.newPage(`${origin}/popup/index.html`);
    await popup.waitFor("!!(window.__IPS && document.querySelector('i-editicon') && document.querySelector('i-editicon').shadowRoot)", 20000, "popup form");
    await popup.eval(PAGE_HELPERS);
    await sleep(600);
    await popup.eval(`(async () => {
      const editor = __t.one("i-editicon");
      editor.changeValue({ target: ${JSON.stringify(G2)}, name: "Sync Garden Two", bgText: "S2" });
      await editor.updateComplete;
      const select = __t.one(".ip-folder-select", editor.shadowRoot);
      select.value = ${JSON.stringify(GARDEN)};
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await editor._submit();
      await new Promise((r) => setTimeout(r, 1200));
      return true;
    })()`);
    await popup.close();
    await ext.front();
    await ext.waitFor(`(() => { const s = __d.state(); return s.stash && s.stash.links.includes(${JSON.stringify(G2)}); })()`, 15000, "popup link in the hidden garden");
    const b2 = await untilBackup((b) => b.site.secretGarden && JSON.stringify(b.site.secretGarden).includes(G2) &&
      b.setting.setting.view.secretGarden === false, "extension backup with the hidden garden");
    report("extension: backup carries the hidden garden outside the site list",
      !b2.site.sites.flat().some((x) => x.uuid === "folder-secret-garden") &&
      b2.site.secretGarden.folder.children.map((c) => c.target).join() === [G1, X1, G2].join() &&
      !JSON.stringify(b2.site.sites).includes("sync-garden"), b2.site.secretGarden.pos);

    /* ---- web: pick the change up ------------------------------------ */
    await web.send("Page.reload", { ignoreCache: true });
    await sleep(3000);
    await boot(web);
    const webHidden = await web.waitFor(`(() => { const s = __d.state(); return !s.on && s.stash && s.stash.links.includes(${JSON.stringify(G2)}) ? s : null; })()`, 40000, "web receives the hidden garden");
    report("web: after sync the garden is hidden here too, with all links",
      !webHidden.shown && webHidden.stash.links.join() === [G1, X1, G2].join() &&
      !(await web.eval("__t.all('icon-content').some((el) => el.icon && window.__IPS.isGarden(el.icon))")), webHidden.stash);
    report("web: the rest of the grid is intact", await web.eval(`__d.gridUrls().includes(${JSON.stringify(W1)})`));

    /* ---- web: show again; extension picks it up -------------------- */
    await sleep(1500);
    const webShown = await web.eval("__d.toggle()");
    report("web: shows the garden again in place", webShown.on && !webShown.stash && webShown.shown.links.length === 3 &&
      String(webShown.shown.pos) === String(webState.shown.pos), webShown.shown);
    await untilBackup((b) => b.setting.setting.view.secretGarden === true &&
      b.site.sites.flat().some((x) => x.uuid === "folder-secret-garden"), "web backup with the garden shown again");
    await ext.send("Page.reload", { ignoreCache: true });
    await sleep(3000);
    await boot(ext);
    const extShown = await ext.waitFor(`(() => { const s = __d.state(); return s.on && s.shown && s.shown.links.length === 3 ? s : null; })()`, 40000, "extension receives the shown garden");
    report("extension: after sync the garden is shown here too, with all links",
      !extShown.stash && extShown.shown.links.join() === [G1, X1, G2].join(), extShown.shown);

    report("extension: its first sync asked for the whole backup, later ones name their record",
      ext.requests.some((u) => /\/sync\/download_url\?/.test(u) && !/[?&]base=\d/.test(u)) &&
      ext.requests.some((u) => /\/sync\/download_url\?.*[?&]base=\d+/.test(u)));

    /* ---- a pull must not undo an edit still waiting for its backup --- */
    // The web page is in step with the cloud and has nothing pending.
    const webSync = () => web.eval(`(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('localforage'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const v = await new Promise((res) => { const r = db.transaction('keyvaluepairs', 'readonly').objectStore('keyvaluepairs').get('store-sync'); r.onsuccess = () => res(r.result); });
      db.close();
      return { syncId: v.syncId, pending: (v.autoBackupPipe && v.autoBackupPipe.websocketKeys) || [] };
    })()`);
    const head = async () => (await fetch(`${BASE}/v2/sync/list`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json())).meta.auto[0]._id;
    for (let i = 0; i < 60; i++) {
      const w = await webSync();
      if (!w.pending.length && w.syncId === (await head())) break;
      await sleep(1000);
    }
    const settled = await webSync();
    report("web: in step with the cloud, nothing pending", !settled.pending.length && settled.syncId === (await head()), settled);
    // Another device changes the site list...
    await ext.eval(`__d.add(${JSON.stringify(E1)}, "Sync From Extension", undefined)`);
    await untilBackup((b) => JSON.stringify(b.site.sites).includes(E1), "extension backup with its new link");
    // ...while this one edits a setting and is reloaded before the edit is
    // backed up (the backup waits 4 s; a new tab is often gone sooner).
    const flipped = await web.eval(`(() => {
      const d = __d.deps();
      d.mobx.i(() => { d.settingStore.setting.view.pagin = !d.settingStore.setting.view.pagin; });
      return d.settingStore.setting.view.pagin;
    })()`);
    await sleep(700);
    const waiting = await webSync();
    const cloudBefore = (await latestSite()).setting.setting.view.pagin;
    report("web: the setting edit is waiting for its backup", waiting.pending.includes("setting") && cloudBefore !== flipped, waiting);
    const mark = web.requests.length;
    await web.send("Page.reload", { ignoreCache: true });
    await sleep(3000);
    await boot(web);
    await web.waitFor(`__d.gridUrls().includes(${JSON.stringify(E1)})`, 40000, "web receives the extension's link");
    const pull = web.requests.slice(mark).find((u) => /\/sync\/download_url\?/.test(u)) || "";
    report("web: the pull names the record it already has", new RegExp(`[?&]base=${waiting.syncId}(&|$)`).test(pull), pull.replace(/^.*\?/, ""));
    report("web: the edit survives the pull", (await web.eval("__d.deps().settingStore.setting.view.pagin")) === flipped);
    await untilBackup((b) => b.setting.setting.view.pagin === flipped && JSON.stringify(b.site.sites).includes(E1), "web backup of the waiting edit");
    report("web: ...and reaches the cloud with the next backup", true);

    /* ---- first-sync prompt answered with "keep my local data" -------- */
    // The extension stops syncing; meanwhile the web hides another link.
    await ext.eval("window.__IPS._.sync().sync.changeSyncSwitch(false)");
    await sleep(1500);
    await web.eval(`__d.add(${JSON.stringify(G3)}, "Sync Garden Three", ${JSON.stringify(GARDEN)})`);
    await untilBackup((b) => JSON.stringify(b.site).includes(G3), "web backup with a third garden link");
    // The extension changes its own grid, then turns sync back on.
    await ext.eval(`__d.add(${JSON.stringify(E2)}, "Ext While Off", undefined)`);
    await ext.eval("window.__IPS._.sync().sync.changeSyncSwitch(true)");
    await ext.waitFor("(() => { const m = __t.one('modal-first-sync'); return !!(m && m.show); })()", 40000, "first-sync choice after switching sync back on");
    await ext.eval("__t.one('modal-first-sync').handleCheck(1)"); // keep the local data
    const kept = await ext.waitFor(`(() => { const s = __d.state(); const g = s.shown || s.stash; return g && g.links.includes(${JSON.stringify(G3)}) ? s : null; })()`, 30000, "the cloud's hidden link is adopted");
    const keptLinks = (kept.shown || kept.stash).links;
    report("extension: 'keep my local data' keeps its grid and still adopts the cloud's hidden link",
      [G1, X1, G2, G3].every((u) => keptLinks.includes(u)) && keptLinks.length === 4 &&
      (await ext.eval(`__d.gridUrls().includes(${JSON.stringify(E2)})`)), keptLinks);
    const b3 = await untilBackup((b) => JSON.stringify(b.site.sites).includes(E2), "extension backup after keeping its local data");
    const cloudGarden = b3.site.sites.flat().find((x) => x.uuid === "folder-secret-garden") || (b3.site.secretGarden && b3.site.secretGarden.folder);
    report("cloud: the garden survived that choice with every link",
      !!cloudGarden && [G1, X1, G2, G3].every((u) => cloudGarden.children.some((c) => c.target === u)), cloudGarden && cloudGarden.children.length);

    for (const [name, p] of [["web", web], ["extension", ext]]) {
      report(`${name}: no console exception`, p.exceptions.length === 0,
        p.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
    }
    console.log(`test account: ${EMAIL} (password ${PASSWORD})`);
  } catch (e) {
    report("run completed", false, String(e && e.stack || e).slice(0, 700));
    try { if (web) await web.screenshot("/tmp/infinity-sites-sync-web-fail.png"); } catch (err) { /* ignore */ }
    try { if (ext) await ext.screenshot("/tmp/infinity-sites-sync-ext-fail.png"); } catch (err) { /* ignore */ }
  } finally {
    await webBrowser.close();
    await extBrowser.close();
    await backend.stop();
    try { fs.rmSync(EXT_DIR, { recursive: true, force: true }); } catch (e) { /* best effort */ }
  }
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\nFAILED: ${failed.length} of ${results.length} checks` : `\nOK: ${results.length} cross-client sync checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
