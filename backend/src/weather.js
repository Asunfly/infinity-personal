"use strict";
/**
 * Real weather (Open-Meteo, free, no key) and Bing daily wallpaper.
 * Results are cached in the kv table (forecast 30 min, geocoding 24 h,
 * Bing one image per day); on network failure any previously cached real
 * forecast is returned with stale metadata, and when no cached forecast
 * exists an honest unavailable response is returned (never fabricated weather).
 */
const fs = require("fs");
const path = require("path");
const { kvGet, kvSet } = require("./db");
const { cfg } = require("./config");

const FETCH_TIMEOUT_MS = 8000;
const FORECAST_TTL_MS = 30 * 60 * 1000;
const GEOCODE_TTL_MS = 24 * 60 * 60 * 1000;
const FORECAST_CACHE_PREFIX = "weather:forecast:v3:";
const WEATHER_UNAVAILABLE_MESSAGE = "暂时无法获取天气";

/* The 8 HeWeather cids the old canned list knew, with real coordinates. */
const CITY_REGISTRY = {
  "101010100": { name: "北京", country: "中国", lat: 39.9042, lon: 116.4074 },
  "101020100": { name: "上海", country: "中国", lat: 31.2304, lon: 121.4737 },
  "101280101": { name: "广州", country: "中国", lat: 23.1291, lon: 113.2644 },
  "101280601": { name: "深圳", country: "中国", lat: 22.5431, lon: 114.0577 },
  "101110101": { name: "西安", country: "中国", lat: 34.3416, lon: 108.9398 },
  "101230101": { name: "福州", country: "中国", lat: 26.0745, lon: 119.2965 },
  "101200101": { name: "武汉", country: "中国", lat: 30.5928, lon: 114.3055 },
  "101210101": { name: "杭州", country: "中国", lat: 30.2741, lon: 120.1551 },
};

/* WMO weather code -> [Chinese text, HeWeather cond_code]. Day and night
 * use the same code (Open-Meteo's daily feed has one code per day). */
const WMO = {
  0: ["晴", "100"], 1: ["晴", "100"], 2: ["多云", "101"], 3: ["阴", "104"],
  45: ["雾", "501"], 48: ["雾", "501"],
  51: ["毛毛雨", "309"], 53: ["毛毛雨", "309"], 55: ["毛毛雨", "309"],
  61: ["小雨", "305"], 63: ["中雨", "306"], 65: ["大雨", "307"],
  66: ["冻雨", "313"], 67: ["冻雨", "313"],
  71: ["小雪", "400"], 73: ["中雪", "401"], 75: ["大雪", "402"],
  80: ["阵雨", "300"], 81: ["阵雨", "301"], 82: ["阵雨", "302"],
  85: ["阵雪", "400"], 86: ["阵雪", "401"],
  95: ["雷阵雨", "302"], 96: ["冰雹", "304"], 99: ["冰雹", "304"],
};
function wmoToCond(code) {
  const m = WMO[code];
  return m ? { txt: m[0], code: m[1] } : { txt: "多云", code: "101" };
}
const COMPASS = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];
function windDir(deg) {
  const d = ((Number(deg) || 0) % 360 + 360) % 360;
  return COMPASS[Math.round(d / 45) % 8] + "风";
}
function beaufort(kmh) {
  const v = Number(kmh) || 0;
  const limits = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
  let level = 0;
  for (const lim of limits) { if (v >= lim) level++; else break; }
  return `${level}级`;
}

function resolveCity(cid) {
  const c = String(cid || "");
  if (CITY_REGISTRY[c]) return { cid: c, ...CITY_REGISTRY[c] };
  const geo = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(c);
  if (geo) return { cid: c, name: `${geo[1]},${geo[2]}`, country: "", lat: parseFloat(geo[1]), lon: parseFloat(geo[2]) };
  const ll = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(c);
  if (ll) return { cid: `geo:${ll[1]},${ll[2]}`, name: `${ll[1]},${ll[2]}`, country: "", lat: parseFloat(ll[1]), lon: parseFloat(ll[2]) };
  return null;
}
function defaultCity() {
  const cid = (cfg.weather && cfg.weather.defaultCity) || "101010100";
  return resolveCity(cid) || { cid: "101010100", ...CITY_REGISTRY["101010100"] };
}

