#!/usr/bin/env node
/**
 * test-wallpaper.mjs — the account side of wallpapers: collecting, liking,
 * and a library of one's own images, across page reloads and a sign-out.
 *
 * The client reads a library's images, and looks library images up by id,
 * without a session (as the official client does); it rotates the wallpaper
 * through a library the same way. This test goes through that with a real
 * client: what was collected, liked and uploaded must still be there after
 * the page is loaded again, and nothing on the way may be answered "token
 * expired".
 *
 * Starts its own backend (throwaway port and DATA_DIR), downloads the
 * extension that backend hands out and loads it into an ISOLATED headless
 * Chrome for Testing profile (never the browser you are using).
 *
 *   node scripts/test-wallpaper.mjs
 *
 * Env: CHROME, CDP_PORT.
 */
import { launch, PAGE_HELPERS, sleep } from "./lib/cdp.mjs";
import { DRIVER } from "./lib/sites-driver.mjs";
import { startBackend, fetchExtension, IMAGE_HELPERS } from "./lib/throwaway.mjs";

const PORT = parseInt(process.env.CDP_PORT || "9367", 10);
const PROFILE = "/tmp/infinity-wallpaper-test-profile";
const EXT_DIR = "/tmp/infinity-wallpaper-test-package";
const PASSWORD = "Test1234";

