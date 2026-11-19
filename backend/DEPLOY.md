# 部署私有后端到自己的服务器

本地跑通之后，可以把整套服务（后端 + Web 端）部署到一台自己的服务器
（本地 Ubuntu、VPS、NAS 都行）。扩展需要重跑一次 `patch.py` 指向新地址；
Web 端是**同源相对地址**构建，换域名不需要重新构建。

## 方式一：Docker（推荐，尤其适合本地 Ubuntu）

仓库根目录已带 `Dockerfile` 与 `docker-compose.yml`：

```bash
cd infinity-personal

# 1. 准备环境变量（必填）
cp .env.example .env
# 编辑 .env，PUBLIC_BASE_URL 必须是客户端浏览器里能访问到的地址：
#   局域网：    http://192.168.1.50:17841
#   公网 HTTPS：https://tab.example.com
#   同一台机器：http://127.0.0.1:17841

# 2. 启动
docker compose up -d --build
docker compose logs -f          # 看启动日志
curl -s http://127.0.0.1:17841/health
```

`PUBLIC_BASE_URL` 是必填项，有两道校验：

- `docker-compose.yml` 使用 `${PUBLIC_BASE_URL:?...}`，没填时 compose 直接报错；
- 后端在 `HOST` 不是 `127.0.0.1/localhost/::1` 时，如果环境变量未设置也会拒绝启动，
  避免静默生成一个连接 `127.0.0.1` 的扩展包。

只在 127.0.0.1 本地开发时可以不设置，默认使用 `http://127.0.0.1:17841`。

使用 Docker Hub 等预构建镜像（服务器上没有源码）：

```bash
# 先按上面准备 .env
docker compose -f docker-compose.registry.yml up -d
```

`docker-compose.registry.yml` 只引用 `image:`，不包含 `build:`；把里面的
`YOUR_DOCKERHUB_USER/infinity-personal:1.0.0` 换成你推送的镜像 tag 即可。

- 数据落在 `./data/`（`backend.db`、`uploads/`、`access.log`、favicon 缓存）；
  备份整个目录即可。
- 容器端口固定 17841，宿主机端口可用 `INFINITY_PORT` 改：
  `INFINITY_PORT=8080 docker compose up -d`。改了宿主机端口后
  `PUBLIC_BASE_URL` 也要带上新端口。
- 升级：`git pull && docker compose up -d --build`。数据不会丢。
- 只在本机用也可以不开端口映射，用 `curl` 或反代访问。

## 方式二：直接跑 Node（无 Docker）

- 服务器装 Node.js >= 24（`node:sqlite` 需要 Node 24）
- 把 `backend/`、`web/`、`rebuild/` 一起拷到服务器（Web 端的图片/语言包
  复用 `rebuild/`，三者缺一不可）

```bash
# 1. 拷贝（在项目根目录执行）
rsync -av backend web rebuild user@your-server:/opt/infinity/
ssh user@your-server
cd /opt/infinity/backend

# 2. 对外地址通过环境变量传入（监听非 loopback 时必填）
export PUBLIC_BASE_URL=http://192.168.1.50:17841

# 3. 启动（监听所有网卡）
HOST=0.0.0.0 PORT=17841 node server.js
```

`config.json` 里的 `publicBaseUrl` 只作为 127.0.0.1 本地开发的兜底；一旦
`HOST` 不是 `127.0.0.1/localhost/::1`，后端会要求显式设置
`PUBLIC_BASE_URL` 环境变量，否则拒绝启动。

公网 HTTPS 建议让 Node 只监听 `127.0.0.1`，由 Caddy/nginx 反代并签证书：

```
tab.example.com {
    reverse_proxy 127.0.0.1:17841
}
```

systemd 示例：

```ini
[Unit]
Description=Infinity Pro Tab private backend
After=network.target

[Service]
Type=simple
User=your-user
WorkingDirectory=/opt/infinity/backend
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=5
Environment=PUBLIC_BASE_URL=https://tab.example.com
# 可选：固定 JWT 签名密钥（不设则自动生成并存入 SQLite）
# Environment=JWT_SECRET=<随机长串>

[Install]
WantedBy=multi-user.target
```

## 访问地址

- Web 端：`http://<服务器地址>:17841/`
- 注册（账号+密码）：`http://<服务器地址>:17841/user-register/index.html`
  也可以从 Web 端侧栏的“现在注册”进入；注册后自动登录并立即做首次备份。
