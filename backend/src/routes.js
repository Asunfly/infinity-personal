"use strict";
/**
 * All route handlers for the private backend.
 * Response shapes follow analysis/api-map.md: only the fields the extension
 * actually reads are guaranteed; see that file for the evidence.
 *
 * Sections: static/health, OSS upload target, mock OAuth pages,
 * V2 auth & account, profile, sync, wallpaper, upload tokens,
 * secondary (search/icons/notification/collect), weather.
 */
const fs = require("fs");
const path = require("path");
const { cfg } = require("./config");
const { sendJson, envelope, errEnvelope, parseMultipart, safeKey, serveFile, safeJoin } = require("./http");
const {
  publicUser, createUser, findUserByEmail, findUserByPhone, findUserByUid,
  saveUser, deleteUser, addBackup, listBackups, findBackup, pruneBackups,
  listLibraries, upsertLibrary, deleteLibrary,
  setLiked, listLiked, setCollected, listCollected,
  listColors, addColor, setColors, deleteColor,
  createCaptcha, getCaptcha, refreshCaptcha, consumeCaptcha,
  listNotifications, addNotification,
} = require("./db");
const { issueTokens, rotateRefreshToken, revokeRefreshTokens, authUid, signUploadToken, verifyUploadToken, signFileToken, verifyFileToken, hashPassword, verifyPassword } = require("./auth");
const { rateLimit } = require("./ratelimit");
const { ensurePackage, extensionInfo } = require("./extension-package");
const { wallpaperList, wallpaperListForSource, ENGINES } = require("./content");
const wallpaperUpstream = require("./wallpaper-upstream");
const legacyIconUpstream = require("./legacy-icon-upstream");
const iconCache = require("./icon-cache");
const { iconCatalog, findSiteByHost } = require("./site-catalog");
const { generateCode, newToken, renderCaptcha, CAPTCHA_TTL_MS } = require("./captcha");
const { getForecast, searchCities, getBingWallpaper, defaultCity } = require("./weather");
const { fetchTitle, fetchIconUrls, fetchLogoList, hostIsPublic } = require("./sitefetch");

/* Graphic captcha, cookie-backed: the extension loads the image through an
 * <img> tag and sends the code with withCredentials, so the token travels
 * in a cookie (the client only sends body.token when cookies are
 * unsupported). SameSite=None; Secure is what makes a cross-site cookie
 * flow from chrome-extension:// to this loopback origin; Secure is
 * honoured on loopback because it is a potentially trustworthy origin. */
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function captchaCookieHeader(token) {
  return `captcha_token=${token}; Path=/; HttpOnly; SameSite=None; Secure`;
}
function captchaTokenFrom(req, body) {
  if (body && typeof body.token === "string" && body.token) return body.token;
  return parseCookies(req).captcha_token || null;
}
/* Verify the graphic code the user typed (body.code) against the captcha
 * bound to this session. Returns {ok} or {ok:false, reason}. Consumes the
 * captcha on success (one-time use). */
function verifyGraphicCaptcha(req, body) {
  const token = captchaTokenFrom(req, body);
  if (!token) return { ok: false, reason: "no captcha token" };
  const row = getCaptcha(token);
  if (!row) return { ok: false, reason: "unknown captcha token" };
  if (row.used) return { ok: false, reason: "captcha already used" };
  if (Date.now() - row.created_at > CAPTCHA_TTL_MS) return { ok: false, reason: "captcha expired" };
  if (!body || body.code !== row.code) return { ok: false, reason: "captcha mismatch" };
  consumeCaptcha(token);
  return { ok: true };
}

/* ---- request shaping / abuse guards -------------------------------- */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function clientKey(req, scope) {
  return `${scope}:${req.socket.remoteAddress || "unknown"}`;
}
/* Resolve wallpaper ids from the upstream cache/proxy first, then local. */
async function resolveWallpaperIds(ids) {
  const wanted = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || "").trim()).filter(Boolean);
  const out = [];
  if (wallpaperUpstream.enabled() && wanted.length) {
    try { out.push(...await wallpaperUpstream.getWallpapersById(wanted)); } catch (e) { /* local fallback */ }
  }
  const local = wallpaperList();
  for (const id of wanted) {
    if (out.some((w) => w._id === id)) continue;
    const one = local.find((w) => w._id === id);
    if (one) out.push(one);
  }
  return out;
}
/** Returns true when the response was already sent (rate limited). */
function tooMany(req, res, scope, limit, windowMs) {
  const r = rateLimit(clientKey(req, scope), limit, windowMs);
  if (r.ok) return false;
  sendJson(res, 200, errEnvelope(4029, `请求过于频繁，请 ${r.retryAfter} 秒后再试`), req.headers.origin);
  return true;
}
function pwLength(pw) {
  return typeof pw === "string" ? pw.length : 0;
}

/* [A] endpoints that require a valid Bearer token. */
const AUTH_PATHS = new Set([
  "/v2/login_code/mobile_code",
  "/v2/user/verify_password",
  "/v2/get_email_bind_code",
  "/v2/bind/email", "/v2/bind/phone",
  "/v2/unbind/email", "/v2/unbind/phone",
  "/v2/user/get_user_profile",
  "/v2/upload/avatar",
  "/v2/sync/list", "/v2/sync/token", "/v2/sync/done", "/v2/sync/download_url",
  "/v2/sync/recover_basic",
  "/v2/like_wallpaper", "/v2/collection_wallpaper",
  "/v2/get_liked_wallpaper", "/v2/get_collection_wallpaper",
  "/v2/create_wallpaper_library", "/v2/get_user_wallpaper_library",
  "/v2/has_wallpaper_library", "/v2/get_user_wallpaper_library_items",
  "/v2/get_user_wallpaper_library_items_by_id",
  "/v2/remove_wallpaper_library", "/v2/remove_wallpaper_library_item",
  "/v2/add_images_to_library", "/v2/rename_wallpaper_library",
  "/v2/get_custom_color", "/v2/add_custom_color",
  "/v2/set_custom_color_items", "/v2/remove_custom_color",
  "/v2/upload/token", "/v2/upload/public_private_token",
  "/v2/check_token",
]);

function storeUpload(key, buf) {
  const rel = safeKey(key).replace(/^\/+/, "");
  const dest = path.join(cfg.uploadDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return rel;
}
function readUpload(rel) {
  const p = path.join(cfg.uploadDir, safeKey(rel).replace(/^\/+/, ""));
  return fs.existsSync(p) ? fs.readFileSync(p) : null;
}
function removeBackupFiles(uid, type, recordId) {
  const dir = path.join(cfg.uploadDir, "sync", safeKey(uid), safeKey(type), safeKey(String(recordId)));
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* best effort */ }
}
// Log the first request for each missing static asset. Missing /cdn/ files
// are served the gray placeholder, which is otherwise indistinguishable from
// a real asset in the browser; this makes gaps auditable from server.log.
const missingAssets = new Set();
function logMissingAsset(p) {
  if (missingAssets.has(p)) return;
  missingAssets.add(p);
  console.log(`[missing-asset] ${p}`);
}

