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

/* ---- Wave 2: mergeNotes, storeRevs watermarks, offline conflict & pipe ---- */
function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    dump() { return Object.fromEntries(map.entries()); },
  };
}

test("mergeNotes: keeps all distinct notes, resolves same-ID by updatetime/time, tie prefers local", () => {
  const local = {
    checkedId: "n-local",
    list: [
      { id: "n-local", title: "Local Only", content: "<p>L</p>", updatetime: 100, time: 100 },
      { id: "n-shared-local-newer", title: "Local Wins", content: "<p>LN</p>", updatetime: 300, time: 100 },
      { id: "n-shared-remote-newer", title: "Stale Local", content: "<p>SL</p>", updatetime: 150, time: 150 },
      { id: "n-tie", title: "Local Tie", content: "<p>LT</p>", updatetime: 200, time: 200 },
      { id: "n-time-fallback", title: "Old Time", content: "<p>OT</p>", time: 50 },
    ],
  };
  const remote = {
    checkedId: "n-remote",
    list: [
      { id: "n-remote", title: "Remote Only", content: "<p>R</p>", updatetime: 120, time: 120 },
      { id: "n-shared-local-newer", title: "Stale Remote", content: "<p>SR</p>", updatetime: 200, time: 200 },
      { id: "n-shared-remote-newer", title: "Remote Wins", content: "<p>RN</p>", updatetime: 400, time: 400 },
      { id: "n-tie", title: "Remote Tie", content: "<p>RT</p>", updatetime: 200, time: 200 },
      { id: "n-time-fallback", title: "New Time", content: "<p>NT</p>", time: 90 },
    ],
  };
  const localSnap = JSON.stringify(local);
  const remoteSnap = JSON.stringify(remote);

  const merged = IPS.mergeNotes(local, remote);
  assert.equal(merged.checkedId, "n-local");
  const byId = Object.fromEntries(merged.list.map((n) => [n.id, n]));
  assert.deepEqual(Object.keys(byId).sort(), [
    "n-local", "n-remote", "n-shared-local-newer", "n-shared-remote-newer", "n-tie", "n-time-fallback",
  ]);
  assert.equal(byId["n-local"].title, "Local Only");
  assert.equal(byId["n-remote"].title, "Remote Only");
  assert.equal(byId["n-shared-local-newer"].title, "Local Wins");
  assert.equal(byId["n-shared-remote-newer"].title, "Remote Wins");
  assert.equal(byId["n-tie"].title, "Local Tie");
  assert.equal(byId["n-time-fallback"].title, "New Time");
  // Inputs were not mutated; returned objects are clones.
  assert.equal(JSON.stringify(local), localSnap);
  assert.equal(JSON.stringify(remote), remoteSnap);
  merged.list[0].title = "mutated";
  assert.equal(local.list[0].title, "Local Only");
});

test("mergeNotes: checkedId fallback and empty/null/malformed safety", () => {
  assert.deepEqual(IPS.mergeNotes(null, null), { list: [], checkedId: "" });
  assert.deepEqual(IPS.mergeNotes(undefined, { list: null }), { list: [], checkedId: "" });
  const rOnly = IPS.mergeNotes({ list: [], checkedId: "missing" }, { list: [{ id: "r1", title: "R1" }], checkedId: "r1" });
  assert.equal(rOnly.checkedId, "r1");
  assert.equal(rOnly.list.length, 1);
  const fallbackFirst = IPS.mergeNotes(
    { list: [null, { id: "a", title: "A" }], checkedId: "gone" },
    { list: [{ id: "b", title: "B" }], checkedId: "also-gone" },
  );
  assert.equal(fallbackFirst.checkedId, "a");
  assert.deepEqual(fallbackFirst.list.map((x) => x.id), ["a", "b"]);
});

test("staleStoreKeys: diffs per-store watermarks accurately and supports legacy null fallback", () => {
  const { staleStoreKeys, normalizeStoreRevs } = IPS._;
  assert.equal(staleStoreKeys({ note: "1" }, null), null);
  assert.equal(staleStoreKeys({ note: "1" }, undefined), null);
  assert.deepEqual(normalizeStoreRevs({ note: 100, setting: "200", empty: "", nil: null }), { note: "100", setting: "200" });
  assert.deepEqual(staleStoreKeys({ note: "100", setting: "200" }, { note: "150", setting: "200" }), ["note"]);
  assert.deepEqual(staleStoreKeys({ note: "150", setting: "200" }, { note: "150", setting: "200" }), []);
  assert.deepEqual(staleStoreKeys({}, { note: "150", setting: "200" }), ["note", "setting"]);
  assert.deepEqual(staleStoreKeys({}, { note: "150", setting: "200" }, ["note"]), ["note"]);
});

test("storeRevs: partial upload advances only uploaded stores, pulls untouched stale stores even when syncId === latestId", async () => {
  const storage = makeStorage({ "pre-sync-id": "200" });
  const timers = [];
  const ips = load({
    localStorage: storage,
    setTimeout(fn) { timers.push(fn); return timers.length; },
    clearTimeout() {},
  });
  const pulls = [];
  const sync = {
    isOpenSync: true,
    isRecovered: true,
    syncId: "100",
    waitMergeId: null,
    downloading: false,
    backuping: false,
    autoBackupPipe: { data: {}, websocketKeys: [], timestamp: 0 },
    async getDetail(id, type, keys, manual, isLatest) {
      pulls.push({ id, type, keys, manual, isLatest });
      ips.onDownloadApplied(sync, String(keys).split(","), id);
    },
    tiggerBackup() {},
  };
  const user = { isLogin: true, userInfo: { uid: "u-alice" } };
  ips.attachSync(sync, () => user, [], { i: (fn) => fn(), j: (v) => v });

  // Baseline synced at T=100 for note & setting
  ips.onSyncList({ auto: [{ id: "100" }], store_revs: { note: "100", setting: "100" } });
  ips.onDownloadApplied(sync, ["note", "setting"], "100");
  assert.deepEqual(ips._.readLocalStoreRevs("u-alice"), { note: "100", setting: "100" });

  // Another device uploaded note=150; this device uploads setting=200 (partial upload)
  sync.syncId = "200";
  ips.onAutoBackupDone(sync, ["setting"], {
    data: [{ id: "200" }],
    store_revs: { note: "150", setting: "200" },
  });
  // ONLY setting advanced; note stayed at 100
  assert.deepEqual(ips._.readLocalStoreRevs("u-alice"), { note: "100", setting: "200" });
  // Immediate pull was scheduled for stale store "note"
  assert.equal(timers.length, 1);

  // Even BEFORE immediate timer runs (e.g. reload right after partial upload),
  // pullAutoLatest MUST NOT be blocked by syncId === "200" or pre-sync-id === "200"!
  await ips.pullAutoLatest(sync, { id: "200" }, "all");
  assert.deepEqual(pulls, [{ id: "200", type: "auto", keys: "note", manual: false, isLatest: true }]);
  assert.deepEqual(ips._.readLocalStoreRevs("u-alice"), { note: "150", setting: "200" });

  // Once caught up, pullAutoLatest does not re-download
  await ips.pullAutoLatest(sync, { id: "200" }, "all");
  assert.equal(pulls.length, 1);

  // Per-uid isolation & clearStoreRevs on logout
  user.userInfo.uid = "u-bob";
  assert.deepEqual(ips._.readLocalStoreRevs("u-bob"), {});
  user.userInfo.uid = "u-alice";
  user.isLogin = false;
  ips.clearStoreRevs();
  assert.deepEqual(ips._.readLocalStoreRevs("u-alice"), {});
});

