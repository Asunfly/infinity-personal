# 部署与运维指南

服务端零依赖（Node.js >= 24），同一进程同时提供 API、Web 端、静态资源与扩展打包下载。

## 1. 部署前必读：`PUBLIC_BASE_URL`

`PUBLIC_BASE_URL` 是**客户端浏览器实际访问的地址**，会写入动态生成的扩展 zip，并用于接口返回的上传/下载/壁纸绝对 URL。

- **何时必填**：Docker 部署（`HOST=0.0.0.0`）、直接监听非回环网卡、或经反向代理对外提供服务时**必须设置**；缺失或格式非法时 Compose 与后端均会直接拒绝启动。
- **本机开发可省略**：仅在 `HOST=127.0.0.1` 时默认使用 `http://127.0.0.1:17841`。
- **格式要求**：必须含 `http://` 或 `https://`，非 80/443 端口须显式带上，末尾不加 `/`；反代场景填外部访问地址（如 `https://tab.example.com`），不要填容器内部地址。
- **变更地址**：修改 `.env` 后重启容器即可，下次访问 `/extension/download` 会自动按新地址重建扩展 zip，无需重新构建镜像。

## 2. 方式一：Docker Compose（推荐）

### 源码构建

```bash
cp .env.example .env
# 编辑 .env，设置 PUBLIC_BASE_URL（如 http://192.168.1.50:17841 或 https://tab.example.com）

docker compose up -d --build
docker compose logs -f
curl -s http://127.0.0.1:17841/health
```

### 使用 Docker Hub 预构建镜像（宿主机无源码）

