// Unit tests for scripts/web-src/private-sites.js (folder choice for added
// links + the secret garden). The helper is one file shared by the new-tab
// page, the toolbar popup and the extension service worker; here it runs in
// against a bare global object, like in the service worker (no DOM, no stores).
// Run: node --test scripts/test-sites-unit.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SOURCE = fs.readFileSync(path.join(ROOT, "scripts", "web-src", "private-sites.js"), "utf8");

/** Load a fresh copy of the helper with `root` as its global object (the
 * helper only reaches globals through it). Same realm as the tests, so
 * deepEqual compares the arrays it returns structurally. */
const run = new Function("self", SOURCE);
function load(extra = {}) {
  const root = Object.assign({ navigator: { language: "zh-CN" } }, extra);
  run(root);
  return root.__IPS;
}
const IPS = load();
const { GARDEN_KEY, GARDEN_UUID, GARDEN_ID } = IPS;
const link = (n, t = 1) => ({ id: `siteId-${n}`, uuid: `site-${n}`, type: "web", name: n, target: `https://${n}.example/`, updatetime: t });
const folder = (id, name, kids) => ({ id, uuid: `folder-${id}`, name, children: kids, updatetime: 1 });
const garden = (kids, t = 1) => ({ id: GARDEN_ID, uuid: GARDEN_UUID, name: "秘密花园", children: kids, updatetime: t });
const urls = (items) => items.map((x) => x.target);

test("helper: loads without a DOM and is idempotent", () => {
  assert.equal(typeof IPS.placeInData, "function");
  const root = { navigator: { language: "en-US" } };
  run(root);
  const first = root.__IPS;
  run(root);
  assert.equal(root.__IPS, first);
  assert.equal(IPS.folderField({}, {}), ""); // no document: the form simply has no field
});

test("text: follows the UI language, English fallback", () => {
  assert.equal(load({ navigator: { language: "zh-CN" } }).t("secretGarden"), "秘密花园");
  assert.equal(load({ navigator: { language: "zh-TW" } }).t("secretGarden"), "秘密花園");
  assert.equal(load({ navigator: { language: "de-DE" } }).t("secretGarden"), "Secret Garden");
  assert.equal(load({ navigator: { language: "en" }, chrome: { i18n: { getUILanguage: () => "zh_CN" } } }).t("folder"), "文件夹");
  assert.equal(IPS.t("no-such-key"), "no-such-key");
});

test("takeFolder: removes the transient choice from the value", () => {
  const v = { name: "a", __ipFolder: "folderId-1" };
  assert.equal(IPS.takeFolder(v), "folderId-1");
  assert.equal("__ipFolder" in v, false);
  assert.equal(IPS.takeFolder({ name: "a" }), undefined); // field absent: unchanged behaviour
  const none = { __ipFolder: undefined };
  assert.equal(IPS.takeFolder(none), undefined);
  assert.equal("__ipFolder" in none, false);
  assert.equal(IPS.takeFolder({ __ipFolder: "" }), "");
  assert.equal(IPS.takeFolder(null), undefined);
});

test("folderList: no-folder first, garden last and always present", () => {
  const sites = [[link("a"), folder("f1", "工作", [link("b"), link("c")])], [folder("f2", "工作", [link("d"), link("e")]), garden([link("g")])]];
  const list = IPS._.folderList(sites);
  assert.deepEqual(list.map((o) => o.key), ["", "f1", "f2", GARDEN_KEY]);
  assert.deepEqual(list.map((o) => o.name), ["不放入文件夹", "工作", "工作 (2)", "秘密花园"]);
  // hidden garden (not in sites) is still offered; an empty profile too
  assert.deepEqual(IPS._.folderList([[link("a")]]).map((o) => o.key), ["", GARDEN_KEY]);
  assert.deepEqual(IPS._.folderList(undefined).map((o) => o.key), ["", GARDEN_KEY]);
});