test("applyRemoteStore: protects dirty offline edits, auto-merges notes, merges todo/site non-destructively, preserves scalar stores", async () => {
  const storage = makeStorage();
  const ips = load({ localStorage: storage });
  const sync = {
    isOpenSync: true,
    isRecovered: true,
    autoBackupPipe: {
      data: { note: { list: [], checkedId: "" }, todo: {}, site: {}, setting: {} },
      websocketKeys: ["note", "todo", "site", "setting"],
      timestamp: 1000,
    },
  };
  const user = { isLogin: true, userInfo: { uid: "u1" } };
  ips.attachSync(sync, () => user, [], { i: (fn) => fn(), j: (v) => v });

  // Baseline watermarks at 100; server moved note/todo/site/setting to 200, wallpaper stayed at 100
  ips._.writeLocalStoreRevs("u1", { note: "100", todo: "100", site: "100", setting: "100", wallpaper: "100" });
  ips.onSyncList({ auto: [{ id: "200" }], store_revs: { note: "200", todo: "200", site: "200", setting: "200", wallpaper: "100" } });

  // 1. Dirty note with changed remote rev -> non-destructive merge + stays queued
  const noteStore = {
    backupFileKey: "note",
    firstSync: true,
    list: [{ id: "nA", title: "Offline A", updatetime: 500 }],
    checkedId: "nA",
    stopAutoBackupReaction() {},
    restartAutoBackupReaction() {},
    mergeRemote() { throw new Error("must use mergeNotes, not overwrite"); },
  };
  await ips.applyRemoteStore(sync, noteStore, {
    list: [{ id: "nB", title: "Online B", updatetime: 600 }],
    checkedId: "nB",
  });
  assert.deepEqual(noteStore.list.map((n) => n.id).sort(), ["nA", "nB"]);
  assert.equal(noteStore.checkedId, "nA");
  assert.ok(sync.autoBackupPipe.websocketKeys.includes("note"));
  assert.deepEqual(sync.autoBackupPipe.data.note.list.map((n) => n.id).sort(), ["nA", "nB"]);

  // 2. Dirty todo uses 3-way mergeTodos; dirty site uses mergeRemote(remote, false) + stays queued
  const calls = [];
  const todoStore = {
    backupFileKey: "todo",
    firstSync: true,
    todoList: [{ todoId: "t-local", text: "Local task", done: false, updatetime: 100 }],
    stopAutoBackupReaction() {},
    restartAutoBackupReaction() {},
    mergeRemote() { throw new Error("must use mergeTodos, not overwrite"); },
  };
  const siteStore = {
    backupFileKey: "site",
    stopAutoBackupReaction() {},
    restartAutoBackupReaction() {},
    mergeRemote(remote, overwrite) { calls.push(["site", overwrite]); },
    async getBackupData() { return { sites: [["merged"]] }; },
  };
  await ips.applyRemoteStore(sync, todoStore, {
    todoList: [{ todoId: "t-remote", text: "Remote task", done: true, updatetime: 200 }],
  });
  await ips.applyRemoteStore(sync, siteStore, { sites: [["r"]] });
  assert.deepEqual(todoStore.todoList.map((t) => t.todoId).sort(), ["t-local", "t-remote"]);
  assert.deepEqual(calls, [["site", false]]);
  assert.ok(sync.autoBackupPipe.websocketKeys.includes("todo"));
  assert.ok(sync.autoBackupPipe.websocketKeys.includes("site"));

  // 3. Dirty scalar store (setting) -> preserved, mergeRemote NOT called
  let settingTouched = false;
  const settingStore = {
    backupFileKey: "setting",
    stopAutoBackupReaction() {},
    restartAutoBackupReaction() {},
    mergeRemote() { settingTouched = true; },
  };
  await ips.applyRemoteStore(sync, settingStore, { setting: { remote: true } });
  assert.equal(settingTouched, false);

  // 4. Dirty store whose remote rev did NOT change (wallpaper: 100 === 100) -> skipped completely
  sync.autoBackupPipe.websocketKeys.push("wallpaper");
  let wpTouched = false;
  const wpStore = {
    backupFileKey: "wallpaper",
    mergeRemote() { wpTouched = true; },
  };
  await ips.applyRemoteStore(sync, wpStore, { url: "remote" });
  assert.equal(wpTouched, false);

  // 5. Clean store (weather not dirty) -> overwritten with mergeRemote(remote, true)
  const weatherCalls = [];
  const weatherStore = {
    backupFileKey: "weather",
    stopAutoBackupReaction() {},
    restartAutoBackupReaction() {},
    mergeRemote(remote, overwrite) { weatherCalls.push([remote, overwrite]); },
  };
  await ips.applyRemoteStore(sync, weatherStore, { unit: "C" });
  assert.deepEqual(weatherCalls, [[{ unit: "C" }, true]]);
});

test("cleanupPipe: clears only uploaded unmodified entries and preserves concurrent edits", () => {
  const ips = load();
  const sync = {
    autoBackupPipe: { data: { setting: { a: 1 } }, websocketKeys: ["setting"], timestamp: 1000 },
  };
  ips.attachSync(sync, () => ({ isLogin: true }), [], { i: (fn) => fn(), j: (v) => v });
  ips.recordPipePush(sync, { setting: { a: 1 } });

  // While "setting" (ts=1000) is uploading, "note" arrives at ts=2000
  sync.autoBackupPipe.data.note = { list: ["draft"] };
  sync.autoBackupPipe.websocketKeys.push("note");
  sync.autoBackupPipe.timestamp = 2000;
  ips.recordPipePush(sync, { note: { list: ["draft"] } });

  ips.cleanupPipe(sync, 1000, ["setting"]);
  assert.deepEqual(sync.autoBackupPipe.websocketKeys, ["note"]);
  assert.deepEqual(Object.keys(sync.autoBackupPipe.data), ["note"]);

  // Now "note" (ts=2000) starts uploading, and user edits "note" AGAIN at ts=3000 mid-upload
  sync.autoBackupPipe.data.note = { list: ["draft-v2"] };
  sync.autoBackupPipe.timestamp = 3000;
  ips.recordPipePush(sync, { note: { list: ["draft-v2"] } });

  ips.cleanupPipe(sync, 2000, ["note"]);
  assert.deepEqual(sync.autoBackupPipe.websocketKeys, ["note"]);
  assert.deepEqual(sync.autoBackupPipe.data.note, { list: ["draft-v2"] });

  // Final upload of ts=3000 clears cleanly
  ips.cleanupPipe(sync, 3000, ["note"]);
  assert.deepEqual(sync.autoBackupPipe.websocketKeys, []);
  assert.deepEqual(sync.autoBackupPipe.data, {});
  assert.equal(sync.autoBackupPipe.timestamp, 0);
});

test("handleInsertImg: failed upload (resolved empty data) restores selection, revokes blob URL, and shows error", async () => {
  const revoked = [];
  const errors = [];
  let replaced = null;
  let normalized = false;
  const savedFrag = { childNodes: [{ text: "SAVED" }] };
  const placeholder = {
    parentNode: {
      replaceChild(frag, el) { replaced = { frag, el }; },
      normalize() { normalized = true; },
    },
  };
  const fakeBox = {
    innerHTML: "<p>alpha SAVED omega</p>",
    contains(n) { return n === placeholder || n === fakeBox; },
    querySelector() { return placeholder; },
  };
  const fakeRange = {
    collapsed: false,
    commonAncestorContainer: fakeBox,
    extractContents() { return savedFrag; },
    insertNode() {},
    cloneRange() { return { setStartAfter() {}, collapse() {} }; },
  };
  const fakeDoc = {
    createElement() {
      let child = placeholder;
      return {
        set innerHTML(_) {},
        get firstChild() { const c = child; child = null; return c; },
      };
    },
    createDocumentFragment() {
      return { appendChild(c) { return c; } };
    },
  };
  const ips = load({
    document: fakeDoc,
    URL: {
      createObjectURL() { return "blob:test-1"; },
      revokeObjectURL(u) { revoked.push(u); },
    },
    Image: class {
      set src(_) { this.width = 120; this.height = 80; queueMicrotask(() => this.onload && this.onload()); }
    },
    getSelection() {
      return { rangeCount: 1, getRangeAt() { return fakeRange; }, removeAllRanges() {}, addRange() {} };
    },
  });
  let updateCalled = false;
  const panel = {
    editBox: fakeBox,
    store: {
      checkedNote: { id: "n1", content: "<p>alpha SAVED omega</p>" },
      list: [{ id: "n1", content: "<p>alpha SAVED omega</p>" }],
      async upload() { return { data: "", error: "quota exceeded" }; },
    },
    async reStorePosition() {},
    updateContent() { updateCalled = true; },
  };
  await ips.handleInsertImg(panel, { file: { size: 100 } }, {
    randomId: () => "note-fail-1",
    message: { error(m) { errors.push(m); } },
    i18n: (k) => k,
    loadingSrc: "",
  });
  assert.deepEqual(revoked, ["blob:test-1"]);
  assert.deepEqual(errors, ["upload_image_error"]);
  assert.equal(replaced && replaced.frag, savedFrag);
  assert.equal(replaced && replaced.el, placeholder);
  assert.equal(normalized, true);
  assert.equal(updateCalled, false);
});