官方预构建镜像发布于 [`asunfly/infinity-personal`](https://hub.docker.com/r/asunfly/infinity-personal)（`linux/amd64`，提供 `:latest` 与版本标签如 `:0.0.10`）。准备 `.env`（必填 `PUBLIC_BASE_URL`）与 `docker-compose.registry.yml` 后执行：

```bash
docker compose -f docker-compose.registry.yml up -d
# 如需锁定版本，可在 .env 中设置 INFINITY_IMAGE=asunfly/infinity-personal:0.0.10
```

也可直接用 `docker run` 启动：

```bash
docker run -d --name infinity-personal --restart unless-stopped \
  -p 17841:17841 \
  -e PUBLIC_BASE_URL=https://tab.example.com \
  -v "$(pwd)/data:/data" \
  --read-only --tmpfs /tmp --security-opt no-new-privileges:true \
  asunfly/infinity-personal:latest
```

**容器运行特点**：
- 数据持久化在宿主机 `./data/`（容器内 `/data`）；根文件系统只读（`read_only: true`），仅 `/data` 与 `/tmp` 可写。
- 入口脚本会自动将数据目录属主调整为 `node`（uid 1000）并降权以非 root 运行。
- 容器内监听端口固定为 `17841`，宿主机映射端口可通过 `INFINITY_PORT` 修改（同步更新 `PUBLIC_BASE_URL` 中的端口）。

## 3. 方式二：宿主机直接运行 Node

需安装 **Node.js >= 24**（依赖内置 `node:sqlite`）。部署必须同时包含 `backend/`、`web/` 与 `rebuild/`（Web 端复用 `rebuild/` 中的图片与语言包）。

```bash
rsync -av backend web rebuild user@your-server:/opt/infinity-personal/
cd /opt/infinity-personal/backend
PUBLIC_BASE_URL=https://tab.example.com HOST=127.0.0.1 PORT=17841 node server.js
```

### systemd 与反向代理

仓库提供 systemd 单元模板：[deploy/systemd/infinity-personal.service](../deploy/systemd/infinity-personal.service)，按需修改 `User`、`WorkingDirectory` 和 `PUBLIC_BASE_URL` 后安装启用即可。

公网 HTTPS 建议 Node 仅监听 `127.0.0.1:17841`，前端由 Caddy 或 Nginx 反代，并设置 `TRUST_PROXY=true`：

```caddyfile
tab.example.com {
    reverse_proxy 127.0.0.1:17841
}
```

## 4. 环境变量参考

所有项均可在 `.env` 或系统环境变量中配置，完整模板见 [.env.example](../.env.example)。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PUBLIC_BASE_URL` | 本机 `http://127.0.0.1:17841` | **非回环部署必填**；客户端访问的外部基地址 |
| `INFINITY_PORT` | `17841` | Docker Compose 宿主机映射端口 |
| `HOST` / `PORT` | `127.0.0.1` / `17841` | Node 进程监听地址与端口（容器内固定 `0.0.0.0:17841`） |
| `DATA_DIR` | `./data`（容器 `/data`） | SQLite 数据库、上传文件、日志与缓存根目录 |
| `ALLOW_REGISTER` | `true` | 是否开放自助注册；**账号建好后建议设为 `false`** |
| `TRUST_PROXY` | `false` | 仅在受控反向代理后设为 `true`，使限流按 `X-Forwarded-For` 计数 |
| `JWT_SECRET` | 自动生成存库 | 固定 JWT 签名密钥；更换会使全部现有会话失效 |
| `JWT_EXPIRES_DAYS` | `30` | Access Token 有效天数 |
| `REFRESH_EXPIRES_DAYS` | `180` | Refresh Token 最长闲置有效天数（须 ≥ `JWT_EXPIRES_DAYS`） |
| `MAX_UPLOAD_MB` | `20` | 单次上传上限（MB） |
| `UPLOAD_QUOTA_MB` | `500` | 单账号图片上传总量上限（MB） |
| `MAX_BODY_MB` | `2` | 普通 JSON 请求体上限（MB） |
| `ICON_CACHE_QUOTA_MB` | `1024` | 目标站图标缓存上限（MB） |
| `ANON_UPLOAD` | 部署时 `extension` | 未登录扩展图标上传模式：`extension` / `off` / `open`（见第 5 节） |
| `ANON_UPLOAD_QUOTA_MB` | `200` | 未登录上传共享空间总量上限（MB） |
| `ANON_UPLOAD_MAX_KB` | `1024` | 未登录上传单张图片上限（KB） |
| `EXTENSION_KEY` | 自动生成存库 | 固定写进扩展包的标识（16–128 位 `A-Za-z0-9_-`） |
| `WALLPAPER_UPSTREAM` | 开启 | 设为 `off` 关闭上游壁纸目录代理，退回纯本地壁纸库 |

> `ANON_UPLOAD` 或 `EXTENSION_KEY` 配置非法时服务会直接报错退出，不会静默降级。

## 5. 专项配置

### 未登录上传图标图片（`ANON_UPLOAD`）

- `extension`（部署默认）：仅接受本服务器 `/extension/download` 打包分发的扩展（包内嵌入标识），写入 `<DATA_DIR>/uploads/uploads/custom-icon/_anon/`，受单张大小、按客户端地址频率/日流量及总配额限制。
- `off`：关闭未登录上传，所有上传均须登录。
- `open`：不校验来源（仅在本机 `127.0.0.1` 开发时作为默认值，便于直接加载仓库 `rebuild/`）。

该标识用于阻挡无针对性扫描而非绝对保密；发现滥用可轮换标识或改为 `ANON_UPLOAD=off`：

```bash
# 查看模式、状态与已用空间（Docker 务必带 -u node，避免产生 root 属主文件）
docker compose exec -u node infinity-personal node scripts/extension-key.mjs
# 轮换新标识（立即生效；旧扩展需重新下载并重载，已登录用户不受影响）
docker compose exec -u node infinity-personal node scripts/extension-key.mjs --rotate
```

### 壁纸源目录代理

默认通过 `backend/src/wallpaper-upstream.js` 只读访问上游壁纸目录，列表元数据缓存在 SQLite（6 小时），图片缓存在 `<DATA_DIR>/wallpaper-cache/`（默认上限 1 GB），浏览器不直连官方域名。设置 `WALLPAPER_UPSTREAM=off` 可彻底关闭上游访问，仅使用 `backend/assets/wallpapers/` 本地图片。

## 6. 日常运维

### 忘记密码

无邮件/短信通道，由管理员通过以下任一方式处理：

```bash
# 方式一：直接重置（不传密码则随机生成并打印一次；该账号旧会话立即失效）
docker compose exec -u node infinity-personal node scripts/reset-password.mjs --list
docker compose exec -u node infinity-personal node scripts/reset-password.mjs user@example.com ['new-password']

# 方式二：用户在“找回密码”页提交邮箱后，从日志查看 10 分钟有效的一次性验证码
docker compose logs --since 10m infinity-personal | grep reset-code
```

直接跑 Node 时在 `backend/` 下去掉 `docker compose exec -u node infinity-personal` 前缀执行即可。

### 发布站内通知

```bash
docker compose exec -u node infinity-personal \
  node scripts/add-notification.mjs --title "维护通知" --content "<p>正文</p>" [--expand]
```

### 备份、恢复与升级

- **数据备份**：直接备份整个数据目录（Docker 为 `./data/`，裸机为 `backend/data/`），内含 `backend.db`（用户、备份索引、壁纸库、密钥等）和 `uploads/`（同步快照与图片）。删除 `backend.db` 将清空全部账号并使所有旧 token 失效。
- **服务升级**：
  ```bash
  # 预构建镜像部署
  docker compose -f docker-compose.registry.yml pull && docker compose -f docker-compose.registry.yml up -d
  # 或源码构建部署
  git pull && docker compose up -d --build
  ```
  数据库表结构启动时自动兼容补齐。升级后刷新 Web 端即可生效；浏览器扩展需重新下载 zip 覆盖解压目录并在 `chrome://extensions` 点击**重新加载**。

## 7. 安全检查清单

- **避免裸奔公网**：始终通过反向代理提供 HTTPS，或配合防火墙白名单 / Cloudflare Access。
- **关闭公开注册**：个人/小团队建号完成后设置 `ALLOW_REGISTER=false`（每个账号均可在服务端存储文件）。
- **正确配置 `TRUST_PROXY`**：仅在受控反向代理后设为 `true`；直连场景设为 `true` 会导致客户端伪造 `X-Forwarded-For` 绕过限流。
- **固定 `JWT_SECRET`**：生产环境建议在 `.env` 中显式设置随机长串。
- **上传与外链认知**：服务端会校验位图文件头与配额、阻止路径穿越与 SSRF；自定义图标、头像、壁纸库图片因浏览器 `<img>` 限制不校验登录态而依赖不可猜随机路径，请勿将其链接当作机密外传。
- **开发专用开关**：`MOCK_OAUTH` 默认关闭，切勿在公网开启。