/* One day of the client's forecast contract. The extension renders
 * `forecast.items[]` with camelCase fields (time/conditionCode/tmpMax/
 * tmpMin/windScale) and maps conditionCode to the local weather icons;
 * legacy HeWeather-style fields are kept for older callers/tests. */
function forecastItem(date, conditionCode, tmpMax, tmpMin, windScale, text) {
  return {
    time: date,
    date,
    conditionCode: String(conditionCode),
    tmpMax: Number(tmpMax),
    tmpMin: Number(tmpMin),
    windScale: windScale || "",
    humidity: "",
    pressure: "",
    cond_txt_d: text || "",
    cond_txt_n: text || "",
    tmp_max: String(tmpMax),
    tmp_min: String(tmpMin),
    cond_code_d: String(conditionCode),
    cond_code_n: String(conditionCode),
    wind_dir: "",
    wind_sc: windScale || "",
  };
}

function weatherUpstreamDisabled() {
  const raw = String(process.env.WEATHER_UPSTREAM || "").trim().toLowerCase();
  return ["off", "0", "false", "no", "disabled"].includes(raw);
}
function weatherUpstreamBase() {
  const raw = String(process.env.WEATHER_UPSTREAM_BASE || "").trim();
  return raw ? raw.replace(/\/+$/, "") : "https://api.open-meteo.com";
}
function forecastUrl(city) {
  return `${weatherUpstreamBase()}/v1/forecast?latitude=${city.lat}&longitude=${city.lon}` +
    `&daily=weathercode,temperature_2m_max,temperature_2m_min,windspeed_10m_max,winddirection_10m_dominant` +
    `&timezone=auto&forecast_days=7`;
}