test("mergeNotes 3-way: honors offline & online deletes, edit beats stale delete, preserves pinning + orthogonal edits", () => {
  const base = {
    list: [
      { id: "del-offline", title: "Base1", content: "<p>1</p>", sticky: false, updatetime: 100 },
      { id: "del-online", title: "Base2", content: "<p>2</p>", sticky: false, updatetime: 100 },
      { id: "edit-vs-del-local", title: "Base3", content: "<p>3</p>", sticky: false, updatetime: 100 },
      { id: "edit-vs-del-remote", title: "Base4", content: "<p>4</p>", sticky: false, updatetime: 100 },
      { id: "pin-remote", title: "Baseline", content: "<p>B</p>", sticky: false, updatetime: 100 },
      { id: "ortho", title: "Ortho", content: "<p>Old</p>", sticky: false, updatetime: 100 },
    ],
  };
  const local = {
    checkedId: "pin-remote",
    list: [
      { id: "add-local", title: "Local Add", content: "<p>LA</p>", sticky: false, updatetime: 200 },
      // del-offline removed locally
      { id: "del-online", title: "Base2", content: "<p>2</p>", sticky: false, updatetime: 100 },
      { id: "edit-vs-del-local", title: "Base3 Edited", content: "<p>3-new</p>", sticky: false, updatetime: 250 },
      // edit-vs-del-remote removed locally
      { id: "pin-remote", title: "Baseline", content: "<p>B</p>", sticky: false, updatetime: 100 },
      { id: "ortho", title: "Ortho", content: "<p>Local Text</p>", sticky: false, updatetime: 220 },
    ],
  };
  const remote = {
    checkedId: "add-remote",
    list: [
      { id: "add-remote", title: "Remote Add", content: "<p>RA</p>", sticky: false, updatetime: 210 },
      { id: "del-offline", title: "Base1", content: "<p>1</p>", sticky: false, updatetime: 100 },
      // del-online removed remotely
      // edit-vs-del-local removed remotely
      { id: "edit-vs-del-remote", title: "Base4 Edited", content: "<p>4-new</p>", sticky: false, updatetime: 260 },
      { id: "pin-remote", title: "Baseline", content: "<p>B</p>", sticky: true, updatetime: 230 },
      { id: "ortho", title: "Ortho", content: "<p>Old</p>", sticky: true, updatetime: 215 },
    ],
  };
  const merged = IPS.mergeNotes(local, remote, base);
  const byId = Object.fromEntries(merged.list.map((n) => [n.id, n]));
  assert.deepEqual(Object.keys(byId).sort(), [
    "add-local", "add-remote", "edit-vs-del-local", "edit-vs-del-remote", "ortho", "pin-remote",
  ]);
  assert.equal(byId["pin-remote"].sticky, true);
  assert.equal(byId["ortho"].content, "<p>Local Text</p>");
  assert.equal(byId["ortho"].sticky, true);
  assert.equal(byId["edit-vs-del-local"].title, "Base3 Edited");
  assert.equal(byId["edit-vs-del-remote"].title, "Base4 Edited");
  assert.equal(merged.checkedId, "pin-remote");
});

test("mergeTodos 3-way: honors deletes, adds, done toggles, edit-vs-delete, and 2-way fallback", () => {
  const base = {
    todoList: [
      { todoId: "old-task", text: "old-task", done: false, updatetime: 100 },
      { todoId: "finish-me", text: "finish-me", done: false, updatetime: 100 },
      { todoId: "offline-del", text: "offline-del", done: false, updatetime: 100 },
      { todoId: "ortho-t", text: "Original", done: false, updatetime: 100 },
    ],
  };
  const local = {
    todoList: [
      { todoId: "local-task", text: "local-task", done: false, updatetime: 200 },
      { todoId: "old-task", text: "old-task", done: false, updatetime: 100 },
      { todoId: "finish-me", text: "finish-me", done: false, updatetime: 100 },
      { todoId: "ortho-t", text: "Renamed", done: false, updatetime: 210 },
    ],
  };
  const remote = {
    todoList: [
      { todoId: "online-task", text: "online-task", done: false, updatetime: 205 },
      { todoId: "finish-me", text: "finish-me", done: true, updatetime: 220 },
      { todoId: "offline-del", text: "offline-del", done: false, updatetime: 100 },
      { todoId: "ortho-t", text: "Original", done: true, updatetime: 215 },
    ],
  };
  const merged = IPS.mergeTodos(local, remote, base);
  const byId = Object.fromEntries(merged.todoList.map((t) => [t.todoId, t]));
  assert.deepEqual(Object.keys(byId).sort(), ["finish-me", "local-task", "online-task", "ortho-t"]);
  assert.equal(byId["finish-me"].done, true);
  assert.equal(byId["ortho-t"].text, "Renamed");
  assert.equal(byId["ortho-t"].done, true);

  // Without baseData: 2-way non-destructive fallback keeps everything.
  const fallback = IPS.mergeTodos(local, remote, null);
  assert.deepEqual(fallback.todoList.map((t) => t.todoId).sort(), [
    "finish-me", "local-task", "offline-del", "old-task", "online-task", "ortho-t",
  ]);
});

test("buildExpectedRevs & runAutoBackup: 4009 conflict pulls conflict_keys, merges 3-way, retries with fresh rev, and cleans pipe", async () => {
  const storage = makeStorage();
  const ips = load({ localStorage: storage });
  const noteStore = {
    backupFileKey: "note",
    firstSync: true,
    list: [
      { id: "n0", title: "baseline", content: "<p>baseline</p>", updatetime: 100 },
      { id: "n1", title: "offline-new", content: "<p>offline</p>", updatetime: 200 },
    ],
    checkedId: "n1",
    stopAutoBackupReaction() {},
    restartAutoBackupReaction() {},
    async getBackupData() { return { list: this.list, checkedId: this.checkedId }; },
  };
  const uploads = [];
  const pulls = [];
  const sync = {
    isOpenSync: true,
    isRecovered: true,
    syncId: "T0",
    waitMergeId: null,
    syncFail: false,
    syncFailMsg: "",
    autosSyncList: [{ id: "T0" }],
    autoBackupPipe: {
      data: { note: { list: noteStore.list, checkedId: "n1" } },
      websocketKeys: ["note"],
      timestamp: 1000,
    },
    async toSync(_auto, payload) {
      const expected = ips.buildExpectedRevs(Object.keys(payload));
      uploads.push({ expected, titles: payload.note.list.map((n) => n.title) });
      if (uploads.length === 1) {
        return {
          error: {
            code: 4009,
            message: "sync conflict",
            data: { conflict_keys: ["note"], store_revs: { note: "T1" } },
            meta: [{ _id: "T1" }],
          },
        };
      }
      return { data: [{ id: "T2" }], store_revs: { note: "T2" } };
    },
    async getDetail(id, type, keys) {
      pulls.push({ id, type, keys });
      const remoteNote = {
        list: [
          { id: "n0", title: "baseline", content: "<p>baseline</p>", updatetime: 100 },
          { id: "n2", title: "other-device", content: "<p>other</p>", updatetime: 210 },
        ],
        checkedId: "n2",
      };
      await ips.applyRemoteStore(sync, noteStore, remoteNote);
      ips.onDownloadApplied(sync, ["note"], id, { note: remoteNote });
    },
  };
  const user = { isLogin: true, userInfo: { uid: "u-cas" } };
  ips.attachSync(sync, () => user, [noteStore], { i: (fn) => fn(), j: (v) => v });
  ips._.writeLocalStoreRevs("u-cas", { note: "T0" });
  ips._.writeSyncBaseStore("u-cas", "note", { list: [{ id: "n0", title: "baseline", content: "<p>baseline</p>", updatetime: 100 }] });

  let setList = null;
  const res = await ips.runAutoBackup(sync, { note: await noteStore.getBackupData() }, "note", (d) => { setList = d; });
  assert.equal(res.error, undefined);
  assert.deepEqual(setList, [{ id: "T2" }]);
  assert.deepEqual(pulls, [{ id: "T1", type: "auto", keys: "note" }]);
  assert.equal(uploads.length, 2);
  assert.deepEqual(uploads[0].expected, { note: "T0" });
  assert.deepEqual(uploads[1].expected, { note: "T1" });
  assert.deepEqual(uploads[1].titles.sort(), ["baseline", "offline-new", "other-device"]);
  assert.deepEqual(ips._.readLocalStoreRevs("u-cas"), { note: "T2" });

  // cleanupPipe MUST clear "note" cleanly even though conflict merge called keepInPipe!
  ips.cleanupPipe(sync, 1000, ["note"]);
  assert.deepEqual(sync.autoBackupPipe.websocketKeys, []);
});

test("two-tab recovery guards: isSessionRecovered, beforeStoreRollback, beforeStoreWrite, and logout reset", () => {
  const storage = makeStorage();
  const ips = load({ localStorage: storage });
  const user = { isLogin: true, userInfo: { uid: "u-tabs" } };
  const sync = { isOpenSync: true, isRecovered: false, waitMergeId: null, firstSync: true, autosSyncList: [] };
  ips.attachSync(sync, () => user, [], { i: (fn) => fn(), j: (v) => v });

  assert.equal(ips.isSessionRecovered(), false);
  ips.markSessionRecovered();
  assert.equal(ips.isSessionRecovered(), true);

  // Lagging tab attempting to roll back stale isRecovered: false gets upgraded to true
  const incoming = { isRecovered: false, syncId: "" };
  ips.beforeStoreRollback("store-sync", incoming, sync, false);
  assert.equal(incoming.isRecovered, true);

  // Lagging tab attempting to write isRecovered: false gets upgraded + heals store
  const snap = { isRecovered: false, isOpenSync: true };
  ips.beforeStoreWrite("store-sync", snap, sync);
  assert.equal(snap.isRecovered, true);
  assert.equal(sync.isRecovered, true);

  // Logout clears stamp and allows isRecovered: false again
  user.isLogin = false;
  ips.clearStoreRevs();
  assert.equal(ips.isSessionRecovered(), false);
  const afterLogout = { isRecovered: false };
  ips.beforeStoreRollback("store-sync", afterLogout, sync, false);
  assert.equal(afterLogout.isRecovered, false);
});

