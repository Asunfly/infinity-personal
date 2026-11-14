"use strict";
/**
 * Configuration: backend/config.json + environment overrides.
 *
 * Env overrides:
 *   PORT, HOST, PUBLIC_BASE_URL, JWT_SECRET, DATA_DIR, VERIFY_CODE
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const CONFIG_PATH = path.join(ROOT, "config.json");

let fileCfg = {};
try {
  fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
} catch (e) { /* defaults below */ }

const cfg = {
  port: parseInt(process.env.PORT || fileCfg.port || "17841", 10),
  host: process.env.HOST || fileCfg.host || "127.0.0.1",
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || fileCfg.publicBaseUrl || "http://127.0.0.1:17841").replace(/\/+$/, ""),
  dataDir: path.resolve(ROOT, process.env.DATA_DIR || fileCfg.dataDir || "./data"),
  jwtSecret: process.env.JWT_SECRET || null, // else generated once, kept in the DB kv table
  jwtExpiresDays: parseInt(process.env.JWT_EXPIRES_DAYS || fileCfg.jwtExpiresDays || "30", 10),
  verifyCode: process.env.VERIFY_CODE || fileCfg.verifyCode || "123456",
  weather: { defaultCity: (fileCfg.weather && fileCfg.weather.defaultCity) || "101010100" },
  contact: {
    email: (fileCfg.contact && fileCfg.contact.email) || "",
    qq: (fileCfg.contact && fileCfg.contact.qq) || "",
    wechat: (fileCfg.contact && fileCfg.contact.wechat) || "",
  },
};

cfg.base = cfg.publicBaseUrl;
cfg.assetDir = path.join(ROOT, "assets");
cfg.uploadDir = path.join(cfg.dataDir, "uploads");
for (const d of [cfg.dataDir, cfg.uploadDir, cfg.assetDir]) {
  fs.mkdirSync(d, { recursive: true });
}

module.exports = { cfg, ROOT };
