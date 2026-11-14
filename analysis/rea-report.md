# Infinity Pro Tab v11.0.41 静态分析报告（REA + grep 交叉验证）

> 分析对象：`/home/hatch/workspace/infinity-pro-tab/original/wemark`（CRX 解包，335 个文件，13 MB）
> 工具：REA 6.9.0 `analyze-javascript-application`（完整结果见 `rea-analysis.json`），辅以 grep / 字符串特征分析
> 日期：2026-11-13
> 注意：本报告只做静态分析，不修改 `original/` 下任何文件。

## 1. 入口清单

### 1.1 Manifest（MV3）

| 项 | 值 |
|---|---|
| 版本 | 11.0.41（构建号 1783058950124） |
| Service Worker | `serviceworker.js` |
| 新标签页覆盖 | `newtab/index.html` |
| 弹窗 | `popup/index.html`（380×480，添加图标） |
| 权限 | activeTab、storage、unlimitedStorage、offscreen、background、search |
| 可选权限 | notifications、bookmarks、topSites、history、favicon、management |
| 可选 host | google.com、suggestion.baidu.com、mail.google.com、`<all_urls>` |
| CSP | `script-src 'self'`（扩展页不允许远程脚本） |
| 最低 Chrome | 88 |

### 1.2 九个 HTML 页及其 JS 入口

| 页面 | HTML | JS 入口 | 入口模块号 | 说明 |
|---|---|---|---|---|
| 新标签页 | `newtab/index.html` | `/newtab/newtab.js`（435 KB） | 598 | 主界面，全部小部件的宿主 |
| 弹窗 | `popup/index.html` | `/popup/popup.js`（647 KB） | 600 | 工具栏弹窗：添加图标 |
| Service Worker | —（manifest 指定） | `serviceworker.js`（335 KB） | 245 | MV3 后台：消息中枢、通知、卸载页、offscreen 编排 |
| 旧版 background | —（manifest 未引用） | `background.js`（289 KB） | 599 | 与 serviceworker.js 几乎完全相同的 MV2 时代副本，见 §5 |
| 账号：设置 | `user-setting/index.html` | `/user-setting/user-setting.js`（21 KB） | 597 | 账号资料、头像、绑定 |
| 账号：注册 | `user-register/index.html` | `/user-register/user-register.js`（21 KB） | 596 | 邮箱/手机注册 + 验证码 |
| 账号：找回密码 | `find-password/index.html` | `/find-password/find-password.js`（21 KB） | 561 | 邮箱/手机找回 |
| 账号：重置密码 | `reset-password/index.html` | `/reset-password/reset-password.js`（21 KB） | 595 | 重置密码表单 |
| 账号：改密码 | `modify-password/index.html` | `/modify-password/modify-password.js`（21 KB） | 562 | 修改密码表单 |
| Offscreen 文档 | `off_screen/index.html` | `/off_screen/off_screen.js`（61 KB） | 593 | 给 SW 用的离屏页：localStorage 代理 + 音频播放 |
| AI 聊天 | `chatai/chat/index.html` | `../chat/chat-6f291589.js`（475 KB） | —（Vite 构建） | 独立的 Wetab AI 前端，见 §4.5 |
| 登录回调桥 | —（动态注入活动标签页） | `content_scripts.js`（1.4 KB） | 560 | OAuth 回调消息中继，见 §4.1 |

注：四个账号页的入口 JS 均为 21,176 字节，实为同一份壳；真正的页面逻辑在各自的共享核心 chunk 里（22–26.js，见 §2）。

### 1.3 框架判断

- 新标签页 UI 用 **lit-html + MobX + lit-mobx**（chunk 0/1/2），以 Web Components 形式注册（`customElements.define("bookmark-item" …)`、`newtab-main`、`side-*` 等），不是 Vue。
- `vendor/vue.min.js`、`color-picker.min.js`、`color-thief.min.js` 存在于包内，但没有任何 HTML 直接引用；仅在 chunk 文本中出现 `/vendor/color-thief.min.js` 字样，属遗留/按需资源。
- 构建器为 **webpack 4**（`webpackJsonp` + 数字 chunk），AI 聊天页是另一套 **Vite** 构建（哈希文件名、独立 CSS/字体资源）。

