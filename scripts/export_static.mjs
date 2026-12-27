import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../lib/tushare.mjs";

const dashboardPath = path.join(ROOT, "data", "dashboard.json");
const distDir = path.join(ROOT, "dist");
const reportsDir = path.join(ROOT, "reports");
const archiveDir = path.join(reportsDir, "archive");

if (!fs.existsSync(dashboardPath)) {
  throw new Error("data/dashboard.json not found; run npm run compute:dashboard first");
}

const dashboard = JSON.parse(fs.readFileSync(dashboardPath, "utf8"));
if (dashboard.mode !== "live" || !Array.isArray(dashboard.indicators) || dashboard.indicators.length !== 26) {
  throw new Error("dashboard.json is not a valid 26-indicator live dashboard");
}

// ---------------------------------------------------------------------------
// 1) Self-contained static dashboard: inline CSS + data + JS so it works on
//    GitHub Pages project paths, OSS/COS, or as a single file.
// ---------------------------------------------------------------------------
let html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "public", "styles.css"), "utf8");
const appJs = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");

html = html.replace('<html lang="zh-CN">', '<html lang="zh-CN" data-static="true">');
html = html.replace('<link rel="stylesheet" href="/styles.css" />', `<style>\n${css}\n</style>`);
const payload = JSON.stringify(dashboard).replace(/</g, "\\u003c");
html = html.replace("__INITIAL_DATA__", payload);
const safeApp = appJs.replace(/<\/script/gi, "<\\/script");
html = html.replace('<script type="module" src="/app.js"></script>', `<script>\n${safeApp}\n</script>`);

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(path.join(distDir, "index.html"), html);
fs.writeFileSync(path.join(distDir, "dashboard.json"), JSON.stringify(dashboard));
fs.writeFileSync(path.join(distDir, ".nojekyll"), "");

// ---------------------------------------------------------------------------
// 2) Human-readable daily report for the repository / optional group push.
// ---------------------------------------------------------------------------
let siteUrl = (process.env.PUBLIC_SITE_URL || "").trim();
if (!siteUrl && process.env.GITHUB_REPOSITORY) {
  const [owner, repo] = process.env.GITHUB_REPOSITORY.split("/");
  if (owner && repo) {
    siteUrl = repo.toLowerCase() === `${owner.toLowerCase()}.github.io`
      ? `https://${owner}.github.io/`
      : `https://${owner}.github.io/${repo}/`;
  }
}

const esc = (s) => String(s ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
const lines = [];
lines.push(`# 情绪罗盘日报 · ${dashboard.asOf}`);
lines.push("");
lines.push(`> 数据源：Tushare Pro ｜ 生成时间：${new Date(dashboard.generatedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}`);
if (siteUrl) lines.push(`> 可视化看板：${siteUrl}`);
lines.push("");
lines.push("## 一句话结论");
lines.push("");
lines.push(`**${dashboard.headline}** — ${dashboard.stance}`);
lines.push("");
lines.push("## 五维评分");
lines.push("");
lines.push("| 维度 | 分数 | 状态 |");
lines.push("|---|---:|---|");
for (const k of ["T", "H", "F", "V", "R"]) {
  const s = dashboard.scores[k];
  lines.push(`| ${s.label} ${k} | ${Number(s.value).toFixed(1)} | ${s.state} |`);
}
lines.push("");
lines.push(`- 当前状态：${dashboard.state.title}（T=${dashboard.scores.T.value}, H=${dashboard.scores.H.value}）`);
lines.push(`- 短线情绪周期：${dashboard.cycle.stages[dashboard.cycle.stageIndex].label}`);
lines.push("");
lines.push("## 风险警报");
lines.push("");
for (const a of dashboard.alerts) {
  lines.push(`- **${a.title}**（${a.level}，${a.kind === "risk" ? "风险" : a.kind === "warn" ? "警示" : "积极"}）：${a.detail}`);
}
lines.push("");
lines.push("## 短线周期读数");
lines.push("");
lines.push("| 涨停 | 跌停 | 最高连板 | 晋级率 | 炸板率 | 昨涨停溢价 |");
lines.push("|---:|---:|---:|---:|---:|---:|");
const m = Object.fromEntries(dashboard.cycle.metrics.map((x) => [x.label, x.value]));
lines.push(`| ${m["涨停家数"]} | ${m["跌停家数"]} | ${m["最高连板"]} | ${m["晋级率"]} | ${m["炸板率"]} | ${m["昨涨停溢价"]} |`);
lines.push("");
lines.push("## 26指标明细");
lines.push("");
lines.push("| 编号 | 类别 | 指标 | 当前读数 | 分位 | 信号 | 说明 |");
lines.push("|---|---|---|---|---:|---|---|");
for (const it of dashboard.indicators) {
  lines.push(`| ${it.id} | ${esc(it.category)} | ${esc(it.name)} | ${esc(it.value)} | ${it.percentile} | ${esc(it.signal)} | ${esc(it.note)} |`);
}
lines.push("");
lines.push("## 数据说明");
lines.push("");
for (const n of dashboard.dataStatus.notes || []) lines.push(`- ${n}`);
lines.push("");
lines.push("> 本报告仅用于市场情绪与结构研究，不构成投资建议。");
lines.push("");

fs.mkdirSync(archiveDir, { recursive: true });
const report = lines.join("\n");
fs.writeFileSync(path.join(reportsDir, "latest.md"), report);
fs.writeFileSync(path.join(archiveDir, `${dashboard.asOf}.md`), report);

console.log(`[static] dist/index.html (${(fs.statSync(path.join(distDir, "index.html")).size / 1024).toFixed(1)}KB)`);
console.log(`[static] reports/latest.md + reports/archive/${dashboard.asOf}.md`);
if (siteUrl) console.log(`[static] siteUrl=${siteUrl}`);