test("two-tab recovery guards: respects sync-off rollback, account switch (u1 -> u2), and two-tab logout race", () => {
  const storage = makeStorage();
  const ips = load({ localStorage: storage });
  const user = { isLogin: true, userInfo: { uid: "u1" } };
  const sync = { isOpenSync: true, isRecovered: true, waitMergeId: null, firstSync: true, autosSyncList: [] };
  ips.attachSync(sync, () => user, [], { i: (fn) => fn(), j: (v) => v });
  ips.markSessionRecovered();
  assert.equal(storage.getItem("ips-recovered:u1"), "1");

  // 1. Sync-off: Tab A disables sync & clears ips-recovered:u1; Tab B still has
  // local isOpenSync=true, isRecovered=true when rolling back {isOpenSync:false, isRecovered:false}.
  storage.removeItem("ips-recovered:u1");
  const syncOffIncoming = { isOpenSync: false, isRecovered: false, waitMergeId: null };
  ips.beforeStoreRollback("store-sync", syncOffIncoming, sync, false);
  assert.equal(syncOffIncoming.isRecovered, false);
  assert.equal(storage.getItem("ips-recovered:u1"), null);

  // Also test sync-off even if localStorage stamp wasn't cleared yet (explicit incoming.isOpenSync === false)
  storage.setItem("ips-recovered:u1", "1");
  const syncOffExplicit = { isOpenSync: false, isRecovered: false, waitMergeId: null };
  ips.beforeStoreRollback("store-sync", syncOffExplicit, sync, false);
  assert.equal(syncOffExplicit.isRecovered, false);
  const syncOffWrite = { isOpenSync: false, isRecovered: false, waitMergeId: null };
  ips.beforeStoreWrite("store-sync", syncOffWrite, sync);
  assert.equal(syncOffWrite.isRecovered, false);

  // 2. Account switch (u1 -> u2): Tab B still has stale sync.isRecovered=true from u1,
  // store-user switches to unrecovered u2 (no ips-recovered:u2), then store-sync rolls back isRecovered=false.
  user.userInfo.uid = "u2";
  sync.isOpenSync = true;
  sync.isRecovered = true;
  assert.equal(ips.isSessionRecovered(), false);
  const switchIncoming = { isOpenSync: true, isRecovered: false, waitMergeId: null };
  ips.beforeStoreRollback("store-sync", switchIncoming, sync, false);
  assert.equal(switchIncoming.isRecovered, false);
  assert.equal(storage.getItem("ips-recovered:u2"), null);

  // 3. Two-tab logout race: Tab A logs out of u1 and clears ips-recovered:u1;
  // tabs-sync("store-sync") reaches Tab B before store-user flips isLogin=false.
  user.userInfo.uid = "u1";
  user.isLogin = true;
  sync.isOpenSync = true;
  sync.isRecovered = true;
  storage.removeItem("ips-recovered:u1");
  const logoutRaceIncoming = { isOpenSync: true, isRecovered: false, waitMergeId: null };
  ips.beforeStoreRollback("store-sync", logoutRaceIncoming, sync, false);
  assert.equal(logoutRaceIncoming.isRecovered, false);
  assert.equal(storage.getItem("ips-recovered:u1"), null);

  // 4. Write with isOpenSync=false & isRecovered=true must not stamp ips-recovered
  const syncOffTrueWrite = { isOpenSync: false, isRecovered: true, waitMergeId: null };
  ips.beforeStoreWrite("store-sync", syncOffTrueWrite, sync);
  assert.equal(storage.getItem("ips-recovered:u1"), null);
});

test("note image safety: sanitizeNoteContent strips uploading blob: and restores savedHtml; clear-pending cancels deleted upload", async () => {
  const ips = load();
  // Seed a pending upload entry via internal state to verify regex fallback sanitization
  ips._.pendingNoteUploads()["note-u1.png"] = {
    placeholderName: "note-u1.png",
    noteId: "n1",
    savedHtml: "SAVED TEXT",
    insertedInDom: true,
    canceled: false,
  };
  const dirty = '<p>alpha <span class="note-img-wrapper uploading" data-width="300" data-height="100" data-picture="note-u1.png"><img class="main-img" src="blob:http://127.0.0.1/abc" /></span>ADDED omega</p>';
  const clean = ips.sanitizeNoteContent(dirty);
  assert.equal(clean, "<p>alpha SAVED TEXTADDED omega</p>");
  assert.equal(clean.includes("blob:"), false);
  assert.equal(clean.includes("uploading"), false);

  // Finalized image (no uploading class, http url) is preserved untouched
  const finalized = '<p>alpha <span class="note-img-wrapper" data-width="300" data-height="100" data-picture="ok.png"><img class="main-img" src="http://127.0.0.1/files/ok.png"></span>ADDED omega</p>';
  assert.equal(ips.sanitizeNoteContent(finalized), finalized);

  // clear-pending: user removes placeholder before upload resolves -> upload does NOT append image
  let boxDeletedPlaceholder = false;
  let updateCalls = 0;
  const placeholder = {
    classList: { remove() {} },
    setAttribute() {},
    querySelector() { return null; },
  };
  const fakeBox = {
    innerHTML: "<p>ONLY TEXT</p>",
    contains(n) { return !boxDeletedPlaceholder && n === placeholder; },
    querySelector() { return boxDeletedPlaceholder ? null : placeholder; },
    appendChild() { throw new Error("must not append after user deleted placeholder"); },
  };
  const fakeRange = {
    collapsed: true,
    commonAncestorContainer: fakeBox,
    insertNode() {},
    cloneRange() { return { setStartAfter() {}, collapse() {} }; },
  };
  const fakeDoc = {
    createElement() {
      let child = placeholder;
      return {
        set innerHTML(_) {},
        get firstChild() { const c = child; child = null; return c; },
      };
    },
    createDocumentFragment() {
      return { appendChild(c) { return c; } };
    },
  };
  const ips2 = load({
    document: fakeDoc,
    URL: { createObjectURL() { return "blob:clear-1"; }, revokeObjectURL() {} },
    Image: class { set src(_) { this.width = 100; this.height = 50; queueMicrotask(() => this.onload && this.onload()); } },
    getSelection() { return { rangeCount: 1, getRangeAt() { return fakeRange; }, removeAllRanges() {}, addRange() {} }; },
  });
  const panel = {
    editBox: fakeBox,
    store: {
      checkedNote: { id: "n1", content: "<p>ONLY TEXT</p>" },
      list: [{ id: "n1", content: "<p>ONLY TEXT</p>" }],
      async upload() {
        boxDeletedPlaceholder = true;
        return { data: { url: "http://127.0.0.1/files/img.png", key: "uploads/u/img.png" } };
      },
    },
    async reStorePosition() {},
    updateContent() { updateCalls += 1; },
  };
  await ips2.handleInsertImg(panel, { file: { size: 50 } }, {
    randomId: () => "note-clear-1",
    message: { error() {} },
    i18n: (k) => k,
    loadingSrc: "",
  });
  assert.equal(updateCalls, 0);
});

test("weather helpers: normalizeWeatherForecast preserves cid, updatedAt, stale", () => {
  const ips = load();
  const ts = Date.now() - 2 * 3600 * 1000;
  const fresh = ips.normalizeWeatherForecast({
    forecast: { items: [{ time: "2026-12-30", tmpMax: 20 }] },
    stale: false,
    updatedAt: ts + 3600 * 1000,
  }, "101280601");
  assert.equal(fresh.cid, "101280601");
  assert.equal(fresh.stale, false);
  assert.equal(fresh.updatedAt, ts + 3600 * 1000);
  assert.equal(fresh.items.length, 1);

  const stale = ips.normalizeWeatherForecast({
    forecast: { cid: "101280601", items: [{ time: "2026-12-30", tmpMax: 19 }] },
    stale: true,
    updatedAt: ts,
  }, "101280601");
  assert.equal(stale.cid, "101280601");
  assert.equal(stale.stale, true);
  assert.equal(stale.updatedAt, ts);

  assert.equal(ips.normalizeWeatherForecast({ forecast: null, unavailable: true }, "101280601"), null);
  assert.equal(ips.normalizeWeatherForecast({ forecast: { items: [] } }, "101280601"), null);
  assert.equal(ips.normalizeWeatherForecast(null, "101280601"), null);
});

test("weather helpers: mergeWeatherEntry preserves city on outage and clears stale on recovery", () => {
  const ips = load();
  const oldTs = Date.now() - 2 * 3600 * 1000;
  const newTs = Date.now();
  const existing = {
    cid: "101280601",
    name: "深圳",
    top: 1,
    items: [{ time: "2026-12-30", tmpMax: 18 }],
    updatedAt: oldTs,
  };

  // Outage (fetched is null): retains city with cid, name, items, top, and stale=true
  const duringOutage = ips.mergeWeatherEntry(existing, null, "101280601", "深圳");
  assert.equal(duringOutage.cid, "101280601");
  assert.equal(duringOutage.name, "深圳");
  assert.equal(duringOutage.top, 1);
  assert.equal(duringOutage.stale, true);
  assert.equal(duringOutage.updatedAt, oldTs);
  assert.equal(duringOutage.items[0].tmpMax, 18);

  // Older server without cid or stale field: restores cid/name and clears prior stale flag
  const legacyServer = ips.mergeWeatherEntry(duringOutage, {
    items: [{ time: "2026-12-30", tmpMax: 21 }],
  }, "101280601", "深圳");
  assert.equal(legacyServer.cid, "101280601");
  assert.equal(legacyServer.name, "深圳");
  assert.equal(legacyServer.top, 1);
  assert.equal("stale" in legacyServer, false);
  assert.equal(legacyServer.items[0].tmpMax, 21);

  // Fresh modern server response
  const recovered = ips.mergeWeatherEntry(duringOutage, {
    cid: "101280601",
    items: [{ time: "2026-12-30", tmpMax: 22 }],
    stale: false,
    updatedAt: newTs,
  }, "101280601", "深圳");
  assert.equal(recovered.stale, false);
  assert.equal(recovered.updatedAt, newTs);
  assert.equal(recovered.items[0].tmpMax, 22);
});