test("placeInData (service worker): chosen folder, shown garden, hidden garden", () => {
  const data = { sites: [[link("a"), folder("f1", "工作", [link("b"), link("c")])]], secretGarden: null };
  const s1 = Object.assign(link("n1"), { __ipFolder: "f1" });
  assert.equal(IPS.placeInData(data, s1), true);
  assert.deepEqual(urls(data.sites[0][1].children), ["https://b.example/", "https://c.example/", "https://n1.example/"]);
  assert.equal("__ipFolder" in s1, false);

  // garden hidden / never created: goes to the stash, not to the grid
  const s2 = Object.assign(link("n2"), { __ipFolder: GARDEN_KEY });
  assert.equal(IPS.placeInData(data, s2), true);
  assert.equal(data.sites.flat().some((x) => x.uuid === GARDEN_UUID), false);
  assert.deepEqual(urls(data.secretGarden.folder.children), ["https://n2.example/"]);
  assert.equal(data.secretGarden.folder.uuid, GARDEN_UUID);
  const s3 = Object.assign(link("n3"), { __ipFolder: GARDEN_KEY });
  IPS.placeInData(data, s3);
  assert.deepEqual(urls(data.secretGarden.folder.children), ["https://n2.example/", "https://n3.example/"]);

  // garden shown: goes into the folder on the grid
  const shown = { sites: [[garden([link("g1")])]], secretGarden: null };
  IPS.placeInData(shown, Object.assign(link("n4"), { __ipFolder: GARDEN_KEY }));
  assert.deepEqual(urls(shown.sites[0][0].children), ["https://g1.example/", "https://n4.example/"]);
  assert.equal(shown.secretGarden, null);
});

test("placeInData: no choice or a vanished folder falls back to the default append", () => {
  const data = { sites: [[link("a")]] };
  assert.equal(IPS.placeInData(data, link("n1")), false);
  assert.equal(IPS.placeInData(data, Object.assign(link("n2"), { __ipFolder: "" })), false);
  const gone = Object.assign(link("n3"), { __ipFolder: "folderId-gone" });
  assert.equal(IPS.placeInData(data, gone), false);
  assert.equal("__ipFolder" in gone, false); // never stored, even on fallback
  assert.equal(data.sites[0].length, 1);
  assert.equal(IPS.placeInData(null, Object.assign(link("n4"), { __ipFolder: "f1" })), false);
  assert.equal(IPS.placeInData({ sites: "nope" }, Object.assign(link("n5"), { __ipFolder: "f1" })), false);
});

test("unionGarden: by id, newer link wins, first argument's order first", () => {
  const a = garden([link("x", 5), link("y", 1)], 10);
  const b = garden([link("y", 9), link("z", 1)], 20);
  b.name = "改名";
  const u = IPS._.unionGarden(a, b);
  assert.deepEqual(urls(u.children), ["https://x.example/", "https://y.example/", "https://z.example/"]);
  assert.equal(u.children[1].updatetime, 9);
  assert.equal(u.name, "改名"); // name follows the newer folder
  assert.equal(a.children.length, 2); // inputs untouched
  assert.equal(IPS._.unionGarden(null, null), null);
  assert.deepEqual(urls(IPS._.unionGarden(null, b).children), ["https://y.example/", "https://z.example/"]);
});

test("takeGarden / insertAt: out of the grid and back to the same place", () => {
  const sites = [[link("a"), link("b")], [link("c"), garden([link("g")]), link("d")]];
  const taken = IPS._.takeGarden(sites);
  assert.deepEqual(taken.pos, [1, 1]);
  assert.deepEqual(urls(sites[1]), ["https://c.example/", "https://d.example/"]);
  assert.equal(IPS._.takeGarden(sites), null);
  assert.equal(IPS._.insertAt(sites, taken.pos, taken.folder), 1);
  assert.equal(sites[1][1].uuid, GARDEN_UUID);
  // clamped when the grid shrank meanwhile
  const small = [[link("a")]];
  assert.equal(IPS._.insertAt(small, [3, 7], garden([])), 1);
  assert.equal(small[1][0].uuid, GARDEN_UUID);
  const page = [[link("a")]];
  IPS._.insertAt(page, [0, 99], garden([]));
  assert.equal(page[0][1].uuid, GARDEN_UUID);
  const empty = [];
  assert.equal(IPS._.insertAt(empty, null, garden([])), 0);
  assert.equal(empty[0][0].uuid, GARDEN_UUID);
  // duplicates (two devices each created one) collapse into one
  const dup = [[garden([link("p")]), link("a"), garden([link("q")])]];
  const one = IPS._.takeGarden(dup);
  assert.deepEqual(urls(one.folder.children), ["https://p.example/", "https://q.example/"]);
  assert.equal(dup[0].length, 1);
});

