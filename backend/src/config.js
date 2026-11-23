"use strict";
/**
 * Configuration: backend/config.json + environment overrides.
 *
 * Env overrides:
 *   PORT, HOST, PUBLIC_BASE_URL, JWT_SECRET, DATA_DIR, VERIFY_CODE,
 *   ALLOW_REGISTER, MOCK_OAUTH, TRUST_PROXY,
 *   MAX_BODY_MB, MAX_UPLOAD_MB, UPLOAD_QUOTA_MB, ICON_CACHE_QUOTA_MB,
 *   ANON_UPLOAD, ANON_UPLOAD_QUOTA_MB, ANON_UPLOAD_MAX_KB, EXTENSION_KEY
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const CONFIG_PATH = path.join(ROOT, "config.json");

let fileCfg = {};
try {
  fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
} catch (e) { /* defaults below */ }

/** Boolean from env (wins) or config.json, else `fallback`. */
function flag(envName, fileValue, fallback) {
  const raw = process.env[envName];
  if (raw !== undefined && String(raw).trim() !== "") {
    return !["0", "false", "off", "no", "disabled"].includes(String(raw).trim().toLowerCase());
  }
  return typeof fileValue === "boolean" ? fileValue : fallback;
}
/** Positive number from env (wins) or config.json, else `fallback`. */
function num(envName, fileValue, fallback) {
  const n = Number(process.env[envName] !== undefined && process.env[envName] !== "" ? process.env[envName] : fileValue);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
/* Settings the server must not guess at: a typo in one of these would
 * silently change who may store files here. server.js refuses to start
 * while this list is not empty. */
const problems = [];
/** One of `allowed` from env (wins) or config.json, else `fallback`.
 * The usual spellings of "no" all mean "off". */
function choice(envName, fileValue, allowed, fallback) {
  const raw = process.env[envName] !== undefined && String(process.env[envName]).trim() !== ""
    ? process.env[envName] : fileValue;
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  let v = String(raw).trim().toLowerCase();
  if (["0", "false", "no", "disabled"].includes(v)) v = "off";
  if (allowed.includes(v)) return v;
  problems.push(`${envName} must be one of ${allowed.join(" / ")} (got ${JSON.stringify(String(raw))})`);
  return fallback;
}

const cfg = {
  port: parseInt(process.env.PORT || fileCfg.port || "17841", 10),
  host: process.env.HOST || fileCfg.host || "127.0.0.1",
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || fileCfg.publicBaseUrl || "http://127.0.0.1:17841").replace(/\/+$/, ""),
  dataDir: path.resolve(ROOT, process.env.DATA_DIR || fileCfg.dataDir || "./data"),
  jwtSecret: process.env.JWT_SECRET || null, // else generated once, kept in the DB kv table
  jwtExpiresDays: parseInt(process.env.JWT_EXPIRES_DAYS || fileCfg.jwtExpiresDays || "30", 10),
  // The refresh token has to outlive the access token, or it can never be
  // used: both would lapse together and everyone would be signed out every
  // jwtExpiresDays. With this, a browser stays signed in as long as it is
  // used at least once per refreshExpiresDays.
  refreshExpiresDays: num("REFRESH_EXPIRES_DAYS", fileCfg.refreshExpiresDays, 180),
  verifyCode: process.env.VERIFY_CODE || fileCfg.verifyCode || "123456",
  weather: { defaultCity: (fileCfg.weather && fileCfg.weather.defaultCity) || "101010100" },
  contact: {
    email: (fileCfg.contact && fileCfg.contact.email) || "",
    qq: (fileCfg.contact && fileCfg.contact.qq) || "",
    wechat: (fileCfg.contact && fileCfg.contact.wechat) || "",
  },
  // Self-service sign-up. Turn off (ALLOW_REGISTER=false) once the accounts
  // you need exist: every account can store files on this server.
  allowRegister: flag("ALLOW_REGISTER", fileCfg.allowRegister, true),
  // The mock third-party login hands out a session for a shared account to
  // anyone who asks. The UI entries are gone, so it stays off unless a
  // developer opts in.
  mockOauth: flag("MOCK_OAUTH", fileCfg.mockOauth, false),
  // Read the client address from X-Forwarded-For. Only correct behind a
  // reverse proxy you control; otherwise callers could spoof the address
  // that rate limits are keyed on.
  trustProxy: flag("TRUST_PROXY", fileCfg.trustProxy, false),
  maxBodyBytes: Math.round(num("MAX_BODY_MB", fileCfg.maxBodyMb, 2) * 1024 * 1024),
  maxUploadBytes: Math.round(num("MAX_UPLOAD_MB", fileCfg.maxUploadMb, 20) * 1024 * 1024),
  uploadQuotaMb: num("UPLOAD_QUOTA_MB", fileCfg.uploadQuotaMb, 500),
  iconCacheQuotaMb: num("ICON_CACHE_QUOTA_MB", fileCfg.iconCacheQuotaMb, 1024),
  // Icon images uploaded without an account (see src/anon-upload.js):
  //   extension  only this server's extension package may ask for a token
  //   open       no check of where the request comes from
  //   off        every upload needs an account
  // Unset means "extension" for a deployed server and "open" for a server
  // on loopback, where the extension is loaded straight from rebuild/.
  anonUpload: choice("ANON_UPLOAD", fileCfg.anonUpload, ["extension", "open", "off", "auto"], "auto"),
  // All such images together, and one of them.
  anonUploadQuotaMb: num("ANON_UPLOAD_QUOTA_MB", fileCfg.anonUploadQuotaMb, 200),
  anonUploadMaxBytes: Math.round(num("ANON_UPLOAD_MAX_KB", fileCfg.anonUploadMaxKb, 1024) * 1024),
  // Pins the key packaged into the extension; otherwise one is generated
  // once and kept in the DB kv table.
  extensionKey: String(process.env.EXTENSION_KEY || fileCfg.extensionKey || "").trim() || null,
};
if (cfg.extensionKey && !/^[A-Za-z0-9_-]{16,128}$/.test(cfg.extensionKey)) {
  problems.push("EXTENSION_KEY must be 16-128 characters of A-Z a-z 0-9 _ -");
  cfg.extensionKey = null;
}
cfg.loopbackHost = ["127.0.0.1", "localhost", "::1"].includes(cfg.host);
cfg.loopbackBase = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(cfg.publicBaseUrl);
if (cfg.anonUpload === "auto") cfg.anonUpload = cfg.loopbackHost && cfg.loopbackBase ? "open" : "extension";
cfg.problems = problems;

