# CF Worker Backend

本文档描述 Cloudflare Worker 后端的同步接口约定。

## 接口参数与数据结构

### `/v2/sync/pull`

**请求头**

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `Authorization` | string | 是 | Bearer Token，例如 `Bearer <token>`。 |
| `Content-Type` | string | 是 | 固定为 `application/json`。 |
| `X-Device-Id` | string | 否 | 设备唯一标识，用于多端同步追踪。 |
| `X-Request-Id` | string | 否 | 请求唯一标识，便于排查问题。 |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `schemaVersion` | number | 是 | 数据结构版本号。 |
| `updatedAt` | string | 是 | 客户端最后一次同步时间（ISO 8601）。 |
| `payload` | object | 是 | 客户端本地数据快照，用于增量拉取判断。 |

**响应体**

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `schemaVersion` | number | 是 | 当前服务端数据结构版本。 |
| `updatedAt` | string | 是 | 服务端最新更新时间（ISO 8601）。 |
| `payload` | object | 是 | 服务端返回的最新数据快照或增量数据。 |
| `conflicts` | array | 否 | 发生冲突时返回的模块列表或详细冲突信息。 |

### `/v2/sync/push`

**请求头**

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `Authorization` | string | 是 | Bearer Token，例如 `Bearer <token>`。 |
| `Content-Type` | string | 是 | 固定为 `application/json`。 |
| `X-Device-Id` | string | 否 | 设备唯一标识，用于多端同步追踪。 |
| `X-Request-Id` | string | 否 | 请求唯一标识，便于排查问题。 |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `schemaVersion` | number | 是 | 数据结构版本号。 |
| `updatedAt` | string | 是 | 客户端数据更新时间（ISO 8601）。 |
| `payload` | object | 是 | 客户端需要推送的最新数据快照或增量。 |

**响应体**

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `schemaVersion` | number | 是 | 当前服务端数据结构版本。 |
| `updatedAt` | string | 是 | 服务端最新更新时间（ISO 8601）。 |
| `payload` | object | 是 | 服务端合并后的数据快照或确认结果。 |
| `conflicts` | array | 否 | 发生冲突时返回的模块列表或详细冲突信息。 |

### 字段结构说明

- `schemaVersion`：整数版本号，用于区分数据结构变更。
- `updatedAt`：ISO 8601 字符串时间戳（UTC），表示最近一次更新。
- `payload`：对象类型，按模块划分数据，例如 `settings`、`collections`、`history` 等。

**最小 JSON 示例**

```json
{
  "schemaVersion": 1,
  "updatedAt": "2024-01-01T00:00:00.000Z",
  "payload": {}
}
```

### 冲突处理建议

- **按 `updatedAt` 优先**：以时间戳较新的数据为准，较旧版本丢弃或进入冲突队列。
- **按模块 merge**：对 `payload` 内各模块独立合并，避免全量覆盖。
- **保留冲突信息**：将冲突模块记录在 `conflicts` 字段中，供客户端提示或人工处理。
- **可选强制覆盖策略**：在多端数据差异较大时，允许客户端发起“以本地为准”的覆盖同步。

## CF Worker 部署与测试

本节提供 **可直接部署的最小 Worker 参考实现**、以及从零到上线的步骤。若你已有后端逻辑，可仅复用部署步骤与测试方法。

### 0. 在 Cloudflare Dashboard 创建服务（图形界面）

如果你更习惯用 Cloudflare Dashboard 创建服务，可按以下步骤操作：

1. 登录 Cloudflare Dashboard。
2. 进入 **Workers & Pages** → **Overview**。
3. 点击 **Create application** → **Workers** → **Create Worker**。
4. 输入 Worker 名称（例如 `cf-sync-worker`），选择 **Deploy** 创建。
5. 进入 Worker 详情页，点击 **Quick edit**：
   - 将下方 `src/worker.ts` 示例代码粘贴进去（或粘贴你自己的实现）。
   - 点击右上角 **Save and deploy**。
6. 创建 KV：
   - 进入 **Workers & Pages** → **KV** → **Create namespace**。
   - 命名为 `SYNC_KV`，创建后会看到 `id`。
7. 绑定 KV 到 Worker：
   - 进入 Worker 详情页 → **Settings** → **Variables** → **KV Namespace Bindings**。
   - 点击 **Add binding**：
     - Variable name：`SYNC_KV`
     - KV namespace：选择刚创建的命名空间
   - 保存配置。
8. 获取服务域名：
   - 在 Worker 详情页可看到默认域名，例如
     `https://cf-sync-worker.<your-subdomain>.workers.dev`。