test("locate: grid, folder child, missing", () => {
  const sites = [[link("a"), folder("f1", "F", [link("b"), link("c")])]];
  assert.deepEqual(IPS._.locate(sites, "siteId-a").indexs, [0, 0]);
  const child = IPS._.locate(sites, "siteId-c");
  assert.deepEqual(child.indexs, [0, 1, 1]);
  assert.equal(child.folder.id, "f1");
  assert.equal(IPS._.locate(sites, "nope"), null);
  assert.equal(IPS._.locate(sites, ""), null);
});

/* The merge hooks run inside the upstream mergeRemote; with no stores
 * attached (as here) the switch counts as off, so the garden ends up in the
 * stash. The browser tests cover the "on" side with the real stores. */
test("beforeMerge/afterMerge: the garden never reaches the upstream merge", () => {
  const store = { sites: [[link("a"), garden([link("l1")])]], secretGarden: null, finishingSites() {} };
  const remote = { sites: [[link("a"), garden([link("r1")]), link("b")]], secretGarden: null };
  const ctx = IPS.beforeMerge(store, remote, true);
  assert.equal(store.sites.flat().some((x) => x.uuid === GARDEN_UUID), false);
  assert.equal(remote.sites.flat().some((x) => x.uuid === GARDEN_UUID), false);
  assert.deepEqual(urls(ctx.folder.children), ["https://r1.example/"]); // overwrite: remote wins
  assert.deepEqual(ctx.pos, [0, 1]);
  store.sites = remote.sites;
  IPS.afterMerge(store, ctx);
  assert.deepEqual(urls(store.secretGarden.folder.children), ["https://r1.example/"]);
  assert.equal(store.sites.flat().some((x) => x.uuid === GARDEN_UUID), false);
});

test("beforeMerge: merge mode unions, old clients do not delete, known-empty does", () => {
  const local = () => ({ sites: [[link("a")]], secretGarden: { folder: garden([link("l1"), link("both")]), pos: [0, 1] }, finishingSites() {} });
  // merge mode: both sides kept
  let ctx = IPS.beforeMerge(local(), { sites: [[link("a")]], secretGarden: { folder: garden([link("both"), link("r1")]), pos: [2, 0] } }, false);
  assert.deepEqual(urls(ctx.folder.children).sort(), ["https://both.example/", "https://l1.example/", "https://r1.example/"]);
  assert.deepEqual(ctx.pos, [2, 0]);
  // overwrite from a backup that predates the feature (no key): keep local
  ctx = IPS.beforeMerge(local(), { sites: [[link("a")]] }, true);
  assert.deepEqual(urls(ctx.folder.children), ["https://l1.example/", "https://both.example/"]);
  // overwrite from a client that knows the feature and has no garden: gone
  const store = local();
  ctx = IPS.beforeMerge(store, { sites: [[link("a")]], secretGarden: null }, true);
  assert.equal(ctx.folder, null);
  IPS.afterMerge(store, ctx);
  assert.equal(store.secretGarden, null);
  // not a site backup at all
  assert.equal(IPS.beforeMerge(local(), {}, true), null);
  assert.doesNotThrow(() => IPS.afterMerge(local(), null));
});

test("afterMerge: an emptied page is re-flowed", () => {
  let reflowed = 0;
  const store = { sites: [[link("a")], []], secretGarden: null, finishingSites() { reflowed += 1; } };
  IPS.afterMerge(store, { folder: garden([link("g")]), pos: [1, 0] });
  assert.equal(reflowed, 1);
  assert.deepEqual(store.secretGarden.pos, [1, 0]);
});

/* After an upgrade Chrome keeps the previous service worker until the
 * extension is reloaded; it appends a popup link to the grid with the
 * folder choice still attached. Pages carry that choice out. */
