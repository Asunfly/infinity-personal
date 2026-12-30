#!/usr/bin/env node
/**
 * test-upload-extension.mjs — a local image as an icon, in the extension a
 * server hands out, signed out and signed in.
 *
 * Starts its own backend (throwaway port and DATA_DIR) in the mode a deployed
 * server runs in: images without an account are accepted from its own
 * extension package only. Downloads that package, loads it into an ISOLATED
 * headless Chrome for Testing profile (never the browser you are using) and
 * goes through the real forms:
 *
 *   signed out   add a link, edit a link, the toolbar popup, a custom search
 *                engine: the image is stored in the shared space and shown
 *   signed in    the image goes to the account's own space
 *   signing out, and in as someone else: the upload follows who is signed in
 *
 *   node scripts/test-upload-extension.mjs
 *
 * Env: CHROME, CDP_PORT. BASE_URL runs it against a server that is already
 * up (a deployment whose mode is "extension") instead of starting one; it
 * registers two test accounts there and stores a handful of small images.
 */
import { launch, PAGE_HELPERS, sleep } from "./lib/cdp.mjs";
import { DRIVER } from "./lib/sites-driver.mjs";
import { startBackend, existingBackend, fetchExtension, IMAGE_HELPERS } from "./lib/throwaway.mjs";

const PORT = parseInt(process.env.CDP_PORT || "9366", 10);
const PROFILE = "/tmp/infinity-upload-ext-test-profile";
const EXT_DIR = "/tmp/infinity-upload-ext-test-package";
const PASSWORD = "Test1234";

