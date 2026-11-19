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

/** Local fallback for one wallpaper source: assets/wallpapers/<source>/. */
function wallpaperListForSource(source) {
  if (!source) return wallpaperList();
  const relDir = `wallpapers/${source}`;
  return listAssetFiles(relDir).map((f) => {
    const key = `${source}/${f}`;
    const url = `${cfg.base}/assets/${encodeURI(key)}`;
    return {
      _id: "wp-" + crypto.createHash("md5").update(key).digest("hex").slice(0, 12),
      source,
      src: { rawSrc: url },
      rawUrl: url,
      url,
      name: f.replace(/\.[^.]+$/, ""),
    };
  });
}
const ENGINES = [
  { name: "Google", seId: "google", logo: `${cfg.base}/cdn/permanent/infinity/search-add/google.png`, desc: "Google", searchUrl: "https://www.google.com/search?q=" },
  { name: "Bing", seId: "bing", logo: `${cfg.base}/cdn/permanent/infinity/search-add/bing_new.png`, desc: "Bing", searchUrl: "https://www.bing.com/search?q=" },
  { name: "Baidu", seId: "baidu", logo: `${cfg.base}/cdn/permanent/infinity/search-add/baidu.png`, desc: "百度", searchUrl: "https://www.baidu.com/s?wd=" },
  { name: "DuckDuckGo", seId: "duckduckgo", logo: `${cfg.base}/cdn/permanent/infinity/search-add/duckduckgo.png`, desc: "DuckDuckGo", searchUrl: "https://duckduckgo.com/?q=" },
  { name: "Sogou", seId: "sogou", logo: `${cfg.base}/cdn/permanent/infinity/search-add/sougou.png`, desc: "搜狗", searchUrl: "https://www.sogou.com/web?query=" },
  { name: "Yandex", seId: "yandex", logo: `${cfg.base}/cdn/permanent/infinity/search-add/yandex.png`, desc: "Yandex", searchUrl: "https://yandex.com/search/?text=" },
  { name: "Yahoo", seId: "yahoo", logo: `${cfg.base}/cdn/permanent/infinity/search-add/yahoo.png`, desc: "Yahoo", searchUrl: "https://search.yahoo.com/search?p=" },
  { name: "360", seId: "360", logo: `${cfg.base}/cdn/permanent/infinity/search-add/360.png`, desc: "360搜索", searchUrl: "https://www.so.com/s?q=" },
];
// The add-panel client reads engine.types[0].url; the official API returns
// type objects, not the "web" string used by the old local stub.
for (const engine of ENGINES) {
  engine.types = [{ name: "网页", url: engine.searchUrl }];
}
function iconPool() {
  const dir = path.join(cfg.assetDir, "cdn/icon/icon");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /\.png$/i.test(f)).sort().slice(0, 60)
    .map((f) => ({ url: `${cfg.base}/cdn/icon/icon/${f}`, name: f.replace(/\.png$/i, ""), source: "infinity" }));
}

module.exports = { wallpaperList, wallpaperListForSource, ENGINES, iconPool };