test("settlePending: choices left attached by an outdated service worker are carried out", () => {
  const pending = (n, key) => Object.assign(link(n), { __ipFolder: key });
  const data = {
    sites: [[link("a"), folder("f1", "工作", [link("b"), link("c")]), pending("p1", GARDEN_KEY), pending("p2", "f1")],
      [pending("p3", ""), pending("p4", "folderId-gone"), pending("p5", GARDEN_KEY)]],
    secretGarden: null,
  };
  const settle = (d) => IPS._.settlePending(d.sites, () => IPS._.stashOf(d.secretGarden), (v) => { d.secretGarden = v; });
  assert.equal(IPS._.hasPending(data.sites), true);
  assert.equal(settle(data), true);
  assert.equal(IPS._.hasPending(data.sites), false);
  assert.equal(JSON.stringify(data).includes("__ipFolder"), false);
  // hidden garden: the links leave the grid
  assert.deepEqual(urls(data.secretGarden.folder.children), ["https://p1.example/", "https://p5.example/"]);
  assert.deepEqual(urls(data.sites[0][1].children), ["https://b.example/", "https://c.example/", "https://p2.example/"]);
  // "no folder" and a folder that no longer exists: the link stays where it is
  assert.deepEqual(data.sites[1].map((x) => x.target), ["https://p3.example/", "https://p4.example/"]);
  assert.equal(settle(data), false); // nothing left to do

  // shown garden: the link goes into the folder on the grid
  const shown = { sites: [[garden([link("g1")]), pending("p6", GARDEN_KEY)]], secretGarden: null };
  assert.equal(settle(shown), true);
  assert.deepEqual(urls(shown.sites[0][0].children), ["https://g1.example/", "https://p6.example/"]);
  assert.equal(shown.sites[0].length, 1);
  assert.equal(shown.secretGarden, null);

  // a folder is never moved into a folder, whatever it carries
  const odd = { sites: [[Object.assign(folder("f2", "x", [link("k")]), { __ipFolder: GARDEN_KEY })]], secretGarden: null };
  assert.equal(settle(odd), false);
  assert.equal(odd.sites[0][0].id, "f2");
  assert.equal("__ipFolder" in odd.sites[0][0], false);
  assert.equal(IPS._.hasPending([[link("a")]]), false);
  assert.equal(IPS._.hasPending(undefined), false);
});

/* First sync: this client and the cloud meet without a common history, and
 * the garden is usually hidden. Whatever the user picks for the visible data
 * (cloud, local, merge), hidden links of neither side may be thrown away. */
