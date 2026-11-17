#!/usr/bin/env node
/**
 * test-extension-download.mjs — verify /extension/info and
 * /extension/download for a running backend.
 *
 * Defaults to the local backend; set BASE_URL to test a Docker/LAN deployment.
 * The zip is downloaded, checked with `unzip`, and the extracted tree is
 * inspected for the expected backend address and files.
 *
 * Env: BASE_URL, EXT_DOWNLOAD_DIR (default /tmp/infinity-extension-download).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = (process.env.BASE_URL || "http://127.0.0.1:17841").replace(/\/+$/, "");
const OUT = process.env.EXT_DOWNLOAD_DIR || "/tmp/infinity-extension-download";
const DEV_BASE = "http://127.0.0.1:17841";
const results = [];
const report = (step, ok, detail = "") => {
  results.push({ step, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail ? " — " + detail : ""}`);
};

async function main() {
  let info;
  try {
    const r = await fetch(`${BASE}/extension/info`);
    const j = await r.json();
    info = j && j.data;
    report("info: reachable", r.ok && !!info, info ? `v${info.version}` : `HTTP ${r.status}`);
  } catch (e) {
    report("info: reachable", false, e.message);
    process.exit(1);
  }
  report("info: baseUrl matches", info.baseUrl === BASE, `${info.baseUrl} (expected ${BASE})`);
  report("info: version present", /^\d+\.\d+\.\d+/.test(String(info.version)), info.version);

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const zip = path.join(OUT, "extension.zip");
  const r = await fetch(`${BASE}/extension/download`);
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(zip, buf);
  report("download: HTTP 200", r.ok, String(r.status));
  report("download: content-type zip", (r.headers.get("content-type") || "").includes("zip"), r.headers.get("content-type") || "");
  report("download: size > 1MB", buf.length > 1024 * 1024, `${buf.length} bytes`);
  const cd = r.headers.get("content-disposition") || "";
  report("download: filename", /infinity-personal-extension-.*\.zip/.test(cd), cd);
  const baseHeader = r.headers.get("x-extension-base");
  report("download: base header", baseHeader === BASE, baseHeader || "(missing)");

  const unz = spawnSync("unzip", ["-q", zip, "-d", OUT], { encoding: "utf8" });
  report("zip: unzip succeeds", unz.status === 0, (unz.stderr || "").trim().slice(0, 200));
  if (unz.status !== 0) process.exit(1);

  const manifest = path.join(OUT, "manifest.json");
  const newtab = path.join(OUT, "newtab", "newtab.js");
  const readme = path.join(OUT, "README.txt");
  report("zip: manifest.json", fs.existsSync(manifest));
  report("zip: newtab bundle", fs.existsSync(newtab));
  report("zip: README", fs.existsSync(readme));
  if (fs.existsSync(manifest)) {
    const m = JSON.parse(fs.readFileSync(manifest, "utf8"));
    report("zip: manifest version", m.version === info.version, `${m.version} vs ${info.version}`);
  }
  if (fs.existsSync(readme)) {
    const text = fs.readFileSync(readme, "utf8");
    report("zip: README names backend", text.includes(`后端地址: ${BASE}`), BASE);
  }
  if (fs.existsSync(newtab)) {
    const text = fs.readFileSync(newtab, "utf8");
    report("zip: contains target base", text.includes(BASE), BASE);
    if (BASE !== DEV_BASE) {
      report("zip: no dev base left", !text.includes(DEV_BASE), DEV_BASE);
    }
  }
  const files = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else files.push(ent.name);
    }
  };
  walk(OUT);
  report("zip: file count", files.length > 200, String(files.length));

  const failed = results.filter((x) => !x.ok);
  if (failed.length) {
    console.error(`\n${failed.length} extension-package check(s) failed`);
    process.exit(1);
  }
  console.log(`\nOK: ${results.length} extension-package checks passed (${zip})`);
}

main();
