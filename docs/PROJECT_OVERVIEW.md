# 项目说明（Infinity Personal 扩展）

## 1. 项目定位

本仓库是 **Infinity New Tab Pro** 的私人化版本（已构建产物），核心能力包括：

* 新标签页 UI（图标站点、搜索、壁纸、天气、笔记、待办等）
* 用户账号登录与同步
* 扩展设置面板（popup）
* 多语言 i18n
* AI/Chat 组件（Infinity AI / Wetab）

> 入口配置见 `manifest.json`，MV3 扩展，`serviceworker.js` 作为后台服务。

## 2. 目录结构概览

* `manifest.json`：扩展清单，定义权限与入口。
* `newtab/`：新标签页 UI（`newtab/index.html` + `newtab/newtab.js`）。
* `popup/`：扩展弹窗（`popup/index.html` + `popup/popup.js`）。
* `user-register/`、`find-password/`、`modify-password/`、`user-setting/`：用户相关页面。
* `reset-password/`：仅包含 HTML，JS bundle **缺失**（`reset-password/reset-password.js` 不存在）。
* `background.js` / `serviceworker.js`：后台逻辑（MV3 service worker + 兼容入口）。
* `content_scripts.js`：内容脚本，用于登录/授权消息桥接。
* `off_screen/`：offscreen page 逻辑。
* `chatai/`：AI/聊天相关前端资源与 bundle。
* `_locales/`：多语言文案与隐私条款内容。

## 3. 主要页面与功能

| 页面 | 入口文件 | 功能说明 |
| --- | --- | --- |
| 新标签页 | `newtab/index.html`, `newtab/newtab.js` | 渲染搜索框、图标站点、壁纸、顶部书签、快捷访问、弹层模块（天气/笔记/待办/同步等）。 |
| 扩展弹窗 | `popup/index.html`, `popup/popup.js` | 扩展设置面板、登录状态、同步、隐私与功能开关。 |
| 用户注册 | `user-register/index.html`, `user-register/user-register.js` | 注册页面逻辑与表单交互。 |
| 找回密码 | `find-password/index.html`, `find-password/find-password.js` | 找回密码流程。 |
| 修改密码 | `modify-password/index.html`, `modify-password/modify-password.js` | 密码修改页面。 |
| 用户设置 | `user-setting/index.html`, `user-setting/user-setting.js` | 账号设置与绑定管理。 |
| 重置密码 | `reset-password/index.html` | HTML 引用了 `reset-password/reset-password.js`，但文件缺失。 |
| Offscreen | `off_screen/index.html`, `off_screen/off_screen.js` | 离屏页面，用于权限/跨域/后台处理等。 |

## 4. JavaScript 文件功能说明

> 说明：根目录大量 `*.js` 为 Webpack chunk，均为压缩产物。以下说明基于可见字符串与 URL 进行“近似归类”。

### 4.1 入口与后台脚本

| 文件 | 功能说明 |
| --- | --- |
| `serviceworker.js` | MV3 后台 Service Worker，含 Workbox 缓存策略与 API 请求缓存，覆盖 `/get_concat_info`、`/v2/get_ext_version`、`/v2/get_user_wallpaper_library`、`/get-wallpaper`、`/get-icons`、AI 列表接口等。 |
| `background.js` | 旧版/兼容背景脚本（与 serviceworker 内容类似的 bundle）。 |
| `content_scripts.js` | 内容脚本：监听 `window.postMessage` 并转发到扩展，用于登录授权或消息桥接；在关闭前发送取消登录消息。 |
| `off_screen/off_screen.js` | offscreen page：提供 API 调用与资源获取能力（包含 API 域名与建议接口）。 |

### 4.2 新标签页与弹窗入口

| 文件 | 功能说明 |
| --- | --- |
| `newtab/newtab.js` | 新标签页主逻辑入口，加载大量 UI 组件、数据迁移、设置、同步、壁纸、搜索等模块。 |
| `popup/popup.js` | 弹窗主逻辑入口，内含服务端地址配置、统计配置、登录/同步/设置相关功能。 |

