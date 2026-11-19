/**
 * Local site catalog for /get-icons.
 *
 * Derived from the extension's own zh-CN default sites (clean/7.js,
 * defaultSitesByLocale["zh-CN"]) so the "add site" panel shows real
 * names, real target URLs and locally served icons instead of icon
 * filenames. `shared` marks entries whose icon comes from the
 * user-share-icon asset folder (served under source=shareByUser).
 */
const SITES = [
  { uid: "6dcbbe4e9dc6ef2fd68da7d8befd117c", name: "京东商城", url: "https://www.jd.com/", icon: "cdn/icon/user-share-icon/cee009549b352def723ba09d6da4b742.png", shared: true },
  { uid: "be0ab26cf4dc6239c98791f7b18b633a", name: "天猫精选", url: "https://www.tmall.com/", icon: "cdn/icon/user-share-icon/2f301c86bb2d0efeec3d49930147157f.png", shared: true },
  { uid: "c34f380f9d9136fc3b4dbd32f24feea3", name: "爱淘宝", url: "https://www.taobao.com/", icon: "cdn/icon/user-share-icon/346647fb95fbac4d303c93fa0a4936d3.png", shared: true },
  { uid: "237ae8efe805e4bd741fa32f040b4571", name: "唯品会", url: "https://www.vip.com/", icon: "cdn/icon/icon/150127100741.png.png", shared: false },
  { uid: "f0b90e0f436466b121ebcc46297cbfc1", name: "稿定设计", url: "https://www.gaoding.com/", icon: "cdn/icon/icon/f0b90e0f436466b121ebcc46297cbfc1.png", shared: false },
  { uid: "aeb990ca3978666676b1fbb811bb0dfc", name: "百度", url: "https://www.baidu.com/", icon: "cdn/icon/user-share-icon/c9f7546ad597dd7fb53e8129b6c07877.png", shared: true },
  { uid: "ebd5cc9193bde437e76de2ca1abd2121", name: "论文猫", url: "https://papercat.pro/", icon: "cdn/icon/icon/ebd5cc9193bde437e76de2ca1abd2121.png", shared: false },
  { uid: "afe7a96e6db449e6199df118756d5672", name: "携程网", url: "https://www.ctrip.com/", icon: "cdn/icon/icon/1502895222082.png", shared: false },
  { uid: "dbd6895d645eceb05cbcc5926952c505", name: "DeepSider", url: "https://deepsider.ai/", icon: "cdn/icon/icon/dbd6895d645eceb05cbcc5926952c505.png", shared: false },
  { uid: "3d3a7777700d30c5f29be964835f398d", name: "爱奇艺", url: "https://www.iqiyi.com/", icon: "cdn/icon/user-share-icon/226c6aff617dbc253ce26d23be07c446.png", shared: true },
  { uid: "7e6e38a85dc4b7873d6e36ae00753142", name: "狐猴", url: "https://www.lemurbrowser.com/", icon: "cdn/icon/icon/7e6e38a85dc4b7873d6e36ae00753142.png", shared: false },
  { uid: "f3e3cb59c45d1bc6687b8393b4f271b1", name: "小米有品", url: "https://www.xiaomiyoupin.com/", icon: "cdn/img/custom-icon/9001cf4suf1jwn7y3b7juxl0x1tpbc.png", shared: false },
  { uid: "ae50fb1b26d79a1a7bf89b02b5d30fb1", name: "哔哩哔哩", url: "http://www.bilibili.com/", icon: "cdn/icon/user-share-icon/d8b62f4d64bda8800b1c788cd5ba3c68.png", shared: true },
  { uid: "86626e617258ad15b93e249c8d81a9f4", name: "知乎", url: "https://www.zhihu.com/", icon: "cdn/icon/user-share-icon/2b89ebe968d8cafe77a5c587daa79c7f.png", shared: true },
  { uid: "a23b4cf17327527ae66aad5d13f059da", name: "GitHub", url: "https://github.com/", icon: "cdn/icon/user-share-icon/a23b4cf17327527ae66aad5d13f059da.png", shared: true },
  { uid: "940dba4bb4740f5340b2115a90582e6b", name: "华为商城", url: "https://www.vmall.com/", icon: "cdn/icon/icon/940dba4bb4740f5340b2115a90582e6b.png", shared: false },
  { uid: "78f61134f1b7826bd587ac290b1781e1", name: "斗鱼", url: "http://www.douyutv.com/", icon: "cdn/icon/user-share-icon/66f3d54ad9a6e62fbcb13bbf96211f67.png", shared: true },
  { uid: "25bbf99ce3252149703a0a9b71dcd6b3", name: "当当网", url: "http://www.dangdang.com/", icon: "cdn/icon/user-share-icon/513b4167dd3c9bfd83f6ceae56d7bf7f.png", shared: true },
  { uid: "422f830b299a5d3a3f3c4d5a939d25bf", name: "微软", url: "https://www.microsoft.com/zh-cn/", icon: "cdn/icon/user-share-icon/2f580fd771401efdc2118f0562e3ab45.png", shared: true },
  { uid: "0485f5de0396bd313ec0e4ab22080bb9", name: "新浪微博", url: "http://weibo.com/", icon: "cdn/icon/user-share-icon/0f2ab700f8fff5b6e9ebc7d6a976981f.png", shared: true },
  { uid: "66117abb3659ad746baadc8c1e0b28df", name: "Twitter", url: "https://twitter.com", icon: "cdn/icon/user-share-icon/0c7e5d8b40c38cde576595b23546cc91.png", shared: true },
  { uid: "4299970b2e054e9a39450e6f854a684c", name: "Amazon", url: "https://www.amazon.com/", icon: "cdn/icon/user-share-icon/e67eed044bf08fbcac16a0527fcc165a.png", shared: true },
  { uid: "912ed4e109a1cde4b956fa8a1670fae2", name: "eBay", url: "https://www.ebay.com/", icon: "cdn/icon/user-share-icon/ebay.png", shared: true },
  { uid: "60e546111669c1d829f962c8831a0926", name: "Youtube", url: "https://youtube.com", icon: "cdn/icon/user-share-icon/37d396f9975e494b10ac8696d64ebb2a.png", shared: true },
  { uid: "c4cbd39c0ff571475f3f4d09df79426c", name: "AliExpress", url: "https://www.aliexpress.com/", icon: "cdn/icon/icon/07ec46eac62dca559954f3c21736b5c0.png", shared: false },
  { uid: "f91b1d1670595c8e7a5459fcc32ad0d4", name: "Spotify", url: "https://www.spotify.com/", icon: "cdn/icon/icon/a0fdd81b4dda32d7394a9151f6d274ef.png", shared: false },
  { uid: "778bb326cdf44093d702f6f016754cec", name: "Walmart", url: "https://www.walmart.com/", icon: "cdn/icon/icon/150127100751.png", shared: false },
  { uid: "cbad4a1402d12a5574cabf9c0cc10634", name: "Microsoft", url: "https://www.microsoft.com/", icon: "cdn/icon/icon/150127092730.png", shared: false },
  { uid: "24f02a8178e6236d22dc563857bf32f8", name: "Lemur", url: "https://www.lemurbrowser.com/", icon: "cdn/icon/icon/24f02a8178e6236d22dc563857bf32f8.png", shared: false },
  { uid: "b170651fde3c3b89289c588266c582a3", name: "Turbotax", url: "https://turbotax.intuit.com/", icon: "cdn/icon/icon/b170651fde3c3b89289c588266c582a3.png", shared: false },
  { uid: "4f7ffdfa59a5879cba9bfd41e8b5b9f6", name: "Samsung", url: "https://www.samsung.com/", icon: "cdn/icon/icon/ea07e21040037300243e520d89e0e818.png", shared: false },
  { uid: "8c94edee5ce4c028a2fcd80fbaed84ea", name: "Alibaba", url: "http://www.alibaba.com/", icon: "cdn/icon/user-share-icon/656ff7858665d1adcc5efeba588d5871.png", shared: true },
  { uid: "cdcca78e7ecbc8c627d51cc783a4fd07", name: "Target", url: "http://www.target.com", icon: "cdn/icon/user-share-icon/79c6cad0aca11ad3b7726f075d9a5371.png", shared: true },
  { uid: "c4b68571e44bb47d16456c5182e590ee", name: "TripAdvisor", url: "https://www.tripadvisor.com/", icon: "cdn/icon/icon/9001c8a3ah8l05e5u2fqhoxf8rh9ek.png.png", shared: false },
  { uid: "69a66cfb185c3aef3539de59316d8e28", name: "Indeed", url: "https://www.indeed.com/", icon: "cdn/icon/icon/69a66cfb185c3aef3539de59316d8e28.png", shared: false },
  { uid: "ae3c79247f84079e195ba1290e6c7946", name: "Hulu", url: "https://www.hulu.com/", icon: "cdn/icon/icon/150127092951.png", shared: false },
  { uid: "04d2045593f65a947d5d8a225e2d966d", name: "Lenovo", url: "https://www.lenovo.com/", icon: "cdn/icon/icon/04d2045593f65a947d5d8a225e2d966d.png", shared: false },
  { uid: "174e3ea9866bdaad35be4899a3890f5e", name: "macys", url: "https://www.macys.com/", icon: "cdn/icon/icon/174e3ea9866bdaad35be4899a3890f5e.png", shared: false },
  { uid: "0aac2322924424d864d45919527a4bd9", name: "Expedia", url: "https://www.expedia.com/", icon: "cdn/icon/icon/0aac2322924424d864d45919527a4bd9.png", shared: false },
  { uid: "e76e90dc2b1acac991f19e82c58f5259", name: "Airbnb", url: "https://www.airbnb.com/", icon: "cdn/icon/user-share-icon/5bcf01b6d7301fd2adf4155a807262ac.png", shared: true },
  { uid: "e0f4649ae91a59cb296b3f266cd9eb80", name: "AT&T", url: "https://www.att.com/", icon: "cdn/icon/icon/e0f4649ae91a59cb296b3f266cd9eb80.png", shared: false },
];

