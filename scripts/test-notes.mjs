#!/usr/bin/env node
/**
 * test-notes.mjs — a picture in a note, signed out and signed in.
 *
 * Putting a picture into a note takes an account, upstream and here: the
 * file is stored in the account's own space (uploads/infinity-notes-img/<uid>/)
 * and its address travels with the note to the other devices. Signed out,
 * the editor's picture button asks to sign in instead of opening the file
 * chooser, and nothing is sent.
 *
 * Signed in, the editor uploads the file and then looks for the picture it
 * has put into the note by the third segment of the key the upload is
 * answered with. Answered with the key the file is stored under, it finds
 * nothing there, takes the picture out again and reports that the upload
 * failed, with the file already on the server. This test goes through it
 * with real clients:
 *
 *   the extension, signed out   the button asks to sign in, opens no file
 *                               chooser and sends nothing; text still works
 *   the extension, signed in    a PNG and a JPEG end up in the note, in the
 *                               account's space on the server, in the note
 *                               after a reload and in its cloud copy
 *   signing out, and in as someone else: the button asks again, and the next
 *                               picture goes to whoever is signed in now
 *   the web edition, signed in  the same editor against the same server
 *
 * The editor is worked with real input (the pointer, the keyboard, the file
 * chooser): where a picture lands in a note depends on where the caret was
 * when the pointer left the text for the toolbar.
 *
 * Starts its own backend (throwaway port and DATA_DIR), downloads the
 * extension that backend hands out and loads it into an ISOLATED headless
 * Chrome for Testing profile (never the browser you are using).
 *
 *   node scripts/test-notes.mjs
 *
 * Env: CHROME, CDP_PORT. BASE_URL runs it against a server that is already
 * up instead of starting one; it registers three test accounts there and
 * stores a handful of small images.
 */
import fs from "node:fs";
import path from "node:path";
import { launch, PAGE_HELPERS, sleep } from "./lib/cdp.mjs";
import { DRIVER } from "./lib/sites-driver.mjs";
import { startBackend, existingBackend, fetchExtension, saveImage, IMAGE_HELPERS } from "./lib/throwaway.mjs";

const PORT = parseInt(process.env.CDP_PORT || "9369", 10);
const PROFILE = "/tmp/infinity-notes-test-profile";
const EXT_DIR = "/tmp/infinity-notes-test-package";
const FILES = "/tmp/infinity-notes-test-files";
const PASSWORD = "Test1234";
const TEXT = "meeting at ten";
const MORE = ", room two";

