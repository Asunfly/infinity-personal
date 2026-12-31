# Infinity Pro Tab 服务端接口映射报告

> 调查对象：`original/wemark`（Infinity Pro Tab v11.0.41，Manifest V3，webpack 打包）
> 方法：只读 grep / 上下文提取 + acorn 解析 webpack 模块表，未修改任何源文件
> 关键文件：`newtab/newtab.js`（新标签页主包，599 个模块）、`background.js`、`serviceworker.js`、`popup/popup.js`、`14.js` / `6.js`（共享 store 与 API 模块）、`22.js`–`26.js`（多语言分包，内容与主包重复）、`9.js`（slave 消息桥）、`chatai/`（AI 聊天分包）

## 1. 基地址与环境切换

### 1.1 配置模块（每个入口包各有一份，语义相同）

所有基地址集中定义在配置模块（`background.js` / `newtab/newtab.js` / `popup/popup.js` 开头的模块 0）里，以单字母常量 + 三元表达式写死。导出别名（以 `newtab/newtab.js` 为准，各包本地变量名不同但导出语义一致）：

| 导出 | 含义 | 生产值（当前构建） | 测试值 |
|---|---|---|---|
| `.y` | API v2 基地址 | `https://api.inftab.com/v2` | `https://api-infinitynewtab-com.test690.com/v2` |
| `.w` | API 裸基地址（无 `/v2`） | `https://api.inftab.com` | `https://api-infinitynewtab-com.test690.com` |
| `.x` | infinity-api（老版 V1 接口） | `https://infinity-api.infinitynewtab.com`（不切换） | 同左 |
| `.B` | 官网源 | `https://inftab.com` | `https://test.inftab.com` |
| `.A` | 天气服务 | `https://weatheroffer.com/api/extfans`（不切换） | 同左 |
| `.a` | 图标 CDN | `https://infinityicon.infinitynewtab.com/assets` | 同左 |
| `.u` | 隐私页 | `https://privacy.inftab.com/privacy` | 同左 |
| `.e` | 版本代号 | `"pro"` | 同左 |
| `.C` | 客户端信息对象（见 1.3） | — | — |

证据：`background.js` 开头 `T=s?"https://api.inftab.com/v2":"https://api-infinitynewtab-com.test690.com/v2",x=s?..."`；`newtab/newtab.js` 同款；`serviceworker.js` 则把 v2 基地址写死为生产值（`p="https://api.inftab.com/v2"`，无切换逻辑）。

### 1.2 切换逻辑：编译期常量，没有运行时开关

- 切换条件就是一个布尔常量：`background.js` 里的 `s=!0`、`newtab/newtab.js` 里的 `a=!0`（导出为 `.q`）。当前构建恒为 `true`，即**永远走生产地址**。
- 代码里**没有**从 `chrome.storage`、URL 参数或页面开关读取环境的地方（grep `test690|isTest|testEnv` 只命中基地址定义本身）。`test690.com` 是测试环境域名，**不是运行时可切换的开关**——要切测试环境必须改源码常量重新打包。
- 例外：`serviceworker.js` 的 v2 基地址是写死的生产值，即使切测试常量也不会变。
- 另一处三元：`S=a?location.origin:s?"https://inftab.com":"https://test.inftab.com"`，其中 `a`（`.s` 导出）是"是否网页版"标志，扩展里恒为 `false`，所以官网源恒为 `https://inftab.com`。

### 1.3 客户端信息对象 `.C`（请求里反复出现的公共参数来源）

`background.js` 配置模块内 `k` 对象（导出为 `.C`）：

- `lang`：`chrome.i18n.getUILanguage()` 归一化（如 `zh-CN`、`en-US`）；网页版时读 `localStorage.langCode`
- `extVersion`：`chrome.runtime.getManifest().version` = `11.0.41`
- `extId`：`chrome.runtime.id`
- `platform`：扩展里恒为 `"chrome"`；`platformVersion`：浏览器版本号（UA 解析）；`runtimePlatform`：浏览器名（`chrome`，装了 360 相关插件时为 `"360"`）
- `isZh`：`lang==="zh-CN"`；`vendor`：`"Chrome"`
- 其它常量：教程域名 `s?"jiaocheng.inftab.com":"qzeuoq1yf.hn-bkt.clouddn.com"`、图片 CDN 另有 `https://infinitypro-img.infinitynewtab.com/findaphoto/big`（`14.js` 命中，用于"找图"功能）

## 2. 请求封装方式

### 2.1 两层封装

**外层——业务请求函数 `_`（`newtab/newtab.js` 模块 3 附近，`l.a` / `a.a`）**，基于 axios 实例 `b=a.a.create({timeout:6e4})`（60 秒超时；另有一个 30 秒超时的独立实例 `l` 专供刷新 token 用）：

```js
_.get(url, params, opts) / _.delete(...)     // params 进 query
_.post(url, data, opts) / _.patch / _.put    // data 进 JSON body
_.jsonp(url, params, opts)
```

选项字段（以下划线开头，不会发到服务端）：

| 选项 | 作用 |
|---|---|
| `_auth: true` | 必须带登录 token，否则直接抛 `Error("error token")`，不发请求 |
| `_proxy: true` | 不走本页 axios，改走 slave 消息桥发请求（见 2.2） |
| `_proxyIgnoreRes: true` | 发了就不管响应（埋点用） |
| `_single: true 或 "名字"` | 同名请求去重：发新请求前取消掉同名未完成的旧请求（CancelToken）；`true` 时 key 为 `method + "-" + url` |
| `_delay: 毫秒` | 发请求前先睡指定时间 |
| `_responseAll: true` | 返回完整 axios 响应而不是只返回 `data` |
| `_Authorization: "Bearer ..."` | 内部使用：刷新后重试时直接指定 Authorization，防循环刷新 |
| `timeout` / `headers` / `withCredentials` | 直传 axios；`withCredentials: true` 只出现在取验证码的几个接口（见 3.1） |

**请求头（`_auth` 时自动加，见 `newtab/newtab.js` 约 8000 行附近的 `_` 函数）：**

- `Authorization: Bearer <token>`，同时还加一份 `i-token: Bearer <token>`
- 当 URL 包含 v2 基地址（`.y`）时再加三个头：`i-lang: <C.lang>`、`i-edition: pro`、`i-version: <C.extVersion>`（即 `11.0.41`）

**响应处理：**

- 默认只返回 `response.data`；v2 接口的信封是 `{code, message, data, meta?}`，**`code===0` 才算成功**，其余由各调用点自行判断（多数调用点写 `0!==t.code` 即视为失败）
- 裸基地址接口（`/random-wallpaper`、`/get-wallpaper`、`/get-icons`）不走 `code` 信封，改用 `{success: true/false, data}`；`infinity-api`（`/user/recovery-pro`）同样是 `{success, data}`；天气服务（weatheroffer）直接返回裸数据，无信封
- 网络层失败（axios 拦截器）会把错误 `message` 改写为 i18n 的 `"network_error"`

**错误码（代码里实际分支处理过的）：**

| 码 | 含义 / 处理 |
|---|---|
| `0` | 成功 |
| `3010` | token 失效：自动调刷新接口拿新 token，然后**原请求重发一次**（`_Authorization` 置新值防死循环）。注意新 token 只在 `_auth` 分支里才会附上：不带 `_auth` 的调用重发时仍然没有会话，所以后端不能对官方匿名调用的接口回 3010（见 [`login-audit.md`](login-audit.md) 第 1 节） |
| `3012` | token 相关：刷新接口里与 3010 并列处理，失败时不抛错、改走 `setOutdated()`（标记过期） |
| `3006` | `login_uid` 换 token 失败（第三方登录 qq/wechat 分支弹"获取token失败"） |
| `3021` | 图片验证码错误（取邮箱/手机验证码后触发刷新图形验证码） |

### 2.2 `_proxy`：slave 消息桥（`9.js` 模块 161）

`_proxy: true` 的请求不由新标签页直接发，而是 `postTask("slave:fetch", {url, request, option})` 发给 slave：

