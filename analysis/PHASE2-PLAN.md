# 二次开发阶段：私有化服务补齐（Phase 2）

> 目标：用 `clean/` + `backend/` 这套源码，把私有化服务补齐。**不做模拟接口，做真实有效的接口。服务在本地起。先把原来的功能都复现出来，力求一比一还原。**
> 立项：2026-11-14。基线：后端单元 25/25、E2E 全绿、扩展回归 12/12（run 7），DB 已重置为 0 用户。
> **完成：2026-11-14，M1–M6 全部做完。** 验收：后端单元 33/33、E2E 全绿（`npm test` exit 0）、扩展回归 **12/12**（run 8，0 console 异常，唯一失败请求是原有的 `newtab/undefined`），DB 已重置回 0 用户，后端保持手动运行。延期项（邮箱/手机验证码体系、第三方登录）按用户决定未动，见 §2。

## 0. 分支

- 本项目目前**不是 git 仓库**。阶段开始时 `git init`，把当前干净状态（clean/ + backend/ + scripts/ + analysis/）作为基线 commit，之后每个里程碑一个 commit，改坏可回滚。
- **已完成**：git 已初始化（`39accc6` 基线，`2c2cc55` 忽略 server.pid）。各里程碑 commit：M1 `6ee2872`、M2 `928ba37`、M3 `41de146`、M4 `79c3999`、M5 `b1adb68`、M6（本 commit，见 `git log`）。

## 1. 审计：现在什么是真的，什么是模拟的

已核查 `backend/src/routes.js`（全部路由）、`content.js`、`config.js`、`db.js`、`analysis/api-map.md` §3 全量接口清单。

### 1.1 已经是真的（不动）

| 功能 | 实现 |
|---|---|
| 账号/登录/刷新/改密/注销 | SQLite + 手写 HS256 JWT + MD5 密码，真实 |
| 资料/头像上传 | SQLite + 本地文件落盘，真实 |
| 同步 list/token/done/download_url | SQLite 备份记录 + 本地文件存储（/oss-upload + /files），上传真实落盘 |
| 壁纸库/点赞/收藏/配色 | SQLite，真实 |
| 壁纸列表/按 id/下一张 | 读本地 `assets/wallpapers/` 文件，真实（但只有 8 张，见 1.2） |
| 搜索引擎列表、图标池、扩展版本 | 本地配置/文件，真实 |

### 1.2 还是模拟的（本阶段要改成真的）

