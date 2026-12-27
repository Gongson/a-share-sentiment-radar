import { computeScores, decorateScores, describeState } from "./scoring.mjs";

const CATEGORY_META = [
  { key: "volume", no: "01", label: "量能", en: "VOLUME", color: "#ffb45c" },
  { key: "breadth", no: "02", label: "宽度与赚钱效应", en: "BREADTH", color: "#55e3d1" },
  { key: "leverage", no: "03", label: "杠杆资金（两融）", en: "LEVERAGE", color: "#ff8a5b" },
  { key: "volatility", no: "04", label: "波动与分歧", en: "VOLATILITY", color: "#8aa8ff" },
  { key: "game", no: "05", label: "博弈结构", en: "POSITIONING", color: "#c4a1ff" },
  { key: "valuation", no: "06", label: "估值水位", en: "VALUATION", color: "#7ee0a8" },
];

// Demo component percentiles. They reproduce the worked example from the methodology:
// T ~= 72.4, H ~= 30.5, F = 82.0, V = 24.0, R = 45.0
const P = {
  "1.1": 78, "1.2": 86, "1.3": 72, "1.4": 80,
  "2.1": 68, "2.2": 64, "2.3": 62, "2.4": 72, "2.5": 70, "2.6": 50, "2.7": 63,
  "3.1d": 82, "3.1l": 90, "3.2": 88,
  "4.1": 40, "4.2a": 45, "4.2f": 48, "4.3": 52, "4.4": 66, "4.5a": 40,
  "5.1": 80, "5.2": 74, "5.3r": 72, "5.3t": 76, "5.4": 58,
  "6.1pe": 74, "6.1pb": 78,
};