- serviceworker 场景：slave 连到 Workbox SW，用 `messageSW` 投递
- background 场景：slave 用 `chrome.runtime.sendMessage` 投递给 background 页
- 实际执行 fetch 的是 background / serviceworker 上下文。**对本地模拟的意义：URL 不变，仍按第 3 节的清单实现；但 mock 服务必须允许跨域**（建议 `Access-Control-Allow-Origin: *`，因为请求源是扩展上下文而非普通网页）

### 2.3 密码处理：MD5

所有密码字段先过 `g()` 再发送。`g` 是模块 82 的默认导出，经 acorn 解析 webpack 模块表确认：**MD5 实现**（初值 `1732584193/-271733879/-1732584194/271733878`、轮常量 `-680876936` 即 `0xd76aa478`，js-md5 同款），输出 32 位小写 hex。同一函数还被用来算搜索引擎列表的 `hash` 字段（`g()(JSON.stringify(list))`）。

证据：`newtab/newtab.js` `password:g()(e)`（register/login/modify/reset/verify 各处）；模块 82 源码（`n(82)`，`t.exports=function(t,e){...bytesToHex...}`）。

### 2.4 刷新 token（`p()`，`newtab/newtab.js` 约 6400 行附近）

- 触发条件二选一：请求返回 `code===3010`；或发请求前发现 token 的 JWT `exp` 距现在不足 60 秒（`parseJwt` 解 exp，`getTimestamp()` 取服务器时间，`Math.floor(ts/1000) > exp - 60` 即刷新）
- 单飞：并发多个请求同时要刷新时只发一次，其余排队等结果（`h` 等待队列 + `f` 进行中标志）
- 成功条件：HTTP 200 **且** `code===0`；失败且 code 不是 3010/3012 时抛错，否则 `setOutdated()`（见 4.2）

## 3. 接口清单

约定：`V2` = `https://api.inftab.com/v2`（`.y`），`BARE` = `https://api.inftab.com`（`.w`），`INF` = `https://infinity-api.infinitynewtab.com`（`.x`），`WEA` = `https://weatheroffer.com/api/extfans`（`.A`），`AI` = `https://infinity-ai.haohuola.com/api/`（chatai 生产，测试为 `https://api-infinity-ai.test690.com/api/`）。`md5(x)` 表示 MD5 hex。`[A]` 表示 `_auth`，`[P]` 表示 `_proxy`。

### 3.1 认证与账号（核心）

