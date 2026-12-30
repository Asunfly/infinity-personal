#!/usr/bin/env node
/**
 * test-notes.mjs — a picture in a note: the toolbar button, a paste, a drop.
 *
 * Putting a picture into a note takes an account, upstream and here: the
 * file is stored in the account's own space (uploads/infinity-notes-img/<uid>/)
 * and its address travels with the note to the other devices. Signed out,
 * every way in asks to sign in instead, and nothing is sent.
 *
 * Signed in, the editor uploads the file and then looks for the picture it
 * has put into the note by the third segment of the key the upload is
 * answered with. Answered with the key the file is stored under, it finds
 * nothing there, takes the picture out again and reports that the upload
 * failed, with the file already on the server.
 *
 * Upstream has the toolbar button only. With a mouse and a keyboard this
 * build also takes a picture pasted into the note and image files dropped
 * on the notes panel (scripts/web-src/private-sites.js, attachNotes). This
 * test goes through all of it with real clients:
 *
 *   the extension, signed out   button, drop and paste ask to sign in, send
 *                               nothing; text still works
 *   the extension, signed in    the button; the hint on it; the frame shown
 *                               while files are dragged across; a picture
 *                               dropped into the text, several at once, one
 *                               beside the note, files that are no pictures;
 *                               a pasted screenshot, pasted text that comes
 *                               with a picture of itself, a picture copied
 *                               in a browser; then a reload and the cloud copy
 *   signing out, and in as someone else: the button asks again, and the next
 *                               picture goes to whoever is signed in now
 *   the web edition, signed in  button, drop, paste; the frame and the
 *                               pictures at other window sizes and with the
 *                               side panel scaled
 *   the web edition on a phone  nothing but the button, as upstream has it
 *
 * The editor is worked with real input: the pointer, the keyboard, the file
 * chooser, and files dragged in from outside the browser. Where a picture
 * lands in a note depends on where the caret was when the pointer left the
 * text. Only a paste is handed to the page as an event with the clipboard's
 * contents: a real one would go through the system clipboard, which belongs
 * to whoever is sitting at this machine.
 *
 * Starts its own backend (throwaway port and DATA_DIR), downloads the
 * extension that backend hands out and loads it into an ISOLATED headless
 * Chrome for Testing profile (never the browser you are using).
 *
 *   node scripts/test-notes.mjs
 *
 * Env: CHROME, CDP_PORT. BASE_URL runs it against a server that is already
 * up instead of starting one; it registers three test accounts there and
 * stores a few dozen small images.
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
/* The paste key as the platform this test (and its browser) runs on writes it. */
const PASTE_KEY = process.platform === "darwin" ? "⌘V" : "Ctrl+V";
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
/* The smallest GIF there is: one white pixel. */
const GIF_BYTES = Buffer.from("47494638396101000100800000ffffff0000002c00000000010001000002024401003b", "hex");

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
  panel() { return __t.one("side-notes"); },
  options() { return __t.one("note-editor-options"); },
  box() { const panel = this.panel(); return panel ? panel.editBox : null; },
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
  /* Points for the pointer, in viewport coordinates. The side sheet can be
   * scaled (Settings, "side panel size"), so distances inside it are taken
   * in its own measure. */
  ratio() { const box = this.box(); return box.getBoundingClientRect().width / box.offsetWidth; },
  pictureButton() { return this.options().shadowRoot.querySelector(".insert-img-wrapper button"); },
  /** The picture button of the toolbar. */
  button() {
    const r = this.pictureButton().getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  },
  /** The part of the panel the note scrolls in. */
  room() { return __t.one("note-editor").shadowRoot.querySelector(".edit-wrapper"); },
  /** The empty end of the note, scrolled into view: a click there puts the
   * caret behind what the note holds. */
  async end() {
    const room = this.room();
    room.scrollTop = room.scrollHeight;
    await this.wait(80);
    const r = this.box().getBoundingClientRect(), v = room.getBoundingClientRect(), k = this.ratio();
    return { x: Math.round(Math.min(r.right, v.right) - 30 * k), y: Math.round(Math.min(r.bottom, v.bottom) - 12 * k) };
  },
  /** The very beginning of the note's first line, scrolled into view. */
  async start() {
    const room = this.room();
    room.scrollTop = 0;
    await this.wait(80);
    const r = this.box().getBoundingClientRect(), v = room.getBoundingClientRect(), k = this.ratio();
    return { x: Math.round(r.left + 3 * k), y: Math.round(Math.max(r.top, v.top) + 12 * k) };
  },
  /** Beside the note: the empty part of the list of notes. */
  beside() {
    const r = this.panel().querySelector(".side-notes-left").getBoundingClientRect(), k = this.ratio();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom - 120 * k) };
  },
  /** The other parts of the panel: its toolbar, the list of notes, its
   * header. Each keeps its content in a shadow root of its own. */
  parts() {
    const middle = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; };
    return [this.options(), __t.one("side-notes-list", this.panel()), __t.one("i-side2-header", this.panel())].map(middle);
  },
  /** Off the panel: the dimmed page to the left of the side sheet. */
  outside() {
    const s = this.sheet();
    return { x: Math.max(5, Math.round(s.left / 2)), y: Math.round(s.top + s.height / 2) };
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
  /** How often the editor has asked for a picture to be uploaded since the
   * page loaded: the note store's upload is the one way a picture leaves
   * the page. (Requests to the upload address do not tell: backups of a
   * signed-in client go there too.) */
  uploads() {
    const store = this.notes();
    if (!store.__asked) {
      const upload = store.upload.bind(store);
      store.__asked = { times: 0 };
      store.upload = (...args) => { store.__asked.times += 1; return upload(...args); };
    }
    return store.__asked.times;
  },
  pictures() {
    const box = this.box();
    return Array.from(box ? box.querySelectorAll(".note-img-wrapper") : []).map((w) => {
      const img = w.querySelector(".main-img");
      return { name: w.dataset.picture || "", uploading: w.classList.contains("uploading"), src: img ? img.src : "",
        width: img ? img.naturalWidth : 0, shown: img ? Math.round(img.getBoundingClientRect().width) : 0 };
    });
  },
  /** After a step that should put \`expected\` more pictures into the note:
   * wait until their uploads have settled one way or the other and they are
   * shown from their addresses on the server. With none expected, give
   * whatever might still happen the time to happen. */
  async settle(expected) {
    const heard = this.heard;
    if (expected) {
      for (let i = 0; i < 120; i++) {
        await this.wait(250);
        const now = this.pictures();
        if ((now.length >= heard.before + expected && !now.some((p) => p.uploading)) || heard.seen.some((m) => m.type === "error" && i > 8)) break;
      }
      for (let i = 0; i < 24 && this.pictures().some((p) => !p.width); i++) await this.wait(250);
      await this.wait(500);
    } else {
      await this.wait(1500);
    }
    return { messages: heard.stop(), pictures: this.pictures(), saved: this.saved(), href: location.href };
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
  /** A paste into the note as the browser hands one over: the clipboard's
   * files and its text forms, at the caret. */
  async paste(pictures, forms) {
    const dt = new DataTransfer();
    for (const p of pictures) dt.items.add(new File([await __img.blob(p.color, p.w, p.h, p.type)], p.name, { type: p.type }));
    for (const [type, value] of Object.entries(forms || {})) dt.setData(type, value);
    let at = getSelection().anchorNode;
    if (at && at.nodeType !== 1) at = at.parentNode;
    if (!at || !this.box().contains(at)) at = this.box();
    at.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true, composed: true }));
    return true;
  },
  /* The frame over the panel while files are dragged across it, measured
   * against the side sheet it belongs to and against the window. */
  sheet() {
    const side = __t.all("i-side2").find((s) => s.contains(this.panel()));
    return side.shadowRoot.querySelector(".content").getBoundingClientRect();
  },
  veil() {
    const el = this.panel().querySelector(".ip-note-drop");
    if (!el) return null;
    const within = (a, b) => a.left >= b.left - 1 && a.top >= b.top - 1 && a.right <= b.right + 1 && a.bottom <= b.bottom + 1;
    const r = el.getBoundingClientRect(), s = this.sheet(), label = el.firstChild.getBoundingClientRect();
    return { text: el.textContent, inSheet: within(r, s), covers: Math.round(100 * (r.width * r.height) / (s.width * s.height)),
      labelInView: label.width > 0 && within(label, { left: 0, top: 0, right: innerWidth, bottom: innerHeight }) };
  },
  /** Do the note and its pictures fit: no picture wider than the note, the
   * note and the toolbar under it inside the window, and a note that is
   * longer than its room scrolls there. */
  layout() {
    const r = this.box().getBoundingClientRect(), bar = this.options().getBoundingClientRect();
    const room = __t.one("note-editor").shadowRoot.querySelector(".edit-wrapper");
    const widest = Math.max(0, ...this.pictures().map((p) => p.shown));
    return { box: Math.round(r.width), widest, picturesFit: widest > 0 && widest <= Math.round(r.width) + 1,
      boxInView: r.left >= -1 && r.right <= innerWidth + 1,
      toolbarInView: bar.height > 0 && bar.top >= 0 && bar.bottom <= innerHeight + 1 && bar.left >= -1 && bar.right <= innerWidth + 1,
      longer: room.scrollHeight - room.clientHeight, scrolls: getComputedStyle(room).overflowY !== "visible" };
  },
  /** Settings -> View -> side panel size. */
  async scale(value) {
    const d = __d.deps();
    d.mobx.i(() => { d.settingStore.setting.view.scaleSide = value; });
    await this.wait(700);
    return getComputedStyle(document.body).getPropertyValue("--side-ratio").trim();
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
  let phone = null;
  try {
    const ext = await fetchExtension(backend.base, EXT_DIR);
    browser = await launch({ profile: PROFILE, port: PORT, extensionDir: ext });
    const origin = `chrome-extension://${await browser.extensionId()}`;
    page = await browser.newPage(`${origin}/newtab/index.html`);
    const boot = async (p, panels = true) => {
      await p.front();
      await p.waitFor("!!(window.__IPS && window.__IPS.state().ready && customElements.get('icons-custom'))", 40000, "new tab ready");
      for (const src of [PAGE_HELPERS, DRIVER, IMAGE_HELPERS, NOTES_DRIVER]) await p.eval(src);
      await p.eval("__n.uploads()");
      if (panels) await p.waitFor("!!__t.one('side-setting') && !!__t.one('icons-custom') && !!__d.gear()", 40000, "panels created");
      await sleep(1200);
    };
    const ev = (code) => page.eval(code);
    /* What a page asked of the server since a mark: the addresses it
     * requested, as the browser reports them when they go out. */
    const mark = (p) => p.requests.length;
    const since = (p, from, re) => p.requests.slice(from).filter((r) => re.test(r));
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
      return Object.assign({ chooser }, await p.eval(`__n.settle(${chooser ? 1 : 0})`));
    };
    /** Drag `files` in from outside the browser to a point and hold them
     * there: the frame the panel shows meanwhile. */
    const hold = async (p, at, files) => {
      await p.dragFiles("dragEnter", at.x, at.y, files);
      await p.dragFiles("dragOver", at.x, at.y, files);
      return p.eval("__n.veil()");
    };
    /** Move the drag off the panel and give it up: what is left of the frame. */
    const leave = async (p, files) => {
      const off = await p.eval("__n.outside()");
      await p.dragFiles("dragOver", off.x, off.y, files);
      await sleep(150);
      const veil = await p.eval("__n.veil()");
      await p.dragFiles("dragCancel", off.x, off.y, files);
      return veil;
    };
    /** Drag `files` in and drop them at a point; `expected` of them should
     * end up in the note. */
    const drop = async (p, at, files, expected = files.length) => {
      await p.eval("__n.listen()");
      const veil = await hold(p, at, files);
      await p.dragFiles("drop", at.x, at.y, files);
      return Object.assign({ veil }, await p.eval(`__n.settle(${expected})`));
    };
    /** Paste at the caret: pictures as the clipboard holds them, and its text forms. */
    const paste = async (p, pictures, forms = {}, expected = pictures.length) => {
      await p.eval("__n.listen()");
      await p.eval(`__n.paste(${JSON.stringify(pictures)}, ${JSON.stringify(forms)})`);
      return p.eval(`__n.settle(${expected})`);
    };
    const shot = (w, color = "#777") => ({ name: "image.png", type: "image/png", color, w, h: 120 });
    /** A picture a step added: in the note for good, in this account's space, shown from the server. */
    const kept = (pic, uid, width = 320) => !!pic && !pic.uploading && stored(uid).test(pic.src) && stored(uid).exec(pic.src)[1] === pic.name && pic.width === width;
    const asksToSignIn = (r) => r.messages.length === 1 && r.messages[0].type === "message" && r.messages[0].button;
    /* The pictures the note should hold by now, in the order they went in. */
    const known = [];
    const fresh = (r) => r.pictures.filter((p) => !known.includes(p.src));
    const keep = (r) => { for (const p of fresh(r)) known.push(p.src); };
    const text = (p, key) => p.eval(`window.__IPS.t(${JSON.stringify(key)})`);
    await boot(page);

    fs.rmSync(FILES, { recursive: true, force: true });
    fs.mkdirSync(FILES, { recursive: true });
    const file = (name) => path.join(FILES, name);
    const PNG = await saveImage(page, file("photo.png"), "#3b7", 320, 200);
    const JPG = await saveImage(page, file("photo.jpg"), "#b63", 320, 200, "image/jpeg");
    const OTHER = await saveImage(page, file("other.png"), "#36b", 320, 200);
    const WEBP = await saveImage(page, file("dropped.webp"), "#a3a", 300, 120, "image/webp");
    const FIRST = await saveImage(page, file("first.png"), "#3aa", 290, 120);
    const BESIDE = await saveImage(page, file("beside.png"), "#aa3", 280, 120);
    const MIXED = await saveImage(page, file("mixed.png"), "#a33", 275, 120);
    const AFTER = await saveImage(page, file("after.png"), "#33a", 285, 120);
    const GIF = file("second.gif");
    fs.writeFileSync(GIF, GIF_BYTES);
    const TXT = file("readme.txt");
    fs.writeFileSync(TXT, "not a picture\n");
    const BROKEN = file("broken.png");
    fs.writeFileSync(BROKEN, "a picture by name only\n");
    const NAMELESS = file("scan");
    fs.copyFileSync(PNG, NAMELESS);

    /* ---- the extension, signed out ----------------------------------- */
    const helper = await ev("window.__IPS._.upload()");
    report("the extension, signed out to begin with", helper.extension && (await ev("__n.user().isLogin")) === false, helper);
    const opened = await ev("__n.open()");
    const typed = await type(page, TEXT);
    report("signed out: the notes panel opens and a note takes text", opened && typed.includes(TEXT), { opened, typed: typed.slice(0, 120) });
    let from = mark(page);
    const gate = await picture(page, PNG);
    report("signed out: the picture button asks to sign in instead of opening the file chooser",
      gate.chooser === false && asksToSignIn(gate) && gate.pictures.length === 0, gate);
    const gateDrop = await drop(page, await ev("__n.end()"), [PNG], 0);
    const gatePaste = await paste(page, [shot(250)], {}, 0);
    report("signed out: a picture dropped on the panel and one pasted into the note ask the same",
      asksToSignIn(gateDrop) && gateDrop.pictures.length === 0 && asksToSignIn(gatePaste) && gatePaste.pictures.length === 0, { gateDrop, gatePaste });
    report("signed out: nothing is asked of the server, and nothing reads as an expired session",
      since(page, from, UPLOAD).length === 0 && !page.requests.some((r) => r.includes("/v2/refresh_token")) &&
      (await ev("__n.user().isExpired")) === false, since(page, from, UPLOAD));
    const dialog = await ev("__n.follow()");
    report("signed out: the message's button opens the sign-in dialog", dialog.pressed && dialog.open && dialog.form, dialog);

    /* ---- the extension, signed in: the button ------------------------ */
    const stamp = Date.now();
    const alice = await backend.register(`notes-a-${stamp}@example.com`, PASSWORD);
    const bob = await backend.register(`notes-b-${stamp}@example.com`, PASSWORD);
    const inA = await ev(`__n.signIn(${JSON.stringify(alice.user.email)}, ${JSON.stringify(PASSWORD)})`);
    report("sign in as the first account", inA.isLogin && inA.uid === alice.user.uid, inA);
    const uid = alice.user.uid;
    await ev("__n.open()");
    await type(page, MORE);

    from = mark(page);
    const png = await picture(page, PNG);
    report("signed in: the picture button opens the file chooser", png.chooser === true && !png.messages.some((m) => m.button), png.messages);
    report("signed in: the picture is uploaded and stays in the note",
      png.messages.length === 0 && png.pictures.length === 1 && kept(png.pictures[0], uid) &&
      png.saved.includes(png.pictures[0].src), png);
    keep(png);
    const first = known[0] || "";
    const sent = since(page, from, UPLOAD);
    report("...through the token that takes a session, into the account's own space, served as an image",
      sent.some((r) => r.includes("/v2/upload/public_private_token?type=infinity-notes-img")) && sent.some((r) => r.includes("/oss-upload")) &&
      (await probe(page, first)).type === "image/png", sent);

    const jpg = await picture(page, JPG);
    const second = jpg.pictures[1] ? jpg.pictures[1].src : "";
    report("signed in: a JPEG is kept the same way, next to the first picture and the text",
      jpg.chooser === true && jpg.messages.length === 0 && jpg.pictures.length === 2 && kept(jpg.pictures[1], uid) &&
      second !== first && jpg.pictures[0].src === first && [TEXT + MORE, first, second].every((s) => jpg.saved.includes(s)) &&
      (await probe(page, second)).type === "image/jpeg", jpg);
    keep(jpg);

    /* ---- the extension, signed in: dragging files in ----------------- */
    const at = await ev("__n.button()");
    await page.hover(at.x, at.y);
    await sleep(300);
    const hint = await ev("__n.pictureButton().title");
    report("the picture button says what else works, with this platform's paste key",
      hint === (await text(page, "notePictureHint")).replace("{key}", PASTE_KEY) && hint.includes(PASTE_KEY), hint);

    const frame = await hold(page, await ev("__n.end()"), [WEBP]);
    const across = [];
    for (const part of await ev("__n.parts()")) {
      await page.dragFiles("dragOver", part.x, part.y, [WEBP]);
      await sleep(120);
      across.push((await ev("__n.veil()")) !== null);
    }
    const left = await leave(page, [WEBP]);
    report("files dragged across the panel put a frame over it, which stays from one part of the panel to the next and goes when the drag leaves it",
      !!frame && frame.text === await text(page, "notePictureDrop") && frame.inSheet && frame.covers >= 85 && frame.labelInView &&
      across.length === 3 && across.every(Boolean) && left === null, { frame, across, left });
    const held = await hold(page, await ev("__n.end()"), [WEBP]);
    await page.dragFiles("dragCancel", 0, 0, [WEBP]);
    await sleep(2000);
    report("...and by itself when a drag ends without a word to the page", !!held && (await ev("__n.veil()")) === null, held);

    const inText = await drop(page, await ev("__n.start()"), [WEBP]);
    report("a picture dropped into the text lands where it was dropped",
      inText.messages.length === 0 && fresh(inText).length === 1 && kept(fresh(inText)[0], uid, 300) &&
      inText.saved.indexOf(fresh(inText)[0].src) < inText.saved.indexOf(TEXT) && (await probe(page, fresh(inText)[0].src)).type === "image/webp",
      { veil: inText.veil, messages: inText.messages, fresh: fresh(inText), saved: inText.saved.slice(0, 260) });
    keep(inText);

    const two = await drop(page, await ev("__n.end()"), [FIRST, GIF]);
    report("two pictures dropped together both stay, in their order, at the end of the note",
      two.messages.length === 0 && fresh(two).length === 2 && kept(fresh(two)[0], uid, 290) && kept(fresh(two)[1], uid, 1) &&
      two.pictures.slice(-2).every((p, i) => p.src === fresh(two)[i].src) && (await probe(page, fresh(two)[1].src)).type === "image/gif",
      { messages: two.messages, fresh: fresh(two), last: two.pictures.slice(-2).map((p) => p.name) });
    keep(two);

    const aside = await drop(page, await ev("__n.beside()"), [BESIDE]);
    report("a picture dropped beside the note goes to the end of it",
      aside.messages.length === 0 && fresh(aside).length === 1 && kept(fresh(aside)[0], uid, 280) &&
      aside.pictures[aside.pictures.length - 1].src === fresh(aside)[0].src, { messages: aside.messages, fresh: fresh(aside) });
    keep(aside);

    let asked = await ev("__n.uploads()");
    const refused = await drop(page, await ev("__n.beside()"), [TXT], 0);
    const cleared = await page.waitFor("__n.veil() === null", 4000, "frame gone").catch(() => false);
    report("a file that is no picture is refused while it is dragged, and dropping it leaves the page and the note alone",
      !!refused.veil && refused.veil.text === await text(page, "notePictureOnly") && fresh(refused).length === 0 &&
      refused.pictures.length === known.length && refused.href === `${origin}/newtab/index.html` &&
      (await ev("__n.uploads()")) === asked && cleared === true,
      { veil: refused.veil, messages: refused.messages, href: refused.href, pictures: refused.pictures.length, cleared });

    const mixed = await drop(page, await ev("__n.end()"), [MIXED, TXT], 1);
    report("a picture dropped together with another file stays, and the page says what it does not take",
      fresh(mixed).length === 1 && kept(fresh(mixed)[0], uid, 275) &&
      mixed.messages.length === 1 && mixed.messages[0].type === "error" && mixed.messages[0].text === await text(page, "notePictureOnly"),
      { messages: mixed.messages, fresh: fresh(mixed) });
    keep(mixed);

    const broken = await drop(page, await ev("__n.end()"), [BROKEN, AFTER], 1);
    report("a file that is a picture by name only is turned away, and the picture after it still goes in",
      fresh(broken).length === 1 && kept(fresh(broken)[0], uid, 285) &&
      broken.messages.length === 1 && broken.messages[0].type === "error" && broken.messages[0].text === await text(page, "notePictureOnly"),
      { messages: broken.messages, fresh: fresh(broken) });
    keep(broken);

    asked = await ev("__n.uploads()");
    const untyped = await drop(page, await ev("__n.end()"), [NAMELESS], 0);
    report("a file whose type cannot be told while it is dragged is let in as far as the drop, and turned away there",
      !!untyped.veil && untyped.veil.text === await text(page, "notePictureDrop") && fresh(untyped).length === 0 &&
      untyped.messages.length === 1 && untyped.messages[0].type === "error" && untyped.messages[0].text === await text(page, "notePictureOnly") &&
      (await ev("__n.uploads()")) === asked, { veil: untyped.veil, messages: untyped.messages });

    /* ---- the extension, signed in: pasting --------------------------- */
    await type(page, " then");
    const pasted = await paste(page, [shot(270)]);
    report("a pasted picture (a screenshot) goes in at the caret",
      pasted.messages.length === 0 && fresh(pasted).length === 1 && kept(fresh(pasted)[0], uid, 270) &&
      pasted.saved.indexOf("then") > 0 && pasted.saved.indexOf("then") < pasted.saved.indexOf(fresh(pasted)[0].src),
      { messages: pasted.messages, fresh: fresh(pasted) });
    keep(pasted);

    asked = await ev("__n.uploads()");
    const words = await paste(page, [shot(265)], { "text/html": "<p>quarterly <b>numbers</b></p>", "text/plain": "quarterly numbers" }, 0);
    report("text copied from a document goes in as text, although a picture of it comes along",
      fresh(words).length === 0 && words.pictures.length === known.length && words.saved.includes("quarterly") &&
      (await ev("__n.uploads()")) === asked, { messages: words.messages, saved: words.saved.slice(-160) });

    const copied = await paste(page, [shot(260)], { "text/html": '<meta charset="utf-8"><img src="https://elsewhere.example/cat.png" alt="cat">' });
    report("a picture copied in a browser is stored in the account, not linked to where it came from",
      copied.messages.length === 0 && fresh(copied).length === 1 && kept(fresh(copied)[0], uid, 260) &&
      !copied.saved.includes("elsewhere.example"), { messages: copied.messages, fresh: fresh(copied) });
    keep(copied);

    /* ---- a reload, and the cloud copy -------------------------------- */
    await sleep(4500); // let the pending backup of the note go out
    await page.send("Page.reload", {});
    await sleep(2500);
    await boot(page);
    await ev("__n.open()");
    await page.waitFor(`__n.pictures().length === ${known.length} && __n.pictures().every((p) => p.width > 0)`, 15000, "pictures after reload").catch(() => null);
    const again = await ev("__n.pictures()");
    report(`after a reload the note still shows all ${known.length} pictures`,
      again.length === known.length && known.every((src) => again.some((p) => p.src === src)) && again.every((p) => !p.uploading && p.width > 0),
      again.map((p) => `${p.name}:${p.width}`));

    /* The note's cloud copy is what another device of the account gets. */
    const cloudNote = async () => {
      const headers = { Authorization: `Bearer ${alice.token}` };
      const dl = await fetch(`${backend.base}/v2/sync/download_url?id=latest&type=auto&keys=note`, { headers }).then((r) => r.json());
      const entry = dl && dl.code === 0 && Array.isArray(dl.data) ? dl.data.find((f) => f.fileKey === "note") : null;
      return entry ? JSON.stringify(await fetch(entry.url).then((r) => r.json())) : "";
    };
    let cloud = "";
    for (let i = 0; i < 40 && !known.every((src) => cloud.includes(src)); i++) { await sleep(500); cloud = await cloudNote(); }
    report("the note's cloud copy carries every one of them", known.length === 10 && known.every((src) => cloud.includes(src)),
      `${known.filter((src) => cloud.includes(src)).length} of ${known.length}`);

    /* ---- signing out, and in as someone else ------------------------- */
    const out = await ev("__n.signOut()");
    await ev("__n.open()");
    const gateAgain = await picture(page, OTHER);
    report("after signing out the picture button asks to sign in again",
      out.isLogin === false && gateAgain.chooser === false && asksToSignIn(gateAgain) && gateAgain.pictures.length === known.length, gateAgain.messages);
    report("...and the pictures already in the note are still shown (their address takes no session)",
      gateAgain.pictures.length === known.length && gateAgain.pictures.every((p) => p.width > 0) &&
      !!first && (await probe(page, first)).status === 200, gateAgain.pictures.map((p) => `${p.name}:${p.width}`));

    const inB = await ev(`__n.signIn(${JSON.stringify(bob.user.email)}, ${JSON.stringify(PASSWORD)})`);
    await ev("__n.open()");
    const theirs = await picture(page, OTHER);
    report("signed in as someone else, a picture goes to that account, not the previous one",
      inB.uid === bob.user.uid && theirs.chooser === true && theirs.messages.length === 0 && fresh(theirs).length === 1 &&
      kept(fresh(theirs)[0], bob.user.uid), { inB, messages: theirs.messages, fresh: fresh(theirs) });

    report("new tab: no console exception", page.exceptions.length === 0,
      page.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
    await page.screenshot("/tmp/infinity-notes-extension.png");

    /* ---- the web edition, signed in ---------------------------------- */
    web = await browser.newPage(`${backend.base}/user-register/index.html`);
    await web.waitFor("document.readyState === 'complete' && !!document.getElementById('register-form')", 20000, "sign-up page");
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
    known.length = 0;
    const webOpened = await web.eval("__n.open()");
    const webTyped = await type(web, TEXT);
    const webPng = await picture(web, PNG);
    report("web: a picture from the button is uploaded and stays in the note",
      webOpened && webPng.chooser === true && webPng.messages.length === 0 && webPng.pictures.length === 1 &&
      kept(webPng.pictures[0], who.uid) && webTyped.includes(TEXT) && [TEXT, webPng.pictures[0].src].every((s) => webPng.saved.includes(s)),
      { webOpened, webPng });
    keep(webPng);
    const webDrop = await drop(web, await web.eval("__n.end()"), [WEBP]);
    keep(webDrop);
    const webPaste = await paste(web, [shot(270)]);
    report("web: a dropped and a pasted picture stay as well",
      webDrop.messages.length === 0 && webDrop.pictures.length === 2 && kept(webDrop.pictures[1], who.uid, 300) &&
      webPaste.messages.length === 0 && fresh(webPaste).length === 1 && kept(fresh(webPaste)[0], who.uid, 270),
      { drop: { veil: webDrop.veil, messages: webDrop.messages }, paste: { messages: webPaste.messages, fresh: fresh(webPaste) } });
    keep(webPaste);

    /* Other window sizes and pixel densities (the narrow one has the list
     * above the note, as on a phone, but a mouse), and the side panel scaled. */
    const sizes = [[1920, 1080, 1, 1], [1366, 768, 1, 1], [1280, 720, 2, 1], [820, 600, 1, 1], [600, 800, 1, 1],
      [1440, 900, 1, 0.6], [1440, 900, 1, 1.2]];
    const fits = [];
    for (const [width, height, deviceScaleFactor, scale] of sizes) {
      await web.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false });
      const ratio = await web.eval(`__n.scale(${scale})`);
      const veil = await hold(web, await web.eval("__n.end()"), [PNG]);
      const gone = (await leave(web, [PNG])) === null;
      const layout = await web.eval("__n.layout()");
      const ok = Number(ratio) === scale && !!veil && veil.inSheet && veil.covers >= 85 && veil.labelInView && gone &&
        layout.picturesFit && layout.boxInView && layout.toolbarInView;
      fits.push({ size: `${width}x${height}@${deviceScaleFactor} side ${scale}`, ok, ratio, veil, gone, layout });
    }
    report("web: at other window sizes and with the side panel scaled, the frame covers the panel and the note, its pictures and its toolbar fit",
      fits.every((f) => f.ok), fits.filter((f) => !f.ok).length ? fits.filter((f) => !f.ok) : fits.map((f) => `${f.size}: frame ${f.veil.covers}%, widest picture ${f.layout.widest} in ${f.layout.box}`));
    const small = await drop(web, await web.eval("__n.start()"), [FIRST]);
    report("web: with the side panel scaled, a picture still lands in the text where it was dropped",
      small.messages.length === 0 && fresh(small).length === 1 && kept(fresh(small)[0], who.uid, 290) &&
      small.saved.indexOf(fresh(small)[0].src) < small.saved.indexOf(TEXT), { messages: small.messages, fresh: fresh(small), saved: small.saved.slice(0, 200) });
    keep(small);
    await web.eval("__n.scale(1)");
    await web.send("Emulation.clearDeviceMetricsOverride", {});

    /* Failed paste while text is selected must keep the selected text intact,
     * and switching notes mid-upload on a single image must bind to Note A. */
    const failCheck = await (async () => {
      const beforeSaved = await web.eval("__n.saved()");
      const selected = await web.eval(`(() => {
        const b = __n.box();
        b.focus();
        const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        let node = null;
        while ((node = walker.nextNode())) {
          const idx = node.nodeValue.indexOf(${JSON.stringify(TEXT)});
          if (idx >= 0) {
            const range = document.createRange();
            range.setStart(node, idx);
            range.setEnd(node, idx + ${TEXT.length});
            const sel = getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            return sel.toString();
          }
        }
        return "";
      })()`);
      await web.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      const res = await paste(web, [shot(255)], {}, 0);
      await web.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await sleep(400);
      const afterHtml = await web.eval("__n.box().innerHTML");
      const afterSaved = await web.eval("__n.saved()");
      return {
        selected,
        beforeHas: beforeSaved.includes(TEXT),
        afterHasDom: afterHtml.includes(TEXT) && !afterHtml.includes("uploading"),
        afterHasSaved: afterSaved.includes(TEXT),
        messages: res.messages,
      };
    })();
    report("web: failed paste upload preserves selected text without leaving an uploading stub",
      failCheck.selected === TEXT && failCheck.beforeHas && failCheck.afterHasDom && failCheck.afterHasSaved &&
      failCheck.messages.some((m) => m.type === "error"), failCheck);

    const switchCheck = await (async () => {
      const ids = await web.eval(`(async () => {
        await __n.notes().add({ title: "SwitchTargetB", content: "<p>TargetB</p>" });
        const idB = __n.notes().checkedNote.id;
        await __n.notes().add({ title: "SwitchSourceA", content: "<p>SourceA</p>" });
        const idA = __n.notes().checkedNote.id;
        return { idA, idB };
      })()`);
      await sleep(500);
      await web.send("Network.emulateNetworkConditions", { offline: false, latency: 900, downloadThroughput: -1, uploadThroughput: -1 });
      const pt = await web.eval("__n.end()");
      for (const e of ["dragEnter", "dragOver", "drop"]) await web.dragFiles(e, pt.x, pt.y, [PNG]);
      await web.waitFor("!!__n.box().querySelector('.note-img-wrapper.uploading')", 5000, "single upload placeholder");
      await web.eval(`__n.notes().updateId(${JSON.stringify(ids.idB)})`);
      await sleep(4000);
      await web.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await sleep(1000);
      const res = await web.eval(`(() => {
        const list = __n.notes().list;
        const a = list.find((n) => n.id === ${JSON.stringify(ids.idA)});
        const b = list.find((n) => n.id === ${JSON.stringify(ids.idB)});
        return { a: a ? a.content : "", b: b ? b.content : "" };
      })()`);
      // Restore focus back to the original note with the 4 pictures for the phone checks below.
      await web.eval(`(() => {
        const orig = __n.notes().list.find((n) => String(n.content || "").includes(${JSON.stringify(TEXT)}));
        if (orig) __n.notes().updateId(orig.id);
      })()`);
      await sleep(400);
      return res;
    })();
    report("web: single-image upload switched mid-flight lands in original Note A and leaves Note B clean",
      switchCheck.a.includes("note-img-wrapper") && !switchCheck.a.includes("uploading") &&
      !switchCheck.b.includes("note-img-wrapper"), switchCheck);

    report("web: no console exception", web.exceptions.length === 0,
      web.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
    await web.screenshot("/tmp/infinity-notes-web.png");
    await sleep(4500); // let the pending backup go out before another page of this account opens
    await web.close();
    web = null;

    /* ---- the web edition on a phone ---------------------------------- */
    phone = await browser.newPage("about:blank");
    await phone.send("Emulation.setUserAgentOverride", { userAgent: PHONE, platform: "iPhone" });
    await phone.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await phone.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await phone.navigate(`${backend.base}/`, 2500);
    await boot(phone, false);
    await sleep(2500);
    const onPhone = await phone.eval("(() => { const u = __n.user(); return Object.assign({ isLogin: u.isLogin, uid: u.userInfo && u.userInfo.uid, width: innerWidth }, window.__IPS._.notes()); })()");
    known.length = 0;
    const phoneOpened = await phone.eval("__n.open()");
    for (const p of await phone.eval("__n.pictures()")) known.push(p.src);
    asked = await phone.eval("__n.uploads()");
    const phoneDrop = await drop(phone, await phone.eval("__n.start()"), [PNG], 0);
    const phonePaste = await paste(phone, [shot(250)], {}, 0);
    const tap = await phone.eval("__n.button()");
    await phone.hover(tap.x, tap.y);
    await sleep(300);
    report("phone: without a fine pointer the panel is as upstream has it: no frame, nothing dropped or pasted is taken, no hint",
      onPhone.isLogin === true && onPhone.uid === who.uid && onPhone.finePointer === false && phoneOpened && known.length === 4 &&
      phoneDrop.veil === null && fresh(phoneDrop).length === 0 && phoneDrop.messages.length === 0 &&
      fresh(phonePaste).length === 0 && phonePaste.messages.length === 0 && phonePaste.pictures.length === known.length &&
      (await phone.eval("__n.uploads()")) === asked && (await phone.eval("__n.pictureButton().title")) === "" &&
      phonePaste.href === `${backend.base}/`, { onPhone, phoneOpened, known: known.length, drop: phoneDrop.messages, paste: phonePaste.messages });
    const phoneLayout = await phone.eval("__n.layout()");
    report("phone: a note longer than the screen scrolls in its place, with its pictures fitting and the toolbar still in reach",
      phoneLayout.longer > 0 && phoneLayout.scrolls && phoneLayout.picturesFit && phoneLayout.boxInView && phoneLayout.toolbarInView, phoneLayout);
    const phonePng = await picture(phone, OTHER);
    report("phone: the button puts a picture into the note as before",
      phonePng.chooser === true && phonePng.messages.length === 0 && fresh(phonePng).length === 1 && kept(fresh(phonePng)[0], who.uid),
      { chooser: phonePng.chooser, messages: phonePng.messages, fresh: fresh(phonePng) });
    report("phone: no console exception", phone.exceptions.length === 0,
      phone.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
    await phone.screenshot("/tmp/infinity-notes-phone.png");
  } catch (e) {
    report("run completed", false, String(e && e.stack || e).slice(0, 900));
    try { if (phone || web || page) await (phone || web || page).screenshot("/tmp/infinity-notes-fail.png"); } catch (err) { /* ignore */ }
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
