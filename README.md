# Infinity Pro Tab v11.0.41 — 一比一还原 + 私有后端

来源：用户提供的 `infinitypro.zip`（Chrome 网上应用店下载的 CRX 解包，5.0 MB），
扩展本体为 Manifest V3 的 Infinity Pro Tab（新标签页），版本 11.0.41。

## 一句话结论

扩展 335 个文件**除 19 个被改地址的文件外全部字节不变**；服务端接口全部指向
私有后端服务（默认 `http://127.0.0.1:17841`，可部署到自己的域名），登录、同步、壁纸、天气等均已实现；
在 Chromium 里实测：还原版新标签页完整渲染、0 报错、0 失败请求；
原版在同一台机器上因连不上真实后端，图标全部空白、83 个请求失败。

## 目录

```
infinity-pro-tab/
├── original/wemark/        原包解包，一刀未动（对照基准）
├── original/web/           官方 Web 版原始构建（inftab.com，2026-11-17 快照）
├── rebuild/                还原版扩展本体（仅改了接口地址；压缩形态）
├── clean/                  干净版源码：rebuild 全量排版后，可读、可改、可运行（改代码在这里）
├── web/                    Web 端（由 scripts/patch-web.py 从 original/web 生成，同源相对地址）
├── backend/               私有后端服务（零依赖 Node，Node >= 24）
│   ├── server.js           入口；路由在 src/routes.js
│   ├── config.json         配置：端口、对外地址、JWT 有效期（环境变量可覆盖）
│   ├── src/                config / http / db(SQLite) / auth / routes / ratelimit
│   ├── src/extension-package.js  按 PUBLIC_BASE_URL 生成扩展 zip 并缓存
│   ├── src/zip.js          零依赖 ZIP 写入器
│   ├── DEPLOY.md           部署到服务器（Docker / systemd + Caddy HTTPS）
│   ├── start.sh / stop.sh  启动 / 停止
│   ├── data/               backend.db（SQLite）、uploads/、access.log
│   └── assets/             本地图片资源
├── Dockerfile              Docker 镜像（backend + web + rebuild）
├── docker-compose.yml      一条命令起服务，数据挂载到 ./data
├── docker-compose.registry.yml  使用 Docker Hub 预构建镜像的示例
├── .env.example            PUBLIC_BASE_URL 必填示例
├── analysis/               DEV-GUIDE.md、PHASE2-PLAN.md、api-map.md 等
├── scripts/
│   ├── patch.py            扩展地址替换 / 去官方依赖脚本（可重复跑）
│   ├── patch-web.py        Web 端生成脚本（同源相对地址 + 去官方依赖 + 账密注册页）
│   ├── patch_sites.py      两端共用的补丁：添加/编辑链接的“文件夹”选项、秘密花园、同步 base、笔记粘贴/拖拽插图
│   ├── web-src/private-sites.js  上述功能的实现（新标签页、弹窗、service worker 共用一份）
│   ├── test-backend.sh     后端到端测试
│   ├── audit-auth.mjs      官方登录边界（原始包里的 _auth）对比后端守卫和我们的补丁
│   ├── test-security.mjs   安全回归（路径穿越、上传鉴权、找回密码、SSRF 等，自起临时实例）
│   ├── test-upload*.mjs    未登录上传图标图片：模式与限额（接口）、真实扩展里的上传
│   ├── test-wallpaper.mjs  壁纸收藏/点赞/自建壁纸库，跨刷新和退出登录（真实扩展 + 临时实例）
│   ├── test-notes.mjs      笔记插图：按钮、粘贴、拖拽，未登录/登录，各种窗口大小和手机（真实扩展 + Web + 临时实例）
│   ├── test-sync.mjs       备份快照回归（每条备份记录都是完整快照，自起临时实例）
│   ├── test-sync-web.mjs   云端缺失数据由客户端自动补回（真实 Web 客户端 + 临时实例）
│   ├── test-multiuser.mjs  多用户隔离 / refresh token 测试
│   ├── test-web.mjs        Web 端端到端测试（注册→自动登录→首次备份）
│   ├── test-sites*.mjs     文件夹选项 + 秘密花园：Web、扩展、Web↔扩展跨端同步、单元测试
│   ├── lib/                浏览器测试用的 CDP 驱动（独立的无头 Chrome for Testing）
│   └── verify-*.mjs        扩展 / 无 Infinity 残留 / 回归验证
├── verify-rebuild.png      还原版新标签页截图
└── verify-original.png     原版新标签页截图（真实后端不可达）
```

## 怎么用

```bash
# 1. 启动私有后端（已在运行就不用重复起）
cd backend && ./start.sh        # 监听 http://127.0.0.1:17841

# 2. 在 Chrome 里加载还原版扩展
#    chrome://extensions → 打开"开发者模式" → "加载已解压的扩展程序"
#    → 选择 infinity-personal/rebuild 目录
#    新开标签页就是 Infinity 新标签页。

# 3. 停止服务
cd backend && ./stop.sh
```

换地址：扩展要连部署在服务器上的后端时，**从那台服务器下载扩展**（Web 端“我的 → 关于”，或
`/extension/download`）。也可以在本机跑 `python3 scripts/patch.py --base-url https://你的域名`
重新指向，再在 `chrome://extensions` 里点扩展的"重新加载"；但这样改出来的扩展不带服务器的标识，
未登录时不能把本地图片用作图标（登录后可以）。部署步骤见 `backend/DEPLOY.md`。

