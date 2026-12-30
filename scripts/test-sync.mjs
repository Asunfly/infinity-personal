#!/usr/bin/env node
/**
 * Backup snapshot test for the private backend.
 *
 * After its first backup the client uploads only the stores that changed.
 * The server keeps three records per type, so each record has to be the
 * complete state at that moment, or the unchanged stores fall out of the
 * cloud and a newly signed-in device restores a fraction of the data.
 *
 * Starts its own backend on a throwaway port and DATA_DIR (never the dev or
 * production data) and checks:
 *   - every record is a complete snapshot, also after the full one is pruned
 *   - "latest" can be narrowed to what changed after a record the client
 *     already has (`base`), and is complete without one
 *   - records are ordered by when they were committed
 *   - records written before snapshots existed are still served and are
 *     completed by the next backup
 *   - stores such an account lost from the cloud are reported, and uploading
 *     them again restores the cloud without overwriting other devices
 *
 *   node scripts/test-sync.mjs
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 19600 + Math.floor(Math.random() * 300);
const B = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "inf-sync-"));

let failed = 0;
let passed = 0;
function check(name, cond, detail) {
  if (cond) { passed += 1; console.log(`  ok   ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${detail !== undefined ? ` -> ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); }
}
const md5 = (s) => crypto.createHash("md5").update(s).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Structural equality; object key order does not matter, array order does. */
const canon = (v) => (Array.isArray(v) ? v.map(canon)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

async function api(method, pathname, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch(B + pathname, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
}
async function register(email) {
  const r = await api("POST", "/v2/user/register", { body: { email, password: md5("secret-pass-1") } });
  if (!r || r.code !== 0) throw new Error(`register ${email} failed: ${JSON.stringify(r)}`);
  return r.data;
}
/** One device: its session and the three steps of a backup. */
function device(token) {
  const ask = async (type, data) => {
    const keys = Object.keys(data).join(",");
    const t = await api("GET", `/v2/sync/token?type=${type}&keys=${keys}`, { token });
    if (t.code !== 0) throw new Error(`sync/token: ${JSON.stringify(t)}`);
    return { type, data, keys, entries: t.data, record: String(t.data[0].timestamp) };
  };
  const upload = async (pending, only) => {
    for (const e of pending.entries) {
      if (only && !only.includes(e.key)) continue;
      const fd = new FormData();
      fd.append("token", e.token);
      fd.append("key", e.url);
      fd.append("file", new Blob([JSON.stringify(pending.data[e.key])], { type: "application/json" }), "blob");
      const up = await fetch(e.host, { method: "POST", body: fd });
      if (!up.ok) throw new Error(`upload ${e.key}: HTTP ${up.status}`);
    }
  };
  const done = (pending, expectedRevs) => {
    const body = { type: pending.type, websocketkeys: pending.keys, keys: pending.keys, record_time: Number(pending.record) };
    if (expectedRevs !== undefined) body.expected_revs = expectedRevs;
    return api("POST", "/v2/sync/done", { token, body });
  };
  const backup = async (data, type = "auto", expectedRevs) => {
    const pending = await ask(type, data);
    await upload(pending);
    const d = await done(pending, expectedRevs);
    if (d.code !== 0) throw new Error(`sync/done: ${JSON.stringify(d)}`);
    return {
      record: pending.record,
      list: d.meta.map((m) => m._id),
      storeRevs: d.data && d.data.store_revs,
      freshRevs: d.data && d.data.fresh_revs,
      raw: d,
    };
  };
  const read = async (query) => {
    const dl = await api("GET", `/v2/sync/download_url?${query}`, { token });
    if (dl.code !== 0) return { code: dl.code };
    const out = {};
    for (const f of dl.data) {
      const r = await fetch(f.url);
      out[f.fileKey] = r.status === 200 ? await r.json() : `HTTP ${r.status}`;
    }
    return out;
  };
  return { ask, upload, done, backup, read, list: () => api("GET", "/v2/sync/list", { token }) };
}

const server = spawn(process.execPath, ["server.js"], {
  cwd: path.join(ROOT, "backend"),
  env: Object.assign({}, process.env, {
    PORT: String(PORT), HOST: "127.0.0.1", DATA_DIR: DATA,
    PUBLIC_BASE_URL: B, WALLPAPER_UPSTREAM: "off", ALLOW_REGISTER: "", MOCK_OAUTH: "", TRUST_PROXY: "",
  }),
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => { serverLog += d; });
server.stderr.on("data", (d) => { serverLog += d; });

async function main() {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${B}/health`)).ok) break; } catch (e) { /* not up yet */ }
    await sleep(100);
  }
  const STORES = ["site", "setting", "wallpaper", "searcher", "todo", "note", "weather"]; // the client's seven stores
  const full = (v) => Object.fromEntries(STORES.map((k) => [k, { store: k, v }]));

  console.log("== every record is a complete snapshot ==");
  const alice = await register(`sync-a-${Date.now()}@example.com`);
  const a = device(alice.token);
  const syncDir = path.join(DATA, "uploads", "sync", alice.user.uid, "auto");
  check("no backup yet: latest is 'not found'", (await a.read("id=latest&type=auto&keys=all")).code === 4004);
  check("no backup yet: nothing is reported missing (the client uploads everything by itself)",
    same((await a.list()).meta.missing, []));
  const r1 = await a.backup(full(1));
  check("first backup holds all seven stores", same(await a.read("id=latest&type=auto&keys=all"), full(1)));
  check("a complete cloud reports nothing missing", same((await a.list()).meta.missing, []));
  const r2 = await a.backup({ site: { store: "site", v: 2 } });
  const r3 = await a.backup({ setting: { store: "setting", v: 3 } });
  const expect3 = Object.assign(full(1), { site: { store: "site", v: 2 }, setting: { store: "setting", v: 3 } });
  check("a backup of one store still yields the whole state", same(await a.read("id=latest&type=auto&keys=all"), expect3));
  const r4 = await a.backup({ site: { store: "site", v: 4 } });
  const r5 = await a.backup({ note: { store: "note", v: 5 } });
  const expect5 = Object.assign({}, expect3, { site: { store: "site", v: 4 }, note: { store: "note", v: 5 } });
  check("the list keeps the newest three records, newest first", same(r5.list, [r5.record, r4.record, r3.record]), r5.list);
  check("pruned records are removed from disk",
    !fs.existsSync(path.join(syncDir, r1.record)) && !fs.existsSync(path.join(syncDir, r2.record)) &&
    fs.readdirSync(syncDir).sort().join() === [r3.record, r4.record, r5.record].sort().join(), fs.readdirSync(syncDir));
  check("after the full record is pruned, latest is still complete", same(await a.read("id=latest&type=auto&keys=all"), expect5));
  check("stores that never changed again survive (todo, wallpaper, searcher, weather)",
    ["todo", "wallpaper", "searcher", "weather"].every((k) => fs.existsSync(path.join(syncDir, r5.record, `${k}.json`))));
  check("an older record restores the state of its own moment",
    same(await a.read(`id=${r3.record}&type=auto&keys=all`), expect3) &&
    same(await a.read(`id=${r4.record}&type=auto&keys=all`), Object.assign({}, expect3, { site: { store: "site", v: 4 } })));
  check("a pruned record is 'not found'", (await a.read(`id=${r1.record}&type=auto&keys=all`)).code === 4004);
  check("keys= narrows the answer", same(await a.read("id=latest&type=auto&keys=site,note"),
    { site: { store: "site", v: 4 }, note: { store: "note", v: 5 } }));

  console.log("== latest, relative to what the client already has ==");
  check("base one record back: only what that record uploaded",
    same(await a.read(`id=latest&type=auto&keys=all&base=${r4.record}`), { note: { store: "note", v: 5 } }));
  check("base two records back: everything uploaded since",
    same(await a.read(`id=latest&type=auto&keys=all&base=${r3.record}`), { site: { store: "site", v: 4 }, note: { store: "note", v: 5 } }));
  check("base is the newest record: empty delta (nothing changed after head)",
    same(await a.read(`id=latest&type=auto&keys=all&base=${r5.record}`), {}));
  check("base was pruned from 3-snapshot table: durable sync_events still narrows to changed stores only",
    same(await a.read(`id=latest&type=auto&keys=all&base=${r1.record}`),
      { site: { store: "site", v: 4 }, setting: { store: "setting", v: 3 }, note: { store: "note", v: 5 } }));
  check("explicit keys= with id=latest is honored even when base is head",
    same(await a.read(`id=latest&type=auto&keys=note&base=${r5.record}`), { note: { store: "note", v: 5 } }) &&
    same(await a.read(`id=latest&type=auto&keys=note,todo&base=${r5.record}`), { note: { store: "note", v: 5 }, todo: { store: "todo", v: 1 } }));
  check("base is garbage: the whole snapshot",
    same(await a.read("id=latest&type=auto&keys=all&base=..%2F..%2Fx"), expect5) &&
    same(await a.read("id=latest&type=auto&keys=all&base="), expect5));
  check("base only applies to latest", same(await a.read(`id=${r4.record}&type=auto&keys=all&base=${r3.record}`),
    Object.assign({}, expect3, { site: { store: "site", v: 4 } })));

  console.log("== only what was uploaded is recorded ==");
  const ghost = await a.ask("auto", { site: { store: "site", v: 6 }, todo: { store: "todo", v: 6 } });
  await a.upload(ghost, ["site"]); // the todo upload never arrives
  const ghostDone = await a.done(ghost);
  const afterGhost = await a.read("id=latest&type=auto&keys=all");
  check("a key whose file never arrived keeps its previous content",
    ghostDone.code === 0 && same(afterGhost.todo, { store: "todo", v: 1 }) && same(afterGhost.site, { store: "site", v: 6 }), afterGhost);
  check("...and does not count as changed", same(await a.read(`id=latest&type=auto&keys=all&base=${r5.record}`), { site: { store: "site", v: 6 } }));
  check("...and does not advance store_revs for the missing upload",
    ghostDone.data && ghostDone.data.store_revs.site === ghost.record && ghostDone.data.store_revs.todo === r1.record,
    ghostDone.data && ghostDone.data.store_revs);
  const empty = await a.ask("auto", { site: { store: "site", v: 7 } });
  const emptyDone = await a.done(empty); // nothing uploaded at all
  check("done without any uploaded file is refused", emptyDone.code === 4000, emptyDone);
  check("...and leaves the list alone", same((await a.list()).meta.auto.map((m) => m._id)[0], ghost.record));
  const again = await a.done(ghost);
  check("repeating done does not add a record", again.code === 0 && again.meta.filter((m) => m._id === ghost.record).length === 1, again.meta);

  console.log("== two devices at once: the last one to finish is the newest state ==");
  const b = device((await api("POST", "/v2/user/login", { body: { email: alice.user.email, password: md5("secret-pass-1") } })).data.token);
  const slow = await a.ask("auto", { site: { store: "site", v: 8 } }); // device A gets its token first...
  await sleep(5);
  const quick = await b.backup({ setting: { store: "setting", v: 9 } }); // ...device B backs up in between
  await a.upload(slow);
  const slowDone = await a.done(slow);
  const both = await a.read("id=latest&type=auto&keys=all");
  check("the late finisher heads the list", slowDone.code === 0 && same(slowDone.meta.map((m) => m._id).slice(0, 2), [slow.record, quick.record]), slowDone.meta);
  check("latest has both devices' changes", same(both.site, { store: "site", v: 8 }) && same(both.setting, { store: "setting", v: 9 }), both);
  check("device B, in step with its own record, is told about the site change",
    same(await b.read(`id=latest&type=auto&keys=all&base=${quick.record}`), { site: { store: "site", v: 8 } }));

  const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).ask("auto", { site: { store: "site", v: 0 } })));
  check("upload tokens asked for at the same moment name different records",
    new Set(burst.map((p) => p.record)).size === burst.length, burst.map((p) => p.record));

  console.log("== manual backups are untouched by snapshot completion ==");
  const m1 = await a.backup({ data: { all: 1 } }, "manual");
  const m2 = await a.backup({ data: { all: 2 } }, "manual");
  check("manual records hold their single file", same(await a.read(`id=${m1.record}&type=manual`), { data: { all: 1 } }) &&
    same(await a.read(`id=${m2.record}&type=manual`), { data: { all: 2 } }));
  check("manual and auto lists are separate", (await a.list()).meta.manual.length === 2 && (await a.list()).meta.auto.length === 3);
  check("an auto record id is not a manual record", (await a.read(`id=${slow.record}&type=manual`)).code === 4004);

  console.log("== another account sees none of it ==");
  const mallory = device((await register(`sync-m-${Date.now()}@example.com`)).token);
  check("no records", same((await mallory.list()).meta, { auto: [], manual: [], missing: [], store_revs: {}, fresh_revs: {} }));
  check("latest is 'not found'", (await mallory.read("id=latest&type=auto&keys=all")).code === 4004);
  check("a foreign record id is 'not found', with or without base",
    (await mallory.read(`id=${slow.record}&type=auto&keys=all`)).code === 4004 &&
    (await mallory.read(`id=latest&type=auto&keys=all&base=${slow.record}`)).code === 4004);

  console.log("== records written before snapshots existed ==");
  // The old code stored only the uploaded keys per record and no fresh_json.
  const old = await register(`sync-old-${Date.now()}@example.com`);
  const o = device(old.token);
  const oldDir = path.join(DATA, "uploads", "sync", old.user.uid, "auto");
  const db = new DatabaseSync(path.join(DATA, "backend.db"));
  const legacy = [["1000001", { setting: { store: "setting", v: "old-1" }, todo: { store: "todo", v: "old-1" } }],
    ["1000002", { site: { store: "site", v: "old-2" } }],
    ["1000003", { site: { store: "site", v: "old-3" } }]];
  for (const [id, data] of legacy) {
    fs.mkdirSync(path.join(oldDir, id), { recursive: true });
    for (const [k, v] of Object.entries(data)) fs.writeFileSync(path.join(oldDir, id, `${k}.json`), JSON.stringify(v));
    db.prepare("INSERT INTO backups(uid, type, record_id, platform, keys_json, ts) VALUES(?, 'auto', ?, 'pc', ?, ?)")
      .run(old.user.uid, id, JSON.stringify(Object.keys(data)), Number(id));
  }
  db.close();
  const legacyLatest = await o.read("id=latest&type=auto&keys=all");
  check("latest gathers the newest copy of every store across old records",
    same(legacyLatest, { site: { store: "site", v: "old-3" }, setting: { store: "setting", v: "old-1" }, todo: { store: "todo", v: "old-1" } }), legacyLatest);
  check("an old record by id is served as it was written", same(await o.read("id=1000002&type=auto&keys=all"), { site: { store: "site", v: "old-2" } }));
  check("legacy pre-migration rows backfill meta.store_revs on read",
    same((await o.list()).meta.store_revs, { setting: "1000001", todo: "1000001", site: "1000003" }), (await o.list()).meta.store_revs);
  check("base works across old records", same(await o.read("id=latest&type=auto&keys=all&base=1000001"), { site: { store: "site", v: "old-3" } }));
  const n1 = await o.backup({ note: { store: "note", v: "new-1" } });
  const healed = { site: { store: "site", v: "old-3" }, setting: { store: "setting", v: "old-1" }, todo: { store: "todo", v: "old-1" }, note: { store: "note", v: "new-1" } };
  check("the next backup completes itself from the old records", same(await o.read(`id=${n1.record}&type=auto&keys=all`), healed));
  check("...so pruning the old record that held setting/todo loses nothing",
    !fs.existsSync(path.join(oldDir, "1000001")) && same(await o.read("id=latest&type=auto&keys=all"), healed));
  check("pruned legacy base 1000001 still resolves via backfilled sync_events",
    same(await o.read("id=latest&type=auto&keys=all&base=1000001"), { site: { store: "site", v: "old-3" } }));

  console.log("== stores the cloud lost before records were snapshots ==");
  // That account's cloud never had wallpaper/searcher/weather, and `note`
  // had been pruned away until the backup above brought it back.
  check("the list names the stores the cloud has no copy of",
    same((await o.list()).meta.missing.slice().sort(), ["searcher", "wallpaper", "weather"]), (await o.list()).meta.missing);
  check("a restored store does not count as changed for devices that are in step",
    same(await o.read("id=latest&type=auto&keys=all&base=1000003"), {}));
  check("a restored store does not advance fresh_revs while recording store_revs for write CAS",
    same(n1.freshRevs, { setting: "1000001", todo: "1000001", site: "1000003" }) &&
    same(n1.storeRevs, { setting: "1000001", todo: "1000001", site: "1000003", note: n1.record }),
    { freshRevs: n1.freshRevs, storeRevs: n1.storeRevs });
  // Concurrent restoration race on the already-restored `note` store must be rejected with 4009!
  const raceNote = await o.ask("auto", { note: { store: "note", v: "stale-restore-B" } });
  await o.upload(raceNote);
  const raceNoteDone = await o.done(raceNote, { note: "" });
  check("concurrent second restoration of missing store with empty expected_revs returns 4009",
    raceNoteDone.code === 4009 && same(raceNoteDone.data && raceNoteDone.data.conflict_keys, ["note"]) &&
    raceNoteDone.data.store_revs.note === n1.record && !raceNoteDone.data.fresh_revs.note &&
    same((await o.read("id=latest&type=auto&keys=note")).note, { store: "note", v: "new-1" }), raceNoteDone);
  const n2 = await o.backup({ wallpaper: { store: "wallpaper", v: "mine" }, searcher: { store: "searcher", v: "mine" }, weather: { store: "weather", v: "mine" }, site: { store: "site", v: "new-2" } });
  check("uploading them completes the cloud", same((await o.list()).meta.missing, []) &&
    same(await o.read("id=latest&type=auto&keys=all"), Object.assign({}, healed, { site: { store: "site", v: "new-2" },
      wallpaper: { store: "wallpaper", v: "mine" }, searcher: { store: "searcher", v: "mine" }, weather: { store: "weather", v: "mine" } })));
  check("...a device in step is told about the real change only, and keeps its own copy of the restored stores",
    same(await o.read(`id=latest&type=auto&keys=all&base=${n1.record}`), { site: { store: "site", v: "new-2" } }));
  check("sync/done fresh_revs advances only the genuinely updated key (site) while store_revs records all written keys",
    same(n2.freshRevs, { setting: "1000001", todo: "1000001", site: n2.record }) &&
    same(n2.storeRevs, { setting: "1000001", todo: "1000001", note: n1.record, site: n2.record, wallpaper: n2.record, searcher: n2.record, weather: n2.record }),
    { freshRevs: n2.freshRevs, storeRevs: n2.storeRevs });
  const n3 = await o.backup({ wallpaper: { store: "wallpaper", v: "changed" } });
  check("once the cloud has a store, a new upload of it is a change again",
    same(await o.read(`id=latest&type=auto&keys=all&base=${n2.record}`), { wallpaper: { store: "wallpaper", v: "changed" } }) && !!n3.record);
  check("...and updates both fresh_revs and store_revs for wallpaper",
    same(n3.freshRevs, { setting: "1000001", todo: "1000001", site: n2.record, wallpaper: n3.record }) &&
    same(n3.storeRevs, { setting: "1000001", todo: "1000001", note: n1.record, site: n2.record, wallpaper: n3.record, searcher: n2.record, weather: n2.record }),
    { freshRevs: n3.freshRevs, storeRevs: n3.storeRevs });

  console.log("== durable sync_events (>3 backups) & per-store store_revs ==");
  const carol = await register(`sync-c-${Date.now()}@example.com`);
  const c1 = device(carol.token);
  const c2 = device((await api("POST", "/v2/user/login", { body: { email: carol.user.email, password: md5("secret-pass-1") } })).data.token);
  const t0 = await c1.backup(full(0));
  const expectRevs0 = Object.fromEntries(STORES.map((k) => [k, t0.record]));
  check("first backup populates store_revs in sync/done data (while keeping meta an array) and sync/list meta",
    Array.isArray(t0.raw.meta) && same(t0.storeRevs, expectRevs0) && same((await c1.list()).meta.store_revs, expectRevs0),
    { done: t0.storeRevs, list: (await c1.list()).meta.store_revs });
  const t1 = await c1.backup({ note: { store: "note", v: "from-A" } });
  const t2 = await c2.backup({ setting: { store: "setting", v: 1 } });
  const expectRevs2 = Object.assign({}, expectRevs0, { note: t1.record, setting: t2.record });
  check("A uploads note -> T1, B uploads setting -> T2: store_revs has note=T1 and setting=T2",
    same(t2.storeRevs, expectRevs2) && same((await c2.list()).meta.store_revs, expectRevs2),
    { done: t2.storeRevs, list: (await c2.list()).meta.store_revs });
  check("B requesting explicit keys=note with base=T2 still receives A's note",
    same(await c2.read(`id=latest&type=auto&keys=note&base=${t2.record}`), { note: { store: "note", v: "from-A" } }));
  let lastSetting = t2;
  for (let v = 2; v <= 6; v++) {
    lastSetting = await c2.backup({ setting: { store: "setting", v } });
  }
  const cList = await c2.list();
  check("3-snapshot cap still applies to backups list",
    cList.meta.auto.length === 3 && !cList.meta.auto.some((m) => m._id === t0.record || m._id === t1.record),
    cList.meta.auto.map((m) => m._id));
  check("after 6 setting backups beyond the 3-snapshot limit, base=T1 still returns ONLY setting (NOT note)",
    same(await c1.read(`id=latest&type=auto&keys=all&base=${t1.record}`), { setting: { store: "setting", v: 6 } }));
  check("after 6 setting backups, store_revs preserves note=T1 and advances setting to latest",
    same(cList.meta.store_revs, Object.assign({}, expectRevs0, { note: t1.record, setting: lastSetting.record })),
    cList.meta.store_revs);

  console.log("== optimistic CAS (expected_revs) on /v2/sync/done ==");
  const casUser = await register(`sync-cas-${Date.now()}@example.com`);
  const dA = device(casUser.token);
  const dB = device((await api("POST", "/v2/user/login", { body: { email: casUser.user.email, password: md5("secret-pass-1") } })).data.token);
  const casSyncDir = path.join(DATA, "uploads", "sync", casUser.user.uid, "auto");
  const emptyExpected = Object.fromEntries(STORES.map((k) => [k, ""]));

  // First-backup race: both devices believe cloud is empty (expected_revs = "").
  const initA = await dA.ask("auto", full(0));
  await dA.upload(initA);
  const initB = await dB.ask("auto", full("race-B"));
  await dB.upload(initB);
  const initADone = await dA.done(initA, emptyExpected);
  const initBDone = await dB.done(initB, emptyExpected);
  check("first backup succeeds with empty expected_revs",
    initADone.code === 0 && initADone.data && initADone.data.store_revs.note === initA.record, initADone);
  check("racing second first-backup with empty expected_revs is rejected with 4009",
    initBDone.code === 4009 && initBDone.message === "sync conflict" &&
    same((initBDone.data && initBDone.data.conflict_keys || []).slice().sort(), STORES.slice().sort()) &&
    same(initBDone.data && initBDone.data.store_revs, initADone.data.store_revs) &&
    Array.isArray(initBDone.meta) && same(initBDone.meta.map((m) => m._id), [initA.record]), initBDone);
  check("rejected racing first-backup upload dir is removed from disk",
    !fs.existsSync(path.join(casSyncDir, initB.record)));

  // A uploads note -> T1 with matching expected_revs.
  const casT1 = await dA.backup({ note: { store: "note", v: "A-note-1" } }, "auto", { note: initA.record });
  check("matching expected_revs for note commits T1",
    casT1.storeRevs.note === casT1.record && casT1.storeRevs.setting === initA.record, casT1.storeRevs);

  // Stale expected_revs (T0) for note -> 4009, snapshot untouched, rejected upload dir cleaned up.
  const staleB = await dB.ask("auto", { note: { store: "note", v: "B-stale-note" } });
  await dB.upload(staleB);
  const staleBDone = await dB.done(staleB, { note: initA.record });
  check("stale expected_revs (T0) returns 4009 with conflict_keys, store_revs, and meta",
    staleBDone.code === 4009 && staleBDone.message === "sync conflict" &&
    same(staleBDone.data && staleBDone.data.conflict_keys, ["note"]) &&
    staleBDone.data && staleBDone.data.store_revs && staleBDone.data.store_revs.note === casT1.record &&
    Array.isArray(staleBDone.meta) && staleBDone.meta[0]._id === casT1.record, staleBDone);
  check("stale expected_revs leaves A's note untouched in latest cloud snapshot",
    same((await dA.read("id=latest&type=auto&keys=note")).note, { store: "note", v: "A-note-1" }));
  check("rejected stale upload dir is deleted from disk",
    !fs.existsSync(path.join(casSyncDir, staleB.record)));

  // Stale empty expected_revs ("") when cloud has T1 -> 4009 + cleanup.
  const emptyB = await dB.ask("auto", { note: { store: "note", v: "B-empty-rev" } });
  await dB.upload(emptyB);
  const emptyBDone = await dB.done(emptyB, { note: "" });
  check("empty expected_revs ('') against existing store returns 4009 and removes upload dir",
    emptyBDone.code === 4009 && same(emptyBDone.data && emptyBDone.data.conflict_keys, ["note"]) &&
    emptyBDone.data.store_revs.note === casT1.record && !fs.existsSync(path.join(casSyncDir, emptyB.record)), emptyBDone);

  // Multi-key upload where only note is stale -> atomic rejection, neither store updated.
  const mixedB = await dB.ask("auto", { note: { store: "note", v: "B-mixed" }, setting: { store: "setting", v: "B-mixed" } });
  await dB.upload(mixedB);
  const mixedBDone = await dB.done(mixedB, { note: initA.record, setting: initA.record });
  const afterMixed = await dA.read("id=latest&type=auto&keys=note,setting");
  check("multi-key upload with one stale store fails atomically with conflict_keys=['note']",
    mixedBDone.code === 4009 && same(mixedBDone.data && mixedBDone.data.conflict_keys, ["note"]) &&
    same(afterMixed.note, { store: "note", v: "A-note-1" }) && same(afterMixed.setting, { store: "setting", v: 0 }) &&
    !fs.existsSync(path.join(casSyncDir, mixedB.record)), { mixedBDone, afterMixed });

  // Partial non-conflicting upload: B uploads setting with expected_revs={setting: T0} while note is at T1 -> succeeds!
  const casT2 = await dB.backup({ setting: { store: "setting", v: "B-setting-2" } }, "auto", { setting: initA.record, note: initA.record });
  check("partial non-conflicting upload (setting at T0 while note is T1) succeeds with note=T1, setting=T2",
    casT2.storeRevs.note === casT1.record && casT2.storeRevs.setting === casT2.record, casT2.storeRevs);
  check("latest snapshot contains both A's note and B's setting",
    same(await dA.read("id=latest&type=auto&keys=note,setting"),
      { note: { store: "note", v: "A-note-1" }, setting: { store: "setting", v: "B-setting-2" } }));

  // Matching expected_revs ({ note: T1 }) -> succeeds, and duplicate retry of same recordTime stays idempotent!
  const matchB = await dB.ask("auto", { note: { store: "note", v: "B-merged-note" } });
  await dB.upload(matchB);
  const matchBDone = await dB.done(matchB, { note: casT1.record });
  check("matching expected_revs ({ note: T1 }) succeeds",
    matchBDone.code === 0 && matchBDone.data.store_revs.note === matchB.record &&
    matchBDone.data.store_revs.setting === casT2.record, matchBDone);
  const retryMatchB = await dB.done(matchB, { note: casT1.record });
  check("idempotent duplicate retry of committed recordTime succeeds (not 4009) and keeps files",
    retryMatchB.code === 0 && retryMatchB.meta.filter((m) => m._id === matchB.record).length === 1 &&
    fs.existsSync(path.join(casSyncDir, matchB.record)) &&
    same((await dB.read("id=latest&type=auto&keys=note")).note, { store: "note", v: "B-merged-note" }), retryMatchB);

  // Omitted and invalid/non-object expected_revs -> legacy backward compatibility!
  const legacyOmit = await dA.backup({ note: { store: "note", v: "legacy-omit" } });
  const legacyArr = await dA.backup({ note: { store: "note", v: "legacy-array" } }, "auto", ["note"]);
  const legacyStr = await dA.backup({ note: { store: "note", v: "legacy-string" } }, "auto", "not-an-object");
  const manualCas = await dA.backup({ data: { manual: 1 } }, "manual", { data: "stale" });
  check("omitted or non-object expected_revs (and manual backups) succeed for backward compatibility",
    !!legacyOmit.record && !!legacyArr.record && !!legacyStr.record && !!manualCas.record &&
    same((await dA.read("id=latest&type=auto&keys=note")).note, { store: "note", v: "legacy-string" }));

  console.log("== legacy stale click-only note overwrite guard ==");
  const legList1 = [{ id: "ln1", title: "old-1", content: "<p>old-1</p>" }, { id: "ln2", title: "old-2", content: "<p>old-2</p>" }];
  const legList2 = [{ id: "ln3", title: "new-on-A", content: "<p>new-on-A</p>" }, ...legList1];
  const legT1 = await dA.backup({ note: { list: legList1, checkedId: "ln1" } });
  const legT2 = await dA.backup({ note: { list: legList2, checkedId: "ln3" } }, "auto", { note: legT1.record });
  const legClickStale = await dB.ask("auto", { note: { list: legList1, checkedId: "ln2" } });
  await dB.upload(legClickStale);
  const legClickRes = await dB.done(legClickStale);
  check("legacy stale click-only note upload (without expected_revs) is rejected with 4009",
    legClickRes.code === 4009 && same(legClickRes.data && legClickRes.data.conflict_keys, ["note"]) &&
    !fs.existsSync(path.join(casSyncDir, legClickStale.record)) &&
    same((await dA.read("id=latest&type=auto&keys=note")).note.list, legList2), legClickRes);
  const legMixed = await dB.backup({ note: { list: legList1, checkedId: "ln2" }, setting: { store: "setting", v: "leg-setting" } });
  check("legacy mixed stale note + setting upload preserves latest note while committing setting",
    !!legMixed.record && legMixed.storeRevs.note === legT2.record && legMixed.storeRevs.setting === legMixed.record &&
    same((await dA.read("id=latest&type=auto&keys=note")).note.list, legList2) &&
    same((await dA.read("id=latest&type=auto&keys=setting")).setting, { store: "setting", v: "leg-setting" }), legMixed);

  console.log("== deleteUser cleans sync_events, sync_store_revs, and sync_fresh_revs ==");
  const delRes = await api("POST", `/v2/user/delete/${carol.user.uid}`, { token: carol.token, body: {} });
  const dbCheck = new DatabaseSync(path.join(DATA, "backend.db"));
  const leftBackups = dbCheck.prepare("SELECT COUNT(*) AS n FROM backups WHERE uid = ?").get(carol.user.uid).n;
  const leftEvents = dbCheck.prepare("SELECT COUNT(*) AS n FROM sync_events WHERE uid = ?").get(carol.user.uid).n;
  const leftRevs = dbCheck.prepare("SELECT COUNT(*) AS n FROM sync_store_revs WHERE uid = ?").get(carol.user.uid).n;
  const leftFreshRevs = dbCheck.prepare("SELECT COUNT(*) AS n FROM sync_fresh_revs WHERE uid = ?").get(carol.user.uid).n;
  dbCheck.close();
  check("deleteUser removes backups, sync_events, sync_store_revs, and sync_fresh_revs",
    delRes.code === 0 && leftBackups === 0 && leftEvents === 0 && leftRevs === 0 && leftFreshRevs === 0,
    { code: delRes.code, leftBackups, leftEvents, leftRevs, leftFreshRevs });

  console.log(`\n${failed ? "FAILED" : "OK"}: ${passed} passed, ${failed} failed`);
}

main().catch((e) => { failed += 1; console.error("test crashed:", e); })
  .finally(() => {
    server.kill();
    if (failed) console.log("---- server log ----\n" + serverLog.slice(-3000));
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) { /* best effort */ }
    process.exit(failed ? 1 : 0);
  });