async function fetchJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}`);
  return r.json();
}
function cacheGetStale(key) {
  try {
    const raw = kvGet(key);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!o || typeof o !== "object" || !Number.isFinite(Number(o.ts))) return null;
    return { data: o.data, ts: Number(o.ts) };
  } catch (e) { return null; }
}
function cacheGet(key, ttlMs) {
  const entry = cacheGetStale(key);
  if (!entry || Date.now() - entry.ts > ttlMs) return null;
  return entry.data;
}
function cacheSet(key, data, ts = Date.now()) {
  try { kvSet(key, JSON.stringify({ ts, data })); } catch (e) { /* cache is best-effort */ }
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REQUIRED_DAILY_NUM_FIELDS = [
  "weathercode",
  "temperature_2m_max",
  "temperature_2m_min",
  "windspeed_10m_max",
  "winddirection_10m_dominant",
];

function isValidIsoDate(s) {
  if (typeof s !== "string" || !ISO_DATE_RE.test(s)) return false;
  const parts = s.split("-").map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return dt.getUTCFullYear() === parts[0] &&
    dt.getUTCMonth() === parts[1] - 1 &&
    dt.getUTCDate() === parts[2];
}
function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}
function isValidForecastItem(it) {
  if (!it || typeof it !== "object") return false;
  if (!isValidIsoDate(it.time)) return false;
  if (!isFiniteNumber(it.tmpMax) || !isFiniteNumber(it.tmpMin)) return false;
  if (typeof it.conditionCode !== "string" || !it.conditionCode) return false;
  if (it.tmp_max === "NaN" || it.tmp_min === "NaN") return false;
  return true;
}
function withForecastCid(data, cityCid) {
  return Object.assign({}, data, {
    forecast: Object.assign({}, data.forecast, { cid: cityCid }),
  });
}
function parseOpenMeteoDaily(j) {
  if (!j || typeof j !== "object") throw new Error("open-meteo: invalid response");
  const d = j.daily;
  if (!d || typeof d !== "object" || !Array.isArray(d.time) || !d.time.length) {
    throw new Error("open-meteo: no daily data");
  }
  const len = d.time.length;
  for (const field of REQUIRED_DAILY_NUM_FIELDS) {
    if (!Array.isArray(d[field]) || d[field].length < len) {
      throw new Error(`open-meteo: missing or short daily.${field}`);
    }
  }
  const items = [];
  for (let i = 0; i < len; i++) {
    const date = d.time[i];
    if (!isValidIsoDate(date)) {
      throw new Error(`open-meteo: invalid daily.time[${i}]`);
    }
    for (const field of REQUIRED_DAILY_NUM_FIELDS) {
      if (!isFiniteNumber(d[field][i])) {
        throw new Error(`open-meteo: non-numeric daily.${field}[${i}]`);
      }
    }
    const c = wmoToCond(d.weathercode[i]);
    const item = forecastItem(
      date,
      c.code,
      Math.round(d.temperature_2m_max[i]) + 0,
      Math.round(d.temperature_2m_min[i]) + 0,
      beaufort(d.windspeed_10m_max[i]),
      c.txt,
    );
    item.wind_dir = windDir(d.winddirection_10m_dominant[i]);
    items.push(item);
  }
  return items;
}

async function getForecast(cid) {
  const city = resolveCity(cid) || defaultCity();
  // v3: timezone=auto replaces the old hardcoded Asia/Shanghai queries so
  // non-China cities always align to their own local calendar days.
  const key = `${FORECAST_CACHE_PREFIX}${city.cid}`;
  const cached = cacheGetStale(key);
  const validCached = cached && cached.data && cached.data.forecast &&
    Array.isArray(cached.data.forecast.items) &&
    cached.data.forecast.items.length > 0 &&
    cached.data.forecast.items.every(isValidForecastItem)
    ? cached : null;
  if (validCached && Date.now() - validCached.ts <= FORECAST_TTL_MS) {
    return Object.assign(withForecastCid(validCached.data, city.cid), {
      stale: false,
      updatedAt: validCached.ts,
      source: "cache",
    });
  }
  try {
    if (weatherUpstreamDisabled()) throw new Error("weather upstream disabled");
    const j = await fetchJson(forecastUrl(city));
    const items = parseOpenMeteoDaily(j);
    const now = Date.now();
    const payload = { forecast: { cid: city.cid, items } };
    if (typeof j.timezone === "string" && j.timezone) payload.timezone = j.timezone;
    cacheSet(key, payload, now);
    return Object.assign({}, payload, {
      stale: false,
      updatedAt: now,
      source: "open-meteo",
    });
  } catch (e) {
    if (validCached) {
      return Object.assign(withForecastCid(validCached.data, city.cid), {
        stale: true,
        updatedAt: validCached.ts,
        source: "cache",
      });
    }
    return {
      forecast: null,
      unavailable: true,
      error: "weather_unavailable",
      message: WEATHER_UNAVAILABLE_MESSAGE,
      source: "none",
    };
  }
}

async function searchCities(query) {
  const q = String(query || "").trim();
  if (!q) {
    return Object.entries(CITY_REGISTRY).map(([cid, c]) => ({ cid, name: c.name, country: c.country }));
  }
  const key = `weather:geo:${q.toLowerCase()}`;
  try {
    if (weatherUpstreamDisabled()) throw new Error("weather upstream disabled");
    const j = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=zh&format=json`);
    const results = (j.results || []).map((r) => ({
      cid: `geo:${r.latitude},${r.longitude}`,
      name: r.name, country: r.country || "",
    }));
    cacheSet(key, results);
    return results;
  } catch (e) {
    return cacheGet(key, GEOCODE_TTL_MS) || [];
  }
}

/* Bing daily wallpaper: download today's image to <dataDir>/bing/ and serve
 * it under /assets/bing/<file>. Downloads are runtime data, so they live in
 * the data directory (the image tree is read-only in the container); files
 * shipped in assets/bing/ remain as an offline fallback. One fetch per day;
 * on failure reuse the last cached image, else fall back to the first local
 * wallpaper. */