登录说明（扩展）：扩展端与 Web 端使用**同一套账号+密码注册页**（`/user-register/index.html`），
不再需要邮箱/图形验证码；注册成功自动登录并写入扩展的本地会话。
第三方登录（Google/Facebook/QQ/微信/微博）已按 Web 端策略隐藏，扫码登录不支持，请用邮箱+密码登录。
扩展侧边抽屉“我的”里有“关于”卡片（默认展开，显示版本号，无下载按钮）。

## 部署必填项：PUBLIC_BASE_URL

`PUBLIC_BASE_URL` 是**客户端浏览器实际访问的地址**（局域网 IP 或 HTTPS 域名）。
它会被写进下载的扩展包，也会用于后端返回的同步上传/备份下载/头像/壁纸等绝对 URL。

必须设置的情况：

- Docker 部署（`HOST=0.0.0.0`）；
- 直接跑 Node 但监听非 loopback 地址；
- 通过反向代理对外提供服务。

不需要设置的情况：

- 只在本机 `127.0.0.1` 开发（默认 `http://127.0.0.1:17841`）。

示例：

```bash
# 局域网直连
PUBLIC_BASE_URL=http://192.168.20.183:17841

# 反代 HTTPS（生产推荐）
PUBLIC_BASE_URL=https://tab.example.com

# 本机开发，可省略
PUBLIC_BASE_URL=http://127.0.0.1:17841
```

Docker 推荐用 `.env`：

```bash
cp .env.example .env
# 编辑 .env 里的 PUBLIC_BASE_URL
docker compose up -d --build
```

校验行为：

- `docker-compose.yml` / `docker-compose.registry.yml` 未设置时直接拒绝启动；
- 后端在 `HOST` 不是 `127.0.0.1/localhost/::1` 且环境变量缺失或不是合法
  `http(s)://` 地址时，打印 FATAL 并退出；
- 本地 `HOST=127.0.0.1` 开发保持默认值，不受影响。

注意事项：

- 必须带协议，端口不是 80/443 时要带上，末尾不要加 `/`；
- 反代场景填**外部地址**（如 `https://tab.example.com`），不要填容器内部的
  `127.0.0.1:17841`；
- 地址改变后重启容器即可；下一次下载扩展会自动生成新 zip，不需要重新构建镜像；
- 地址错误会导致扩展/客户端去连 `127.0.0.1`，表现为图标空白、同步上传或备份下载失败。

## Web 端（2026-11-17 新增）

Web 端就是同一套新标签页 UI 的浏览器版，和扩展共用同一个后端、同一份 7-key 备份数据
（site / setting / wallpaper / searcher / todo / note / weather）。

```bash
# 后端跑起来后，浏览器直接打开：
http://127.0.0.1:17841/

# 账号+密码注册（不需要邮箱验证码）：
http://127.0.0.1:17841/user-register/index.html
```

- 注册页从登录弹窗的“现在注册”进入；Web 与扩展共用同一个账号+密码页面，注册成功会写好各自的本地会话
  （Web 为 localforage/IndexedDB 的 `store-user`，扩展为 localStorage 的 `store-user` 加 IndexedDB 的 `store-sync`），
  自动登录并立即上传首次备份。
- 登录弹窗仍是**账号（邮箱/手机号）+ 密码**；按当前决定暂时没有邮件、短信和第三方登录，
  登录弹窗里的第三方登录区块已移除。
- 已有扩展备份的账号在 Web 端登录后会自动拉取并合并远端备份；Web 端的数据改动也会
  自动备份回同一账号。
- 构建：`web/` 由 `scripts/patch-web.py` 从 `original/web/`（官方 Web 版快照）生成，
  接口/CDN 全部改成**同源相对地址**（`/v2`、`/cdn/...`），所以同一份构建可以跑在
  127.0.0.1、局域网 IP 或 https 域名下，换地址不用重新构建。
- 去官方依赖与扩展同一策略：ICP、联盟披露、官方推广卡片、QQ/微信/移动端二维码、
  第三方登录、Infinity Games/Infinitytab 默认图标、GA 上报、AI 聊天入口都已移除。
- Web 端共用 `rebuild/` 里的图片、图标和 `_locales` 语言包（文件名是内容哈希，两端一致）。
- 发布即生效：bundle 文件名是官方的内容哈希，打补丁后并不会变，而脚本允许浏览器缓存 10 分钟。
  所以构建时给页面里的脚本地址和 webpack 运行时拼出的 chunk 地址都加了 `?v=<VERSION>`，
  页面本身不缓存——升级后浏览器在一次刷新内整体切到新版，不会出现“新页面 + 旧 chunk”的混合状态。

Web 端测试（后端需已启动）：

```bash
cd backend && npm run test:web     # 或 node scripts/test-web.mjs
```

它会用独立 Chrome for Testing profile 打开 Web 端、注册新账号、检查自动登录和首次备份
（7 个 key、文件非空、`/oss-upload` 全 200、`/v2/sync/done` 200），并断言 0 console 异常、
0 失败请求。不会影响你日常使用的 Chrome。

## 添加到文件夹 / 秘密花园（2026-11-22 新增，扩展 + Web）

**添加链接时选择文件夹。** “自定义网站”对话框、图标编辑面板和扩展工具栏弹窗里多了一个
“文件夹”下拉框：