/* Coarse categories for the add-panel tabs. The official server tags every
 * item; the local catalog is small, so a static map is enough to make the
 * tabs distinct instead of showing the same list everywhere. */
const CATEGORY_BY_UID = {
  "6dcbbe4e9dc6ef2fd68da7d8befd117c": ["shopping"],
  "be0ab26cf4dc6239c98791f7b18b633a": ["shopping"],
  "c34f380f9d9136fc3b4dbd32f24feea3": ["shopping"],
  "237ae8efe805e4bd741fa32f040b4571": ["shopping"],
  "f0b90e0f436466b121ebcc46297cbfc1": ["tech"],
  "aeb990ca3978666676b1fbb811bb0dfc": ["tech"],
  "ebd5cc9193bde437e76de2ca1abd2121": ["education"],
  "afe7a96e6db449e6199df118756d5672": ["life"],
  "dbd6895d645eceb05cbcc5926952c505": ["tech"],
  "3d3a7777700d30c5f29be964835f398d": ["music"],
  "7e6e38a85dc4b7873d6e36ae00753142": ["tech"],
  "f3e3cb59c45d1bc6687b8393b4f271b1": ["shopping"],
  "ae50fb1b26d79a1a7bf89b02b5d30fb1": ["music", "social"],
  "86626e617258ad15b93e249c8d81a9f4": ["social"],
  "a23b4cf17327527ae66aad5d13f059da": ["tech"],
  "940dba4bb4740f5340b2115a90582e6b": ["shopping"],
  "78f61134f1b7826bd587ac290b1781e1": ["music"],
  "25bbf99ce3252149703a0a9b71dcd6b3": ["shopping"],
  "422f830b299a5d3a3f3c4d5a939d25bf": ["tech"],
  "0485f5de0396bd313ec0e4ab22080bb9": ["social"],
  "66117abb3659ad746baadc8c1e0b28df": ["social"],
  "4299970b2e054e9a39450e6f854a684c": ["shopping"],
  "912ed4e109a1cde4b956fa8a1670fae2": ["shopping"],
  "60e546111669c1d829f962c8831a0926": ["music"],
  "c4cbd39c0ff571475f3f4d09df79426c": ["shopping"],
  "f91b1d1670595c8e7a5459fcc32ad0d4": ["music"],
  "778bb326cdf44093d702f6f016754cec": ["shopping"],
  "cbad4a1402d12a5574cabf9c0cc10634": ["tech"],
  "24f02a8178e6236d22dc563857bf32f8": ["tech"],
  "b170651fde3c3b89289c588266c582a3": ["finance"],
  "4f7ffdfa59a5879cba9bfd41e8b5b9f6": ["tech"],
  "8c94edee5ce4c028a2fcd80fbaed84ea": ["shopping"],
  "cdcca78e7ecbc8c627d51cc783a4fd07": ["shopping"],
  "c4b68571e44bb47d16456c5182e590ee": ["life"],
  "69a66cfb185c3aef3539de59316d8e28": ["life"],
  "ae3c79247f84079e195ba1290e6c7946": ["music"],
  "04d2045593f65a947d5d8a225e2d966d": ["tech"],
  "174e3ea9866bdaad35be4899a3890f5e": ["shopping"],
  "0aac2322924424d864d45919527a4bd9": ["life"],
  "e76e90dc2b1acac991f19e82c58f5259": ["life"],
  "e0f4649ae91a59cb296b3f266cd9eb80": ["tech"],
};

