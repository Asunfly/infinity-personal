# 第三方服务与去 Infinity 依赖说明

本项目客户端（`rebuild/` 扩展与 `web/` Web 端）运行时不直连任何 Infinity 官方域名、CDN、商店页或遥测端点。受控例外仅在后端存在两处代理缓存，且均经本地落盘后由同源路径返回客户端。

> `original/`、`docs/reference/` 与 `scripts/patch*.py` 中仍会出现原始官方域名，仅用于构建期替换、权限审计与溯源，不参与运行时，也不打入 Docker 镜像。

## 1. 保留的公共免 Key 服务

| 服务 | 调用位置 | 用途 | 备注 |
|---|---|---|---|
| Bing Image Archive (`www.bing.com/HPImageArchive.aspx`) | `backend/src/weather.js` | 必应每日壁纸 | 后端每日最多拉取一次，缓存在 `<DATA_DIR>/bing/`，断网回退内置图片 |
| Open-Meteo Forecast & Geocoding (`*.open-meteo.com`) | `backend/src/weather.js` | 7 天天气预报与城市搜索 | 免费无 key，结果进 SQLite 缓存；高用量/商用需遵守 Open-Meteo 条款 |
| 目标站直接抓取（favicon / `<title>`） | `backend/src/sitefetch.js`、`/favicon/<host>.png` | 站点标题与图标 | 经后端 DNS/IP SSRF 校验并本地缓存，不经过第三方 favicon 服务 |
| 百度 / Google 搜索建议与搜索引擎 | 客户端直连 | 搜索联想与导航 | 已清除所有 Infinity 跟踪/联盟参数；隐私敏感可在设置中关闭联想 |
| Gmail Atom Feed (`mail.google.com/mail/feed/atom`) | 扩展 Service Worker | 可选 Gmail 未读数 | 依赖用户本地 Google 登录态，默认可不使用 |

Web 端第三方库（`web/vendor/` 下的 `vue.min.js`、`color-picker.min.js`、`color-thief.min.js`、`spec.js`）均随项目本地提供，无外链 CDN，且已去除 `spec.js` 的移动端跳转逻辑。

## 2. 受控后端代理缓存与构建期快照

### 2.1 壁纸源目录代理

`/v2/get_wallpaper_list`、`/v2/get_wallpapers_by_id`、`/v2/get_next_wallpaper` 通过 `backend/src/wallpaper-upstream.js` 只读访问白名单壁纸源目录（列表缓存 6 小时于 SQLite，图片缓存于 `<DATA_DIR>/wallpaper-cache/`，默认上限 1 GB），客户端仅请求同源 `/wallpaper/img/<hash>`。

设置 `WALLPAPER_UPSTREAM=off` 可彻底关闭上游访问，退回纯本地 `backend/assets/wallpapers/`。若公开发布请自行确认各上游壁纸来源的版权条款。

### 2.2 旧备份图标迁移与添加链接图标缓存

- **旧备份图标迁移**（`backend/src/legacy-icon-upstream.js`）：导入旧官方备份时，白名单官方图标 CDN 地址会被改写为 `/legacy-icon?u=...`，首次访问由后端拉取（拒绝重定向、单图 ≤2 MB）并缓存在 `<DATA_DIR>/legacy-icon-cache/`，离线回退本地占位图。
- **添加链接图标缓存**（`backend/src/icon-cache.js`）：解析到的目标站图标落盘至 `<DATA_DIR>/icon-cache/` 并返回 `/icon-cache/<hash>.<ext>`，避免依赖目标站 hotlink 或混合内容策略。

### 2.3 添加面板站点目录快照（构建期）

添加面板 17 个分类内容来自 `backend/src/site-catalog.snapshot.json`（构建期经 `scripts/export-icon-catalog.mjs` 生成并清洗联盟参数，约 1,800 条），**运行时纯本地读取**；内置应用在 `backend/src/site-catalog.js` 本地维护。

## 3. 未接入的自建凭据能力

| 能力 | 当前状态 | 自行接入所需 |
|---|---|---|
| 第三方 OAuth 登录/绑定 | 前端入口已精简移除；后端 `MOCK_OAUTH` 默认关闭（仅开发用） | 各平台 OAuth Client ID / Secret、回调路由与完整 state/PKCE 实现 |
| 邮件 / 短信验证码 | 无投递通道。注册页直接邮箱+密码；忘记密码使用日志一次性随机码或 `reset-password.mjs`；仅旧版兼容接口保留固定 `VERIFY_CODE`（不可用于重置密码） | SMTP / 邮件 API 或短信服务商凭据，并改写为按目标限流的随机验证码 |
| 应用商店自动更新 | `manifest.json` 已移除 `update_url`，采用本地解压安装/升级 | 需 Chrome/Edge 开发者账号方可在商店分发 |

## 4. 已移除的官方内容与校验

- **已移除**：Infinity 官方 API/CDN/教程/隐私页直连、错误上报 `/v2/collect` 与 GA 埋点、卸载回调 URL、manifest `update_url`、AI 聊天模块（`chatai/`）、ICP 备案、官方推广/捐赠/二维码/评分入口、Infinity Games/Infinitytab 默认图标及各类电商联盟/搜索跟踪参数。
- **自动校验**：执行 `node scripts/verify-no-infinity.mjs` 扫描 `rebuild/`、`clean/`、`web/`、`backend/`（白名单仅放行上述两个受控上游代理模块及其单测），发现任何残留即返回非零退出码。