test("weather helpers: weatherLastUpdated reports oldest stale timestamp and stale i18n text", () => {
  const ips = load({ navigator: { language: "zh-CN" } });
  const ipsEn = load({ navigator: { language: "en-US" } });
  const tOld = Date.now() - 2 * 3600 * 1000;
  const tMid = Date.now() - 3600 * 1000;
  const tNew = Date.now() - 60 * 1000;

  assert.equal(
    ips.weatherLastUpdated([
      { cid: "1", updatedAt: tNew, stale: false },
      { cid: "2", updatedAt: tOld, stale: true },
      { cid: "3", updatedAt: tMid, stale: true },
    ]),
    tOld
  );
  assert.equal(
    ips.weatherLastUpdated([
      { cid: "1", updatedAt: tMid, stale: false },
      { cid: "2", updatedAt: tNew, stale: false },
    ]),
    tNew
  );
  assert.equal(ips.weatherLastUpdated([{ cid: "1" }], 12345), 12345);
  assert.ok(ips.t("weatherStale").includes("缓存"));
  assert.ok(ipsEn.t("weatherStale").includes("cached"));
});

test("throwaway: rejects occupied explicit port without hitting foreign /health and avoids collisions by default", async () => {
  const http = await import("node:http");
  const { startBackend } = await import("./lib/throwaway.mjs");
  let foreignHits = 0;
  const foreign = http.createServer((req, res) => {
    if (req.url === "/health") foreignHits++;
    res.writeHead(200);
    res.end("foreign");
  });
  await new Promise((resolve, reject) => foreign.once("error", reject).listen(0, "127.0.0.1", resolve));
  const occupiedPort = foreign.address().port;
  try {
    await assert.rejects(
      () => startBackend({ PORT: String(occupiedPort), WEATHER_UPSTREAM: "off" }),
      /EADDRINUSE|already in use/i
    );
    assert.equal(foreignHits, 0);

    const own = await startBackend({ WEATHER_UPSTREAM: "off" });
    try {
      assert.ok(own.log().includes("backend listening"));
      assert.ok(own.log().includes("data dir: " + own.data));
      assert.notEqual(new URL(own.base).port, String(occupiedPort));
    } finally {
      await own.stop();
    }
    // Calling stop() twice on an already-exited backend must resolve immediately
    await own.stop();
  } finally {
    foreign.close();
    foreign.closeAllConnections();
  }
});

test("Wave 5 #1: runAutoBackup captures expected_revs BEFORE upload starts (in-flight & queued races)", async () => {
  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); },
    removeItem: (k) => { storage.delete(k); },
  };
  const ips = load({ localStorage });
  const mobx = { i: (fn) => fn(), j: (v) => JSON.parse(JSON.stringify(v)) };
  const noteStore = {
    backupFileKey: "note",
    firstSync: true,
    list: [
      { id: "nA", title: "A", content: "<p>A ALPHA</p>", time: 100, updatetime: 110 },
      { id: "nB", title: "B", content: "<p>B</p>", time: 100, updatetime: 100 },
    ],
    checkedId: "nA",
    stopAutoBackupReaction() {},
    restartAutoBackupReaction() {},
    async getBackupData() { return { list: this.list, checkedId: this.checkedId }; },
  };
  const seenExpected = [];
  let releaseFirstUpload = null;
  let callNum = 0;
  const sync = {
    isOpenSync: true,
    isRecovered: true,
    syncId: "100",
    autosSyncList: [{ id: "100" }],
    autoBackupPipe: { data: {}, websocketKeys: [], timestamp: 0 },
    pushAutoBackupPipe(pushed) {
      Object.keys(pushed).forEach((k) => {
        this.autoBackupPipe.data[k] = pushed[k];
        if (!this.autoBackupPipe.websocketKeys.includes(k)) this.autoBackupPipe.websocketKeys.push(k);
      });
      this.autoBackupPipe.timestamp = Date.now();
      ips.recordPipePush(this, pushed);
    },
    async toSync(_auto, payload, _ws, expectedRevs) {
      callNum += 1;
      seenExpected.push(Object.assign({}, expectedRevs));
      if (callNum === 1) {
        // Simulate Tab B committing rev 200 to shared localStorage WHILE Tab A upload is in flight!
        await new Promise((ok) => { releaseFirstUpload = ok; });
        return {
          error: {
            code: 4009,
            data: { conflict_keys: ["note"], store_revs: { note: "200" }, fresh_revs: { note: "200" } },
            meta: [{ id: "200" }, { id: "100" }],
          },
        };
      }
      return {
        data: [{ id: "300" }, { id: "200" }, { id: "100" }],
        store_revs: { note: "300" },
        fresh_revs: { note: "300" },
      };
    },
    async getDetail(id, _type, _keys) {
      const remote = {
        list: [
          { id: "nA", title: "A", content: "<p>A ALPHA</p>", time: 100, updatetime: 110 },
          { id: "nB", title: "B", content: "<p>B BRAVO</p>", time: 100, updatetime: 120 },
        ],
        checkedId: "nB",
      };
      await ips.applyRemoteStore(this, noteStore, remote);
      ips.onDownloadApplied(this, ["note"], id, { note: remote });
    },
  };
  ips.attachSync(sync, () => ({ isLogin: true, userInfo: { uid: "u1" } }), [noteStore], mobx);
  ips._.writeLocalStoreRevs("u1", { note: "100" });
  ips._.writeSyncBaseStore("u1", "note", {
    list: [
      { id: "nA", title: "A", content: "<p>A</p>", time: 100, updatetime: 100 },
      { id: "nB", title: "B", content: "<p>B</p>", time: 100, updatetime: 100 },
    ],
  });

  // Scenario A: in-flight race — shared localStorage moves to 200 mid-upload
  const p = ips.runAutoBackup(sync, { note: { list: noteStore.list, checkedId: "nA" } }, "note");
  await new Promise((r) => setTimeout(r, 10));
  ips._.writeLocalStoreRevs("u1", { note: "200" }); // Tab B commits while Tab A is in flight
  releaseFirstUpload();
  const res = await p;
  assert.equal(res.error, undefined);
  assert.deepEqual(seenExpected, [{ note: "100" }, { note: "200" }]);
  assert.equal(noteStore.list.find((n) => n.id === "nA").content, "<p>A ALPHA</p>");
  assert.equal(noteStore.list.find((n) => n.id === "nB").content, "<p>B BRAVO</p>");

  // Scenario B: queued-before-send race — pushBackup pins rev 300 before Tab B bumps localStorage to 400
  ips.pushBackup("note", { list: noteStore.list, checkedId: "nA" });
  ips._.writeLocalStoreRevs("u1", { note: "400" });
  const queuedExpected = [];
  sync.toSync = async (_auto, _payload, _ws, expectedRevs) => {
    queuedExpected.push(Object.assign({}, expectedRevs));
    return { data: [{ id: "500" }], store_revs: { note: "500" }, fresh_revs: { note: "500" } };
  };
  await ips.runAutoBackup(sync, { note: { list: noteStore.list, checkedId: "nA" } }, "note");
  assert.deepEqual(queuedExpected, [{ note: "300" }]);
});

