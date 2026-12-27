import fs from "node:fs";
import path from "node:path";
import { computeScores, decorateScores, describeState } from "./scoring.mjs";
import { parseYmd, fmtDate, dashDate, ROOT } from "./tushare.mjs";

const DATA_DIR = path.join(ROOT, "data");
const rawPath = path.join(DATA_DIR, "raw_history.json");
const outPath = path.join(DATA_DIR, "dashboard.json");

const raw = JSON.parse(fs.readFileSync(rawPath, "utf8"));
const dates = raw.dates;
const N = dates.length;
const W = raw.percentileWindow || 750;
const WARMUP = raw.warmupDays || 250;
const lhbStart = N - (raw.lhbDays || 250);

const finite = (v) => Number.isFinite(v);
const round = (v, d = 1) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);
const roundInt = (v) => (finite(v) ? Math.round(v) : v);
const sumRange = (arr, a, b) => {
  let s = 0;
  let n = 0;
  for (let j = a; j <= b; j++) {
    const v = arr[j];
    if (finite(v)) {
      s += v;
      n++;
    }
  }
  return { sum: s, n };
};
const meanRange = (arr, a, b) => {
  const { sum, n } = sumRange(arr, a, b);
  return n > 0 ? sum / n : NaN;
};
const signStr = (v, digits = 1, suffix = "") => `${v >= 0 ? "+" : ""}${finite(v) ? v.toFixed(digits) : "—"}${suffix}`;

function rollingMean(arr, n) {
  const out = new Array(arr.length).fill(null);
  for (let i = n - 1; i < arr.length; i++) {
    const m = meanRange(arr, i - n + 1, i);
    out[i] = finite(m) ? m : null;
  }
  return out;
}

function rollingSum(arr, n) {
  const out = new Array(arr.length).fill(null);
  for (let i = n - 1; i < arr.length; i++) {
    const { sum, n: c } = sumRange(arr, i - n + 1, i);
    out[i] = c === n ? sum : null;
  }
  return out;
}

