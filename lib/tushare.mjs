import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

export function loadToken() {
  const envPath = path.join(ROOT, ".env");
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, "utf8");
    const match = raw.match(/^\s*TUSHARE_TOKEN\s*=\s*(.+)\s*$/m);
    if (match) return match[1].trim().replace(/^['"]|['"]$/g, "");
  }
  if (process.env.TUSHARE_TOKEN) return process.env.TUSHARE_TOKEN.trim();
  throw new Error("TUSHARE_TOKEN is not configured in .env");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class RateLimiter {
  constructor(maxPerMinute) {
    this.intervalMs = 60000 / maxPerMinute;
    this.nextAt = Date.now();
  }
  async acquire() {
    const now = Date.now();
    const at = Math.max(now, this.nextAt);
    this.nextAt = at + this.intervalMs;
    if (at > now) await sleep(at - now);
  }
}

export function createTushareClient({ maxPerMinute = 420, verbose = true } = {}) {
  const token = loadToken();
  const limiter = new RateLimiter(maxPerMinute);
  let calls = 0;
  let retries = 0;

  async function api(apiName, params = {}, fields = "", { retry = 4 } = {}) {
    let lastErr = null;
    for (let attempt = 0; attempt <= retry; attempt++) {
      await limiter.acquire();
      calls++;
      try {
        const res = await fetch("https://api.tushare.pro", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ api_name: apiName, token, params, fields }),
          signal: AbortSignal.timeout(75000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.code === 0) {
          return {
            fields: json.data?.fields || [],
            items: json.data?.items || [],
          };
        }
        const msg = String(json.msg || "");
        lastErr = new Error(`${apiName} code=${json.code} msg=${msg}`);
        const retryable =
          /每分钟|频率|超过|限流|繁忙|超时|系统|稍后|timeout|rate/i.test(msg) ||
          [40203, 40204, 50000].includes(json.code);
        if (!retryable || attempt === retry) throw lastErr;
        retries++;
        const wait = Math.min(30000, 1500 * Math.pow(1.8, attempt));
        if (verbose) console.warn(`[tushare] retry ${apiName} in ${Math.round(wait / 1000)}s: ${msg.slice(0, 80)}`);
        await sleep(wait);
      } catch (err) {
        lastErr = err;
        if (attempt === retry) throw err;
        retries++;
        const wait = Math.min(20000, 1000 * Math.pow(1.7, attempt));
        if (verbose) console.warn(`[tushare] network retry ${apiName} in ${Math.round(wait / 1000)}s: ${err.message}`);
        await sleep(wait);
      }
    }
    throw lastErr || new Error(`${apiName} failed`);
  }

  return {
    api,
    stats: () => ({ calls, retries }),
  };
}

export function fieldsToIndex(fields) {
  const idx = {};
  fields.forEach((f, i) => {
    idx[f] = i;
  });
  return idx;
}

export function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function fmtDate(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

export function dashDate(s) {
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

export function parseYmd(s) {
  return new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8))));
}

export function todayShanghai() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export { ROOT };
