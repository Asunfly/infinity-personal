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
- 容器里的服务进程以非 root 的 `node` 用户运行：入口脚本先把数据卷的属主交给 `node`
  （旧版本以 root 写入的数据会在第一次启动时自动改属主），再降权启动；根文件系统只读，
  只有 `/data` 和 `/tmp` 可写。宿主机上 `./data` 的属主因此会变成 uid 1000。
- 容器端口固定 17841，宿主机端口可用 `INFINITY_PORT` 改：
  `INFINITY_PORT=8080 docker compose up -d`。改了宿主机端口后
  `PUBLIC_BASE_URL` 也要带上新端口。
- 升级：`git pull && docker compose up -d --build`。数据不会丢，数据库结构在启动时自动补齐。
  Web 端刷新页面即是新版；浏览器扩展需要重新下载 zip、解压覆盖原目录，
  并在 `chrome://extensions` 点该扩展的“重新加载”（只重启浏览器不会换掉旧的后台脚本）。
- 升级到 0.0.4 之后：壁纸收藏/点赞、自建壁纸库在服务端修正，旧扩展不用动就恢复正常；
  “不登录也能把本地图片用作图标”需要 0.0.4 的扩展包（里面带这台服务器的标识），
  没重新下载的旧扩展仍然提示先登录。
- 2026-12-05 的修正（版本号仍是 0.0.4，客户端没有变化）：登录后往笔记里插图不再提示“图片上传失败”。
  修正在服务端，已安装的扩展和网页版不用动。修正前失败的那些上传，文件其实已经存进
  `uploads/uploads/infinity-notes-img/<账号>/`，没有任何笔记引用它们，但占该账号的配额。
- 升级到 0.0.5 之后：笔记里的图片除了点按钮，还可以粘贴（`Ctrl+V` / `⌘V`）和把图片文件拖进面板；
  多端同步新增按模块并发校验（`expected_revs` / `store_revs` / `fresh_revs`）、快照结转完整性保护与
  取消插图配额即时回收（`POST /v2/upload/discard`）。服务端会自动创建/回填新增同步元数据表，无须手工迁移；
  升级后请务必刷新 Web 端并重新下载加载最新版浏览器扩展（旧扩展的纯点击笔记回退已由服务端拦截，但完整离线同步与三路合并需新版客户端）。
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

## 可选配置（环境变量，写在 `.env` 里）

| 变量 | 默认 | 说明 |
|---|---|---|
| `ALLOW_REGISTER` | `true` | 是否开放自助注册。账号建好后建议设为 `false`：每个账号都能往服务器上存备份和图片 |
| `TRUST_PROXY` | `false` | 只有在你自己控制的反向代理后面才设 `true`，此时限流按 `X-Forwarded-For` 识别客户端 |
| `MAX_UPLOAD_MB` | `20` | 单次上传上限（图标、壁纸、备份文件） |
| `UPLOAD_QUOTA_MB` | `500` | 每个账号的图片总量上限（自定义图标、笔记图片、壁纸、头像） |
| `ANON_UPLOAD` | 部署时 `extension` | 未登录时能不能把本地图片用作图标，见下面“未登录上传图标图片”。`extension`：只接受本服务器分发的扩展；`off`：必须登录；`open`：不校验来源 |
| `ANON_UPLOAD_QUOTA_MB` | `200` | 未登录上传的图片总量上限（所有人共用） |
| `ANON_UPLOAD_MAX_KB` | `1024` | 未登录上传的单张图片上限 |
| `EXTENSION_KEY` | 自动生成 | 固定写进扩展包的标识（16–128 位字母、数字、`_`、`-`）；不设则生成一次存入 SQLite |
| `JWT_SECRET` | 自动生成 | 固定 JWT 签名密钥；不设则生成一次存入 SQLite |
| `INFINITY_PORT` | `17841` | 宿主机端口（容器内固定 17841） |

改完执行 `docker compose up -d` 生效。直接跑 Node 时同名环境变量同样有效，另有
`MAX_BODY_MB`（普通请求体上限，默认 2）、`ICON_CACHE_QUOTA_MB`（图标缓存上限，默认 1024）、
`JWT_EXPIRES_DAYS`（默认 30）、`REFRESH_EXPIRES_DAYS`（默认 180，保持登录的最长闲置天数）。
`ANON_UPLOAD` 或 `EXTENSION_KEY` 写错时服务拒绝启动并说明原因，不会悄悄换成别的模式。

## 未登录上传图标图片

扩展不登录也能用：添加和编辑图标、工具栏弹窗、自定义搜索引擎都可以选一张本地图片当图标。
图片要存到服务器上换成链接（和官方一样），所以服务器得决定收谁的图。