const INPUTS = [
  {
    id: "1.1", cat: "volume", name: "量能扩张率", value: "1.12×", percentile: 78, signal: "放量", tone: "warm",
    note: "当日成交额 / 前20日均额；E5 仍在上行，资金参与度维持扩张。",
  },
  {
    id: "1.2", cat: "volume", name: "换手率", value: "2.6%", percentile: 86, signal: "偏热", tone: "hot",
    note: "全A换手率（20日均）处近3年高分位；同时计入脆弱性。",
  },
  {
    id: "1.3", cat: "volume", name: "量价四象限", value: "QP +0.28", percentile: 72, signal: "放量涨占优", tone: "warm",
    note: "近20日“放量上涨”占比减“放量下跌”占比为正；未见放量滞涨。",
  },
  {
    id: "1.4", cat: "volume", name: "量能加速度", value: "+12.5%", percentile: 80, signal: "加速", tone: "warm",
    note: "5日均量相对5日前扩张；量能斜率仍为正。",
  },
  {
    id: "1.5", cat: "volume", name: "天量 / 地量", value: "未创天量", percentile: 76, signal: "无极端", tone: "neutral",
    note: "成交额未创60日新高；天量后价量背离、地量后首放量警报未触发。",
  },
  {
    id: "2.1", cat: "breadth", name: "涨跌家数比 ADR", value: "+0.32", percentile: 68, signal: "普涨偏多", tone: "warm",
    note: "(上涨家数 − 下跌家数) / 有效样本数，5日均。",
  },
  {
    id: "2.2", cat: "breadth", name: "均线之上比例", value: "62%", percentile: 64, signal: "中性偏强", tone: "neutral",
    note: "站上20日均线的个股占比62%；未进入>80%的过热区。",
  },
  {
    id: "2.3", cat: "breadth", name: "新高新低", value: "+35只", percentile: 62, signal: "新高占优", tone: "warm",
    note: "60日新高减新低家数的20日累计；趋势仍为正但斜率放缓。",
  },
  {
    id: "2.4", cat: "breadth", name: "涨停 / 跌停结构", value: "净 +52家", percentile: 72, signal: "涨停占优", tone: "warm",
    note: "涨停53家、跌停1家；剔除ST/北交所/上市首日。绝对数量偏高但未极端。",
  },
  {
    id: "2.5", cat: "breadth", name: "连板生态", value: "5板 · 46%", percentile: 70, signal: "高度尚可", tone: "neutral",
    note: "最高5板、晋级率46%、炸板率28%、昨涨停溢价+1.8%；高度尚可，边际转弱。",
  },
  {
    id: "2.6", cat: "breadth", name: "中位数 vs 指数", value: "−0.35%", percentile: 50, signal: "中位数跑输", tone: "risk",
    note: "等权收益 − 市值加权收益（20日累计）为负；典型“赚指数不赚钱”。",
  },
  {
    id: "2.7", cat: "breadth", name: "盈利广度", value: "52%", percentile: 63, signal: "扩散一般", tone: "neutral",
    note: "近20日收益为正的个股占比52%；刚过半数，不算普涨。",
  },
  {
    id: "3.1", cat: "leverage", name: "两融余额", value: "+3.2% / 水位90", percentile: 90, signal: "加杠杆·高位", tone: "hot",
    note: "余额20日扩张3.2%（变化分位82）；余额/流通市值水位分位90，脆弱性高。",
  },
  {
    id: "3.2", cat: "leverage", name: "融资买入占比", value: "10.6%", percentile: 88, signal: "杠杆偏热", tone: "hot",
    note: "融资买入额 / 全A成交额（5日均）；处于近3年高分位。",
  },
  {
    id: "3.3", cat: "leverage", name: "融资净买入与背离", value: "负背离", percentile: 35, signal: "杠杆退潮", tone: "risk",
    note: "指数20日上涨，但融资净买入20日累计衰减；3.3 背离警报已出现。",
  },
  {
    id: "4.1", cat: "volatility", name: "已实现波动率", value: "14.8%", percentile: 40, signal: "中低波", tone: "neutral",
    note: "沪深300 20日年化波动率，处于中低分位；低波环境容易积累自满。",
  },
  {
    id: "4.2", cat: "volatility", name: "振幅与极端日频率", value: "1.35% · 28%", percentile: 47, signal: "分歧可控", tone: "neutral",
    note: "5日均振幅1.35%；近20日大阴大阳（|日涨跌|>2%）占比28%；两项合并分位约47。",
  },
  {
    id: "4.3", cat: "volatility", name: "横截面离散度", value: "2.4%", percentile: 52, signal: "离散中性", tone: "neutral",
    note: "个股日收益横截面标准差（5日均）；结构分化处于中性水平。",
  },
  {
    id: "4.4", cat: "volatility", name: "大单主力资金", value: "+126亿", percentile: 66, signal: "净流入", tone: "warm",
    note: "超大单+大单20日累计净流入；主动资金仍为正，但强度一般。",
  },
  {
    id: "4.5", cat: "volatility", name: "风格分化", value: "−2.1pct", percentile: 40, signal: "大盘占优", tone: "neutral",
    note: "中证2000 − 沪深300 的20日收益差为负；绝对值分位40，风格撕裂不极端但偏大盘。",
  },
  {
    id: "5.1", cat: "game", name: "成交集中度", value: "42%", percentile: 80, signal: "成交集中", tone: "risk",
    note: "成交额前10%个股合计占全市场成交比重（20日均）；高位，提升结构脆弱性。",
  },
  {
    id: "5.2", cat: "game", name: "行业 / 主题拥挤度", value: "18.5%", percentile: 74, signal: "行业偏拥挤", tone: "risk",
    note: "单一行业成交额占比最高值18.5%；处历史较高分位，警惕踩踏。",
  },
  {
    id: "5.3", cat: "game", name: "核心抱团相对表现", value: "Rel +4.2%", percentile: 74, signal: "抱团偏热", tone: "risk",
    note: "核心抱团篮子相对收益分位72、篮子换手分位76，合成抱团热度 B=74；相对收益仍强。",
  },
  {
    id: "5.4", cat: "game", name: "股指期货基差", value: "年化 −1.2%", percentile: 58, signal: "贴水中性", tone: "neutral",
    note: "IF主力年化基差−1.2%；贴水未极端，但IC/IM贴水偏深，需继续跟踪。",
  },
  {
    id: "5.5", cat: "game", name: "龙虎榜席位", value: "机构 +8.6亿", percentile: 55, signal: "机构净买", tone: "neutral",
    note: "机构专用席位净买入为正；活跃游资上榜数与净买入边际回落。",
  },
  {
    id: "6.1", cat: "valuation", name: "PE / PB 分位", value: "PE 13.8x · PB 1.45x", percentile: 76, signal: "估值偏高", tone: "risk",
    note: "沪深300 PE分位74、PB分位78，合成估值分位76；安全垫 V=24，偏薄。",
  },
];

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function tradingDaysBack(n, end = "2026-12-25") {
  const out = [];
  const d = new Date(`${end}T00:00:00Z`);
  while (out.length < n) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) out.unshift(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out;
}

const clamp = (v, lo = 2, hi = 98) => Math.min(hi, Math.max(lo, v));
const r1 = (v) => Math.round(v * 10) / 10;

function makeHistory(scores) {
  const n = 60;
  const dates = tradingDaysBack(n);
  const rand = seeded(20261225);
  const specs = {
    T: { start: 48, noise: 1.9, phase: 0.2, slope: 0.88 },
    H: { start: 57, noise: 1.4, phase: 1.1, slope: 1.55 },
    F: { start: 51, noise: 1.5, phase: 2.0, slope: 1.18 },
    V: { start: 34, noise: 0.8, phase: 0.6, slope: 0.85 },
    R: { start: 46, noise: 2.4, phase: 1.7, slope: 0.8 },
  };
  const series = {};
  for (const k of Object.keys(specs)) {
    const sp = specs[k];
    const arr = [];
    for (let i = 0; i < n; i++) {
      const frac = i / (n - 1);
      const base = sp.start + (scores[k] - sp.start) * Math.pow(frac, sp.slope);
      const noise = (rand() * 2 - 1) * sp.noise * (1 - 0.55 * frac) + Math.sin(frac * Math.PI * 3 + sp.phase) * sp.noise * 0.35;
      arr.push(clamp(base + noise));
    }
    arr[n - 1] = scores[k];
    series[k] = arr;
  }
  return dates.map((date, i) => ({
    date,
    T: r1(series.T[i]),
    H: r1(series.H[i]),
    F: r1(series.F[i]),
    V: r1(series.V[i]),
    R: r1(series.R[i]),
  }));
}