| 方法 | 路径 | 用途 | 请求字段 | 响应中被使用的字段 |
|---|---|---|---|---|
| POST | V2 `/user/register` | 邮箱注册 | body `{email, password: md5, repeatPassword: md5, code}`（code 为邮箱验证码） | 信封与登录同款（见登录行）；`data.user/token/refreshToken`（推断，见注 1） |
| POST | V2 `/user/login` | 邮箱/手机登录 | body `{email?, phone_number?, password: md5}`（两者至少一个，`trim()` 后传） | `code===0` 时 `data.user`（→`loginEmailSuccess`）、`data` 整体（→`setToken`，即 `data.token`）、`data.refreshToken` |
| POST | V2 `/user/login_uid` | 第三方登录换 token（qq/wechat） | body = 第三方登录页 postMessage 回来的整个数据对象（透传）；`timeout: 10s` | `code===0` 时 `data`（`data.token`）、`data.refreshToken`；`code===3006` 弹"获取token失败" |
| POST | V2 `/user/v1_basic_login` | V1 老账号登录 | body 透传；`timeout: 10s` | 未在本次验证中触发；后端已按登录同款实现 |
| GET | V2 `/user/user_hash?uid=&secret=<redacted> | 取 mobile uid（扫码登录相关） | query `{uid, secret}` | **2026-11-13 实测：注册成功后立即调用**（uid+secret），后端返回 `data.{hash}`（md5(uid:secret)）；data 形状未完全确认，客户端可容忍失败 |
| GET | V2 `/login_code/mobile_code` [A] | 取扫码登录二维码 | 无 | **2026-11-14（Phase 2 M4）：私有服务不支持扫码登录，返回 `errEnvelope(4004, "QR code login is not supported…")`，不发二维码。** 客户端 `UserStore.getMobileloginUrl` 把非 0 code 当错误处理，`mobileloginUrl` 留空，`mobile-qrcode` 组件只渲染空白画布（`updated()` 只在 `url` 非空时绘图）——不显示假二维码 |
| POST | V2 `/login_code/check` [A] | 扫码登录结果轮询 | body `{code, type}`（取自上一接口的 `data`） | 同上：返回 `4004` 不支持。`code===0` 视为扫码成功，走登录完成流程（`data` 内字段未在静态代码中展开） |
| GET | V2 `/check_token` [A] | 校验 token 是否过期 | 无 | 后端已实现：有有效 token 返回 `code 0`，无 token 返回 `code 3010`；调用点未在本次验证中触发 |
| POST | V2 `/refresh_token` | 刷新 token | body `{refresh_token}`；头 `i-lang` | 要求 HTTP 200 且 `code===0`；`data.{token, refreshToken}` |
| POST | V2 `/user/verify_password` [A] | 修改密码前验原密码 | body `{password: md5}` | `code===0` |
| POST | V2 `/user/modify_password/{uid}` [A] | 修改密码 | path 为当前 `userInfo.uid`；body `{originPassword: md5, newPassword: md5}` | 返回值直接返回（调用点未再读字段） |
| POST | V2 `/user/forget_password` | 找回密码（邮箱分支） | body `{email, code}`（code 为邮箱验证码） | `code===0` 时 `data`；随后跳 `/reset-password/index.html?account=&code=` |
| POST | V2 `/user/reset_password` | 重置密码 | body `{password: md5, repeatPassword: md5, email?, code, phone_number?}`（email/phone 二选一，`trim()`） | `code===0` 时 `data` |
| POST | V2 `/get_code2?lang=<lang>` | 找回密码-发邮箱验证码 | query `lang`；body `{email, code, token?}`（code 为图形验证码文字；`token` 为图形验证码 token，仅当浏览器不支持 cookie 时传）；`withCredentials: true` | `code===0` 时 `data`；`code===3021` 时刷新图形验证码 |
| POST | V2 `/get_register_code2?lang=<lang>` | 注册-发邮箱验证码 | 同上 `{email, code, token?}`；`withCredentials: true` | 同上 |
| POST | V2 `/phone/send_code` | 发手机验证码 | body `{phone_number, type: "reset_password", code, token?}`；`withCredentials: true` | `code===0` 时 `data`；`code===3021` 时刷新图形验证码 |
| POST | V2 `/phone/verify_code` | 校验手机验证码（找回密码手机分支） | body `{phone_number, code}` | `code===0` 时 `data`；随后跳 reset-password 页 |
| POST | V2 `/inspce_code` | 验证码校验（名字疑似 `inspect_code` 拼错） | body 透传 | **2026-11-13 实测：注册页填完邮箱验证码点下一步时调用**（两次），后端按固定验证码校验（错返回 4001） |
| GET | V2 `/verify/get_token_img` | 取图形验证码图片 | 无 | **2026-11-14（Phase 2 M1）：真实图形验证码。** 后端生成 4 位随机数字，用纯 Node 手写 PNG（120×40，`src/captcha.js`），存入 `captchas` 表（token/code/created_at/used，5 分钟一次有效）；返回 `envelope({img, url, src, token})`，三者均为 `/v2/verify/get_img?token=<token>`；**code 永不返回**（回归驱动从 SQLite 读码）。`get_code2` / `get_register_code2` / `phone/send_code` / `get_email_bind_code` 校验图形码（body.token 优先，否则 `captcha_token` cookie）：错/过期/已用 → `3021` |
| GET | V2 `/verify/get_img?t=<ts>` | 图形验证码原图（`<img>` src） | query `token` 或 `captcha_token` cookie；无 token 则新发一个 | **返回真实 PNG 字节**，不是 JSON（返回 JSON 会被浏览器 ORB 拦掉）；`t` 为时间戳防缓存；每次加载给已有 token 换一个新码（refresh 语义）；`Cache-Control: no-store` + `Set-Cookie: captcha_token=…; HttpOnly; SameSite=None; Secure` |
| GET | V2 `/phone/area_list` | 区号列表 | 无 | `code===0` 时 `data` |
| POST | V2 `/get_email_bind_code` [A] | 绑定邮箱-发验证码 | body 透传；`withCredentials: true` | `code===0` 时 `data` |
| POST | V2 `/bind/email` [A] | 绑定邮箱 | body 透传 | `code===0` 时 `data` |
| POST | V2 `/bind/phone` [A] | 绑定手机 | body 透传 | `code===0` 时 `data` |
| POST | V2 `/unbind/email` [A] | 解绑邮箱 | body `{}` | `code===0` 时 `data` |
| POST | V2 `/unbind/phone` [A] | 解绑手机 | body `{}` | `code===0` 时 `data` |
| POST | V2 `/bind/{type}` [A] | 绑定第三方账号 | body `{access_code}` | `code===0` 时 `data` |
| POST | V2 `/unbind/{type}` [A] | 解绑第三方账号 | body `{}` | `code===0` 时 `data` |
| POST | V2 `/user/delete/{uid}` [A] | 注销账号 | path 为当前 `userInfo.uid`；body `{}` | 返回值直接返回 |
| — | V2 `/login/{google,facebook,qq,weibo,wechat}` | 第三方登录页（非 API，浏览器弹窗打开） | 弹窗 URL = `{V2}/login/<渠道>` | 页面每 300ms 收 `postMessage({from:"origin_login"})`，等页面回 postMessage `{key:"login", ...登录数据}`；qq/wechat 走 `/user/login_uid`，其余直接 `setUserData(t)` + `setToken(t)` + `setRefreshToken(t.refreshToken)` |

注 1：注册接口的响应形状未在注册页代码里逐字段确认；登录流程对 `data.user/token/refreshToken` 的处理见 `14.js`（`login()`：`loginEmailSuccess(i.data.user)`、`setToken(i.data)`、`setRefreshToken(i.data.refreshToken)`），注册大概率同款信封，mock 时按同款实现即可。

### 3.2 用户资料（核心）

| 方法 | 路径 | 用途 | 请求字段 | 响应中被使用的字段 |
|---|---|---|---|---|
| GET | V2 `/user/get_user_profile` [A][P] | 拉用户资料 | 无 | `code===0` 时客户端 `UserStore.getUserProfile`（`14.js:2781-2793`）会用 `data` 覆盖写入 `userInfo` 的 `name, gender, avatar, auto-backup, wp-color-update, backup-version-v2, email, phone_number, third_account, renderAI`。后端返回完整安全资料（含 `uid`、不包含 `secret`/`password`）：`auto-backup` 为当前自动备份条数（空时严格为 `0`，触发首次自动备份），`backup-version-v2: 1`（防误触发 V1 恢复），`wp-color-update: 0`，`third_account` 为 `[{platform, nick_name}]` 数组 |
| POST | V2 `/user/update_profile/{uid}` [A] | 改资料 | path 为当前 `userInfo.uid`；body = 资料字段对象（透传，调用点传入 `{name, gender, avatar}` 一类字段） | 客户端 `UserStore.modifyProfile`（`14.js:2767-2774`）解构 `data.user.{name, gender, avatar}` 并写入 `userInfo`。后端返回 `data: { ...safeProfile, user: safeProfile }`（同时保留顶层安全字段以兼容旧调用方，均不含 `secret`/`password`） |
| POST | V2 `/upload/avatar` [A] | 上传头像 | `FormData{file}`；头 `Content-Type: multipart/form-data` | `code===0` 即成功（否则弹"upload_avatar_failure"） |
| GET | V2 `/get_concat_info` | 联系/修复信息 | 无 | `code===0` 时 `data`（原样返回给调用点；serviceworker 会缓存 1 小时）。**2026-11-14（Phase 2 M3）：返回 `config.json` 里 `contact` 配置的 `{email, qq, wechat}`，默认全为空（未配置联系方式，不编造假地址）** |

`userInfo` 在代码里被实际读到的字段（`14.js` 统计）：`uid`、`secret`（仅来自登录/注册，不由资料接口返回）、`email`、`phone_number`、`name`、`gender`、`avatar`、`third_account`（数组）、`renderAI`，以及同步相关标记 `backup-version-v2`、`auto-backup`、`wp-color-update`（见 3.3）、`mobileuid`（错误上报过滤白名单里出现）。

### 3.3 同步（核心）：上传 / 下载 / 恢复

同步的是一份 JSON 文件，内容是 7 个本地 store 各自 `getBackupData()` 的结果，以 `backupFileKey` 为 key 组装：

| backupFileKey | 内容字段 |
|---|---|
| `note` | `list`、`checkedId` |
| `searcher` | `searchEngine` |
| `setting` | `setting` |
| `site` | `sites` |
| `todo` | `todoList` |
| `wallpaper` | `id`、`url`、`rawUrl`、`wpSource`、`wpSourceName`、`type`、`switchType`、`color`、`timeEnd`、`index`、`opacity`、`blur`、`cloudRecentUsed`、`cloudRecentUsedOrder`、`customColorItems`、`nextPage`、`totalPage`、`wpExt` |
| `weather` | `list`、`unit` |

证据：`14.js` 里的 `initAutoBackup("note",["list","checkedId"])`、`initAutoBackup("searcher",["searchEngine"])` 等 7 处调用；`getAllBackupData()` / `toSync()`。

| 方法 | 路径 | 用途 | 请求字段 | 响应中被使用的字段 |
|---|---|---|---|---|
| GET | V2 `/sync/list` [A][P] | 同步记录列表 | 无 | `code===0` 时 `meta.auto[]`、`meta.manual[]`，每项 `{_id, _platform}` → 客户端映射为 `{id: _id, time: fmtTime(Number(_id)), platform: _platform ?? "pc"}`；私有后端额外提供 `meta.missing[]` 与 `meta.store_revs`（`{ [storeKey]: "<recordId>" }`，无自动备份时为 `{}`） |
| GET | V2 `/sync/token` [A] | 取上传凭证（自动备份） | query `{type: "auto", keys: "<fileKey 逗号列表>"}` | `code===0` 且 `data` 非空；`data[]` 每项 `{url, key, token, host}`；随后逐项 `POST FormData{token, key, file}` 到 `host`（OSS 直传，`multipart/form-data`，超时 180s），成功后 `localStorage.setItem("pre-sync-id", <timestamp>)`。**2026-11-14（Phase 2 M3）：token 是真实 HMAC 签名（`auth.js signUploadToken`），前缀 = 该条目的完整 key；上传端（`/oss-upload`）验签 + 验过期 + 验 key 以前缀开头，无效返回 HTTP 403** |
| GET | V2 `/sync/token` [A] | 取上传凭证（手动备份） | query `{type: "manual", keys: "data"}` | `data[0]` 的 `{token, url, timestamp, host}`；同样 FormData 直传到 `host`（同上，真实签名 token） |
| POST | V2 `/sync/done` [A] | 上传完成确认（自动） | body `{type: "auto", websocketkeys: <fileKey 列表>, keys: <同左>, record_time: <timestamp>, expected_revs?: {[storeKey]: "<recordIdOrEmpty>"}}`（可选乐观锁 CAS 映射；省略或非对象保持旧客户端兼容） | `code===0` 时 `meta[]`（同 `/sync/list` 的项结构，保持数组以兼容旧客户端）与 `data.store_revs`；若 `expected_revs` 与云端当前 `store_revs` 冲突则返回 HTTP 200 `{code: 4009, message: "sync conflict", data: {conflict_keys, store_revs}, meta}`，回滚事务并清理被拒上传目录 |
| POST | V2 `/sync/done` [A] | 上传完成确认（手动） | body `{type: "manual", keys: "data", record_time: <timestamp>}` | 同上 |
| GET | V2 `/sync/download_url` [A] | 取下载地址 | query `{id, type: "auto"/"manual", keys: "all"}` | `code===0` 时 `data[]` 每项 `{url, fileKey}`；随后逐项 `GET url + "&timestampid=" + (id==="latest" ? Date.now() : id)`（超时 180s）；manual 按 `fileKey` 合并成一个对象，auto 按 `fileKey` 分组；下载内容按 `backupFileKey` 分发给各 store 的 `mergeRemote()` |
| GET | V2 `/sync/recover_basic` [A] | 免费版 V1 数据恢复 | 无；`timeout: 200s` | `code===0` 时 `data`（整个 V1 数据包，结构未展开；随后 `useRemote(data)` 合并，再触发一次备份） |
| GET | INF `/user/recovery-pro` | Pro 版 V1 数据恢复 | query `{uid, secret}`（取自 `userInfo`）；`timeout: 200s`；**无 `_auth`**（靠 uid+secret 鉴权） | `success===true` 时 `data`（整个 V1 数据包；失败则抛错）；同样 `useRemote` 合并后触发备份 |

同步触发逻辑（`14.js` sync store，`getAutoLatest` / `autoRunGetAutoLatest` / `toSync`）：

- 启动后（登录态变化的 reaction 里 `setTimeout(..., 0)` 调 `getAutoLatest()`）：先 `GET /sync/list`；若无自动备份记录且 `userInfo["auto-backup"]` 为真且无 `userInfo["backup-version-v2"]` → 按有无 email 决定调 V1 恢复（有 email 调 `basic`，否则调 `pro`）；否则直接触发一次备份
- 若有自动备份且最新一条的 `id` 与本地 `syncId`、`waitMergeId`、`localStorage["pre-sync-id"]` 都不同 → 下载并合并（`getDetail(id, "auto")`）
- 本地 7 个 store 的字段变化会触发自动备份反应（`initAutoBackup`），经 `updateSyncPipe` 把变更写进 `store-sync` 的 `autoBackupPipe {data, timestamp, websocketKeys}`，再走 `/sync/token` → OSS 上传 → `/sync/done`
- 手动备份：收集 7 个 store 的全量数据 → `/sync/token?type=manual` → 上传 → `/sync/done`

私有后端对这套协议的实现要点（2026-11-22 修正，`backend/src/routes.js` “backup snapshots”，`scripts/test-sync.mjs`）：

- 客户端只在**没有任何自动备份记录**时上传全部 7 个 key，之后每次只上传 `websocketKeys` 里变化的 key；
  服务端每种类型只留 3 条记录。所以 `/sync/done` 必须把记录补成完整快照（未上传的 key 从最新快照继承），
  否则未变化的 key 会随旧记录被清理而从云端消失。`backups.keys_json` 记录快照里的全部 key，
  `backups.fresh_json` 记录当次真正上传的 key。
- 记录按提交顺序（行 id）排序，`meta[0]` 永远是刚提交的那条——客户端把它当作自己的 `syncId`。
- **持久变更历史与写/读分离版本（2026-12-30 Wave 4A / Wave 5）**：磁盘快照与 `backups` 表继续只保留最新 3 条（维持 UI 与磁盘占用不变），同时在 SQLite 维护三张元数据表（`deleteUser` 同步清理，旧库首次读/写/清理时自动回填）：
  - `sync_events`：每个 `(uid, type)` 保留最近 500 次提交的 `record_id`、`fresh_json` 与 `note_hash`（`note.list` 规范化 SHA-256，忽略 `checkedId`）。
  - `sync_store_revs`（写 CAS 版本，`store_revs`）：记录每个 store 最近一次实际上传提交的 `record_id`——**包含缺失 store 补回**，不包含结转 key；用于 `POST /v2/sync/done` 的 `expected_revs` 并发比对，防止老账号补回缺失模块时两个并发写入互相覆盖。
  - `sync_fresh_revs`（下载触发版本，`fresh_revs`）：仅在 key 属于 `fresh` 时更新（排除缺失 store 补回与结转 key），与 `sync_events.fresh_json` 语义完全一致；客户端用于 `staleStoreKeys` 决定是否拉取远端覆盖本地。
- `/sync/download_url?id=latest` 增加可选参数 `base`（客户端补丁 `patch_sync_base`：已完成首次同步的客户端传自己的 `syncId`）：
  - 若请求显式指定了 `keys` 子集（非空且不为 `all`），直接按 `keys` 返回目标 store，不被 `base` 过滤掉（便于客户端按 `fresh_revs`/`store_revs` 精准拉取落后 store）。
  - 若 `keys` 为 `all` 或省略且带 `base`：在 `sync_events`（回退 `backups`）中查找 `base`——即使 `base` 已超出 3 快照上限，只要仍在 500 次提交窗口内，仍只返回其后各条记录 `fresh_json` 的并集；`base` 已是最新记录时返回空数组 `[]`；仅当 `base` 缺失或不在窗口内时才回退返回完整快照。
- `id=<记录 id>` 返回该条记录的全部 key（“恢复到此节点”）。
- `/sync/list` 的 `meta` 包含 `missing`（云端没有任何副本的 key）、`store_revs`（写 CAS 映射）与 `fresh_revs`（下载触发映射，无备份时均为 `{}`）；`/sync/done` 保持 `meta` 为备份列表数组不变，并在 `data` 中返回 `{ store_revs, fresh_revs }`。
  客户端补丁 `patch_sync_store` 在完成首次同步后对 `missing` 中的 store 调 `restartAutoBackupReaction(true)` 重新入队上传；
  服务端在 `/sync/done` 里把“已有云端快照时此前没有副本的 key”记为非 fresh（首次全量备份的 key 均记为 fresh），所以带 `base` 的设备不会被补传覆盖、也不会推进 `fresh_revs`，但 `store_revs` 会记录该次写入以阻止并发补回覆盖。
- **快照结转严格完整性与存储错误区分（2026-12-30 Wave 5）**：`carryForward` 结转未上传模块时先尝试 `fs.linkSync`，失败回退 `fs.copyFileSync` 并校验目标文件存在；若任一模块结转失败，或 `statFileStrict` 遇到非 `ENOENT`/`ENOTDIR` 的 I/O/权限错误，立即在事务内中止提交（不写入 `backups`、不清理旧记录）、删除未完成的本次目录并返回 HTTP 500 `{ code: 5000, message: "backup snapshot incomplete" | "backup storage error", data: null }`，保证已有完整快照与历史记录不受损。
- **乐观并发控制 `expected_revs` 与旧扩展点击覆盖保护（2026-12-30 Wave 4A / Wave 5）**：`POST /v2/sync/done` 在 `type === "auto"` 时将冲突检查、结转与提交包裹在 SQLite `BEGIN IMMEDIATE` 原子事务中（兼容内部 `SAVEPOINT`）。
  - 若请求体提供合法对象 `expected_revs`（`""` 表示客户端认为云端尚无该 store 副本），仅对实际已上传的 `uploaded` 中出现在 `expected_revs` 自有属性的 store 逐一比对 `store_revs[k]`；存在 `cur && cur !== exp` 的 store 时全部记入 `conflict_keys`，回滚事务、删除本次被拒的上传目录 `sync/<uid>/auto/<record_time>`，并返回 HTTP 200 `{ code: 4009, message: "sync conflict", data: { conflict_keys, store_revs, fresh_revs }, meta }`。
  - 幂等重试：同一 `record_time` 若已提交（`findBackup` 命中），不判冲突、不重复写行、不删目录，直接返回 `code: 0`。
  - 旧客户端兼容与陈旧 `note` 点击防护：省略或传入非对象 `expected_revs` 时仍允许真正的旧版编辑；但当 `uploaded` 含 `note` 且云端已有 `note` 时，服务端对比 `note.list`（忽略 `checkedId`）的规范化哈希——若与最新快照不同且命中任意历史快照（保留备份文件或 `sync_events.note_hash`），判定为旧扩展 `checkedId` 点击触发的陈旧覆盖：仅含 `note` 时回滚并删目录返回 `4009`（`conflict_keys: ["note"]`），混有其他模块（如 `setting`）时丢弃陈旧 `note` 并保留云端最新 `note` 结转；若与最新快照完全一致则不轮换历史直接返回 `code: 0`。

### 3.4 壁纸与收藏（核心）

壁纸 URL 有一套客户端变换（`newtab/newtab.js` 壁纸模块的 `k()` 函数）：原始地址 `rawSrc` 派生出 `url = rawSrc + "?imageView2/2/w/<屏宽>/...interlace/1"`、`content/thumbnail`（小图变体）。**后端返回 `rawSrc` 即可，变换由客户端做；壁纸列表由 `assets/wallpapers/` 目录驱动（加文件即扩展列表），每项 `_id = "wp-" + md5(文件名).slice(0,12)`，`source = "local"`（2026-11-14 Phase 2 M5 去 mock 化）。**

| 方法 | 路径 | 用途 | 请求字段 | 响应中被使用的字段 |
|---|---|---|---|---|
| GET | V2 `/get_wallpaper_list` | 壁纸列表（分类浏览） | query `{client: "pc", ...params}`（`params` 由调用点透传，含 `source/type/page/order`；`order` 在客户端被改写：`"1"→"like"`、`"2"→"_id"`；**`page` 是 0-based**，首屏发 `page=0`，之后发 `data.nextPage`）；`_single: "getWallpaperListByType"` | `code===0` 时 `data.list[]`，每项取 `src.rawSrc`；客户端随后把 `data.list` 赋给 `data.data` 并置 `success=1`；响应还应含 `nextPage`/`totalPages`（客户端用 `nextPage` 续翻、`totalPages` 记总页数） |
| GET | V2 `/get_wallpapers_by_id` | 按 id 取壁纸 | query `{id}` | `code===0` 时 `data[]`，每项取 `src.rawSrc` |
| GET | V2 `/get_next_wallpaper` | 下一张壁纸（轮播/自动换） | query `{source, type: "library" 或 "userLibrary", _id?}`；`_single: "getNextWallpaper"`。`type=userLibrary` 时 `source` 是自建壁纸库的 id、`_id` 是当前条目 id（2026-11-23 补充；此前只记了 `library`，后端也不认 `userLibrary`） | `code===0` 时 `data.{_id, rawUrl}`：客户端由 `rawUrl` 派生缩略图和展示地址，`_id` 成为壁纸 id（壁纸库图片的 `_id` 就是条目 id）；拿到的 `_id` 与当前相同则认为库里只有一张，停止轮换 |
| GET | V2 `/get_bing_wallpaper` | 必应每日壁纸 | 无；`_single: "getBingWallpaper"` | `data.{src: {rawSrc}}`（注意：这里不判 `code`，直接取 `data`；出错时看 `t.error`）。**2026-11-14（Phase 2 M2）：真实必应每日图**——后端调 `HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN`，把当日图下载到 `assets/bing/bing-<startdate>.jpg`，返回本地 URL；按天缓存（kv `bing:today`），失败时回退到上一次缓存的必应图，再失败回退到本地壁纸 [0] |
| GET | BARE `/random-wallpaper` | 随机壁纸（点风车/换壁纸时触发） | query `{_: Date.now()}` | **`{success, data}` 信封**；`data[0].{src: {rawSrc}, _id, source}`（`source` 为 `"local"`，`_id` 为 `wp-` + md5，见上） |
| GET | BARE `/get-wallpaper` | 壁纸列表（另一入口） | query = 调用点透传对象；`_single: "getWallpapers"` | `data` 数组（无 `code` 信封，直接取 `data`），每项取 `src.rawSrc` |
| GET | BARE `/get-icons` | 图标搜索 | query `{lang, page, type, source, keyword, version}`（`version` 仅当本地 `l` 为真时传 `extVersion`）；`_single`、`_delay: 200` | **`{success, icons[]}` 信封**；`icons[]` 每项按 `source==="infinity"` 时特殊处理 `infinity://wallpaper` 等 URL |
| POST | V2 `/like_wallpaper` [A] | 点赞壁纸 | body `{id, state}` | `code===0` |
| POST | V2 `/collection_wallpaper` [A] | 收藏壁纸 | body `{id, state}` | `code===0` |
| GET | V2 `/get_liked_wallpaper` [A] | 已点赞列表 | 无 | `data` 是**壁纸 id 的数组**（直接成为 `wallpaperStore.liked`，之后用 `includes(id)` 判断；2026-11-23 更正，此前只写了"整包返回"，后端回的是壁纸对象） |
| GET | V2 `/get_collection_wallpaper` [A] | 已收藏列表 | 无 | 同上，成为 `wallpaperStore.cloudCollection`；"我的收藏"再按 id 分别查云端壁纸（`/get_wallpapers_by_id`）和壁纸库图片（`/get_user_wallpaper_library_items_by_id`）。id 可以是壁纸库条目 id（67 个字符） |
| POST | V2 `/create_wallpaper_library` [A] | 新建壁纸库 | body `{libraryName, libraryId, wallpapers}` | 整包返回 |
| GET | V2 `/get_user_wallpaper_library` [A] | 我的壁纸库 | 无 | 整包返回（另见 3.6：同一路径挂在 BARE 下带 `/v2` 前缀的版本只出现在 serviceworker 缓存路由里） |
| GET | V2 `/has_wallpaper_library` [A][P] | 是否已有该壁纸库 | query `{libraryId}` | `data === 1` 表示还在；其它任何值都会让客户端把"按该库轮换"的壁纸重置为默认（2026-11-23 更正，此前只写了"整包返回"） |
| GET | V2 `/get_user_wallpaper_library_items` | 库内壁纸 | query `{libraryId}`；**无 `_auth` 标记**（2026-11-23 更正，此前误标 `[A]`；官方服务器按库 id 匿名可读） | `data[]` 每项取 `url` 派生 `content/url/rawUrl`，其余字段原样保留并被用到：删图时读 `libraryId`、`id`、`key`（取扩展名）、`_id`；所以要返回建库/加图时提交的条目原样。客户端重组为 `{items, count}` |
| GET | V2 `/get_user_wallpaper_library_items_by_id` | 按条目 id 取库内壁纸 | query `{libraryItemsId}`（逗号分隔的条目 id）；**无 `_auth` 标记**（2026-11-23 更正，同上） | `data[]` → `{items, count}` |
| POST | V2 `/remove_wallpaper_library` [A] | 删除壁纸库 | body `{libraryId}` | 整包返回；同步对被删条目中归属当前账号的上传图片做引用安全回收（扫描其余壁纸库、头像、已提交备份以及磁盘上尚未 `/v2/sync/done` 确认的在途备份目录；若扫描遇权限/IO/符号链接/超大文件错误则 fail-closed 延后入 `pending_upload_deletes`；确认零引用才删并刷新配额缓存；删除遇暂时性 `unlink_error`/`stat_error`/`realpath_error` 时保留待重试记录，后续 `/v2/sync/done`、`/v2/sync/list` 与头像变更均会自动重试回收） |
| POST | V2 `/remove_wallpaper_library_item` [A] | 删除库内一项 | body `{libraryId, libraryItemId, ext}` | 整包返回；同上对被移除条目的归属上传文件做引用安全回收并刷新配额缓存 |
| POST | V2 `/add_images_to_library` [A] | 向库加图 | body `{libraryId, wallpapers}` | 整包返回 |
| POST | V2 `/rename_wallpaper_library` [A] | 库改名 | body `{libraryId, libraryName}` | 整包返回 |
| GET | V2 `/get_custom_color` [A] | 自定义配色列表 | 无 | `code===0` 时整包返回 |
| POST | V2 `/add_custom_color` [A] | 加配色 | body `{...配色字段, newVer: true}` | `code===0` |
| POST | V2 `/set_custom_color_items` [A] | 设置配色项 | body 透传（配色对象） | `code===0` |
| POST | V2 `/remove_custom_color` [A] | 删除配色 | body `{id, newVer: true}` | `code===0` |
| POST | V2 `/upload_wallpaper` | 上传壁纸（投稿） | `FormData`（multipart）；**无 `_auth` 标记** | `code===0` 时 `data` |