完成以上步骤后，直接进入「服务测试」小节执行 `curl` 即可验证服务。

### 1. 准备 Cloudflare Worker 项目

```bash
npm install -g wrangler
wrangler login
wrangler init cf-sync-worker --type=javascript
cd cf-sync-worker
```

### 2. 配置 KV 与 `wrangler.toml`

创建 KV 命名空间，用于持久化 `payload`：

```bash
wrangler kv:namespace create SYNC_KV
```

编辑 `wrangler.toml`（注意替换 `id` 与 `preview_id`）：

```toml
name = "cf-sync-worker"
main = "src/worker.ts"
compatibility_date = "2024-01-01"

[[kv_namespaces]]
binding = "SYNC_KV"
id = "YOUR_KV_ID"
preview_id = "YOUR_KV_PREVIEW_ID"
```

### 3. 最小 Worker 代码（`src/worker.ts`）

下面示例实现了 `/v2/sync/pull`、`/v2/sync/push`，并提供 `Authorization` 校验、KV 存取和 `updatedAt` 冲突优先策略。可直接部署：

```ts
export interface Env {
  SYNC_KV: KVNamespace;
}

type SyncPayload = {
  schemaVersion: number;
  updatedAt: string;
  payload: Record<string, unknown>;
};

const STORE_KEY = "sync:payload";
const AUTH_PREFIX = "Bearer ";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function unauthorized() {
  return new Response("Unauthorized", { status: 401 });
}

async function readBody(req: Request): Promise<SyncPayload> {
  return (await req.json()) as SyncPayload;
}

function isValid(payload: SyncPayload) {
  return (
    typeof payload?.schemaVersion === "number" &&
    typeof payload?.updatedAt === "string" &&
    payload?.payload &&
    typeof payload.payload === "object"
  );
}

function isNewer(a: string, b: string) {
  return new Date(a).getTime() > new Date(b).getTime();
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const auth = request.headers.get("Authorization") || "";
    if (!auth.startsWith(AUTH_PREFIX)) {
      return unauthorized();
    }

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    if (url.pathname === "/v2/sync/pull") {
      const body = await readBody(request);
      if (!isValid(body)) {
        return jsonResponse({ error: "invalid payload" }, 400);
      }

      const stored = await env.SYNC_KV.get(STORE_KEY, "json");
      if (!stored) {
        await env.SYNC_KV.put(STORE_KEY, JSON.stringify(body));
        return jsonResponse(body);
      }

      return jsonResponse(stored);
    }

    if (url.pathname === "/v2/sync/push") {
      const incoming = await readBody(request);
      if (!isValid(incoming)) {
        return jsonResponse({ error: "invalid payload" }, 400);
      }

      const stored = (await env.SYNC_KV.get(STORE_KEY, "json")) as
        | SyncPayload
        | null;

      if (!stored || isNewer(incoming.updatedAt, stored.updatedAt)) {
        await env.SYNC_KV.put(STORE_KEY, JSON.stringify(incoming));
        return jsonResponse(incoming);
      }

      return jsonResponse({
        ...stored,
        conflicts: ["updatedAt_older"],
      });
    }

    return new Response("Not Found", { status: 404 });
  },
};
```

### 4. 本地与线上部署

本地预览：

```bash
wrangler dev
```

上线部署：

```bash
wrangler deploy
```

部署完成后可在 Cloudflare Dashboard 看到 Worker 的访问域名，例如：

```
https://cf-sync-worker.<your-subdomain>.workers.dev
```

### 5. 服务测试（必做）

下面是最小可用的测试流程，确认服务可用后再替换插件配置的 API 地址。

**拉取测试**

```bash
curl -X POST "https://cf-sync-worker.<your-subdomain>.workers.dev/v2/sync/pull" \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"schemaVersion":1,"updatedAt":"2024-01-01T00:00:00.000Z","payload":{}}'
```

**推送测试**

```bash
curl -X POST "https://cf-sync-worker.<your-subdomain>.workers.dev/v2/sync/push" \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"schemaVersion":1,"updatedAt":"2024-01-02T00:00:00.000Z","payload":{"settings":{"theme":"dark"}}}'
```

**期望响应（示例）**

```json
{
  "schemaVersion": 1,
  "updatedAt": "2024-01-02T00:00:00.000Z",
  "payload": {
    "settings": {
      "theme": "dark"
    }
  }
}
```

若 `push` 的 `updatedAt` 早于服务端，响应将包含 `conflicts` 字段提示冲突。确认以上测试通过后，再修改插件的 API 地址并联调。