### 4.3 根目录 Webpack Chunk（0.js ~ 42.js）

| 文件 | 功能说明（推断） |
| --- | --- |
| `0.js` | 公共基础模块与小型工具集合（共享 chunk）。 |
| `1.js` | 公共组件/工具类 chunk。 |
| `2.js` | 含 Google Analytics 请求拼装与部分 polyfill；用于统计上报。 |
| `3.js` | 公共组件/工具类 chunk。 |
| `4.js` | 公共组件/工具类 chunk。 |
| `5.js` | 小型工具/辅助模块 chunk。 |
| `6.js` | 包含搜索建议/分析上报相关常量（如 `suggestion.baidu.com`、`manage-api.infinitytab.com`）。 |
| `7.js` | 默认搜索引擎与快捷站点/联盟链接定义（大量外部搜索 URL 与 affiliate URL）。 |
| `8.js` | 公共组件/工具类 chunk。 |
| `9.js` | 小型共享模块 chunk。 |
| `10.js` | 微型 chunk，可能为懒加载的短模块。 |
| `14.js` | 大型主 UI 逻辑 bundle（新标签页核心功能、同步/迁移/设置等）。 |
| `22.js` | 大型功能模块 bundle（UI 组件/业务逻辑）。 |
| `23.js` | 大型功能模块 bundle（UI 组件/业务逻辑）。 |
| `24.js` | 大型功能模块 bundle（UI 组件/业务逻辑）。 |
| `25.js` | 大型功能模块 bundle（UI 组件/业务逻辑）。 |
| `26.js` | 大型功能模块 bundle（包含大量默认图标/站点/搜索引擎）。 |
| `27.js` | 中型 chunk，可能为存储或设置相关模块。 |
| `28.js` | 中型 chunk（含登录/资源路径拼接等常量）。 |
| `29.js` | 中型 chunk（公共组件/数据结构）。 |
| `30.js` | 小型 chunk（被新标签页懒加载）。 |
| `31.js` | 包含扩展安装/下载 URL（Chrome/Edge/Firefox XPI/CRX）。 |
| `32.js` | 中型 chunk（业务/组件逻辑）。 |
| `33.js` | 小型 chunk（被新标签页/弹窗懒加载）。 |
| `34.js` | 极小 chunk。 |
| `35.js` | 小型 chunk。 |
| `36.js` | 小型 chunk。 |
| `37.js` | 小型 chunk。 |
| `38.js` | 极小 chunk。 |
| `39.js` | 包含登录页背景/天气图标等资源路径配置。 |
| `40.js` | 小型 chunk。 |
| `41.js` | 中型 chunk。 |
| `42.js` | 小型 chunk。 |

> 注：若需要更精确的“每个 chunk 功能”，建议获取未压缩源码或 source map。

### 4.4 用户相关页面脚本

| 文件 | 功能说明 |
| --- | --- |
| `user-register/user-register.js` | 注册页面逻辑。 |
| `find-password/find-password.js` | 找回密码流程页面逻辑。 |
| `modify-password/modify-password.js` | 修改密码页面逻辑。 |
| `user-setting/user-setting.js` | 账号设置与绑定管理。 |
| `reset-password/reset-password.js` | 缺失（HTML 有引用）。 |

### 4.5 AI/Chat 相关前端

| 文件 | 功能说明 |
| --- | --- |
| `chatai/chat/chat-1937a5ab.js` | AI 聊天核心逻辑，包含 API host、推荐列表、支付/订阅入口等。 |
| `chatai/assets/js/db6fe9de.js` | Chat UI 依赖、统计上报、第三方内容接口（如 quotes）等。 |
| `chatai/assets/js/4ebfdcce.js` | Chat UI 背景资源配置。 |
| `chatai/assets/js/c26fd943.js` | Chat 页面默认站点/图标/链接资源。 |

## 5. 其他可见风险/问题

* `reset-password/reset-password.js` 缺失，可能导致页面不可用。
* 统计/联盟链接分散在多个 chunk，若私有化需做集中管理与开关。