## 2. Chunk 功能对照表

### 2.1 共享基础 chunk（0–10）

| Chunk | 大小 | 功能 | 被谁加载 |
|---|---|---|---|
| 0.js | 33 KB | lit-html 模板引擎 | newtab、popup、账号页 |
| 1.js | 51 KB | MobX 状态管理 | newtab、popup、账号页 |
| 2.js | 19 KB | lit-mobx 绑定桥 | newtab、popup、账号页 |
| 3.js | 47 KB | infinito 自绘 UI 组件（button / switch / input-number，含 pwd-show/hide 图标） | newtab、账号页 |
| 4.js | 50 KB | axios（HTTP 客户端）+ localforage（IndexedDB 封装） | 账号页（newtab/popup 内联同款逻辑） |
| 5.js | 5.6 KB | **全局配置 + i18n**：API 基地址、版本、语言列表、CDN（§3） | 账号页、off_screen |
| 6.js | 51 KB | 应用核心：消息提示、待办 store（todoId/todoList）、`storageSync` / `tabs-sync` / `initSyncStore`、分析上报 | newtab、popup |
| 7.js | 97 KB | 搜索引擎配置（Google/Bing/Yahoo/Yandex/DuckDuckGo/搜狗等描述文案 + `user-library`） | popup |
| 8.js | 37 KB | MIME 类型表（mime-db） | popup |
| 9.js | 2.4 KB | **slave 通道**（模块 161）：页面 ↔ SW/background 的 MessageChannel 桥 | newtab、popup |
| 10.js | 378 B | `createWorkBox`：用 Workbox 注册 `/serviceworker.js` | popup |

### 2.2 账号页共享核心（22–26.js，近乎相同的五份拷贝）

五个文件都是约 377–440 KB 的完整 API 客户端 + 页面组件，差异只在各自的页面表单部分。它们都包含全部服务端接口字串（登录、同步、壁纸、上传、天气、图标等，见 §3.2）。

| Chunk | 大小 | 专属页面 | 独有标识字串 |
|---|---|---|---|
| 22.js | 440 KB | 用户设置（user-setting） | `SettingProfile`、`avatarInput`、`bg_color` |
| 23.js | 384 KB | 用户注册（user-register） | `UserRegister`、`email_code`、`confirm_password_2` |
| 24.js | 377 KB | 改密码（modify-password） | `ModifyPassword`、`modify_pwd`、`newPassword` |
| 25.js | 378 KB | 重置密码（reset-password） | `ResetPassword`、`originPasswordError`、`confirm_password` |
| 26.js | 380 KB | 找回密码（find-password） | `FindPassword`、`email_or_phone_number_tips`、`enter_verification_code_tips` |

### 2.3 新标签页功能 chunk（14.js 与侧栏）