test("Wave 5 #2: synchronous pushBackup, pre-attach buffer, ips-dirty-keys & base-diff rehydration", async () => {
  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); },
    removeItem: (k) => { storage.delete(k); },
  };
  const ips = load({ localStorage });
  const mobx = { i: (fn) => fn(), j: (v) => JSON.parse(JSON.stringify(v)) };

  // Pre-attach call buffers synchronously without needing chunk 8
  assert.equal(ips.pushBackup("note", { list: [{ id: "n0", title: "early", content: "<p>early</p>" }], checkedId: "n0" }), true);

  const noteStore = {
    backupFileKey: "note",
    firstSync: true,
    list: [{ id: "n1", title: "old", content: "<p>old OFFLINE-EDIT</p>", updatetime: 200 }],
    checkedId: "n1",
    async getBackupData() { return { list: this.list, checkedId: this.checkedId }; },
  };
  const pushedLog = [];
  const sync = {
    firstSync: true,
    isOpenSync: true,
    isRecovered: true,
    syncId: "100",
    autosSyncList: [{ id: "100" }],
    autoBackupPipe: { data: {}, websocketKeys: [], timestamp: 0 },
    pushAutoBackupPipe(pushed) {
      pushedLog.push(Object.keys(pushed));
      Object.keys(pushed).forEach((k) => {
        this.autoBackupPipe.data[k] = pushed[k];
        if (!this.autoBackupPipe.websocketKeys.includes(k)) this.autoBackupPipe.websocketKeys.push(k);
      });
      this.autoBackupPipe.timestamp = Math.max(Date.now(), this.autoBackupPipe.timestamp + 1);
      ips.recordPipePush(this, pushed);
    },
  };

  ips.attachSync(sync, () => ({ isLogin: true, userInfo: { uid: "u1" } }), [noteStore], mobx);
  // Pre-attach edit flushed synchronously into pipe
  assert.deepEqual(pushedLog, [["note"]]);
  assert.equal(sync.autoBackupPipe.websocketKeys.includes("note"), true);
  assert.ok(ips._.readDirtyKeys("u1").note > 0);

  // Clear pipe (simulating interrupted IndexedDB write before tab close); ips-dirty-keys still triggers rehydration!
  sync.autoBackupPipe = { data: {}, websocketKeys: [], timestamp: 0 };
  const hydrated = await ips._.rehydrateDirtyKeys(sync);
  assert.equal(hydrated, true);
  assert.deepEqual(sync.autoBackupPipe.websocketKeys, ["note"]);
  assert.equal(sync.autoBackupPipe.data.note.list[0].content, "<p>old OFFLINE-EDIT</p>");

  // Even if ips-dirty-keys were absent, base diff still flags dirty & rehydrates for solo upload
  ips.cleanupPipe(sync, sync.autoBackupPipe.timestamp, ["note"]);
  assert.deepEqual(ips._.readDirtyKeys("u1"), {});
  ips._.writeSyncBaseStore("u1", "note", { list: [{ id: "n1", title: "old", content: "<p>old</p>", updatetime: 100 }] });
  assert.equal(ips._.storeDiffersFromBase(noteStore, "note", "u1"), true);
  const hydratedByBase = await ips._.rehydrateDirtyKeys(sync);
  assert.equal(hydratedByBase, true);
  assert.deepEqual(sync.autoBackupPipe.websocketKeys, ["note"]);
});

test("Wave 5 #5 (Option B): fresh_revs gates downloads while store_revs gates write CAS", async () => {
  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); },
    removeItem: (k) => { storage.delete(k); },
  };
  const ips = load({ localStorage });
  const mobx = { i: (fn) => fn(), j: (v) => v };
  const downloaded = [];
  const sync = {
    isOpenSync: true,
    isRecovered: true,
    syncId: "100",
    autosSyncList: [{ id: "200" }, { id: "100" }],
    autoBackupPipe: { data: {}, websocketKeys: [], timestamp: 0 },
    async getDetail(id, _type, keys) { downloaded.push({ id, keys }); },
    tiggerBackup() {},
  };
  ips.attachSync(sync, () => ({ isLogin: true, userInfo: { uid: "u1" } }), [], mobx);
  ips._.writeLocalStoreRevs("u1", { setting: "100" });
  ips._.writeLocalFreshRevs("u1", { setting: "100" });

  // Server reports Device A restored missing "note" at 200: store_revs has note:200, fresh_revs still only has setting:100
  ips.onSyncList({ auto: [{ id: "200" }, { id: "100" }], store_revs: { setting: "100", note: "200" }, fresh_revs: { setting: "100" } });
  await ips.pullAutoLatest(sync, { id: "200" }, "all");
  assert.deepEqual(downloaded, []);
  // Write CAS still uses local store_revs (""), so concurrent note upload triggers 4009 instead of overwriting A
  assert.deepEqual(ips.buildExpectedRevs(["note", "setting"]), { note: "", setting: "100" });

  // Once a real fresh note edit lands (fresh_revs.note = 300), pullAutoLatest downloads note
  ips.onSyncList({ auto: [{ id: "300" }, { id: "200" }], store_revs: { setting: "100", note: "300" }, fresh_revs: { setting: "100", note: "300" } });
  await ips.pullAutoLatest(sync, { id: "300" }, "all");
  assert.deepEqual(downloaded, [{ id: "300", keys: "note" }]);
});

test("Wave 5 #6: clean online base seeding and historical base fetch on post-upgrade divergence", async () => {
  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); },
    removeItem: (k) => { storage.delete(k); },
  };
  const ips = load({ localStorage });
  const mobx = { i: (fn) => fn(), j: (v) => JSON.parse(JSON.stringify(v)) };
  const noteStore = {
    backupFileKey: "note",
    firstSync: true,
    list: [{ id: "n1", title: "old-saved", content: "<p>old-saved</p>", updatetime: 100 }],
    checkedId: "n1",
    stopAutoBackupReaction() {},
    restartAutoBackupReaction() {},
  };
  const fetchedHistory = [];
  const syncApi = {
    async getSyncDetail(id, type, keys, base) {
      fetchedHistory.push({ id, type, keys, base });
      if (id === "100" && keys === "note") {
        return { data: { note: { list: [{ id: "n1", title: "old-saved", content: "<p>old-saved</p>", updatetime: 100 }], checkedId: "n1" } } };
      }
      return { data: {} };
    },
  };
  const sync = {
    isOpenSync: true,
    isRecovered: true,
    syncId: "100",
    autosSyncList: [{ id: "100" }],
    autoBackupPipe: { data: {}, websocketKeys: [], timestamp: 0 },
    async getDetail() {},
    tiggerBackup() {},
  };
  ips.attachSync(sync, () => ({ isLogin: true, userInfo: { uid: "u1" } }), [noteStore], mobx, syncApi);
  ips._.writeLocalStoreRevs("u1", { note: "100" });
  ips.onSyncList({ auto: [{ id: "100" }], store_revs: { note: "100" }, fresh_revs: { note: "100" } });

  // Part A: clean online seed writes ips-sync-base immediately when localRev === remoteRev and store is clean
  await ips.pullAutoLatest(sync, { id: "100" }, "all");
  const seeded = ips._.readSyncBaseStore("u1", "note");
  assert.ok(seeded && Array.isArray(seeded.list));
  assert.deepEqual(seeded.list.map((n) => n.title), ["old-saved"]);

  // Part B: simulate missing ips-sync-base after upgrade + offline draft + remote delete of old-saved
  storage.delete("ips-sync-base:u1");
  noteStore.list = [
    { id: "n2", title: "draft", content: "<p>draft</p>", updatetime: 200 },
    { id: "n1", title: "old-saved", content: "<p>old-saved</p>", updatetime: 100 },
  ];
  sync.autoBackupPipe = { data: { note: { list: noteStore.list, checkedId: "n2" } }, websocketKeys: ["note"], timestamp: 200 };
  sync.autosSyncList = [{ id: "200" }, { id: "100" }];
  ips.onSyncList({ auto: [{ id: "200" }, { id: "100" }], store_revs: { note: "200" }, fresh_revs: { note: "200" } });
  await ips.applyRemoteStore(sync, noteStore, { list: [], checkedId: "" });
  assert.deepEqual(fetchedHistory, [{ id: "100", type: "auto", keys: "note", base: "" }]);
  // old-saved deletion is honored while offline draft is preserved!
  assert.deepEqual(noteStore.list.map((n) => n.title), ["draft"]);
});

