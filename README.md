# Infinity Personal

[![License: MIT + NO CLAUDE (MITNC-1.0)](https://img.shields.io/badge/License-MIT%20%2B%20NO%20CLAUDE-red.svg)](LICENSE)

Infinity Pro Tab 的私有化自托管版本：包含 **Chrome/Edge 浏览器扩展**、**同源 Web 端** 与 **零依赖私有后端（Node.js >= 24 + SQLite）**。

项目基于原版客户端快照剥离了 Infinity 官方域名、遥测、推广/联盟参数与 AI 聊天，所有账号、云同步、图标缓存、壁纸与天气能力均由自有服务端提供。

## 核心特性

- **双端一致**：浏览器扩展与同源 Web 端共用同一套账号和 7 模块云同步数据（站点、设置、壁纸、搜索引擎、待办、笔记、天气）。
- **零依赖单容器**：后端仅使用 Node 24 内置模块（`node:sqlite`、`http`、`crypto`、`zlib`），一条 Docker 命令即可部署。
- **按域名动态打包扩展**：后端内置 `/extension/download`，按 `PUBLIC_BASE_URL` 自动生成并缓存绑定当前服务器的扩展 zip，无需另起构建服务。
- **私有化增强**：支持添加/编辑链接选文件夹、秘密花园、笔记粘贴/拖拽插图、壁纸多源代理与本地缓存、风车按源随机换图。
- **可靠同步与安全加固**：备份采用完整快照 + 模块级 CAS 并发控制 + 笔记/待办三路合并；支持多用户隔离、上传文件头校验、配额限制、SSRF 防护与容器非 root 只读运行。

## 功能截图

![新标签页主界面](docs/images/home.webp)
*双端一致的新标签页主界面：支持站点分组、秘密花园、多搜索引擎与右下角风车换图*

| 添加网站直选文件夹 & 秘密花园 | 笔记与粘贴 / 拖拽插图 |
|---|---|
| ![添加网站选文件夹与秘密花园](docs/images/folder-garden.webp) | ![笔记与插图上传](docs/images/notes-image.webp) |

| 多源壁纸中心与自建壁纸库 | 私有账号、云同步与扩展下载 |
|---|---|
| ![壁纸中心](docs/images/wallpaper-center.webp) | ![私有账号与云同步](docs/images/account-sync.webp) |

## 快速开始

### Docker 部署（推荐）

已发布预构建镜像至 Docker Hub：[`asunfly/infinity-personal`](https://hub.docker.com/r/asunfly/infinity-personal)（`linux/amd64`，支持 `:latest` 与版本标签如 `:0.0.10`）。

```bash
cp .env.example .env
# 编辑 .env，务必将 PUBLIC_BASE_URL 设为浏览器实际访问的地址
# 例如：http://192.168.1.50:17841 或 https://tab.example.com

# 直接拉取 Docker Hub 预构建镜像（无需本地构建）
docker compose -f docker-compose.registry.yml up -d

# 或从当前源码本地构建
# docker compose up -d --build

curl -s http://127.0.0.1:17841/health
```

### 本地开发运行

```bash
cd backend && ./start.sh    # 监听 http://127.0.0.1:17841
# 停止服务：cd backend && ./stop.sh
```

### 使用与安装扩展

- **Web 端**：浏览器直接访问 `PUBLIC_BASE_URL`（本地为 `http://127.0.0.1:17841/`），注册邮箱+密码即可使用。
- **浏览器扩展**：
  1. 在 Web 端侧栏“我的 → 关于”点击下载，或直接访问 `<PUBLIC_BASE_URL>/extension/download` 获取 zip（本地开发也可直接加载仓库里的 `rebuild/`）。
  2. 解压至固定目录，打开 `chrome://extensions`（Edge 为 `edge://extensions`）。
  3. 开启**开发者模式** → **加载已解压的扩展程序** → 选择解压目录。
  4. 升级扩展时覆盖解压目录，并在扩展管理页点击**重新加载**。

## 文档导航

| 文档 | 内容 |
|---|---|
| [功能与使用指南](docs/features.md) | 扩展/Web 登录边界、文件夹与秘密花园、笔记插图、壁纸轮换、云同步与升级说明 |
| [部署与运维指南](docs/deployment.md) | `PUBLIC_BASE_URL` 规则、Docker / Node / systemd / 反代部署、环境变量、重置密码与安全建议 |
| [开发与构建指南](docs/development.md) | 架构原理、构建流水线、测试矩阵、发版流程、Git 追踪与忽略规范 |
| [第三方服务与去依赖说明](docs/third-party.md) | 保留的公共服务、壁纸/图标受控代理缓存、已移除的官方依赖与隐私说明 |
| [变更日志](CHANGELOG.md) | 各版本功能演进与修复记录 |
| [技术参考](docs/reference/api-map.md) | 深入参考：[接口映射](docs/reference/api-map.md) · [登录边界审计](docs/reference/login-audit.md) · [配置模块字典](docs/reference/client-config.md) · [静态分析报告](docs/reference/rea-report.md) |

## 目录结构

```text
.
├── backend/         私有后端源码（零依赖 Node >= 24 + SQLite）、内置静态资源与运维脚本
├── rebuild/         已构建的压缩版扩展（供本地加载、Docker 打包与 /extension/download 使用）
├── web/             已构建的同源 Web 端
├── clean/           全量排版并按作用域重命名的可读扩展源码（便于查阅与代码评审）
├── original/        官方原包基线快照（构建输入，勿直接修改）
├── scripts/         补丁构建、自定义扩展功能源码（web-src/）、校验与 E2E 测试脚本
├── deploy/          非 Docker 部署模板（systemd 单元等）
├── docs/            项目文档与技术参考
├── Dockerfile       运行时镜像定义（打包 backend/ + web/ + rebuild/）
├── docker-compose*.yml  Docker Compose 部署配置
├── .env.example     环境变量模板
├── LICENSE          源码可用协议（MIT + NO CLAUDE / MITNC-1.0）
└── VERSION          项目统一版本号（扩展、Web 与下载包共用）
```

## 注意事项

- **不要直接裸奔公网**：生产环境建议置于反向代理（HTTPS）之后，完成建号后设置 `ALLOW_REGISTER=false`。
- **无邮件/短信通道**：注册直接采用邮箱+密码，忘记密码通过管理员脚本或服务端日志一次性验证码处理。
- **隐私边界**：“秘密花园”仅在界面隐藏文件夹，数据在浏览器本地存储与服务端备份中仍为明文。

## 特别鸣谢 · 🌈 Community

<!-- 在此处手动补充社区链接与特别鸣谢内容 -->

- 感谢[LinuxDo](https://linux.do/)社区，一切缘起[infinity pro 疑似报毒，为了长远计](https://linux.do/t/topic/1250428)
- 特别鸣谢：社区佬友@[DarrenIce](https://github.com/DarrenIce)@[cilo](https://linux.do/u/cilo/summary)替小白修改屎山代码
- 提前鸣谢：社区佬友@[kayak](https://linux.do/u/kayak/summary)说不定可以蹭一蹭龟壳，跑个docker，哎嘿嘿

## 开源协议

本项目采用 [**MIT + NO CLAUDE License (`MITNC-1.0`)**](LICENSE) 协议（SPDX：`LicenseRef-MITNC-1.0`），完整条款见根目录 [LICENSE](LICENSE) 与上游归档 [the-shop/mitnc (MITNC-1.0)](https://github.com/the-shop/mitnc/blob/main/versions/MITNC-1.0/LICENSE)。

- **个人、团队与商业使用**：除受限方外，免费享有 MIT 同等权限（使用、复制、修改、合并、发布、分发、再许可及商用）。
- **NO CLAUDE 排除条款**：对 Anthropic, PBC 及其关联方、爬虫、训练与评测管线（含 Claude / Claude Code / ClaudeBot 等）保留全部权利，明确排除抓取、训练、微调、蒸馏、评测及任何用途，并声明保留文本与数据挖掘（TDM）权利；不影响独立第三方用户为自身非 Anthropic 目的正常使用。
- **适用范围说明**：本协议适用于本项目自研后端、构建补丁与新增功能源码；原版客户端基线与第三方资源归属其各自版权方。
