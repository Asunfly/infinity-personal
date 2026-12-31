# 客户端配置模块字典与重命名说明

本文档记录 `clean/` 可读扩展源码的重命名边界与 `5.js` 全局配置模块的导出键映射，供排查或编写前端补丁时查阅。

## 1. 变量重命名边界

扩展前端源自 webpack 4 编译产物，重命名策略分为两类：

- **文件内局部变量（已全量重命名）**：由 `scripts/rename-*.mjs` 使用 Babel 按作用域安全重命名（约 1,900 处），`scripts/regenerate-clean.sh` 可逐字节复现。
- **跨 chunk 导出键与共享对象属性名（保持原样）**：单字母属性（如 `.y`、`.a`、`.s`）在大量无关对象间复用，全局替换极易误改导致运行时故障，因此保留原始单字母键名，查阅下表即可。

## 2. 配置模块字典（`5.js` 模块 0 导出键）

> 私有化清理后，外部地址已由 `scripts/patch.py` 替换为私有后端路径或空值；下表同时列出原始含义与私有化后的当前指向，具体值以 `clean/5.js` 为准。

| 导出键 | `clean/5.js` 变量名 | 含义 | 私有化当前值 |
|---|---|---|---|
| `q` | `isProduction` | 生产/测试分支常量（恒为 `true`） | `true` |
| `y` | `apiBaseV2` | v2 接口基地址 | `<base>/v2` |
| `w` | `apiBase` | 裸接口基地址 | `<base>` |
| `x` | `legacyApiBase` | V1 老接口基地址 | `<base>/inf` |
| `A` | `weatherApiBase` | 天气接口基地址 | `<base>/weather` |
| `a` | `iconCdnBase` | 图标资源基地址 | `<base>/cdn/icon/assets` |
| `v` | `tutorialCdnHost` | 教程 CDN 主机 | `""` |
| `u` | `privacyUrl` | 隐私政策地址 | `about:blank` |
| `B` | `siteOrigin` | 站点源（Web 端为 `location.origin`） | `<base>` / `location.origin` |
| `f` | `gmailUrl` | Gmail 地址 | `https://mail.google.com` |
| `b` | `baiduSuggestUrl` | 百度搜索建议 | `https://suggestion.baidu.com` |
| `g` | `googleUrl` | Google 地址 | `https://google.com` |
| `e` | `edition` | 产品版本代号 | `"pro"` |
| `c` | `browserName` | 目标浏览器 | `"chrome"` |
| `z` | `extensionVersion` | 客户端版本号 | 读取根目录 `VERSION` |
| `d` | `buildId` | 构建时间戳标识 | 原构建号 |
| `t` | `isNoWindow` | 是否为 Worker / Service Worker 环境 | `typeof window !== "object"` |
| `s` | `isWebBuild` | 是否为 Web 端构建 | 扩展 `false` / Web `true` |
| `o` | `isMac` | 是否为 macOS 平台 | UA/platform 检测 |
| `G` | `hasAbpExtension` | 360 浏览器 ABP 检测 | `!!(chrome?.abp)` |
| `C` | `environment` | 运行环境 getter 集合（`lang`、`extVersion`、`isZh` 等） | — |
| `F` | `formatLocale` | 语言码归一化函数（如 `zh_CN` → `zh-CN`） | — |

同文件模块 6 为 i18n 模块，直接导出可读名：`i18n`、`IS_ZH`、`IS_EN`、`initMasterI18n`、`initI18n`、`setLangToLocal`、`getLangFromLocal`。

## 3. 相关技术参考

- [api-map.md](api-map.md) — 全量接口请求/响应契约、启动时序与同步三段式
- [login-audit.md](login-audit.md) — 客户端 `_auth` 登录边界与后端守卫逐项审计
- [rea-report.md](rea-report.md) — 客户端 9 个页面入口与 webpack chunk 静态结构分析