- 默认“不放入文件夹”，效果与以前完全相同（追加到当前页末尾）；
- 选了某个文件夹，链接直接放进该文件夹；
- 编辑已有链接时下拉框显示它当前所在的文件夹，改选即可移入/移出/换文件夹
  （普通文件夹只剩一个链接时照旧自动解散，和拖拽出文件夹的行为一致）；
- 下拉框里**始终有“秘密花园”**，不随开关状态变化。

**秘密花园。** “设置 → 视图”里新增“秘密花园”开关：

- 打开：桌面上出现一个名为“秘密花园”的文件夹，用法与普通文件夹相同；
- 关闭：这个文件夹连同里面的链接从桌面消失（不在 `sites` 里，搜索、翻页都看不到）；
- 再打开：回到关闭前的位置，内容不变；
- 关闭期间仍可把链接添加/移动到秘密花园，会提示“已添加到秘密花园（当前已隐藏…）”；
- 秘密花园不会因为清空而自动解散。右键菜单的“解散文件夹 / 删除文件夹”对它照常生效
  （链接回到桌面，或在确认后被删除），但开关开着时会立刻补回一个空的秘密花园；想让它从桌面消失，用开关。

数据怎么存：文件夹有固定标识（`uuid: folder-secret-garden`）。显示时它就是 `siteStore.sites`
里的一个普通文件夹；隐藏时整体移到 `siteStore.secretGarden = { folder, pos }`。两者都在
`site` 这个备份 key 里，所以随云同步走：在一端隐藏/显示/增删链接，其它设备下次打开页面时跟随
（开关本身在 `setting` key 里）。旧版客户端（不认识这个字段）上传的备份不会删掉其它设备上的秘密花园。

首次同步（登录，或把云同步关掉后重新打开）时，本机和云端的秘密花园会**合并保留**，不管弹窗里选的是
“使用云端数据”“保留本地数据”还是“合并”：花园通常处于隐藏状态，如果跟着可见数据的选择整体丢掉其中一边，
用户根本看不到自己丢了什么（选“保留本地数据”还会把其它设备上的隐藏链接一并删掉）。首次同步完成之后，
和其它数据一样以云端最新备份为准。

注意：秘密花园是“从界面上藏起来”，不是加密。链接仍以明文存在本机浏览器存储和服务器的备份文件里。

实现方式：行为全部在 `scripts/web-src/private-sites.js`（`window.__IPS`），`scripts/patch_sites.py`
只往压缩后的官方 bundle 里插入很小的调用点；每个插入点都按出现次数断言，上游代码变了构建会直接失败。

```bash
cd backend
npm run test:sites              # Web 端
npm run test:sites:extension    # 扩展（新标签页 + 工具栏弹窗 + service worker）
npm run test:sites:sync         # Web ↔ 扩展，经真实备份跨端同步
node --test ../scripts/test-sites-unit.mjs
```

## 笔记插图：粘贴和拖拽（2026-12-08 新增，0.0.5，扩展 + Web）

官方只能点工具栏的插图按钮选文件。现在用鼠标键盘的设备上多了两种方式，最后走的都是编辑器给按钮用的
那条上传流程，所以大小上限、需要登录、图片的存放位置都和按钮一样：

| 方式 | 怎么用 | 图片放在哪 |
|---|---|---|
| 粘贴 | 光标在笔记正文里，按粘贴键（Windows / Linux 是 `Ctrl+V`，macOS 是 `⌘V`），或用右键菜单里的“粘贴” | 光标所在位置 |
| 拖拽 | 把图片文件从文件管理器（或别的窗口）拖到笔记面板上松手，可以一次拖多张 | 落在正文里就放在落点；落在面板其它地方放到笔记末尾 |

- **不用区分系统的快捷键。** 代码监听的是浏览器的粘贴事件，不是某个按键：哪个系统的粘贴键、菜单里的粘贴
  都会触发它。只有插图按钮上的提示（鼠标停在按钮上出现）会写出按键，按当前系统显示 `Ctrl+V` 或 `⌘V`。
- **粘贴的是文字还是图片。** 从 Word、Excel 复制文字时，剪贴板里除了文字还带一张“文字的截图”，
  这种按文字粘贴，和以前一样；截图、复制的图片文件、在浏览器里“复制图片”则按图片上传
  （以前“复制图片”粘进来的是原网页的图片地址，对方一删就没了，现在存到自己的账号里）。
- **拖拽时的反馈。** 文件拖到面板上方时面板出现一个虚线框：“松开鼠标，把图片插入笔记”；拖的不是图片时
  显示“只能插入 PNG、JPG、GIF、WebP 图片”，松手不会有任何动作（以前文件落在面板上正文以外的地方，
  浏览器会自己把这个文件打开）。虚线框画在侧边面板内部，跟着面板的大小和“设置 → 视图”里的侧边栏缩放走。
- **格式。** PNG、JPG、GIF、WebP。只是名字像图片、内容打不开的文件会被拒绝，同一批里其它图片照常插入。
- **未登录**时粘贴和拖拽也只提示登录，和按钮一样。
- **手机上没有这两种方式**（没有鼠标类的精确指针时不启用，面板保持原样），只用按钮。

顺带修了手机上的一个排版问题（网页版，窗口宽度 620px 以内）：笔记稍长一点（几张图就够）时，
正文区域会被内容撑得比屏幕还高，笔记后半截和底部工具栏都被裁掉、够不着。现在正文在自己的区域里滚动，
工具栏始终在屏幕内。