const results = [];
function report(step, ok, detail = "") {
  results.push({ step, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail !== "" ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`);
}

/* Runs in the page: where things are in the notes panel, and what it shows. */
const NOTES_DRIVER = `
window.__n = {
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  user() { return window.__IPS._.sync().user(); },
  notes() { return window.__IPS._.sync().stores.find((s) => s.backupFileKey === "note"); },
  saved() { return String((this.notes().checkedNote || {}).content || ""); },
  options() { return __t.one("note-editor-options"); },
  box() { const panel = __t.one("side-notes"); return panel ? panel.editBox : null; },
  /** Open the panel from the notes icon on the grid. */
  async open() {
    if (!__t.visible(this.box())) {
      const icon = __d.byUrl("infinity://notes");
      const where = window.__IPS._.locate(__d.deps().siteStore.sites, icon.id);
      document.querySelector("newtab-main").toPage(where.indexs[0]);
      await this.wait(700);
      __d.fire(__d.section(__d.iconEl(icon.id)), "click");
    }
    for (let i = 0; i < 60 && !(this.options() && __t.visible(this.box())); i++) await this.wait(250);
    await this.wait(700); // the panel slides in
    return !!this.options() && __t.visible(this.box());
  },
  /* Points for the pointer, in viewport coordinates: the picture button of
   * the toolbar, and the empty end of the note (a click there puts the
   * caret behind what the note holds). */
  button() {
    const r = this.options().shadowRoot.querySelector(".insert-img-wrapper button").getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  },
  end() {
    const r = this.box().getBoundingClientRect();
    return { x: Math.round(r.right - 30), y: Math.round(r.bottom - 12) };
  },
  /* What the page tells its user: the bubbles at the top of the page. */
  bubbles() { return __t.all("i-bubble").map((b) => ({ type: b.type, text: String(b.text || ""), button: !!b.showButton })); },
  /** Before a step: wait for earlier messages to go, then note the new ones. */
  async listen() {
    for (let i = 0; i < 40 && __t.all("i-bubble").length; i++) await this.wait(250);
    const seen = [];
    const timer = setInterval(() => {
      for (const b of this.bubbles()) if (!seen.some((s) => s.type === b.type && s.text === b.text)) seen.push(b);
    }, 60);
    this.heard = { seen, before: this.pictures().length, stop() { clearInterval(timer); return seen; } };
    return true;
  },
  pictures() {
    const box = this.box();
    return Array.from(box ? box.querySelectorAll(".note-img-wrapper") : []).map((w) => {
      const img = w.querySelector(".main-img");
      return { name: w.dataset.picture || "", uploading: w.classList.contains("uploading"), src: img ? img.src : "", width: img ? img.naturalWidth : 0 };
    });
  },
  /** After the picture button was pressed. With a file chosen, wait until
   * the upload has settled one way or the other and the stored picture is
   * shown from its address on the server. */
  async settle(chosen) {
    const heard = this.heard;
    if (chosen) {
      for (let i = 0; i < 80; i++) {
        await this.wait(250);
        const now = this.pictures();
        if ((now.length > heard.before && !now.some((p) => p.uploading)) || heard.seen.some((m) => m.type === "error")) break;
      }
      for (let i = 0; i < 24 && this.pictures().some((p) => !p.width); i++) await this.wait(250);
    }
    await this.wait(500);
    return { messages: heard.stop(), pictures: this.pictures(), saved: this.saved() };
  },
  /** Press the button of the "sign in to use this" message. */
  async follow() {
    const bubble = __t.all("i-bubble").find((b) => b.showButton);
    if (!bubble) return { pressed: false };
    bubble.shadowRoot.querySelector(".i-bubble-button").click();
    await this.wait(900);
    const shown = { pressed: true, open: this.user().modalOpen === true, form: __t.all("user-login").some((el) => __t.visible(el)) };
    this.user().closeModal();
    await this.wait(500);
    return shown;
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
  let web = null;
  try {
    const ext = await fetchExtension(backend.base, EXT_DIR);
    browser = await launch({ profile: PROFILE, port: PORT, extensionDir: ext });
    const origin = `chrome-extension://${await browser.extensionId()}`;
    page = await browser.newPage(`${origin}/newtab/index.html`);
    const boot = async (p) => {
      await p.front();
      await p.waitFor("!!(window.__IPS && window.__IPS.state().ready && customElements.get('icons-custom'))", 40000, "new tab ready");
      for (const src of [PAGE_HELPERS, DRIVER, IMAGE_HELPERS, NOTES_DRIVER]) await p.eval(src);
      await p.waitFor("!!__t.one('side-setting') && !!__t.one('icons-custom') && !!__d.gear()", 40000, "panels created");
      await sleep(1200);
    };
    const ev = (code) => page.eval(code);
    /* What reached the server: its own log when this test started it,
     * otherwise the addresses the page asked for. */
    const traffic = (p) => backend.requests() || p.requests;
    const since = (p, from, re) => traffic(p).slice(from).filter((r) => re.test(r));
    const UPLOAD = /\/v2\/upload\/|\/oss-upload/;
    const stored = (uid) => new RegExp(`^${backend.base}/files/uploads/infinity-notes-img/${uid}/(note-\\w+\\.png)$`);
    const probe = (p, url) => p.eval(`__img.probe(${JSON.stringify(url)})`);
    /** Click into the empty end of the note and type. */
    const type = async (p, text) => {
      const end = await p.eval("__n.end()");
      await p.click(end.x, end.y);
      await sleep(300);
      await p.insertText(text);
      await sleep(600);
      return p.eval("__n.saved()");
    };
    /** Press the picture button with the pointer and pick `file` in the file
     * chooser, if one opens. Answers what the page said meanwhile and what
     * the note holds once the upload has settled. */
    const picture = async (p, file) => {
      await p.eval("__n.listen()");
      const at = await p.eval("__n.button()");
      const chooser = await p.chooseFiles(at.x, at.y, [file], 2500);
      return Object.assign({ chooser }, await p.eval(`__n.settle(${chooser})`));
    };
    /** The picture a step added: in the note for good, in this account's space, shown from the server. */
    const kept = (pic, uid) => !!pic && !pic.uploading && stored(uid).test(pic.src) && stored(uid).exec(pic.src)[1] === pic.name && pic.width === 320;
    const asksToSignIn = (r) => r.chooser === false && r.messages.length === 1 && r.messages[0].type === "message" && r.messages[0].button;
    await boot(page);

    fs.rmSync(FILES, { recursive: true, force: true });
    fs.mkdirSync(FILES, { recursive: true });
    const PNG = await saveImage(page, path.join(FILES, "photo.png"), "#3b7", 320, 200);
    const JPG = await saveImage(page, path.join(FILES, "photo.jpg"), "#b63", 320, 200, "image/jpeg");
    const OTHER = await saveImage(page, path.join(FILES, "other.png"), "#36b", 320, 200);

    /* ---- the extension, signed out ----------------------------------- */
    const helper = await ev("window.__IPS._.upload()");
    report("the extension, signed out to begin with", helper.extension && (await ev("__n.user().isLogin")) === false, helper);
    const opened = await ev("__n.open()");
    const typed = await type(page, TEXT);
    report("signed out: the notes panel opens and a note takes text", opened && typed.includes(TEXT), { opened, typed: typed.slice(0, 120) });
    let from = traffic(page).length;
    const gate = await picture(page, PNG);
    report("signed out: the picture button asks to sign in instead of opening the file chooser", asksToSignIn(gate) && gate.pictures.length === 0, gate);
    report("signed out: nothing is asked of the server, and nothing reads as an expired session",
      since(page, from, UPLOAD).length === 0 && !traffic(page).some((r) => r.includes("/v2/refresh_token")) &&
      (await ev("__n.user().isExpired")) === false, since(page, from, UPLOAD));
    const dialog = await ev("__n.follow()");
    report("signed out: the message's button opens the sign-in dialog", dialog.pressed && dialog.open && dialog.form, dialog);

    /* ---- the extension, signed in ------------------------------------ */
    const stamp = Date.now();
    const alice = await backend.register(`notes-a-${stamp}@example.com`, PASSWORD);
    const bob = await backend.register(`notes-b-${stamp}@example.com`, PASSWORD);
    const inA = await ev(`__n.signIn(${JSON.stringify(alice.user.email)}, ${JSON.stringify(PASSWORD)})`);
    report("sign in as the first account", inA.isLogin && inA.uid === alice.user.uid, inA);
    await ev("__n.open()");
    await type(page, MORE);

    from = traffic(page).length;
    const png = await picture(page, PNG);
    report("signed in: the picture button opens the file chooser", png.chooser === true && !png.messages.some((m) => m.button), png.messages);
    report("signed in: the picture is uploaded and stays in the note",
      png.messages.length === 0 && png.pictures.length === 1 && kept(png.pictures[0], alice.user.uid) &&
      png.saved.includes(png.pictures[0].src), png);
    const first = png.pictures[0] ? png.pictures[0].src : "";
    const sent = since(page, from, UPLOAD);
    report("...through the token that takes a session, into the account's own space, served as an image",
      sent.some((r) => r.includes("/v2/upload/public_private_token?type=infinity-notes-img")) && sent.some((r) => r.includes("/oss-upload")) &&
      (await probe(page, first)).type === "image/png", sent);

    const jpg = await picture(page, JPG);
    const second = jpg.pictures[1] ? jpg.pictures[1].src : "";
    report("signed in: a JPEG is kept the same way, next to the first picture and the text",
      jpg.chooser === true && jpg.messages.length === 0 && jpg.pictures.length === 2 && kept(jpg.pictures[1], alice.user.uid) &&
      second !== first && jpg.pictures[0].src === first && [TEXT + MORE, first, second].every((s) => jpg.saved.includes(s)) &&
      (await probe(page, second)).type === "image/jpeg", jpg);

    await sleep(4500); // let the pending backup of the note go out
    await page.send("Page.reload", {});
    await sleep(2500);
    await boot(page);
    await ev("__n.open()");
    await page.waitFor("__n.pictures().length === 2 && __n.pictures().every((p) => p.width > 0)", 15000, "pictures after reload").catch(() => null);
    const again = await ev("__n.pictures()");
    report("after a reload the note still shows both pictures",
      again.length === 2 && again[0].src === first && again[1].src === second && again.every((p) => !p.uploading && p.width === 320), again);

    /* The note's cloud copy is what another device of the account gets. */
    const cloudNote = async () => {
      const headers = { Authorization: `Bearer ${alice.token}` };
      const dl = await fetch(`${backend.base}/v2/sync/download_url?id=latest&type=auto&keys=note`, { headers }).then((r) => r.json());
      const file = dl && dl.code === 0 && Array.isArray(dl.data) ? dl.data.find((f) => f.fileKey === "note") : null;
      return file ? JSON.stringify(await fetch(file.url).then((r) => r.json())) : "";
    };
    let cloud = "";
    for (let i = 0; i < 40 && !(cloud.includes(first) && cloud.includes(second)); i++) { await sleep(500); cloud = await cloudNote(); }
    report("the note's cloud copy carries both pictures", !!first && !!second && cloud.includes(first) && cloud.includes(second), cloud.slice(0, 200));

    /* ---- signing out, and in as someone else ------------------------- */
    const out = await ev("__n.signOut()");
    await ev("__n.open()");
    const gateAgain = await picture(page, OTHER);
    report("after signing out the picture button asks to sign in again",
      out.isLogin === false && asksToSignIn(gateAgain) && gateAgain.pictures.length === 2, gateAgain);
    report("...and the pictures already in the note are still shown (their address takes no session)",
      gateAgain.pictures.length === 2 && gateAgain.pictures.every((p) => p.width === 320) &&
      !!first && (await probe(page, first)).status === 200, gateAgain.pictures);

    const inB = await ev(`__n.signIn(${JSON.stringify(bob.user.email)}, ${JSON.stringify(PASSWORD)})`);
    await ev("__n.open()");
    const theirs = await picture(page, OTHER);
    report("signed in as someone else, a picture goes to that account, not the previous one",
      inB.uid === bob.user.uid && theirs.chooser === true && theirs.messages.length === 0 && theirs.pictures.length === 3 &&
      kept(theirs.pictures.find((p) => p.src !== first && p.src !== second), bob.user.uid), { inB, theirs });

    report("new tab: no console exception", page.exceptions.length === 0,
      page.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
    await page.screenshot("/tmp/infinity-notes-extension.png");

    /* ---- the web edition, signed in ---------------------------------- */
    web = await browser.newPage(`${backend.base}/user-register/index.html`);
    await web.waitFor("!!document.getElementById('register-form')", 20000, "sign-up page");
    await web.eval(`(() => {
      document.getElementById('email').value = ${JSON.stringify(`notes-w-${stamp}@example.com`)};
      document.getElementById('password').value = ${JSON.stringify(PASSWORD)};
      document.getElementById('confirm').value = ${JSON.stringify(PASSWORD)};
      document.getElementById('register-form').requestSubmit();
      return true;
    })()`);
    await web.waitFor(`location.href === ${JSON.stringify(backend.base + "/")}`, 20000, "redirect after sign-up");
    await boot(web);
    await sleep(2500); // the first backup of a new account
    const who = await web.eval("(() => { const u = __n.user(); return { isLogin: u.isLogin, uid: u.userInfo && u.userInfo.uid }; })()");
    report("web: signed up and signed in", who.isLogin === true && /^u\w+$/.test(who.uid || ""), who);
    const webOpened = await web.eval("__n.open()");
    const webTyped = await type(web, TEXT);
    const webPng = await picture(web, PNG);
    report("web: a picture is uploaded and stays in the note",
      webOpened && webPng.chooser === true && webPng.messages.length === 0 && webPng.pictures.length === 1 &&
      kept(webPng.pictures[0], who.uid) && webTyped.includes(TEXT) && [TEXT, webPng.pictures[0].src].every((s) => webPng.saved.includes(s)),
      { webOpened, webPng });
    report("web: no console exception", web.exceptions.length === 0,
      web.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
    await web.screenshot("/tmp/infinity-notes-web.png");
  } catch (e) {
    report("run completed", false, String(e && e.stack || e).slice(0, 900));
    try { if (web || page) await (web || page).screenshot("/tmp/infinity-notes-fail.png"); } catch (err) { /* ignore */ }
    console.log("---- server log ----\n" + backend.log().slice(-1500));
  } finally {
    if (browser) await browser.close();
    await backend.stop();
    fs.rmSync(FILES, { recursive: true, force: true });
  }
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\nFAILED: ${failed.length} of ${results.length} checks` : `\nOK: ${results.length} checks on pictures in notes passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
