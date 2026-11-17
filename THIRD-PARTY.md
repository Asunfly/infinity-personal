# 第三方服务与去 Infinity 依赖说明

本项目（`rebuild/` 扩展 + `web/` Web 端 + `backend/` 私有后端）的运行时不再依赖任何 Infinity 官方域名、CDN、接口、商店页或遥测。下面列出仍然存在的第三方服务、当前实现状态，以及需要自行申请凭据的部分。

> 部署包需要 `rebuild/`、`web/` 和 `backend/`（Web 端复用 `rebuild/` 里的图片/图标/语言包）。`original/`、`analysis/`、`scripts/patch.py`、`scripts/patch-web.py`、`scripts/download-assets.py` 里仍会出现原始 Infinity 主机/URL，仅用于对照、构建期替换和资源溯源，不参与运行时，也不需要随部署分发。

## 1. 公共、无 key 的第三方服务（可继续依赖）

| 服务 | 调用位置 | 用途 | 备注 |
|---|---|---|---|
| Bing Image Archive `www.bing.com/HPImageArchive.aspx` | `backend/src/weather.js` `getBingWallpaper()` | 必应每日壁纸 | 后端每天最多请求一次，图片落到 `backend/assets/bing/`，之后全部本地返回；注意 Bing 图片版权/使用条款 |
| Open-Meteo forecast `api.open-meteo.com/v1/forecast` | `backend/src/weather.js` | 7 天天气预报 | 无 key；免费额度面向非商业用途，商业/高用量请按 Open-Meteo 条款申请付费 API |
| Open-Meteo geocoding `geocoding-api.open-meteo.com/v1/search` | `backend/src/weather.js` | 城市搜索 | 无 key；同样注意免费额度/商业条款 |
| 目标站直接抓取（favicon、`<title>`、`<link rel=icon>`） | `backend/src/sitefetch.js`、`/favicon/<host>.png` | 网站图标/标题 | 不经过第三方 favicon 服务；后端有 DNS/IP SSRF 防护和缓存；目标站本身可能限流/拒绝 |
| 百度搜索建议 `suggestion.baidu.com` | 扩展客户端 | 中文搜索建议 | 公共 JSONP，无 key；查询词会直接发给百度，隐私敏感 |
| Google 搜索建议/搜索 `google.com` | 扩展客户端 | 非中文搜索建议/搜索 | 公共接口，无 key；部分区域可能受 consent/网络限制 |
| 搜索引擎（Baidu/Bing/Yahoo/Yandex/DuckDuckGo/360/Sogou） | 扩展客户端 | 打开搜索结果页 | 纯导航，无 key；已去掉 Infinity 跟踪参数 |
| Gmail Atom feed `mail.google.com/mail/feed/atom` | `clean/serviceworker.js` | 可选的 Gmail 未读提醒 | 无 key，依赖用户自己的 Google 登录态；可关闭 |
| Chrome/Edge/AMO 扩展下载（`downloadCrx`） | `clean/31.js` | 从第三方商店下载用户指定的扩展 | 无凭据；属于第三方商店功能，默认保留 |
| `clients2.google.com` 更新服务 | 仅 `downloadCrx` 等第三方扩展更新路径 | 第三方扩展更新 | manifest 的 `update_url` 已删除；本项目自身不做商店自动更新 |

### Web 端本地依赖（运行时不分发外部请求）

| 文件 | 来源 | 用途 | 备注 |
|---|---|---|---|
| `web/vendor/vue.min.js` | 官方 Web 构建快照 | 自定义配色器的运行时 | 本地加载，不从 CDN 拉取 |
| `web/vendor/color-picker.min.js` | 官方 Web 构建快照 | 自定义配色器 | 同上 |
| `web/vendor/color-thief.min.js` | 官方 Web 构建快照 | 壁纸取色 | 同上 |
| `web/vendor/spec.js` | 官方 Web 构建快照 | Web 端启动/语言检测 | 已去掉跳转 `m.inftab.com` 的移动端重定向 |

这些库和 Web 端自身的 JS 一样，属于官方 Web 快照的一部分（`original/web/`，版本 11.0.43），构建时一并复制到 `web/`，运行时只从本站加载。

## 2. 需要自行申请凭据的服务（当前未接入）

### 2.1 第三方登录 / OAuth

当前实现：客户端只打开 `${apiBaseV2}/login/<provider>`，后端返回**本地 mock 登录页**；该页从 `/v2/mock-oauth-token` 拿到短期 `mockToken` 并回传，旧版 QQ/微信 `login_uid` 必须验证该 token，不能再用任意 uid 直接登录。mock 页没有 `state`/PKCE，**只适合本机/内网**。生产环境请替换为真实 OAuth 流程，并下线 `/v2/mock-oauth-token` 与 mock 登录页。

| Provider | 需要申请/配置 | 建议 scope | 备注 |
|---|---|---|---|
| Google | OAuth 2.0 Client ID + Client Secret；授权回调 URI | `openid email profile` | Google Cloud Console 创建 OAuth Client |
| Facebook | App ID + App Secret；Valid OAuth Redirect URI | `public_profile,email` | Meta for Developers |
| QQ | APP ID + APP Key；回调地址 | `get_user_info` | QQ 互联 |
| 微信 | 网站应用 AppID + AppSecret；授权回调域 | `snsapi_login` | 微信开放平台 |
| 微博 | App Key + App Secret；授权回调页 | `email` | 微博开放平台 |
| Twitter/X | OAuth 2.0 Client ID + Secret；回调 URI | `users.read tweet.read` 等按需 | 目前项目里没有 Twitter 登录实现；如需要再新增 |

> 第三方绑定：客户端会打开 `${apiBaseV2}/bind/to?type=...`，但当前后端没有 `GET /v2/bind/to` 路由（既有断链）。真实接入 OAuth 时一并补齐绑定回调。