| # | 接口/功能 | 现在的模拟做法 | 改成真的方案 | 外部依赖 | 状态（2026-11-14） |
|---|---|---|---|---|---|
| 1 | 邮箱/手机验证码（注册、找回、重置、绑定、inspce_code、get_code2/get_register_code2、phone/send_code/verify_code） | 全站固定 `123456`（`config.json: verifyCode`） | 每次按目标+用途生成随机 6 位码，存 SQLite（code 表：target、purpose、code、过期 10 分钟、一次有效），校验查库；用过的码作废 | 投递渠道见 §2 决策 1 | **延期（用户决定）**，未动，继续固定 123456 |
| 2 | 图形验证码（/verify/get_img、/verify/get_token_img） | 固定一张 captcha.png + 固定 token `mock-captcha-token`、固定 code | 每次生成随机 4–6 位数字，用纯 Node（内置 zlib 写 PNG 编码器 + 点阵数字渲染，零依赖）画成真 PNG；token 一次有效，服务端校验 token+code | 无 | ✅ **M1 做完**（`6ee2872`） |
| 3 | 天气（/weather/forecast、/city/locate、/city/list） | 预报是固定数组拼出来的假 7 天（晴/多云/小雨、28-i/18-i）；定位恒返回北京；城市只有 8 个写死的 | 接 Open-Meteo（免费、无需 key）：forecast 按经纬度取真实预报，city/list 走 Open-Meteo geocoding 真搜索，locate 按 IP/默认城市；结果进 SQLite kv 缓存，断网时回退缓存 | 需联网。**已验证可达**：api.open-meteo.com、geocoding-api.open-meteo.com 均通 | ✅ **M2 做完**（`928ba37`） |
| 4 | 必应每日壁纸（/get_bing_wallpaper） | 返回本地壁纸列表第 1 张 | 调 Bing HPImageArchive 拿当日图，下载到本地缓存，断网回退本地库 | 需联网。**已验证可达**：bing.com/HPImageArchive.aspx 正常返回 | ✅ **M2 做完**（`928ba37`） |
| 5 | 第三方登录（/v2/login/google|facebook|qq|weibo|wechat + /v2/mock-oauth-token） | 本地假登录页 + “模拟授权成功”按钮 + mock 用户 | 真 OAuth 需要各平台开发者应用凭证；见 §2 决策 2 | 需用户提供凭证或决定去掉 | **延期（用户决定）**，未动，mock 页保持原样 |
| 6 | 扫码登录（/v2/login_code/mobile_code、/login_code/check） | 假二维码 URL + 固定 `mock-qr-1`，check 恒返回“未扫码” | 没有手机 App 就做不了真扫码。改成诚实返回“不支持”，扩展端不再提供扫码入口 | 无 | ✅ **M4 做完**（`79c3999`）：返回 4004 不支持，不发二维码；客户端渲染空白画布，无假码 |
| 7 | 通知列表（/v2/notification/list） | 写死 `{list: []}` | SQLite notifications 表，真实存取；初始为空，留一个本地管理口（往表里加通知即生效） | 无 | ✅ **M3 做完**（`41de146`） |
| 8 | 联系信息（/v2/get_concat_info） | `support@mock.local` | 改成 `config.json` 里可配的真实联系方式 | 无 | ✅ **M3 做完**（`41de146`）：`config.json contact`，默认全空 |
| 9 | 图标/标题（/v2/icon/title、/icon/get_icon_urls、/icon/get_logo_list） | title 只返回域名；icon/logo 不论问哪个 host 都返回池子第 1 个 | 真抓：取页面解析 `<title>`，取站点 favicon，本地缓存；抓不到再回退图标池 | 需联网 | ✅ **M3 做完**（`41de146`）：真抓 + SSRF 防护 + 7 天 kv 缓存 |
| 10 | 报错上报（POST /v2/collect） | 直接返回 `{}`，什么都不存 | 真存：写本地错误上报记录（SQLite 或日志文件），可查 | 无 | ✅ **M3 做完**（`41de146`）：写入 `error_reports` 表 |
| 11 | 上传凭证（/v2/upload/token、/upload/public_private_token） | token 是写死的 `mock-oss-token`，上传端不校验 | 发 HMAC 签名的一次性上传凭证（带过期），/oss-upload 验签后才收 | 无 | ✅ **M3 做完**（`41de146`）：HMAC 签名 + 前缀校验，无效 403 |
| 12 | 壁纸库内容 | 只有 8 张渐变图，且 `_id` 是 `mock-wp-N`、`source` 是 `"mock"` | 去 mock 化：`_id` 改为文件名哈希、`source` 改为 `local`；列表本就是读目录实现的，往 `assets/wallpapers/` 里放图就自动扩容 | 无（内容由用户自己加图） | ✅ **M5 做完**（`b1adb68`）：`wp-` + md5，`source` local，加图 8→9 已验证 |

### 1.3 不需要动的

- `user_hash`（md5(uid:secret)，确定性哈希，客户端可容忍失败）——已是真的。
- `sync/recover_basic`、`/inf/user/recovery-pro` 返回空：本地没有 V1 老数据，空就是诚实答案。
- `sendLog` 埋点（发往 GA）、`suggestion.baidu.com` 搜索建议：客户端直连外部，不走本后端，不在本次范围。
- AI 聊天相关接口：用户已决定删除，不恢复。
- 全部接口覆盖：api-map §3 清单里的接口 routes.js 都有处理，没有缺口；要补的是“做真”，不是“补接口”。

## 2. 用户决策（2026-11-14 11:50）

- **登录**：暂时只用账号密码登录。
- **邮箱验证码**：后面再说（本次不动，继续固定 123456）。
- **第三方登录**：后面再说（本次不动，mock 登录页保持原样）。
- **其余全部做完**：图形验证码、天气、必应壁纸、扫码登录（改成明确不支持）、通知列表、联系信息、图标/标题真抓、报错上报、上传凭证签名、壁纸库去 mock 化。

原先的三个待决策项更新为：

| 决策 | 结论 |
|---|---|
| 1. 邮箱/手机验证码怎么投递 | **延期**。本次不建验证码体系；邮箱码、手机码继续固定 123456 |
| 2. 第三方登录 | **延期**。本次不动 |
| 3. 手机短信验证码 | **延期**（随邮箱验证码一起后面再说）；手机密码登录本身已是真的，不动 |