### 3.5 文件上传（OSS 中转：图标走通用桶，笔记图片 / 自定义壁纸库走公开/私有桶）

> 2026-11-23 更正：`/upload/token` 在官方包里**没有** `_auth` 标记，此前这里误标成了 `[A]`，私有后端也因此要求登录。
> 官方服务器匿名即可取到三种图标类型（`custom-icon`、`search-engine-custom`、`search-engnie-add`）的凭证。
> 标记的含义、后果和完整的对照见 [`login-audit.md`](login-audit.md)；机器核对用 `node scripts/audit-auth.mjs`。
>
> 私有后端 0.0.4 起：带会话的请求拿到写入本账号目录的凭证；不带会话的请求只对 `custom-icon` 等三种图标类型、
> 且（部署时）只对带本服务器扩展标识（请求头 `x-extension-key`）的请求发凭证，写入共用空间的随机目录。
> 本项目的客户端补丁让已登录时带会话、未登录的扩展带标识（见 login-audit.md 2.1）。
>
> 2026-12-05 补充：上传返回的 `key` 有一个调用方会拆开读。笔记编辑器先把图片插进笔记、上传，再用
> `key.split("/")[2]` 当文件名去找刚插入的那张图（可见官方返回的 key 第三段是文件名；前两段是什么没有实测）。
> 0.0.3 起文件存在 `uploads/<type>/<uid>/<文件名>`，返回存储 key 时第三段是账号 ID：编辑器找不到图，把它从笔记里
> 删掉并提示“图片上传失败”，而文件已经存下。所以笔记图片返回的 `key` 不含 `uploads/` 这一层（`url` 不变）。
> 其它调用方不拆 key：图标表单只用 `url`，壁纸库把 `key` 原样存进条目。见 login-audit.md 第 8 节。

