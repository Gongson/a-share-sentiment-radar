import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDemoDashboard } from "./lib/demoData.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, "public");
const LIVE_DATA_PATH = path.join(__dirname, "data", "dashboard.json");

loadDotEnv();

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";

const state = {
  cached: null,
  cachedAt: 0,
  cacheTtlMs: 60_000,
};

function loadDotEnv() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

function getDashboard(force = false) {
  const now = Date.now();
  if (!force && state.cached && now - state.cachedAt < state.cacheTtlMs) {
    return state.cached;
  }
  let data = null;
  if (fs.existsSync(LIVE_DATA_PATH)) {
    try {
      const candidate = JSON.parse(fs.readFileSync(LIVE_DATA_PATH, "utf8"));
      if (candidate && candidate.mode === "live" && Array.isArray(candidate.indicators) && candidate.indicators.length === 26) {
        data = candidate;
      }
    } catch (err) {
      console.warn("[sentiment-site] live dashboard unreadable, falling back to demo:", err.message);
    }
  }
  if (!data) {
    data = buildDemoDashboard();
    data.dataStatus.tokenConfigured = Boolean(process.env.TUSHARE_TOKEN);
  }
  state.cached = data;
  state.cachedAt = now;
  return data;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === "/") rel = "/index.html";
  const filePath = path.resolve(PUBLIC_DIR, "." + rel);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=60",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    };
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

function serveIndex(res) {
  let html = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
  const payload = JSON.stringify(getDashboard()).replace(/</g, "\\u003c");
  html = html.replace("__INITIAL_DATA__", payload);
  // Inline the small no-dependency app script so first paint does not wait on a second request.
  const appJs = fs.readFileSync(path.join(PUBLIC_DIR, "app.js"), "utf8");
  html = html.replace(
    '<script type="module" src="/app.js"></script>',
    `<script>\n${appJs}\n</script>`
  );
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-cache, no-store, must-revalidate",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Length": Buffer.byteLength(html),
  });
  res.end(html);
}

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    if (pathname === "/api/health") {
      const data = getDashboard();
      return sendJson(res, 200, {
        ok: true,
        mode: data.mode,
        tokenConfigured: Boolean(process.env.TUSHARE_TOKEN),
        asOf: data.asOf,
        generatedAt: data.generatedAt,
        now: new Date().toISOString(),
      });
    }

    if (pathname === "/api/dashboard") {
      const data = getDashboard(false);
      return sendJson(res, 200, data);
    }

    if (pathname === "/api/refresh") {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, message: "Use POST" });
      const configured = Boolean(process.env.TUSHARE_TOKEN);
      const data = getDashboard(true);
      if (!configured) {
        return sendJson(res, 200, {
          ok: false,
          mode: "demo",
          message: "当前为演示数据。接入 Tushare Token 后即可刷新真实数据。",
          dashboard: data,
        });
      }
      return sendJson(res, 200, {
        ok: true,
        mode: data.mode,
        message: "已重新载入缓存数据；重新拉取行情请运行 npm run build:live",
        dashboard: data,
      });
    }

    if (pathname.startsWith("/api/")) {
      return sendJson(res, 404, { ok: false, message: "Not found" });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method not allowed");
      return;
    }
    if (pathname === "/" || pathname === "/index.html") {
      return serveIndex(res);
    }
    return serveStatic(req, res, pathname);
  } catch (err) {
    console.error("[server error]", err);
    sendJson(res, 500, { ok: false, message: "Internal server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[sentiment-site] listening on http://${HOST}:${PORT}`);
  console.log(`[sentiment-site] mode: demo${process.env.TUSHARE_TOKEN ? " (token configured, real provider pending)" : ""}`);
});

process.on("SIGINT", () => {
  console.log("\n[sentiment-site] shutting down");
  server.close(() => process.exit(0));
});
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