注意：图形验证码（item 2）**不在**延期范围内——它是图形码，不是邮箱验证码，本次做真。但它的消费方（get_register_code2 / get_code2 / phone/send_code）仍返回固定邮箱码；图形码校验加在这些接口入口（错返回 3021 刷新图形码）。回归驱动的注册流程需同步改：从 SQLite 里读当前 token 对应的图形码（测试直接读库，不加泄漏接口、不弱化 API）。

## 3. 里程碑（2026-11-14 全部完成）

- **M1 图形验证码** ✅（commit `6ee2872`）：captchas 表（token、code、过期 5 分钟、一次有效）、纯 Node PNG 验证码（内置 zlib 写 PNG 编码器 + 点阵数字渲染，零依赖，每次随机 4 位数字、随机颜色与噪点）、get_token_img 生成并返回真 token+真图 URL、get_img 按 token 返回对应 PNG、get_register_code2/get_code2/phone/send_code 入口先验图形码（错返回 3021）。回归驱动同步改：注册流程从 SQLite 读当前 token 的图形码（测试直接读库）。**邮箱码/手机码体系本次不动**。单元测试 25→28，`npm test` 绿，回归 12/12（run M1）。
- **M2 天气 + 必应壁纸** ✅（commit `928ba37`）：Open-Meteo 接入（forecast/geocoding/locate）+ kv 缓存 + 断网回退；Bing 每日图拉取+本地缓存+回退。回归：切城市看真实预报，必应壁纸返回当日图。**已验证**：北京预报真实 7 天（雾 12/3°C cond 501），上海 geocoding 真实，Bing 当日图已下载到 `assets/bing/bing-20261113.jpg`（335,830 字节）。注：原始 UTF-8 字符直接放 URL 里会被 Node HTTP 层 400 拒绝（须 URL 编码），扩展客户端（axios）会正确编码，实际使用不受影响。
- **M3 上传凭证签名 + 通知 + 联系信息 + 报错上报 + 图标/标题真抓** ✅（commit `41de146`）：HMAC 上传凭证并验签（伪造/错 key 均 403）；notifications 表（客户端字段 id/title/richtext/expand）+ `backend/scripts/add-notification.mjs`；config 可配联系方式（默认空，不编假地址）；collect 落库（`error_reports`，对象字段 JSON 化存储）；icon/title 真抓取+缓存（SSRF 防护：只 http/https，DNS 解析后拒绝 loopback/私有/链路本地 IP；7 天 kv 缓存；失败回退图标池）。**偏差**：`add-notification.mjs` 初版用了 `require`，`.mjs` 下会报 `require is not defined`，已改为 `createRequire`，E2E 通知检查随后通过。
- **M4 扫码登录改成明确不支持** ✅（commit `79c3999`，第三方登录延期，本次不动）：mobile_code 返回 4004 明确不支持（中英双语说明），check 同样；不假装有二维码。客户端核查：`UserStore.getMobileloginUrl` 把非 0 code 当错误，`mobileloginUrl` 留空，`mobile-qrcode` 组件只在 `url` 非空时绘图——扫码弹窗显示空白画布，无假二维码。
- **M5 壁纸库去 mock 化** ✅（commit `b1adb68`）：`_id` 改为 `wp-` + md5(文件名).slice(0,12)、`source` 改为 `local`（/random-wallpaper 同理）；确认加图即扩容（临时文件测试：8→9→8，已删除）。剩余 `mock` 字样只在延期项（第三方登录 mock 页/登录页）里，按用户决定不动。
- **M6 全量验收** ✅（commit 见 §0）：`npm test`（单元 33/33 + E2E 全绿）+ 扩展回归 12/12（run 8：`/tmp/infinity-regression-m6`，0 console 异常，唯一失败请求是原有的 `newtab/undefined`）+ 真实用户旅程（图形码注册→登录→同步→换壁纸→天气→登出，回归驱动覆盖）+ curl 验证（天气真实 7 天、必应当日图、验证码 PNG 有效且两次随机码不同 3696/5800、坏上传 token 403、通知可持久化）。DB 重置回 0 用户交付，后端保持手动运行。

## 4. 不变的约束

- 服务只跑在本地（127.0.0.1:17841），不对外发布；AI 聊天不恢复；API 不指回官方。
- 后端继续手动起（用户已拒 systemd 自启）；每次 VM 重启后先验 /health。
- 零依赖：后端继续只用 Node 内置模块（node:sqlite、zlib、crypto、http），不引第三方包。