| 方法 | 路径 | 用途 | 请求字段 | 响应中被使用的字段 |
|---|---|---|---|---|
| GET | V2 `/upload/token` | 取 OSS 上传凭证（通用桶，图标用） | query `{type: <桶名>}`；**无 `_auth` 标记** | `code===0` 且 `data.token` 存在；`data.{token, prefix, host, expires}`。**2026-11-14（Phase 2 M3）：token 是真实 HMAC 签名（`auth.js signUploadToken`），前缀 `uploads/<type>/`；上传端验签 + 验过期 + 验 key 以前缀开头，无效返回 HTTP 403** |
| GET | V2 `/upload/public_private_token` [A] | 取 OSS 上传凭证（公开/私有桶） | query `{type}`；仅当 `type` 为 `infinity-notes-img` 或 `custom-wallpaper-library` 时走这个接口 | 同上（真实签名 token，前缀 `uploads/<type>/`） |
| POST | `{data.host}` | 上传文件到 OSS | `FormData{token, key: <prefix + 文件名>, file}` | 返回 `{key, url}`；笔记编辑器读 `key` 的第三段当文件名（见上，笔记图片的 `key` 为 `infinity-notes-img/<uid>/<文件名>`），其余类型返回存储 key；**token 无效/过期/前缀不匹配时返回 HTTP 403 `{code: 4001, message: "invalid or expired upload token"}`**（客户端 HTTP 层会把非 2xx 当作上传失败） |
| POST | V2 `/upload/discard` [A] | 释放已取消/未引用的本账号上传文件（如取消的笔记插图） | JSON `{ key?, url?, keys?, urls? }`（支持短笔记 key `infinity-notes-img/<uid>/...`、规范 key 或 `/files/...` / 完整 URL） | `code===0` 时 `data: { unlinked, kept, deferred }`。严格校验归属 `uploads/<type>/<uid>/` 或 `wallpapers/<uid>/`（拒绝 `_anon`、`avatars/`、`sync/`、跨用户、符号链接），并对壁纸库、头像及已提交/进行中快照做 fail-closed 三方引用扫描：无引用则立即删文件并清空 `usageCache` 释放配额；仍被备份引用或扫描遇错时入 `pending_upload_deletes` 延迟回收 |

