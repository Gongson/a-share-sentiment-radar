import fs from "node:fs";
import path from "node:path";
import {
  createTushareClient,
  fieldsToIndex,
  chunk,
  mapLimit,
  fmtDate,
  dashDate,
  parseYmd,
  todayShanghai,
  ROOT,
} from "../lib/tushare.mjs";

const HISTORY_DAYS = Number(process.env.HISTORY_DAYS || 1000);
const WARMUP_DAYS = 250;
const PERCENTILE_WINDOW = 750;
const LHB_DAYS = Math.min(250, HISTORY_DAYS);
const DATA_DIR = path.join(ROOT, "data");
const MAX_PER_MIN = Number(process.env.TUSHARE_MAX_PER_MIN || 420);

fs.mkdirSync(DATA_DIR, { recursive: true });

const t = createTushareClient({ maxPerMinute: MAX_PER_MIN, verbose: true });
const log = (...args) => console.log(...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function yesterdayShanghai() {
  const today = todayShanghai();
  const d = parseYmd(today.replaceAll("-", ""));
  d.setUTCDate(d.getUTCDate() - 1);
  return fmtDate(d);
}

function latestDataCutoff() {
  if (process.env.ASOF_DATE) return process.env.ASOF_DATE.replaceAll("-", "");
  // Tushare's daily data is updated after the close; daily refresh should run after 21:00
  // Asia/Shanghai to include today's session (margin may still be T+1 and is carried forward).
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (type) => parts.find((p) => p.type === type)?.value;
  const hour = Number(get("hour"));
  const today = `${get("year")}-${get("month")}-${get("day")}`;
  return (hour >= 21 ? today : yesterdayShanghai()).replaceAll("-", "");
}

const CUTOFF = latestDataCutoff();

function sumField(items, idx) {
  let s = 0;
  for (const row of items) s += Number(row[idx]) || 0;
  return s;
}

function toNum(v, fallback = NaN) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

async function getTradeDates() {
  const start = new Date();
  start.setUTCFullYear(start.getUTCFullYear() - 7);
  const res = await t.api(
    "trade_cal",
    { exchange: "SSE", start_date: fmtDate(start), end_date: CUTOFF },
    "cal_date,is_open,pretrade_date"
  );
  const idx = fieldsToIndex(res.fields);
  const dates = res.items
    .filter((r) => String(r[idx.is_open]) === "1")
    .map((r) => String(r[idx.cal_date]))
    .filter((d) => d <= CUTOFF)
    .sort();
  if (dates.length < HISTORY_DAYS) throw new Error(`trade_cal returned only ${dates.length} open dates`);
  return dates.slice(-HISTORY_DAYS);
}

async function getIndexSeries(codes, dates, startDate, endDate) {
  const out = {};
  for (const code of codes) {
    const res = await t.api(
      "index_daily",
      { ts_code: code, start_date: startDate, end_date: endDate },
      "ts_code,trade_date,close,high,low,pre_close,pct_chg"
    );
    const idx = fieldsToIndex(res.fields);
    const byDate = new Map();
    for (const r of res.items) byDate.set(String(r[idx.trade_date]), r);
    const s = { close: [], high: [], low: [], preClose: [], pctChg: [] };
    for (const d of dates) {
      const r = byDate.get(d);
      s.close.push(r ? toNum(r[idx.close]) : null);
      s.high.push(r ? toNum(r[idx.high]) : null);
      s.low.push(r ? toNum(r[idx.low]) : null);
      s.preClose.push(r ? toNum(r[idx.pre_close]) : null);
      s.pctChg.push(r ? toNum(r[idx.pct_chg]) : null);
    }
    out[code] = s;
    log(`[index] ${code}: ${res.items.length} rows`);
  }
  return out;
}

async function getValuationSeries(endDate) {
  const start = parseYmd(endDate);
  start.setUTCFullYear(start.getUTCFullYear() - 11);
  const res = await t.api(
    "index_dailybasic",
    { ts_code: "000300.SH", start_date: fmtDate(start), end_date: endDate },
    "trade_date,pe_ttm,pb"
  );
  const idx = fieldsToIndex(res.fields);
  const rows = res.items
    .map((r) => ({
      date: String(r[idx.trade_date]),
      pe: toNum(r[idx.pe_ttm]),
      pb: toNum(r[idx.pb]),
    }))
    .filter((r) => r.pe > 0 && r.pb > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  log(`[valuation] 000300.SH: ${rows.length} rows`);
  return rows;
}

async function getMarginSeries(dates, startDate, endDate) {
  const res = await t.api(
    "margin",
    { start_date: startDate, end_date: endDate, limit: "5000" },
    "trade_date,exchange_id,rzye,rzmre,rzche,rqye,rzrqye"
  );
  const idx = fieldsToIndex(res.fields);
  const byDate = new Map();
  for (const r of res.items) {
    const d = String(r[idx.trade_date]);
    const exchange = String(r[idx.exchange_id]);
    if (exchange !== "SSE" && exchange !== "SZSE") continue;
    if (!byDate.has(d)) byDate.set(d, {});
    byDate.get(d)[exchange] = {
      rzye: toNum(r[idx.rzye], 0),
      rzmre: toNum(r[idx.rzmre], 0),
      rzche: toNum(r[idx.rzche], 0),
      rqye: toNum(r[idx.rqye], 0),
      rzrqye: toNum(r[idx.rzrqye], 0),
    };
  }
  const out = { total: [], rzye: [], rzmre: [], rzche: [], rqye: [], lag: [], latestComplete: null };
  let lastComplete = null;
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    const row = byDate.get(d);
    if (row && row.SSE && row.SZSE) {
      const total = row.SSE.rzrqye + row.SZSE.rzrqye;
      out.total.push(total);
      out.rzye.push(row.SSE.rzye + row.SZSE.rzye);
      out.rzmre.push(row.SSE.rzmre + row.SZSE.rzmre);
      out.rzche.push(row.SSE.rzche + row.SZSE.rzche);
      out.rqye.push(row.SSE.rqye + row.SZSE.rqye);
      out.lag.push(false);
      lastComplete = { total, rzye: out.rzye.at(-1), rzmre: out.rzmre.at(-1), rzche: out.rzche.at(-1), rqye: out.rqye.at(-1), date: d };
      out.latestComplete = d;
    } else if (lastComplete) {
      out.total.push(lastComplete.total);
      out.rzye.push(lastComplete.rzye);
      out.rzmre.push(lastComplete.rzmre);
      out.rzche.push(lastComplete.rzche);
      out.rqye.push(lastComplete.rqye);
      out.lag.push(true);
    } else {
      out.total.push(null);
      out.rzye.push(null);
      out.rzmre.push(null);
      out.rzche.push(null);
      out.rqye.push(null);
      out.lag.push(true);
    }
  }
  log(`[margin] rows=${res.items.length}; latestComplete=${out.latestComplete}; carryDays=${out.lag.filter(Boolean).length}`);
  return out;
}

async function getLimitStats(dates) {
  const byDate = new Map();
  for (const d of dates) byDate.set(d, { U: [], D: 0, Z: 0, rows: 0 });
  const chunks = chunk(dates, 20);
  let chunkNo = 0;
  for (const cs of chunks) {
    let offset = 0;
    while (true) {
      const res = await t.api(
        "limit_list_d",
        { start_date: cs[0], end_date: cs.at(-1), limit: "3000", offset: String(offset) },
        "trade_date,ts_code,name,limit"
      );
      if (!res.items.length) break;
      const idx = fieldsToIndex(res.fields);
      for (const r of res.items) {
        const d = String(r[idx.trade_date]);
        const code = String(r[idx.ts_code]);
        const name = String(r[idx.name] || "");
        const limit = String(r[idx.limit] || "");
        if (!(code.endsWith(".SH") || code.endsWith(".SZ"))) continue;
        if (name.includes("ST")) continue;
        const b = byDate.get(d);
        if (!b) continue;
        b.rows++;
        if (limit === "U") b.U.push(code);
        else if (limit === "D") b.D++;
        else if (limit === "Z") b.Z++;
      }
      if (res.items.length < 3000) break;
      offset += res.items.length;
    }
    chunkNo++;
    if (chunkNo % 10 === 0 || chunkNo === chunks.length) log(`[limit] chunks ${chunkNo}/${chunks.length}`);
  }

  const result = new Map();
  let prevU = new Set();
  let prevStreak = new Map();
  for (const d of dates) {
    const b = byDate.get(d) || { U: [], D: 0, Z: 0 };
    const curU = new Set(b.U);
    const curStreak = new Map();
    let maxBoard = 0;
    let lb = 0;
    for (const code of curU) {
      const st = (prevStreak.get(code) || 0) + 1;
      curStreak.set(code, st);
      if (st > maxBoard) maxBoard = st;
      if (st >= 2) lb++;
    }
    let promotion = 0;
    if (prevU.size > 0) {
      let inter = 0;
      for (const c of prevU) if (curU.has(c)) inter++;
      promotion = inter / prevU.size;
    }
    const zt = curU.size;
    const dt = b.D;
    const zb = b.Z;
    const zbRate = zt + zb > 0 ? zb / (zt + zb) : 0;
    result.set(d, { zt, dt, zb, maxBoard, lb, promotion, zbRate, U: [...curU] });
    prevU = curU;
    prevStreak = curStreak;
  }
  return result;
}

async function getIndustryMap() {
  const res = await t.api("index_member_all", { is_new: "Y" }, "ts_code,l1_name");
  const idx = fieldsToIndex(res.fields);
  const map = new Map();
  for (const r of res.items) {
    const code = String(r[idx.ts_code]);
    const name = String(r[idx.l1_name] || "");
    if (name) map.set(code, name);
  }
  log(`[industry] mapped stocks=${map.size}`);
  return map;
}

function latestCompletedQuarterEnds(todayYmd, count = 10) {
  const y = Number(todayYmd.slice(0, 4));
  const m = Number(todayYmd.slice(4, 6));
  const d = Number(todayYmd.slice(6, 8));
  const today = Date.UTC(y, m - 1, d);
  const ends = [];
  let qy = y;
  let qm = Math.floor((m - 1) / 3) * 3;
  for (let k = 0; k < count; k++) {
    const endMonth = qm + 3;
    let ey = qy;
    let em = endMonth;
    if (em > 12) {
      em -= 12;
      ey += 1;
    }
    const end = Date.UTC(ey, em, 0);
    if (end < today) ends.push(fmtDate(new Date(end)));
    qm -= 3;
    if (qm < 1) {
      qm += 12;
      qy -= 1;
    }
  }
  return ends;
}

async function getFundBasket(dates, endDate) {
  const candidates = latestCompletedQuarterEnds(CUTOFF, 10);
  let chosen = null;
  let rows = [];
  for (const period of candidates) {
    const res = await t.api("fund_portfolio", { period, limit: "8000", offset: "0" }, "ts_code,symbol,mkv");
    if (res.items.length > 0) {
      chosen = period;
      rows = res.items;
      let offset = res.items.length;
      const idx = fieldsToIndex(res.fields);
      log(`[fund] period=${period} page1 rows=${res.items.length}`);
      for (let page = 2; page <= 40; page++) {
        if (res.items.length < 8000 && page === 2) break;
        const next = await t.api("fund_portfolio", { period, limit: "8000", offset: String(offset) }, "ts_code,symbol,mkv");
        if (!next.items.length) break;
        rows.push(...next.items);
        offset += next.items.length;
        log(`[fund] period=${period} page${page} rows=${next.items.length}`);
        if (next.items.length < 8000) break;
      }
      break;
    }
  }
  if (!chosen) {
    log("[fund] no fund holdings found; using free-float top50 fallback");
    const fb = await fetchFallbackBasket(endDate);
    return fb;
  }
  const agg = new Map();
  for (const r of rows) {
    const code = String(r[1]);
    const mkv = toNum(r[2], 0);
    if (!(code.endsWith(".SH") || code.endsWith(".SZ")) || mkv <= 0) continue;
    agg.set(code, (agg.get(code) || 0) + mkv);
  }
  const top = [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 50);
  log(`[fund] period=${chosen}; rows=${rows.length}; basket=${top.length}; top=${top.slice(0, 5).map((x) => x[0]).join(",")}`);
  return {
    period: chosen,
    source: "fund_portfolio",
    label: `${chosen.slice(0, 4)}Q${Math.ceil(Number(chosen.slice(4, 6)) / 3)}公募重仓市值前50`,
    codes: top.map((x) => x[0]),
    holdings: top.map(([code, mkv]) => ({ code, mkv })),
    rows: rows.length,
  };
}

async function fetchFallbackBasket(endDate) {
  const res = await t.api("daily_basic", { trade_date: endDate }, "ts_code,close,free_share,float_share");
  const idx = fieldsToIndex(res.fields);
  const arr = [];
  for (const r of res.items) {
    const code = String(r[idx.ts_code]);
    if (!(code.endsWith(".SH") || code.endsWith(".SZ"))) continue;
    const close = toNum(r[idx.close]);
    const free = toNum(r[idx.free_share]) || toNum(r[idx.float_share]);
    if (close > 0 && free > 0) arr.push([code, close * free]);
  }
  const top = arr.sort((a, b) => b[1] - a[1]).slice(0, 50);
  return {
    period: endDate,
    source: "fallback_market_cap",
    label: "自由流通市值前50（fallback）",
    codes: top.map((x) => x[0]),
    holdings: top.map(([code, value]) => ({ code, mkv: value })),
    rows: res.items.length,
  };
}

async function getFuturesBasis(dates, startDate, endDate, indexSeries) {
  const basic = await t.api("fut_basic", { exchange: "CFFEX" }, "ts_code,name,list_date,delist_date,multiplier");
  const bi = fieldsToIndex(basic.fields);
  const delist = new Map();
  for (const r of basic.items) delist.set(String(r[bi.ts_code]), String(r[bi.delist_date] ?? ""));
  const products = [
    { cont: "IF.CFX", spot: "000300.SH", key: "IF" },
    { cont: "IH.CFX", spot: "000016.SH", key: "IH" },
    { cont: "IC.CFX", spot: "000905.SH", key: "IC" },
    { cont: "IM.CFX", spot: "000852.SH", key: "IM" },
  ];
  const maps = new Map();
  const contracts = new Set();
  const dateSet = new Set(dates);
  for (const p of products) {
    const res = await t.api("fut_mapping", { ts_code: p.cont }, "ts_code,trade_date,mapping_ts_code");
    const idx = fieldsToIndex(res.fields);
    const map = new Map();
    for (const r of res.items) {
      const d = String(r[idx.trade_date]);
      if (!dateSet.has(d)) continue;
      const code = String(r[idx.mapping_ts_code]);
      map.set(d, code);
      contracts.add(code);
    }
    maps.set(p.key, map);
    log(`[futures] ${p.cont}: mapped ${map.size} dates`);
  }
  const contractClose = new Map();
  await mapLimit([...contracts], 4, async (code) => {
    const res = await t.api(
      "fut_daily",
      { ts_code: code, start_date: startDate, end_date: endDate },
      "ts_code,trade_date,close,oi"
    );
    const idx = fieldsToIndex(res.fields);
    const m = new Map();
    for (const r of res.items) m.set(String(r[idx.trade_date]), toNum(r[idx.close]));
    contractClose.set(code, m);
  });
  log(`[futures] fetched contracts=${contracts.size}`);
  const N = dates.length;
  const byProduct = { IF: [], IH: [], IC: [], IM: [] };
  const avg = [];
  for (let i = 0; i < N; i++) {
    const d = dates[i];
    const vals = [];
    for (const p of products) {
      let basis = null;
      const contract = maps.get(p.key).get(d);
      if (contract) {
        const F = contractClose.get(contract)?.get(d);
        const S = indexSeries[p.spot]?.close[i];
        const del = delist.get(contract);
        if (F > 0 && S > 0 && del) {
          const dte = (parseYmd(del) - parseYmd(d)) / 86400000;
          if (dte > 0) basis = (F / S - 1) * (365 / dte) * 100;
        }
      }
      byProduct[p.key].push(basis);
      if (basis !== null) vals.push(basis);
    }
    avg.push(vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null);
  }
  return { avg, byProduct };
}

async function getTopInst(dates) {
  const lhbDates = dates.slice(-LHB_DAYS);
  const out = new Map();
  let done = 0;
  await mapLimit(lhbDates, 3, async (d) => {
    const res = await t.api("top_inst", { trade_date: d }, "trade_date,ts_code,exalter,buy,sell,net_buy,side");
    const idx = fieldsToIndex(res.fields);
    const seen = new Set();
    let instNet = 0;
    let allNet = 0;
    let uniqueRows = 0;
    for (const r of res.items) {
      const code = String(r[idx.ts_code]);
      if (!(code.endsWith(".SH") || code.endsWith(".SZ"))) continue;
      const exalter = String(r[idx.exalter] || "");
      const buy = toNum(r[idx.buy], 0);
      const sell = toNum(r[idx.sell], 0);
      const net = toNum(r[idx.net_buy], buy - sell);
      const key = `${code}|${exalter}|${buy}|${sell}|${net}`;
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueRows++;
      allNet += net;
      if (exalter.includes("机构专用")) instNet += net;
    }
    out.set(d, { instNet, allNet, uniqueRows });
    done++;
    if (done % 50 === 0) log(`[lhb] ${done}/${lhbDates.length}`);
  });
  return out;
}

function newStockState() {
  return {
    ring: new Float64Array(250),
    pos: 0,
    count: 0,
    obs: 0,
    sum20: 0,
    sum60: 0,
    maxD: [],
    maxV: [],
    maxHead: 0,
    minD: [],
    minV: [],
    minHead: 0,
  };
}

function ringPast(s, k) {
  return s.ring[(s.pos - 1 - k + 2500) % 250];
}

function updateQueues(s, idx, val) {
  // max deque
  while (s.maxV.length > s.maxHead && s.maxV[s.maxV.length - 1] <= val) {
    s.maxV.pop();
    s.maxD.pop();
  }
  s.maxV.push(val);
  s.maxD.push(idx);
  while (s.maxV.length > s.maxHead && s.maxD[s.maxHead] <= idx - 250) s.maxHead++;
  if (s.maxHead > 128) {
    s.maxD.splice(0, s.maxHead);
    s.maxV.splice(0, s.maxHead);
    s.maxHead = 0;
  }
  // min deque
  while (s.minV.length > s.minHead && s.minV[s.minV.length - 1] >= val) {
    s.minV.pop();
    s.minD.pop();
  }
  s.minV.push(val);
  s.minD.push(idx);
  while (s.minV.length > s.minHead && s.minD[s.minHead] <= idx - 250) s.minHead++;
  if (s.minHead > 128) {
    s.minD.splice(0, s.minHead);
    s.minV.splice(0, s.minHead);
    s.minHead = 0;
  }
}

function updateStock(s, val) {
  const before = s.count;
  s.ring[s.pos] = val;
  s.pos = (s.pos + 1) % 250;
  s.count = Math.min(250, before + 1);
  s.obs++;
  s.sum20 += val;
  if (before >= 20) s.sum20 -= ringPast(s, 20);
  s.sum60 += val;
  if (before >= 60) s.sum60 -= ringPast(s, 60);
  updateQueues(s, s.obs, val);
}

function buildEmptyRaw(N) {
  const arr = () => new Array(N).fill(null);
  return {
    amount: arr(),
    fmc: arr(),
    adr: arr(),
    m20: arr(),
    m60: arr(),
    nhnl: arr(),
    br5: arr(),
    br20: arr(),
    medianRet: arr(),
    ewRet: arr(),
    cwRet: arr(),
    csd: arr(),
    netLarge: arr(),
    cr10: arr(),
    hhi: arr(),
    maxIndShare: arr(),
    topIndustry: arr(),
    basketRet: arr(),
    basketTO: arr(),
    zt: arr(),
    dt: arr(),
    zb: arr(),
    maxBoard: arr(),
    lb: arr(),
    promotion: arr(),
    zbRate: arr(),
    premium: arr(),
    lhbInstNet: arr(),
    lhbAllNet: arr(),
    lhbRows: arr(),
  };
}

async function runDailyLoop(dates, limitStats, indexSeries, fundBasket, topInstMap) {
  const N = dates.length;
  const raw = buildEmptyRaw(N);
  const states = new Map();
  const industryMap = await getIndustryMap();
  const basketSet = new Set(fundBasket.codes);
  let prevFmc = new Map();
  const started = Date.now();
  const lhbStart = N - LHB_DAYS;

  for (let i = 0; i < N; i++) {
    const d = dates[i];
    const [dr, br, ar, mr] = await Promise.all([
      t.api("daily", { trade_date: d }, "ts_code,trade_date,close,pct_chg,amount"),
      t.api("daily_basic", { trade_date: d }, "ts_code,trade_date,close,free_share,float_share"),
      t.api("adj_factor", { trade_date: d }, "ts_code,adj_factor"),
      t.api("moneyflow", { trade_date: d }, "ts_code,buy_elg_amount,sell_elg_amount,buy_lg_amount,sell_lg_amount"),
    ]);
    const di = fieldsToIndex(dr.fields);
    const bi = fieldsToIndex(br.fields);
    const ai = fieldsToIndex(ar.fields);
    const mi = fieldsToIndex(mr.fields);

    const adjMap = new Map();
    for (const r of ar.items) adjMap.set(String(r[ai.ts_code]), toNum(r[ai.adj_factor]));

    const curFmc = new Map();
    let totalFmc = 0;
    for (const r of br.items) {
      const code = String(r[bi.ts_code]);
      if (!(code.endsWith(".SH") || code.endsWith(".SZ"))) continue;
      const close = toNum(r[bi.close]);
      const free = toNum(r[bi.free_share]) || toNum(r[bi.float_share]);
      if (close > 0 && free > 0) {
        const fmc = close * free * 10; // 千元
        curFmc.set(code, fmc);
        totalFmc += fmc;
      }
    }

    let netLarge = 0;
    for (const r of mr.items) {
      const code = String(r[mi.ts_code]);
      if (!(code.endsWith(".SH") || code.endsWith(".SZ"))) continue;
      netLarge +=
        (toNum(r[mi.buy_elg_amount], 0) + toNum(r[mi.buy_lg_amount], 0)) -
        (toNum(r[mi.sell_elg_amount], 0) + toNum(r[mi.sell_lg_amount], 0));
    }

    const pctByCode = new Map();
    const pctList = [];
    const amountList = [];
    const industryAmount = new Map();
    let amountTotal = 0;
    let adv = 0;
    let dec = 0;
    let sumPct = 0;
    let sumPct2 = 0;
    let nRet = 0;
    let m20Above = 0;
    let m20Valid = 0;
    let m60Above = 0;
    let m60Valid = 0;
    let br5Pos = 0;
    let br5Valid = 0;
    let br20Pos = 0;
    let br20Valid = 0;
    let nh = 0;
    let nl = 0;
    let cwWeighted = 0;
    let cwWeight = 0;
    let basketRetSum = 0;
    let basketRetN = 0;
    let basketAmt = 0;
    let basketFmc = 0;
    let nStocks = 0;

    for (const r of dr.items) {
      const code = String(r[di.ts_code]);
      if (!(code.endsWith(".SH") || code.endsWith(".SZ"))) continue;
      const close = toNum(r[di.close]);
      const pct = toNum(r[di.pct_chg]);
      const amount = toNum(r[di.amount], 0);
      if (close <= 0 || amount < 0) continue;
      nStocks++;
      amountTotal += amount;
      amountList.push(amount);
      if (Number.isFinite(pct)) {
        pctByCode.set(code, pct);
        pctList.push(pct);
        sumPct += pct;
        sumPct2 += pct * pct;
        nRet++;
        if (pct > 0) adv++;
        else if (pct < 0) dec++;
        const w = prevFmc.get(code) ?? curFmc.get(code);
        if (w > 0) {
          cwWeighted += w * pct;
          cwWeight += w;
        }
      }
      if (basketSet.has(code)) {
        if (Number.isFinite(pct)) {
          basketRetSum += pct;
          basketRetN++;
        }
        const fmc = curFmc.get(code);
        if (amount > 0 && fmc > 0) {
          basketAmt += amount;
          basketFmc += fmc;
        }
      }
      const ind = industryMap.get(code);
      if (ind) industryAmount.set(ind, (industryAmount.get(ind) || 0) + amount);

      const adj = adjMap.get(code);
      if (!(adj > 0) || !(close > 0)) continue;
      const val = close * adj;
      let s = states.get(code);
      if (!s) {
        s = newStockState();
        states.set(code, s);
      }
      const before = s.count;
      updateStock(s, val);
      const count = s.count;
      if (count >= 20) {
        m20Valid++;
        if (val > s.sum20 / 20) m20Above++;
      }
      if (count >= 60) {
        m60Valid++;
        if (val > s.sum60 / 60) m60Above++;
      }
      if (count >= 6) {
        const p5 = ringPast(s, 5);
        if (p5 > 0) {
          br5Valid++;
          if (val > p5) br5Pos++;
        }
      }
      if (count >= 21) {
        const p20 = ringPast(s, 20);
        if (p20 > 0) {
          br20Valid++;
          if (val > p20) br20Pos++;
        }
      }
      if (count >= 250) {
        const maxV = s.maxV[s.maxHead];
        const minV = s.minV[s.minHead];
        if (val >= maxV) nh++;
        else if (val <= minV) nl++;
      }
    }

    raw.amount[i] = amountTotal;
    raw.fmc[i] = totalFmc;
    raw.netLarge[i] = netLarge;
    raw.adr[i] = adv + dec > 0 ? (adv - dec) / (adv + dec) : null;
    raw.m20[i] = m20Valid > 0 ? m20Above / m20Valid : null;
    raw.m60[i] = m60Valid > 0 ? m60Above / m60Valid : null;
    raw.nhnl[i] = nh - nl;
    raw.br5[i] = br5Valid > 0 ? br5Pos / br5Valid : null;
    raw.br20[i] = br20Valid > 0 ? br20Pos / br20Valid : null;
    if (nRet > 0) {
      raw.ewRet[i] = sumPct / nRet;
      const sorted = pctList.slice().sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      raw.medianRet[i] = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      const variance = Math.max(0, sumPct2 / nRet - (sumPct / nRet) ** 2);
      raw.csd[i] = Math.sqrt(variance);
      raw.cwRet[i] = cwWeight > 0 ? cwWeighted / cwWeight : null;
    }
    if (amountList.length > 0 && amountTotal > 0) {
      const sortedAmt = amountList.slice().sort((a, b) => b - a);
      const n10 = Math.max(1, Math.round(sortedAmt.length * 0.1));
      let topSum = 0;
      for (let k = 0; k < n10; k++) topSum += sortedAmt[k];
      raw.cr10[i] = topSum / amountTotal;
      let hhi = 0;
      for (const a of amountList) {
        const sh = a / amountTotal;
        hhi += sh * sh;
      }
      raw.hhi[i] = hhi * 10000;
    }
    if (industryAmount.size > 0 && amountTotal > 0) {
      let topName = "";
      let topAmt = -1;
      for (const [name, amt] of industryAmount) {
        if (amt > topAmt) {
          topAmt = amt;
          topName = name;
        }
      }
      raw.topIndustry[i] = topName;
      raw.maxIndShare[i] = topAmt / amountTotal;
    }
    raw.basketRet[i] = basketRetN > 0 ? basketRetSum / basketRetN : null;
    raw.basketTO[i] = basketFmc > 0 ? basketAmt / basketFmc : null;

    const ls = limitStats.get(d) || { zt: 0, dt: 0, zb: 0, maxBoard: 0, promotion: 0, zbRate: 0, U: [] };
    const prevLs = i > 0 ? limitStats.get(dates[i - 1]) : null;
    let premium = 0;
    if (prevLs && prevLs.U.length > 0) {
      let sPct = 0;
      let cnt = 0;
      for (const code of prevLs.U) {
        const p = pctByCode.get(code);
        if (Number.isFinite(p)) {
          sPct += p;
          cnt++;
        }
      }
      if (cnt > 0) premium = sPct / cnt;
    }
    raw.zt[i] = ls.zt;
    raw.dt[i] = ls.dt;
    raw.zb[i] = ls.zb;
    raw.maxBoard[i] = ls.maxBoard;
    raw.lb[i] = ls.lb;
    raw.promotion[i] = ls.promotion;
    raw.zbRate[i] = ls.zbRate;
    raw.premium[i] = premium;

    if (i >= lhbStart) {
      const ti = topInstMap.get(d) || { instNet: 0, allNet: 0, uniqueRows: 0 };
      raw.lhbInstNet[i] = ti.instNet;
      raw.lhbAllNet[i] = ti.allNet;
      raw.lhbRows[i] = ti.uniqueRows;
    }

    prevFmc = curFmc;

    if ((i + 1) % 25 === 0 || i === 0 || i === N - 1) {
      const elapsed = ((Date.now() - started) / 1000).toFixed(0);
      log(
        `[daily] ${i + 1}/${N} ${d} amt=${(amountTotal / 1e8).toFixed(0)}e  ADR=${raw.adr[i]?.toFixed(2)}  M20=${(raw.m20[i] * 100).toFixed(0)}%  NH-NL=${raw.nhnl[i]}  ZT/DT=${raw.zt[i]}/${raw.dt[i]}  elapsed=${elapsed}s`
      );
    }
  }
  return { raw, industryMap, states: undefined };
}

async function main() {
  const started = Date.now();
  log(`[start] cutoff=${CUTOFF} historyDays=${HISTORY_DAYS} warmup=${WARMUP_DAYS} percentileWindow=${PERCENTILE_WINDOW} rate=${MAX_PER_MIN}/min`);
  const dates = await getTradeDates();
  const startDate = dates[0];
  const endDate = dates.at(-1);
  const asOf = dashDate(endDate);
  log(`[dates] ${startDate} -> ${endDate} (${dates.length} trading days)`);

  const indexSeries = await getIndexSeries(["000300.SH", "000016.SH", "000905.SH", "000852.SH"], dates, startDate, endDate);
  const valuation = await getValuationSeries(endDate);
  const margin = await getMarginSeries(dates, startDate, endDate);
  const limitStats = await getLimitStats(dates);
  const fundBasket = await getFundBasket(dates, endDate);
  const futures = await getFuturesBasis(dates, startDate, endDate, indexSeries);
  const topInstMap = await getTopInst(dates);
  log(`[prefetch] done at ${((Date.now() - started) / 1000).toFixed(0)}s`);

  const { raw } = await runDailyLoop(dates, limitStats, indexSeries, fundBasket, topInstMap);

  const output = {
    generatedAt: new Date().toISOString(),
    asOf,
    startDate,
    endDate,
    dates,
    historyDays: HISTORY_DAYS,
    warmupDays: WARMUP_DAYS,
    percentileWindow: PERCENTILE_WINDOW,
    lhbDays: LHB_DAYS,
    cutoff: CUTOFF,
    indexSeries,
    valuation,
    margin,
    futuresBasis: { avg: futures.avg, byProduct: futures.byProduct },
    fundBasket: {
      period: fundBasket.period,
      source: fundBasket.source,
      label: fundBasket.label,
      codes: fundBasket.codes,
      rows: fundBasket.rows,
    },
    raw,
    topIndustryCurrent: raw.topIndustry.at(-1),
    stats: t.stats(),
    buildMs: Date.now() - started,
  };
  const rawPath = path.join(DATA_DIR, "raw_history.json");
  fs.writeFileSync(rawPath, JSON.stringify(output));
  log(`[done] rawHistory=${rawPath} size=${(fs.statSync(rawPath).size / 1024 / 1024).toFixed(1)}MB calls=${t.stats().calls} retries=${t.stats().retries} elapsed=${((Date.now() - started) / 1000).toFixed(0)}s`);
}

main().catch((err) => {
  console.error("[fetch failed]", err && err.stack ? err.stack : err);
  process.exit(1);
});
