#!/usr/bin/env node
/**
 * Infinity Pro Tab — 私有后端服务入口
 * 零依赖，Node >= 24。路由实现见 src/routes.js。
 * 配置见 config.json（端口、对外地址、JWT 有效期），环境变量可覆盖。
 * 注意：AI 聊天已按用户要求从整个项目删除（2026-11-13），后端不含任何 AI 路由。
 */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");
const { cfg } = require("./src/config");
if (cfg.problems.length) {
  for (const p of cfg.problems) console.error(`FATAL: ${p}`);
  process.exit(1);
}
const { sendJson, readBody, parseBody } = require("./src/http");
const { handle } = require("./src/routes");
const { pruneKvCache, purgeCaptchas, purgeVerifyCodes, pruneRefreshTokens } = require("./src/db");
const anonUpload = require("./src/anon-upload");

/* ---- deployment guard ------------------------------------------------
 * PUBLIC_BASE_URL is baked into the extension zip and into absolute
 * upload/download URLs returned by the API. When the service is reachable
 * from other machines, a loopback default silently produces a broken client,
 * so refuse to start and tell the operator what to set.
 */
const explicitBase = process.env.PUBLIC_BASE_URL;
const loopbackHost = ["127.0.0.1", "localhost", "::1"].includes(cfg.host);
if (explicitBase && !/^https?:\/\/[^/\s]+/i.test(explicitBase)) {
  console.error(`FATAL: PUBLIC_BASE_URL must be an absolute http(s) URL, got ${JSON.stringify(explicitBase)}`);
  process.exit(1);
}
if (!explicitBase && !loopbackHost) {
  console.error(
    `FATAL: PUBLIC_BASE_URL is required when HOST=${cfg.host}.\n` +
    "  Set it to the address clients use, for example:\n" +
    "    PUBLIC_BASE_URL=http://192.168.20.183:17841\n" +
    "    PUBLIC_BASE_URL=https://tab.example.com\n" +
    "  Local development on 127.0.0.1 may omit it."
  );
  process.exit(1);
}
if (explicitBase && loopbackHost === false &&
    /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(explicitBase)) {
  console.warn(`WARNING: PUBLIC_BASE_URL=${explicitBase} is loopback while HOST=${cfg.host}; remote clients cannot reach it.`);
}

/* ---- access log --------------------------------------------------------
 * Query strings can carry bearer-like values (file signatures, captcha and
 * upload tokens); they are masked before a line is written. The file is
 * rotated once at 10 MB so it cannot fill the data volume.
 */
const ACCESS_LOG = path.join(cfg.dataDir, "access.log");
const ACCESS_LOG_MAX = 10 * 1024 * 1024;
const SECRET_PARAMS = new Set(["sig", "token", "secret", "password", "code", "refresh_token", "mocktoken"]);
let logBytes = 0;
try { logBytes = fs.statSync(ACCESS_LOG).size; } catch (e) { logBytes = 0; }

function redactSearch(url) {
  if (!url.search) return "";
  const out = [];
  for (const [k, v] of url.searchParams) {
    out.push(`${encodeURIComponent(k)}=${SECRET_PARAMS.has(k.toLowerCase()) ? "***" : encodeURIComponent(v).slice(0, 200)}`);
  }
  return out.length ? `?${out.join("&")}` : "";
}
function log(line) {
  const s = `[${new Date().toISOString()}] ${line}\n`;
  process.stdout.write(s);
  try {
    if (logBytes > ACCESS_LOG_MAX) {
      fs.renameSync(ACCESS_LOG, `${ACCESS_LOG}.1`);
      logBytes = 0;
    }
    fs.appendFileSync(ACCESS_LOG, s);
    logBytes += Buffer.byteLength(s);
  } catch (e) { /* logging must never break a request */ }
}

/* Request bodies are buffered in memory, so they are capped: file uploads
 * get the upload limit, every other endpoint a small JSON-sized one. */
const UPLOAD_PATHS = new Set(["/oss-upload", "/upload", "/v2/upload/avatar", "/v2/upload_wallpaper"]);

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  let url;
  try {
    url = new URL(req.url, cfg.base);
  } catch (e) {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8", Connection: "close" });
    return res.end(JSON.stringify({ code: 400, message: "bad request", data: null }));
  }
  try {
    if (req.method === "OPTIONS") {
      const origin = req.headers.origin || "*";
      const reqHeaders = req.headers["access-control-request-headers"] || "*";
      res.writeHead(204, {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Headers": reqHeaders,
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      });
      return res.end();
    }
    let raw;
    try {
      raw = await readBody(req, UPLOAD_PATHS.has(url.pathname) ? cfg.maxUploadBytes : cfg.maxBodyBytes);
    } catch (e) {
      // Over the limit: answer and close; the rest of the body is not read.
      const message = `请求内容过大（上限 ${Math.round((UPLOAD_PATHS.has(url.pathname) ? cfg.maxUploadBytes : cfg.maxBodyBytes) / 1024 / 1024)} MB）`;
      res.writeHead(413, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": req.headers.origin || "*",
        "Access-Control-Allow-Credentials": "true",
        Connection: "close",
      });
      res.end(JSON.stringify({ code: 413, message, error: message, data: null }));
      res.once("finish", () => { try { req.destroy(); } catch (err) { /* already closed */ } });
      log(`${req.method} ${url.pathname} -> 413 ${Date.now() - started}ms`);
      return;
    }
    const body = parseBody(req, raw);
    await handle(req, res, url, body, raw);
    log(`${req.method} ${url.pathname}${redactSearch(url)} -> ${res.statusCode} ${Date.now() - started}ms`);
  } catch (e) {
    // Details stay in the server log; the client gets a generic message.
    console.error("handler error:", e);
    if (!res.headersSent) sendJson(res, 500, { code: 500, message: "internal server error", data: null }, req.headers.origin);
    else { try { res.end(); } catch (err) { /* socket already gone */ } }
  }
});

/* ---- housekeeping ------------------------------------------------------
 * Per-URL lookup caches live in the kv table; expired rows are removed at
 * start and once a day so the database does not grow without bound.
 */
function housekeeping() {
  try {
    const week = 7 * 24 * 3600 * 1000;
    pruneKvCache("site:", week);
    pruneKvCache("weather:geo:", week);
    pruneKvCache("weather:forecast:", 2 * 24 * 3600 * 1000);
    pruneKvCache("wp:list:", cfg.wallpaper.staleTtlMs || week);
    purgeCaptchas(24 * 3600 * 1000);
    purgeVerifyCodes(24 * 3600 * 1000);
    pruneRefreshTokens();
  } catch (e) { console.error("housekeeping failed:", e.message); }
}
housekeeping();
const housekeepingTimer = setInterval(housekeeping, 24 * 3600 * 1000);
if (housekeepingTimer.unref) housekeepingTimer.unref();

server.listen(cfg.port, cfg.host, () => {
  console.log(`infinity private backend listening on ${cfg.host}:${cfg.port}`);
  console.log(`public base URL: ${cfg.base}`);
  console.log(`data dir: ${cfg.dataDir}`);
  console.log(`registration: ${cfg.allowRegister ? "open" : "closed"}; mock third-party login: ${cfg.mockOauth ? "ENABLED (development only)" : "off"}`);
  console.log(`icon images without an account: ${anonUpload.describe()}`);
});