const TYPE_KEYWORDS = {
  shopping: ["购物", "商城", "shopping"],
  music: ["音乐", "视频", "music", "video"],
  social: ["社交", "social"],
  tech: ["科技", "技术", "tech"],
  life: ["生活", "旅行", "life", "travel"],
  education: ["教育", "education"],
  finance: ["金融", "财经", "finance"],
  news: ["新闻", "news"],
  photos: ["图片", "photos"],
  games: ["游戏", "games"],
  sports: ["体育", "sports"],
  read: ["阅读", "read"],
  others: ["其他", "others"],
};

/* Internal app shortcuts. These are not official-API results: the pristine
 * client defines them locally (clean/7.js buildDefaultSites) and the add
 * panel already knows how to add infinity:// targets. Exposing them here
 * makes them searchable/re-addable after the home icons are deleted. */
const INTERNAL_APPS = [
  {
    uid: "eed2a9287b324510678cd5e714888e99", name: "weather", url: "infinity://weather",
    icon: "cdn/icon/user-share-icon/b6a95410ed77627337567fea2cbb157c.png",
    description: "infinity_weather", types: ["app"],
    keywords: ["天气", "天气预报", "weather", "weather report", "tianqi", "tianqiyubao"],
  },
  {
    uid: "c09f31db43d7faca5bf659fadad3967c", name: "todos", url: "infinity://todos",
    icon: "cdn/icon/user-share-icon/6e49210c084629259f22609980c48ecf.png",
    description: "infinity_todos", types: ["app"],
    keywords: ["待办事项", "待办", "todo", "todos", "task", "任务", "daibanshixiang"],
  },
  {
    uid: "ea5ac5d9e9e08c1d57ad413e9e38d376", name: "notes", url: "infinity://notes",
    icon: "cdn/icon/user-share-icon/006b88c07a2e87d5a61f3c969a70575c.png",
    description: "infinity_notes", types: ["app"],
    keywords: ["笔记", "便签", "note", "notes", "notepad", "biji"],
  },
  {
    uid: "552fa3a378b29375843fa3d021cbe129", name: "settings", url: "infinity://settings",
    icon: "cdn/icon/user-share-icon/9622b98e90dd4f107d23481566095b34.png",
    description: "infinity_settings", types: ["app"],
    keywords: ["设置", "settings", "setting", "偏好", "shezhi"],
  },
  {
    uid: "4528cef4f8d66e661cb3143af733694e", name: "history", url: "infinity://history",
    icon: "cdn/icon/user-share-icon/faa06f85d37cdd552e2e57cb282ad0f7.png",
    description: "infinity_history", types: ["app"],
    keywords: ["历史记录", "历史", "history", "lishi"],
  },
  {
    uid: "96646a13688f5bfd0aaf4811a579aee1", name: "bookmarks", url: "infinity://bookmarks",
    icon: "cdn/icon/user-share-icon/31a36139ccf4b9b005ec55445bf833b0.png",
    description: "infinity_bookmarks", types: ["app"],
    keywords: ["书签", "bookmarks", "bookmark", "shuqian"],
  },
  {
    uid: "194dd7b46ac16ac93becf5386f14bcca", name: "extension", url: "infinity://extension",
    icon: "cdn/icon/icon/194dd7b46ac16ac93becf5386f14bcca.png",
    description: "infinity_extension", types: ["app"],
    keywords: ["扩展管理", "扩展", "extension", "extensions", "kuozhan"],
  },
  {
    uid: "76e8e8a1cb47ef88dc9faaf52167aa9a", name: "wallpaper", url: "infinity://wallpaper",
    icon: "cdn/icon/icon/76e8e8a1cb47ef88dc9faaf52167aa9a.png",
    description: "infinity_wallpaper", types: ["app"],
    keywords: ["壁纸", "壁纸库", "wallpaper", "bizhi"],
  },
];

