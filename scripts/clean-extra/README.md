# Infinity Pro Tab — 干净版源码（clean/）

这是可以跑起来、可以改的源码：原版扩展 1:1 的功能与外观，AI 聊天已删，接口全部指向我们自己的私有后端。

## 这是什么

- **不是从零重写**：代码就是原版的代码，只是用 Babel 重新排版过（缩进、换行、空格都恢复了），再按作用域把已确认含义的局部变量改成了可读名字，所以行为与原版一毛一样；导出键与共享对象属性名保持原样（原因见 `../analysis/DEV-GUIDE.md`）。
- **重命名覆盖**（2026-11-13 全量完成，各文件均过 `node --check`，字符串字面量与导出键校验未变）：
  - 配置模块 `5.js`：25 个（`a`→`isProduction`、`I`→`apiBaseV2`……）
  - 接口层 `6.js`/`7.js`：234 个（`UserStore`、`TodoStore`、`SyncStore`、`WallpaperStore`、`SiteStore`、`NoteStore`……）
  - 账号页核心 `22–26.js`：每份 180 个（`userApi`、`register`、`login`、`getRegisterCode`、`inspceCode`、`getWallpaperLibraryItems`……）
  - store/同步 `40.js`/`28.js`/`9.js`/`33.js`：91 个（`StorageManager`、`storageManagers`、`slave`、`MessageScheduler`……）
  - 主应用 `14.js`：193 个（`NewtabMain`、`NewtabSearch`、`SideWeather`、`SideTodos`、`SideNotes`、`SideSetting`、`NoteEditor`……）
  - 弹窗/Worker/入口页：`popup.js` 47 个、`serviceworker.js` 156 个、`newtab.js` 185 个、各账号页入口每份 1 个等
- **测试**（2026-11-13 晚，回归问答后补齐）：后端单元测试 `backend/test/unit.test.js`（Node 内置 node:test，零依赖，25 个用例：JWT 签发/验签/过期/篡改、SQLite 用户/备份/壁纸库/收藏/颜色增删改查、HTTP 信封与 CORS 头、内容列表与配置默认值，用一次性 DATA_DIR，不碰真实数据库）25/25 通过；后端端到端 `scripts/test-backend.sh`（注册→登录→刷新→同步三段式→壁纸/天气/验证码全流程）ALL DONE；两者合起来就是 `npm test`。扩展端到端 `scripts/verify-regression.mjs`（真实鼠标/键盘驱动 Chromium）：注册、登录态新标签页、搜索框、侧栏打开、设置面板、同步（以后端日志为准，因同步请求走 Service Worker）、弹窗页 8 个流程通过，0 控制台异常；待办添加、笔记添加、壁纸切换、退出再登录 4 个流程尚未被自动化驱动到（面板控件是图标式/懒加载，驱动脚本找不到目标，与重命名无关——同一脚本跑未重命名的 `rebuild/` 结果完全相同，8/12，同样 0 异常）；另有一个原版就有的小毛病：登录态新标签页每次会发 1 次 `newtab/undefined` 的失败请求（`rebuild/` 也一样，属原代码行为，不影响使用，0 控制台异常）；截图回归：与重命名前逐像素相同（1,097,280 像素，0 差异）。
- **能改**：改一个文件、重新加载扩展就能看到效果，不需要构建步骤。
- **可复现**：`clean/` 由 `../scripts/regenerate-clean.sh` 从原包全量生成（patch → 排版 → 全部重命名脚本），重新跑一遍得到逐字节相同的文件（251 个文件哈希一致，已验证）。

## 怎么用

1. 后端先开着：`cd ../backend && ./start.sh`（默认 `http://127.0.0.1:17841`）。
2. Chrome 打开 `chrome://extensions` → 打开“开发者模式” → “加载已解压的扩展程序” → 选这个 `clean/` 目录。
3. 新开标签页就是干净版；注册/登录走的都是本地后端。

## 怎么改

- **小改直接改这里**：`clean/` 里的文件就是源码，改完在 `chrome://extensions` 点重新加载即可。
- **注意**：`clean/` 是生成物，由 `rebuild/` 生成（`bash ../scripts/regenerate-clean.sh`：patch → 排版 → 全部重命名脚本）。`rebuild/` 本身又由 `original/` 经 `../scripts/patch.py` 生成。所以：
  - 一次性的实验改动：直接改 `clean/`。
  - 要长期保留的改动：做到 `../scripts/patch.py` 的步骤里（像删 AI 聊天那样，带断言的替换），或做到 `../scripts/rename-*.mjs` 里（像重命名那样，按作用域改名），然后重新跑 `regenerate-clean.sh`——重新生成的结果与改动前逐字节一致（已验证），改动不会丢。
- **重命名**：局部变量用 Babel 按作用域改（脚本在 `../scripts/rename-*.mjs`）；导出键与共享对象属性名不要全局替换，原因见 `../analysis/DEV-GUIDE.md`。
- 改完必验证：`bash ../scripts/test-backend.sh` 与 `node ../scripts/verify-ext.mjs clean /tmp/chrome-x 92xx /tmp/shot.png /tmp/dom.html`。

## 目录

- `manifest.json`、`newtab/`、`popup/`、`user-register/`、`user-setting/`、`find-password/`、`modify-password/`、`reset-password/`、`off_screen/`：页面与入口（与原版一致，`chatai/` 已删）。
- `0.js`–`42.js`、`background.js`、`serviceworker.js`、`content_scripts.js`：webpack chunk（已排版）。
- `_locales/`：32 种语言文案（原样复用）。
- `images/`、`icon/`、`vendor/`：图片、图标、第三方库（`vendor/` 未排版）。

## 与其它目录的关系

- `original/`：原包，一刀未动，对照基准。
- `rebuild/`：`original/` + 地址替换 + 删 AI + 5.js 重命名（压缩形态，可运行）。
- `clean/`：`rebuild/` + 全量排版（可读形态，可运行）。改代码在这里改。
- `backend/`：私有后端，干净源码。
