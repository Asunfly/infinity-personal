# Infinity Pro Tab v11.0.41 — 一比一还原 + 私有后端

来源：用户提供的 `infinitypro.zip`（Chrome 网上应用店下载的 CRX 解包，5.0 MB），
扩展本体为 Manifest V3 的 Infinity Pro Tab（新标签页），版本 11.0.41。

## 一句话结论

扩展 335 个文件**除 19 个被改地址的文件外全部字节不变**；服务端接口全部指向
私有后端服务（默认 `http://127.0.0.1:17841`，可部署到自己的域名），登录、同步、壁纸、天气等均已实现；
在 Chromium 里实测：还原版新标签页完整渲染、0 报错、0 失败请求；
原版在同一台机器上因连不上真实后端，图标全部空白、83 个请求失败。

## 目录

```
infinity-pro-tab/
├── original/wemark/        原包解包，一刀未动（对照基准）
├── rebuild/                还原版扩展本体（仅改了接口地址；压缩形态）
├── clean/                  干净版源码：rebuild 全量排版后，可读、可改、可运行（改代码在这里）
├── backend/               私有后端服务（零依赖 Node，Node >= 24）
│   ├── server.js           入口；路由在 src/routes.js（主扩展）与 src/routes-chat.js（AI 聊天）
│   ├── config.json         配置：端口、对外地址、JWT 有效期、LLM 接入（环境变量可覆盖）
│   ├── src/                config / http / db(SQLite) / auth(JWT) / content / routes
│   ├── DEPLOY.md           部署到自己服务器的步骤（systemd + Caddy HTTPS）
│   ├── start.sh / stop.sh  启动 / 停止
│   ├── server.pid          运行中服务的 pid
│   ├── data/               backend.db（SQLite：用户、备份、壁纸库等）、uploads/、access.log
│   └── assets/             本地图片：146 个从官方 CDN 下载的原图 + 8 张本地壁纸
├── analysis/
│   ├── DEV-GUIDE.md        继续开发指南：源码状态、配置模块字典、重命名边界、重写路线
│   ├── rea-report.md       REA 静态分析报告（入口、chunk 分工、模块依赖）
│   ├── rea-analysis.json   REA 原始结果（113 MB）
│   └── api-map.md          全部约 70 个服务端接口的映射（请求/响应字段、登录态、启动时序）
├── scripts/
│   ├── patch.py            地址替换脚本（可重复跑，有校验；同时删 AI 聊天、重命名 5.js 配置变量）
│   ├── beautify.mjs        rebuild → clean：Babel 全量排版（44 个 JS 文件）
│   ├── regenerate-clean.sh 一键全量重新生成 clean/（patch → 排版 → 全部重命名脚本，逐字节可复现）
│   ├── rename-*.mjs        按作用域重命名脚本（配置/接口层/账号页核心/store/主应用/弹窗与 Worker），共约 1,900 处
│   ├── download-assets.py  CDN 图片下载脚本
│   ├── gen-images.py       本地壁纸/占位图/验证码图生成脚本
│   ├── test-backend.sh        后端到端测试（注册→登录→同步上传→下载）
│   └── verify-ext.mjs      无头 Chromium 加载验证脚本
├── verify-rebuild.png      还原版新标签页截图（2026-11-13 实测）
└── verify-original.png     原版新标签页截图（同一机器，真实后端不可达）
```

## 怎么用

```bash
# 1. 启动私有后端（已在运行就不用重复起）
cd backend && ./start.sh        # 监听 http://127.0.0.1:17841

# 2. 在 Chrome 里加载还原版扩展
#    chrome://extensions → 打开"开发者模式" → "加载已解压的扩展程序"
#    → 选择 infinity-personal/rebuild 目录
#    新开标签页就是 Infinity 新标签页。

# 3. 停止服务
cd backend && ./stop.sh
```

换地址：扩展要连部署在服务器上的后端时，在本机跑
`python3 scripts/patch.py --base-url https://你的域名` 重新指向，
再在 `chrome://extensions` 里点扩展的"重新加载"。部署步骤见 `backend/DEPLOY.md`。

