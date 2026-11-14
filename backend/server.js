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
  console.log(`infinity private backend listening on ${cfg.base}`);
  console.log(`data dir: ${cfg.dataDir}`);
});