const results = [];
function report(step, ok, detail = "") {
  results.push({ step, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail !== "" ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`);
}

/* Runs in the page. Each helper works the real form: it hands the icon
 * component the image the cropper would, then submits. */
const UPLOAD_DRIVER = `
window.__u = {
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  user() { return window.__IPS._.sync().user(); },
  store(key) { return window.__IPS._.sync().stores.find((s) => s.backupFileKey === key); },
  /** Give the local-image tile of a form its picture. */
  async pick(form, color) {
    const icon = __t.one("i-imgicon.local-img-icon", form.shadowRoot);
    icon.preViewImgData = await __img.blob(color, 200, 200);
    icon.preViewImgUrl = URL.createObjectURL(icon.preViewImgData);
    icon.bgColor = "rgba(0,0,0,1)";
    icon.emitChangeEvent();
    await form.updateComplete; await this.wait(250);
    return icon;
  },
  /** Messages a person would see while the form is submitted. */
  watch() {
    const seen = [];
    const timer = setInterval(() => {
      __t.all("i-bubble").filter((el) => __t.visible(el) && el.type !== "success" && el.type !== "loading")
        .map((el) => String(el.text || __t.text(el)).trim().slice(0, 80))
        .filter(Boolean)
        .forEach((s) => { if (!seen.includes(s)) seen.push(s); });
      __t.all("*").filter((el) => el.children.length === 0 && __t.visible(el) && /登录|失败|错误|扩展|频繁|空间/.test(__t.text(el)))
        .map((el) => __t.text(el).slice(0, 80))
        .filter((s) => !/^(登录\\/注册|扩展管理)$/.test(s))
        .forEach((s) => { if (!seen.includes(s)) seen.push(s); });
    }, 100);
    return () => { clearInterval(timer); return seen; };
  },
  async addWithImage(target, name, color) {
    const custom = await __d.openAdd();
    custom.changeValue({ target, name });
    await custom.updateComplete; await this.wait(200);
    await this.pick(custom, color);
    const stop = this.watch();
    await custom.toNextStep(); await this.wait(300);
    await custom.submit(); await this.wait(2200);
    const site = __d.byUrl(target);
    return { messages: stop(), closed: !custom.show, bgType: site && site.bgType, image: site && site.bgImage };
  },
  async editWithImage(target, color) {
    const editor = await __d.openEditor(target);
    await this.pick(editor, color);
    const stop = this.watch();
    await editor._submit(); await this.wait(2200);
    const site = __d.byUrl(target);
    return { messages: stop(), bgType: site && site.bgType, image: site && site.bgImage };
  },
  async signIn(email, password) {
    const u = this.user();
    await u.login({ type: "email", account: email, password });
    for (let i = 0; i < 60 && !(u.isLogin && u.userInfo && u.userInfo.uid); i++) await this.wait(250);
    await this.wait(2500); // the first backup of a new account
    return { isLogin: u.isLogin, uid: u.userInfo && u.userInfo.uid };
  },
  async signOut() {
    const u = this.user();
    await u.exitAccount();
    for (let i = 0; i < 40 && u.isLogin; i++) await this.wait(250);
    await this.wait(600);
    return { isLogin: u.isLogin };
  },
};
true`;

async function main() {
  const backend = process.env.BASE_URL ? existingBackend(process.env.BASE_URL) : await startBackend({ ANON_UPLOAD: "extension" });
  let browser = null;
  let page = null;
  try {
    const ext = await fetchExtension(backend.base, EXT_DIR);
    browser = await launch({ profile: PROFILE, port: PORT, extensionDir: ext });
    const extId = await browser.extensionId();
    const origin = `chrome-extension://${extId}`;
    page = await browser.newPage(`${origin}/newtab/index.html`);
    const ev = (code) => page.eval(code);
    await page.front();
    await page.waitFor("!!(window.__IPS && window.__IPS.state().ready && customElements.get('icons-custom'))", 40000, "new tab ready");
    for (const src of [PAGE_HELPERS, DRIVER, IMAGE_HELPERS, UPLOAD_DRIVER]) await ev(src);
    await page.waitFor("!!__t.one('side-setting') && !!__t.one('icons-custom') && !!__d.gear()", 40000, "panels created");
    const shared = (type) => new RegExp(`^${backend.base}/files/uploads/${type}/_anon/[a-f0-9]{16}/[\\w.-]+\\.png$`);
    const account = (type, uid) => new RegExp(`^${backend.base}/files/uploads/${type}/${uid}/[\\w.-]+\\.png$`);
    const isImage = async (url) => { const p = await ev(`__img.probe(${JSON.stringify(url)})`); return p.status === 200 && p.type === "image/png"; };

    /* ---- signed out ------------------------------------------------- */
    const helper = await ev("window.__IPS._.upload()");
    report("package: the helper knows it runs in the extension and carries the server's key", helper.extension && helper.hasKey, helper);
    report("signed out to begin with", (await ev("__u.user().isLogin")) === false);

    const add = await ev(`__u.addWithImage("https://anon-add.example/", "AnonAdd", "#2a7")`);
    report("signed out: adding a link with a local image stores the image and saves the link",
      add.closed && add.bgType === "image" && shared("custom-icon").test(add.image || "") && add.messages.length === 0, add);
    report("signed out: the stored image is served as an image", await isImage(add.image));

    const edit = await ev(`__u.editWithImage("https://anon-add.example/", "#a27")`);
    report("signed out: changing the image in the edit panel stores a new one",
      edit.bgType === "image" && shared("custom-icon").test(edit.image || "") && edit.image !== add.image && edit.messages.length === 0, edit);

    const popup = await browser.newPage(`${origin}/popup/index.html`);
    let fromPopup = null;
    try {
      await popup.waitFor("!!(window.__IPS && document.querySelector('i-editicon') && document.querySelector('i-editicon').shadowRoot)", 20000, "popup form");
      for (const src of [PAGE_HELPERS, IMAGE_HELPERS]) await popup.eval(src);
      await sleep(600);
      fromPopup = await popup.eval(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const editor = __t.one("i-editicon");
        await editor.updateComplete;
        editor.changeValue({ target: "https://anon-popup.example/", name: "AnonPopup", bgText: "P" });
        await editor.updateComplete;
        const icon = __t.one("i-imgicon.local-img-icon", editor.shadowRoot);
        icon.preViewImgData = await __img.blob("#27a", 200, 200);
        icon.preViewImgUrl = URL.createObjectURL(icon.preViewImgData);
        icon.emitChangeEvent();
        await editor.updateComplete; await wait(250);
        await editor._submit(); await wait(2500);
        return { done: __t.one("popup-add-icon").step === 1, upload: window.__IPS._.upload() };
      })()`);
    } finally {
      await popup.close();
      await page.front();
    }
    await page.waitFor(`!!__d.byUrl("https://anon-popup.example/")`, 15000, "link added from the popup");
    const popupSite = await ev(`(() => { const s = __d.byUrl("https://anon-popup.example/"); return { bgType: s.bgType, image: s.bgImage }; })()`);
    report("signed out: the toolbar popup stores its image the same way",
      fromPopup.done && popupSite.bgType === "image" && shared("custom-icon").test(popupSite.image || ""), { fromPopup, popupSite });

    const engine = await ev(`(async () => {
      for (let i = 0; i < 4; i++) { const x = __t.all(".close, .close-btn, i-usesvg.close").filter((el) => __t.visible(el)); if (!x.length) break; x[x.length - 1].click(); await __u.wait(500); }
      __t.all("li.shortcut-item").find((el) => el.getAttribute("flipkey") === "add-btn").click(); await __u.wait(1500);
      const sideSearch = __t.all("side-search").find((el) => __t.visible(el));
      if (!sideSearch || !sideSearch.shadowRoot) throw new Error("side-search panel not visible");
      const tabs = Array.from(sideSearch.shadowRoot.querySelectorAll("i-tabs.nav .tab"));
      const customLabel = typeof window.i18n === "function" ? window.i18n("custom") : "";
      const customTab = (customLabel && tabs.find((el) => __t.text(el) === customLabel)) || tabs[1];
      if (!customTab || !__t.visible(customTab)) throw new Error("custom search-engine tab not visible");
      customTab.click(); await __u.wait(1000);
      const list = __t.all("custom-engine").find((e) => __t.visible(e));
      list._addCustom(); await __u.wait(800);
      const editor = __t.one("i-editicon", list.shadowRoot);
      editor.changeValue({ name: "AnonEngine", target: "https://engine.example/?q=%s" });
      await editor.updateComplete; await __u.wait(200);
      await __u.pick(editor, "#7a2");
      const stop = __u.watch();
      await editor._submit(); await __u.wait(2200);
      const data = JSON.parse(JSON.stringify(__d.deps().mobx.j(__u.store("searcher").searchEngine)));
      const mine = (data.custom || []).find((e) => e.name === "AnonEngine");
      return { messages: stop(), logo: mine && (mine.logo || mine.bgImage), keys: mine ? Object.keys(mine) : null };
    })()`);
    // The engine form uploads through the same image component, which asks
    // for the "custom-icon" type whatever the form is for.
    report("signed out: a custom search engine gets its own icon",
      shared("custom-icon").test(engine.logo || "") && engine.messages.length === 0 && await isImage(engine.logo), engine);

    report("signed out: nothing made the client think a session had expired",
      (await ev("__u.user().isExpired")) === false && !(backend.requests() || page.requests).some((r) => r.includes("/v2/refresh_token")));
    const bare = await fetch(`${backend.base}/v2/upload/token?type=custom-icon`).then((r) => r.json());
    report("a request that is not this server's extension is refused", bare.code === 4012, bare);

    /* ---- signed in --------------------------------------------------- */
    const stamp = Date.now();
    const alice = await backend.register(`upload-ext-a-${stamp}@example.com`, PASSWORD);
    const bob = await backend.register(`upload-ext-b-${stamp}@example.com`, PASSWORD);
    const inA = await ev(`__u.signIn(${JSON.stringify(alice.user.email)}, ${JSON.stringify(PASSWORD)})`);
    report("sign in as the first account", inA.isLogin && inA.uid === alice.user.uid, inA);
    const mine = await ev(`__u.addWithImage("https://account-add.example/", "AccountAdd", "#72a")`);
    report("signed in: the image goes to the account's own space",
      mine.closed && account("custom-icon", alice.user.uid).test(mine.image || "") && mine.messages.length === 0 && await isImage(mine.image), mine);

    const out = await ev("__u.signOut()");
    const after = await ev(`__u.addWithImage("https://after-signout.example/", "AfterSignOut", "#a72")`);
    report("after signing out, the next image is stored without the account again (the earlier token is not reused)",
      out.isLogin === false && shared("custom-icon").test(after.image || "") && after.messages.length === 0, after);

    const inB = await ev(`__u.signIn(${JSON.stringify(bob.user.email)}, ${JSON.stringify(PASSWORD)})`);
    const theirs = await ev(`__u.addWithImage("https://second-account.example/", "SecondAccount", "#2aa")`);
    report("signed in as someone else, the image goes to that account, not the previous one",
      inB.uid === bob.user.uid && account("custom-icon", bob.user.uid).test(theirs.image || ""), { inB, theirs });

    report("new tab: no console exception", page.exceptions.length === 0,
      page.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
    await page.screenshot("/tmp/infinity-upload-extension.png");
  } catch (e) {
    report("run completed", false, String(e && e.stack || e).slice(0, 900));
    try { if (page) await page.screenshot("/tmp/infinity-upload-extension-fail.png"); } catch (err) { /* ignore */ }
    console.log("---- server log ----\n" + backend.log().slice(-1500));
  } finally {
    if (browser) await browser.close();
    await backend.stop();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\nFAILED: ${failed.length} of ${results.length} checks` : `\nOK: ${results.length} extension upload checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
