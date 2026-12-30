/**
 * A backend of its own for an end-to-end test, and the extension it hands out.
 *
 * rebuild/ is wired to the development backend (http://127.0.0.1:17841), so a
 * test that needs its own server state cannot load it. The backend packages
 * the extension for whatever address it is published at
 * (/extension/download), which is also how a deployment's users get theirs:
 * tests start a backend on a throwaway port and DATA_DIR, download that
 * package and load it into the isolated browser. Zero dependencies (needs
 * the `unzip` command).
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const md5 = (s) => crypto.createHash("md5").update(s).digest("hex");

function probeFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function childExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

async function stopChild(child) {
  if (!child || childExited(child)) return;
  await new Promise((resolve) => {
    let settled = false;
    let killTimer = null;
    let giveUpTimer = null;
    const done = () => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      if (giveUpTimer) clearTimeout(giveUpTimer);
      child.off("exit", done);
      child.off("error", done);
      resolve();
    };
    child.once("exit", done);
    child.once("error", done);
    if (childExited(child)) return done();
    try { child.kill("SIGTERM"); } catch (e) { return done(); }
    killTimer = setTimeout(() => {
      if (!childExited(child)) {
        try { child.kill("SIGKILL"); } catch (e) { done(); }
      }
    }, 800);
    if (killTimer.unref) killTimer.unref();
    giveUpTimer = setTimeout(done, 2500);
    if (giveUpTimer.unref) giveUpTimer.unref();
  });
}

/** Start a backend. `env` goes on top of settings that keep it self-contained. */
export async function startBackend(env = {}) {
  const explicitPort = env && env.PORT !== undefined && String(env.PORT).trim() !== ""
    ? Number(env.PORT)
    : null;
  const maxAttempts = explicitPort ? 1 : 4;
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const port = explicitPort || await probeFreePort();
    const base = `http://127.0.0.1:${port}`;
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "inf-e2e-"));
    // BACKEND_DIR runs another checkout's backend (e.g. the previous release,
    // to see a test fail against it) with this tree's clients.
    const child = spawn(process.execPath, ["server.js"], {
      cwd: process.env.BACKEND_DIR || path.join(ROOT, "backend"),
      env: Object.assign({}, process.env, {
        PORT: String(port), HOST: "127.0.0.1", DATA_DIR: data, PUBLIC_BASE_URL: base,
        WALLPAPER_UPSTREAM: "off", ALLOW_REGISTER: "", MOCK_OAUTH: "", TRUST_PROXY: "", JWT_SECRET: "",
        ANON_UPLOAD: "", ANON_UPLOAD_QUOTA_MB: "", ANON_UPLOAD_MAX_KB: "", EXTENSION_KEY: "",
        WEB_DIR: path.join(ROOT, "web"), REBUILD_DIR: path.join(ROOT, "rebuild"),
      }, env),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    let spawnErr = null;
    child.stdout.on("data", (d) => { log += d; });
    child.stderr.on("data", (d) => { log += d; });
    child.once("error", (err) => { spawnErr = err; });

    const listenMarker = `backend listening on 127.0.0.1:${port}`;
    const dataMarker = `data dir: ${data}`;
    let up = false;
    for (let i = 0; i < 80 && !up; i++) {
      if (spawnErr || childExited(child)) {
        await sleep(30);
        break;
      }
      if (log.includes(listenMarker) && log.includes(dataMarker)) {
        try {
          const r = await fetch(`${base}/health`);
          if (r.ok && !childExited(child)) {
            const j = await r.json().catch(() => null);
            if (j && j.ok === true) {
              up = true;
              break;
            }
          }
        } catch (e) { /* retry until listening or exited */ }
      }
      await sleep(100);
    }

    if (up && !childExited(child)) {
      return {
        base, data,
        log: () => log,
        /** Requests the server answered, as "METHOD /path -> status" lines. */
        requests: () => log.split("\n").map((l) => (/\] (\w+ \S+ -> \d+)/.exec(l) || [])[1]).filter(Boolean),
        async register(email, password = "Test1234") {
          const r = await fetch(`${base}/v2/user/register`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password: md5(password) }),
          }).then((x) => x.json());
          if (!r || r.code !== 0) throw new Error(`register ${email} failed: ${JSON.stringify(r)}`);
          return r.data;
        },
        async stop() {
          await stopChild(child);
          try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* best effort */ }
        },
      };
    }

    await stopChild(child);
    try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* best effort */ }
    const detail = spawnErr ? String(spawnErr.message || spawnErr) : log.slice(-2000);
    const inUse = /EADDRINUSE|address already in use/i.test(detail);
    lastError = new Error(
      inUse
        ? `backend port ${port} already in use (EADDRINUSE):\n${detail}`
        : `backend did not start (exit=${child.exitCode}, signal=${child.signalCode}):\n${detail}`
    );
    if (!inUse || explicitPort) break;
  }
  throw lastError || new Error("backend did not start");
}

/** The same handle for a backend that is already running, e.g. a deployment
 * under test. Its log is out of reach, so requests() answers null. */
export function existingBackend(base) {
  const url = String(base).replace(/\/+$/, "");
  return {
    base: url, data: null,
    log: () => "",
    requests: () => null,
    async register(email, password = "Test1234") {
      const r = await fetch(`${url}/v2/user/register`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: md5(password) }),
      }).then((x) => x.json());
      if (!r || r.code !== 0) throw new Error(`register ${email} failed: ${JSON.stringify(r)}`);
      return r.data;
    },
    async stop() { /* not ours to stop */ },
  };
}

/** Download the extension `base` hands out and unpack it into `dir`. */
export async function fetchExtension(base, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const r = await fetch(`${base}/extension/download`);
  if (!r.ok) throw new Error(`extension download: HTTP ${r.status}`);
  const zip = path.join(dir, "extension.zip");
  fs.writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
  const out = spawnSync("unzip", ["-q", "-o", zip, "-d", dir], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(`unzip failed: ${out.stderr || out.error}`);
  fs.rmSync(zip);
  return dir;
}

/** Write a solid picture to `file`, encoded by the page's own canvas, for a
 * test that picks it in the real file chooser (needs IMAGE_HELPERS in the
 * page). `type` is "image/png" or "image/jpeg". */
export async function saveImage(page, file, color, w, h, type = "image/png") {
  const b64 = await page.eval(`(async () => {
    const bytes = new Uint8Array(await (await __img.blob(${JSON.stringify(color)}, ${w}, ${h}, ${JSON.stringify(type)})).arrayBuffer());
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  })()`);
  fs.writeFileSync(file, Buffer.from(b64, "base64"));
  return file;
}

/* Runs in the page: a solid picture of the given size as a File/Blob (a PNG
 * unless another type is named). */
export const IMAGE_HELPERS = `
window.__img = window.__img || {
  async blob(color, w, h, type) {
    const c = document.createElement("canvas");
    c.width = w || 240; c.height = h || 240;
    const g = c.getContext("2d");
    g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
    return new Promise((r) => c.toBlob(r, type || "image/png", 0.9));
  },
  async file(name, color, w, h) {
    return new File([await this.blob(color, w, h)], name, { type: "image/png" });
  },
  /** What the address answers: status and content type, read through an <img>-like fetch. */
  async probe(url) {
    try { const r = await fetch(url, { cache: "no-store" }); return { status: r.status, type: r.headers.get("content-type") || "" }; }
    catch (e) { return { status: 0, type: String(e) }; }
  },
};
true`;