实现：`scripts/web-src/private-sites.js` 的 `attachNotes`，`scripts/patch_sites.py` 在笔记面板首次渲染处
插入一个调用点；手机排版在 `scripts/web-src/private-web.js`。**扩展需要重新下载 0.0.5 的包才有这两种方式**
（Web 端刷新即可）。

```bash
cd backend
npm run test:notes              # 真实扩展 + Web + 手机尺寸：按钮、粘贴、拖拽、各种窗口大小和缩放
node --test ../scripts/test-sites-unit.mjs
```

## 不登录也能用；登录用于同步（2026-11-23，0.0.4）

目标和官方扩展一致：**不登录时大部分功能可用，登录只用于云同步和少数必须绑定账号的功能。**
“不登录”只是没有账号会话，页面照样请求后端（图标库、天气、壁纸、搜索引擎列表等）。

| | 扩展 | Web 端 |
|---|---|---|
| 添加/编辑图标、文件夹、秘密花园、设置、待办、笔记、天气、壁纸、搜索引擎、本地备份导入导出 | 不登录可用 | 需要登录（官方网页版的做法：页面上的操作基本都要先登录，数据随账号同步） |
| 用本地图片当图标 | 不登录可用 | 登录后可用 |
| 云同步、笔记插图、壁纸收藏/点赞、自建壁纸库、账号资料 | 需要登录 | 需要登录 |

**本地图片当图标是怎么存的。** 图片要上传到后端换成链接（官方也是如此，不做本地 base64 兜底）：

- 已登录：存进该账号自己的目录，计入账号配额；
- 未登录（仅扩展）：存进一块共用空间。部署在服务器上时，后端只接受**它自己分发的扩展**
  （`/extension/download` 打包时写入一个标识，上传时核对），并限制单张大小、每个客户端地址的频率和总量。

官方对未登录上传的策略是“只收图片、单张 1 MB 以内、不能覆盖、凭证一小时有效”，谁来要凭证都给；
图片存在自己的服务器上就不能这么宽，所以多了“只认本服务器的扩展”和总量上限。
开关、限额、换标识的办法见 [`backend/DEPLOY.md`](backend/DEPLOY.md) 的“未登录上传图标图片”。

**怎么判断一个接口该不该要登录。** 官方客户端只在调用上显式标了 `_auth` 时才带登录态，其余调用无论
是否登录都不带；所以官方不带 `_auth` 调用的接口，后端必须允许无会话访问，否则对所有人都不通
（0.0.3 及之前的本地图标上传、自建壁纸库读取就是这样坏的）。`scripts/audit-auth.mjs` 解析原始包，
把这条边界和后端的登录守卫、以及我们补丁改动过的标记逐条对比；完整梳理见
[`analysis/login-audit.md`](analysis/login-audit.md)。

同一版里按官方的数据形状对齐了壁纸的账号功能（0.0.3 及之前刷新页面后会丢）：收藏/点赞列表、
自建壁纸库的图片列表与封面、按库轮换壁纸、“最近使用 / 我的收藏”里的壁纸库图片。

**笔记里的图片（2026-12-05 修正）。** 笔记插图要登录（官方如此）：图片存进账号自己的目录，地址写进笔记，
随笔记同步。未登录时点插图按钮只提示“此功能需要登录之后使用”，不打开文件选择框，也不发请求。
登录后的上传从 0.0.3 起一直提示“图片上传失败”：编辑器上传完用返回 `key` 的第三段当文件名去找刚插入的图，
而 0.0.3 把上传目录按账号隔离成 `uploads/<类型>/<uid>/<文件名>` 之后，第三段成了账号 ID，
编辑器找不到图就把它删掉并报错（文件其实已经存下）。现在上传接口对笔记图片返回不含 `uploads/` 的 key，
第三段重新是文件名。改动只在服务端，已安装的扩展不用重新下载。经过见
[`analysis/login-audit.md`](analysis/login-audit.md) 第 8 节。

```bash
cd backend
npm run audit:auth              # 官方登录边界 vs 后端守卫 vs 我们的补丁
npm run test:upload             # 未登录上传的各种模式和限额、上传返回的 key（自起临时实例）
npm run test:upload:extension   # 真实扩展：未登录/登录/换账号时的图标上传
npm run test:wallpaper          # 真实扩展：收藏、点赞、自建壁纸库，跨刷新和退出登录
npm run test:notes              # 真实扩展 + Web：笔记插图（按钮、粘贴、拖拽），未登录/登录/刷新/云端副本/换账号
```

## 云同步的备份记录是完整快照（2026-11-22 修正）

客户端在第一次备份之后只上传**发生变化的** key（比如只传 `site`），而服务端每种类型只保留最近
3 条记录。修正前每条记录只含当次上传的 key：连续改 3 次图标后，含 `setting` / `note` / `todo`
/ `wallpaper` 的那条完整记录就被清掉了，云端只剩 `site`，新设备登录只能恢复出一部分数据，
“恢复到某个备份节点”也只恢复一个 key。

现在的规则（`backend/src/routes.js` 的 backup snapshots 一段，`scripts/test-sync.mjs` 覆盖）：

- `/v2/sync/done` 提交时，本次没上传的 key 从最新快照继承（同盘硬链接，不占额外空间），
  所以每条记录都是当时的完整状态，清理旧记录不会丢 key；
