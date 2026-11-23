#!/usr/bin/env node
/**
 * test-sites.mjs — end-to-end test for the folder field on the add/edit
 * link forms and the secret garden (web edition).
 *
 * Assumes the backend is running (default http://127.0.0.1:17841) and
 * serves the current web/ build. Drives an ISOLATED headless Chrome for
 * Testing profile; it never touches the browser you are using.
 *
 *   node scripts/test-sites.mjs
 *
 * Env: BASE_URL, CHROME, CDP_PORT.
 */
import { launch, PAGE_HELPERS, sleep } from "./lib/cdp.mjs";
import { DRIVER } from "./lib/sites-driver.mjs";

const BASE = (process.env.BASE_URL || "http://127.0.0.1:17841").replace(/\/+$/, "");
const PORT = parseInt(process.env.CDP_PORT || "9357", 10);
const PROFILE = "/tmp/infinity-sites-web-test-profile";
const EMAIL = `sites-test-${Date.now()}@example.com`;
const PASSWORD = "Test1234";
const GARDEN = "__secret_garden__";

const results = [];
function report(step, ok, detail = "") {
  results.push({ step, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail !== "" ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`);
}

async function main() {
  const health = await fetch(`${BASE}/health`).then((r) => r.json()).catch(() => null);
  if (!health || !health.ok) {
    console.error(`FAIL backend is not reachable at ${BASE}/health`);
    process.exit(1);
  }
  const browser = await launch({ profile: PROFILE, port: PORT });
  const page = await browser.newPage();
  const ev = async (code) => page.eval(code);
  const boot = async () => {
    await page.front(); // panels are built in animation frames: active tab only
    await page.waitFor("!!(window.__IPS && window.__IPS.state().ready && customElements.get('icons-custom'))", 30000, "app ready");
    await ev(PAGE_HELPERS);
    await ev(DRIVER);
    await page.waitFor("!!__t.one('side-setting') && !!__t.one('icons-custom') && !!__d.gear()", 30000, "panels created");
  };

  try {
    /* ---- sign up -------------------------------------------------- */
    await page.navigate(`${BASE}/user-register/index.html`, 2500);
    await ev(`(() => {
      document.getElementById('email').value = ${JSON.stringify(EMAIL)};
      document.getElementById('password').value = ${JSON.stringify(PASSWORD)};
      document.getElementById('confirm').value = ${JSON.stringify(PASSWORD)};
      document.getElementById('register-form').requestSubmit();
      return true;
    })()`);
    await page.waitFor(`location.href === ${JSON.stringify(BASE + "/")}`, 20000, "redirect after sign-up");
    await boot();
    report("app: helper attached to the live stores", true);

    /* ---- switch --------------------------------------------------- */
    const initial = await ev("__d.state()");
    report("garden: off by default, nothing created", !initial.on && !initial.shown && !initial.stash, initial);
    report("settings: switch present under View", await ev("!!__d.switchEl() && !__d.switchEl().checked"));
    const pagesBefore = initial.pages.reduce((a, b) => a + b, 0);
    const on = await ev("__d.toggle()");
    report("garden: switching on adds an empty folder", on.on && !!on.shown && on.shown.links.length === 0 &&
      on.pages.reduce((a, b) => a + b, 0) === pagesBefore + 1, on);
    const gardenPos = on.shown.pos;

    /* ---- add dialog ----------------------------------------------- */
    const shopping = await ev(`__d.makeFolder("folderId-test-shopping", "购物", 2)`);
    report("setup: ordinary folder with two links", Array.isArray(shopping) && shopping.length === 2, shopping);
    const options = await ev("(async () => __d.addOptions(await __d.openAdd()))()");
    report("add dialog: folder field lists no-folder, folders, garden",
      options.length === 3 && options[0][0] === "" && options[1][0] === "folderId-test-shopping" && options[2][0] === GARDEN, options);
    await page.screenshot("/tmp/infinity-sites-add.png");

    const plainBefore = await ev("__d.gridUrls().length");
    const addPlain = await ev(`__d.add("https://plain-link.example/", "Plain", undefined)`);
    report("add: default choice behaves as before (appended to the grid)",
      addPlain.closed && (await ev("__d.gridUrls().includes('https://plain-link.example/')")) &&
      (await ev("__d.gridUrls().length")) === plainBefore + 1);
    await ev(`__d.add("https://in-folder.example/", "In Folder", "folderId-test-shopping")`);
    const inFolder = await ev(`__d.folderLinks("folderId-test-shopping")`);
    report("add: chosen folder receives the link", inFolder.length === 3 && inFolder[2] === "https://in-folder.example/" &&
      !(await ev("__d.gridUrls().includes('https://in-folder.example/')")), inFolder);
    const afterGardenAdd = await ev(`(async () => { await __d.add("https://garden-one.example/", "Garden One", ${JSON.stringify(GARDEN)}); return __d.state(); })()`);
    report("add: garden receives the link while shown", afterGardenAdd.shown.links.join() === "https://garden-one.example/", afterGardenAdd.shown);
    report("add: the dialog resets the choice after use", addPlain.reset === "");
    report("add: no transient field is stored", !(await ev("JSON.stringify(__d.deps().mobx.j(__d.deps().siteStore.sites)).includes('__ipFolder')")));

    /* ---- hide ----------------------------------------------------- */
    const off = await ev("__d.toggle()");
    report("garden: switching off removes it from the grid data",
      !off.on && !off.shown && !!off.stash && off.stash.links.join() === "https://garden-one.example/" &&
      String(off.stash.pos) === String(gardenPos), off);
    report("garden: hidden links are not in the site list",
      !(await ev("JSON.stringify(__d.deps().mobx.j(__d.deps().siteStore.sites)).includes('garden-one')")) &&
      !(await ev("__t.all('icon-content').some((el) => el.icon && window.__IPS.isGarden(el.icon))")));
    const hiddenOptions = await ev("(async () => __d.addOptions(await __d.openAdd()))()");
    report("add dialog: garden stays selectable while hidden", hiddenOptions.some((o) => o[0] === GARDEN), hiddenOptions.map((o) => o[1]));
    const hiddenAdd = await ev(`(async () => { await __d.add("https://garden-two.example/", "Garden Two", ${JSON.stringify(GARDEN)}); return __d.state(); })()`);
    report("add: a link added while hidden goes to the hidden garden",
      !hiddenAdd.shown && hiddenAdd.stash.links.join() === "https://garden-one.example/,https://garden-two.example/" &&
      !(await ev("__d.gridUrls().includes('https://garden-two.example/')")), hiddenAdd.stash);
    report("add: the user is told the link went to a hidden folder",
      await ev("Array.from(document.body.querySelectorAll('div[role=status]')).some((e) => e.textContent.includes(window.__IPS.t('secretGarden')))"));

    /* ---- persistence across a reload ------------------------------ */
    await sleep(1500);
    await page.send("Page.reload", { ignoreCache: true });
    await sleep(3000);
    await boot();
    const reloaded = await ev("__d.state()");
    report("reload: hidden garden and its links survive", !reloaded.on && !reloaded.shown &&
      reloaded.stash && reloaded.stash.links.length === 2 && String(reloaded.stash.pos) === String(gardenPos), reloaded);
    report("reload: nothing of the garden is rendered", !(await ev("__t.all('icon-content').some((el) => el.icon && window.__IPS.isGarden(el.icon))")));

    /* ---- show again ----------------------------------------------- */
    const back = await ev("__d.toggle()");
    report("garden: switching on restores it in place with its links",
      back.on && !back.stash && String(back.shown.pos) === String(gardenPos) && back.shown.links.length === 2, back);

    /* ---- edit form ------------------------------------------------ */
    const e1 = await ev(`__d.edit("https://plain-link.example/", ${JSON.stringify(GARDEN)})`);
    const s1 = await ev("__d.state()");
    report("edit: grid link shows 'no folder' and can move into the garden",
      e1.initial === "" && s1.shown.links.includes("https://plain-link.example/") &&
      !(await ev("__d.gridUrls().includes('https://plain-link.example/')")), s1.shown.links);
    const e2 = await ev(`__d.edit("https://in-folder.example/", "")`);
    report("edit: folder link shows its folder and can move to the grid",
      e2.initial === "folderId-test-shopping" && (await ev("__d.gridUrls().includes('https://in-folder.example/')")) &&
      (await ev(`__d.folderLinks("folderId-test-shopping").length`)) === 2, e2);
    const e3 = await ev(`__d.edit("https://garden-one.example/", "folderId-test-shopping")`);
    report("edit: garden link shows the garden and can move to another folder",
      e3.initial === GARDEN && (await ev(`__d.folderLinks("folderId-test-shopping").includes("https://garden-one.example/")`)) &&
      !(await ev("__d.state().shown.links.includes('https://garden-one.example/')")), e3);
    const e4 = await ev(`__d.edit("https://plain-link.example/", undefined, { name: "Renamed" })`);
    report("edit: changing only the name keeps the link where it is",
      e4.initial === GARDEN && (await ev("__d.byUrl('https://plain-link.example/').name")) === "Renamed" &&
      (await ev("__d.state().shown.links.includes('https://plain-link.example/')")));
    // An ordinary folder left with one link dissolves, as when dragging out.
    await ev(`__d.edit("https://garden-one.example/", "")`);
    const firstKid = await ev(`__d.folderLinks("folderId-test-shopping")[0]`);
    await ev(`__d.edit(${JSON.stringify(firstKid)}, "")`);
    report("edit: an ordinary folder left with one link dissolves",
      (await ev(`__d.folderLinks("folderId-test-shopping")`)) === null, await ev("__d.state().pages"));
    // The garden never dissolves, even when emptied.
    await ev(`__d.edit("https://plain-link.example/", "")`);
    await ev(`__d.edit("https://garden-two.example/", "")`);
    const emptied = await ev("__d.state()");
    report("edit: the garden stays when its last link leaves", emptied.on && !!emptied.shown && emptied.shown.links.length === 0, emptied.shown);

    /* ---- backup --------------------------------------------------- */
    await ev(`__d.add("https://garden-three.example/", "Garden Three", ${JSON.stringify(GARDEN)})`);
    const token = await ev(`(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('localforage'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const v = await new Promise((res) => { const r = db.transaction('keyvaluepairs', 'readonly').objectStore('keyvaluepairs').get('store-user'); r.onsuccess = () => res(r.result); });
      db.close();
      return v && v.token;
    })()`);
    const api = async (p) => fetch(`${BASE}${p}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
    const readBackup = async () => {
      const dl = await api("/v2/sync/download_url?id=latest&type=auto");
      const site = dl && dl.code === 0 && dl.data.find((f) => f.fileKey === "site");
      return site ? fetch(site.url).then((r) => r.json()) : null;
    };
    let backup = null;
    for (let i = 0; i < 60 && !(backup && JSON.stringify(backup).includes("garden-three")); i++) {
      await sleep(1000);
      backup = await readBackup().catch(() => null);
    }
    const shownInBackup = backup && backup.sites.flat().find((x) => x.uuid === "folder-secret-garden");
    report("backup: a shown garden is backed up inside the site list",
      !!shownInBackup && shownInBackup.children.some((c) => c.target === "https://garden-three.example/") &&
      Object.prototype.hasOwnProperty.call(backup, "secretGarden") && backup.secretGarden === null,
      backup ? Object.keys(backup) : "no backup");
    await ev("__d.toggle()");
    backup = null;
    for (let i = 0; i < 60 && !(backup && backup.secretGarden); i++) {
      await sleep(1000);
      backup = await readBackup().catch(() => null);
    }
    report("backup: a hidden garden is backed up outside the site list",
      !!backup && !!backup.secretGarden && backup.secretGarden.folder.children.some((c) => c.target === "https://garden-three.example/") &&
      !backup.sites.flat().some((x) => x.uuid === "folder-secret-garden"), backup ? Object.keys(backup) : "no backup");
    await ev("__d.toggle()");

    /* ---- sync merge (the patched upstream mergeRemote) ------------ */
    const m1 = await ev(`(async () => { const r = __d.withoutGarden(); r[0].splice(2, 0, __d.garden(["r1", "r2"])); return __d.merge({ sites: r, secretGarden: null }, true); })()`);
    report("sync: overwrite takes the remote garden at the remote position",
      String(m1.shown.pos) === "0,2" && m1.shown.links.join() === "https://r1.example/,https://r2.example/" && !m1.stash, m1.shown);
    const m2 = await ev(`__d.merge({ sites: __d.withoutGarden(), secretGarden: { folder: __d.garden(["s1"]), pos: [0, 5] } }, true)`);
    report("sync: a remote hidden garden is shown here because the switch is on",
      String(m2.shown.pos) === "0,5" && m2.shown.links.join() === "https://s1.example/" && !m2.stash, m2.shown);
    const m3 = await ev(`__d.merge({ sites: __d.withoutGarden() }, true)`);
    report("sync: a backup from a client without the feature does not delete the garden",
      !!m3.shown && m3.shown.links.join() === "https://s1.example/", m3.shown);
    const m4 = await ev(`(async () => {
      const d = __d.deps();
      d.mobx.i(() => { const at = window.__IPS._.findGarden(d.siteStore.sites); d.siteStore.sites[at[0]][at[1]].children.replace([__d.link("b"), __d.link("c")]); });
      const r = __d.withoutGarden(); r[0].splice(1, 0, __d.garden(["a", "b"]));
      return __d.merge({ sites: r, secretGarden: null }, false);
    })()`);
    report("sync: merge mode unions both gardens without duplicates",
      m4.shown.links.join() === "https://a.example/,https://b.example/,https://c.example/", m4.shown.links);
    const m5 = await ev(`(async () => {
      await __d.toggle();
      const r = __d.withoutGarden(); r[0].splice(0, 0, __d.garden(["x1", "x2"]));
      const s = await __d.merge({ sites: r, secretGarden: null }, true);
      return { s, grid: JSON.stringify(__d.deps().mobx.j(__d.deps().siteStore.sites)).includes("x1.example") };
    })()`);
    report("sync: while hidden, a remote shown garden stays hidden here",
      !m5.s.on && !m5.s.shown && m5.s.stash.links.join() === "https://x1.example/,https://x2.example/" && !m5.grid, m5.s.stash);
    await ev("__d.toggle()");

    /* ---- custom icon upload (authenticated token request) --------- */
    const netMark = page.requests.length;
    const upload = await ev(`(async () => {
      const custom = await __d.openAdd();
      const icon = __t.one("i-imgicon.local-img-icon", custom.shadowRoot);
      const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgAAACAAAB4iG8MwAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
      icon.preViewImgData = new Blob([bytes], { type: "image/png" });
      icon.preViewImgUrl = URL.createObjectURL(icon.preViewImgData);
      try {
        const r = await icon.getImg();
        const head = await fetch(r.url);
        return { url: r.url, status: head.status, type: head.headers.get("content-type"), nosniff: head.headers.get("x-content-type-options") };
      } catch (e) { return { error: String(e && e.message || e) }; }
      finally { icon.reset(); custom.close(); }
    })()`);
    report("upload: a custom icon is stored under the account's own prefix",
      !!upload.url && /\/files\/uploads\/custom-icon\/u[a-z0-9]+\/icon-[\w-]+\.png$/.test(upload.url) &&
      upload.status === 200 && upload.type === "image/png" && upload.nosniff === "nosniff", upload);
    report("upload: no refresh-token round trip is needed for the upload token",
      page.requests.slice(netMark).some((u) => u.includes("/v2/upload/token")) &&
      !page.requests.slice(netMark).some((u) => u.includes("/v2/refresh_token")));

    /* ---- signed out: the web edition is used with an account ------- */
    // The page keeps a signed-out visitor away from every form that could
    // upload; should the upload be reached anyway, it asks for a sign-in
    // and sends nothing (only the extension uploads without an account).
    const outMark = page.requests.length;
    const signedOut = await ev(`(async () => {
      const user = window.__IPS._.sync().user();
      await user.exitAccount();
      for (let i = 0; i < 40 && user.isLogin; i++) await __d.wait(250);
      __d.gear().click(); await __d.wait(900);
      const wall = __t.all("login-tips-content").some((el) => __t.visible(el));
      const icon = __t.one("i-imgicon.local-img-icon", __t.one("icons-custom").shadowRoot);
      const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgAAACAAAB4iG8MwAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
      icon.preViewImgData = new Blob([bytes], { type: "image/png" });
      icon.preViewImgUrl = URL.createObjectURL(icon.preViewImgData);
      let result;
      try { result = { url: (await icon.getImg()).url }; } catch (e) { result = { error: String(e && e.message || e) }; }
      icon.reset();
      return Object.assign(result, { isLogin: user.isLogin, wall, upload: window.__IPS._.upload() });
    })()`);
    report("signed out: the settings button asks for a sign-in", signedOut.isLogin === false && signedOut.wall === true, signedOut);
    report("signed out: an upload asks for a sign-in and sends no request",
      signedOut.error === (await ev("window.__IPS.t('loginToUpload')")) && !signedOut.upload.extension && !signedOut.upload.hasKey &&
      !page.requests.slice(outMark).some((u) => /\/v2\/upload\/token|\/oss-upload|\/v2\/refresh_token/.test(u)), signedOut);

    report("page: no console exception", page.exceptions.length === 0,
      page.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
    report("page: no failed request", page.failed.length === 0, page.failed.slice(0, 3).map((f) => f.errorText).join(","));
    await page.screenshot("/tmp/infinity-sites-web.png");
    console.log(`test account: ${EMAIL} (password ${PASSWORD})`);
  } catch (e) {
    report("run completed", false, String(e && e.stack || e).slice(0, 600));
    try { await page.screenshot("/tmp/infinity-sites-web-fail.png"); } catch (err) { /* ignore */ }
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\nFAILED: ${failed.length} of ${results.length} checks` : `\nOK: ${results.length} site checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
