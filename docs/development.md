# 开发、构建与测试指南

## 1. 架构与源码组织

本项目由两部分组成：

1. **私有后端（`backend/`）**：干净的原生 Node.js（>= 24）零依赖源码，按模块划分在 `backend/src/`（`config` / `db` / `auth` / `http` / `routes` / `ratelimit` / `weather` / `sitefetch` / `icon-cache` / `wallpaper-upstream` / `legacy-icon-upstream` / `upload-cleanup` / `extension-package` / `zip`）。改接口或业务逻辑直接修改此处。
2. **双端客户端（`rebuild/`、`clean/`、`web/`）**：由官方基线快照 `original/` 经确定性补丁脚本生成：

```text
original/wemark/ ──▶ scripts/patch.py (+ patch_sites.py) ──▶ rebuild/（压缩版，运行时/打包用）
                                                                │
                                                  scripts/beautify.mjs + rename-*.mjs
                                                                ▼
                                                             clean/（可读版，供查码与评审 diff）

original/web/    ──▶ scripts/patch-web.py (+ patch_sites.py) ──▶ web/（同源相对路径 Web 版）
```

- **自定义功能源码**集中在 `scripts/web-src/private-sites.js`（文件夹选择、秘密花园、同步基线、笔记粘贴/拖拽插图、图标上传辅助）、`scripts/web-src/private-web.js`（Web 端专属与移动端适配）与 `scripts/web-src/user-register/`（邮箱+密码注册页），由 `scripts/patch_sites.py` 注入两端 bundle，每个注入点均带出现次数断言，上游变动会直接构建失败。
- **修改原则**：
  - **禁止修改 `original/`**（对照与构建基线）。
  - 临时验证可直接改 `clean/` 或 `rebuild/`；**持久改动必须写入 `scripts/` 补丁或 `scripts/web-src/`**，再重新生成产物。

## 2. 本地开发环境

### 环境依赖

- **Node.js >= 24**（使用内置 `node:sqlite`）
- **Python 3**（运行 `patch.py` / `patch-web.py`）
- **Babel 工具依赖**（供 `beautify.mjs`、`rename-*.mjs` 与 `audit-auth.mjs` 使用）：
  ```bash
  cd scripts && npm install
  ```

### 启动与调试

```bash
# 1. 启动本地后端（默认 http://127.0.0.1:17841）
cd backend && ./start.sh
# 停止：cd backend && ./stop.sh
```

- **加载扩展调试**：建议使用独立的 Chrome / Chrome for Testing 窗口与专用 `--user-data-dir`（如 `/tmp/infinity-dev-profile`）加载 `rebuild/` 或 `clean/`，避免污染日常浏览器。
- **调试 Web 端**：直接访问 `http://127.0.0.1:17841/`；如需在不改动仓库 `web/` 的情况下测试前端变更，可通过环境变量 `WEB_DIR=/tmp/web-test` 指向临时副本。

## 3. 常用构建与维护命令

```bash
# 重建扩展产物 rebuild/ 与可读源码 clean/（日常开发用，不递增版本号）
bash scripts/regenerate-clean.sh

# 重建同源 Web 端 web/
python3 scripts/patch-web.py

# 将本地扩展临时指向指定后端地址（注意：不含服务器扩展标识）
python3 scripts/patch.py --base-url https://tab.example.com

# 校验无 Infinity 官方域名、联盟参数与遥测残留
node scripts/verify-no-infinity.mjs

# 刷新添加面板内置站点目录快照（构建期一次性抓取，运行时零外部依赖）
node scripts/export-icon-catalog.mjs --pages 5
```

## 4. 测试与质量校验

在 `backend/` 目录下运行（大多数单测与安全/同步测试会自动拉起独立临时实例，不污染 `backend/data/`）：

| 命令 | 覆盖范围 |
|---|---|
| `npm test` | 核心必跑：后端单测 + `test-sites-unit` + 登录边界审计 + 安全/上传/快照同步/多用户回归 + `test-backend.sh` |
| `npm run audit:auth` | 对比 `original/` 的 `_auth` 标记、后端守卫与补丁改动（需先在 `scripts/` 执行 `npm install`） |
| `node ../scripts/verify-no-infinity.mjs` | 静态扫描 `rebuild/`、`clean/`、`web/`、`backend/` 无官方依赖与跟踪参数 |
| `npm run test:web` | 真实无头浏览器 Web 端端到端（注册、登录、首次备份、UI 精简校验） |
| `npm run test:sites` / `test:sites:extension` / `test:sites:sync` | 文件夹选择与秘密花园（Web、扩展及跨端同步） |
| `npm run test:notes` | 真实扩展 + Web + 手机视口：笔记按钮/粘贴/拖拽插图与排版 |
| `npm run test:wallpaper` | 真实扩展：壁纸收藏、点赞、自建壁纸库跨刷新回归 |
| `npm run test:upload:extension` | 真实扩展：未登录/登录/换账号图标上传 |
| `npm run test:extension` | 校验 `/extension/info` 与 `/extension/download` 扩展 zip 完整性（可用 `BASE_URL=...` 测线上） |
| `npm run test:review` / `test:edge` | 深度并发同步、断网队列、多标签恢复与边界回归 |

