"use strict";
/**
 * On-demand browser-extension package for the current deployment.
 *
 * `rebuild/` in the repository is already the debranded extension built for
 * the canonical development base (http://127.0.0.1:17841). This module copies
 * those bytes, rewrites only the backend base URL to cfg.base
 * (PUBLIC_BASE_URL), writes this deployment's extension key into the helper
 * script (see anon-upload.js), adds a README with install steps, and zips
 * the result.
 *
 * The zip is cached under data/extension-cache by
 *   PUBLIC_BASE_URL + rebuild tree hash + extension version + extension key
 *   + zip format.
 * It is rebuilt only when one of those inputs changes, not on every request.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { cfg } = require("./config");
const { createZip } = require("./zip");
const { extensionKey, extensionKeyId } = require("./anon-upload");

const SOURCE_BASE = (process.env.EXTENSION_SOURCE_BASE || "http://127.0.0.1:17841").replace(/\/+$/, "");
const ZIP_FORMAT = 3; // bump when the packaging (e.g. README.txt) changes
const CACHE_DIR = path.join(cfg.dataDir, "extension-cache");
const TEXT_EXT = new Set([".js", ".html", ".json", ".css", ".txt", ".xml", ".svg"]);
/* Where the key goes: scripts/web-src/private-sites.js declares it with this
 * placeholder, which rebuild/ keeps (an extension loaded straight from
 * rebuild/ has no key). */
const KEY_FILE = "private-sites.js";
const KEY_SLOT = "%%IP_EXTENSION_KEY%%";

let sourceInfo = null;
const inflight = new Map();

function listFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) { walk(full); continue; }
      if (!ent.isFile()) continue;
      const rel = path.relative(root, full).split(path.sep).join("/");
      out.push({ rel, full, size: fs.statSync(full).size });
    }
  };
  walk(root);
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}

function getSourceInfo() {
  if (sourceInfo) return sourceInfo;
  if (!fs.existsSync(cfg.rebuildDir)) {
    throw new Error(`extension source not found: ${cfg.rebuildDir} (run scripts/patch.py and commit rebuild/)`);
  }
  const files = listFiles(cfg.rebuildDir);
  const hash = crypto.createHash("sha256");
  let seenSourceBase = false;
  for (const f of files) {
    const data = fs.readFileSync(f.full);
    hash.update(f.rel); hash.update("\0");
    hash.update(String(data.length)); hash.update("\0");
    hash.update(data); hash.update("\0");
    if (TEXT_EXT.has(path.extname(f.rel).toLowerCase()) && data.includes(SOURCE_BASE)) {
      seenSourceBase = true;
    }
  }
  let version = "unknown";
  try {
    version = JSON.parse(fs.readFileSync(path.join(cfg.rebuildDir, "manifest.json"), "utf8")).version || version;
  } catch (e) { /* keep unknown */ }
  if (!seenSourceBase && cfg.base !== SOURCE_BASE) {
    throw new Error(
      `rebuild/ does not contain ${SOURCE_BASE}; it was built for another base. ` +
      `Rebuild it with scripts/patch.py --base-url ${SOURCE_BASE} or set EXTENSION_SOURCE_BASE.`
    );
  }
  sourceInfo = { hash: hash.digest("hex"), version, files };
  return sourceInfo;
}

function readEntry(f) {
  const text = TEXT_EXT.has(path.extname(f.rel).toLowerCase());
  if (!text) return { data: fs.readFileSync(f.full), text: false };
  let src = fs.readFileSync(f.full, "utf8").split(SOURCE_BASE).join(cfg.base);
  if (f.rel === KEY_FILE) {
    const parts = src.split(KEY_SLOT);
    // Exactly one slot: a helper without it would ship an extension that
    // cannot upload signed out, and nobody would notice until a user did.
    if (parts.length !== 2) throw new Error(`${KEY_FILE}: expected one extension key slot, found ${parts.length - 1}`);
    src = parts.join(extensionKey());
  }
  return { data: Buffer.from(src, "utf8"), text: true };
}

