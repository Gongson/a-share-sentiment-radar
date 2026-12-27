# 情绪罗盘 · A股中短期情绪与结构看板

基于 26 个日频盘面指标的 A 股情绪/结构可视化网站。已接入 **Tushare Pro 实盘数据**（10000 积分档），并保留演示数据作为无 Token 时的回退。

## 运行

要求 Node.js 24+（使用内置 `fetch`；无运行时第三方依赖）。前端是原生 HTML/CSS/JS + SVG 图表。

```bash
cd sentiment-site
node server.mjs
```

打开 `http://127.0.0.1:8787/`。服务默认监听 `0.0.0.0:8787`。
如果 `data/dashboard.json` 存在，服务会自动加载真实数据；否则回退 `lib/demoData.mjs` 的演示数据。

## 目录

- `server.mjs`：静态文件 + JSON API（`/api/dashboard`、`/api/health`、`/api/refresh`）
- `lib/scoring.mjs`：26 指标 → T/H/F/V/R 评分与状态判定
- `lib/tushare.mjs`：Tushare Pro API 客户端、限速与重试
- `lib/compute_dashboard.mjs`：从原始历史数据计算 26 指标、评分、历史走势与警报
- `lib/demoData.mjs`：演示数据（明确标记为 Demo）
- `scripts/fetch_history.mjs`：真实数据拉取管线，输出 `data/raw_history.json`
- `data/raw_history.json`：拉取后的原始聚合与成分数据（约 0.9MB，不保存逐笔）
- `data/dashboard.json`：前端使用的最终看板数据
- `public/`：无框架前端
- `.env`：`TUSHARE_TOKEN=...`（只在服务端读取，不会发到浏览器）
- `CURRENT_URL.txt`：当前公网隧道地址（会随隧道重启变化）

## 真实数据管线

```bash
npm run fetch:data         # 拉取 1000 个交易日 + 必要的前置数据，约 10–15 分钟
npm run compute:dashboard  # 计算指标并写入 data/dashboard.json（秒级）
npm run build:live         # 两步合并
npm run start              # 启动网站
```

当前取数口径：

- 1000 个交易日（约 4 年），前 250 日为预热；指标分位窗口约 750 个交易日（约 3 年），估值分位 10 年
- 默认截止日：Asia/Shanghai 21:00 之后取当天，否则取前一天；可用 `ASOF_DATE=YYYY-MM-DD` 覆盖。建议交易日 21:30 后运行刷新，以覆盖当日日线、资金流和龙虎榜数据。
- 标的范围：沪深 A 股（不含北交所）
- 使用的 Tushare 接口：`trade_cal`、`daily`、`daily_basic`、`adj_factor`、`moneyflow`、`limit_list_d`、`margin`、`index_daily`、`index_dailybasic`、`fut_basic`、`fut_mapping`、`fut_daily`、`top_inst`、`index_member_all`、`fund_portfolio`

### 计算约定

- 复权价 = `daily.close × adj_factor`；自由流通市值 = `daily_basic.close × free_share × 10`（千元）
- 涨跌停/炸板/连板：来自 `limit_list_d`，剔除 ST 与北交所，连板高度与晋级率由连续涨停集合重新计算
- 资金流：`moneyflow` 的超大单+大单净额，20 日累计
- 两融：`margin` 的 SSE+SZSE 合计；若最新交易日交易所数据未齐，用最近完整披露日顺延，并在页面注明
- 核心抱团：取最新可得公募季报（当前为 2026Q3）持仓市值前 50 只股票，作为等权篮子；历史回看存在事后选择偏差
- 指数估值：沪深 300 的 `index_dailybasic` 的 PE_TTM / PB，10 年分位
- 期货基差：IF/IH/IC/IM 主力连续映射到具体合约，按 `(F/S−1)×365/剩余自然日` 年化，取四品种均值
- 龙虎榜：`top_inst` 按「股票+席位+买卖金额」去重后，汇总机构专用与全部席位净买入

## 评分口径

- 情绪温度 `T = 0.30×量能 + 0.40×宽度 + 0.15×杠杆 + 0.15×资金/预期`
- 结构健康 `H`：等权扩散、成交集中度、行业拥挤度、抱团热度的反面
- 脆弱性 `F`：换手率、两融水位、融资买入占比、成交集中度、行业拥挤度、抱团热度
- 估值安全垫 `V = 100 − mean(PE分位, PB分位)`
- 波动与分歧 `R`：波动率、振幅/极端日频率、横截面离散度、风格分化绝对值
- 独立警报：1.5 天量/地量、3.3 融资净买入背离、5.5 龙虎榜席位

## GitHub Pages 固定网址（方案 B）

仓库已包含：

- `.github/workflows/daily-pages.yml`：每日北京时间 21:00（UTC 13:00）自动运行并部署 Pages
- `scripts/export_static.mjs`：把 `dashboard.json` 内嵌进单文件静态看板，并生成 Markdown 日报
- 本地命令：`npm run export:static`、`npm run build:pages`

启用步骤：

1. 新建一个空的 **公开** GitHub 仓库（私有仓库的 Pages 可能需要付费方案）。本地 `sentiment-site` 已初始化为 `main` 分支并完成首次提交；确认 `.env` 没有被提交（`.gitignore` 已忽略），然后推送：
   ```bash
   cd sentiment-site
   git remote add origin https://github.com/<你的用户名>/<仓库名>.git
   git push -u origin main
   ```
2. 仓库 `Settings → Secrets and variables → Actions → New repository secret`，新增 `TUSHARE_TOKEN`，值为你的 Tushare Token。
3. 仓库 `Settings → Pages → Build and deployment → Source` 选择 **GitHub Actions**。
4. 打开 `Actions → Daily sentiment dashboard → Run workflow` 手动运行一次，确认抓取、计算、提交和部署都成功。
5. 部署完成后的固定地址通常是 `https://<用户名>.github.io/<仓库名>/`；可在 Pages 设置里绑定自定义域名并开启 HTTPS。

每天自动产生的内容：

- `dist/index.html`：自包含静态看板（内联 CSS/JS/数据），通过 Pages 发布；别人打开的就是当前这套可视化看板
- `data/dashboard.json`：最新看板数据
- `reports/latest.md`、`reports/archive/<日期>.md`：Markdown 日报，便于在仓库里直接阅读

注意：

- 如果“Commit dashboard data and report”步骤报权限不足，到 `Settings → Actions → General → Workflow permissions` 选择 **Read and write permissions** 后重新运行。
- Actions 使用仓库 Secrets 读取 Tushare Token，不写入代码或前端。
- GitHub Actions 定时任务可能延迟几分钟；日期截止规则已按北京时间 21:00 处理。
- 静态看板的刷新按钮只重新载入当前快照；真正更新由 Actions 每日跑管线完成。
- GitHub Pages 在中国大陆的访问可能不稳定；`dist/` 只有 `index.html`、`dashboard.json`、`.nojekyll`，也可以直接上传到阿里云 OSS / 腾讯云 COS 做固定链接。

## 公网访问

通过 Tunnelmole 免费隧道公开，URL 形如 `https://<id>.tunnelmole.net`。当前最新地址见 `CURRENT_URL.txt`。免费隧道会定时重连并更换子域名，适合演示与验收；如需长期固定地址，应部署到云服务器或使用固定域名隧道。启动示例（Windows PowerShell，虚拟 HOME 避免写入用户目录）：

```powershell
$env:USERPROFILE = "$PWD\.tmole-home"
node node_modules/tunnelmole/dist/bin/tunnelmole.js 8787
```

> 本页面仅用于市场情绪与结构研究，不构成投资建议。