## 5. 发版流程

修改完成并通过测试后，在仓库根目录执行：

```bash
bash scripts/build-release.sh
```

脚本会依次完成：
1. 自动递增 `VERSION` 的 patch 版本号（扩展 `manifest.json`、关于页、Web `BUILD-INFO.json` 与扩展 zip 均以 `VERSION` 为唯一真源，**切勿手改各 bundle 版本号**）。
2. 重建 `rebuild/`、`clean/` 与 `web/`。
3. 执行 `scripts/verify-no-infinity.mjs` 校验。

如需同步发布 Docker Hub 镜像（在 `x86_64` 宿主机执行）：

```bash
VER=$(cat VERSION)
docker build -t asunfly/infinity-personal:"$VER" -t asunfly/infinity-personal:latest .
docker push asunfly/infinity-personal:"$VER" && docker push asunfly/infinity-personal:latest
```

> 日常开发与测试请使用 `regenerate-clean.sh` 和 `patch-web.py`，不要跑 `build-release.sh`，避免无意义递增版本号。

## 6. Git 追踪与忽略规范

为兼顾开箱即用部署（`git pull && docker compose up -d --build`）、可复现构建与人类可读的代码评审，本仓库采用以下划分：

### 纳入 Git 追踪

| 路径 | 原因 |
|---|---|
| `backend/`（源码、内置兜底资源 `assets/`、运维脚本、单测） | 服务端核心源码与离线兜底资源 |
| `rebuild/`、`web/` | Docker 与 `/extension/download` 直接打包的运行时产物，保证拉取代码即可部署 |
| `original/` | 确定性补丁构建与 `_auth` 权限审计的不可变输入基线 |
| `clean/` | 排版重命名后的可读扩展产物，使 PR/commit 能直接评审对前端 bundle 的实际改动 |
| `scripts/`（构建、补丁、测试与 `web-src/` 源码） | 全部定制逻辑与自动化回归用例 |
| `docs/`、`deploy/`、`Dockerfile`、`docker-compose*.yml`、`.env.example`、`VERSION` | 文档、部署模板与版本元信息 |

### 由 `.gitignore` 忽略（严禁提交）

| 路径 / 模式 | 原因 |
|---|---|
| `backend/data/`、`/data/`、`backend/server.pid`、`*.log` | 运行时 SQLite 数据库、用户备份、上传图片、壁纸/图标缓存与运行日志 |
| `.env`、`.env.*`（`!.env.example`） | 各环境专属地址与密钥（`JWT_SECRET`、`EXTENSION_KEY` 等） |
| `testdata/` | 本地手工导入导出测试所用的个人备份数据 |
| `diagnostics-*.txt`、`verify-*.png`、`.rename-backups/` | 临时诊断包、调试截图与脚本中间备份 |
| `node_modules/`、`**/__pycache__/`、`*.pyc` | 本地依赖与编译缓存 |
| `**/rea-analysis.json`、`**/rea-analysis.err` | 超大静态分析转储与进度日志 |
| `.DS_Store`、`Thumbs.db`、`.vscode/`、`.idea/` | 操作系统与编辑器本地状态 |

## 7. 故障诊断与深入参考

- 生成脱敏诊断包（不含密码哈希、token 或密钥）：
  ```bash
  node scripts/collect-diagnostics.mjs
  ```
- 深入逆向与接口参考见 `docs/reference/`：
  - [api-map.md](reference/api-map.md) — 约 70 个服务端接口契约、信封格式与同步时序
  - [login-audit.md](reference/login-audit.md) — 客户端 `_auth` 边界与服务端守卫逐项审计
  - [client-config.md](reference/client-config.md) — `5.js` 全局配置模块导出键字典与重命名边界
  - [rea-report.md](reference/rea-report.md) — 客户端入口、chunk 分工与静态结构分析
