# 部署私有后端到自己的服务器

本地跑通之后，可以把 `backend/` 部署到一台你自己的服务器上，让扩展连你的域名，
而不是 `127.0.0.1`。扩展本身不需要改代码，重新跑一遍 `patch.py` 指向新地址即可。

## 准备

- 一台服务器（VPS、家里的 NAS/小主机都行），装好 Node.js >= 24
  （后端零依赖，只用 Node 内置模块，其中 SQLite 需要 Node 24 才能免 flag 使用）
- 一个指向这台服务器的域名（例如 `tab.example.com`），用于 HTTPS
- 服务器上 443 端口可用

## 步骤

```bash
# 1. 把 backend/ 拷到服务器上
scp -r backend/ user@your-server:/opt/infinity-backend/
ssh user@your-server

# 2. 改配置：对外地址写你的域名
cd /opt/infinity-backend
python3 - <<'EOF'
import json
c = json.load(open("config.json"))
c["publicBaseUrl"] = "https://tab.example.com"
c["host"] = "127.0.0.1"   # 只监听本机，由反代接管 443
c["port"] = 17841
json.dump(c, open("config.json", "w"), indent=2)
EOF

# 3. 用 Caddy 反代并自动签 HTTPS 证书（推荐；没有 Caddy 可用 nginx 同理）
#    Caddyfile:
#    tab.example.com {
#        reverse_proxy 127.0.0.1:17841
#    }
#    caddy run / caddy start

# 4. 做成系统服务，开机自启（systemd，文件见下方）
sudo cp infinity-backend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now infinity-backend
curl -s https://tab.example.com/health
```

`infinity-backend.service`（放在 `/etc/systemd/system/`）：

```ini
[Unit]
Description=Infinity Pro Tab private backend
After=network.target

[Service]
Type=simple
User=your-user
WorkingDirectory=/opt/infinity-backend
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=5
# 敏感配置也可以放环境变量里，而不是写进 config.json：
# Environment=JWT_SECRET=<随机长串>

[Install]
WantedBy=multi-user.target
```

## 让扩展连上它

```bash
# 在本机项目里重新指向：
python3 scripts/patch.py --base-url https://tab.example.com
# 然后在 chrome://extensions 里点扩展的"重新加载"（或重新加载已解压的扩展程序）
```

`patch.py` 每次都会先从 `original/` 重新复制一份再改地址，所以换地址随时可以重跑，
不用担心改乱。

## 数据与备份

- 全部数据都在 `backend/data/`：`backend.db`（SQLite：用户、备份记录、壁纸库等）
  与 `uploads/`（同步上来的备份文件、头像、投稿壁纸）。
- 备份就是拷走整个 `data/` 目录；删掉 `backend.db` 即清空全部用户与备份记录
  （JWT 密钥也存在库里，删库后旧 token 全部失效，用户需要重新登录）。
- 从旧版 `mock-server/data/db.json` 升级：第一次启动时后端会自动把 `db.json`
  导入 SQLite，并把原文件改名 `db.json.imported`。

## 安全提醒（请读）

这个后端是按"自己一个人用"写的，没有做多租户隔离与限流：

- **不要直接把它暴露在公网裸奔。** 推荐做法：只监听 `127.0.0.1`，前面挂
  Caddy/nginx 反代；或者在防火墙上只放行你自己的 IP。
- 注册接口是开放的，任何人拿到地址都能注册账号；公网部署时请结合防火墙
  IP 白名单使用。
- 密码是客户端先 MD5 再传（扩展原有行为，改不了），服务端按收到的 MD5
  原样存取；不要拿常用密码注册，本地自己用即可。
- JWT 密钥默认存在 SQLite 里；部署后建议用环境变量 `JWT_SECRET` 固定一个
  随机长串，换密钥会使所有已登录 token 失效。