function withStores({ sites, stash = null, on = false }) {
  const ips = load();
  const siteStore = {
    sites, secretGarden: stash, firstSync: true, currentPageIndex: 0,
    finishingSites() {}, addSite(item) { this.sites[this.sites.length - 1].push(item); return this.sites.length - 1; },
  };
  const settingStore = { firstSync: true, setting: { view: { secretGarden: on }, layout: { col: 6, row: 3 } } };
  const sync = { isOpenSync: true, isRecovered: false };
  const user = { isLogin: true };
  ips.attach({ siteStore, settingStore, mobx: { h: () => () => {}, i: (fn) => fn(), j: (x) => x } });
  ips.attachSync(sync, () => user);
  return { ips, siteStore, sync, user };
}
test("first sync: 'use the cloud data' keeps the local hidden links too", () => {
  const { ips, siteStore, sync } = withStores({ sites: [[link("a")]], stash: { folder: garden([link("mine")]), pos: [0, 1] } });
  assert.equal(ips._.firstSync(), true);
  const remote = { sites: [[link("a")]], secretGarden: { folder: garden([link("theirs")]), pos: [0, 0] } };
  let ctx = ips.beforeMerge(siteStore, remote, true);
  assert.deepEqual(urls(ctx.folder.children), ["https://theirs.example/", "https://mine.example/"]);
  // ...also when the cloud has no garden at all
  ctx = ips.beforeMerge(siteStore, { sites: [[link("a")]], secretGarden: null }, true);
  assert.deepEqual(urls(ctx.folder.children), ["https://mine.example/"]);
  // once in step, the cloud simply replaces the local garden again
  sync.isRecovered = true;
  assert.equal(ips._.firstSync(), false);
  ctx = ips.beforeMerge(siteStore, { sites: [[link("a")]], secretGarden: { folder: garden([link("theirs")]), pos: [0, 0] } }, true);
  assert.deepEqual(urls(ctx.folder.children), ["https://theirs.example/"]);
});
test("first sync: not while signed out or with sync switched off (importing a file replaces)", () => {
  const a = withStores({ sites: [[link("a")]] });
  a.user.isLogin = false;
  assert.equal(a.ips._.firstSync(), false);
  const b = withStores({ sites: [[link("a")]] });
  b.sync.isOpenSync = false;
  assert.equal(b.ips._.firstSync(), false);
  assert.equal(load()._.firstSync(), false); // no sync store attached (service worker, popup)
});
test("first sync: 'keep my local data' adopts the cloud's garden", () => {
  // hidden on both sides
  const hidden = withStores({ sites: [[link("a")]], stash: { folder: garden([link("mine")]), pos: [0, 1] } });
  hidden.ips.adoptGarden(hidden.siteStore, { sites: [[link("x")]], secretGarden: { folder: garden([link("theirs"), link("mine")]), pos: [2, 0] } });
  assert.deepEqual(urls(hidden.siteStore.secretGarden.folder.children), ["https://mine.example/", "https://theirs.example/"]);
  assert.deepEqual(hidden.siteStore.secretGarden.pos, [0, 1]);
  assert.deepEqual(urls(hidden.siteStore.sites[0]), ["https://a.example/"]); // the visible data stays local

  // nothing local, shown in the cloud: kept hidden here, at the cloud's position
  const none = withStores({ sites: [[link("a")]] });
  const cloud = { sites: [[link("x"), garden([link("theirs")])]], secretGarden: null };
  none.ips.adoptGarden(none.siteStore, cloud);
  assert.deepEqual(urls(none.siteStore.secretGarden.folder.children), ["https://theirs.example/"]);
  assert.deepEqual(none.siteStore.secretGarden.pos, [0, 1]);
  assert.equal(cloud.sites[0].length, 2); // the caller's data is not modified

  // shown locally: the cloud's links join the folder on the grid
  const shown = withStores({ sites: [[garden([link("mine")]), link("a")]], on: true });
  shown.ips.adoptGarden(shown.siteStore, { sites: [[link("x")]], secretGarden: { folder: garden([link("theirs")]), pos: null } });
  assert.deepEqual(urls(shown.siteStore.sites[0][0].children), ["https://mine.example/", "https://theirs.example/"]);
  assert.equal(shown.siteStore.secretGarden, null);

  // nothing to adopt, other stores, bad input: no change
  const idle = withStores({ sites: [[link("a")]] });
  idle.ips.adoptGarden(idle.siteStore, { sites: [[link("x")]], secretGarden: null });
  idle.ips.adoptGarden(idle.siteStore, { sites: [[link("x")]], secretGarden: { folder: garden([]), pos: null } });
  idle.ips.adoptGarden({ setting: {} }, { setting: {} });
  idle.ips.adoptGarden(idle.siteStore, null);
  assert.equal(idle.siteStore.secretGarden, null);
});

/* Accounts used before backup records were complete snapshots can have a
 * cloud that lacks stores; the server names them and the client queues its
 * own copy for the next backup. */
