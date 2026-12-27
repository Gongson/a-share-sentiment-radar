// 26-indicator scoring engine (v1.1 methodology).
// Component percentiles are 0-100, direction already oriented as described in the workbook.

const clamp = (v, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback = 50) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const round1 = (v) => Math.round(v * 10) / 10;
const avg = (arr) => arr.reduce((s, v) => s + num(v), 0) / Math.max(1, arr.length);

export function computeScores(p = {}) {
  // T: heat = volume 30% + breadth 40% + leverage 15% + flows/expectations 15%
  const volume = avg([p["1.1"], p["1.2"], p["1.3"], p["1.4"]]);
  const breadth = avg([p["2.1"], p["2.2"], p["2.3"], p["2.4"], p["2.5"], p["2.7"]]);
  const leverage = avg([p["3.1d"], p["3.2"]]);
  const flows = avg([p["4.4"], p["5.4"]]);
  const T = 0.30 * volume + 0.40 * breadth + 0.15 * leverage + 0.15 * flows;

  // B: crowding / herding heat from 5.3 relative strength + basket turnover
  const B = avg([p["5.3r"], p["5.3t"]]);

  // H: structural health (diffusion, low concentration, low crowding, low herding)
  const H = avg([
    num(p["2.6"]),
    100 - num(p["5.1"]),
    100 - num(p["5.2"]),
    100 - B,
  ]);

  // F: fragility (turnover, margin level, margin buying, concentration, crowding, herding)
  const F = avg([
    num(p["1.2"]),
    num(p["3.1l"]),
    num(p["3.2"]),
    num(p["5.1"]),
    num(p["5.2"]),
    B,
  ]);

  // V: valuation cushion = 100 - average valuation percentile
  const V = 100 - avg([p["6.1pe"], p["6.1pb"]]);

  // R: volatility & dispersion regime
  const R = avg([
    num(p["4.1"]),
    num(p["4.2a"]),
    num(p["4.2f"]),
    num(p["4.3"]),
    num(p["4.5a"]),
  ]);

  return {
    T: round1(clamp(T)),
    H: round1(clamp(H)),
    F: round1(clamp(F)),
    V: round1(clamp(V)),
    R: round1(clamp(R)),
  };
}

export function gradeMetric(key, value) {
  const v = num(value);
  if (key === "T") {
    if (v >= 80) return { state: "过热", tone: "risk", short: "高温" };
    if (v >= 60) return { state: "偏热", tone: "hot", short: "偏热" };
    if (v >= 40) return { state: "中性", tone: "neutral", short: "中性" };
    if (v >= 20) return { state: "偏冷", tone: "cool", short: "偏冷" };
    return { state: "冰点", tone: "cool", short: "冰点" };
  }
  if (key === "H") {
    if (v >= 60) return { state: "扩散健康", tone: "good", short: "扩散" };
    if (v >= 40) return { state: "结构中性", tone: "neutral", short: "中性" };
    if (v >= 20) return { state: "结构收缩", tone: "warn", short: "收缩" };
    return { state: "极度收缩", tone: "risk", short: "极窄" };
  }
  if (key === "F") {
    if (v >= 80) return { state: "高脆弱", tone: "risk", short: "高脆弱" };
    if (v >= 60) return { state: "脆弱偏高", tone: "warn", short: "偏高" };
    if (v >= 40) return { state: "中性", tone: "neutral", short: "中性" };
    return { state: "低脆弱", tone: "good", short: "低" };
  }
  if (key === "V") {
    if (v >= 70) return { state: "安全垫厚", tone: "good", short: "厚" };
    if (v >= 40) return { state: "安全垫中性", tone: "neutral", short: "中性" };
    if (v >= 20) return { state: "安全垫偏薄", tone: "warn", short: "偏薄" };
    return { state: "安全垫薄", tone: "risk", short: "薄" };
  }
  if (key === "R") {
    if (v >= 80) return { state: "高波动", tone: "risk", short: "高波动" };
    if (v >= 60) return { state: "波动偏高", tone: "warn", short: "偏高" };
    if (v >= 40) return { state: "波动中性", tone: "neutral", short: "中性" };
    return { state: "低波/自满", tone: "cool", short: "低波" };
  }
  return { state: "—", tone: "neutral", short: "—" };
}