function bingFile(name) {
  const base = path.basename(String(name || ""));
  if (!/^bing-[0-9A-Za-z_-]+\.jpg$/.test(base)) return null;
  for (const dir of [cfg.bingDir, path.join(cfg.assetDir, "bing")]) {
    const file = path.join(dir, base);
    if (fs.existsSync(file)) return file;
  }
  return null;
}
/** Newest Bing image on disk (downloaded or bundled), or null. */
function latestBingFile() {
  let best = null;
  for (const dir of [cfg.bingDir, path.join(cfg.assetDir, "bing")]) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch (e) { continue; }
    for (const name of names) {
      if (!/^bing-[0-9A-Za-z_-]+\.jpg$/.test(name)) continue;
      if (!best || name > best.name) best = { name, file: path.join(dir, name) };
    }
  }
  return best ? best.file : null;
}
async function getBingWallpaper() {
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const cached = (() => {
    try {
      const raw = kvGet("bing:today");
      if (!raw) return null;
      const o = JSON.parse(raw);
      if (o.date !== today || !o.localUrl) return null;
      // The cache row must not outlive the file: after a manual cleanup or
      // a disk wipe the URL would otherwise point at a missing image.
      return bingFile(new URL(o.localUrl).pathname) ? o : null;
    } catch (e) { return null; }
  })();
  if (cached) return { rawSrc: cached.localUrl };
  try {
    const j = await fetchJson("https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN");
    const img = j.images && j.images[0];
    if (!img || !img.url) throw new Error("bing: no image in response");
    // startdate and url come from a remote JSON document: constrain both
    // before they become a file name or a request target.
    const startdate = /^\d{8}$/.test(String(img.startdate || "")) ? img.startdate : today;
    if (typeof img.url !== "string" || !img.url.startsWith("/")) throw new Error("bing: unexpected image url");
    const file = `bing-${startdate}.jpg`;
    if (!bingFile(file)) {
      const r = await fetch(`https://www.bing.com${img.url}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!r.ok) throw new Error(`bing image HTTP ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 1024 || buf.length > 16 * 1024 * 1024 ||
          buf.subarray(0, 3).toString("hex") !== "ffd8ff") throw new Error("bing image is not a JPEG");
      fs.mkdirSync(cfg.bingDir, { recursive: true });
      const dest = path.join(cfg.bingDir, file);
      const tmp = `${dest}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, dest);
      pruneBingFiles();
    }
    const localUrl = `${cfg.base}/assets/bing/${file}`;
    kvSet("bing:today", JSON.stringify({ date: today, localUrl }));
    kvSet("bing:last", JSON.stringify({ localUrl }));
    return { rawSrc: localUrl };
  } catch (e) {
    try {
      const last = JSON.parse(kvGet("bing:last") || "null");
      if (last && last.localUrl) return { rawSrc: last.localUrl };
    } catch (err) { /* fall through */ }
    return null; // caller falls back to the local wallpaper list
  }
}

/* Keep the newest 30 downloaded images; older days are never referenced. */
function pruneBingFiles() {
  try {
    const names = fs.readdirSync(cfg.bingDir).filter((n) => /^bing-.*\.jpg$/.test(n)).sort();
    for (const name of names.slice(0, Math.max(0, names.length - 30))) {
      try { fs.unlinkSync(path.join(cfg.bingDir, name)); } catch (e) { /* ignore */ }
    }
  } catch (e) { /* nothing to prune */ }
}

module.exports = {
  CITY_REGISTRY, resolveCity, defaultCity, wmoToCond, windDir, beaufort,
  forecastUrl, cacheGetStale, getForecast, searchCities, getBingWallpaper, bingFile, latestBingFile,
  FORECAST_TTL_MS, GEOCODE_TTL_MS, FORECAST_CACHE_PREFIX, WEATHER_UNAVAILABLE_MESSAGE,
};