const results = [];
function report(step, ok, detail = "") {
  results.push({ step, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail !== "" ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`);
}

/* Runs in the page; works the wallpaper panel the way a person does. */
const WALLPAPER_DRIVER = `
window.__w = {
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  user() { return window.__IPS._.sync().user(); },
  store() { return window.__IPS._.sync().stores.find((s) => s.backupFileKey === "wallpaper"); },
  plain(v) { return JSON.parse(JSON.stringify(__d.deps().mobx.j(v))); },
  state() {
    const s = this.store();
    return { id: s.id, type: s.type, source: s.wpSource, collection: this.plain(s.cloudCollection), liked: this.plain(s.liked), recent: this.plain(s.cloudRecentUsed) };
  },
  panelTab(kind) {
    const wp = __t.one("wallpaper-default");
    if (!wp || !wp.shadowRoot) throw new Error("wallpaper-default not found");
    const tabs = Array.from(wp.shadowRoot.querySelectorAll(".modal-wallpaper-header .title"));
    const key = kind === "library" ? "wallpaper_choose_library" : "wallpaper_choose_single";
    const label = typeof window.i18n === "function" ? window.i18n(key) : "";
    const el = (label && tabs.find((t) => __t.text(t) === label)) || tabs[kind === "library" ? 1 : 0];
    if (!el || !__t.visible(el)) throw new Error("wallpaper header tab " + kind + " not visible");
    return el;
  },
  filterTab(type) {
    const cw = __t.one("cloud-wallpaper");
    if (!cw || !cw.shadowRoot) throw new Error("cloud-wallpaper not found");
    const items = Array.from(cw.shadowRoot.querySelectorAll(".filter-list-wrap .filter-item"));
    const idx = Array.isArray(cw._filterList) ? cw._filterList.findIndex((f) => f.type === type) : -1;
    let el = idx >= 0 ? items[idx] : null;
    if (!el && typeof window.i18n === "function") {
      const keyMap = { cloud: "wallpaper_cloud", local: "local_wallpaper2", color: "solid_color_wallpaper", recent: "recently_use", collect: "my_collection" };
      const label = keyMap[type] ? window.i18n(keyMap[type]) : type;
      el = items.find((item) => __t.text(item) === label);
    }
    if (!el || !__t.visible(el)) throw new Error("cloud-wallpaper filter tab " + type + " not visible");
    return el;
  },
  async closeAll() {
    const edit = __t.one("modal-library-edit");
    const modal = edit && edit.shadowRoot && edit.shadowRoot.querySelector("infinito-modal[open]");
    if (modal && typeof modal.onCancel === "function") { modal.onCancel(); await this.wait(600); }
    for (let i = 0; i < 4; i++) {
      const x = __t.all(".close, .close-btn, i-usesvg.close, .modal-close").filter((el) => __t.visible(el));
      if (!x.length) break;
      x[x.length - 1].click(); await this.wait(500);
    }
  },
  async openPanel() {
    await this.closeAll();
    const item = __d.everything().find((x) => x.target === "infinity://wallpaper");
    const where = window.__IPS._.locate(__d.deps().siteStore.sites, item.id);
    document.querySelector("newtab-main").toPage(where.indexs[0]); await this.wait(700);
    __d.fire(__d.section(__d.iconEl(item.id)), "click"); await this.wait(2500);
    return __t.visible(__t.one("wallpaper-default"));
  },
  cloudItems() { return __t.all("wp-item").filter((el) => __t.visible(el)); },
  press(el, selector) { el.shadowRoot.querySelector(selector).dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true })); },
  /** Wallpapers listed in the open tab of "pick one wallpaper", as the client holds them. */
  async listed(type) {
    this.panelTab("single").click(); await this.wait(900);
    this.filterTab(type).click(); await this.wait(3000);
    // Two renderings: a card with like/collect controls (it holds the
    // wallpaper as a property), or the bare image with the wallpaper in a
    // data attribute.
    const seen = new Map();
    const add = (w) => { if (w && w.id && !seen.has(w.id)) seen.set(w.id, { id: w.id, type: w.type, url: String(w.url || "").split("?")[0] }); };
    __t.all("wp-item").filter((el) => __t.visible(el)).forEach((el) => add(el.wp && typeof el.wp === "object" ? this.plain(el.wp) : null));
    __t.all("wp-item-raw").filter((el) => __t.visible(el) && el.dataset.wp).forEach((el) => add(JSON.parse(el.dataset.wp)));
    return [...seen.values()];
  },
  async libraries() {
    this.panelTab("library").click(); await this.wait(1500);
    const auto = __t.one("auto-wallpaper");
    return Array.from(auto.shadowRoot.querySelectorAll(".ws-item")).filter((el) => "userLibrary" in el.dataset)
      .map((el) => ({ id: el.dataset.psource, name: el.dataset.pname, cover: ((el.querySelector("img") || {}).src || "").split("?")[0], active: el.classList.contains("active") }));
  },
  editor() { return __t.one("modal-library-edit"); },
  images() { return Array.from(this.editor().shadowRoot.querySelectorAll(".library-item:not(.upload-button)")); },
  async newLibrary(files) {
    this.panelTab("library").click(); await this.wait(1200);
    __t.one("auto-wallpaper").shadowRoot.querySelector(".wsn-item-label").click(); await this.wait(1200);
    const input = this.editor().shadowRoot.querySelector("#aitem-upload-input");
    const dt = new DataTransfer();
    for (const [name, color] of files) dt.items.add(await __img.file(name, color, 640, 360));
    input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 60 && this.images().length < files.length; i++) await this.wait(250);
    await this.wait(600);
    return this.images().length;
  },
  async apply() {
    this.editor().shadowRoot.querySelector(".sure-button").click();
    for (let i = 0; i < 40 && this.store().type !== "userLibraryAuto"; i++) await this.wait(250);
    await this.wait(2500); // the client fetches the image after this one ahead of time
    return this.state();
  },
  async openLibrary(id) {
    this.panelTab("library").click(); await this.wait(1200);
    const el = Array.from(__t.one("auto-wallpaper").shadowRoot.querySelectorAll(".ws-item")).find((x) => x.dataset.psource === id);
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true })); await this.wait(1800);
    return this.images().length;
  },
};
true`;

async function main() {
  const backend = await startBackend({ ANON_UPLOAD: "extension" });
  let browser = null;
  let page = null;
  try {
    const ext = await fetchExtension(backend.base, EXT_DIR);
    browser = await launch({ profile: PROFILE, port: PORT, extensionDir: ext });
    const origin = `chrome-extension://${await browser.extensionId()}`;
    page = await browser.newPage(`${origin}/newtab/index.html`);
    const ev = (code) => page.eval(code);
    const boot = async () => {
      await page.front();
      await page.waitFor("!!(window.__IPS && window.__IPS.state().ready && customElements.get('icons-custom'))", 40000, "new tab ready");
      for (const src of [PAGE_HELPERS, DRIVER, IMAGE_HELPERS, WALLPAPER_DRIVER]) await ev(src);
      await page.waitFor("!!__t.one('side-setting') && !!__t.one('icons-custom') && !!__d.gear()", 40000, "panels created");
      await sleep(1500);
    };
    const reload = async () => {
      await sleep(4500); // let the pending backup of the last change go out
      await page.send("Page.reload", {});
      await sleep(2500);
      await boot();
    };
    await boot();

    const account = await backend.register(`wallpaper-${Date.now()}@example.com`, PASSWORD);
    const api = (pathname) => fetch(backend.base + pathname, { headers: { Authorization: `Bearer ${account.token}` } }).then((r) => r.json());
    const signedIn = await ev(`(async () => {
      const u = __w.user();
      await u.login({ type: "email", account: ${JSON.stringify(account.user.email)}, password: ${JSON.stringify(PASSWORD)} });
      for (let i = 0; i < 60 && !u.isLogin; i++) await __w.wait(250);
      await __w.wait(3000);
      return u.isLogin;
    })()`);
    report("signed in", signedIn === true);
    const mark = backend.requests().length;
    const since = () => backend.requests().slice(mark);

    /* ---- collect and like a cloud wallpaper ------------------------- */
    report("the wallpaper panel opens", await ev("__w.openPanel()"));
    const picked = await ev(`(async () => {
      const items = __w.cloudItems();
      const ids = items.slice(0, 2).map((el) => (typeof el.wp === "string" ? el.wp : el.wp && el.wp.id));
      __w.press(items[0], ".mask-wp-collect"); await __w.wait(900);
      __w.press(items[1], ".mask-wp-like"); await __w.wait(900);
      return { ids, state: __w.state() };
    })()`);
    const [collected, liked] = picked.ids;
    report("collecting and liking register in the client",
      !!collected && !!liked && picked.state.collection.includes(collected) && picked.state.liked.includes(liked), picked);
    report("...and on the server, as ids",
      JSON.stringify((await api("/v2/get_collection_wallpaper")).data) === JSON.stringify([collected]) &&
      JSON.stringify((await api("/v2/get_liked_wallpaper")).data) === JSON.stringify([liked]));

    /* ---- a library of one's own images ------------------------------ */
    const made = await ev(`__w.newLibrary([["one.png", "#2266cc"], ["two.png", "#cc6622"]])`);
    report("a new library takes two images", made === 2, made);
    const applied = await ev("__w.apply()");
    const libs = (await api("/v2/get_user_wallpaper_library")).data;
    const lib = libs[0];
    const itemIds = (lib ? lib.wallpapers : []).map((w) => w.id);
    report("the server holds the library with both images, under the client's ids",
      libs.length === 1 && itemIds.length === 2 && itemIds.every((id) => /^__wp_library_item__/.test(id)), libs);
    report("applying the library shows one of its images as the wallpaper",
      applied.type === "userLibraryAuto" && applied.source === lib.libraryId && itemIds.includes(applied.id) && applied.recent.includes(applied.id), applied);
    // This build's forms offer no button to collect a library image, but
    // the client understands one in the collection (a list synced from a
    // device that could). Its id is longer than a cloud wallpaper's.
    await fetch(`${backend.base}/v2/collection_wallpaper`, {
      method: "POST", headers: { Authorization: `Bearer ${account.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ id: applied.id, state: 1 }),
    });
    report("the server keeps a library image's id in the collection",
      JSON.stringify((await api("/v2/get_collection_wallpaper")).data) === JSON.stringify([collected, applied.id]));

    /* ---- load the page again ---------------------------------------- */
    await reload();
    const back = await ev("__w.state()");
    report("after a reload: still signed in, same wallpaper from the library",
      (await ev("__w.user().isLogin")) === true && back.type === "userLibraryAuto" && back.source === lib.libraryId && itemIds.includes(back.id), back);
    await ev("__w.openPanel()");
    const again = await ev("__w.state()");
    report("after a reload: what was collected and liked is still marked",
      again.collection.includes(collected) && again.collection.includes(applied.id) && again.liked.includes(liked), again);
    const shownLibs = await ev("__w.libraries()");
    report("after a reload: the library is listed with its first image as the cover",
      shownLibs.length === 1 && shownLibs[0].id === lib.libraryId && shownLibs[0].cover === lib.wallpapers[0].url, shownLibs);
    report("after a reload: the library still holds both images", (await ev(`__w.openLibrary(${JSON.stringify(lib.libraryId)})`)) === 2);
    await ev("__w.closeAll()");
    await ev("__w.openPanel()");
    const recent = await ev(`__w.listed("recent")`);
    report("recently used lists the library image",
      recent.some((w) => w.id === applied.id && w.type === "user-library"), recent);
    const favourites = await ev(`__w.listed("collect")`);
    report("my collection lists the cloud wallpaper and the library image",
      favourites.length === 2 && favourites.some((w) => w.id === collected) && favourites.some((w) => w.id === applied.id && w.type === "user-library"), favourites);

    /* ---- remove an image --------------------------------------------- */
    const removed = await ev(`(async () => {
      await __w.openLibrary(${JSON.stringify(lib.libraryId)});
      // Images are listed in upload order and the wallpaper is the first
      // one; the client refuses to remove the last image of the library
      // it is rotating through, so take the second.
      __w.images()[1].querySelector(".library-item-remove").click();
      await __w.wait(2000);
      return { left: __w.images().length };
    })()`);
    const afterRemove = (await api("/v2/get_user_wallpaper_library")).data[0].wallpapers.map((w) => w.id);
    report("removing an image removes it on the server",
      removed.left === 1 && afterRemove.length === 1 && afterRemove[0] === itemIds[0], { removed, afterRemove });
    await reload();
    await ev("__w.openPanel()");
    report("after a reload: the library holds the remaining image", (await ev(`__w.openLibrary(${JSON.stringify(lib.libraryId)})`)) === 1);

    /* ---- no session was ever "expired" ------------------------------ */
    const seen = since();
    report("the library was read by its id, without a session, and answered",
      seen.some((r) => /GET \/v2\/get_user_wallpaper_library_items\?libraryId=.* -> 200/.test(r)) &&
      seen.some((r) => /GET \/v2\/get_user_wallpaper_library_items_by_id\?.* -> 200/.test(r)) &&
      seen.some((r) => /GET \/v2\/get_next_wallpaper\?.*type=userLibrary.* -> 200/.test(r)));
    report("no token refresh was triggered along the way", !seen.some((r) => r.includes("/v2/refresh_token")), seen.filter((r) => r.includes("refresh")));

    /* ---- signed out --------------------------------------------------- */
    await ev("__w.closeAll()");
    const out = await ev(`(async () => { const u = __w.user(); await u.exitAccount(); for (let i = 0; i < 40 && u.isLogin; i++) await __w.wait(250); await __w.wait(800); return u.isLogin; })()`);
    await ev("__w.openPanel()");
    const recentOut = await ev(`__w.listed("recent")`);
    const still = await ev("({ expired: __w.user().isExpired, state: __w.state() })");
    report("signed out: recently used still shows the library image", out === false && recentOut.some((w) => w.type === "user-library"), recentOut);
    report("signed out: no 'your session has expired' prompt", still.expired === false, still);
    report("signed out: the wallpaper from the library stays", still.state.type === "userLibraryAuto" && afterRemove.includes(still.state.id), still.state);

    report("new tab: no console exception", page.exceptions.length === 0,
      page.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
    await page.screenshot("/tmp/infinity-wallpaper.png");
  } catch (e) {
    report("run completed", false, String(e && e.stack || e).slice(0, 900));
    try { if (page) await page.screenshot("/tmp/infinity-wallpaper-fail.png"); } catch (err) { /* ignore */ }
    console.log("---- server log ----\n" + backend.log().slice(-1500));
  } finally {
    if (browser) await browser.close();
    await backend.stop();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\nFAILED: ${failed.length} of ${results.length} checks` : `\nOK: ${results.length} wallpaper checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