function readme(info) {
  return [
    "Infinity Pro Tab 私有扩展包",
    "",
    `版本: ${info.version}`,
    `后端地址: ${cfg.base}`,
    `构建时间: ${new Date().toISOString()}`,
    "",
    "安装（Chrome / Edge）:",
    "1. 解压本 zip 到一个固定目录（加载后不要删除）",
    "2. 打开 chrome://extensions（Edge: edge://extensions）",
    "3. 打开右上角的“开发者模式”",
    "4. 点击“加载已解压的扩展程序”，选择解压后的文件夹",
    "",
    "升级到新版本:",
    "1. 把新 zip 解压覆盖到原来的目录",
    "2. 打开 chrome://extensions，点击本扩展卡片上的“重新加载”按钮",
    "   （只重启浏览器不够：浏览器会继续运行旧版的后台脚本，直到点击重新加载）",
    "   本地数据（图标、设置等）会保留。如果换了目录重新加载，相当于全新安装，登录后会从云端恢复。",
    "",
    "注意: 本扩展已绑定上面的后端地址；更换服务器后请重新下载。",
    "未登录时把本地图片用作图标，需要本扩展包里带的服务器标识：",
    "请始终使用从本服务器下载的扩展包；管理员更换标识后需要重新下载。",
    "",
  ].join("\n");
}

function buildZip(info) {
  if (!/^https?:\/\//i.test(cfg.base)) {
    throw new Error(`PUBLIC_BASE_URL must start with http:// or https:// (got ${cfg.base})`);
  }
  const entries = info.files.map((f) => {
    const r = readEntry(f);
    return { name: f.rel, data: r.data, text: r.text };
  });
  // A leftover source base means the rewrite missed a text file.
  if (cfg.base !== SOURCE_BASE) {
    for (const e of entries) {
      if (e.text && e.data.includes(SOURCE_BASE)) {
        throw new Error(`extension file still references ${SOURCE_BASE}: ${e.name}`);
      }
    }
  }
  entries.push({ name: "README.txt", data: Buffer.from(readme(info), "utf8"), text: true });
  return createZip(entries);
}

function cacheKey(info) {
  return crypto.createHash("sha256")
    .update(`${cfg.base}|${info.version}|${info.hash}|key${extensionKeyId()}|zip${ZIP_FORMAT}`)
    .digest("hex").slice(0, 32);
}

function filenameFor(info, key) {
  return `infinity-personal-extension-${info.version}-${key.slice(0, 8)}.zip`;
}

/** Build (or reuse) the zip for the current base URL. */
async function ensurePackage() {
  const info = getSourceInfo();
  const key = cacheKey(info);
  const file = path.join(CACHE_DIR, `${key}.zip`);
  const filename = filenameFor(info, key);
  if (fs.existsSync(file) && fs.statSync(file).size > 0) {
    return { file, filename, info, key, built: false };
  }
  if (inflight.has(key)) return inflight.get(key);

  const job = (async () => {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const buf = buildZip(info);
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, file);
    try {
      for (const name of fs.readdirSync(CACHE_DIR)) {
        const p = path.join(CACHE_DIR, name);
        if (name.endsWith(".zip") && p !== file) fs.unlinkSync(p);
      }
    } catch (e) { /* best effort */ }
    console.log(`[extension] built ${filename} (${buf.length} bytes) for ${cfg.base}`);
    return { file, filename, info, key, built: true };
  })().finally(() => inflight.delete(key));

  inflight.set(key, job);
  return job;
}

/** Cheap metadata for the web download entry (never builds the zip). */
function extensionInfo() {
  const info = getSourceInfo();
  const key = cacheKey(info);
  const file = path.join(CACHE_DIR, `${key}.zip`);
  let size = null;
  try { size = fs.existsSync(file) ? fs.statSync(file).size : null; } catch (e) { /* ignore */ }
  return {
    version: info.version,
    baseUrl: cfg.base,
    filename: filenameFor(info, key),
    sourceHash: info.hash,
    cacheKey: key,
    size,
  };
}

module.exports = { ensurePackage, extensionInfo, getSourceInfo };