- 扩展下载：`http://<服务器地址>:17841/extension/download`（Web 端“我的”抽屉的“关于”卡片里也有下载按钮）
- 健康检查：`GET /health`；服务信息：`GET /api`

## 下载浏览器扩展

扩展 zip 由**同一个后端进程**生成，不需要额外容器或构建服务：

- `GET /extension/info`：版本、将连接的后端地址、缓存信息；
- `GET /extension/download`：返回 zip；
- 以镜像里的 `rebuild/` 为基础，把开发地址替换成 `PUBLIC_BASE_URL`，附 `README.txt`；
- 缓存目录：`<DATA_DIR>/extension-cache/`，默认在 `./data/extension-cache`；
- 缓存键 = `PUBLIC_BASE_URL + rebuild 内容哈希 + 扩展版本`。地址/源码/版本不变时
  直接返回缓存；第一次下载或输入变化时构建一次，之后都是静态文件；
- 下载的扩展固定连接 `PUBLIC_BASE_URL`，换地址后需要重新下载。

安装：解压 → `chrome://extensions` → 开发者模式 → 加载已解压的扩展程序。

注意：容器镜像里必须包含 `rebuild/`、`web/` 和 `backend/`（本仓库的 Dockerfile 已经包含）。
运行中的容器不读取宿主机源码；`git pull` 只影响下一次 `docker compose up -d --build`。

## 让扩展连上它

Web 端不用改；扩展的接口地址是构建时写死的，需要重新指向：

```bash
python3 scripts/patch.py --base-url http://192.168.1.50:17841
# 或 https://tab.example.com
# 然后在 chrome://extensions 里点扩展的“重新加载”
```

`patch.py` 每次都会先从 `original/` 重新复制一份再改地址，换地址随时可以重跑。

## 数据与备份

- 全部数据都在数据目录：`backend.db`（SQLite：用户、备份记录、壁纸库、点赞、
  收藏、配色、refresh token 等）与 `uploads/`（同步备份文件、头像、投稿壁纸）。
- 备份就是拷走整个 `data/` 目录；删掉 `backend.db` 即清空全部用户与备份记录
  （JWT 密钥也存在库里，删库后旧 token 全部失效，用户需要重新登录）。
- 从旧版 `mock-server/data/db.json` 升级：第一次启动时后端会自动把 `db.json`
  导入 SQLite，并把原文件改名 `db.json.imported`。

## 壁纸源目录代理

`/v2/get_wallpaper_list`、`/v2/get_wallpapers_by_id`、`/v2/get_next_wallpaper` 会按客户端传入的
`source` 返回各自目录。后端通过 `src/wallpaper-upstream.js` 只读访问官方壁纸目录，并把图片
缓存在 `DATA_DIR/wallpaper-cache/`（Docker 下即 `/data/wallpaper-cache/`，随 volume 持久化）。
浏览器只会请求同源的 `/wallpaper/img/<hash>`，不会直连官方域名。

- 关闭上游：启动后端时设置 `WALLPAPER_UPSTREAM=off`（或 `config.json` 的
  `wallpaper.upstreamEnabled=false`）。关闭后全部壁纸使用 `assets/wallpapers/` 本地文件，
  命名源（InfinityLandscape/Unsplash 等）返回空列表。
- 缓存：列表元数据存 SQLite `kv` 表，默认 6 小时；图片默认最多 1 GB，超出后按时间清理旧文件。
- 上游是未公开接口，可能变更/限流；失败时优先返回过期缓存，没有缓存则回退本地/空列表。
- 不需要任何 API key。`THIRD-PARTY.md` §2.3 记录了这一受控例外。

## 安全提醒（请读）

- **不要把它裸奔在公网。** 推荐：只监听 `127.0.0.1` + Caddy/nginx 反代，
  或在防火墙上只放行你自己的 IP。当前是多用户隔离实现，但仍是单机私有服务。
- 注册接口是开放的（Web 端与扩展端共用账号+密码注册页，不带验证码）；
  公网部署请结合反向代理 Basic Auth、Cloudflare Access 或防火墙白名单。
- 密码：客户端仍先 MD5 再传（扩展原行为），服务端在收到后再做 **scrypt**
  加盐哈希落库；数据库泄露不会直接暴露客户端摘要。旧库里的老记录会在
  成功登录时自动升级为 scrypt。
- 登录、注册、发码接口有基础限流（每分钟 30–60 次/IP）。
- JWT 密钥默认存在 SQLite 里；部署后建议用环境变量 `JWT_SECRET` 固定一个
  随机长串，换密钥会使所有已登录 token 失效。