| Chunk | 大小 | 功能 | 被谁加载 |
|---|---|---|---|
| 14.js | 1.1 MB | **新标签页主应用**：全部侧栏面板与小部件——`side-weather`、`side-todos`、`side-notes`、`side-history`、`side-bookmarks`、`side-extension`、`side-profile`、`side-setting`、`side-search`、`side-editicon`、`side-tutorial`、`side-user`、`newtab-main`、`newtab-icons` / `newtab-topsite` / `newtab-topbar` / `newtab-search`、笔记编辑器（`noteEditor`、`cryptonote`）、登录弹窗 | newtab |
| 27.js | 26 KB | core-js polyfill | 各入口 |
| 28.js | 16 KB | 存储抽象（idb / localStorage / chrome.storage.local 三路，模块 13） | background |
| 29.js | 43 KB | 书签管理（chrome.bookmarks） | —（无动态加载记录，见表下注） |
| 30.js | 6.9 KB | 应用内更新弹窗（`Imodal`、`tabs-reload`、`re_update`） | newtab |
| 31.js | 12 KB | 侧栏「扩展管理」（启用/禁用/卸载扩展与 Chrome 应用） | —（由 14.js 内联引用） |
| 32.js | 15 KB | 侧栏「历史记录」（chrome.history，`SideHistory`） | —（由 14.js 内联引用） |
| 33.js | 3 KB | slave 通道变体（模块 161，与 9.js 同模块不同 chunk） | newtab、popup、background |
| 34.js | 493 B | requestIdleCallback polyfill；Safari 下动态加载 41.js | newtab |
| 35.js | 3.2 KB | 侧栏插件注册表（`pluginStore`：side-weather/todos/notes/history/bookmarks/extension/profile/search/editicon/tutorial） | —（由 14.js 内联引用） |
| 36.js | 5 KB | 侧栏「Chrome 应用」（`ChromeApps`） | —（由 14.js 内联引用） |
| 37.js | 3.7 KB | 确认弹窗组件（`IConfirm`） | newtab、popup |
| 38.js | 301 B | 旧数据迁移探针：`checkOldLocalData`（infinity-settings / infinity-searchs / infinity-todos / infinity-notes / infinity-icons） | off_screen |
| 39.js | 6.9 KB | 浏览器探测 + 动画资源 + 网络错误/同步失败占位图 | off_screen |
| 40.js | 2.5 KB | **中央 store 注册表**：`LocalSync`、`syncTabsStore`、`pluginStore`、`userStore`、`settingStore`、`siteStore`、`searchStore`、`wallpaperStore`、`todoStore`、`noteStore`、`weatherStore`、`gmailStore`、`syncStore` | popup、off_screen |
| 41.js | 47 KB | Web Animations API polyfill | Safari 下由 34.js 加载 |
| 42.js | 5.3 KB | Workbox（Service Worker 工具库） | 由 10.js 加载 |

注：31/32/35/36 四个侧栏 chunk 在任何入口里都没有 `.e(N)` 动态加载记录，判定为由 14.js 静态引用或经由模块表内联；其功能归属以 chunk 内标识字串为准，可信度略低于动态加载证据。

## 3. 服务端接口

### 3.1 基地址（出自 5.js 全局配置，`a=true` 时走正式环境）

| 用途 | 正式地址 | 测试地址 |
|---|---|---|
| 主 API（v2） | `https://api.inftab.com/v2` | `https://api-infinitynewtab-com.test690.com/v2` |
| 主 API（v1） | `https://api.inftab.com` | `https://api-infinitynewtab-com.test690.com` |
| 另一 API 域 | `https://infinity-api.infinitynewtab.com` | — |
| 官网 | `https://inftab.com` | `https://test.inftab.com` |
| 图标 CDN | `https://infinityicon.infinitynewtab.com/assets` | — |
| 图片 CDN | `https://infinitypro-img.infinitynewtab.com` / `https://infinity-permanent.infinitynewtab.com` | — |
| 天气 | `https://weatheroffer.com/api/extfans` | — |
| 搜索建议 | `https://suggestion.baidu.com` | — |
| 隐私页 | `https://privacy.inftab.com/privacy` | — |
| 教程站 | `jiaocheng.inftab.com` | `qzeuoq1yf.hn-bkt.clouddn.com` |

### 3.2 接口路径（按功能分组，均出自 22–26.js / 14.js / newtab.js / popup.js 的静态字串）

**登录与账号**：`/user/login`、`/user/v1_basic_login`、`/user/login_uid`、`/user/register`、`/user/get_user_profile`、`/user/update_profile/`、`/user/verify_password`、`/user/modify_password/`、`/user/reset_password`、`/user/forget_password`、`/user/recovery-pro`、`/user/delete/`、`/refresh_token`、`/login/facebook`、`/login/google`、`/login/qq`、`/login/wechat`、`/login/weibo`、`/login_code/check`、`/login_code/mobile_code`、`/phone/send_code`、`/phone/verify_code`、`/phone/area_list`、`/bind/phone`、`/unbind/phone`、`/unbind/email`、`/get_email_bind_code`、`/verify/get_token_img`。