export function buildDemoDashboard() {
  const scores = computeScores(P);
  const decorated = decorateScores(scores);
  const state = describeState(scores.T, scores.H);
  const history = makeHistory(scores);

  const categories = CATEGORY_META.map((meta) => {
    const items = INPUTS.filter((i) => i.cat === meta.key);
    const score = Math.round(items.reduce((s, i) => s + i.percentile, 0) / Math.max(1, items.length));
    return { ...meta, score };
  });

  const summary = `情绪温度 ${scores.T}（${decorated.T.state}），结构健康 ${scores.H}（${decorated.H.state}）。脆弱性 ${scores.F}（${decorated.F.state}），估值安全垫 ${scores.V}（${decorated.V.state}）。`;
  const stance = state.stance;

  return {
    version: "V1.1",
    mode: "demo",
    asOf: "2026-12-25",
    horizon: "30个交易日",
    generatedAt: new Date().toISOString(),
    headline: state.title,
    subhead: "高位抱团，结构松动是核心风险",
    summary,
    stance,
    state: {
      quadrant: state.quadrant,
      title: state.title,
      tone: state.tone,
      stance: state.stance,
    },
    scores: decorated,
    categoryHeat: categories,
    history,
    indicators: INPUTS,
    alerts: [
      {
        kind: "risk", level: "高", title: "指数与宽度背离",
        detail: "中位数与等权收益落后指数，2.6 处中位分位；上涨集中在权重与抱团方向，赚钱效应并未全面扩散。",
      },
      {
        kind: "risk", level: "高", title: "低波自满 × 高脆弱",
        detail: "R=45 处于中性偏低波动，F=82 处高位；低波动环境掩盖了杠杆与拥挤，一旦外部扰动出现，尾部风险不对称。",
      },
      {
        kind: "warn", level: "中", title: "杠杆退潮背离",
        detail: "指数20日上涨，但融资净买入20日累计衰减，3.3 转负；同时融资买入占比仍处高分位，杠杆结构偏脆。",
      },
      {
        kind: "warn", level: "中", title: "短线生态边际转弱",
        detail: "连板高度维持5板，但晋级率46%、炸板率28%、昨涨停溢价回落至+1.8%；处于高潮向分歧过渡阶段。",
      },
      {
        kind: "warn", level: "中", title: "成交与行业拥挤",
        detail: "成交额前10%个股占比42%、单一行业成交占比18.5%，均处高分位；一旦主线分歧，容易形成踩踏。",
      },
      {
        kind: "warn", level: "中", title: "估值安全垫偏薄",
        detail: "沪深300 PE 分位74、PB 分位78，合成估值分位76；V=24 意味着指数上行空间受估值约束。",
      },
      {
        kind: "support", level: "支撑", title: "量能与主动资金仍为正",
        detail: "量能扩张率1.12、量能加速度+12.5%，大单20日净流入为正；短期尚未确认退潮，警惕但不追高。",
      },
    ],
    cycle: {
      stageIndex: 3,
      stages: [
        { key: "ice", label: "冰点", en: "FREEZE" },
        { key: "repair", label: "修复", en: "REPAIR" },
        { key: "expand", label: "发酵 / 主升", en: "EXPANSION" },
        { key: "euphoria", label: "高潮 / 分歧", en: "EUPHORIA" },
        { key: "ebb", label: "退潮", en: "EBB" },
      ],
      metrics: [
        { label: "涨停家数", value: "53", tone: "warm" },
        { label: "跌停家数", value: "1", tone: "neutral" },
        { label: "最高连板", value: "5板", tone: "warm" },
        { label: "晋级率", value: "46%", tone: "neutral" },
        { label: "炸板率", value: "28%", tone: "warn" },
        { label: "昨涨停溢价", value: "+1.8%", tone: "neutral" },
      ],
      note: "连板高度尚可，但晋级率与溢价回落、炸板率抬升：处于“高潮/分歧”而非健康启动期。",
    },
    dataStatus: {
      source: "演示数据（Demo）",
      modeLabel: "演示模式",
      tokenConfigured: false,
      notes: [
        "当前为合成演示数据，仅用于验证界面与评分口径。",
        "接入 Tushare Token 后，将自动切换为真实行情计算。",
      ],
    },
    methodNote: "分位窗口：情绪类约3–5年，估值类10年；所有阈值以滚动分位为准。",
  };
}