凭证客户端缓存：`expires` 秒后减 600 秒作为本地过期时间（`endTime = Date.now() + 1000 * (expires - 600)`），过期前复用。

### 3.6 次要接口

| 方法 | 路径 | 用途 | 请求字段 | 响应中被使用的字段 |
|---|---|---|---|---|
| GET | WEA `/city/locate` | 按 IP 定位城市 | query `{lang}`；`timeout: 10s` | 直接读 `t.city`（无信封）；`city` 对象需含 `{cid, city, name, country}`（渲染用 `city`，兼容 `name`）；失败返回 `{error}`。**2026-11-14（Phase 2 M2）：返回 `config.json` 里 `weather.defaultCity` 配置的默认城市（北京 101010100），不是 IP 定位**——服务只监听 loopback，没有真实客户端 IP 可定位，配置里已注明这一点 |
| GET | WEA `/weather/forecast` | 天气预报 | query `{lang, cid}`；`timeout: 10s` | 直接读 `.forecast`（无信封），**`forecast` 含 `{ cid, items }`**（`forecast.cid` 为归一化城市编号，旧缓存读取时自动回填）；`forecast.items[]` 每项含 `time, conditionCode, tmpMax, tmpMin, windScale, humidity, pressure`（camelCase，客户端用 `conditionCode` 映射本地天气图标），同时保留 `date/cond_txt_*/tmp_max/tmp_min/cond_code_*/wind_dir/wind_sc` 兼容字段。Open-Meteo 查询使用 `timezone=auto` 按目标城市当地日界划分 7 天预报；入缓存前严格校验 `daily.time` 为有效 `YYYY-MM-DD` 日期且 5 个数值数组长度 `>= time.length`、逐项为有限数字（允许真实 `0`/`0°C`，拒绝 `null`/`undefined`/`NaN`/空数组且绝不写入缓存）；kv 缓存 30 分钟并附带 `stale`/`updatedAt`/`source`（及可选 `timezone`）；上游失败或返回无效数据时优先回退最近一次有效缓存（返回 HTTP 200 且 `stale: true, source: "cache"`，保留原始 `updatedAt`）；无有效缓存时返回 HTTP 503 `{forecast: null, unavailable: true, error: "weather_unavailable", message: "暂时无法获取天气", source: "none"}` |
| GET | WEA `/city/list` | 城市搜索 | query `{lang, searchkey}`；`timeout: 10s` | 返回 `{status: 200, cities: [{cid: "geo:<lat>,<lon>", city, name, country}]}`（客户端读 `status`/`cities`，渲染用 `city`；`name` 兼容）。**2026-11-14（Phase 2 M2）：真实 Open-Meteo geocoding**（`name=searchkey, count=8, language=zh`）；`searchkey` 为空时返回 8 个已知城市（registry cids） |
| GET | V2 `/search/list-tn` | 搜索引擎列表 | query `{lang, platform, platformVersion, edition: "pro", maybe360, version}`（`version` 传缓存的版本号，无缓存时传 `Date.now()`；生产环境节流 10 分钟，测试 1 分钟） | `code===0` 时 `data[]` 逐项映射：`{name, uuid: seId, logo, desc, types, highlight?...}`；`meta.version` 存为本地版本号；客户端另算 `hash = MD5(JSON)` 与本地 `listHash` 比较决定是否更新 |
| GET | V2 `/icon/title` | 取网页标题（加图标时） | query `{url}`；`_single`、`_delay: 0`、`timeout: 3s` | `code===0` 时 `data.title`。**2026-11-14（Phase 2 M3）：真实抓取**——3 秒超时跟随重定向、最多 1MB、解析 `<title>`（支持 charset 检测），失败回退到 hostname；SSRF 防护：只允许 http/https，且主机解析后必须是公网 IP（拒绝 loopback/私有/链路本地），kv 缓存 7 天 |
| GET | V2 `/icon/get_icon_urls` | 取网站图标地址 | query `{host}` | `code===0` 时 `data[].url`。**2026-11-14（Phase 2 M3）：真实抓取**——取 `https://<host>/` 解析 `<link rel="icon">`/apple-touch-icon（相对地址解析为绝对），无则确认 `https://<host>/favicon.ico` 存在；失败回退到本地图标池；SSRF 防护与缓存同上 |
| GET | V2 `/icon/get_logo_list` | 取网站 logo | query `{host, limit: 2}`；`_single`、`_delay: 100` | `code===0` 时 `data[].src`。同上（真实抓取，最多 `limit` 条，失败回退到池） |
| GET | V2 `/notification/list` | 通知列表 | query `{platform, runtimePlatform, platformVersion}`；10 分钟节流 | `code===0` 时 `data.list[]`（2026-11-13 实测修正：`retrieveList` 里 `updateNotifications(t.list)`，`data` 是 `{list}` 对象不是数组；返回 `[]` 会导致 `undefined.map` 抛错）。**2026-11-14（Phase 2 M3）：返回 `notifications` 表的真实行**，每项 `{id, title, richtext, expand, time, url}`（卡片渲染 `title` + `richtext` HTML，`expand` 为真时自动展开）；默认无数据（空是诚实的），用 `backend/scripts/add-notification.mjs` 添加 |
| ~~POST~~ | ~~V2 `/collect`~~ | 前端报错上报（已移除） | ~~body `{type, user, stack, info, env}`~~ | **2026-11-16：遥测清理，客户端不再上报，后端路由已删除（返回 not implemented），不再写入 `error_reports`** |
| GET | 任意 URL | 埋点发送（`sendLog`） | URL 是 GA 统计地址（`ga.getPageviewUrl/getEventUrl` 生成）；`_proxy` + `_proxyIgnoreRes` | 不读响应 |
| GET | `https://suggestion.baidu.com` | 搜索建议 | query `{q}`（百度联想接口）；`_single`、`_delay: 200` | 返回数组，取 `[2]`（无则取 `[1]`）逐项拼 `{text}` |
| GET | BARE `/v2/get_ext_version` | 取扩展版本（供其它端） | — | **扩展 JS 内无调用点**；只出现在 `serviceworker.js` 的缓存路由里（缓存 1 小时） |
| GET | BARE `/v2/get_user_wallpaper_library` | 我的壁纸库（另一挂载） | — | 同上，只出现在 serviceworker 缓存路由里 |
| — | AI `/api/chat/list`、`/api/chat/recommended`、`/api/chat/assistant-list`、`/api/chat-pay/vip-group` | AI 聊天列表/推荐/助手/VIP 组 | — | 只出现在 `serviceworker.js` 缓存路由（缓存 10 分钟，`credentials: omit`）；调用点在 `chatai/` 分包内，未逐个展开 |
| POST | AI `chat-sub/check`、`chat-sub/cancel`、`chat-sub/resume`、`chat-sub/checkout`、`chat-sub/plan` [A] | AI 订阅查询/取消/恢复/结算/套餐 | body `{}`（check/cancel/resume）/`{planId}`（plan 相关） | `code===0` 时 `data` |