/* ---- web edition (web/, generated by scripts/patch-web.py) ---------- */
const WEB_PREFIXES = [
  "/vendor/", "/newtab/", "/images/", "/icon/", "/_locales/",
  "/user-register/", "/user-setting/", "/find-password/",
  "/reset-password/", "/modify-password/",
];
const WEB_ROOT_FILES = new Set(["/serviceworker.js", "/BUILD-INFO.json", "/manifest.json", "/private-web.js"]);
const WEB_CHUNK_RE = /^\/(?:\d+\.[0-9a-f]{12,}|level\.[0-9a-f]{12,})\.js$/;
function isWebRequest(p) {
  if (p === "/" || p === "/index.html") return true;
  if (WEB_ROOT_FILES.has(p)) return true;
  if (WEB_CHUNK_RE.test(p)) return true;
  return WEB_PREFIXES.some((pre) => p.startsWith(pre));
}
/** Serve a file from web/, falling back to rebuild/ for shared assets. */
function serveWeb(req, res, p) {
  let rel;
  try { rel = decodeURIComponent(p.replace(/^\/+/, "")); } catch (e) { return false; }
  if (!rel) rel = "index.html";
  const isHtml = /\.html?$/i.test(rel) || rel === "index.html";
  const isJson = /\.json$/i.test(rel);
  const cacheControl = (isHtml || isJson) ? "no-cache" : "public, max-age=600";
  const bases = [cfg.webDir];
  if (rel.startsWith("images/") || rel.startsWith("icon/")) bases.push(cfg.rebuildDir);
  if (rel.startsWith("_locales/")) bases.unshift(cfg.rebuildDir);
  for (const base of bases) {
    let fp = safeJoin(base, rel);
    if (!fp || !fs.existsSync(fp)) continue;
    if (fs.statSync(fp).isDirectory()) fp = safeJoin(base, rel.replace(/\/?$/, "/index.html"));
    if (fp && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      return serveFile(res, fp, null, { cacheControl, head: req.method === "HEAD" });
    }
  }
  return false;
}