**同步**：`/sync/token`、`/sync/list`、`/sync/download_url`、`/sync/done`、`/sync/recover_basic`。

**壁纸**：`/get-wallpaper`、`/random-wallpaper`、`/get_wallpaper_list`、`/get_wallpapers_by_id`、`/get_bing_wallpaper`、`/get_next_wallpaper`、`/get_liked_wallpaper`、`/like_wallpaper`、`/collection_wallpaper`、`/get_collection_wallpaper`、`/upload_wallpaper`、`/get_user_wallpaper_library`、`/get_user_wallpaper_library_items`、`/get_user_wallpaper_library_items_by_id`、`/rename_wallpaper_library`、`/remove_wallpaper_library`、`/remove_wallpaper_library_item`、`/has_wallpaper_library`、`/create_wallpaper_library`。

**图标/书签**：`/get-icons`、`/icon/title`、`/icon/get_logo_list`、`/icon/get_icon_urls`。

**上传**：`/upload/token`、`/upload/public_private_token`、`/upload/avatar`。

**其他**：`/weather/forecast`、`/search/list-tn`、`/get_concat_info`、`/get_custom_color`、`/set_custom_color_items`、`/remove_custom_color`、`/inspce_code`。

### 3.3 AI 聊天（独立后端，与主站不同域）

`https://api.wetab.link/api/`、`https://chatpro.wetab.link/api/`、`https://api-infinity-ai.test690.com/api/`、`https://api-hitab-com.test690.com/api/`、`https://infinity-ai.haohuola.com/api/`、静态资源 `https://static.wetab.link`。

## 4. 模块依赖关系

### 4.1 运行时消息拓扑

```
newtab 页 (598) ──slave(9/33, 模块161)──┐
popup 页 (600) ──slave(9/33)───────────┤
账号页 (561/562/595/596/597) ──────────┼──► serviceworker.js (245) ──► off_screen 页 (593)
content_scripts.js (560, 注入活动页) ──┘        │  BG_GET/SET/REMOVE_LOCAL_STORAGE
                                                │  BG_PLAY_AUDIO / AUDIO_PLAYBACK
                                                └─► chrome.notifications / tabs / storage
```

- 页面与 SW 之间不直接调 chrome API 做跨页通信，走自研 slave 通道（MessageChannel + `ext_response` / `ext_send`），SW 再按 `BG_*` 协议把 localStorage 操作与音频播放转交给 offscreen 文档（MV3 下 SW 没有 DOM/localStorage/音频能力）。
- `chrome.runtime.onMessage`、`setUninstallURL`、通知点击、安装事件都在 SW（245）里。

### 4.2 登录流程

1. 14.js 的 `userStore`（`this.URL = config.y`，即 `api.inftab.com/v2`）管理 token / refreshToken / userInfo。
2. 第三方登录：`thirdPartyLogin(provider)` 按 facebook / google / qq / wechat / weibo 拼出 `URL + "/login/<provider>"`，弹窗打开 OAuth 页，轮询窗口关闭并监听 `postMessage({from:"origin_login"})`。
3. `content_scripts.js` 被注入活动标签页做回调中继：收到带 `key` 的 window 消息即 `chrome.runtime.sendMessage({key, data})`，页面卸载时发 `cancelLogin`。
4. 账号页（注册/找回/重置/改密）各自加载 5.js（配置 + i18n）→ 4.js（axios）→ 22–26.js（页面组件 + 完整 API 客户端）。

### 4.3 同步流程