登录说明：注册/登录页里邮箱验证码固定为 **123456**（图形验证码图上也是 123456）。
注册任意邮箱即可，密码按客户端原样 MD5 后存在 SQLite（`backend/data/backend.db`）里。
第三方登录（Google/Facebook/QQ/微信/微博）点开后是私有服务的登录页，点"模拟授权成功"即完成登录。
扫码登录不支持（会一直等到二维码过期），请用邮箱登录。

## 独立部署 / 去 Infinity 官方依赖

本分支已经按“私有化独立部署”清理过一轮：

- **不再依赖任何 Infinity 官方域名/CDN/API/商店页/遥测**。扩展里残留的官方链接、ICP、QQ 群、捐赠、分享、关注、移动版二维码、评分入口、错误上报、uninstall URL、manifest `update_url` 都已移除或改到私有实现。
- **资源本地化**：favicon 改为后端 `/favicon/<host>.png` 代理；旧的 Infinity 壁纸/Bing 图片地址改为本地 `/assets/...`；缺的图标/教程/壁纸源预览已补到 `backend/assets/`。
- **默认站点与搜索链接**：去掉了 Infinity Games/Infinitytab 和联盟/推广 ID；淘宝/京东/携程等默认站点改为干净官网；搜索 URL 去掉了 `isource=infinity` 等跟踪参数。
- **第三方服务**：Bing 每日图、Open-Meteo、目标站 favicon/标题抓取等公共无 key 服务继续使用；需要独立申请 client id/secret 的 OAuth、邮件/短信、Unsplash 等列在 [`THIRD-PARTY.md`](THIRD-PARTY.md)。
- **产品名保留**：按当前决定仍叫 Infinity Pro Tab，界面上的 “Infinity” 品牌文案保留；这次只去依赖/官方链接/遥测。

校验：

```bash
node scripts/verify-no-infinity.mjs   # 扫描 rebuild/ clean/ backend，发现官方域名/联盟参数/遥测即失败
```

扩展侧改动全部写在 `scripts/patch.py` 的 `debrand()` 里，`rebuild/` 每次由 `original/` 重新生成；改完执行：

```bash
bash scripts/regenerate-clean.sh
```

会重新生成 `rebuild/` 和 `clean/`（beautify + rename），并做语法检查。`clean/` 是可读源码，真正加载的是 `rebuild/`。

> 已有 profile 注意：默认站点只在首次安装/新 profile 生效；已有用户的 siteStore 和 `backend/data/uploads/sync/...` 历史备份里可能仍保存旧链接。干净部署建议从空 `backend/data` 开始，或清空扩展站点数据/旧同步节点后重新登录。

## 后端多用户与安全（2026-11-17 起）

- 账号、备份、壁纸库/点赞/收藏/配色均按 `uid` 隔离；`scripts/test-multiuser.mjs` 覆盖双用户互相看不到/下不到备份、跨用户删除被拒、壁纸库隔离、refresh token 伪造/重放被拒。
- Refresh token 改为**不透明随机串、落库只存 SHA-256、一次性轮换**；旧式 `rt_<uid>_...` 已失效。
- `/v2/user/login_uid`（QQ/微信旧路径）必须携带 `/v2/mock-oauth-token` 签发的短期 `mockToken`，不能再用任意 uid 直接登录；mock OAuth 页面也已修正为读取响应 `data`。
- `/files/sync/...` 备份文件必须带 `/v2/sync/download_url` 签发的 `sig`（HMAC，绑定完整 key，1 小时有效）；无签名返回 403。上传的公开图片仍按原路径提供。
- 仍是私有 demo 级、待成熟的部分：客户端传 MD5 密码、验证码固定 `123456`、OAuth 为本地 mock、无登录/发码限流、SQLite 单机；这些是下一阶段后端成熟化的重点。

## 还原的办法（诚实版）

这包是 webpack 编译产物，**原始变量名和注释在打包时已经丢了，无法逐字找回**。
做到的一比一是：

- 全部 335 个文件原样保留，只改了 19 个文件里的**接口地址字面量**（见下表），
  不改任何逻辑；`diff -r original/wemark rebuild` 只列出这 19 个文件。
  > 注：这 19 个文件指最初的“接口地址还原”步骤；2026-11-16 的私有化清理（去官方链接/遥测/联盟参数/默认站点）会额外改动若干文件，见上面的“独立部署 / 去 Infinity 官方依赖”一节。
