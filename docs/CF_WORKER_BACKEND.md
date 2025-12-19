# CF Worker 私有化同步后端（最小实现）

> 目标：提供一个可替换 `api.infinitynewtab.com` / `infinity-api.infinitynewtab.com` 的私有后端，
> 支持“无需账号体系”的个人级同步存储。

## 1. 总体思路（最小可用）

* **存储层**：Cloudflare KV 或 D1（推荐 D1，支持结构化数据）
* **身份标识**：客户端生成 `deviceId`（存入 localStorage）即可，不需要账号登录
* **接口范围**：
  * `GET /v2/get_user_wallpaper_library`（示例保留占位返回）
  * `POST /v2/sync/pull` 读取数据
  * `POST /v2/sync/push` 写入数据
  * `GET /v2/get_ext_version`（可选，返回固定版本信息）

> 若要兼容现有客户端，可在 Worker 中增加映射层，将已有请求转发到 `sync/pull`/`sync/push`。

## 2. 项目结构（建议放在本仓库）

在仓库中新建目录：

```
backend/cf-worker/
  ├─ wrangler.toml
  ├─ package.json
  └─ src/
     └─ index.ts
```

## 3. Wrangler 配置示例

`backend/cf-worker/wrangler.toml`

```toml
name = "infinity-private-sync"
main = "src/index.ts"
compatibility_date = "2024-11-01"

# 任选其一：KV 或 D1
[[kv_namespaces]]
binding = "INFINITY_KV"
id = "<your_kv_id>"

# 若用 D1：
# [[d1_databases]]
# binding = "INFINITY_DB"
# database_name = "infinity_sync"
# database_id = "<your_d1_id>"
```

## 4. Worker 代码（KV 版示例）

`backend/cf-worker/src/index.ts`

```ts
type Env = {
  INFINITY_KV: KVNamespace;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type",
    },
  });

const getDeviceId = (req: Request) =>
  req.headers.get("x-device-id") || "anonymous";

export default {
  async fetch(req: Request, env: Env) {
    if (req.method === "OPTIONS") {
      return json({ ok: true });
    }

    const url = new URL(req.url);
    const deviceId = getDeviceId(req);

    if (url.pathname === "/v2/get_ext_version") {
      return json({ code: 0, data: { version: "11.0.13" } });
    }

    if (url.pathname === "/v2/get_user_wallpaper_library") {
      return json({ code: 0, data: { list: [] } });
    }

    if (url.pathname === "/v2/sync/pull" && req.method === "POST") {
      const data = await env.INFINITY_KV.get(`sync:${deviceId}`);
      return json({ code: 0, data: data ? JSON.parse(data) : {} });
    }

    if (url.pathname === "/v2/sync/push" && req.method === "POST") {
      const payload = await req.json();
      await env.INFINITY_KV.put(`sync:${deviceId}`, JSON.stringify(payload));
      return json({ code: 0, data: true });
    }

    return json({ code: 404, message: "not found" }, 404);
  },
};
```

## 5. 本地开发与部署步骤

1. 安装 Wrangler
   ```bash
   npm install -g wrangler
   ```

2. 登录 Cloudflare
   ```bash
   wrangler login
   ```

3. 初始化 KV（可选 D1）
   ```bash
   wrangler kv:namespace create INFINITY_KV
   ```

4. 本地运行
   ```bash
   cd backend/cf-worker
   npm install
   wrangler dev
   ```

5. 部署到 Worker
   ```bash
   wrangler publish
   ```

## 6. 客户端接入方式（与你当前改动兼容）

在扩展侧设置：

```js
chrome.storage.local.set({
  customApiBase: "https://<your-worker-domain>",
  customDataApiBase: "https://<your-worker-domain>"
});
```

然后 Worker 会接管 `api.infinitynewtab.com` 与 `infinity-api.infinitynewtab.com` 的请求。

## 7. 可选增强

* 增加 `x-device-id` 生成策略（首次启动生成 UUID 存本地）
* 增加数据分片与版本号，避免覆盖冲突
* 迁移到 D1，以支持更复杂的字段（notes/todos/wallpaper 分表）