test("Wave 5 #7: mergeWeather and mergeSetting perform field-level 3-way merge and wire into applyRemoteStore", async () => {
  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); },
    removeItem: (k) => { storage.delete(k); },
  };
  const ips = load({ localStorage });

  // mergeWeather: A adds Shenzhen while B toggles celsius -> fahrenheit
  const baseW = { unit: "celsius", list: [{ cid: "101020100", name: "上海", top: 0, open: 0, items: [{ time: "2026-12-30" }], updatedAt: 100 }] };
  const remoteW = {
    unit: "celsius",
    list: [
      { cid: "101020100", name: "上海", top: 0, open: 0, items: [{ time: "2026-12-30" }], updatedAt: 200 },
      { cid: "101280601", name: "深圳", top: 0, open: 0, items: [{ time: "2026-12-30" }], updatedAt: 200 },
    ],
  };
  const localW = { unit: "fahrenheit", list: [{ cid: "101020100", name: "上海", top: 0, open: 0, items: [{ time: "2026-12-30" }], updatedAt: 100 }] };
  const mergedW = ips.mergeWeather(localW, remoteW, baseW);
  assert.equal(mergedW.unit, "fahrenheit");
  assert.deepEqual(mergedW.list.map((c) => c.name), ["上海", "深圳"]);
  assert.equal(mergedW.list[0].updatedAt, 200);

  // mergeWeather: remote city delete is honored when base had city and local didn't modify it
  const mergedDel = ips.mergeWeather(
    { unit: "fahrenheit", list: remoteW.list },
    { unit: "celsius", list: [remoteW.list[0]] },
    remoteW,
  );
  assert.equal(mergedDel.unit, "fahrenheit");
  assert.deepEqual(mergedDel.list.map((c) => c.name), ["上海"]);

  // mergeSetting: A hides windmill while B enables pagin; nested objects & arrays preserved
  const baseS = { setting: { view: { windmill: true, pagin: false, secretGarden: false }, layout: { col: 5, row: 3, customItem: [3, 5] } } };
  const remoteS = { setting: { view: { windmill: false, pagin: false, secretGarden: false }, layout: { col: 5, row: 3, customItem: [3, 5] } } };
  const localS = { setting: { view: { windmill: true, pagin: true, secretGarden: false }, layout: { col: 6, row: 3, customItem: [3, 6] } } };
  const mergedS = ips.mergeSetting(localS, remoteS, baseS);
  assert.equal(mergedS.setting.view.windmill, false);
  assert.equal(mergedS.setting.view.pagin, true);
  assert.equal(mergedS.setting.layout.col, 6);
  assert.deepEqual(mergedS.setting.layout.customItem, [3, 6]);

  // Wired through applyRemoteStore for dirty weather & setting
  const mobx = { i: (fn) => fn(), j: (v) => JSON.parse(JSON.stringify(v)) };
  const weatherStore = {
    backupFileKey: "weather",
    firstSync: true,
    unit: "fahrenheit",
    list: localW.list,
    lastUpdated: 100,
    stopAutoBackupReaction() {},
    restartAutoBackupReaction() {},
  };
  const settingStore = {
    backupFileKey: "setting",
    firstSync: true,
    setting: localS.setting,
    updatetime: 100,
    stopAutoBackupReaction() {},
    restartAutoBackupReaction() {},
  };
  const sync = {
    isOpenSync: true,
    isRecovered: true,
    syncId: "100",
    autosSyncList: [{ id: "200" }],
    autoBackupPipe: { data: { weather: localW, setting: localS }, websocketKeys: ["weather", "setting"], timestamp: 150 },
  };
  ips.attachSync(sync, () => ({ isLogin: true, userInfo: { uid: "u1" } }), [weatherStore, settingStore], mobx);
  ips._.writeLocalStoreRevs("u1", { weather: "100", setting: "100" });
  ips._.writeSyncBaseStore("u1", "weather", baseW);
  ips._.writeSyncBaseStore("u1", "setting", baseS);
  ips.onSyncList({ auto: [{ id: "200" }], store_revs: { weather: "200", setting: "200" }, fresh_revs: { weather: "200", setting: "200" } });

  await ips.applyRemoteStore(sync, weatherStore, remoteW);
  assert.equal(weatherStore.unit, "fahrenheit");
  assert.deepEqual(weatherStore.list.map((c) => c.name), ["上海", "深圳"]);
  assert.deepEqual(sync.autoBackupPipe.data.weather.list.map((c) => c.name), ["上海", "深圳"]);

  await ips.applyRemoteStore(sync, settingStore, remoteS);
  assert.equal(settingStore.setting.view.windmill, false);
  assert.equal(settingStore.setting.view.pagin, true);
  assert.equal(sync.autoBackupPipe.data.setting.setting.view.windmill, false);
  assert.equal(sync.autoBackupPipe.data.setting.setting.view.pagin, true);
});

test("Wave 5 #8: cancelled note image upload fires authenticated POST /v2/upload/discard", async () => {
  let boxDeletedPlaceholder = false;
  const discardPosts = [];
  const placeholder = {
    classList: { remove() {} },
    setAttribute() {},
    querySelector() { return null; },
  };
  const fakeBox = {
    innerHTML: "<p>just text</p>",
    contains(n) { return n === fakeBox || (!boxDeletedPlaceholder && n === placeholder); },
    querySelector() { return boxDeletedPlaceholder ? null : placeholder; },
    appendChild() { throw new Error("must not append cancelled image"); },
  };
  const fakeRange = {
    collapsed: true,
    commonAncestorContainer: fakeBox,
    insertNode() {},
    cloneRange() { return { setStartAfter() {}, collapse() {} }; },
  };
  const fakeDoc = {
    createElement() {
      let child = placeholder;
      return {
        set innerHTML(_) {},
        get firstChild() { const c = child; child = null; return c; },
      };
    },
    createDocumentFragment() {
      return { appendChild(c) { return c; } };
    },
  };
  const ips = load({
    document: fakeDoc,
    URL: { createObjectURL() { return "blob:discard-1"; }, revokeObjectURL() {} },
    Image: class { set src(_) { this.width = 100; this.height = 50; queueMicrotask(() => this.onload && this.onload()); } },
    getSelection() { return { rangeCount: 1, getRangeAt() { return fakeRange; }, removeAllRanges() {}, addRange() {} }; },
  });
  ips.attachApi({
    async post(url, body, opts) {
      discardPosts.push({ url, body, opts });
      return { code: 0, data: { unlinked: [body.key] } };
    },
  }, "http://127.0.0.1:17841/v2");

  const panel = {
    editBox: fakeBox,
    store: {
      checkedNote: { id: "n1", content: "<p>just text</p>" },
      list: [{ id: "n1", content: "<p>just text</p>" }],
      async upload() {
        boxDeletedPlaceholder = true;
        return {
          data: {
            url: "http://127.0.0.1:17841/files/uploads/infinity-notes-img/u1/note-1.png",
            key: "uploads/infinity-notes-img/u1/note-1.png",
          },
        };
      },
    },
    async reStorePosition() {},
    updateContent() { throw new Error("must not save cancelled image"); },
  };
  await ips.handleInsertImg(panel, { file: { size: 404 } }, {
    randomId: () => "note-discard-1",
    message: { error() {} },
    i18n: (k) => k,
    loadingSrc: "",
  });
  assert.equal(discardPosts.length, 1);
  assert.equal(discardPosts[0].url, "http://127.0.0.1:17841/v2/upload/discard");
  assert.deepEqual(discardPosts[0].body, {
    key: "uploads/infinity-notes-img/u1/note-1.png",
    url: "http://127.0.0.1:17841/files/uploads/infinity-notes-img/u1/note-1.png",
  });
  assert.deepEqual(discardPosts[0].opts, { _auth: true });

  // Also test fetch fallback when attachApi was not called
  const fetchCalls = [];
  const ipsFallback = load({
    fetch: async (url, opts) => {
      fetchCalls.push({ url, opts });
      return { ok: true, json: async () => ({ code: 0 }) };
    },
  });
  ipsFallback.attachSync({ isOpenSync: true }, () => ({ isLogin: true, token: "jwt-123", userInfo: { uid: "u1" } }), []);
  await ipsFallback.discardUploadedImage(
    "uploads/infinity-notes-img/u1/note-2.png",
    "http://127.0.0.1:18888/files/uploads/infinity-notes-img/u1/note-2.png",
  );
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, "http://127.0.0.1:18888/v2/upload/discard");
  assert.equal(fetchCalls[0].opts.headers.Authorization, "Bearer jwt-123");
});

