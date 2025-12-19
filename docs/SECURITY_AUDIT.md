# 隐私与安全审计（初步）

> 范围：/workspace/infinity-personal 当前仓库的已构建/打包产物（MV3 扩展）。
> 说明：代码多为压缩后的 bundle，以下审计基于可见字符串、URL、配置项与消息文案，并结合扩展结构进行推断。

## 总览结论

* **未发现明文硬编码的私钥/密码/AccessKey**。
* 代码中存在**多类外部服务调用**（账号/同步、天气、搜索建议、AI、统计分析、CDN 资源、第三方转化/联盟链接等）。
* 本地数据（书签、搜索、笔记、待办、壁纸等）在多个 bundle 中可见，且与云端同步逻辑有关，需要在后续拆分时进行数据边界治理。

## 可能涉及隐私风险/数据外发点

### 1) 账号、同步、用户资料

* 相关 API：`https://api.infinitynewtab.com/v2`、`https://infinity-api.infinitynewtab.com`（见 `popup/popup.js`、`serviceworker.js`、`background.js`、`off_screen/off_screen.js`）。
* 代码里出现了 `token`、`refreshToken`、`user` 相关数据的处理流程（见 `newtab/newtab.js` 及相关 bundle）。
* **风险点**：如果 token / refreshToken 以可读方式保存在本地存储或可被 web 页面注入脚本读取，将存在泄露风险。

### 2) 统计分析与跟踪

* Google Analytics：`https://www.google-analytics.com/collect`、`https://www.google-analytics.com/g/collect`（见 `popup/popup.js`、`chatai/assets/js/db6fe9de.js`）。
* 站内统计：`https://manage-api.infinitytab.com/analysis-manager/send/...`（见 `25.js`、`24.js`、`6.js` 等 bundle）。
* **风险点**：行为事件（点击、功能使用频次等）可能被上报。隐私策略文案也明确提到统计数据收集（见 `_locales/*/messages.json` 中的 `privacy_data_*` 说明）。

### 3) 搜索、建议与第三方站点跳转

* 搜索建议：`https://suggestion.baidu.com`（多个 bundle）。
* 搜索与站点快捷入口：大量搜索引擎/站点 URL（见 `7.js`、`26.js` 等）。
* **风险点**：搜索关键词会被发送到第三方搜索引擎。

### 4) AI/聊天相关服务

* AI/聊天 API：`https://api.wetab.link/api/`、`https://wetabchat.haohuola.com/api/`、`https://infinity-ai.haohuola.com/api/`（见 `chatai/chat/chat-1937a5ab.js`）。
* 配置托管：`https://wetab-info.oss-cn-hangzhou.aliyuncs.com/...`（同上）。
* **风险点**：聊天内容、提示词、用户身份/订阅状态等可能进入第三方 AI 服务。

### 5) 内容脚本的消息桥接

* `content_scripts.js` 监听 `window.postMessage` 并转发给扩展（见 `content_scripts.js`）。
* **风险点**：如果在可被第三方脚本注入的页面上运行，需确保消息来源和数据格式校验，避免被任意页面触发敏感操作。

## 发现的硬编码标识/ID（非密钥）

* Google Analytics trackingId（见 `popup/popup.js` 常量表）。
* 多个联盟/转化平台链接（VigLink/Sovrn/Duomai 等，见 `7.js`、`26.js`）。

> 这些不是“密钥”，但**属于可跟踪/可归因的标识**，后续若要私有化服务，应替换或隔离。

## 明确的数据类别（来自隐私条款文案）

`_locales/*/messages.json` 内的 `privacy_data_*` 显式提到：

* 账号资料（邮箱、头像、昵称等）
* 用户创建的笔记、待办、壁纸、图标等
* 搜索/网站图标等使用数据
* 日志与异常信息

这些文案能帮助确定服务拆分时的 **数据域边界**。

## 建议（私有化拆分前）

1. **梳理 token / refreshToken 的存储位置**，保证仅扩展自身可访问，避免注入脚本读取。
2. **统计与广告类请求独立隔离**：如需保留统计，应提供开关并默认关闭；联盟链接建议配置化。
3. **AI 服务与账号体系拆分**：聊天服务独立鉴权、独立数据存储，避免与核心账号同步耦合。
4. **内容脚本消息校验**：对 `postMessage` 进行更严格的 `origin` / `schema` 校验。

