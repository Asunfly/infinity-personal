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
const { sendJson, readBody, parseBody } = require("./src/http");
const { handle } = require("./src/routes");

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

function log(line) {
  const s = `[${new Date().toISOString()}] ${line}\n`;
  process.stdout.write(s);
  try { fs.appendFileSync(path.join(cfg.dataDir, "access.log"), s); } catch (e) {}
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  try {
    const url = new URL(req.url, cfg.base);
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
    const raw = await readBody(req);
    const body = parseBody(req, raw);
    await handle(req, res, url, body, raw);
    log(`${req.method} ${url.pathname}${url.search} -> ${res.statusCode} ${Date.now() - started}ms`);
  } catch (e) {
    console.error("handler error:", e);
    if (!res.headersSent) sendJson(res, 500, { code: 500, message: String((e && e.message) || e), data: null });
  }
});

server.listen(cfg.port, cfg.host, () => {
  console.log(`infinity private backend listening on ${cfg.host}:${cfg.port}`);
  console.log(`public base URL: ${cfg.base}`);
  console.log(`data dir: ${cfg.dataDir}`);
});