serviceworker 的缓存路由（`serviceworker.js` 末尾，Workbox 路由，按 pathname 匹配）：`/get_concat_info` 与 `/v2/get_ext_version`（缓存 1 小时）、`/v2/get_user_wallpaper_library`、`/get-wallpaper`、`/get-icons`、`/api/chat/*` 与 `/api/chat-pay/*`（缓存 10 分钟，最多 10 条）。本地模拟若要还原启动体验，这些路由的缓存语义可以忽略（直接返回新鲜数据即可）。

## 4. 登录态存储与过期处理

### 4.1 存在哪

用户 store（`14.js` / `6.js` 里的 userStore）的持久化键是 **`store-user`**，键名定义在存储键模块（`newtab/newtab.js` 约 17300 行：`t.storeUser="store-user"`；同批还有 `store-notes`、`store-search`、`store-setting`、`store-site`、`store-sync`、`store-todo`、`store-wallpaper`、`store-weather`、`store-bookmarks`、`store-gmail` 等）。

存储位置由配置常量 `.i` 决定：当前构建 `.i === true` → **localStorage**；否则 IndexedDB（localForage）。写入内容是 userStore 的订阅字段（`initSyncStore(m.l, ["userInfo","isLogin","token","refreshToken","wpColorUpdate"])`，`14.js` 约 79991 行）：

```json
// localStorage["store-user"]（JSON 字符串）
{
  "userInfo": {"uid": "...", "secret": "...", "email": "...", "phone_number": "...",
               "name": "...", "gender": "...", "avatar": "...",
               "third_account": [], "renderAI": false,
               "backup-version-v2": 1, "auto-backup": 0, "wp-color-update": 0},
  "isLogin": true,
  "token": "<JWT>",
  "refreshToken": "<refreshToken>",
  "wpColorUpdate": ...
}
```

- `token` / `refreshToken` 是顶层字段（`setToken(t){this.token=t.token; ...postIframeMessage({type: authToken, authToken: _.token})}`、`setRefreshToken(t){this.refreshToken=t}`，`14.js` 约 76505 行；`setToken` 还会向 iframe 广播新 token）
- 其它本地键（同步相关）：IndexedDB `store-sync`（同步 store，含 `autoBackupPipe {data, timestamp, websocketKeys}`、`isOpenSync` 等）；`localStorage["pre-sync-id"]`（上次上传成功的时间戳）、`localStorage["lock-auto-recover"]`（防重入锁 3 秒）、`localStorage["restoring"]="1"`（恢复中标记）；`chrome.storage.local` 里只有少量杂项（`onInstalled`、`error-data`、`infinity-wallpaper`、`infinity-bing-wallpaper-md5`），**登录态不在 `chrome.storage` 里**
- 一个分支：请求封装在取 token 时，若某条件（`c.a`，模块 50 的标志，疑似 360/网页版分支）为真，会直接读 `localStorage` 而不是走 userStore；扩展主流程走 userStore

### 4.2 过期处理

- `token` 是 JWT：`parseJwt` 解出 `exp`；发请求前若 `now > exp - 60`（秒）就先刷新
- 刷新失败且无 `refreshToken` → 抛 `Error("no refreshtoken")`，并调 `setOutdated()`：`isExpired=true`、`isLogin=false`（`14.js`）
- 刷新接口返回非 200、或 `code` 非 0 且非 3010/3012 → 抛错；code 为 3010/3012 时同样 `setOutdated()`
- UI 侧：`isExpired` 变化会触发重新登录弹窗（`toggleReLogin` / `firstSync` 反应里 `isLogin ? getUserProfile() : closeProfileModal()`）
- 登出：`clearToken(){this.token=""; this.refreshToken=""}`，并清本地各 store（`deleteForLogout`，带 `keepWithLogout` 的书签/Gmail store 除外）

## 5. 新标签页启动时序与本地模拟优先级

### 5.1 启动时序（按代码执行顺序）