- 记录按**提交顺序**排序：两台设备同时备份时，后完成的那次是最新状态，并包含先完成那次的改动；
- `/v2/sync/download_url?id=latest` 可带 `base=<本机已同步到的记录>`：只返回这之后上传过的 key，
  本机尚未备份的其它改动不会被云端旧数据盖掉；不带 `base`（新设备、旧客户端）或记录已被清理时返回全部；
- 修正前写入的旧记录照常可读：`latest` 会在现存记录里逐 key 取最新的一份，下一次备份自动补齐成完整快照。
- 修正前已经被清出云端的 key 会自动补回：`/v2/sync/list` 在 `meta.missing` 里列出云端没有副本的 key，
  客户端完成同步后把本机的那几份数据重新上传一次（`scripts/test-sync-web.mjs` 用真实 Web 客户端验证）。
  这种“补回”不算改动：其它已同步的设备不会被它覆盖，各自保留本机数据；只有新登录的设备会拿到它。

同步时机没有变（官方设计）：改动约 4 秒后上传；其它设备在**打开新页面时**拉取。
同一个 key 被两台设备各自修改时后提交者覆盖先提交者，不做合并。

## 下载浏览器扩展（由后端按当前地址生成）

Web 端侧边抽屉“我的”里有一张默认展开的“关于”卡片，显示当前 Web 版本号和
“下载浏览器扩展”按钮；也可以直接访问：

```text
GET /extension/download   下载 zip
GET /extension/info       查看版本、将连接的后端地址、缓存大小
```

生成逻辑在 `backend/src/extension-package.js`：

- 以仓库里的 `rebuild/` 为基础（已去官方依赖），把后端地址替换成
  `PUBLIC_BASE_URL`，写入本服务器的扩展标识（未登录时上传图标图片用，见上文），
  并附一份 `README.txt` 安装说明；
- 生成结果缓存在 `data/extension-cache/`，缓存键 =
  `PUBLIC_BASE_URL + rebuild 内容哈希 + 扩展版本 + 扩展标识`；
- 这些都没变时直接返回缓存，**不是每次下载都重建**；
  换域名/换版本/换标识/`git pull` 后第一次下载会自动重建；
- 同一个后端进程同时提供 Web、API、备份文件和扩展下载，不需要额外容器或构建服务。

安装步骤（zip 里的 README 也有）：

1. 解压到一个固定目录；
2. 打开 `chrome://extensions`（Edge 为 `edge://extensions`）；
3. 开启“开发者模式”；
4. “加载已解压的扩展程序” → 选择解压后的文件夹。

下载的扩展会固定连接下载时服务器上的 `PUBLIC_BASE_URL`；换了后端地址需要重新下载。

升级扩展：把新 zip 解压覆盖到原目录，然后在 `chrome://extensions` 点该扩展卡片上的**“重新加载”**。
只重启浏览器不够——Chrome 会继续运行旧版的后台 service worker，直到点了重新加载
（实测如此；这期间新页面 + 旧 service worker 仍可用，从工具栏弹窗添加到文件夹/秘密花园的链接
会由新标签页补做归位）。本地数据保留。换一个目录加载等于全新安装，登录后从云端恢复。

验证：

```bash
cd backend
npm run test:extension     # 或 BASE_URL=http://192.168.20.183:17841 node ../scripts/test-extension-download.mjs
```

## Docker 部署（本地 Ubuntu）

仓库根目录已带 `Dockerfile` 和 `docker-compose.yml`，镜像里包含 backend + web + rebuild：

```bash
cp .env.example .env
# 编辑 .env：PUBLIC_BASE_URL 填客户端浏览器实际访问的地址
#   局域网直连：http://192.168.20.183:17841
#   反代 HTTPS：https://tab.example.com
docker compose up -d --build
docker compose logs -f
curl -s http://127.0.0.1:17841/health
```

`PUBLIC_BASE_URL` 是必填项：compose 在未设置时会直接拒绝启动；后端在
`HOST` 不是 loopback 时也会拒绝启动，避免静默生成连接 `127.0.0.1` 的扩展包。

使用 Docker Hub 预构建镜像（服务器上没有源码）时：

```bash
docker compose -f docker-compose.registry.yml up -d
```

数据在 `./data/`（SQLite、上传备份、日志、扩展 zip 缓存），升级用
`git pull && docker compose up -d --build`。
完整步骤（端口、反代、systemd、备份）见 [`backend/DEPLOY.md`](backend/DEPLOY.md)。

## 独立部署 / 去 Infinity 官方依赖

本分支已经按“私有化独立部署”清理过一轮：

- **不再依赖任何 Infinity 官方域名/CDN/API/商店页/遥测**（唯一受控例外：后端壁纸源目录代理，见
  `THIRD-PARTY.md` §2.3；客户端仍然只访问本后端，图片经 `/wallpaper/img/<hash>` 本地缓存后返回）。
  扩展里残留的官方链接、ICP、QQ 群、捐赠、分享、关注、移动版二维码、评分入口、错误上报、uninstall URL、manifest `update_url` 都已移除或改到私有实现。