- **已登录**：图片存进该账号自己的目录，计入账号的 `UPLOAD_QUOTA_MB`。扩展和网页版都一样。
- **未登录**：只有扩展能传，图片存进所有人共用的一块空间
  （`<DATA_DIR>/uploads/uploads/custom-icon/_anon/`）。网页版按登录使用，未登录不能上传。

`ANON_UPLOAD` 决定未登录这一半怎么处理：

| 值 | 行为 |
|---|---|
| `extension`（部署时的默认值） | 只接受**本服务器分发的扩展**：`/extension/download` 打包时把一个标识写进扩展，扩展未登录上传时带上它，服务器核对。脚本、别的网站、别处来的扩展拿不到上传凭证 |
| `off` | 关闭未登录上传，所有上传都要登录 |
| `open` | 不核对来源。只有监听 `127.0.0.1` 且对外地址也是本机时才是默认值：这种用法直接加载仓库里的 `rebuild/`，里面没有标识 |

多人、多台设备共用一个后端时不需要额外配置：所有人下载到的是同一个扩展包，标识存在数据目录里，
重启或升级容器后不变，已经装好的扩展照常可用。

不论哪种模式，未登录上传都有这些限制（官方的上传策略是“只收图片、单张 1 MB 以内、不能覆盖已有文件、
凭证一小时有效”，这里照做，另外加了总量和频率）：

- 只收图片（按文件内容识别），单张不超过 `ANON_UPLOAD_MAX_KB`；
- 每张凭证只能往自己的随机目录里新增文件，不能覆盖，也不能写到别处；
- 每个客户端地址：10 分钟内最多取 30 次凭证、传 60 张图，一天最多 30 MB。“地址”是服务器看到的
  来源地址：Linux 上 Docker 默认的端口映射会保留每台设备自己的地址，各算各的；放在反向代理后面
  要设 `TRUST_PROXY=true`，否则所有人在服务器看来是同一个地址，共用这一份额度
  （Docker Desktop、rootless Docker 直接映射端口时也是这样）；
- 所有未登录上传合计不超过 `ANON_UPLOAD_QUOTA_MB`（文件数也有上限）。满了以后未登录上传会提示
  “请登录后再上传”，已登录上传不受影响；用量达到 80% 和 100% 时服务日志各提示一次。

要说明白的一点：这个标识是**门槛，不是秘密**。扩展包谁都能从 `/extension/download` 下载，
解开就能看到它。它挡住的是不认识这台服务器的脚本和扫描；真要有人拿它灌图，上面的频率和总量
限制了他最多能占多少空间。发现被滥用时换一个标识，或者干脆关掉：

```bash
# 查看模式、标识状态（不显示标识本身）和已用空间
docker compose exec -u node infinity-personal node scripts/extension-key.mjs
# 换一个新标识。之前下载的扩展包不能再未登录上传，需要重新下载并在 chrome://extensions 点“重新加载”；
# 已登录上传和其它功能不受影响。运行中的服务立即生效，不用重启
docker compose exec -u node infinity-personal node scripts/extension-key.mjs --rotate
```

未登录上传的图片不会自动清理：图标只记在用户自己的浏览器里，服务器不知道哪些还在用。
要腾空间可以调大 `ANON_UPLOAD_QUOTA_MB`，或者删掉 `_anon/` 目录（用了这些图的图标会变成裂图）。

## 忘记密码

这套服务没有邮件/短信通道，找回密码由管理员完成，两种办法任选：

```bash
# 办法一：直接设新密码（不给密码则随机生成并打印一次）；该账号的所有登录会话随即失效
docker compose exec -u node infinity-personal node scripts/reset-password.mjs --list
docker compose exec -u node infinity-personal node scripts/reset-password.mjs someone@example.com
docker compose exec -u node infinity-personal node scripts/reset-password.mjs someone@example.com 'new-password'

# 办法二：用户在“找回密码”页提交邮箱后，一次性验证码会写进服务日志（10 分钟内有效，只能用一次）
docker compose logs --since 10m infinity-personal | grep reset-code
```

`-u node` 让脚本以服务进程的身份运行（`docker compose exec` 默认是 root，由它新建的文件服务进程写不了）。
不用 Docker 时在 `backend/` 目录下执行 `node scripts/reset-password.mjs ...`；验证码在
`server.log`（或 systemd journal）里。固定验证码 `123456` 不能再用来重置密码。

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
- 以镜像里的 `rebuild/` 为基础，把开发地址替换成 `PUBLIC_BASE_URL`，写入本服务器的扩展标识
  （未登录上传图标图片时用，见上文），附 `README.txt`；
- 缓存目录：`<DATA_DIR>/extension-cache/`，默认在 `./data/extension-cache`；
- 缓存键 = `PUBLIC_BASE_URL + rebuild 内容哈希 + 扩展版本 + 扩展标识`。这些都不变时
  直接返回缓存；第一次下载或输入变化时构建一次，之后都是静态文件；