test("cloudMissing: queues this device's copy of the stores the cloud lost", () => {
  const { ips, sync, user } = withStores({ sites: [[link("a")]] });
  const queued = [];
  const store = (key, ready = true) => ({ backupFileKey: key, firstSync: ready, restartAutoBackupReaction(now) { queued.push([key, now]); } });
  const stores = [store("site"), store("setting"), store("note"), store("todo", false), { backupFileKey: "weather", firstSync: true }];
  ips.attachSync(sync, () => user, stores);

  // not before this client and the cloud have been merged
  ips.cloudMissing(["note", "todo"]);
  assert.deepEqual(queued, []);
  sync.isRecovered = true;
  ips.cloudMissing(["note", "todo", "weather", "unknown"]);
  // note is queued; todo has not loaded its data yet; weather cannot be queued
  assert.deepEqual(queued, [["note", true]]);
  ips.cloudMissing(["note", "site"]); // each store once per page
  assert.deepEqual(queued, [["note", true], ["site", true]]);
  stores[3].firstSync = true; // loaded now: picked up by the next list
  ips.cloudMissing(["todo"]);
  assert.deepEqual(queued.map((q) => q[0]), ["note", "site", "todo"]);

  // nothing missing, bad input, signed out, sync off: nothing happens
  const before = queued.length;
  ips.cloudMissing([]); ips.cloudMissing(undefined); ips.cloudMissing("setting");
  user.isLogin = false; ips.cloudMissing(["setting"]);
  user.isLogin = true; sync.isOpenSync = false; ips.cloudMissing(["setting"]);
  assert.equal(queued.length, before);
  assert.doesNotThrow(() => load().cloudMissing(["site"])); // no sync store attached
});

test("stashOf: only a real garden stash counts", () => {
  assert.equal(IPS._.stashOf(null), null);
  assert.equal(IPS._.stashOf({ folder: folder("f1", "x", []) }), null);
  assert.deepEqual(IPS._.stashOf({ folder: garden([]), pos: "bad" }).pos, null);
  assert.deepEqual(IPS._.stashOf({ folder: garden([]), pos: [1, 2] }).pos, [1, 2]);
});

/* ---- a picture into a note: paste and drop ---- */
test("notes: the hint names the paste key of the platform the page runs on", () => {
  const key = (navigator) => load({ navigator: Object.assign({ language: "en" }, navigator) })._.notes().pasteKey;
  assert.equal(key({ platform: "MacIntel" }), "⌘V");
  assert.equal(key({ userAgentData: { platform: "macOS" }, platform: "" }), "⌘V");
  assert.equal(key({ platform: "iPad" }), "⌘V");
  assert.equal(key({ platform: "Win32" }), "Ctrl+V");
  assert.equal(key({ userAgentData: { platform: "Windows" }, platform: "Win32" }), "Ctrl+V");
  assert.equal(key({ platform: "Linux x86_64" }), "Ctrl+V");
  assert.equal(key({ userAgentData: { platform: "Chrome OS" }, platform: "Linux x86_64" }), "Ctrl+V");
  assert.equal(key({}), "Ctrl+V");
  // every language has the hint, with one place for the key
  for (const language of ["zh-CN", "zh-TW", "en", "de-DE"]) {
    const hint = load({ navigator: { language } }).t("notePictureHint");
    assert.equal(hint.split("{key}").length, 2, language);
  }
});

test("notes: which files count as pictures", () => {
  const { isPicture } = IPS._;
  for (const type of ["image/png", "image/jpeg", "image/gif", "image/webp", "IMAGE/PNG"]) assert.equal(isPicture(type), true, type);
  // what the server would refuse, or a browser might not show
  for (const type of ["image/svg+xml", "image/heic", "image/tiff", "application/pdf", "text/plain", "", undefined, null]) {
    assert.equal(isPicture(type), false, String(type));
  }
  assert.deepEqual(IPS._.notes().pictureTypes, ["image/png", "image/jpeg", "image/gif", "image/webp"]);
});

test("notes: a mouse is assumed unless the browser says there is none", () => {
  const fine = (extra) => load(extra)._.notes().finePointer;
  assert.equal(fine({}), true); // no matchMedia: an old browser, not a phone
  assert.equal(fine({ matchMedia: (q) => ({ matches: q === "(any-pointer: fine)" }) }), true);
  assert.equal(fine({ matchMedia: () => ({ matches: false }) }), false); // a phone
  assert.equal(fine({ matchMedia: () => { throw new Error("no"); } }), true);
});

test("notes: without a DOM (the service worker) nothing is attached", () => {
  const panel = { addEventListener() { throw new Error("must not listen"); } };
  assert.doesNotThrow(() => IPS.attachNotes(panel));
  assert.doesNotThrow(() => IPS.attachNotes(null));
});
