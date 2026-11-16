# Infinity Pro Tab — 继续开发指南

## 先说结论

| 部分 | 能当源码继续开发吗？ |
|---|---|
| `backend/`（私有后端） | **可以，本身就是干净源码**：`src/` 按 config / http / db(SQLite) / auth(JWT) / content / routes 分层，零依赖 Node，改接口、加接口、改配置都在这里做。 |
| `rebuild/`（扩展前端） | **只能小修小补，不能当正常源码开发**：它是 webpack 压缩产物——变量名是单字母、模块按数字编号、没有注释、没有原始结构。能跑、能改（前面删 AI 聊天就是手术式改的），但改起来全靠对着分析文档认代码。 |
| `original/` | 对照基准，一刀未动；不要直接改它，`patch.py` 每次都从它重新复制。 |

## 为什么变量重命名走不远（已验证）

重命名分两种，命运完全不同：

1. **单个文件里的局部变量**：可以安全改。用 Babel 按作用域改名（`scope.rename`），文件内所有引用一起改，不会改错。已经全量做了：`scripts/rename-*.mjs`（配置、接口层、账号页核心、store/同步、主应用、弹窗/Worker/入口页），共约 1,900 处，`scripts/regenerate-clean.sh` 一键重新生成，逐字节可复现。
2. **导出键和共享对象的属性名**（真正让人看不懂的部分）：**不能安全改**。比如配置模块对外导出的是单字母键（`"a"`、`"y"`、`"C"`），别的 chunk 用 `r.a`、`r.y` 这样访问；同一个单字母属性名还被很多不相关的对象共用（`.y`、`.l`、`.s` 到处都是），每个 chunk 里模块的局部变量名还各不相同。自动化工具分不清“哪个 `.y` 是配置的 `.y`”，全局替换一定会改错地方，运行时才爆。所以这些键保持原样，意思查下面的字典。

一句话：**局部变量已经全部改成可读名字；导出键与属性名单字母是压缩格式的固有部分，改不掉**。想要连这部分也改掉，只有按接口文档重写前端一条路——那会丢掉“一毛一样”的保证，所以没走。

## 配置模块字典（`5.js` 模块 0 的导出键）

改地址、改版本、改开关，先查这张表。键名保持单字母；值是改名后的局部变量（`rebuild/5.js` 里已是可读名）。

> 2026-11-16 私有化清理后，下表里的外部地址已改为本地/空值：`y`=私有后端 `/v2`、`w`=私有后端基地址、`x`=私有后端 `/inf`、`A`=私有后端 `/weather`、`a`=私有后端 `/cdn/icon/assets`、`v`=`""`、`u`=`about:blank`、`B`=私有后端基地址。下表保留原始含义供对照，实际以 `clean/5.js` 的当前值为准。

| 导出键 | 局部变量（已改名） | 含义 |
|---|---|---|
| `q` | `isProduction` | `true`：生产地址，否则走 `test690` 测试地址。改后端地址主要改这个分支的值（`patch.py` 已经帮你改了）。 |
| `y` | `apiBaseV2` | `https://api.inftab.com/v2`（生产）/ 测试地址。v2 接口基地址。 |
| `w` | `apiBase` | `https://api.inftab.com`（生产）/ 测试地址。裸基地址。 |
| `x` | `legacyApiBase` | `https://infinity-api.infinitynewtab.com`，老版 V1 接口。 |
| `A` | `weatherApiBase` | `https://weatheroffer.com/api/extfans`，天气接口。 |
| `a` | `iconCdnBase` | `https://infinityicon.infinitynewtab.com/assets`，图标 CDN。 |
| `v` | `tutorialCdnHost` | `jiaocheng.inftab.com`（生产）/ `qzeuoq1yf.hn-bkt.clouddn.com`（测试），教程 CDN 主机。 |
| `u` | `privacyUrl` | `https://privacy.inftab.com/privacy`。 |
| `B` | `siteOrigin` | `https://inftab.com`（生产）/ `https://test.inftab.com`（测试）/ 网页版用 `location.origin`。 |
| `f` | `gmailUrl` | `https://mail.google.com`。 |
| `b` | `baiduSuggestUrl` | `https://suggestion.baidu.com`，搜索建议。 |
| `g` | `googleUrl` | `https://google.com`。 |
| `e` | `edition` | `"pro"`，版本系列。 |
| `c` | `browserName` | `"chrome"`。 |
| `z` | `extensionVersion` | `"11.0.41"`。 |
| `d` | `buildId` | `"1783058950124"`，构建时间戳。 |
| `t` | `isNoWindow` | `typeof window !== "object"`，worker / service worker 环境为真。 |
| `s` | `isWebBuild` | 网页版为真（扩展版为假）；为真时用 `location.origin`、版本号写 `"web"`、语言读 localStorage。 |
| `o` | `isMac` | `navigator.platform` 含 Mac。 |
| `G` | `hasAbpExtension` | `!!(chrome?.abp)`，360 浏览器 ABP 检测。 |
| `C` | `environment` | `{lang, extVersion, extId, platform, supportCookie, runtimePlatform, platformVersion, isZh, isEn, isWindows, isMac, vendor}`，一组 getter。 |
| `F` | `formatLocale` | 函数：`"zh_CN"` → `"zh-CN"` 式归一化。 |
| `D` / `E` | `P` / `q` | `"10.0.107"` / `"10.0.109"`，两个版本号字符串，用途未确认。 |
| `j` / `h` / `i` / `n` / `k` / `r` / `l` / `m` / `p` | 未改名 | 构建目标开关（`a`、`s` 为真，其余为假）与派生值（`w`、`v`），具体含义未完全确认，宁可不猜。 |