- 服务端行为按 `analysis/api-map.md` 里从代码中确认的请求/响应字段实现，
  客户端读什么字段，私有后端就返回什么字段。

### 地址替换表（scripts/patch.py，全是字面量替换，先长后短）

| 原地址 | 改为 | 命中文件数 |
|---|---|---|
| `https://api.inftab.com/v2` | `http://127.0.0.1:17841/v2` | 11 |
| `https://api-infinitynewtab-com.test690.com/v2`（测试分支） | 同上 | 10 |
| `https://api.inftab.com`（裸地址） | `http://127.0.0.1:17841` | 10 |
| `https://api-infinitynewtab-com.test690.com`（裸地址） | 同上 | 10 |
| `https://infinity-api.infinitynewtab.com`（老版 V1） | `http://127.0.0.1:17841/inf` | 11 |
| `https://weatheroffer.com/api/extfans`（天气） | `http://127.0.0.1:17841/weather` | 11 |
| `https://infinityicon.infinitynewtab.com`（图标 CDN） | `http://127.0.0.1:17841/cdn/icon` | 260 处 |
| `https://infinitypro-img.infinitynewtab.com`（图片 CDN） | `http://127.0.0.1:17841/cdn/img` | 20 处 |
| `https://infinity-permanent.infinitynewtab.com`（搜索引擎 logo 等） | `http://127.0.0.1:17841/cdn/permanent` | 31 处 |

刻意保留的公共第三方服务：`suggestion.baidu.com`（搜索建议）、`google.com`（搜索/建议）、
`mail.google.com`（可选 Gmail 未读提醒）；Bing 每日图、Open-Meteo 天气/城市搜索由
`backend/` 调用。原先保留的 `inftab.com` / `privacy.inftab.com` / `favicon.infinitynewtab.com`
/ `clients2.google.com`（manifest update_url）已在 2026-11-16 的私有化清理中移除或改到本地实现；
OAuth、邮件/短信、Unsplash 等需要独立申请的凭据见 [`THIRD-PARTY.md`](THIRD-PARTY.md)。

### 私有后端实现范围（`backend/`，零依赖 Node，SQLite 持久化）

- P0：`GET /search/list-tn`、登录/注册、`POST /refresh_token`、
  `GET /user/get_user_profile`、同步三段式（`/sync/token` → OSS 直传 → `/sync/done`，
  `/sync/list` → `/sync/download_url` → 文件直链 GET）。
- P1：壁纸列表/随机/必应/下一张/点赞/收藏/壁纸库/自定义配色；找回/重置/改密；
  邮箱/手机验证码（固定 123456）、图形验证码、区号列表；绑定/解绑；注销。
- P2：天气（定位/预报/城市搜索）、图标搜索、通知列表、上传凭证 + OSS 直传、
  头像上传、V1 老用户恢复（`recovery-pro` / `recover_basic`，返回空数据包）。
  报错上报接口 `/v2/collect` 已在 2026-11-16 移除。
- 静态资源：146 个官方 CDN 原图已下载到本地按原路径提供；缺失的天气状态图标、
  教程图、壁纸源预览、设置动画预览等已补到 `backend/assets/cdn/...`，只有真正
  未知的动态 CDN 路径才回退本地占位图；8 张本地壁纸由 `scripts/gen-images.py` 生成。
- token 是真 JWT（HS256，30 天过期），`exp` 前 60 秒客户端会自动调刷新接口；
  无 token 或 token 失效时按客户端约定返回 `code 3010`（不返回 HTTP 401，
  客户端只认 `code`）。数据存在 SQLite（`backend/data/backend.db`），
  用户、备份记录、壁纸库、点赞/收藏、配色各一张表；配置见 `backend/config.json`
  （端口、对外地址、JWT 有效期、LLM 接入），环境变量可覆盖。

## 验证结果（2026-11-13，Chromium 157 无头实测）

- 私有后端：`scripts/test-backend.sh` 全流程通过——注册→登录→取资料→刷新 token→
  同步上传（token→OSS→done）→列表→下载地址→文件取回内容一致；壁纸/天气/
  验证码/区号/CDN 真实文件与占位回退均 200。数据已从 JSON 文件迁移到 SQLite，
  同一脚本在重构后的后端上重新跑过，全绿。
