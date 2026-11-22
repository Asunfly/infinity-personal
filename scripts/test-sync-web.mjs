#!/usr/bin/env node
/**
 * test-sync-web.mjs — a web client against a cloud that lost stores.
 *
 * Before backup records were complete snapshots, the unchanged stores of
 * an account were pruned out of the cloud with the old records. The server
 * now names the stores it has no copy of and the client uploads its own
 * copy again. This test reproduces that state for a real client:
 *
 *   register in the web edition          -> first backup, seven stores
 *   strip the cloud down to the site list (what the old release left)
 *   reload the page                      -> the six stores come back
 *
 * Starts its own backend on a throwaway port and DATA_DIR and drives an
 * ISOLATED headless Chrome for Testing profile (never the browser you are
 * using, never the dev or production data).
 *
 *   node scripts/test-sync-web.mjs
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { launch, PAGE_HELPERS, sleep } from "./lib/cdp.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 19950 + Math.floor(Math.random() * 40);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "inf-sync-web-"));
const EMAIL = `sync-web-${Date.now()}@example.com`;
const PASSWORD = "Test1234";
const STORES = ["site", "setting", "wallpaper", "searcher", "todo", "note", "weather"];

const results = [];
function report(step, ok, detail = "") {
  results.push({ step, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail !== "" ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`);
}
const md5 = (s) => crypto.createHash("md5").update(s).digest("hex");

const server = spawn(process.execPath, ["server.js"], {
  cwd: path.join(ROOT, "backend"),
  env: Object.assign({}, process.env, {
    PORT: String(PORT), HOST: "127.0.0.1", DATA_DIR: DATA, PUBLIC_BASE_URL: BASE,
    WALLPAPER_UPSTREAM: "off", ALLOW_REGISTER: "", MOCK_OAUTH: "", TRUST_PROXY: "",
  }),
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => { serverLog += d; });
server.stderr.on("data", (d) => { serverLog += d; });

async function main() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch (e) { /* not up yet */ }
    await sleep(150);
  }
  const browser = await launch({ profile: "/tmp/infinity-sync-web-test-profile", port: 9363 });
  let page = null;
  try {
    page = await browser.newPage();
    await page.navigate(`${BASE}/user-register/index.html`, 2500);
    await page.eval(`(() => {
      document.getElementById('email').value = ${JSON.stringify(EMAIL)};
      document.getElementById('password').value = ${JSON.stringify(PASSWORD)};
      document.getElementById('confirm').value = ${JSON.stringify(PASSWORD)};
      document.getElementById('register-form').requestSubmit();
      return true;
    })()`);
    await page.waitFor(`location.href === ${JSON.stringify(BASE + "/")}`, 20000, "redirect after sign-up");
    const ready = "!!(window.__IPS && window.__IPS.state().ready && customElements.get('icons-custom'))";
    await page.waitFor(ready, 40000, "app ready");
    await page.eval(PAGE_HELPERS);

    const login = await fetch(`${BASE}/v2/user/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: EMAIL, password: md5(PASSWORD) }),
    }).then((r) => r.json());
    const { token, user } = login.data;
    const api = (p) => fetch(`${BASE}${p}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
    const list = async () => (await api("/v2/sync/list")).meta;
    const cloud = async (query = "") => {
      const dl = await api(`/v2/sync/download_url?id=latest&type=auto&keys=all${query}`);
      const out = {};
      for (const f of (dl.data || [])) out[f.fileKey] = await fetch(f.url).then((r) => r.json());
      return out;
    };
    const until = async (test, label, seconds = 60) => {
      for (let i = 0; i < seconds; i++) {
        const v = await test().catch(() => null);
        if (v) return v;
        await sleep(1000);
      }
      throw new Error(`timeout waiting for ${label}`);
    };
    const stored = (key) => page.eval(`(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('localforage'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const v = await new Promise((res) => { const r = db.transaction('keyvaluepairs', 'readonly').objectStore('keyvaluepairs').get(${JSON.stringify(key)}); r.onsuccess = () => res(r.result); });
      db.close();
      return v;
    })()`);

    /* ---- a healthy start ------------------------------------------ */
    const first = await until(async () => { const c = await cloud(); return Object.keys(c).length === 7 ? c : null; }, "first backup");
    report("first backup: all seven stores, nothing missing",
      STORES.every((k) => k in first) && (await list()).missing.length === 0, Object.keys(first));
    // Let the client settle: in step with the newest record, nothing queued.
    const settled = await until(async () => {
      const s = await stored("store-sync");
      const head = (await list()).auto[0]._id;
      return s && s.isRecovered && s.syncId === head && !(s.autoBackupPipe.websocketKeys || []).length ? { head } : null;
    }, "client in step with the cloud");
    const noteBefore = JSON.stringify(first.note);

    /* ---- what the previous release left behind ---------------------- */
    const db = new DatabaseSync(path.join(DATA, "backend.db"));
    const rows = db.prepare("SELECT id, record_id FROM backups WHERE uid = ? AND type = 'auto'").all(user.uid);
    for (const row of rows) {
      const dir = path.join(DATA, "uploads", "sync", user.uid, "auto", String(row.record_id));
      for (const name of fs.readdirSync(dir)) if (name !== "site.json") fs.rmSync(path.join(dir, name));
      db.prepare("UPDATE backups SET keys_json = ?, fresh_json = NULL WHERE id = ?").run(JSON.stringify(["site"]), row.id);
    }
    db.close();
    const damaged = await list();
    report("damaged cloud: only the site list is left, the other six stores are reported missing",
      Object.keys(await cloud()).join() === "site" && damaged.missing.slice().sort().join() === STORES.filter((k) => k !== "site").sort().join(),
      damaged.missing);

    /* ---- the client brings them back -------------------------------- */
    await page.send("Page.reload", { ignoreCache: true });
    await sleep(2500);
    await page.front();
    await page.waitFor(ready, 40000, "app ready after reload");
    const healed = await until(async () => { const m = await list(); return m.missing.length === 0 ? m : null; }, "the missing stores to be uploaded again", 90);
    const now = await cloud();
    report("after one page load the cloud is complete again", STORES.every((k) => k in now), Object.keys(now));
    report("...with this device's data, not empty defaults",
      JSON.stringify(now.note) === noteBefore && !!now.setting.setting && Array.isArray(now.site.sites) && now.site.sites.flat().length > 5,
      { noteBytes: JSON.stringify(now.note).length, settingKeys: Object.keys(now.setting) });
    report("the restore is one new record on top of the damaged ones", healed.auto[0]._id !== settled.head && healed.auto.length <= 3, healed.auto.map((r) => r._id));
    const told = await cloud(`&base=${settled.head}`);
    report("a second device that is in step is not handed the restored stores (it keeps its own copy)",
      STORES.filter((k) => k !== "site").every((k) => !(k in told)), Object.keys(told));
    // quiet afterwards: no upload loop
    const quietHead = (await list()).auto[0]._id;
    await sleep(9000);
    report("no further backups follow", (await list()).auto[0]._id === quietHead);
    await page.send("Page.reload", { ignoreCache: true });
    await sleep(2500);
    await page.front();
    await page.waitFor(ready, 40000, "app ready after second reload");
    await sleep(8000);
    report("a later page load uploads nothing", (await list()).auto[0]._id === quietHead);

    report("page: no console exception", page.exceptions.length === 0,
      page.exceptions.slice(0, 3).map((e) => (e.exception && e.exception.description) || e.text).join(" | ").slice(0, 400));
  } catch (e) {
    report("run completed", false, String(e && e.stack || e).slice(0, 700));
  } finally {
    await browser.close();
  }
}

main().catch((e) => { report("test crashed", false, String(e)); })
  .finally(() => {
    server.kill();
    const failed = results.filter((r) => !r.ok);
    if (failed.length) console.log("---- server log (tail) ----\n" + serverLog.slice(-2500));
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) { /* best effort */ }
    console.log(failed.length ? `\nFAILED: ${failed.length} of ${results.length} checks` : `\nOK: ${results.length} cloud-restore checks passed`);
    process.exit(failed.length ? 1 : 0);
  });