- **资源本地化**：favicon 改为后端 `/favicon/<host>.png` 代理；旧的 Infinity 壁纸/Bing 图片地址改为本地 `/assets/...`；缺的图标/教程/壁纸源预览已补到 `backend/assets/`。
- **默认站点与搜索链接**：去掉了 Infinity Games/Infinitytab 和联盟/推广 ID；淘宝/京东/携程等默认站点改为干净官网；搜索 URL 去掉了 `isource=infinity` 等跟踪参数。
- **第三方服务**：Bing 每日图、Open-Meteo、目标站 favicon/标题抓取等公共无 key 服务继续使用；需要独立申请 client id/secret 的 OAuth、邮件/短信、Unsplash 等列在 [`THIRD-PARTY.md`](THIRD-PARTY.md)。
- **添加面板**：17 个分类的默认内容是构建期从官方 `get-icons` 抓取的前 5 页快照
  （`backend/src/site-catalog.snapshot.json`，约 1,800 条），运行时只读本地；
  天气/待办/笔记/设置/历史/书签/扩展管理/壁纸库等内置应用在本地目录里维护。
  Web 端点历史/书签/扩展管理会提示安装浏览器扩展（原客户端的 `IS_WEB` 分支）。
- **产品名保留**：按当前决定仍叫 Infinity Pro Tab，界面上的 “Infinity” 品牌文案保留；这次只去依赖/官方链接/遥测。

校验：

```bash
node scripts/verify-no-infinity.mjs   # 扫描 rebuild/ clean/ backend，发现官方域名/联盟参数/遥测即失败
```

扩展侧改动全部写在 `scripts/patch.py` 的 `debrand()` 里，`rebuild/` 每次由 `original/` 重新生成；改完执行：

```bash
bash scripts/regenerate-clean.sh
```

会重新生成 `rebuild/` 和 `clean/`（beautify + rename），并做语法检查。`clean/` 是可读源码，真正加载的是 `rebuild/`。

发布/打包插件前执行：

```bash
bash scripts/build-release.sh
```

脚本会先把根目录 `VERSION` 的 patch 版本 +1，再重建 `rebuild/`、`clean/`、`web/`，最后跑去依赖校验。扩展 manifest、关于页、Web `BUILD-INFO.json` 和下载 zip 的版本都读取同一个 `VERSION`；不要手工改各 bundle 里的版本号。日常测试直接跑 `regenerate-clean.sh`，不要用发布脚本，避免无意义升版本。

> 已有 profile 注意：默认站点只在首次安装/新 profile 生效；已有用户的 siteStore 和 `backend/data/uploads/sync/...` 历史备份里可能仍保存旧链接。干净部署建议从空 `backend/data` 开始，或清空扩展站点数据/旧同步节点后重新登录。

## 后端多用户与安全（2026-11-17 起，2026-11-22 加固）

- 账号、备份、壁纸库/点赞/收藏/配色均按 `uid` 隔离；`scripts/test-multiuser.mjs` 覆盖双用户互相看不到/下不到备份、跨用户删除被拒、
  壁纸库只有主人能改、refresh token 伪造被拒。读取一个壁纸库里的图片凭的是随机的库 ID，不带登录态（官方客户端就是这样调用的）。
- 密码落库为 **scrypt 加盐哈希**（客户端仍按扩展原行为先传 MD5，服务端收到后再哈希）。
- access token 是 JWT（默认 30 天），refresh token 是不透明随机串、落库只存 SHA-256、用一次换一次，
  默认 180 天有效（必须比 access token 长，否则两者同时过期，每 30 天被登出一次）。
  同一浏览器的多个页面会拿同一个 refresh token 同时来换，所以刚换过的 token 在 20 秒内仍可再换一次；
  改密码会立即作废该账号的全部 token（无宽限）。
- `/files/sync/...` 备份文件必须带 `/v2/sync/download_url` 签发的 `sig`（HMAC，绑定完整 key，1 小时有效）。

2026-11-22 的安全复查修掉的问题（`scripts/test-security.mjs` 逐项回归）：

| 问题 | 修正 |
|---|---|
| `/files/..%2Fbackend.db` 等 URL 编码的 `..` 能读走数据库、源码 | 所有读路径统一 `normalizeKey` + `safeJoin`，`/files/` 只开放 sync / uploads / avatars / wallpapers 四个根 |
| 上传 key、文件名可以带 `..` 写到任意位置；备份参数能触发递归删除 | key 规范化后再校验前缀；备份的 `type` / `record_time` / `keys` 走白名单 |
| **自定义图标上传**：上传凭证的前缀是所有账号共用的 `uploads/<类型>/`，任何登录用户都能覆盖别人的图片，`type` 还能带 `..`；`/v2/upload_wallpaper` 完全不需要登录 | 凭证只允许写 `uploads/<类型>/<本人 uid>/`，`type` 走白名单；壁纸/头像上传必须登录且文件名由服务端生成；不同用途的 token（上传/下载/mock）互不通用 |
| 上传内容不校验，可传 HTML/SVG 再从同源打开执行脚本 | 只接受按文件头识别出的位图（png/jpg/gif/webp/ico/bmp/avif），响应带 `nosniff` + 沙箱 CSP，无法识别的一律按附件下载 |
| 上传没有大小和总量限制 | 单次 20 MB（`MAX_UPLOAD_MB`），每账号图片 500 MB（`UPLOAD_QUOTA_MB`），普通 JSON 请求 2 MB |
| （0.0.4）未登录不能上传图标图片，而官方可以 | 未登录的扩展可以上传，但只限本服务器分发的扩展，存进有总量上限的共用空间；每张凭证只能往自己的随机目录新增文件（`scripts/test-upload.mjs`）。`ANON_UPLOAD=off` 可恢复为必须登录 |
| 找回密码用固定验证码 `123456`，知道邮箱就能改别人密码 | 改为随机一次性验证码（10 分钟、5 次尝试），写入服务端日志由管理员转告；另有 `backend/scripts/reset-password.mjs` |
| mock 第三方登录对任何人开放，可登录共享账号 | 默认关闭（`MOCK_OAUTH=true` 才开，仅供开发） |
| 改密码后旧 token 仍然有效 | 改密/重置即作废全部 access / refresh token |
| 抓取图标/标题的 SSRF 防护可被 DNS 重绑定、跳转、IP 写法绕过 | 改为在建立连接时校验解析结果（含每一跳重定向），限制响应大小 |
| 登录/发码限流只按 IP 且可被伪造的 `X-Forwarded-For` 绕过 | 默认不信任代理头（`TRUST_PROXY=true` 才读），登录另按账号限流 |
| 容器内以 root 运行 | 入口脚本降权到 `node` 用户，根文件系统只读，`no-new-privileges` |