- 扩展加载：还原版新标签页完整渲染（搜索框、18 个图标、壁纸、风车），
  控制台 0 报错、网络 0 失败；启动时按预期命中私有后端的
  `/v2/search/list-tn` 与 `/v2/notification/list`（见 `backend/data/access.log`）。
- 真实注册页走通：用无头 Chromium 以真实鼠标/键盘事件驱动注册页——图形验证码
  123456 → 邮箱 → 发码（`get_register_code2`）→ 邮箱验证码 123456 → 验码
  （`inspce_code`）→ 设密码 → 注册成功跳到设置昵称页；随后新开标签页已登录，
  无 AI 按钮、无 AI 快捷图标、无控制台报错、无失败请求（脚本 `scripts/verify-register2.mjs`）。
  注意：测试邮箱必须带合法后缀（如 `@example.com`），`@local` 会被页面的邮箱格式校验拦下。
- 原版对照：同一台机器上原版 83 个请求 `ERR_CONNECTION_RESET`，图标全部空白。
  注意：原版在能上网的机器上是正常的，这里的对照只说明本机离线环境下
  还原版 + 私有后端反而完整可用。
- 2026-11-16 私有化清理后复验：`npm test` 全绿，`node scripts/verify-no-infinity.mjs`
  0 命中；fresh profile 加载 `rebuild/` 后 0 console error、0 失败请求、无任何
  Infinity 域名请求；默认站点/搜索参数干净，“我的”面板无官方卡片/ICP/二维码；
  壁纸源与设置预览图正常加载。
- 2026-11-17 天气契约复验：fresh profile 添加“上海”后 `/weather/forecast` 返回
  `forecast.items`，面板正常显示当前天气、7 天 items 和本地天气图标；城市搜索、
  city/locate 的 `city` 字段也已修复。

## 未覆盖与已知限制

- **AI 聊天已删除（用户决定，2026-11-13）**：`chatai/`（84 个文件）已从还原版扩展里删掉，
  新标签页里的 AI 入口（右上角按钮、登录后自动添加 AI 快捷图标、AI 升级提示）已全部失效；
  后端也不含任何 AI 路由。`original/` 里还保留着原包的 chatai/ 作为未改动的对照基准，
  `patch.py` 每次重跑都会重新删掉它并重新做失效处理。
- 注册接口的响应形状是按登录同款推断的（注册页代码里未逐字段展开），
  见 `analysis/api-map.md` §6；但 2026-11-13 已用真实注册页走通全流程（图形验证码→邮箱验证码→设密码→跳到设置昵称页），注册本身已验证。
- `/verify/get_token_img` 返回的 `data` 字段名未在代码里完全展开，
  后端同时返回了 `img` / `url` / `src` / `token` / `code` 五个别名。
- 壁纸是本地生成的 8 张渐变图，不是官方壁纸库的原图（官方图库需调列表接口，
  后端返回的就是这 8 张）；图标、搜索引擎 logo、按钮等小图是原官方 CDN 素材的本地副本。
- 天气使用 Open-Meteo 的 daily 数据，暂不含湿度/气压，天气详情里这两项显示“暂无数据”；
  如需完整展示，后续可改用 hourly 数据聚合。
- 同步上传存在后端磁盘（`backend/data/uploads/`），换机器需连同
  `backend/data/` 一起拷走；删掉 `data/backend.db` 即清空全部用户与备份
  （JWT 密钥也在库里，删库后旧 token 全部失效）。
- `background.js` 是 manifest 未引用的 MV2 残留死代码，原样保留，未删除。
- 2026-11-13 修复过的两个响应形状坑（已回归进 `scripts/test-backend.sh`）：
  `/v2/notification/list` 的 `data` 是 `{list: []}` 而不是数组（错了会在启动时抛 `undefined.map`）；
  `/v2/get_user_wallpaper_library_items(_by_id)` 的 `data` 是原始数组（客户端自己包成 `{items, count}`）。
  另外，后端对所有 JSON 响应回显请求方的 `Origin` 并带 `Access-Control-Allow-Credentials`
  （注册页的发码接口带 `withCredentials`，回 `*` 会被浏览器直接拦掉）；图形验证码
  `/v2/verify/get_img` 返回真实 PNG 字节（返回 JSON 会被浏览器的 ORB 拦掉，图裂开）。