### 2.2 邮件 / 短信验证码

当前实现：注册、找回密码、手机验证码都使用固定码 `123456`（`backend/config.json` 的 `verifyCode`，可用环境变量 `VERIFY_CODE` 覆盖），没有 SMTP/SMS 传输。

| 通道 | 需要申请/配置 | 说明 |
|---|---|---|
| 邮件 | SMTP host/port/user/password + 已验证 From 地址，或 SendGrid/Mailgun/SES/Postmark 等 API key | 生产环境应改为随机验证码 + 有效期 + 频率限制，并从 API 响应中移除 `code` |
| 短信 | 阿里云短信 AccessKey/Secret + SignName/TemplateCode；或腾讯云 SecretId/SecretKey + SdkAppId/SignName/TemplateId；或 Twilio Account SID/Auth Token/From | 同上；手机号验证需要按号码存储验证码并限流 |

### 2.3 壁纸源 API（可选）

当前实现：UI 里的 Unsplash、Life Of Pix、MMT、Realistic Shots、Jay Mantri、Free Nature Stock、Skitter Photo、Startup Stock Photos、Barn Images、Picography 只是名称；后端 `/v2/get_wallpaper_list`、`/v2/get_next_wallpaper`、`/random-wallpaper` 统一返回本地 `backend/assets/wallpapers/` 的 8 张壁纸，不会请求这些网站。

| 来源 | 真实接入需要 | 说明 |
|---|---|---|
| Unsplash | Access Key、attribution、rate limit | 官方 API 需要注册应用；`source.unsplash.com` 已不可靠，建议后端代理/缓存 |
| 其他列出的站点 | 多数没有官方公开 API | 需要自建精选列表/抓取授权，并逐一确认许可证 |
| Bing 每日壁纸 | 无 key | 已有后端实现；注意图片版权 |

### 2.4 发布到商店（仅分发时需要）

Chrome Web Store / Microsoft Edge Add-ons / Firefox AMO 发布需要对应开发者账号；私有解压安装不需要。manifest 已删除 `update_url`，不会指向公开商店做自动更新。

## 3. 已移除的 Infinity 官方内容

- 资源/CDN：`favicon.infinitynewtab.com`（改为本地 `/favicon/<host>.png` 代理）、`img.infinitynewtab.com` 旧 Bing 壁纸、`wallpaper.infinitynewtab.com` 旧风景壁纸、`jiaocheng.inftab.com`、测试 Qiniu 回退。
- API/遥测：Infinity API/CDN 地址（已由 `scripts/patch.py` 改到私有后端）、客户端错误上报 `/v2/collect`（路由已删除，客户端不再发送）、analytics 模块（`sendPageView`/`sendEvent` 失效，`sendLog` 改为 no-op）、uninstall URL（`setUninstallURL` 调用已移除）。
- 官方导航/推广：关于/联系/条款/隐私链接、ICP 备案（`渝ICP备15002199号-11`）、QQ 群、捐赠、分享/关注（含官方微博/微信二维码）、移动版二维码、Chrome/Edge/AMO 评分与商店推广、修复弹窗里的 `infinitynewtab@gmail.com`。
- 默认站点/搜索：Infinity Games、Infinitytab、京东 promo、淘宝/天猫/唯品会/携程/当当/华为/小米/微软/Booking/eBay/AliExpress/Amazon/Walmart/TripAdvisor/Spotify/Sovrn/Viglink/Duomai 等联盟/推广链接已换成干净官网；`isource=infinity`、`iname=*`、`src=infinitynewtab`、`utm_source=infinity`、`euid=infinity`、`tn=75144485_dg`、`pid=sogou-site-*`、`ls=sm2054017`、`ac=6891140047` 等跟踪参数已清理。
- 33 个语言文件里 `*_browser_guide*` 的 `https://inftab.com` 已替换为部署基地址。
- manifest `update_url` 已删除。
- **Web 端**：同一套去依赖策略——ICP 备案、eBay/联盟披露、侧栏评价/捐赠/分享/关注/关于卡片、QQ/微信/移动版二维码、第三方登录按钮、官方商店评分链接、GA `sendLog`、AI 聊天入口、Infinity Games/Infinitytab 默认图标、联盟/跟踪参数全部移除；API/CDN 改为同源相对地址；官方邮箱验证码注册页替换为账号+密码注册页。

验证：`node scripts/verify-no-infinity.mjs` 会扫描 `rebuild/`、`clean/`、`backend/`、`web/`，发现任何官方域名/商店详情页/跟踪参数/遥测端点即失败。

## 4. 运维注意事项

- **已有 profile**：默认站点只在首次安装/新 profile 生效；已有用户的 siteStore 和 `backend/data/uploads/sync/...` 历史备份里可能仍保存旧 Infinity/联盟链接。干净部署建议从空 `backend/data` 开始，或清空扩展站点数据/同步节点后重新登录。
- **搜索建议隐私**：百度/Google 建议是浏览器直连公共接口，查询词会发给对应服务商；如不接受，可在设置中关闭搜索建议。
- **Bing/Open-Meteo 条款**：公开免 key 服务有自己的使用条款/限流；商业部署前请确认。
- **SSRF**：`/favicon/<host>.png` 和 `sitefetch` 会对目标 host 做 DNS/IP 校验；如暴露到公网，建议再加出站网络白名单。
- **Mock OAuth**：当前 mock 登录页会直接创建用户；不要把带 mock 路由的后端直接暴露到公网，接入真实 OAuth 后请下线 mock 路由。
- **遥测**：项目不再收集遥测/错误上报；如需本地错误日志，请另行显式接入，不要在客户端默认开启。