仍然是私有服务级的部分：注册页/绑定页的验证码仍是固定值（`VERIFY_CODE`，只用于这些旧页面，不能重置密码）；
没有邮件/短信通道；SQLite 单机。公网部署请放在反向代理之后，并在账号建好后设 `ALLOW_REGISTER=false`。

## 还原的办法（诚实版）

这包是 webpack 编译产物，**原始变量名和注释在打包时已经丢了，无法逐字找回**。
做到的一比一是：

- 全部 335 个文件原样保留，只改了 19 个文件里的**接口地址字面量**（见下表），
  不改任何逻辑；`diff -r original/wemark rebuild` 只列出这 19 个文件。
  > 注：这 19 个文件指最初的“接口地址还原”步骤；2026-11-16 的私有化清理（去官方链接/遥测/联盟参数/默认站点）会额外改动若干文件，见上面的“独立部署 / 去 Infinity 官方依赖”一节。
- 服务端行为按 `analysis/api-map.md` 里从代码中确认的请求/响应字段实现，
  客户端读什么字段，私有后端就返回什么字段。

### 地址替换表（scripts/patch.py，全是字面量替换，先长后短）

| 原地址 | 改为 | 命中文件数 |
|---|---|---|
| `https://api.inftab.com/v2` | `http://127.0.0.1:17841/v2` | 11 |
| `https://api-infinitynewtab-com.test690.com/v2`（测试分支） | 同上 | 10 |
| `https://api.inftab.com`（裸地址） | `http://127.0.0.1:17841` | 10 |
| `https://api-infinitynewtab-com.test690.com`（裸地址） | 同上 | 10 |
| `https://infinity-api.infinitynewtab.com`（老版 V1） | `http://127.0.0.1:17841/inf` | 11 |
| `https://weatheroffer.com/api/extfans`（天气） | `http://127.0.0.1:17841/weather` | 11 |
| `https://infinityicon.infinitynewtab.com`（图标 CDN） | `http://127.0.0.1:17841/cdn/icon` | 260 处 |
| `https://infinitypro-img.infinitynewtab.com`（图片 CDN） | `http://127.0.0.1:17841/cdn/img` | 20 处 |
| `https://infinity-permanent.infinitynewtab.com`（搜索引擎 logo 等） | `http://127.0.0.1:17841/cdn/permanent` | 31 处 |

刻意保留的公共第三方服务：`suggestion.baidu.com`（搜索建议）、`google.com`（搜索/建议）、
`mail.google.com`（可选 Gmail 未读提醒）；Bing 每日图、Open-Meteo 天气/城市搜索由
`backend/` 调用。原先保留的 `inftab.com` / `privacy.inftab.com` / `favicon.infinitynewtab.com`
/ `clients2.google.com`（manifest update_url）已在 2026-11-16 的私有化清理中移除或改到本地实现；
OAuth、邮件/短信、Unsplash 等需要独立申请的凭据见 [`THIRD-PARTY.md`](THIRD-PARTY.md)。

### 私有后端实现范围（`backend/`，零依赖 Node，SQLite 持久化）

- P0：`GET /search/list-tn`、登录/注册、`POST /refresh_token`、
  `GET /user/get_user_profile`、同步三段式（`/sync/token` → OSS 直传 → `/sync/done`，
  `/sync/list` → `/sync/download_url` → 文件直链 GET）。
- P1：壁纸列表/随机/必应/下一张/点赞/收藏/壁纸库/自定义配色；找回/重置/改密
  （重置码为随机一次性码，见上一节）；注册/绑定页验证码（固定值）、图形验证码、区号列表；绑定/解绑；注销。
- P2：天气（定位/预报/城市搜索）、图标搜索、通知列表、上传凭证 + OSS 直传、
  头像上传、V1 老用户恢复（`recovery-pro` / `recover_basic`，返回空数据包）。
  报错上报接口 `/v2/collect` 已在 2026-11-16 移除。
- 静态资源：146 个官方 CDN 原图已下载到本地按原路径提供；缺失的天气状态图标、
  教程图、壁纸源预览、设置动画预览等已补到 `backend/assets/cdn/...`，只有真正
  未知的动态 CDN 路径才回退本地占位图；8 张本地壁纸由 `scripts/gen-images.py` 生成。