test("Wave 5 hygiene: logout/!isOpenSync clears all sync keys (even after recordPipePush-only) and u1->u2 switch resets in-memory sync state", async () => {
  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); },
    removeItem: (k) => { storage.delete(k); },
  };
  const ips = load({ localStorage });
  const mobx = { i: (fn) => fn(), j: (v) => JSON.parse(JSON.stringify(v)) };
  const user = { isLogin: true, userInfo: { uid: "u1" } };
  const sync = {
    firstSync: true,
    isOpenSync: true,
    isRecovered: true,
    syncId: "100",
    autosSyncList: [{ id: "100" }],
    autoBackupPipe: { data: {}, websocketKeys: [], timestamp: 0 },
    async toSync(_auto, _payload, _ws, expectedRevs) {
      return { data: [{ id: "999" }], store_revs: { note: "999" }, fresh_revs: { note: "999" }, _seenExpected: expectedRevs };
    },
    async getDetail() {},
    tiggerBackup() {},
  };
  ips.attachSync(sync, () => user, [], mobx);

  // Part A: ONLY recordPipePush runs before logout wipes userInfo -> clearStoreRevs must still clear u1's ips-dirty-keys!
  ips._.writeLocalStoreRevs("u1", { note: "100" });
  ips._.writeLocalFreshRevs("u1", { note: "100" });
  ips._.writeSyncBaseStore("u1", "note", { list: [{ id: "n1", title: "A", content: "<p>A</p>" }] });
  sync.autoBackupPipe = { data: { note: { list: [] } }, websocketKeys: ["note"], timestamp: 123 };
  ips.recordPipePush(sync, { note: { list: [] } });
  assert.ok(storage.has("ips-dirty-keys:u1"));
  assert.equal(ips._.pipeKeyExpectedRev().note, "100");

  // Simulate logout clearing userInfo before clearStoreRevs runs
  user.isLogin = false;
  user.userInfo = {};
  ips.clearStoreRevs();
  assert.equal(storage.has("ips-store-revs:u1"), false);
  assert.equal(storage.has("ips-fresh-revs:u1"), false);
  assert.equal(storage.has("ips-dirty-keys:u1"), false);
  assert.equal(storage.has("ips-sync-base:u1"), false);
  assert.deepEqual(ips._.pipeKeyExpectedRev(), {});
  assert.equal(ips._.serverStoreRevs(), null);
  assert.equal(ips._.serverFreshRevs(), null);

  // Part B: Direct u1 -> u2 account switch (isLogin stays true, clearStoreRevs does NOT run)
  user.isLogin = true;
  user.userInfo = { uid: "u1" };
  ips._.writeLocalStoreRevs("u1", { note: "100" });
  ips._.writeLocalFreshRevs("u1", { note: "100" });
  ips.onSyncList({ auto: [{ id: "100" }], store_revs: { note: "100" }, fresh_revs: { note: "100" } });
  ips.recordPipePush(sync, { note: { list: [{ id: "n-u1", title: "u1" }] } });
  assert.equal(ips._.pipeKeyExpectedRev().note, "100");
  assert.deepEqual(ips._.serverStoreRevs(), { note: "100" });
  assert.deepEqual(ips._.serverFreshRevs(), { note: "100" });

  // Pre-seed u2's persisted localStorage to verify u2's localStorage is preserved on switch
  ips._.writeLocalStoreRevs("u2", { note: "200" });
  ips._.writeLocalFreshRevs("u2", { note: "200" });
  ips._.writeSyncBaseStore("u2", "note", { list: [{ id: "n-u2", title: "u2", content: "<p>u2</p>" }] });

  // Switch directly u1 -> u2 (e.g. cross-tab store-user rollback)
  user.userInfo = { uid: "u2" };
  // recordPipePush for u2 must reset u1's in-memory state first and pin u2's rev ("200"), NOT u1's ("100")!
  ips.recordPipePush(sync, { note: { list: [{ id: "n-u2", title: "u2-edit" }] } });
  assert.equal(ips._.pipeKeyExpectedRev().note, "200");
  assert.equal(ips._.serverStoreRevs(), null);
  assert.equal(ips._.serverFreshRevs(), null);
  assert.equal(sync._serverStoreRevs, null);
  assert.equal(sync._serverFreshRevs, null);
  // u2's persisted localStorage was preserved intact
  assert.deepEqual(ips._.readLocalStoreRevs("u2"), { note: "200" });
  assert.deepEqual(ips._.readLocalFreshRevs("u2"), { note: "200" });
  assert.ok(ips._.readSyncBaseStore("u2", "note"));

  // runAutoBackup for u2 must send u2's expected_revs ("200"), never u1's ("100")
  const seen = [];
  sync.toSync = async (_auto, _payload, _ws, expectedRevs) => {
    seen.push(Object.assign({}, expectedRevs));
    return { data: [{ id: "250" }], store_revs: { note: "250" }, fresh_revs: { note: "250" } };
  };
  await ips.runAutoBackup(sync, { note: { list: [{ id: "n-u2", title: "u2-edit" }] } }, "note");
  assert.deepEqual(seen, [{ note: "200" }]);

  // Also test direct u2 -> u3 switch before recordPipePush (e.g. pullAutoLatest / buildExpectedRevs)
  ips.onSyncList({ auto: [{ id: "250" }], store_revs: { note: "250" }, fresh_revs: { note: "250" } });
  ips.recordPipePush(sync, { note: { list: [] } });
  assert.equal(ips._.pipeKeyExpectedRev().note, "250");
  user.userInfo = { uid: "u3" };
  ips._.writeLocalStoreRevs("u3", { note: "300" });
  // buildExpectedRevs triggers switch reset so u2's pinned rev & serverStoreRevs are cleared
  assert.deepEqual(ips.buildExpectedRevs(["note"]), { note: "300" });
  assert.deepEqual(ips._.pipeKeyExpectedRev(), {});
  assert.equal(ips._.serverStoreRevs(), null);
  assert.equal(ips._.serverFreshRevs(), null);
});

/* ---- legacy icon paths: root-relative backend URLs in the extension ---- */
test("legacy normalizer: root-relative /favicon and /legacy-icon URLs get the backend origin in the extension", () => {
  const src = fs.readFileSync(path.join(ROOT, "scripts", "legacy-url-normalizer.js"), "utf8");
  const make = (origin) => new Function("location", src + "\nreturn { __cleanLegacyIcon, __normalizeLegacySites };")(origin ? { origin } : undefined);
  const base = "http://127.0.0.1:17841";
  const ext = make("chrome-extension://abcdef");
  assert.equal(ext.__cleanLegacyIcon("/favicon/192.168.8.10.png", "192.168.8.10", base), base + "/favicon/192.168.8.10.png");
  assert.equal(ext.__cleanLegacyIcon("/favicon/host.png?x=1", "host", base), base + "/favicon/host.png?x=1");
  assert.equal(ext.__cleanLegacyIcon("/legacy-icon?u=https%3A%2F%2Fa", "a", base), base + "/legacy-icon?u=https%3A%2F%2Fa");
  // an absolute foreign URL is not a backend-relative asset and stays untouched
  assert.equal(ext.__cleanLegacyIcon("https://other.example/favicon/x.png", "other.example", base), "https://other.example/favicon/x.png");
  // official icons still go through the migration cache
  assert.equal(ext.__cleanLegacyIcon("https://infinitypro-img.infinitynewtab.com/custom-icon/a.png", "x", base),
    base + "/legacy-icon?u=" + encodeURIComponent("https://infinitypro-img.infinitynewtab.com/custom-icon/a.png"));
  // the web build is same-origin and keeps the relative paths
  const web = make(base);
  assert.equal(web.__cleanLegacyIcon("/favicon/192.168.8.10.png", "192.168.8.10", base), "/favicon/192.168.8.10.png");
  assert.equal(web.__cleanLegacyIcon("/legacy-icon?u=x", "a", base), "/legacy-icon?u=x");
  // nested children are rewritten in place
  const sites = [[{ target: "https://a.example/", bgImage: "/favicon/a.example.png",
    children: [{ target: "https://b.example/", bgColorImage: "/legacy-icon?u=b" }] }]];
  ext.__normalizeLegacySites(sites, base);
  assert.equal(sites[0][0].bgImage, base + "/favicon/a.example.png");
  assert.equal(sites[0][0].children[0].bgColorImage, base + "/legacy-icon?u=b");
});

test("page: locally stored root-relative icons are repaired in the extension with assetBase", () => {
  const fakeMobx = { h: (data, cb) => { cb(); return () => {}; }, i: (fn) => fn(), j: (x) => x };
  const settingStore = { firstSync: true, setting: { view: { secretGarden: false }, layout: { col: 6, row: 3 } } };
  const makeStore = (sites) => ({
    sites, secretGarden: null, firstSync: true, currentPageIndex: 0,
    finishingSites() {}, addSite(item) { this.sites[this.sites.length - 1].push(item); return 0; },
  });
  const ips = load({ location: { origin: "chrome-extension://abcdef" } });
  const siteStore = makeStore([[
    { target: "https://a.example/", bgImage: "/favicon/a.example.png",
      children: [{ target: "https://b.example/", bgColorImage: "/legacy-icon?u=b" }] },
    { target: "https://c.example/", bgImage: "https://other.example/icon.png" },
    { target: "https://d.example/", bgImage: "http://127.0.0.1:17841/favicon/d.example.png" },
  ]]);
  ips.attach({ siteStore, settingStore, mobx: fakeMobx, assetBase: "http://127.0.0.1:17841" });
  assert.equal(siteStore.sites[0][0].bgImage, "http://127.0.0.1:17841/favicon/a.example.png");
  assert.equal(siteStore.sites[0][0].children[0].bgColorImage, "http://127.0.0.1:17841/legacy-icon?u=b");
  assert.equal(siteStore.sites[0][1].bgImage, "https://other.example/icon.png");
  assert.equal(siteStore.sites[0][2].bgImage, "http://127.0.0.1:17841/favicon/d.example.png");

  // the web build passes no assetBase: relative paths stay same-origin and untouched
  const web = load({ location: { origin: "http://127.0.0.1:17841" } });
  const webStore = makeStore([[{ target: "https://a.example/", bgImage: "/favicon/a.example.png" }]]);
  web.attach({ siteStore: webStore, settingStore, mobx: fakeMobx });
  assert.equal(webStore.sites[0][0].bgImage, "/favicon/a.example.png");
});

test("windmill: an active wallpaper source switches within that source, default falls back to random", async () => {
  const auto = { wpSource: "InfinityLandscape", type: "cloudAuto", id: "a", calls: 0,
    async timeToSwitchWallpaper() { this.calls++; this.id = "b"; } };
  assert.equal(await IPS.windmillSwitch(auto), true);
  assert.equal(auto.id, "b");
  assert.equal(auto.calls, 1);

  // Bing source also switches within its source
  const bing = { wpSource: "bing", type: "bing", id: "a", async timeToSwitchWallpaper() { this.id = "b"; } };
  assert.equal(await IPS.windmillSwitch(bing), true);

  // No source / plain single wallpaper: let the original /random-wallpaper run
  const plain = { wpSource: "", type: "cloud", id: "x", calls: 0, async timeToSwitchWallpaper() { this.calls++; } };
  assert.equal(await IPS.windmillSwitch(plain), false);
  assert.equal(plain.calls, 0);

  // A source that cannot advance (e.g. single image library) also falls back
  const stuck = { wpSource: "lib-1", type: "userLibraryAuto", id: "x", async timeToSwitchWallpaper() {} };
  assert.equal(await IPS.windmillSwitch(stuck), false);
});