- 下载的扩展固定连接 `PUBLIC_BASE_URL`，换地址或换标识后需要重新下载。

安装：解压 → `chrome://extensions` → 开发者模式 → 加载已解压的扩展程序。

注意：容器镜像里必须包含 `rebuild/`、`web/` 和 `backend/`（本仓库的 Dockerfile 已经包含）。
运行中的容器不读取宿主机源码；`git pull` 只影响下一次 `docker compose up -d --build`。

## 让扩展连上它

Web 端不用改。扩展的接口地址是构建时写死的：最省事的是直接用上面的 `/extension/download`，
下载到的包已经指向这台服务器，并带有它的扩展标识。自己从源码改地址也可以（这样的扩展没有标识，
未登录时不能上传本地图片，登录后可以）：

```bash
python3 scripts/patch.py --base-url http://192.168.1.50:17841
# 或 https://tab.example.com
# 然后在 chrome://extensions 里点扩展的“重新加载”
```

`patch.py` 每次都会先从 `original/` 重新复制一份再改地址，换地址随时可以重跑。

## 数据与备份

- 全部数据都在数据目录：`backend.db`（SQLite：用户、备份记录、壁纸库、点赞、
  收藏、配色、refresh token、扩展标识等）与 `uploads/`（同步备份文件、头像、图标和壁纸库图片；
  其中 `uploads/uploads/<类型>/<账号>/` 属于各账号，`uploads/uploads/custom-icon/_anon/` 是未登录上传的图标图片）。
- 备份就是拷走整个 `data/` 目录；删掉 `backend.db` 即清空全部用户与备份记录
  （JWT 密钥也存在库里，删库后旧 token 全部失效，用户需要重新登录）。
- 云同步的每条自动备份记录都是**完整快照**（每种类型保留最近 3 条）：客户端只上传改动过的
  数据，其余部分由服务端从上一条快照继承（同一文件系统上是硬链接，不额外占空间）。
  0.0.3 之前写入的记录只含当次上传的部分，仍然可读；每个账号下一次备份时会自动补齐。
  如果某类数据（比如笔记、待办）在旧版本下很久没改过，云端可能已经没有它的副本——
  数据仍在各台设备本地：升级到 0.0.3 的客户端（Web 刷新即可，扩展需重新加载）在下一次打开页面时
  会把云端缺的那几类数据自动重新上传，不需要手工操作。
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

- **不要把它裸奔在公网。** 推荐：只监听 `127.0.0.1` + Caddy/nginx 反代（HTTPS），
  或在防火墙上只放行你自己的 IP。当前是多用户隔离实现，但仍是单机私有服务。
- 注册接口默认开放（Web 端与扩展端共用账号+密码注册页，不带验证码）。账号建好后设
  `ALLOW_REGISTER=false`；公网部署还可以叠加反向代理 Basic Auth、Cloudflare Access 或防火墙白名单。
- 走反向代理时设 `TRUST_PROXY=true`，否则所有请求在限流看来都来自代理这一个地址；
  **没有**反向代理时不要设，客户端可以伪造 `X-Forwarded-For` 绕过限流。
- 密码：客户端仍先 MD5 再传（扩展原行为），服务端在收到后再做 **scrypt**
  加盐哈希落库；数据库泄露不会直接暴露客户端摘要。
- 登录、注册、发码、上传、抓取图标等接口都有限流；登录另按账号限流。
- 上传：已登录时只能写进自己账号的目录，有单次大小和账号总量上限；未登录时只有本服务器分发的
  扩展能传图标图片，进共用空间，有单张、频率和总量上限（见“未登录上传图标图片”，`ANON_UPLOAD=off`
  可以关掉）。两种都只接受图片（按文件内容识别，不看扩展名）。笔记图片、壁纸库、头像始终要登录；
  备份文件只能通过带签名的链接下载。
- 自定义图标、头像、壁纸库图片的访问地址不带登录校验（`<img>` 和 CSS 背景无法带 token），
  靠不可猜的随机文件名保护——不要把这类链接当作保密内容分享出去。壁纸库同理：客户端读取一个库里
  的图片时不带登录态（官方也是这样），凭的是随机的库 ID；改动一个库（加图、删图、改名、删除）必须是它的主人。
- JWT 密钥默认存在 SQLite 里；部署后建议用环境变量 `JWT_SECRET` 固定一个
  随机长串，换密钥会使所有已登录 token 失效。改密码/重置密码会让该账号的旧会话全部失效。
- “秘密花园”只是把链接从界面上隐藏，数据在本机浏览器存储和服务器备份里都是明文。
