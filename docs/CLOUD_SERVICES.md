# 需要连接云服务的功能梳理

> 说明：根据源码 bundle 中出现的 URL 与调用模式进行归类，以下为“高置信度/中置信度”推断。

## 1. 核心账号与同步服务

**可能承担账号登录、用户信息与同步的服务端**：

* `https://api.infinitynewtab.com/v2`（以及测试域 `api-infinitynewtab-com.test690.com/v2`）
* `https://infinity-api.infinitynewtab.com`

**证据与推断**

* `popup/popup.js` 暴露了 `api.infinitynewtab.com/v2` 与 `privacy` API 入口。
* `serviceworker.js` 中存在对 `/get_concat_info`、`/v2/get_ext_version`、`/v2/get_user_wallpaper_library` 的缓存策略，说明其是核心业务 API。

**推断后端服务范围**

* 用户登录/绑定
* 用户资料（头像、昵称等）
* 设置、图标、壁纸、笔记、待办等同步
* 扩展版本检查/公告/隐私条款

## 2. 天气服务

* `https://weatheroffer.com/api/extfans`

**推断功能**：天气查询与本地天气数据同步（在多个 bundle 中被引用）。

## 3. 搜索建议服务

* `https://suggestion.baidu.com`

**推断功能**：搜索框联想建议。

## 4. 统计分析/行为上报

* `https://manage-api.infinitytab.com/analysis-manager/send/...`
* `https://www.google-analytics.com/collect` / `https://www.google-analytics.com/g/collect`

**推断功能**：行为统计、使用频次、错误日志、事件追踪。

## 5. AI/Chat 服务（Infinity AI / Wetab）

**API 与配置**

* `https://api.wetab.link/api/`
* `https://wetabchat.haohuola.com/api/`
* `https://infinity-ai.haohuola.com/api/`
* 配置托管：`https://wetab-info.oss-cn-hangzhou.aliyuncs.com/...`

**推断功能**

* 聊天列表、推荐、助手列表
* 会员/支付信息、订阅状态
* 远端配置（多 host 列表）

## 6. 静态资源/CDN

* 图标/壁纸：`https://infinityicon.infinitynewtab.com/`、`https://infinitypro-img.infinitynewtab.com/`
* 静态资源：`https://static.wetab.link/`

**推断功能**：图标库、默认壁纸库、UI 素材等。

## 7. 其他第三方外链与联盟转化

* Sovrn、VigLink、Duomai 等 affiliate URL（见 `7.js`、`26.js`）

**推断功能**：推广或商业化流量转化，不属于核心功能，但会引入外部跟踪。

---

# 账号登录与数据同步拆分建议（简要）

如果后续要将云服务拆分为“私人化服务”，建议将后端拆分为至少以下模块：

1. **Auth 服务**：登录、Token、刷新、绑定邮箱/手机号/第三方账号。
2. **Profile 服务**：头像、昵称、账号设置等。
3. **User Data 服务**：
   * 图标与站点
   * 搜索引擎配置
   * 便签/待办
   * 壁纸库与用户自定义图片
4. **Settings/Sync 编排服务**：统一同步入口、版本迁移、冲突解决。

> 现有代码中 `localStorage` / `indexedDB` 与 `api.infinitynewtab.com` 的交互关系，可作为拆分依据。