const SCORE_META = {
  T: {
    label: "情绪温度",
    en: "TEMPERATURE",
    desc: "量能、宽度、杠杆与资金/预期四个子项的加权热度。",
  },
  H: {
    label: "结构健康",
    en: "BREADTH HEALTH",
    desc: "等权扩散、成交集中度、行业拥挤与抱团热度的反面。",
  },
  F: {
    label: "脆弱性",
    en: "FRAGILITY",
    desc: "换手、两融水位、融资买入占比与交易拥挤的合成。",
  },
  V: {
    label: "估值安全垫",
    en: "VALUATION CUSHION",
    desc: "PE/PB 历史分位的反面；越高代表估值缓冲越厚。",
  },
  R: {
    label: "波动与分歧",
    en: "VOLATILITY & DISPERSION",
    desc: "已实现波动、振幅、横截面离散度与风格分化的合成。",
  },
};

export function decorateScores(scores) {
  const out = {};
  for (const key of ["T", "H", "F", "V", "R"]) {
    const g = gradeMetric(key, scores[key]);
    out[key] = {
      key,
      value: scores[key],
      ...SCORE_META[key],
      ...g,
    };
  }
  return out;
}

export function describeState(T, H) {
  const tHigh = T >= 60;
  const tLow = T <= 40;
  const hHigh = H >= 60;
  const hLow = H <= 40;
  if (tHigh && hHigh) {
    return {
      quadrant: "highT_highH",
      title: "扩散型强势",
      tone: "good",
      stance: "情绪偏热、结构扩散健康，属于普涨型强势；需要盯住脆弱性与估值是否进入极端区。",
    };
  }
  if (tHigh && hLow) {
    return {
      quadrant: "highT_lowH",
      title: "情绪偏热 · 结构收缩",
      tone: "warn",
      stance: "指数强、个股弱的高位抱团形态；温度高但宽度不健康，脆弱性一旦继续上升，容易从结构行情转入退潮。",
    };
  }
  if (tHigh && !hHigh && !hLow) {
    return {
      quadrant: "highT_midH",
      title: "情绪偏热 · 结构中性的扩散观察期",
      tone: "warm",
      stance: "情绪已经回暖，但扩散尚未全面确认；重点观察中位数/等权是否跟随、拥挤度是否继续抬升。",
    };
  }
  if (tLow && hHigh) {
    return {
      quadrant: "lowT_highH",
      title: "情绪偏冷 · 结构修复",
      tone: "repair",
      stance: "情绪仍在低位，但结构先行走好，属于底部背离/蓄势形态；等待量能、涨停生态与两融变化的确认。",
    };
  }
  if (tLow && hLow) {
    return {
      quadrant: "lowT_lowH",
      title: "全面退潮 / 冰点",
      tone: "risk",
      stance: "温度低、结构也弱，属于全面退潮区；不抢反弹，等待宽度与量能出现持续改善。",
    };
  }
  if (tLow) {
    return {
      quadrant: "lowT_midH",
      title: "情绪偏冷 · 结构中性",
      tone: "cool",
      stance: "情绪仍在低位徘徊，结构未继续恶化；属于观察区，等待拐点信号。",
    };
  }
  return {
    quadrant: "mid",
    title: "中性过渡区",
    tone: "neutral",
    stance: "温度与结构都不极端；多看斜率与背离，少做单边判断。",
  };
}

export const weightsInfo = {
  T: { volume: 0.30, breadth: 0.40, leverage: 0.15, flows: 0.15 },
  formula: "T = 0.30·量能 + 0.40·宽度 + 0.15·杠杆 + 0.15·资金/预期",
};
