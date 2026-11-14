"use strict";
/** Content the backend invents on the client's behalf: local wallpapers,
 * search-engine list, and the icon pool served by /get-icons. */
const fs = require("fs");
const path = require("path");
const crypto = require("node:crypto");
const { cfg } = require("./config");

function listAssetFiles(relDir) {
  const dir = path.join(cfg.assetDir, relDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f)).sort();
}
function wallpaperUrl(file) {
  return `${cfg.base}/assets/wallpapers/${file}`;
}
function wallpaperList() {
  // Data-driven from assets/wallpapers/: adding a file expands the list.
  // _id is a stable hash of the filename (not a mock label); source is
  // "local" because these files are served from this backend.
  return listAssetFiles("wallpapers").map((f) => ({
    _id: "wp-" + crypto.createHash("md5").update(f).digest("hex").slice(0, 12),
    source: "local",
    src: { rawSrc: wallpaperUrl(f) },
    rawUrl: wallpaperUrl(f),
    url: wallpaperUrl(f),
    name: f.replace(/\.[^.]+$/, ""),
  }));
}
const ENGINES = [
  { name: "Google", seId: "google", logo: `${cfg.base}/cdn/permanent/infinity/search-add/google.png`, desc: "Google", types: ["web"] },
  { name: "Bing", seId: "bing", logo: `${cfg.base}/cdn/permanent/infinity/search-add/bing_new.png`, desc: "Bing", types: ["web"] },
  { name: "Baidu", seId: "baidu", logo: `${cfg.base}/cdn/permanent/infinity/search-add/baidu.png`, desc: "百度", types: ["web"] },
  { name: "DuckDuckGo", seId: "duckduckgo", logo: `${cfg.base}/cdn/permanent/infinity/search-add/duckduckgo.png`, desc: "DuckDuckGo", types: ["web"] },
  { name: "Sogou", seId: "sogou", logo: `${cfg.base}/cdn/permanent/infinity/search-add/sougou.png`, desc: "搜狗", types: ["web"] },
  { name: "Yandex", seId: "yandex", logo: `${cfg.base}/cdn/permanent/infinity/search-add/yandex.png`, desc: "Yandex", types: ["web"] },
  { name: "Yahoo", seId: "yahoo", logo: `${cfg.base}/cdn/permanent/infinity/search-add/yahoo.png`, desc: "Yahoo", types: ["web"] },
  { name: "360", seId: "360", logo: `${cfg.base}/cdn/permanent/infinity/search-add/360.png`, desc: "360搜索", types: ["web"] },
];
function iconPool() {
  const dir = path.join(cfg.assetDir, "cdn/icon/icon");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /\.png$/i.test(f)).sort().slice(0, 60)
    .map((f) => ({ url: `${cfg.base}/cdn/icon/icon/${f}`, name: f.replace(/\.png$/i, ""), source: "infinity" }));
}

module.exports = { wallpaperList, ENGINES, iconPool };