- 本地：6.js（`initSyncStore`、`storageSync`、`tabs-sync`、`syncTabTime`）+ 40.js 的 `syncStore` / `LocalSync` + 28.js 的三路存储抽象（IndexedDB / localStorage / chrome.storage.local）。
- 服务端：`/sync/token` → `/sync/list` → `/sync/download_url` → `/sync/done`，异常恢复走 `/sync/recover_basic`。
- 待办与笔记的本地 store（`todoStore`、`noteStore`）在 6.js / 14.js；笔记含 `cryptonote`（加密笔记）字样。

### 4.4 壁纸 / 搜索 / 书签 / 天气 / Gmail

- 壁纸：14.js 主界面 + 22–26.js 的壁纸库接口；来源含 Bing 每日壁纸（`/get_bing_wallpaper`）、随机壁纸、用户上传（`/upload_wallpaper` 需上传 token）。
- 搜索：7.js 的搜索引擎配置 + `/search/list-tn`（搜索记录/联想）；建议走百度 suggestion。
- 书签：14.js 的 `newtab-icons` / `topbar-bookmarks` + 29.js（chrome.bookmarks）+ `/icon/*`（logo 拉取）；图标 CDN 为 infinityicon。
- 天气：`/weather/forecast`，上游 `weatheroffer.com`。
- Gmail：`gmailStore`（40.js 注册，14.js / 6.js 引用），跳转 `mail.google.com`。

### 4.5 AI 聊天（独立子系统）

- `chatai/chat/index.html` + `chat-6f291589.js`（Vite + Vue 3 风格，`chat-0ffb675f.css`、KaTeX 字体），与主 webpack 构建无任何模块共享。
- 后端是 wetab.link / infinity-ai 域名群，含测试域 test690，属另一套服务。

## 5. 发现与异常点

1. **background.js 是死代码**：manifest 的 background 只有 serviceworker.js；包内无任何 HTML/JS/JSON 引用 background.js。它与 serviceworker.js 的 chrome API 分布几乎一致（runtime/tabs/storage/notifications/offscreen），应为 MV2 时代的后台脚本残留。还原时**不应**把它当作入口。
2. **22–26.js 五份重复**：同一份 API 客户端被复制进五个账号页 chunk，改动接口时要五处同步；还原成源码时应抽成一份共享模块。
3. **配置里同时留有正式与测试域名**（inftab.com 与 test690.com），由布尔开关切换；本地模拟应默认走正式域名形态，只把 host 指向本地。
4. **14.js 是单体**：1.1 MB，几乎全部新标签页功能都在里面，没有再按功能拆 chunk；还原时可按侧栏面板（side-*）拆模块。
5. **i18n**：33 个 `_locales` 目录；5.js 的 i18n 模块会从 `/_locales/<lang>/messages.json?v=1727661706484` 拉取语言包并缓存到 localStorage（`current-language`），另有 chrome.i18n 兜底。
6. **vendor 目录疑似遗留**：vue.min.js 无任何页面引用；新标签页实际用 lit-html + MobX。

## 6. REA 分析结果

命令：`rea analyze-javascript-application /home/hatch/workspace/infinity-pro-tab/original/wemark --json`
结果文件：`rea-analysis.json`（118,517,419 字节，约 113 MB；进度日志 `rea-analysis.err`），exit 0，耗时约 6.4 分钟。
证据 ID：`ev_7fbbc72db720b3ef373c68502121ffb0cc1be63c2d5ef6c13e5cda090067937b`；整包 SHA-256：`ac0f439172faa12c496aa7bc0dceea633783ad8aafc4e222fa59efe92c97e082`；置信度 derived，来源 shipped-artifact。

### 6.1 规模统计

| 指标 | 数值 |
|---|---|
| 相关文件 | 103（全部 335 个文件中的 JS/HTML 相关项） |
| 已解析 JS 文件 | 58，解析失败 0，跳过 0 |
| 读取文本 | 9,369,355 字节 |
| 访问 AST 节点 | 2,069,958 |
| 发现（findings） | 1,887 |
| 模块数 | 377 |
| 应用图节点 / 边 | 533 / 643 |