/* Build-time snapshot of the official category catalog (see
 * scripts/export-icon-catalog.mjs). Runtime never contacts the official API;
 * this JSON is the default discovery data. */
let SNAPSHOT = [];
try {
  const data = require("./site-catalog.snapshot.json");
  SNAPSHOT = Array.isArray(data.entries) ? data.entries : [];
} catch (e) { /* snapshot not generated: curated catalog still works */ }

function siteCatalog(base) {
  return SITES.map((s) => {
    const hostname = (() => { try { return new URL(s.url).hostname.replace(/^www\./, ""); } catch (e) { return ""; } })();
    const types = CATEGORY_BY_UID[s.uid] || [];
    const keywords = [s.name, hostname, ...types.flatMap((t) => TYPE_KEYWORDS[t] || [])];
    return {
      uid: s.uid,
      name: s.name,
      url: s.url,
      src: base.replace(/\/$/, "") + "/" + s.icon,
      // The add panel sets `_footer = description || no_description`, so
      // provide `description` as well as the already-formatted `_footer`.
      description: hostname,
      _footer: hostname,
      source: s.shared ? "shareByUser" : "infinity",
      shared: s.shared,
      internal: false,
      types,
      keywords,
    };
  });
}

function internalCatalog(base) {
  const b = base.replace(/\/$/, "");
  return INTERNAL_APPS.map((s) => ({
    uid: s.uid,
    name: s.name,
    url: s.url,
    src: `${b}/${s.icon}`,
    description: s.description,
    _footer: s.description,
    source: "infinity",
    shared: false,
    internal: true,
    types: s.types,
    keywords: [s.name, ...s.keywords],
  }));
}