async function handle(req, res, url, body, raw) {
  const p = url.pathname;
  const q = url.searchParams;
  const method = req.method;
  const B = cfg.base;

  /* ---- static / health ------------------------------------------ */
  if (method === "GET" && p === "/api") {
    return sendJson(res, 200, { ok: true, service: "infinity-pro-tab backend", version: "11.0.41", base: B }, req.headers.origin);
  }
  if (method === "GET" && p === "/health") {
    return sendJson(res, 200, { ok: true, uptime: process.uptime() }, req.headers.origin);
  }
  /* Browser-extension package for this deployment (same process, cached). */
  if ((method === "GET" || method === "HEAD") && p === "/extension/info") {
    try {
      return sendJson(res, 200, envelope(extensionInfo()), req.headers.origin);
    } catch (e) {
      return sendJson(res, 500, errEnvelope(5000, String(e.message || e)), req.headers.origin);
    }
  }
  if ((method === "GET" || method === "HEAD") && p === "/extension/download") {
    if (tooMany(req, res, "extension", 30, 60 * 1000)) return;
    try {
      const pkg = await ensurePackage();
      const size = fs.statSync(pkg.file).size;
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${pkg.filename}"`,
        "Content-Length": size,
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": req.headers.origin || "*",
        "X-Extension-Base": cfg.base,
        "X-Extension-Version": pkg.info.version,
      });
      if (method === "HEAD") return res.end();
      fs.createReadStream(pkg.file).pipe(res);
      return;
    } catch (e) {
      console.error("[extension] package error:", e);
      return sendJson(res, 500, errEnvelope(5000, `extension package failed: ${e.message || e}`), req.headers.origin);
    }
  }
  /* Web edition: /, /user-register/, chunks, vendor/, images/, locales. */
  if ((method === "GET" || method === "HEAD") && isWebRequest(p)) {
    if (serveWeb(req, res, p)) return;
    return sendJson(res, 404, { code: 404, message: `web file not found: ${p}`, data: null }, req.headers.origin);
  }
  if (method === "GET" && p === "/assets/bing/latest.jpg") {
    // Stable local URL for the legacy V1 migration path (the old client
    // built an Infinity-hosted URL here). Ensures today's Bing file
    // exists, then serves it from disk; never redirects to Bing.
    const bing = await getBingWallpaper();
    if (bing && bing.rawSrc) {
      try {
        const file = path.join(cfg.assetDir, "bing", path.basename(new URL(bing.rawSrc).pathname));
        if (serveFile(res, file)) return;
      } catch (e) { /* fall through to the newest local file */ }
    }
    const dir = path.join(cfg.assetDir, "bing");
    if (fs.existsSync(dir)) {
      const files = fs.readdirSync(dir).filter((f) => /^bing-.*\.jpg$/i.test(f)).sort();
      if (files.length && serveFile(res, path.join(dir, files[files.length - 1]))) return;
    }
    return sendJson(res, 404, { code: 404, message: "bing image not available" }, req.headers.origin);
  }
  if (method === "GET" && p.startsWith("/icon-cache/")) {
    const m = /^\/icon-cache\/([a-f0-9]{64})\.[a-z]+$/.exec(p);
    const hit = m ? iconCache.getCached(m[1]) : null;
    if (hit) {
      res.writeHead(200, {
        "Content-Type": hit.type,
        "Content-Length": hit.data.length,
        "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
      });
      return res.end(hit.data);
    }
    if (serveFile(res, path.join(cfg.assetDir, "placeholder.png"))) return;
    return sendJson(res, 404, { code: 404, message: "icon cache miss" }, req.headers.origin);
  }
  if (method === "GET" && p === "/legacy-icon") {
    // Old backups reference official icon CDNs. Fetch/cache those bytes here
    // so the client still talks only to this backend. Allow-list lives in
    // legacy-icon-upstream.js; failures fall back to the local placeholder.
    const raw = q.get("u") || "";
    let hit = null;
    try { hit = await legacyIconUpstream.get(raw); } catch (e) { /* fall through */ }
    if (hit) {
      res.writeHead(200, {
        "Content-Type": hit.type,
        "Content-Length": hit.data.length,
        "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
      });
      return res.end(hit.data);
    }
    if (serveFile(res, path.join(cfg.assetDir, "placeholder.png"))) return;
    return sendJson(res, 404, { code: 404, message: "legacy icon not available" }, req.headers.origin);
  }
  if (method === "GET" && p.startsWith("/favicon/") && p.endsWith(".png")) {
    // Local replacement for the former official favicon service. The client
    // builds /favicon/<host>.png; we fetch that site's own icon (no
    // third-party favicon service) with the same SSRF guard as sitefetch,
    // cache it on disk and fall back to the local placeholder. Third-party
    // dependency: the target site itself (documented in THIRD-PARTY.md).
    const raw = decodeURIComponent(p.slice("/favicon/".length, -".png".length));
    let hostname = "";
    try { hostname = new URL(`http://${raw}`).hostname; } catch (e) { /* invalid */ }
    if (!hostname || !(await hostIsPublic(hostname))) {
      if (serveFile(res, path.join(cfg.assetDir, "placeholder.png"))) return;
      return sendJson(res, 404, { code: 404, message: "invalid favicon host" }, req.headers.origin);
    }
    const cacheDir = path.join(cfg.dataDir, "favicon-cache");
    const cacheFile = path.join(cacheDir, `${safeKey(raw)}.png`);
    const sendIcon = (buf) => {
      let type = "image/png";
      if (buf[0] === 0xff && buf[1] === 0xd8) type = "image/jpeg";
      else if (buf[0] === 0x47 && buf[1] === 0x49) type = "image/gif";
      else if (buf[0] === 0x00 && buf[1] === 0x00) type = "image/x-icon";
      else {
        const head = buf.subarray(0, 200).toString("utf8").trim().toLowerCase();
        if (head.startsWith("<svg") || head.startsWith("<?xml")) type = "image/svg+xml";
      }
      res.writeHead(200, {
        "Content-Type": type,
        "Cache-Control": "public, max-age=86400",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(buf);
    };
    if (fs.existsSync(cacheFile)) return sendIcon(fs.readFileSync(cacheFile));
    let icon = null;
    try {
      const icons = await fetchIconUrls(raw);
      for (const ic of icons.slice(0, 3)) {
        try {
          const u = new URL(ic.url);
          if (!(await hostIsPublic(u.hostname))) continue;
          const r = await fetch(u, { signal: AbortSignal.timeout(3000), redirect: "follow" });
          if (!r.ok) continue;
          if (!(await hostIsPublic(new URL(r.url).hostname))) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length > 0 && buf.length <= 1024 * 1024) { icon = buf; break; }
        } catch (e) { /* try next icon */ }
      }
    } catch (e) { /* fall back below */ }
    if (icon) {
      try { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cacheFile, icon); } catch (e) { /* best effort */ }
      return sendIcon(icon);
    }
    if (serveFile(res, path.join(cfg.assetDir, "placeholder.png"))) return;
    return sendJson(res, 404, { code: 404, message: "favicon not available" }, req.headers.origin);
  }
  if (method === "GET" && p.startsWith("/assets/")) {
    const fp = path.join(cfg.assetDir, decodeURIComponent(p.slice("/assets/".length)));
    if (serveFile(res, fp)) return;
    logMissingAsset(p);
    return sendJson(res, 404, { code: 404, message: "asset not found" }, req.headers.origin);
  }
  if (method === "GET" && p.startsWith("/cdn/")) {
    const fp = path.join(cfg.assetDir, decodeURIComponent(p.slice(1)));
    const placeholder = path.join(cfg.assetDir, "placeholder.png");
    const placeholderJpg = path.join(cfg.assetDir, "placeholder.jpg");
    if (serveFile(res, fp)) return;
    logMissingAsset(p);
    if (serveFile(res, /\.jpe?g$/i.test(p) ? placeholderJpg : placeholder)) return;
    return sendJson(res, 404, { code: 404, message: "cdn asset not found" }, req.headers.origin);
  }
  if (method === "GET" && p.startsWith("/files/")) {
    const rel = decodeURIComponent(p.slice("/files/".length));
    // Sync backups are private personal data: require the HMAC `sig` query
    // minted by /v2/sync/download_url for this exact key. Uploaded images
    // (avatars / note images) remain public for now.
    if (rel.startsWith("sync/") && !verifyFileToken(rel, q.get("sig") || "")) {
      return sendJson(res, 403, { code: 403, message: "file signature required" }, req.headers.origin);
    }
    const buf = readUpload(rel);
    if (buf) {
      res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      return res.end(buf);
    }
    return sendJson(res, 404, { code: 404, message: "file not found" }, req.headers.origin);
  }
  /* OSS-style direct upload target (sync + generic upload token host).
   * The multipart form must carry a valid HMAC-signed upload token whose
   * prefix matches the key being written; anything else is rejected with
   * HTTP 403 so the client's HTTP layer treats the upload as failed. */
  if (method === "POST" && (p === "/oss-upload" || p === "/upload")) {
    const mp = parseMultipart(req, raw);
    const key = mp.fields.key || `uploads/${Date.now()}.bin`;
    const vt = verifyUploadToken(mp.fields.token);
    if (!vt || !key.startsWith(vt.prefix)) {
      return sendJson(res, 403, { code: 4001, message: "invalid or expired upload token", data: null }, req.headers.origin);
    }
    const file = mp.files[0];
    const rel = storeUpload(key, file ? file.data : Buffer.alloc(0));
    return sendJson(res, 200, { key: rel, url: `${B}/files/${rel}` }, req.headers.origin);
  }
  /* mock OAuth provider page (opened as popup by the extension) */
  const oauthM = /^\/v2\/login\/(google|facebook|qq|weibo|wechat)$/.exec(p);
  if (method === "GET" && oauthM) {
    const channel = oauthM[1];
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mock ${channel} login</title></head><body style="font-family:sans-serif;padding:40px">
<h2>本地模拟 ${channel} 登录</h2><p>这是私有服务的第三方登录页。点下面的按钮模拟授权成功，扩展会收到登录回传。</p>
<button id="ok" style="font-size:16px;padding:10px 20px">模拟授权成功并返回</button>
<script>
document.getElementById("ok").onclick = function(){ sendBack(); };
function sendBack(){
  fetch("/v2/mock-oauth-token?channel=${channel}").then(r=>r.json()).then(d=>{
    const p = d.data || d;
    const msg = {key:"login", channel:${JSON.stringify(channel)}, user:p.user, token:p.token, refreshToken:p.refreshToken, uid:p.user && p.user.uid, secret:p.user && p.user.secret, email:p.user && p.user.email, mockToken:p.mockToken};
    if (window.opener) window.opener.postMessage(msg, "*");
    window.parent.postMessage(msg, "*");
    document.body.innerHTML = "<h2>已回传登录信息，可以关闭此页</h2>";
    setTimeout(()=>window.close(), 800);
  });
}
</script></body></html>`);
  }
  if (method === "GET" && p === "/v2/mock-oauth-token") {
    const channel = q.get("channel") || "google";
    const email = `mock-${channel}@mock.local`;
    let u = findUserByEmail(email);
    if (!u) {
      u = createUser({ email, name: `Mock ${channel} User` });
      u.third_account = { [channel]: `mock-${channel}-id` };
      saveUser(u);
    }
    const { token, refreshToken } = issueTokens(u.uid);
    // Short-lived proof that this login came from our own mock provider page.
    // /v2/user/login_uid (legacy QQ/WeChat path) requires this token.
    const mockToken = signUploadToken(`mock-oauth/${email}`, 300);
    return sendJson(res, 200, envelope({ user: publicUser(u), token, refreshToken, mockToken }), req.headers.origin);
  }
  if (method === "GET" && p === "/oauth/qr") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="font-family:sans-serif;padding:40px"><h2>扫码登录（私有服务）</h2><p>私有服务不支持扫码，请关闭此页，在扩展里使用邮箱登录。</p></body></html>`);
  }
  if (method === "GET" && p === "/v2/bind/to") {
    // The profile "third-party account" tab opens this popup and listens for
    // {key:"bind", message:{type, code}}. The actual bind is a POST /v2/bind/{type}
    // performed by the opener; this page only mints the mock authorization code.
    const type = q.get("type") || "wechat";
    const allowed = new Set(["google", "facebook", "qq", "weibo", "wechat"]);
    if (!allowed.has(type)) {
      return sendJson(res, 200, { code: 4004, message: "unsupported provider", data: null }, req.headers.origin);
    }
    const t = JSON.stringify(type);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mock ${type} bind</title></head>
<body style="font-family:sans-serif;padding:40px">
<h2>本地模拟 ${type} 账号绑定</h2>
<p>私有服务的第三方绑定使用本地模拟流程。点击下面的按钮完成绑定并返回。</p>
<button id="ok" style="font-size:16px;padding:10px 20px">模拟授权并绑定</button>
<script>
document.getElementById("ok").onclick = function(){
  var msg = {key:"bind", message:{type:${t}, code:"mock-bind-" + ${t}}};
  if (window.opener) window.opener.postMessage(msg, "*");
  if (window.parent && window.parent !== window) window.parent.postMessage(msg, "*");
  document.body.innerHTML = "<h2>已返回绑定结果，可以关闭此页</h2>";
  setTimeout(function(){ window.close(); }, 800);
};
</script></body></html>`);
  }

  /* ---- auth guard for [A] endpoints ------------------------------ */
  const needsAuth = (p.startsWith("/v2/") && AUTH_PATHS.has(p)) ||
    /^\/v2\/user\/modify_password\//.test(p) ||
    /^\/v2\/user\/update_profile\//.test(p) ||
    /^\/v2\/user\/delete\//.test(p) ||
    /^\/v2\/bind\//.test(p) || /^\/v2\/unbind\//.test(p);
  let uid = null;
  if (needsAuth) {
    uid = authUid(req);
    if (!uid || !findUserByUid(uid)) {
      return sendJson(res, 200, errEnvelope(3010, "token expired"), req.headers.origin);
    }
  }
  const me = uid ? findUserByUid(uid) : null;

  /* ---- V2 auth & account ---------------------------------------- */
  if (method === "POST" && p === "/v2/user/register") {
    if (tooMany(req, res, "register", 30, 60 * 1000)) return;
    const { email, password, code } = body;
    if (!email || !password) return sendJson(res, 200, errEnvelope(4000, "email and password required"), req.headers.origin);
    // The extension registration page still sends the fixed e-mail code;
    // the web registration page (account+password only) sends none.
    if (code !== undefined && code !== null && String(code) !== "" && String(code) !== cfg.verifyCode) {
      return sendJson(res, 200, errEnvelope(4001, `验证码错误（私有服务固定为 ${cfg.verifyCode}）`), req.headers.origin);
    }
    if (!EMAIL_RE.test(String(email))) {
      return sendJson(res, 200, errEnvelope(4005, "邮箱格式不正确"), req.headers.origin);
    }
    if (pwLength(password) < 6) {
      return sendJson(res, 200, errEnvelope(4006, "密码至少 6 位"), req.headers.origin);
    }
    if (findUserByEmail(email)) return sendJson(res, 200, errEnvelope(4002, "该邮箱已注册"), req.headers.origin);
    const displayName = (body.name && String(body.name).trim().slice(0, 50)) || email.split("@")[0];
    const u = createUser({ email, password: hashPassword(password), name: displayName });
    const { token, refreshToken } = issueTokens(u.uid);
    return sendJson(res, 200, envelope({ user: publicUser(u), token, refreshToken }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/user/login") {
    if (tooMany(req, res, "login", 60, 60 * 1000)) return;
    const { email, phone_number, password } = body;
    if (!password) return sendJson(res, 200, errEnvelope(4000, "邮箱/手机号或密码错误"), req.headers.origin);
    const u = (email && findUserByEmail(email)) || (phone_number && findUserByPhone(phone_number));
    const v = u ? verifyPassword(u.password, password) : { ok: false };
    if (!u || !v.ok) {
      return sendJson(res, 200, errEnvelope(4000, "邮箱/手机号或密码错误"), req.headers.origin);
    }
    if (v.rehash) { u.password = v.rehash; saveUser(u); }
    const { token, refreshToken } = issueTokens(u.uid);
    return sendJson(res, 200, envelope({ user: publicUser(u), token, refreshToken }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/user/login_uid") {
    // Legacy QQ/WeChat login path. It must present the short-lived mock
    // token minted by /v2/mock-oauth-token for the same email; never trust a
    // raw uid from the request.
    const email = body.email || "";
    const vt = verifyUploadToken(body.mockToken);
    if (!email || !vt || vt.prefix !== `mock-oauth/${email}`) {
      return sendJson(res, 200, errEnvelope(4004, "third-party login requires a valid provider token"), req.headers.origin);
    }
    let u = findUserByEmail(email);
    if (!u) {
      u = createUser({ email, name: body.name || body.nickname || email.split("@")[0] });
    }
    const { token, refreshToken } = issueTokens(u.uid);
    return sendJson(res, 200, envelope({ user: publicUser(u), token, refreshToken }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/user/v1_basic_login") {
    // old login path, same contract as /v2/user/login
    if (tooMany(req, res, "login", 60, 60 * 1000)) return;
    const { email, phone_number, password } = body;
    if (!password) return sendJson(res, 200, errEnvelope(4000, "邮箱/手机号或密码错误"), req.headers.origin);
    const u = (email && findUserByEmail(email)) || (phone_number && findUserByPhone(phone_number));
    const v = u ? verifyPassword(u.password, password) : { ok: false };
    if (!u || !v.ok) {
      return sendJson(res, 200, errEnvelope(4000, "邮箱/手机号或密码错误"), req.headers.origin);
    }
    if (v.rehash) { u.password = v.rehash; saveUser(u); }
    const { token, refreshToken } = issueTokens(u.uid);
    return sendJson(res, 200, envelope({ user: publicUser(u), token, refreshToken }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/check_token") {
    // reached only with a valid token (AUTH_PATHS guard above); the client
    // just wants code 0 to know the session is still good
    return sendJson(res, 200, envelope({ valid: true }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/user/user_hash") {
    // called after register/login with the returned uid+secret; the exact
    // data shape was not observable (client tolerates failure), so return a
    // deterministic hash of the pair
    const { createHash } = require("node:crypto");
    const hash = createHash("md5").update(`${q.get("uid") || ""}:${q.get("secret") || ""}`).digest("hex");
    return sendJson(res, 200, envelope({ hash }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/refresh_token") {
    const rtUid = rotateRefreshToken(body.refresh_token);
    if (!rtUid || !findUserByUid(rtUid)) {
      return sendJson(res, 200, errEnvelope(3010, "refresh token invalid"), req.headers.origin);
    }
    const { token, refreshToken } = issueTokens(rtUid);
    return sendJson(res, 200, envelope({ token, refreshToken }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/login_code/mobile_code") {
    // QR login is honestly unsupported on this private service: there is
    // no mobile app to scan a code, so no QR is issued at all. The client
    // (UserStore.getMobileloginUrl) treats a non-zero code as an error and
    // leaves mobileloginUrl empty, so the QR modal renders a blank canvas
    // instead of a scannable code — no fake QR is ever shown.
    return sendJson(res, 200, errEnvelope(4004, "QR code login is not supported by this private service; please sign in with your account and password （本私有服务不支持扫码登录，请使用账号密码登录）"), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/login_code/check") {
    return sendJson(res, 200, errEnvelope(4004, "QR code login is not supported by this private service; please sign in with your account and password （本私有服务不支持扫码登录，请使用账号密码登录）"), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/user/verify_password") {
    if (!me.password || !verifyPassword(me.password, body.password).ok) {
      return sendJson(res, 200, errEnvelope(4000, "原密码错误"), req.headers.origin);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  const modPw = /^\/v2\/user\/modify_password\/([^/]+)$/.exec(p);
  if (method === "POST" && modPw) {
    const v = verifyPassword(me.password, body.originPassword);
    if (!v.ok) return sendJson(res, 200, errEnvelope(4000, "原密码错误"), req.headers.origin);
    if (pwLength(body.newPassword) < 6) {
      return sendJson(res, 200, errEnvelope(4006, "密码至少 6 位"), req.headers.origin);
    }
    me.password = hashPassword(body.newPassword); saveUser(me);
    revokeRefreshTokens(me.uid);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/user/forget_password") {
    const { email, code } = body;
    if (code !== cfg.verifyCode) return sendJson(res, 200, errEnvelope(4001, `验证码错误（私有服务固定为 ${cfg.verifyCode}）`), req.headers.origin);
    if (email && !findUserByEmail(email)) return sendJson(res, 200, errEnvelope(4003, "该邮箱未注册"), req.headers.origin);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/user/reset_password") {
    const { email, phone_number, code, password } = body;
    if (code !== cfg.verifyCode) return sendJson(res, 200, errEnvelope(4001, `验证码错误（私有服务固定为 ${cfg.verifyCode}）`), req.headers.origin);
    if (pwLength(password) < 6) return sendJson(res, 200, errEnvelope(4006, "密码至少 6 位"), req.headers.origin);
    const u = (email && findUserByEmail(email)) || (phone_number && findUserByPhone(phone_number));
    if (!u) return sendJson(res, 200, errEnvelope(4003, "账号不存在"), req.headers.origin);
    u.password = hashPassword(password); saveUser(u);
    revokeRefreshTokens(u.uid);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && (p === "/v2/get_code2" || p === "/v2/get_register_code2")) {
    if (tooMany(req, res, "code", 30, 60 * 1000)) return;
    // The email code itself stays the fixed code (deferred by the user), but
    // the graphic captcha guarding the send is real: a wrong/expired/used
    // graphic code is 3021, which makes the client refresh the captcha.
    const v = verifyGraphicCaptcha(req, body);
    if (!v.ok) return sendJson(res, 200, errEnvelope(3021, `图形验证码错误（${v.reason}），请重新输入`), req.headers.origin);
    return sendJson(res, 200, envelope({ sent: true, code: cfg.verifyCode, hint: `私有服务验证码固定为 ${cfg.verifyCode}` }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/phone/send_code") {
    if (tooMany(req, res, "code", 30, 60 * 1000)) return;
    const v = verifyGraphicCaptcha(req, body);
    if (!v.ok) return sendJson(res, 200, errEnvelope(3021, `图形验证码错误（${v.reason}），请重新输入`), req.headers.origin);
    return sendJson(res, 200, envelope({ sent: true, code: cfg.verifyCode }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/phone/verify_code") {
    if (body.code !== cfg.verifyCode) return sendJson(res, 200, errEnvelope(4001, `验证码错误（私有服务固定为 ${cfg.verifyCode}）`), req.headers.origin);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/inspce_code") {
    // verify a code the user typed (register/login flows); only reject when
    // the caller actually sent a code that is wrong
    if (body.code && body.code !== cfg.verifyCode) {
      return sendJson(res, 200, errEnvelope(4001, `验证码错误（私有服务固定为 ${cfg.verifyCode}）`), req.headers.origin);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/verify/get_img") {
    // Real captcha image, rendered per request from the code bound to this
    // session's token. The client loads it through an <img> tag
    // (/verify/get_img?t=<timestamp>), so the token comes from the query
    // (no-cookie clients) or the captcha_token cookie (Chrome extension).
    // Every load mints a fresh code for the token: clicking the image to
    // refresh, and the client's refresh after a successful send, both get a
    // new code. Never cached, never the same static file.
    let token = q.get("token") || parseCookies(req).captcha_token || null;
    let code;
    if (token && getCaptcha(token)) {
      code = generateCode();
      refreshCaptcha(token, code);
    } else {
      token = newToken();
      code = generateCode();
      createCaptcha(token, code);
    }
    const png = renderCaptcha(code);
    res.writeHead(200, {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
      "Set-Cookie": captchaCookieHeader(token),
    });
    return res.end(png);
  }
  if (method === "GET" && p === "/v2/verify/get_token_img") {
    // No-cookie clients: mint a fresh token+code and hand back the image
    // URL plus the token (the client sends the token back with the code).
    // The code itself is never returned — it is only readable off the image.
    const token = newToken();
    createCaptcha(token, generateCode());
    const img = `${B}/v2/verify/get_img?token=${token}`;
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": req.headers.origin || "*",
      "Access-Control-Allow-Credentials": "true",
      "Set-Cookie": captchaCookieHeader(token),
    });
    return res.end(JSON.stringify(envelope({ img, url: img, src: img, token })));
  }
  if (method === "GET" && p === "/v2/phone/area_list") {
    return sendJson(res, 200, envelope([
      { code: "+86", name: "中国 China" }, { code: "+1", name: "美国 USA" },
      { code: "+44", name: "英国 UK" }, { code: "+81", name: "日本 Japan" },
      { code: "+852", name: "香港 Hong Kong" }, { code: "+886", name: "台湾 Taiwan" },
    ]), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/get_email_bind_code") {
    if (tooMany(req, res, "code", 30, 60 * 1000)) return;
    // Same graphic-captcha guard as the other send-code endpoints: the
    // profile modal sends the imgcode it shows next to this button.
    const v = verifyGraphicCaptcha(req, body);
    if (!v.ok) return sendJson(res, 200, errEnvelope(3021, `图形验证码错误（${v.reason}），请重新输入`), req.headers.origin);
    return sendJson(res, 200, envelope({ sent: true, code: cfg.verifyCode }), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/bind/email") {
    if (body.email) { me.email = body.email; saveUser(me); }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/bind/phone") {
    if (body.phone_number) { me.phone_number = body.phone_number; saveUser(me); }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && (p === "/v2/unbind/email" || p === "/v2/unbind/phone")) {
    if (p.endsWith("/email")) me.email = "";
    else me.phone_number = "";
    saveUser(me);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  const bindType = /^\/v2\/bind\/([^/]+)$/.exec(p);
  if (method === "POST" && bindType) {
    me.third_account = me.third_account || {};
    me.third_account[bindType[1]] = body.access_code || "mock-bound";
    saveUser(me);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  const unbindType = /^\/v2\/unbind\/([^/]+)$/.exec(p);
  if (method === "POST" && unbindType) {
    if (me.third_account) delete me.third_account[unbindType[1]];
    saveUser(me);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  const delUser = /^\/v2\/user\/delete\/([^/]+)$/.exec(p);
  if (method === "POST" && delUser) {
    deleteUser(me.uid);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }

  /* ---- profile --------------------------------------------------- */
  if (method === "GET" && p === "/v2/user/get_user_profile") {
    return sendJson(res, 200, envelope({ gender: me.gender || "", name: me.name || "", avatar: me.avatar || "" }), req.headers.origin);
  }
  const updProf = /^\/v2\/user\/update_profile\/([^/]+)$/.exec(p);
  if (method === "POST" && updProf) {
    for (const k of ["name", "gender", "avatar"]) if (body[k] !== undefined) me[k] = body[k];
    saveUser(me);
    return sendJson(res, 200, envelope(publicUser(me)), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/upload/avatar") {
    const mp = parseMultipart(req, raw);
    const file = mp.files[0];
    if (!file) return sendJson(res, 200, errEnvelope(4000, "no file"), req.headers.origin);
    const rel = storeUpload(`avatars/${uid}/${Date.now()}_${file.filename || "avatar.png"}`, file.data);
    const url = `${B}/files/${rel}`;
    me.avatar = url; saveUser(me);
    return sendJson(res, 200, envelope({ url }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_concat_info") {
    // Contact details are configured in config.json; empty means the
    // operator has not published a contact channel — never invent one.
    const c = cfg.contact || {};
    return sendJson(res, 200, envelope({ email: c.email || "", qq: c.qq || "", wechat: c.wechat || "" }), req.headers.origin);
  }

  /* ---- sync ------------------------------------------------------- */
  if (method === "GET" && p === "/v2/sync/list") {
    // The client and its settings UI keep at most 3 auto + 3 manual
    // backup nodes. Prune legacy extra rows (and their files) on read so an
    // existing database converges without a separate migration.
    for (const t of ["auto", "manual"]) {
      for (const recordId of pruneBackups(uid, t, 3)) removeBackupFiles(uid, t, recordId);
    }
    const fmt = (r) => ({ _id: String(r.id), _platform: r.platform || "pc" });
    return sendJson(res, 200, envelope({}, {
      auto: listBackups(uid, "auto").map(fmt),
      manual: listBackups(uid, "manual").map(fmt),
    }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/sync/token") {
    const type = q.get("type") || "auto";
    const keys = (q.get("keys") || "").split(",").filter(Boolean);
    const ts = Date.now();
    const data = keys.map((k) => {
      const key = `sync/${uid}/${type}/${ts}/${k}.json`;
      // Signed token scoped to exactly this key; the upload host verifies
      // it before writing (see /oss-upload above).
      // NOTE (2026-11-16): `url` MUST be the storage key itself, not a
      // download URL. The client posts FormData{token, key: <url>, file}
      // to `host`, so the url it sends as `key` has to start with the
      // signed prefix (the key). A full `${B}/files/...` URL does not,
      // and /oss-upload rejected every backup upload with 403.
      // `url` is the upload destination (and must start with the signed
      // prefix); `key` is the short file key the client uses to look up the
      // payload (`t[key]` is keyed by note/setting/...). Returning the full
      // storage path as `key` made the lookup undefined and uploaded empty
      // 0-byte backup files.
      return { url: key, key: k, token: signUploadToken(key, 3600), host: `${B}/oss-upload`, timestamp: ts };
    });
    if (!data.length) return sendJson(res, 200, errEnvelope(4000, "no keys"), req.headers.origin);
    return sendJson(res, 200, envelope(data), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/sync/done") {
    const type = body.type || "auto";
    const recordTime = body.record_time || Date.now();
    const keys = Array.isArray(body.keys) ? body.keys : (body.keys ? String(body.keys).split(",") : []);
    addBackup(uid, type, String(recordTime), "pc", keys, recordTime);
    for (const recordId of pruneBackups(uid, type, 3)) removeBackupFiles(uid, type, recordId);
    const fmt = (r) => ({ _id: String(r.id), _platform: r.platform || "pc" });
    const list = (type === "manual" ? listBackups(uid, "manual") : listBackups(uid, "auto")).map(fmt);
    return sendJson(res, 200, envelope({}, list), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/sync/download_url") {
    const id = q.get("id") || "latest";
    const type = q.get("type") || "auto";
    let rec;
    if (id === "latest") {
      rec = listBackups(uid, type)[0];
    } else {
      rec = findBackup(uid, type, id);
    }
    if (!rec) return sendJson(res, 200, errEnvelope(4004, "backup not found"), req.headers.origin);
    const data = (rec.keys || []).map((k) => {
      const key = `sync/${uid}/${type}/${rec.ts}/${k}.json`;
      return {
        url: `${B}/files/${key}?x=1&sig=${signFileToken(key, 3600)}`,
        fileKey: k,
      };
    });
    return sendJson(res, 200, envelope(data), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/sync/recover_basic") {
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "GET" && p === "/inf/user/recovery-pro") {
    return sendJson(res, 200, { success: true, data: {} }, req.headers.origin);
  }

  /* ---- wallpaper -------------------------------------------------- */
  if ((method === "GET" || method === "HEAD") && p.startsWith("/wallpaper/img/")) {
    // Same-origin image proxy: the client never sees an Infinity host.
    const m = /^\/wallpaper\/img\/([a-f0-9]{32})\.(?:jpg|jpeg|png|webp|gif)$/.exec(p);
    let hit = null;
    if (m) {
      // The client appends a Qiniu path-style query such as
      // ?imageView2/2/w/406/format/webp/interlace/1. URLSearchParams would
      // mangle it (it has no "="), so pass the raw query string through.
      const rawQuery = String(url.search || "").replace(/^\?/, "");
      try { hit = await wallpaperUpstream.getImage(m[1], rawQuery); } catch (e) { hit = null; }
    }
    if (hit && serveFile(res, hit.file, null, {
      cacheControl: "public, max-age=31536000, immutable", head: method === "HEAD",
    })) return;
    if (serveFile(res, path.join(cfg.assetDir, "placeholder.png"), null, {
      cacheControl: "public, max-age=60", head: method === "HEAD",
    })) return;
    res.writeHead(404); res.end(); return;
  }
  if (method === "GET" && p === "/v2/get_wallpaper_list") {
    // Client paging is 0-based: first load sends page=0, then page=nextPage.
    // The source is part of the request; the upstream proxy keeps each source
    // distinct (the old local-only handler returned the same eight images for
    // every source because it never read `source`).
    const page = Math.max(0, parseInt(q.get("page") || "0", 10) || 0);
    const source = q.get("source") || "";
    if (wallpaperUpstream.enabled()) {
      try {
        const data = await wallpaperUpstream.getWallpapers({
          source, page,
          order: q.get("order") || "", tag: q.get("tag") || "", color: q.get("color") || "",
        });
        if (data) {
          return sendJson(res, 200, envelope({
            list: data.list, total: data.count, count: data.count, page,
            nextPage: data.nextPage, totalPages: data.totalPages,
          }), req.headers.origin);
        }
      } catch (e) { /* fall through to local assets */ }
    }
    const all = wallpaperListForSource(source);
    const per = 20;
    const totalPages = Math.max(1, Math.ceil(all.length / per));
    const slice = all.slice(page * per, (page + 1) * per);
    return sendJson(res, 200, envelope({
      list: slice, total: all.length, count: all.length, page,
      nextPage: Math.min(page + 1, totalPages), totalPages,
    }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_wallpapers_by_id") {
    const ids = String(q.get("id") || "").split(",").map((x) => x.trim()).filter(Boolean);
    return sendJson(res, 200, envelope(await resolveWallpaperIds(ids)), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_next_wallpaper") {
    const source = q.get("source") || "";
    const id = q.get("_id") || "";
    if (wallpaperUpstream.enabled()) {
      try {
        const item = await wallpaperUpstream.getNextWallpaper({
          source, type: q.get("type") || "library", id,
        });
        if (item) return sendJson(res, 200, envelope(item), req.headers.origin);
      } catch (e) { /* local fallback */ }
    }
    const all = wallpaperListForSource(source).filter((w) => w._id !== id);
    const one = all[Math.floor(Math.random() * all.length)] || wallpaperList()[0];
    return sendJson(res, 200, envelope(one ? {
      _id: one._id, source: one.source, src: one.src, rawUrl: one.rawUrl, url: one.url,
    } : { rawUrl: "" }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_bing_wallpaper") {
    // Real Bing daily image, downloaded once per day to assets/bing/ and
    // served locally; on failure the previous cached image, else local
    // wallpaper[0]. The client reads data.src.rawSrc and ignores code.
    const bing = await getBingWallpaper();
    if (bing) return sendJson(res, 200, envelope({ src: { rawSrc: bing.rawSrc } }), req.headers.origin);
    const all = wallpaperList();
    const one = all[0] || { src: { rawSrc: "" } };
    return sendJson(res, 200, envelope({ src: { rawSrc: one.src.rawSrc } }), req.headers.origin);
  }
  if (method === "GET" && p === "/random-wallpaper") {
    const all = wallpaperList();
    const one = all[Math.floor(Math.random() * all.length)];
    return sendJson(res, 200, { success: true, data: one ? [{ src: { rawSrc: one.src.rawSrc }, _id: one._id, source: "local" }] : [] }, req.headers.origin);
  }
  if (method === "GET" && p === "/get-wallpaper") {
    const source = q.get("source") || "";
    const page = Math.max(0, parseInt(q.get("page") || "0", 10) || 0);
    if (wallpaperUpstream.enabled()) {
      try {
        const data = await wallpaperUpstream.getWallpapers({ source, page });
        if (data) return sendJson(res, 200, {
          success: true, count: data.count, totalPages: data.totalPages,
          nextPage: data.nextPage, data: data.list,
        }, req.headers.origin);
      } catch (e) { /* local fallback */ }
    }
    return sendJson(res, 200, { success: true, data: wallpaperListForSource(source) }, req.headers.origin);
  }
  if (method === "GET" && p === "/get-icons") {
    // The add-site panel reads {uid, name, url, src, _footer, userName?}
    // and the pagination fields totalPages/nextPage. Internal apps are
    // served from the same local catalog as the web sites, so weather/
    // todos/notes/settings remain searchable after their home icons are
    // deleted. `type` and keyword filters mirror the official API enough
    // for the 17 client tabs.
    const source = q.get("source") || "";
    const type = (q.get("type") || "").trim();
    const kw = (q.get("keyword") || "").trim().toLowerCase();
    const page = Math.max(0, parseInt(q.get("page") || "0", 10) || 0);
    const pageSize = 18;
    let icons = iconCatalog(cfg.base);
    if (source === "shareByUser") {
      icons = icons.filter((ic) => ic.shared);
    } else if (type === "popular") {
      const ranked = icons.filter((ic) => !ic.internal && ic.popularRank != null);
      icons = ranked.length ? ranked : icons.filter((ic) => !ic.internal);
      icons.sort((a, b) =>
        (a.popularRank == null ? 1e9 : a.popularRank) -
        (b.popularRank == null ? 1e9 : b.popularRank));
    } else if (type === "app") {
      icons = icons.filter((ic) => (ic.types || []).includes("app"));
      icons.sort((a, b) =>
        Number(!!b.internal) - Number(!!a.internal) ||
        (((a.categoryRank || {}).app == null ? 1e9 : a.categoryRank.app) -
         ((b.categoryRank || {}).app == null ? 1e9 : b.categoryRank.app)));
    } else if (type && type !== "search") {
      icons = icons.filter((ic) => (ic.types || []).includes(type));
      icons.sort((a, b) =>
        (((a.categoryRank || {})[type] == null ? 1e9 : a.categoryRank[type]) -
         ((b.categoryRank || {})[type] == null ? 1e9 : b.categoryRank[type])));
    }
    if (kw) {
      icons = icons.filter((ic) =>
        ic.name.toLowerCase().includes(kw) ||
        ic.url.toLowerCase().includes(kw) ||
        String(ic.description || "").toLowerCase().includes(kw) ||
        (ic.keywords || []).some((k) => String(k).toLowerCase().includes(kw)));
      icons.sort((a, b) =>
        Number(!!b.internal) - Number(!!a.internal) ||
        (a.popularRank == null ? 1e9 : a.popularRank) -
        (b.popularRank == null ? 1e9 : b.popularRank));
    }
    const total = icons.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const slice = icons.slice(page * pageSize, (page + 1) * pageSize).map((ic) => {
      const item = { uid: ic.uid, name: ic.name, url: ic.url, src: ic.src, description: ic.description, _footer: ic._footer, source: ic.source };
      if (source === "shareByUser") item.userName = "本地精选";
      return item;
    });
    return sendJson(res, 200, {
      success: true,
      icons: slice,
      count: total,
      totalPages,
      nextPage: Math.min(page + 1, totalPages),
      iconCategory: type || (source === "shareByUser" ? "shareByUser" : "popular"),
    }, req.headers.origin);
  }
  if (method === "POST" && p === "/v2/like_wallpaper") {
    setLiked(uid, body.id, !!body.state);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/collection_wallpaper") {
    setCollected(uid, body.id, !!body.state);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_liked_wallpaper") {
    const ids = listLiked(uid);
    return sendJson(res, 200, envelope(await resolveWallpaperIds(ids)), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_collection_wallpaper") {
    const ids = listCollected(uid);
    return sendJson(res, 200, envelope(await resolveWallpaperIds(ids)), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/create_wallpaper_library") {
    const lib = { libraryId: body.libraryId || `lib-${Date.now()}`, libraryName: body.libraryName || "我的壁纸库", wallpapers: body.wallpapers || [] };
    upsertLibrary(uid, lib);
    return sendJson(res, 200, envelope(lib), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_user_wallpaper_library") {
    return sendJson(res, 200, envelope(listLibraries(uid)), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/has_wallpaper_library") {
    const libs = listLibraries(uid);
    return sendJson(res, 200, envelope({ has: libs.some((l) => l.libraryId === q.get("libraryId")) }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_user_wallpaper_library_items") {
    // client does data.map(...) then wraps {items, count} itself,
    // so data must be the raw array of items (each with a url field)
    const lib = listLibraries(uid).find((l) => l.libraryId === q.get("libraryId"));
    const items = (lib ? lib.wallpapers : []).map((w, i) => ({ url: w.url || w.rawUrl || "", id: w._id || `item-${i}` }));
    return sendJson(res, 200, envelope(items), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_user_wallpaper_library_items_by_id") {
    const items = await resolveWallpaperIds([q.get("libraryItemsId")]);
    return sendJson(res, 200, envelope(items.map((w) => ({ url: w.url, id: w._id }))), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/remove_wallpaper_library") {
    deleteLibrary(uid, body.libraryId);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/remove_wallpaper_library_item") {
    const lib = listLibraries(uid).find((l) => l.libraryId === body.libraryId);
    if (lib) {
      lib.wallpapers = lib.wallpapers.filter((w) => (w._id || w.id) !== body.libraryItemId);
      upsertLibrary(uid, lib);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/add_images_to_library") {
    const lib = listLibraries(uid).find((l) => l.libraryId === body.libraryId);
    if (lib) {
      lib.wallpapers.push(...(body.wallpapers || []));
      upsertLibrary(uid, lib);
    }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/rename_wallpaper_library") {
    const lib = listLibraries(uid).find((l) => l.libraryId === body.libraryId);
    if (lib) { lib.libraryName = body.libraryName; upsertLibrary(uid, lib); }
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_custom_color") {
    return sendJson(res, 200, envelope(listColors(uid)), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/add_custom_color") {
    const item = { id: `color-${Date.now()}`, ...body };
    addColor(uid, item);
    return sendJson(res, 200, envelope(item), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/set_custom_color_items") {
    setColors(uid, Array.isArray(body) ? body : (body.items || []));
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/remove_custom_color") {
    deleteColor(uid, body.id);
    return sendJson(res, 200, envelope({}), req.headers.origin);
  }
  if (method === "POST" && p === "/v2/upload_wallpaper") {
    const mp = parseMultipart(req, raw);
    const file = mp.files[0];
    if (!file) return sendJson(res, 200, errEnvelope(4000, "no file"), req.headers.origin);
    const rel = storeUpload(`wallpapers/${uid}/${Date.now()}_${file.filename || "wallpaper.jpg"}`, file.data);
    return sendJson(res, 200, envelope({ url: `${B}/files/${rel}` }), req.headers.origin);
  }

  /* ---- upload tokens ---------------------------------------------- */
  if (method === "GET" && (p === "/v2/upload/token" || p === "/v2/upload/public_private_token")) {
    const type = q.get("type") || "default";
    // Signed token scoped to the uploads/<type>/ prefix; the client posts
    // key = prefix + filename, and the upload host verifies the prefix.
    return sendJson(res, 200, envelope({
      token: signUploadToken(`uploads/${type}/`, 3600),
      prefix: `uploads/${type}/`,
      host: `${B}/oss-upload`, expires: 3600,
    }), req.headers.origin);
  }

  /* ---- secondary --------------------------------------------------- */
  if (method === "GET" && p === "/v2/search/list-tn") {
    return sendJson(res, 200, envelope(ENGINES, { version: "1" }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/icon/title") {
    const u = q.get("url") || "";
    let title = "";
    try { title = new URL(u).hostname; } catch (e) { title = u; }
    try {
      const real = await fetchTitle(u);
      if (real && real.title) title = real.title;
    } catch (e) { /* fetch failed (offline, private host, bad page) — hostname fallback */ }
    return sendJson(res, 200, envelope({ title }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/icon/get_icon_urls") {
    const host = q.get("host") || "example.com";
    let urls = [];
    try { urls = await fetchIconUrls(host); } catch (e) { /* catalog fallback below */ }
    const cached = [];
    for (const ic of urls) {
      const url = await iconCache.cacheRemoteIcon(ic.url);
      if (url) cached.push({ url, host: ic.host || host });
    }
    if (!cached.length) {
      const site = findSiteByHost(host);
      if (site) cached.push({ url: `${cfg.base}/${site.icon}`, host });
    }
    return sendJson(res, 200, envelope(cached), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/icon/get_logo_list") {
    const host = q.get("host") || "example.com";
    const limit = parseInt(q.get("limit") || "2", 10) || 2;
    let logos = [];
    try { logos = await fetchLogoList(host, limit); } catch (e) { /* catalog fallback below */ }
    const cached = [];
    for (const logo of logos) {
      const url = await iconCache.cacheRemoteIcon(logo.src);
      if (url) cached.push({ src: url });
    }
    if (!cached.length) {
      const site = findSiteByHost(host);
      if (site) cached.push({ src: `${cfg.base}/${site.icon}` });
    }
    return sendJson(res, 200, envelope(cached), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/notification/list") {
    // client reads data.list (retrieveList -> updateNotifications(t.list));
    // items carry {id, title, richtext, expand, time, url} (see db.js).
    return sendJson(res, 200, envelope({ list: listNotifications() }), req.headers.origin);
  }
  if (method === "GET" && p === "/v2/get_ext_version") {
    return sendJson(res, 200, envelope({ version: "11.0.41" }), req.headers.origin);
  }

  /* ---- weather (weatheroffer base, now backed by Open-Meteo) -------- */
  if (method === "GET" && p === "/weather/city/locate") {
    // The configured default city (see config.json): loopback has no real
    // client IP, so this is not IP geolocation and does not pretend to be.
    const c = defaultCity();
    return sendJson(res, 200, { city: { cid: c.cid, city: c.name, name: c.name, country: c.country } }, req.headers.origin);
  }
  if (method === "GET" && p === "/weather/forecast") {
    // No envelope: the client reads .forecast directly.
    const out = await getForecast(q.get("cid"));
    return sendJson(res, 200, out, req.headers.origin);
  }
  if (method === "GET" && p === "/weather/city/list") {
    const cities = await searchCities(q.get("searchkey") || "");
    // The extension reads data.status === 200, data.cities, and each item's
    // `city` (display name) / cid / country; keep `name` for compatibility.
    return sendJson(res, 200, {
      status: 200,
      cities: cities.map((c) => Object.assign({ city: c.name }, c)),
    }, req.headers.origin);
  }

  /* ---- not implemented --------------------------------------------- */
  return sendJson(res, 200, { code: 404, message: `backend: not implemented: ${method} ${p}`, data: null }, req.headers.origin);
}

module.exports = { handle };