### 6.2 应用图（JavaScriptApplicationGraph，覆盖状态 partial）

节点按类型：javascript-asset 58、javascript-module 301、unknown 80、storage 33、artifact 45、electron-renderer 9、endpoint 4、worker 3。

边按关系：imports 331、contains 219、persists_to 67、loads 12、maps_to 9、calls 4、exposes 1。

- **electron-renderer 9 个**：正好对应 9 个 HTML 页；`loads` 边证实每个页面加载自己的入口 JS（9 条），`maps_to` 边 9 条。
- **endpoint 4 个**：全部落在 14.js（2 个）与 25.js（2 个），但节点未保留 URL/路径属性，因此 REA 的端点清单不能替代 §3.2 的 grep 接口表。
- **worker 3 个**：全部落在 14.js（Web Worker 相关）。
- **storage 33 个**：与 28.js 的三路存储抽象、6.js 的同步 store、38.js 的旧键迁移一致。
- **imports 331 条**：模块间静态引用边，是 §4 依赖关系图的机器验证版。
- **Electron IPC 统计全为 0**：REA 的 IPC 模型面向 Electron，不适用于 Chrome 扩展的 `chrome.runtime` 消息；§4.1 的消息拓扑来自 grep，不来自 REA。

### 6.3 语义图（JavaScriptSemanticRelationGraph，覆盖状态 partial）

节点 59,810、关系 42,603、函数指纹 5,605、未知项 48,917。各 family 均为 partial，保留的关系数：data-flow 27,698、closure 9,200、call-flow 3,075、object-flow 2,510、promise-ownership 78、boundary 31、timer 9、event 2；child-process、configuration、request、resource-lifecycle 均为 0（该扩展无此类行为，符合预期）。

### 6.4 路由清单

路由 0 条、出现 0 次、未知 22 项。未知项的原因均为"导航目标不是支持的字面量"或"目标可能动态变化"——扩展内页面跳转多为拼接 URL（如登录弹窗、chrome.tabs.create），REA 的路由模型面向 Web 应用路由，故不适用；页面间跳转关系以 §1.2 与 §4.1 的 grep 证据为准。

### 6.5 预算截断（重要限制）

以下 18 个文件的语义图因子图超出父进程结果预算被丢弃，仅保留静态与模块事实：22.js、23.js、24.js、25.js、26.js、29.js、3.js、31.js、32.js、34.js、35.js、36.js、37.js、38.js、39.js、4.js、40.js、vendor/vue.min.js。也就是说，**账号页核心（22–26.js）与侧栏 chunk 的深层语义关系（调用流、数据流）在 REA 结果里是不完整的**，本报告对这部分的结论主要依赖 grep 特征分析，已在 §7 注明。

## 7. 限制与可信度说明

- **REA 结论以 `rea-analysis.json` 为准**；本报告的 chunk 归属主要来自 grep 特征字串与动态加载记录（`.e(N)`），属于静态证据，不是运行实测。
- **"支付/会员"类计数不可信**：初期关键词把 `pro` 按子串匹配，命中了 profile / product / provide 等无关词；本报告已剔除该类计数，付费相关结论未列入。
- **31/32/35/36 chunk 的加载关系是推断**：它们在入口文件中没有 `.e(N)` 记录，归属依据是 chunk 内标识字串与 14.js 的组件名对应；不能排除是经由 14.js 静态打包。
- **服务端行为无法从静态分析确认**：接口的请求方法、鉴权头、返回结构、同步冲突策略、token 刷新时机等，静态字串只能给出路径与调用点，须以本地模拟联调或抓包为准。
- **动态行为不可见**：`eval` / 动态 import 变量化、运行时按语言/平台分支加载的 chunk（如 Safari 才加载 41.js）、chrome.storage 里的实际数据，都不在静态分析范围内。
- **chatai 的 API 细节未展开**：只确认了域名群，未逐条拆解其接口路径。