function snapshotCatalog(base) {
  const b = base.replace(/\/$/, "");
  return SNAPSHOT.map((s) => {
    const hostname = (() => { try { return new URL(s.url).hostname.replace(/^www\./, ""); } catch (e) { return ""; } })();
    const types = Array.isArray(s.types) ? s.types.slice() : [];
    const keywords = [...new Set([
      s.name, hostname, ...(Array.isArray(s.keywords) ? s.keywords : []),
      ...types.flatMap((t) => TYPE_KEYWORDS[t] || []),
    ])];
    return {
      uid: s.uid,
      name: s.name,
      url: s.url,
      src: `${b}/favicon/${encodeURIComponent(hostname)}.png`,
      description: hostname,
      _footer: hostname,
      source: "infinity",
      shared: false,
      internal: false,
      types,
      keywords,
      popularRank: s.popularRank == null ? null : s.popularRank,
      categoryRank: s.categoryRank || {},
      snapshot: true,
    };
  });
}

function catalogKey(s) {
  try {
    const u = new URL(s.url);
    return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search).toLowerCase();
  } catch (e) { return String(s.url).toLowerCase(); }
}

/** Merge catalogs, keeping the first (curated) entry and unioning metadata. */
function mergeCatalogs(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const s of list) {
      const key = catalogKey(s);
      const prev = map.get(key);
      if (!prev) { map.set(key, s); continue; }
      prev.types = [...new Set([...(prev.types || []), ...(s.types || [])])];
      prev.keywords = [...new Set([...(prev.keywords || []), ...(s.keywords || [])])];
      if (prev.popularRank == null) prev.popularRank = s.popularRank;
      else if (s.popularRank != null) prev.popularRank = Math.min(prev.popularRank, s.popularRank);
      prev.categoryRank = Object.assign({}, s.categoryRank || {}, prev.categoryRank || {});
    }
  }
  return [...map.values()];
}

/** Local internal apps first, then the curated sites and the snapshot. */
function iconCatalog(base) {
  return mergeCatalogs(
    internalCatalog(base),
    siteCatalog(base),
    snapshotCatalog(base),
  );
}

/**
 * Find the catalog entry whose target host matches `host`, ignoring a
 * leading "www.". Returns null when the host is not in the local catalog —
 * callers must not substitute an unrelated icon in that case.
 */
function findSiteByHost(host) {
  const h = String(host || "").toLowerCase().replace(/^www\./, "");
  if (!h) return null;
  return SITES.find((s) => {
    try { return new URL(s.url).hostname.toLowerCase().replace(/^www\./, "") === h; } catch (e) { return false; }
  }) || null;
}

module.exports = { siteCatalog, internalCatalog, iconCatalog, findSiteByHost };