- token 是真 JWT（HS256，30 天过期），`exp` 前 60 秒起客户端会自动调刷新接口
  （refresh token 180 天）；
  无 token 或 token 失效时按客户端约定返回 `code 3010`（不返回 HTTP 401，
  客户端只认 `code`）。数据存在 SQLite（`backend/data/backend.db`），
  用户、备份记录、壁纸库、点赞/收藏、配色各一张表；配置见 `backend/config.json`
  （端口、对外地址、JWT 有效期、LLM 接入），环境变量可覆盖。

## 验证结果（2026-11-13，Chromium 157 无头实测）

- 私有后端：`scripts/test-backend.sh` 全流程通过——注册→登录→取资料→刷新 token→
  同步上传（token→OSS→done）→列表→下载地址→文件取回内容一致；壁纸/天气/
  验证码/区号/CDN 真实文件与占位回退均 200。数据已从 JSON 文件迁移到 SQLite，
  同一脚本在重构后的后端上重新跑过，全绿。
- 扩展加载：还原版新标签页完整渲染（搜索框、18 个图标、壁纸、风车），
  控制台 0 报错、网络 0 失败；启动时按预期命中私有后端的
  `/v2/search/list-tn` 与 `/v2/notification/list`（见 `backend/data/access.log`）。
- 真实注册页走通：用无头 Chromium 以真实鼠标/键盘事件驱动注册页——图形验证码
  123456 → 邮箱 → 发码（`get_register_code2`）→ 邮箱验证码 123456 → 验码
  （`inspce_code`）→ 设密码 → 注册成功跳到设置昵称页；随后新开标签页已登录，
  无 AI 按钮、无 AI 快捷图标、无控制台报错、无失败请求（脚本 `scripts/verify-register2.mjs`）。
  注意：测试邮箱必须带合法后缀（如 `@example.com`），`@local` 会被页面的邮箱格式校验拦下。
- 原版对照：同一台机器上原版 83 个请求 `ERR_CONNECTION_RESET`，图标全部空白。
  注意：原版在能上网的机器上是正常的，这里的对照只说明本机离线环境下
  还原版 + 私有后端反而完整可用。
- 2026-11-16 私有化清理后复验：`npm test` 全绿，`node scripts/verify-no-infinity.mjs`
  0 命中；fresh profile 加载 `rebuild/` 后 0 console error、0 失败请求、无任何
  Infinity 域名请求；默认站点/搜索参数干净，“我的”面板无官方卡片/ICP/二维码；
  壁纸源与设置预览图正常加载。
- 2026-11-17 天气契约复验：fresh profile 添加“上海”后 `/weather/forecast` 返回
  `forecast.items`，面板正常显示当前天气、7 天 items 和本地天气图标；城市搜索、
  city/locate 的 `city` 字段也已修复。

## 未覆盖与已知限制

- **AI 聊天已删除（用户决定，2026-11-13）**：`chatai/`（84 个文件）已从还原版扩展里删掉，
  新标签页里的 AI 入口（右上角按钮、登录后自动添加 AI 快捷图标、AI 升级提示）已全部失效；
  后端也不含任何 AI 路由。`original/` 里还保留着原包的 chatai/ 作为未改动的对照基准，
  `patch.py` 每次重跑都会重新删掉它并重新做失效处理。
- 注册接口的响应形状是按登录同款推断的（注册页代码里未逐字段展开），
  见 `analysis/api-map.md` §6；但 2026-11-13 已用真实注册页走通全流程（图形验证码→邮箱验证码→设密码→跳到设置昵称页），注册本身已验证。
- `/verify/get_token_img` 返回的 `data` 字段名未在代码里完全展开，
  后端同时返回了 `img` / `url` / `src` / `token` / `code` 五个别名。
- 壁纸源现在按 `source` 返回各自目录：`InfinityLandscape`/`Infinity`/Bing/Unsplash 等由后端代理上游目录，
  图片下载到 `backend/data/wallpaper-cache/` 后经 `/wallpaper/img/<hash>` 返回；浏览器不会直连官方域名。
  设置 `WALLPAPER_UPSTREAM=off` 可退回纯本地模式（全部源只读 `assets/wallpapers/`，命名源为空）。
  图标、搜索引擎 logo、按钮等小图仍是原官方 CDN 素材的本地副本。
- 天气使用 Open-Meteo 的 daily 数据，暂不含湿度/气压，天气详情里这两项显示“暂无数据”；
  如需完整展示，后续可改用 hourly 数据聚合。
- 同步上传存在后端磁盘（`backend/data/uploads/`），换机器需连同
  `backend/data/` 一起拷走；删掉 `data/backend.db` 即清空全部用户与备份
  （JWT 密钥也在库里，删库后旧 token 全部失效）。
- `background.js` 是 manifest 未引用的 MV2 残留死代码，原样保留，未删除。
- 2026-11-13 修复过的两个响应形状坑（已回归进 `scripts/test-backend.sh`）：
  `/v2/notification/list` 的 `data` 是 `{list: []}` 而不是数组（错了会在启动时抛 `undefined.map`）；
  `/v2/get_user_wallpaper_library_items(_by_id)` 的 `data` 是原始数组（客户端自己包成 `{items, count}`）。
  另外，后端对所有 JSON 响应回显请求方的 `Origin` 并带 `Access-Control-Allow-Credentials`
  （注册页的发码接口带 `withCredentials`，回 `*` 会被浏览器直接拦掉）；图形验证码
  `/v2/verify/get_img` 返回真实 PNG 字节（返回 JSON 会被浏览器的 ORB 拦掉，图裂开）。