/* Wallpaper source catalog proxy. The upstream base defaults inside
 * wallpaper-upstream.js so the official host string stays in one auditable
 * place; this object only carries policy/tuning. */
const wallpaperFile = (fileCfg.wallpaper && typeof fileCfg.wallpaper === "object") ? fileCfg.wallpaper : {};
const upstreamEnv = String(process.env.WALLPAPER_UPSTREAM || "").trim().toLowerCase();
cfg.wallpaper = {
  upstreamEnabled: upstreamEnv
    ? !["off", "0", "false", "no", "disabled"].includes(upstreamEnv)
    : wallpaperFile.upstreamEnabled !== false,
  upstreamBase: process.env.WALLPAPER_UPSTREAM_BASE || wallpaperFile.upstreamBase || "",
  listTtlMs: parseInt(wallpaperFile.listTtlMs || "21600000", 10),
  staleTtlMs: parseInt(wallpaperFile.staleTtlMs || "604800000", 10),
  timeoutMs: parseInt(wallpaperFile.timeoutMs || "8000", 10),
  imageTimeoutMs: parseInt(wallpaperFile.imageTimeoutMs || "10000", 10),
  imageMaxBytes: parseInt(wallpaperFile.imageMaxBytes || "12582912", 10),
  imageQuotaMb: parseInt(wallpaperFile.imageQuotaMb || "1024", 10),
  imageCacheDir: path.join(cfg.dataDir, "wallpaper-cache"),
};

cfg.base = cfg.publicBaseUrl;
cfg.assetDir = path.join(ROOT, "assets");
cfg.refreshExpiresDays = Math.max(cfg.refreshExpiresDays, cfg.jwtExpiresDays);
cfg.uploadDir = path.join(cfg.dataDir, "uploads");
// Downloaded Bing daily images are runtime data, not part of the source tree.
cfg.bingDir = path.join(cfg.dataDir, "bing");
// Web edition (generated by scripts/patch-web.py) plus the extension tree it
// shares images/locales with. WEB_DIR / fileCfg.webDir can override.
cfg.webDir = path.resolve(ROOT, process.env.WEB_DIR || fileCfg.webDir || "../web");
cfg.rebuildDir = path.resolve(ROOT, process.env.REBUILD_DIR || fileCfg.rebuildDir || "../rebuild");
for (const d of [cfg.dataDir, cfg.uploadDir, cfg.assetDir, cfg.wallpaper.imageCacheDir]) {
  fs.mkdirSync(d, { recursive: true });
}

module.exports = { cfg, ROOT };