function rollingStd(arr, n) {
  const out = new Array(arr.length).fill(null);
  for (let i = n - 1; i < arr.length; i++) {
    const vals = [];
    for (let j = i - n + 1; j <= i; j++) if (finite(arr[j])) vals.push(arr[j]);
    if (vals.length === n) {
      const mean = vals.reduce((s, v) => s + v, 0) / n;
      const variance = vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1);
      out[i] = Math.sqrt(variance);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Derived raw series
// ---------------------------------------------------------------------------
const amt = raw.raw.amount;
const fmc = raw.raw.fmc;
const idx300 = raw.indexSeries["000300.SH"];
const idx852 = raw.indexSeries["000852.SH"];

const d = {
  amt,
  fmc,
  TO: new Array(N).fill(null),
  E: new Array(N).fill(null),
  E5: new Array(N).fill(null),
  Acc: new Array(N).fill(null),
  QP: new Array(N).fill(null),
};

const amtMA5 = rollingMean(amt, 5);
const amtMA20 = rollingMean(amt, 20);
const stateDay = new Array(N).fill(null);
for (let i = 0; i < N; i++) {
  if (fmc[i] > 0 && finite(amt[i])) d.TO[i] = amt[i] / fmc[i];
  if (i >= 20) {
    const prev20 = meanRange(amt, i - 20, i - 1);
    if (prev20 > 0) d.E[i] = amt[i] / prev20;
  }
  if (i >= 19 && amtMA5[i] > 0 && amtMA20[i] > 0) d.E5[i] = amtMA5[i] / amtMA20[i];
  if (i >= 9) {
    const prev5 = meanRange(amt, i - 9, i - 5);
    if (prev5 > 0 && finite(amtMA5[i])) d.Acc[i] = amtMA5[i] / prev5 - 1;
  }
  if (i >= 5) {
    const prev5 = meanRange(amt, i - 5, i - 1);
    const s = Math.sign(idx300.pctChg[i]);
    const v = Math.sign(amt[i] / prev5 - 1);
    if (finite(s) && finite(v) && s !== 0 && v !== 0) {
      stateDay[i] = s > 0 ? (v > 0 ? "upVol" : "upShrink") : v > 0 ? "downVol" : "downShrink";
    }
  }
  if (i >= 19) {
    let up = 0;
    let down = 0;
    for (let j = i - 19; j <= i; j++) {
      if (stateDay[j] === "upVol") up++;
      else if (stateDay[j] === "downVol") down++;
    }
    d.QP[i] = (up - down) / 20;
  }
}

d.adr5 = rollingMean(raw.raw.adr, 5);
d.m20 = raw.raw.m20;
d.m60 = raw.raw.m60;
d.nhnl20 = rollingSum(raw.raw.nhnl, 20);
d.net = raw.raw.zt.map((z, i) => z - raw.raw.dt[i]);
d.br5 = raw.raw.br5;
d.br20 = raw.raw.br20;
d.medi = raw.raw.medianRet;
d.ew = raw.raw.ewRet;
d.cw = raw.raw.cwRet;
d.spreadDaily = raw.raw.ewRet.map((e, i) => (finite(e) && finite(raw.raw.cwRet[i]) ? e - raw.raw.cwRet[i] : null));
d.spread20 = new Array(N).fill(null);
for (let i = 19; i < N; i++) {
  const { sum, n } = sumRange(d.spreadDaily, i - 19, i);
  if (n === 20) d.spread20[i] = sum;
}
d.maxBoard = raw.raw.maxBoard;
d.promotion = raw.raw.promotion;
d.premium = raw.raw.premium;
d.zbRate = raw.raw.zbRate;
d.zt = raw.raw.zt;
d.dt = raw.raw.dt;
d.zb = raw.raw.zb;

const marginTotal = raw.margin.total;
const marginRzmre = raw.margin.rzmre;
const marginRzche = raw.margin.rzche;
d.marginTotal = marginTotal;
d.marginRzmre = marginRzmre;
d.marginRzche = marginRzche;
d.level = marginTotal.map((m, i) => (finite(m) && fmc[i] > 0 ? m / (fmc[i] * 1000) : null));
d.mbChg20 = new Array(N).fill(null);
for (let i = 20; i < N; i++) {
  if (finite(marginTotal[i]) && finite(marginTotal[i - 20]) && marginTotal[i - 20] > 0) {
    d.mbChg20[i] = marginTotal[i] / marginTotal[i - 20] - 1;
  }
}
d.mbr = new Array(N).fill(null);
for (let i = 0; i < N; i++) {
  if (finite(marginRzmre[i]) && amt[i] > 0) d.mbr[i] = (marginRzmre[i] / (amt[i] * 1000)) * 100;
}
d.mbr5 = rollingMean(d.mbr, 5);
d.mnb = marginRzmre.map((x, i) => (finite(x) && finite(marginRzche[i]) ? x - marginRzche[i] : null));
d.n20 = rollingSum(d.mnb, 20);
d.deltaN = new Array(N).fill(null);
for (let i = 20; i < N; i++) {
  if (finite(d.n20[i]) && finite(d.n20[i - 20])) d.deltaN[i] = d.n20[i] - d.n20[i - 20];
}

d.logret = idx300.close.map((c, i) => {
  const pc = idx300.preClose[i];
  return c > 0 && pc > 0 ? Math.log(c / pc) : null;
});
d.rv20 = new Array(N).fill(null);
const rvRaw = rollingStd(d.logret, 20);
for (let i = 0; i < N; i++) if (finite(rvRaw[i])) d.rv20[i] = rvRaw[i] * Math.sqrt(252) * 100;
d.amp = idx300.close.map((c, i) => {
  const h = idx300.high[i];
  const l = idx300.low[i];
  const pc = idx300.preClose[i];
  return h > 0 && l > 0 && pc > 0 ? ((h - l) / pc) * 100 : null;
});
d.freq = new Array(N).fill(null);
for (let i = 19; i < N; i++) {
  let cnt = 0;
  let n = 0;
  for (let j = i - 19; j <= i; j++) {
    if (finite(idx300.pctChg[j])) {
      n++;
      if (Math.abs(idx300.pctChg[j]) > 2) cnt++;
    }
  }
  if (n === 20) d.freq[i] = cnt / 20;
}
d.csd5 = rollingMean(raw.raw.csd, 5);
d.mf20 = rollingSum(raw.raw.netLarge, 20);
d.style20 = new Array(N).fill(null);
for (let i = 20; i < N; i++) {
  const s = idx852.close[i];
  const s0 = idx852.close[i - 20];
  const b = idx300.close[i];
  const b0 = idx300.close[i - 20];
  if (s > 0 && s0 > 0 && b > 0 && b0 > 0) {
    d.style20[i] = ((s / s0 - 1) - (b / b0 - 1)) * 100;
  }
}
d.absStyle20 = d.style20.map((v) => (finite(v) ? Math.abs(v) : null));
d.cr10_20 = rollingMean(raw.raw.cr10, 20);
d.maxInd20 = rollingMean(raw.raw.maxIndShare, 20);

// basket synthetic index and relative strength
d.basketIdx = new Array(N).fill(null);
let bIdx = 1;
for (let i = 0; i < N; i++) {
  if (i > 0) {
    const r = raw.raw.basketRet[i];
    if (finite(r)) bIdx *= 1 + r / 100;
  }
  d.basketIdx[i] = bIdx;
}
d.rel20 = new Array(N).fill(null);
for (let i = 20; i < N; i++) {
  const bi = d.basketIdx[i];
  const bi0 = d.basketIdx[i - 20];
  const b = idx300.close[i];
  const b0 = idx300.close[i - 20];
  if (bi > 0 && bi0 > 0 && b > 0 && b0 > 0) {
    d.rel20[i] = ((bi / bi0) / (b / b0) - 1) * 100;
  }
}
d.to20 = rollingMean(raw.raw.basketTO, 20);
d.basisAvg = raw.futuresBasis.avg;
d.basis = raw.futuresBasis.byProduct;

d.inst20 = new Array(N).fill(null);
d.all20 = new Array(N).fill(null);
for (let i = lhbStart + 19; i < N; i++) {
  const { sum: si, n: ni } = sumRange(raw.raw.lhbInstNet, i - 19, i);
  if (ni === 20) d.inst20[i] = si;
  const { sum: sa, n: na } = sumRange(raw.raw.lhbAllNet, i - 19, i);
  if (na === 20) d.all20[i] = sa;
}
d.instDelta = new Array(N).fill(null);
for (let i = lhbStart + 39; i < N; i++) {
  if (finite(d.inst20[i]) && finite(d.inst20[i - 20])) d.instDelta[i] = d.inst20[i] - d.inst20[i - 20];
}

// ---------------------------------------------------------------------------
// Percentiles
// ---------------------------------------------------------------------------
function percentileAt(arr, i, window = W) {
  const cur = arr[i];
  if (!finite(cur)) return null;
  const start = Math.max(0, i - window + 1);
  let count = 0;
  let n = 0;
  for (let j = start; j <= i; j++) {
    const v = arr[j];
    if (finite(v)) {
      n++;
      if (v <= cur) count++;
    }
  }
  if (n < 10) return null;
  return (count / n) * 100;
}

const valDates = raw.valuation.map((r) => r.date);
const valPe = raw.valuation.map((r) => r.pe);
const valPb = raw.valuation.map((r) => r.pb);

function upperBound(arr, value) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function lowerBound(arr, value) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function valuationRowAt(date) {
  const hi = upperBound(valDates, date) - 1;
  if (hi < 0) return null;
  return { idx: hi, date: valDates[hi], pe: valPe[hi], pb: valPb[hi] };
}
function tenYearsBefore(date) {
  const dt = parseYmd(date);
  dt.setUTCFullYear(dt.getUTCFullYear() - 10);
  return fmtDate(dt);
}
const valPctCache = new Map();
function valuationPercentileAt(date, field = "pe") {
  const key = `${date}|${field}`;
  if (valPctCache.has(key)) return valPctCache.get(key);
  const curRow = valuationRowAt(date);
  if (!curRow) {
    valPctCache.set(key, null);
    return null;
  }
  const vals = field === "pe" ? valPe : valPb;
  const cur = field === "pe" ? curRow.pe : curRow.pb;
  const lo = lowerBound(valDates, tenYearsBefore(date));
  const hi = upperBound(valDates, date);
  let count = 0;
  let n = 0;
  for (let j = lo; j < hi; j++) {
    const v = vals[j];
    if (finite(v) && v > 0) {
      n++;
      if (v <= cur) count++;
    }
  }
  const p = n >= 50 ? (count / n) * 100 : null;
  valPctCache.set(key, p);
  return p;
}

function pAt(i) {
  const P = (arr, win = W) => {
    const v = percentileAt(arr, i, win);
    return finite(v) ? v : 50;
  };
  const date = dates[i];
  const peP = valuationPercentileAt(date, "pe");
  const pbP = valuationPercentileAt(date, "pb");
  const pL =
    (P(d.maxBoard) + P(d.promotion) + P(d.premium) + (100 - P(d.zbRate))) / 4;
  return {
    "1.1": P(d.E),
    "1.2": P(d.TO),
    "1.3": P(d.QP),
    "1.4": P(d.Acc),
    "2.1": P(d.adr5),
    "2.2": P(d.m20),
    "2.3": P(d.nhnl20),
    "2.4": P(d.net),
    "2.5": pL,
    "2.6": P(d.spread20),
    "2.7": P(d.br20),
    "3.1d": P(d.mbChg20),
    "3.1l": P(d.level),
    "3.2": P(d.mbr5),
    "4.1": P(d.rv20),
    "4.2a": P(d.amp),
    "4.2f": P(d.freq),
    "4.3": P(d.csd5),
    "4.4": P(d.mf20),
    "4.5a": P(d.absStyle20),
    "5.1": P(d.cr10_20),
    "5.2": P(d.maxInd20),
    "5.3r": P(d.rel20),
    "5.3t": P(d.to20),
    "5.4": P(d.basisAvg),
    "6.1pe": finite(peP) ? peP : 50,
    "6.1pb": finite(pbP) ? pbP : 50,
  };
}

const last = N - 1;
const pCur = pAt(last);
const scores = computeScores(pCur);
const decorated = decorateScores(scores);
const state = describeState(scores.T, scores.H);
const dateLast = dates[last];

// ---------------------------------------------------------------------------
// History of scores (last 60 sessions)
// ---------------------------------------------------------------------------
const history = [];
for (let i = Math.max(WARMUP, N - 60); i < N; i++) {
  const p = pAt(i);
  const s = computeScores(p);
  history.push({
    date: dashDate(dates[i]),
    T: s.T,
    H: s.H,
    F: s.F,
    V: s.V,
    R: s.R,
  });
}
history[history.length - 1] = {
  date: dashDate(dateLast),
  T: scores.T,
  H: scores.H,
  F: scores.F,
  V: scores.V,
  R: scores.R,
};

// ---------------------------------------------------------------------------
// Indicators
// ---------------------------------------------------------------------------
function toneByP(p, highTone, lowTone, midTone = "neutral") {
  if (!finite(p)) return midTone;
  if (p >= 70) return highTone;
  if (p <= 30) return lowTone;
  return midTone;
}
function pctTag(v) {
  if (!finite(v)) return "—";
  return `${v.toFixed(0)}`;
}

const currentIdxPct = idx300.pctChg[last];
const index20Ret = idx300.close[last] / idx300.close[last - 20] - 1;
const index20RetPct = index20Ret * 100;
const inst20Last = d.inst20[last];
const all20Last = d.all20[last];
const peRow = valuationRowAt(dateLast) || { pe: NaN, pb: NaN };
const peP = finite(valuationPercentileAt(dateLast, "pe")) ? valuationPercentileAt(dateLast, "pe") : 50;
const pbP = finite(valuationPercentileAt(dateLast, "pb")) ? valuationPercentileAt(dateLast, "pb") : 50;
const valAvg = (peP + pbP) / 2;
const basisAvg = d.basisAvg[last];
const basisIF = d.basis.IF?.[last];
const basisIH = d.basis.IH?.[last];
const basisIC = d.basis.IC?.[last];
const basisIM = d.basis.IM?.[last];
const eLast = d.E[last];
const e5Last = d.E5[last];
const accLast = d.Acc[last];
const qpLast = d.QP[last];
const adr5Last = d.adr5[last];
const m20Last = d.m20[last];
const m60Last = d.m60[last];
const nhnl20Last = d.nhnl20[last];
const netLast = d.net[last];
const ztLast = raw.raw.zt[last];
const dtLast = raw.raw.dt[last];
const zbLast = raw.raw.zb[last];
const maxBoardLast = raw.raw.maxBoard[last];
const promotionLast = raw.raw.promotion[last];
const zbRateLast = raw.raw.zbRate[last];
const premiumLast = raw.raw.premium[last];
const spread20Last = d.spread20[last];
const br5Last = d.br5[last];
const br20Last = d.br20[last];
const mbChgLast = d.mbChg20[last];
const levelP = pCur["3.1l"];
const mbr5Last = d.mbr5[last];
const divergence = index20Ret > 0 && finite(d.deltaN[last]) && d.deltaN[last] < 0;
const rvLast = d.rv20[last];
const ampLast = d.amp[last];
const freqLast = d.freq[last];
const csd5Last = d.csd5[last];
const mf20Last = d.mf20[last];
const styleLast = d.style20[last];
const cr10Last = d.cr10_20[last];
const maxIndLast = d.maxInd20[last];
const relLast = d.rel20[last];
const toLast = d.to20[last];
const topInd = raw.topIndustryCurrent || raw.raw.topIndustry[last] || "—";
const inst20LastForNote = inst20Last;

const amtLast = amt[last];
let max60 = -Infinity;
let min60 = Infinity;
for (let j = last - 59; j <= last; j++) {
  max60 = Math.max(max60, amt[j]);
  min60 = Math.min(min60, amt[j]);
}
const isTianliang = amtLast >= max60 - 1e-6;
const isDiliang = amtLast <= min60 + 1e-6;
const pAmt = percentileAt(amt, last, W) ?? 50;

const catMeta = [
  { key: "volume", no: "01", label: "量能", en: "VOLUME", color: "#ffb45c" },
  { key: "breadth", no: "02", label: "宽度与赚钱效应", en: "BREADTH", color: "#55e3d1" },
  { key: "leverage", no: "03", label: "杠杆资金（两融）", en: "LEVERAGE", color: "#ff8a5b" },
  { key: "volatility", no: "04", label: "波动与分歧", en: "VOLATILITY", color: "#8aa8ff" },
  { key: "game", no: "05", label: "博弈结构", en: "POSITIONING", color: "#c4a1ff" },
  { key: "valuation", no: "06", label: "估值水位", en: "VALUATION", color: "#7ee0a8" },
];

const indicators = [
  {
    id: "1.1", cat: "volume", name: "量能扩张率",
    value: `${eLast?.toFixed(2)}×`,
    percentile: roundInt(pCur["1.1"]),
    signal: eLast >= 1.15 ? "放量" : eLast <= 0.85 ? "缩量" : "量能平稳",
    tone: eLast >= 1.15 ? "warm" : eLast <= 0.85 ? "cool" : "neutral",
    note: `当日成交额 / 前20日均额；5日/20日均量比 E5=${e5Last?.toFixed(2)}。`,
  },
  {
    id: "1.2", cat: "volume", name: "换手率",
    value: `${((d.TO[last] || 0) * 100).toFixed(2)}%`,
    percentile: roundInt(pCur["1.2"]),
    signal: pCur["1.2"] >= 80 ? "偏热" : pCur["1.2"] <= 20 ? "偏冷" : "中性",
    tone: toneByP(pCur["1.2"], "hot", "cool"),
    note: "全A成交额 / 自由流通市值；同时计入脆弱性。",
  },
  {
    id: "1.3", cat: "volume", name: "量价四象限",
    value: `QP ${signStr(qpLast, 2)}`,
    percentile: roundInt(pCur["1.3"]),
    signal: qpLast > 0.1 ? "放量涨占优" : qpLast < -0.1 ? "放量跌占优" : "多空均衡",
    tone: qpLast > 0.1 ? "warm" : qpLast < -0.1 ? "risk" : "neutral",
    note: "近20日放量上涨日占比 − 放量下跌日占比（以沪深300定方向）。",
  },
  {
    id: "1.4", cat: "volume", name: "量能加速度",
    value: `${accLast >= 0 ? "+" : ""}${(accLast * 100).toFixed(1)}%`,
    percentile: roundInt(pCur["1.4"]),
    signal: accLast >= 0 ? "加速" : "减速",
    tone: accLast >= 0 ? "warm" : "cool",
    note: "5日均量相对5日前5日均量的变化率。",
  },
  {
    id: "1.5", cat: "volume", name: "天量 / 地量",
    value: isTianliang ? "60日天量" : isDiliang ? "60日地量" : "无极端",
    percentile: roundInt(pAmt),
    signal: isTianliang ? "天量" : isDiliang ? "地量" : "无极端",
    tone: isTianliang ? "risk" : isDiliang ? "cool" : "neutral",
    note: `成交额 ${(amtLast / 1e9).toFixed(2)}万亿元；未进入60日极值区间时视为无极端。`,
  },
  {
    id: "2.1", cat: "breadth", name: "涨跌家数比 ADR",
    value: signStr(adr5Last, 2),
    percentile: roundInt(pCur["2.1"]),
    signal: adr5Last >= 0.3 ? "普涨偏多" : adr5Last <= -0.3 ? "普跌" : "分化",
    tone: adr5Last >= 0.3 ? "warm" : adr5Last <= -0.3 ? "risk" : "neutral",
    note: "（上涨家数 − 下跌家数）/（上涨+下跌），5日均。",
  },
  {
    id: "2.2", cat: "breadth", name: "均线之上比例",
    value: `${((m20Last || 0) * 100).toFixed(0)}%`,
    percentile: roundInt(pCur["2.2"]),
    signal: m20Last >= 0.7 ? "扩散强" : m20Last <= 0.3 ? "收缩" : "中性",
    tone: m20Last >= 0.7 ? "good" : m20Last <= 0.3 ? "risk" : "neutral",
    note: `收盘站上20日均线的个股占比；站上60日均线占比 ${((m60Last || 0) * 100).toFixed(0)}%。`,
  },
  {
    id: "2.3", cat: "breadth", name: "新高新低",
    value: `${nhnl20Last >= 0 ? "+" : ""}${Math.round(nhnl20Last)}只`,
    percentile: roundInt(pCur["2.3"]),
    signal: nhnl20Last > 0 ? "新高占优" : nhnl20Last < 0 ? "新低占优" : "均衡",
    tone: nhnl20Last > 0 ? "warm" : nhnl20Last < 0 ? "risk" : "neutral",
    note: "60日新高家数 − 新低家数的20日累计；要求个股至少250个交易日历史。",
  },
  {
    id: "2.4", cat: "breadth", name: "涨停 / 跌停结构",
    value: `${netLast >= 0 ? "+" : ""}${netLast}家`,
    percentile: roundInt(pCur["2.4"]),
    signal: netLast > 0 ? "涨停占优" : netLast < 0 ? "跌停占优" : "均衡",
    tone: netLast > 0 ? "warm" : netLast < 0 ? "risk" : "neutral",
    note: `涨停 ${ztLast} 家、跌停 ${dtLast} 家、炸板 ${zbLast} 家；剔除ST与北交所。`,
  },
  {
    id: "2.5", cat: "breadth", name: "连板生态",
    value: `${maxBoardLast}板 · ${(promotionLast * 100).toFixed(0)}%`,
    percentile: roundInt(pCur["2.5"]),
    signal: promotionLast < 0.4 || zbRateLast > 0.4 || premiumLast < 0 ? "边际转弱" : pCur["2.5"] >= 70 ? "高度活跃" : pCur["2.5"] <= 30 ? "冰点" : "中性",
    tone: promotionLast < 0.4 || zbRateLast > 0.4 || premiumLast < 0 ? "risk" : pCur["2.5"] >= 70 ? "warm" : pCur["2.5"] <= 30 ? "cool" : "neutral",
    note: `最高${maxBoardLast}板、晋级率${(promotionLast * 100).toFixed(1)}%、炸板率${(zbRateLast * 100).toFixed(1)}%、昨涨停溢价${premiumLast >= 0 ? "+" : ""}${premiumLast.toFixed(2)}%。`,
  },
  {
    id: "2.6", cat: "breadth", name: "中位数 vs 指数",
    value: `${spread20Last >= 0 ? "+" : ""}${spread20Last.toFixed(2)}%`,
    percentile: roundInt(pCur["2.6"]),
    signal: spread20Last < 0 ? "中位数/等权跑输" : "等权相对占优",
    tone: spread20Last < 0 ? "risk" : "neutral",
    note: "等权收益 − 自由流通市值加权收益（20日累计）；负值代表“赚指数不赚钱”。",
  },
  {
    id: "2.7", cat: "breadth", name: "盈利广度",
    value: `${(br20Last * 100).toFixed(0)}%`,
    percentile: roundInt(pCur["2.7"]),
    signal: br20Last >= 0.6 ? "扩散较好" : br20Last <= 0.3 ? "收缩" : "扩散一般",
    tone: br20Last >= 0.6 ? "good" : br20Last <= 0.3 ? "risk" : "neutral",
    note: `近20日收益为正的个股占比；近5日为正占比 ${(br5Last * 100).toFixed(0)}%。`,
  },
  {
    id: "3.1", cat: "leverage", name: "两融余额",
    value: `${mbChgLast >= 0 ? "+" : ""}${(mbChgLast * 100).toFixed(1)}% / 水位${pctTag(levelP)}`,
    percentile: roundInt(levelP),
    signal: levelP >= 80 ? (mbChgLast >= 0 ? "加杠杆·高位" : "高位去杠杆") : mbChgLast > 0 ? "加杠杆" : "去杠杆",
    tone: levelP >= 80 ? (mbChgLast >= 0 ? "hot" : "risk") : mbChgLast > 0 ? "warm" : "cool",
    note: `余额20日变化${(mbChgLast * 100).toFixed(1)}%（变化分位${pctTag(pCur["3.1d"])}）；余额/自由流通市值水位分位${pctTag(levelP)}。两融为T+1数据。`,
  },
  {
    id: "3.2", cat: "leverage", name: "融资买入占比",
    value: `${mbr5Last.toFixed(1)}%`,
    percentile: roundInt(pCur["3.2"]),
    signal: pCur["3.2"] >= 80 ? "杠杆偏热" : pCur["3.2"] <= 20 ? "杠杆偏冷" : "中性",
    tone: toneByP(pCur["3.2"], "risk", "cool"),
    note: "融资买入额 / 全A成交额（5日均）；10000积分档两融数据为T+1披露。",
  },
  {
    id: "3.3", cat: "leverage", name: "融资净买入与背离",
    value: `N20 ${d.n20[last] >= 0 ? "+" : ""}${(d.n20[last] / 1e8).toFixed(0)}亿`,
    percentile: roundInt(percentileAt(d.deltaN, last, W) ?? 50),
    signal: divergence ? "杠杆退潮" : percentileAt(d.deltaN, last, W) <= 20 ? "净买入偏弱" : "未见背离",
    tone: divergence || percentileAt(d.deltaN, last, W) <= 20 ? "risk" : "neutral",
    note: `指数20日${signStr(index20RetPct, 1, "%")}，融资净买入20日累计变化 ${signStr((d.deltaN[last] || 0) / 1e8, 1, "亿")}；出现/未出现“指数涨、融资净买入衰减”背离。`,
  },
  {
    id: "4.1", cat: "volatility", name: "已实现波动率",
    value: `${rvLast.toFixed(1)}%`,
    percentile: roundInt(pCur["4.1"]),
    signal: pCur["4.1"] >= 80 ? "高波" : pCur["4.1"] <= 20 ? "低波" : "中波",
    tone: toneByP(pCur["4.1"], "risk", "cool"),
    note: "沪深300 20日年化已实现波动率（日对数收益）。",
  },
  {
    id: "4.2", cat: "volatility", name: "振幅与极端日频率",
    value: `${ampLast.toFixed(2)}% · ${(freqLast * 100).toFixed(0)}%`,
    percentile: roundInt((pCur["4.2a"] + pCur["4.2f"]) / 2),
    signal: (pCur["4.2a"] + pCur["4.2f"]) / 2 >= 70 ? "分歧加剧" : (pCur["4.2a"] + pCur["4.2f"]) / 2 <= 30 ? "低波稳" : "分歧可控",
    tone: toneByP((pCur["4.2a"] + pCur["4.2f"]) / 2, "risk", "cool"),
    note: "沪深300 当日振幅（高−低）/昨收；近20日|涨跌|>2%的占比。",
  },
  {
    id: "4.3", cat: "volatility", name: "横截面离散度",
    value: `${csd5Last.toFixed(2)}%`,
    percentile: roundInt(pCur["4.3"]),
    signal: pCur["4.3"] >= 70 ? "离散偏高" : pCur["4.3"] <= 30 ? "离散偏低" : "离散中性",
    tone: toneByP(pCur["4.3"], "risk", "cool"),
    note: "个股日收益横截面标准差（5日均）。",
  },
  {
    id: "4.4", cat: "volatility", name: "大单主力资金",
    value: `${mf20Last >= 0 ? "+" : ""}${(mf20Last / 10000).toFixed(1)}亿`,
    percentile: roundInt(pCur["4.4"]),
    signal: mf20Last > 0 ? "净流入" : mf20Last < 0 ? "净流出" : "平衡",
    tone: mf20Last > 0 ? "warm" : mf20Last < 0 ? "risk" : "neutral",
    note: "超大单+大单20日累计净流入（moneyflow，万元转亿元）。",
  },
  {
    id: "4.5", cat: "volatility", name: "风格分化",
    value: `${styleLast >= 0 ? "+" : ""}${styleLast.toFixed(1)}pct`,
    percentile: roundInt(pCur["4.5a"]),
    signal: styleLast >= 0 ? "小盘占优" : "大盘占优",
    tone: pCur["4.5a"] >= 80 ? "risk" : "neutral",
    note: "中证1000 − 沪深300 的20日收益差（pct）；分位取绝对值，极端分化代表风格撕裂。",
  },
  {
    id: "5.1", cat: "game", name: "成交集中度",
    value: `${(cr10Last * 100).toFixed(1)}%`,
    percentile: roundInt(pCur["5.1"]),
    signal: pCur["5.1"] >= 80 ? "成交集中" : pCur["5.1"] <= 20 ? "集中度低" : "集中度中性",
    tone: toneByP(pCur["5.1"], "risk", "good"),
    note: "成交额前10%个股合计占全市场成交比重（20日均）。",
  },
  {
    id: "5.2", cat: "game", name: "行业 / 主题拥挤度",
    value: `${(maxIndLast * 100).toFixed(1)}%`,
    percentile: roundInt(pCur["5.2"]),
    signal: pCur["5.2"] >= 80 ? "行业偏拥挤" : pCur["5.2"] <= 20 ? "不拥挤" : "中性",
    tone: toneByP(pCur["5.2"], "risk", "good"),
    note: `单一申万一级行业成交占比最高值（20日均）；当前最高为${topInd}。`,
  },
  {
    id: "5.3", cat: "game", name: "核心抱团相对表现",
    value: `Rel ${relLast >= 0 ? "+" : ""}${relLast.toFixed(1)}%`,
    percentile: roundInt((pCur["5.3r"] + pCur["5.3t"]) / 2),
    signal: (pCur["5.3r"] + pCur["5.3t"]) / 2 >= 70 ? "抱团偏热" : (pCur["5.3r"] + pCur["5.3t"]) / 2 <= 30 ? "抱团降温" : "抱团中性",
    tone: toneByP((pCur["5.3r"] + pCur["5.3t"]) / 2, "risk", "good"),
    note: `核心篮子相对沪深300的20日超额；相对收益分位${pctTag(pCur["5.3r"])}、篮子换手分位${pctTag(pCur["5.3t"])}。篮子=${raw.fundBasket.label}。`,
  },
  {
    id: "5.4", cat: "game", name: "股指期货基差",
    value: `均值 ${basisAvg >= 0 ? "+" : ""}${basisAvg.toFixed(1)}%`,
    percentile: roundInt(pCur["5.4"]),
    signal: pCur["5.4"] <= 20 ? "深度贴水" : pCur["5.4"] >= 80 ? "贴水收敛" : "贴水中性",
    tone: toneByP(pCur["5.4"], "warm", "risk"),
    note: `IF/IH/IC/IM主力年化基差均值；当前 IF ${basisIF?.toFixed(1)}%、IH ${basisIH?.toFixed(1)}%、IC ${basisIC?.toFixed(1)}%、IM ${basisIM?.toFixed(1)}%。`,
  },
  {
    id: "5.5", cat: "game", name: "龙虎榜席位",
    value: `机构 ${inst20Last >= 0 ? "+" : ""}${(inst20Last / 1e8).toFixed(1)}亿`,
    percentile: roundInt(percentileAt(d.inst20, last, W) ?? 50),
    signal: inst20Last > 0 ? "机构净买" : inst20Last < 0 ? "机构净卖" : "机构平衡",
    tone: inst20Last > 0 ? "warm" : inst20Last < 0 ? "risk" : "neutral",
    note: `龙虎榜机构专用席位20日净买入（去重）；全部席位20日净买入 ${all20Last >= 0 ? "+" : ""}${(all20Last / 1e8).toFixed(1)}亿。`,
  },
  {
    id: "6.1", cat: "valuation", name: "PE / PB 分位",
    value: `PE ${peRow.pe.toFixed(1)}x · PB ${peRow.pb.toFixed(2)}x`,
    percentile: roundInt(valAvg),
    signal: valAvg >= 80 ? "估值偏高" : valAvg <= 20 ? "估值偏低" : "估值中性",
    tone: valAvg >= 80 ? "risk" : valAvg <= 20 ? "good" : "neutral",
    note: `沪深300 PE_TTM分位${pctTag(peP)}、PB分位${pctTag(pbP)}（10年）；安全垫 V=${decorated.V.value}。`,
  },
];

// attach display metadata
for (const it of indicators) {
  const m = catMeta.find((c) => c.key === it.cat);
  it.category = m.label;
}

const categoryHeat = catMeta.map((c) => {
  const arr = indicators.filter((i) => i.cat === c.key);
  return { ...c, score: Math.round(arr.reduce((s, i) => s + i.percentile, 0) / arr.length) };
});

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------
const alerts = [];
const pushAlert = (kind, level, title, detail) => alerts.push({ kind, level, title, detail });

if (index20Ret > 0.01 && spread20Last < 0) {
  pushAlert(
    "risk",
    "高",
    "指数与宽度背离",
    `沪深300近20日${signStr(index20RetPct, 1, "%")}，但等权−市值加权20日累计为${spread20Last.toFixed(2)}%；上涨集中在权重/抱团方向，赚钱效应未扩散。`
  );
} else if (index20Ret < -0.01 && spread20Last > 0) {
  pushAlert(
    "support",
    "支撑",
    "结构强于指数",
    `沪深300近20日${signStr(index20RetPct, 1, "%")}，但等权−市值加权20日累计为${spread20Last.toFixed(2)}%；中小盘/等权结构相对抗跌。`
  );
}
if (scores.F >= 75 && scores.R <= 50) {
  pushAlert(
    "risk",
    "高",
    "低波自满 × 高脆弱",
    `波动分歧 R=${decorated.R.value}（${decorated.R.state}）而脆弱性 F=${decorated.F.value}（${decorated.F.state}）；低波动环境掩盖了杠杆与拥挤风险。`
  );
}
if (divergence) {
  const deltaPct = percentileAt(d.deltaN, last, W);
  pushAlert(
    "warn",
    finite(deltaPct) && deltaPct <= 20 ? "高" : "中",
    "杠杆退潮背离",
    `沪深300近20日${signStr(index20RetPct, 1, "%")}，但融资净买入20日累计变化为${signStr((d.deltaN[last] || 0) / 1e8, 1, "亿")}；杠杆资金没有跟随价格走强。`
  );
}
if (promotionLast < 0.45 || zbRateLast > 0.35 || premiumLast < 0) {
  const severe = promotionLast < 0.3 || zbRateLast > 0.45 || premiumLast < -2;
  pushAlert(
    "warn",
    severe ? "高" : "中",
    "短线生态边际转弱",
    `最高连板${maxBoardLast}板，晋级率${(promotionLast * 100).toFixed(1)}%、炸板率${(zbRateLast * 100).toFixed(1)}%、昨涨停溢价${premiumLast >= 0 ? "+" : ""}${premiumLast.toFixed(2)}%；高位接力风险上升。`
  );
}
if (pCur["5.1"] >= 80 || pCur["5.2"] >= 80) {
  pushAlert(
    "warn",
    pCur["5.1"] >= 90 || pCur["5.2"] >= 90 ? "高" : "中",
    "成交与行业拥挤",
    `成交额前10%个股占比${(cr10Last * 100).toFixed(1)}%（分位${pctTag(pCur["5.1"])}）、最高行业成交占比${(maxIndLast * 100).toFixed(1)}%（${topInd}，分位${pctTag(pCur["5.2"])}）；交易结构偏拥挤。`
  );
}
if (scores.V <= 30) {
  pushAlert(
    "warn",
    scores.V <= 20 ? "高" : "中",
    "估值安全垫偏薄",
    `沪深300 PE_TTM ${peRow.pe.toFixed(1)}x（分位${pctTag(peP)}）、PB ${peRow.pb.toFixed(2)}x（分位${pctTag(pbP)}）；安全垫 V=${decorated.V.value}，指数上行空间受估值约束。`
  );
}
if (dtLast >= 30 || netLast <= -30) {
  pushAlert(
    "risk",
    "高",
    "跌停/涨停结构走弱",
    `涨停${ztLast}家、跌停${dtLast}家、炸板${zbLast}家；跌停数量显著偏高，短线亏钱效应扩散，需防情绪负反馈。`
  );
} else if (ztLast >= 100 && dtLast <= 10) {
  pushAlert(
    "warn",
    "中",
    "涨停过热",
    `涨停${ztLast}家、跌停${dtLast}家；涨停数量进入极端区，需警惕情绪高潮后的分歧。`
  );
}
if (isTianliang) {
  pushAlert(
    "warn",
    "中",
    "天量出现",
    `全A成交额 ${(amtLast / 1e9).toFixed(2)}万亿元创60日新高；若后续价格不能同步创新高，需防量价背离。`
  );
} else if (isDiliang && scores.T < 40) {
  pushAlert(
    "support",
    "观察",
    "地量出现",
    `全A成交额 ${(amtLast / 1e9).toFixed(2)}万亿元创60日新低；缩量止跌是必要条件而非充分条件，等待放量确认。`
  );
}
if (eLast > 1 && mf20Last > 0) {
  pushAlert(
    "support",
    "支撑",
    "量能与主动资金仍为正",
    `量能扩张率${eLast.toFixed(2)}×、大单20日净流入${signStr(mf20Last / 10000, 1, "亿")}；短期尚未确认退潮。`
  );
}
if (!alerts.length) {
  pushAlert("support", "监测", "暂无显著极端信号", "当前主要指标未触发阈值警报；继续跟踪量能、宽度与杠杆的边际变化。");
}
const kindRank = { risk: 0, warn: 1, support: 2 };
const levelRank = { 高: 0, 中: 1, 支撑: 2, 观察: 3, 监测: 4 };
alerts.sort((a, b) => kindRank[a.kind] - kindRank[b.kind] || (levelRank[a.level] ?? 9) - (levelRank[b.level] ?? 9));

// ---------------------------------------------------------------------------
// Short-term cycle
// ---------------------------------------------------------------------------
const stageTones = ["cool", "good", "warm", "hot", "risk"];
let stageIndex;
if (ztLast <= 20 || (scores.T < 30 && dtLast > 30)) stageIndex = 0;
else if ((promotionLast < 0.4 && premiumLast < 0) || (dtLast > ztLast && scores.T < 50) || (zbRateLast > 0.45 && pCur["2.5"] < 30)) stageIndex = 4;
else if (scores.T >= 65 && (scores.H < 50 || scores.F >= 75)) stageIndex = 3;
else if (scores.T >= 55 && scores.H >= 50) stageIndex = 2;
else stageIndex = 1;
const cycleStages = [
  { key: "ice", label: "冰点", en: "FREEZE" },
  { key: "repair", label: "修复", en: "REPAIR" },
  { key: "expand", label: "发酵 / 主升", en: "EXPANSION" },
  { key: "euphoria", label: "高潮 / 分歧", en: "EUPHORIA" },
  { key: "ebb", label: "退潮", en: "EBB" },
];
const cycle = {
  stageIndex,
  stages: cycleStages,
  metrics: [
    { label: "涨停家数", value: String(ztLast), tone: ztLast >= 60 ? "warm" : "neutral" },
    { label: "跌停家数", value: String(dtLast), tone: dtLast >= 30 ? "risk" : "neutral" },
    { label: "最高连板", value: `${maxBoardLast}板`, tone: maxBoardLast >= 5 ? "warm" : "neutral" },
    { label: "晋级率", value: `${(promotionLast * 100).toFixed(0)}%`, tone: promotionLast >= 0.5 ? "warm" : promotionLast < 0.35 ? "risk" : "neutral" },
    { label: "炸板率", value: `${(zbRateLast * 100).toFixed(0)}%`, tone: zbRateLast >= 0.4 ? "risk" : "neutral" },
    { label: "昨涨停溢价", value: `${premiumLast >= 0 ? "+" : ""}${premiumLast.toFixed(1)}%`, tone: premiumLast > 0 ? "warm" : "risk" },
  ],
  note: `连板高度${maxBoardLast}板、晋级率${(promotionLast * 100).toFixed(1)}%、炸板率${(zbRateLast * 100).toFixed(1)}%、昨涨停溢价${premiumLast >= 0 ? "+" : ""}${premiumLast.toFixed(2)}%；当前定位为“${cycleStages[stageIndex].label}”。`,
};

// ---------------------------------------------------------------------------
// Final payload
// ---------------------------------------------------------------------------
const taglineFor = (quadrant) => {
  switch (quadrant) {
    case "highT_lowH": return "高位抱团，结构松动是核心风险";
    case "highT_highH": return "扩散型强势，关注过热与拥挤";
    case "highT_midH": return "情绪回暖，扩散仍待确认";
    case "lowT_highH": return "结构先行走好，等待情绪确认";
    case "lowT_lowH": return "全面退潮，等待拐点";
    case "lowT_midH": return "情绪偏冷，观察修复";
    default: return "中性过渡，观察斜率";
  }
};
const summary = `情绪温度 ${scores.T}（${decorated.T.state}），结构健康 ${scores.H}（${decorated.H.state}）。脆弱性 ${scores.F}（${decorated.F.state}），估值安全垫 ${scores.V}（${decorated.V.state}）。`;
let trailingCarry = 0;
for (let i = N - 1; i >= 0 && raw.margin.lag[i]; i--) trailingCarry++;
const marginNote =
  trailingCarry > 0
    ? `两融：最近完整披露日${raw.margin.latestComplete}；最新交易日交易所数据未齐，尾部顺延${trailingCarry}个交易日。`
    : `两融：已更新至最近完整披露日${raw.margin.latestComplete}。`;
const dataStatus = {
  source: "Tushare 实盘",
  modeLabel: "Tushare 实盘",
  tokenConfigured: true,
  notes: [
    "数据源：Tushare Pro；沪深A股（不含北交所）；26个指标均为日频计算，指标不依赖新闻或政策事件。",
    `分位窗口：${W}个交易日（约3年）；估值分位10年；${WARMUP}日预热（250日新高指标）。`,
    marginNote,
    `核心抱团篮子：${raw.fundBasket.label}（${raw.fundBasket.rows}条公募持仓记录）；历史回看存在事后选择偏差。`,
  ],
};

const dashboard = {
  version: "V1.1",
  mode: "live",
  asOf: dashDate(dateLast),
  horizon: "30个交易日",
  generatedAt: new Date().toISOString(),
  heroNote: `Tushare Pro 实盘数据 · 数据截至 ${dashDate(dateLast)} · 26个日频指标 · 分位窗口约3年 / 估值10年`,
  headline: state.title,
  subhead: taglineFor(state.quadrant),
  summary,
  stance: state.stance,
  state: {
    quadrant: state.quadrant,
    title: state.title,
    tone: state.tone,
    stance: state.stance,
  },
  scores: decorated,
  categoryHeat,
  history,
  indicators,
  alerts,
  cycle,
  dataStatus,
  methodNote: `Tushare Pro 日频数据 · 分位窗口约3年/估值10年 · 26指标 · 生成于 ${new Date().toISOString()}`,
};

fs.writeFileSync(outPath, JSON.stringify(dashboard));
console.log(`[compute] ${outPath}`);
console.log(`[compute] asOf=${dashboard.asOf} state=${dashboard.headline} T=${scores.T} H=${scores.H} F=${scores.F} V=${scores.V} R=${scores.R}`);
console.log(`[compute] alerts=${alerts.length} indicators=${indicators.length} history=${history.length} size=${(fs.statSync(outPath).size / 1024).toFixed(1)}KB`);