1. **预渲染（零网络）**：入口模块（`newtab/newtab.js` 最后一个模块）先读本地 store（壁纸 store `o.n.read()`、图标等），把**缓存的壁纸**（`local`/`bing`/`cloud`/`color`/`userLibraryAuto`/`cloudAuto`/`default` 七种类型分别处理）画出来；`h()`（壁纸）与 `D()`（图标）并行执行。壁纸 URL 本地失效时才回退到默认图（`u()`）。**所以首屏不需要任何服务端请求。**
2. **chunk 加载 + store 水合**：加载 chunk 0/1/2/3/14（`n.e(0),n.e(1),n.e(2),n.e(3),n.e(14)`）后执行 level1/level2 初始化；各 store 从本地（localStorage/IndexedDB）恢复后触发 `firstSync` 反应：
   - **搜索引擎**：`firstSync && getEnginesList()` → `GET /search/list-tn`（**每次启动都发**，带 `version` 参数做增量；生产节流 10 分钟）
   - **用户（仅已登录）**：`firstSync` 反应里 `isLogin ? (closeModal(), toggleReLogin(), userProfilePromise = getUserProfile())` → `GET /user/get_user_profile`（`_proxy`）
   - **同步（仅已登录或开启同步时）**：reaction 里调 `autoRunGetAutoLatest()`（`setTimeout(..., 0)`）→ `GET /sync/list`（`_proxy`）→ 按 3.3 的逻辑决定下载最新备份 / V1 迁移 / 触发备份；下载走 `GET /sync/download_url` + 直链 GET
   - **天气**：按已保存城市逐个 `GET weatheroffer /weather/forecast`（`getWeatherByCid`，在同步合并与天气 store 初始化时触发）；`GET /city/locate` 只在用户主动添加城市时触发，不在启动序列里
   - **通知**：通知铃铛组件首绘后 `requestIdleCallback(() => retrieveList())` → `GET /notification/list`（10 分钟节流）
   - **壁纸**：启动不发请求；只有用户点"换壁纸/风车"才调 `GET /random-wallpaper`，或壁纸 `switchType==="when-newtab"` / 已过期时调 `GET /get_next_wallpaper`；`get_bing_wallpaper` / `get_wallpaper_list` 只在壁纸面板打开或切换来源时调
3. **登录态相关**：未登录时 `_auth` 接口根本不会发（封装层无 token 直接抛错），页面靠本地缓存 + 匿名接口渲染。

### 5.2 本地模拟必须先实现的接口（按优先级）

| 优先级 | 接口 | 原因 |
|---|---|---|
| P0 | `GET /search/list-tn` | 每次启动都发；返回空或错都会影响搜索框（但有本地缓存兜底：`hash` 不变时不更新） |
| P0 | `POST /user/login`、`POST /user/register` | 登录/注册主流程；返回 `{code:0, data:{user, token, refreshToken}}` |
| P0 | `POST /refresh_token` | token 快过期或 3010 时自动调；没有它登录态撑不过一次过期 |
| P0 | `GET /user/get_user_profile` | 已登录启动时必发（`_proxy`）；返回 `{code:0, data:{uid, name, gender, avatar, email, phone_number, third_account, renderAI, "auto-backup", "wp-color-update", "backup-version-v2"}}`（不含 `secret`/`password`） |
| P0 | `GET /sync/list`、`GET /sync/download_url` + 文件直链 GET | 已登录启动时必发（`_proxy`）；`download_url` 返回的 `url` 必须能 GET 到备份 JSON（可先返回空列表让流程走"触发备份"分支） |
| P1 | `GET /sync/token` + `POST /sync/done` | 备份上传闭环；没有它自动备份会失败（但页面仍可用） |
| P1 | `GET /get_wallpaper_list`、`GET /random-wallpaper`、`GET /get_bing_wallpaper`、`GET /get_next_wallpaper` | 壁纸面板与换壁纸；首屏不依赖 |
| P1 | `POST /user/forget_password`、`POST /user/reset_password`、`POST /get_code2`、`POST /get_register_code2`、`POST /phone/send_code`、`POST /phone/verify_code`、`GET /verify/get_token_img`、`GET /phone/area_list` | 找回/注册验证码全流程（验证码内容可固定写死，如 `123456`） |
| P1 | `POST /user/modify_password/{uid}`、`POST /user/verify_password` | 改密码 |
| P2 | `GET /weather/forecast`、`GET /city/locate`、`GET /city/list`（私有后端 → Open-Meteo） | 天气挂件；无响应时挂件显示本地缓存 |
| P2 | `GET /icon/title`、`/icon/get_icon_urls`、`/icon/get_logo_list` | 加书签/图标时按需触发 |
| P2 | `GET /notification/list` | 通知铃铛，节流 10 分钟 |
| P2 | `GET /upload/token`、`/upload/public_private_token` + OSS 直传 | 笔记图片/自定义壁纸上传；**2026-11-14（Phase 2 M3）：真实 HMAC 签名 token**（前缀 `uploads/<type>/`），上传端验签 + 验过期 + 验前缀，无效返回 HTTP 403；`host` 指向本服务自己的上传地址并返回 `{key, url}` |
| P2 | `GET /get_user_wallpaper_library`、`/get_liked_wallpaper`、`/get_collection_wallpaper` 等壁纸库接口 | 我的壁纸库/收藏页 |
| P2 | `GET /user/recovery-pro`（INF）、`GET /sync/recover_basic` | 仅 V1 老用户首次迁移时触发 |
| P3 | chatai 的 `/api/chat/*`、`chat-sub/*` | AI 聊天分包，不影响新标签页主流程 |

**mock 响应的通用规则**：v2 接口一律包 `{code: 0, message: "ok", data: ..., meta?: ...}`；`code` 非 0 时客户端按失败处理；`3010` 会触发刷新重试，mock 的 token 校验失败时应返回 `code: 3010` 而不是 HTTP 401（客户端不认 HTTP 状态码，只认 `code`，刷新接口本身还要求 HTTP 200）。`token` 用真 JWT（`exp` 字段要留够时间）或任意字符串均可——只有刷新逻辑会 `parseJwt` 解 `exp`，若 `exp` 缺失/解析失败，`n.exp - 60` 为 `NaN`，比较为 false，不会误触发刷新（但建议 mock 直接发 `exp` 很久以后的 JWT）。

## 6. 未确认事项与注意事项

1. **注册响应**：`POST /user/register` 的 `data` 字段已于 2026-11-13 用真实注册页实测：返回与登录同款信封 `{user, token, refreshToken}`，注册后自动跳到设置昵称页并立即调 `/user/user_hash`。
2. **`/user/forget_password` 与 `/inspce_code`**：前者 body 在找回页邮箱分支确认为 `{email, code}`；后者调用点未定位，用途未确认。
3. **`/verify/get_token_img` 的 `data`**：内含图形验证码图片与 token，字段名未展开（mock 时返回 `{img: <base64 或 URL>, token: <串>}` 即可，调用点只取 `data` 整体）。
4. **第三方登录回传数据**：弹窗页 postMessage 回来的对象字段未在扩展内定义（由 `inftab.com` 的登录页构造）；qq/wechat 走 `/user/login_uid` 时 body 就是该对象整体，mock 该流程需配合一个本地登录页回传 `{token, refreshToken, ...}`。
5. **~~`v1_basic_login`、`/user/user_hash`、`/check_token` 无调用点~~（已修正 2026-11-13）**：`user_hash` 在注册成功后被调用；三者后端均已实现。
6. **`/get_wallpaper_list` 的完整 query**：除 `client:"pc"` 外其余参数由调用点透传，常见为 `source/type/page/order/keyword`，未逐个确认。
7. **`getIcons` / `get-wallpaper`（BARE）的完整响应**：`icons[]` 与壁纸 `data[]` 的全部字段未逐个枚举，mock 时按客户端实际读取的字段给即可（图标取 `url/name/source`，壁纸取 `src.rawSrc`）。
8. **chatai（AI 聊天）已删除**：用户 2026-11-13 决定不需要，`chatai/` 已从还原版扩展删除，相关入口已失效，后端无 AI 路由；本条原调查内容作废。
9. **图片 CDN 不走 API**：壁纸原图、图标、`infinityicon` 与 `infinitypro-img` 均为静态文件地址，mock 时可直接返回占位图 URL 或代理原站。
10. **密码是 MD5（无盐）**：mock 校验登录时，应把用户输入的密码算 MD5 后再比对；注册时直接存 MD5 值即可。
11. **不要把 `test690` 当运行时开关**：它是编译期常量选出的另一套域名；本地模拟应在 mock 侧直接接管生产域名（改 hosts 或扩展内常量重定向），而不是指望扩展自己切过去。
12. **22.js–26.js 是多语言分包**：与 `newtab.js`/`popup.js` 里的 API 模块内容重复，只是语言包不同；改接口行为只需认准 `newtab/newtab.js` 里的那份实现。