模块内部自用、不对外导出的三个名字也已改名：`resolveLocale`（语言字符串 → 受支持语言或回退，`zh-*`→`zh-CN`，否则 `en-US`）、`detectBrowser`（UA 嗅探 → `{broswer, version}`，注意源码里就是 `broswer` 这个拼写）、`supportedLocales`（`["cs","da","de",…,"zh-CN","zh-TW"]`）。

注：导出键和局部变量名没有一一对应关系（键 `"a"` 对应局部变量 `x`，键 `"A"` 对应 `j`），查表时以“含义”列为准；`rebuild/5.js` 里看局部变量名，跨 chunk 引用时看导出键。

同 chunk 里的模块 6 是 i18n（导出 `i18n` / `IS_ZH` / `IS_EN` / `initMasterI18n` / `initI18n` / `setLangToLocal` / `getLangFromLocal`），这几个导出名本身就是可读的，不用改。

## 在现有版本上小改，怎么改才安全

1. 只改 `rebuild/`，不动 `original/`。改完先跑 `python3 scripts/patch.py --base-url <你的后端地址>` **之前**想清楚：`patch.py` 会先把 `rebuild/` 从 `original/` 重新复制一遍再改地址、删 AI、重命名 5.js——**你直接改在 `rebuild/` 里的东西会被覆盖**。所以小改要么做进 `patch.py` 的步骤里（像删 AI 聊天那样，加一段有断言的替换），要么改完就别再跑 `patch.py`。
2. 每次改完必跑两样：`bash scripts/test-backend.sh`（后端到端）与 `node scripts/verify-ext.mjs rebuild /tmp/chrome-x 92xx /tmp/shot.png /tmp/dom.html`（扩展加载，0 报错、0 失败请求才算过）。
3. 改接口先查 `analysis/api-map.md`（请求/响应字段、客户端实际读什么），改 UI 先查 `analysis/rea-report.md`（入口、chunk 分工）。
4. 文案在 `_locales/*/messages.json` 里是明文 JSON，可以直接改；壁纸、搜索引擎、默认图标数据在后端 `src/content.js` 里。

## 真想长期开发：重写干净版

按已经摸清的东西重写前端，后端直接复用：

- **规格现成**：`analysis/api-map.md`（约 70 个接口，含启动时序、登录态、同步三段式）、`analysis/rea-report.md`（入口与 chunk 分工）、本指南的配置字典。
- **后端不用动**：`backend/` 已经是干净源码，接口行为与扩展实测一致。
- **范围要先定**：新标签页功能很多（站点网格、待办、笔记、天气、壁纸、同步、设置、账号页……），一次全重写工作量不小；通常先定一个最小可用范围（例如只要新标签页 + 登录同步），再逐步加。
- **技术选型**：原站是 lit-html + MobX + Web Components；重写可以用同样的技术栈（最接近原行为），也可以换成更常见的框架，接口层不变。

## 附：实际走的路线（2026-11-13 用户定稿）

用户不要分期、不要凭空重写，要全量一毛一样复刻。实际路线是**还原成可读源码**：REA 摸清结构 → patch.py（接口换私有后端、删 AI）→ beautify.mjs（全量排版）→ rename-*.mjs（全量按作用域重命名，约 1,900 处）→ `scripts/regenerate-clean.sh` 一键重新生成，251 个文件逐字节可复现；Chromium 验证：新标签页 0 报错、注册/登录/同步全绿、与重命名前截图逐像素相同。详见 `analysis/REWRITE-SCOPE.md` 与 `clean/README.md`。
