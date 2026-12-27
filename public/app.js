const TONE_COLORS = {
  risk: "#ff5f73",
  hot: "#ff8f5e",
  warm: "#f6cb67",
  warn: "#f6cb67",
  neutral: "#94a8c8",
  cool: "#55c7e4",
  good: "#6fe3a6",
  repair: "#7fa9ff",
};

const SCORE_COLORS = {
  T: "#ffb45c",
  H: "#5ee7d4",
  F: "#ff6b7c",
  V: "#6fe3a6",
  R: "#8aa8ff",
};

const CHART_MODES = {
  TH: {
    series: [
      { key: "T", label: "情绪温度 T", color: "#ffb45c" },
      { key: "H", label: "结构健康 H", color: "#5ee7d4" },
    ],
  },
  FR: {
    series: [
      { key: "F", label: "脆弱性 F", color: "#ff6b7c" },
      { key: "R", label: "波动与分歧 R", color: "#8aa8ff" },
    ],
  },
  V: {
    series: [{ key: "V", label: "估值安全垫 V", color: "#6fe3a6" }],
  },
};

const SHORT_CAT = {
  volume: "量能",
  breadth: "宽度",
  leverage: "杠杆",
  volatility: "波动",
  game: "博弈",
  valuation: "估值",
};

const state = {
  data: null,
  chartMode: "TH",
  filter: "all",
  toastTimer: null,
  navObserved: false,
  staticMode: false,
};

const $ = (sel) => document.querySelector(sel);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fmt1 = (v) => Number(v).toFixed(1);
const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

async function boot() {
  bindEvents();
  const isStatic = document.documentElement.dataset.static === "true";
  state.staticMode = isStatic;
  let initial = null;
  try {
    const inline = document.getElementById("initial-data");
    if (inline && inline.textContent.trim().startsWith("{")) {
      initial = JSON.parse(inline.textContent);
    }
  } catch (err) {
    console.warn("inline initial data parse failed", err);
  }
  if (initial) {
    state.data = initial;
    renderAll();
    setupNavObserver();
  }
  if (isStatic) {
    const btn = document.getElementById("refreshBtn");
    if (btn) {
      btn.title = "重新载入静态快照";
      btn.setAttribute("aria-label", "重新载入静态快照");
    }
    if (!initial) {
      $("#stateTitle").textContent = "数据加载失败";
      $("#stateSummary").textContent = "静态快照缺少内嵌数据，请检查构建产物。";
      showToast("静态快照缺少内嵌数据");
    }
    return;
  }
  try {
    const res = await fetch("/api/dashboard", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.data = data;
    renderAll();
    setupNavObserver();
  } catch (err) {
    console.error(err);
    if (initial) {
      showToast("后台数据刷新失败，当前显示首屏缓存数据");
      return;
    }
    $("#stateTitle").textContent = "数据加载失败";
    $("#stateSummary").textContent = "无法读取 /api/dashboard。请确认服务已启动后重试。";
    $("#heroNoteText").textContent = "无法载入数据。";
    showToast(`数据加载失败：${err.message}`);
  }
}

function bindEvents() {
  document.getElementById("chartTabs").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-mode]");
    if (!btn || !state.data) return;
    state.chartMode = btn.dataset.mode;
    renderTrend();
  });

  document.getElementById("filterBar").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-filter]");
    if (!btn || !state.data) return;
    state.filter = btn.dataset.filter;
    renderIndicators();
  });

  document.getElementById("refreshBtn").addEventListener("click", refreshData);

  window.addEventListener("resize", debounce(() => {
    if (state.data) renderTrend();
  }, 150));
}

function debounce(fn, wait) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

async function refreshData() {
  if (state.staticMode) {
    showToast("正在重新载入静态快照…");
    setTimeout(() => window.location.reload(), 350);
    return;
  }
  const btn = document.getElementById("refreshBtn");
  btn.classList.add("spinning");
  try {
    const res = await fetch("/api/refresh", { method: "POST" });
    const json = await res.json();
    if (json.dashboard) {
      state.data = json.dashboard;
      renderAll();
    }
    showToast(json.message || (json.ok ? "已刷新" : "刷新失败"));
  } catch (err) {
    showToast(`刷新失败：${err.message}`);
  } finally {
    setTimeout(() => btn.classList.remove("spinning"), 480);
  }
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

function renderAll() {
  renderHero();
  renderScores();
  renderCategoryHeat();
  renderIndicators();
  renderAlerts();
  renderCycle();
  renderTrend();
  renderMatrix();
  renderDataStrip();
}

/* ---------------- Hero ---------------- */
function renderHero() {
  const d = state.data;
  const { T, H } = d.scores;
  const badge = document.getElementById("stateTone");
  badge.className = `state-badge tone-${d.state.tone}`;
  badge.textContent = `${T.state} × ${H.short}`;
  document.getElementById("stateTitle").textContent = d.headline;
  document.getElementById("stateTagline").textContent = d.subhead;
  document.getElementById("stateSummary").textContent = d.stance;
  document.getElementById("asOfTop").textContent = d.asOf;
  document.getElementById("asOfMain").textContent = d.asOf;
  document.getElementById("horizonText").textContent = d.horizon;
  document.getElementById("sourceLabel").textContent = d.dataStatus.source;
  document.getElementById("modeText").textContent = d.dataStatus.modeLabel;
  document.getElementById("modeBadge").classList.toggle("live", d.mode === "live");
  document.getElementById("heroNoteText").textContent = d.heroNote || (d.dataStatus.notes || []).join(" ");
}

/* ---------------- Score cards ---------------- */
function renderScores() {
  const d = state.data;
  const order = ["T", "H", "F", "V", "R"];
  const C = 2 * Math.PI * 40;
  document.getElementById("scoreStrip").innerHTML = order
    .map((key, i) => {
      const s = d.scores[key];
      const color = SCORE_COLORS[key];
      const offset = C * (1 - clamp(s.value, 0, 100) / 100);
      return `
        <article class="score-card" style="--tone:${color}">
          <div class="gauge" aria-label="${esc(s.label)} ${fmt1(s.value)} 分">
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <circle class="gauge-track" cx="50" cy="50" r="40"></circle>
              <circle class="gauge-value" cx="50" cy="50" r="40"
                stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"></circle>
            </svg>
            <div class="gauge-num"><b>${fmt1(s.value)}</b><small>/ 100</small></div>
          </div>
          <div class="score-info">
            <div class="score-head">
              <span class="score-label">${esc(s.label)}</span>
              <span class="score-tone tone-${s.tone}">${esc(s.state)}</span>
            </div>
            <span class="score-en">${esc(s.en)}</span>
            <p class="score-desc">${esc(s.desc)}</p>
          </div>
        </article>`;
    })
    .join("");
}

/* ---------------- Category heat ---------------- */
function renderCategoryHeat() {
  const d = state.data;
  const el = document.getElementById("categoryHeat");
  el.innerHTML = d.categoryHeat
    .map(
      (c) => `
        <div class="cat-heat-item" style="--cat-color:${c.color}">
          <div class="cat-heat-top"><span>${esc(SHORT_CAT[c.key] || c.label)}</span><b>${c.score}</b></div>
          <div class="cat-heat-bar"><i style="width:${clamp(c.score, 0, 100)}%"></i></div>
        </div>`
    )
    .join("");
}

/* ---------------- Indicator explorer ---------------- */
function renderIndicators() {
  const d = state.data;
  const filter = state.filter;
  const total = d.indicators.length;
  const filterBar = document.getElementById("filterBar");
  const filters = [{ key: "all", label: `全部 ${total}` }, ...d.categoryHeat.map((c) => ({ key: c.key, label: c.label }))];
  filterBar.innerHTML = filters
    .map((f) => `<button type="button" class="filter-btn ${filter === f.key ? "active" : ""}" data-filter="${f.key}">${esc(f.label)}</button>`)
    .join("");

  const groups = document.getElementById("indicatorGroups");
  groups.innerHTML = d.categoryHeat
    .map((cat) => {
      const items = d.indicators.filter((i) => i.cat === cat.key);
      const hidden = filter !== "all" && filter !== cat.key;
      return `
        <section class="indicator-group" data-cat="${cat.key}" style="--cat-color:${cat.color}" ${hidden ? "hidden" : ""}>
          <div class="group-head">
            <div class="group-title">
              <span class="cat-no">${cat.no}</span>
              <span>${esc(cat.label)}</span>
              <span class="cat-en">${esc(cat.en)}</span>
            </div>
            <div class="group-score">类均分位 <b>${cat.score}</b> · ${items.length} 项</div>
          </div>
          <div class="ind-grid">
            ${items.map((it) => indicatorCard(it, cat)).join("")}
          </div>
        </section>`;
    })
    .join("");
}

function indicatorCard(it, cat) {
  const long = it.value.length > 13;
  return `
    <article class="ind-card" style="--cat-color:${cat.color}; --p:${clamp(it.percentile, 0, 100)}%">
      <div class="ind-top">
        <span class="ind-id">${esc(it.id)}</span>
        <span class="ind-name">${esc(it.name)}</span>
        <span class="pill ind-pill tone-${it.tone}">${esc(it.signal)}</span>
      </div>
      <div class="ind-value ${long ? "small" : ""}">${esc(it.value)}</div>
      <div class="ind-bar"><i></i></div>
      <div class="ind-foot"><span>滚动分位</span><span><b>${it.percentile}</b> / 100</span></div>
      <p class="ind-note">${esc(it.note)}</p>
    </article>`;
}

/* ---------------- Alerts ---------------- */
function renderAlerts() {
  const d = state.data;
  document.getElementById("alertCount").textContent = `${d.alerts.length} 项观察`;
  document.getElementById("alertCount").className = "panel-chip tone-neutral";
  document.getElementById("alertList").innerHTML = d.alerts
    .map(
      (a) => `
        <div class="alert-item kind-${a.kind}">
          <div class="alert-head">
            <div class="alert-title">${esc(a.title)}</div>
            <span class="alert-level">${esc(a.level)}</span>
          </div>
          <p class="alert-detail">${esc(a.detail)}</p>
        </div>`
    )
    .join("");
}

/* ---------------- Short-term cycle ---------------- */
function renderCycle() {
  const d = state.data;
  const cycle = d.cycle;
  const stageTones = ["cool", "good", "warm", "hot", "risk"];
  const stageTone = stageTones[cycle.stageIndex] || "neutral";
  const chip = document.getElementById("cycleChip");
  chip.className = `panel-chip tone-${stageTone}`;
  chip.textContent = cycle.stages[cycle.stageIndex]?.label || "—";
  document.getElementById("cycleStepper").innerHTML = cycle.stages
    .map((s, i) => {
      const cls = i < cycle.stageIndex ? "done" : i === cycle.stageIndex ? "active" : "";
      return `
        <div class="cycle-step ${cls}">
          <div class="cycle-dot">${i + 1}</div>
          <div class="cycle-label">${esc(s.label)}</div>
          <span class="cycle-en">${esc(s.en)}</span>
        </div>`;
    })
    .join("");
  document.getElementById("cycleMetrics").innerHTML = cycle.metrics
    .map(
      (m) => `
        <div class="cycle-metric" style="--tone:${TONE_COLORS[m.tone] || TONE_COLORS.neutral}">
          <span>${esc(m.label)}</span>
          <strong>${esc(m.value)}</strong>
        </div>`
    )
    .join("");
  document.getElementById("cycleNote").textContent = cycle.note;
}

/* ---------------- Trend chart ---------------- */
function renderTrend() {
  const d = state.data;
  if (!d) return;
  const container = document.getElementById("trendChart");
  const wrap = container.closest(".chart-wrap");
  const tooltip = document.getElementById("chartTooltip");
  const cfg = CHART_MODES[state.chartMode];
  const history = d.history;
  const n = history.length;
  const W = Math.max(300, Math.round(container.clientWidth || 800));
  const H = Math.max(220, Math.round(container.clientHeight || 330));
  const pad = { l: 38, r: 18, t: 14, b: 28 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const bottom = pad.t + plotH;
  const x = (i) => pad.l + (i / (n - 1)) * plotW;
  const y = (v) => pad.t + (1 - clamp(v, 0, 100) / 100) * plotH;
  const last = history[n - 1];

  document.getElementById("chartLegend").innerHTML = cfg.series
    .map((s) => `<span class="legend-item" style="--c:${s.color}"><i></i>${esc(s.label)} · ${fmt1(last[s.key])}</span>`)
    .join("");
  document.querySelectorAll("#chartTabs button").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === state.chartMode);
  });

  const yTicks = [0, 20, 40, 60, 80, 100];
  const grid = yTicks
    .map((v) => {
      const yy = y(v);
      return `
        <line class="chart-grid-line ${v === 0 || v === 100 ? "strong" : ""}" x1="${pad.l}" y1="${yy.toFixed(1)}" x2="${pad.l + plotW}" y2="${yy.toFixed(1)}"></line>
        <text class="chart-axis-text" x="${pad.l - 9}" y="${(yy + 3.2).toFixed(1)}" text-anchor="end">${v}</text>`;
    })
    .join("");

  const tickCount = W < 520 ? 4 : 6;
  const tickIdx = new Set([0, n - 1]);
  for (let k = 1; k < tickCount - 1; k++) tickIdx.add(Math.round((k * (n - 1)) / (tickCount - 1)));
  const xLabels = [...tickIdx]
    .sort((a, b) => a - b)
    .map((i) => `<text class="chart-axis-text" x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${history[i].date.slice(5)}</text>`)
    .join("");

  const defs = cfg.series
    .map(
      (s) => `
        <linearGradient id="area-${s.key}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${s.color}" stop-opacity="0.24" />
          <stop offset="0.7" stop-color="${s.color}" stop-opacity="0.05" />
          <stop offset="1" stop-color="${s.color}" stop-opacity="0" />
        </linearGradient>`
    )
    .join("");

  const series = cfg.series
    .map((s) => {
      const pts = history.map((h, i) => ({ x: x(i), y: y(h[s.key]) }));
      const line = smoothPath(pts);
      const area = `${line} L ${pts[n - 1].x.toFixed(2)} ${bottom.toFixed(2)} L ${pts[0].x.toFixed(2)} ${bottom.toFixed(2)} Z`;
      return `
        <path d="${area}" fill="url(#area-${s.key})"></path>
        <path class="chart-line" d="${line}" stroke="${s.color}" style="filter:drop-shadow(0 0 6px ${s.color}55)"></path>
        <circle class="chart-dot" cx="${pts[n - 1].x.toFixed(2)}" cy="${pts[n - 1].y.toFixed(2)}" r="4" fill="${s.color}"></circle>`;
    })
    .join("");

  const hoverDots = cfg.series
    .map((s) => `<circle id="hoverDot-${s.key}" r="4.6" fill="${s.color}" stroke="#081120" stroke-width="2" style="display:none"></circle>`)
    .join("");

  const svg = `
    <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="近60个交易日指标趋势">
      <defs>${defs}</defs>
      ${grid}
      ${xLabels}
      ${series}
      <line id="hoverLine" class="chart-hover-line" x1="0" y1="${pad.t}" x2="0" y2="${bottom}" style="display:none"></line>
      ${hoverDots}
      <rect id="hoverRect" x="${pad.l}" y="${pad.t}" width="${plotW}" height="${plotH}" fill="transparent"></rect>
    </svg>`;

  container.innerHTML = svg;
  tooltip.hidden = true;

  const svgEl = container.querySelector("svg");
  const hoverLine = svgEl.querySelector("#hoverLine");
  const hoverRect = svgEl.querySelector("#hoverRect");

  const hideHover = () => {
    tooltip.hidden = true;
    hoverLine.style.display = "none";
    cfg.series.forEach((s) => {
      const dot = svgEl.querySelector(`#hoverDot-${s.key}`);
      if (dot) dot.style.display = "none";
    });
  };

  svgEl.addEventListener("mousemove", (e) => {
    const rect = svgEl.getBoundingClientRect();
    const localX = ((e.clientX - rect.left) / rect.width) * W;
    const idx = clamp(Math.round(((localX - pad.l) / plotW) * (n - 1)), 0, n - 1);
    const h = history[idx];
    hoverLine.setAttribute("x1", x(idx).toFixed(1));
    hoverLine.setAttribute("x2", x(idx).toFixed(1));
    hoverLine.style.display = "";
    cfg.series.forEach((s) => {
      const dot = svgEl.querySelector(`#hoverDot-${s.key}`);
      if (dot) {
        dot.setAttribute("cx", x(idx).toFixed(1));
        dot.setAttribute("cy", y(h[s.key]).toFixed(1));
        dot.style.display = "";
      }
    });
    tooltip.innerHTML = `
      <div class="tt-date">${esc(h.date)}</div>
      ${cfg.series
        .map(
          (s) =>
            `<div class="tt-row"><span><i style="--c:${s.color}"></i>${esc(s.label)}</span><b>${fmt1(h[s.key])}</b></div>`
        )
        .join("")}`;
    tooltip.hidden = false;
    const wr = wrap.getBoundingClientRect();
    const tipW = tooltip.offsetWidth;
    let left = e.clientX - wr.left + 16;
    if (left + tipW > wr.width - 6) left = e.clientX - wr.left - tipW - 16;
    left = clamp(left, 4, Math.max(4, wr.width - tipW - 4));
    const tipH = tooltip.offsetHeight;
    let top = e.clientY - wr.top - 24;
    top = clamp(top, 2, Math.max(2, wr.height - tipH - 2));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  });
  svgEl.addEventListener("mouseleave", hideHover);
  hoverRect.addEventListener("mouseleave", hideHover);
  void hoverRect;
}

function smoothPath(pts) {
  if (!pts.length) return "";
  if (pts.length === 1) return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

/* ---------------- State matrix ---------------- */
function renderMatrix() {
  const d = state.data;
  const T = clamp(d.scores.T.value, 0, 100);
  const H = clamp(d.scores.H.value, 0, 100);
  const left = 52, top = 24, w = 376, h = 284;
  const right = left + w, bottom = top + h;
  const xMid = left + w / 2, yMid = top + h / 2;
  const px = left + (T / 100) * w;
  const py = top + (1 - H / 100) * h;
  const xT = (v) => left + (v / 100) * w;
  const yH = (v) => top + (1 - v / 100) * h;
  const labelY = py < top + 34 ? py + 22 : py - 14;

  const svg = `
    <svg viewBox="0 0 460 365" role="img" aria-label="情绪温度与结构健康状态矩阵">
      <rect class="matrix-bg-repair" x="${left}" y="${top}" width="${w / 2}" height="${h / 2}"></rect>
      <rect class="matrix-bg-good" x="${xMid}" y="${top}" width="${w / 2}" height="${h / 2}"></rect>
      <rect class="matrix-bg-risk" x="${left}" y="${yMid}" width="${w / 2}" height="${h / 2}"></rect>
      <rect class="matrix-bg-warn" x="${xMid}" y="${yMid}" width="${w / 2}" height="${h / 2}"></rect>
      <rect class="matrix-band" x="${xT(40)}" y="${top}" width="${xT(60) - xT(40)}" height="${h}"></rect>
      <rect class="matrix-band" x="${left}" y="${yH(60)}" width="${w}" height="${yH(40) - yH(60)}"></rect>
      ${[40, 60].map((v) => `<line class="matrix-mid" x1="${xT(v).toFixed(1)}" y1="${top}" x2="${xT(v).toFixed(1)}" y2="${bottom}"></line>`).join("")}
      ${[40, 60].map((v) => `<line class="matrix-mid" x1="${left}" y1="${yH(v).toFixed(1)}" x2="${right}" y2="${yH(v).toFixed(1)}"></line>`).join("")}
      <line class="matrix-mid" x1="${xMid}" y1="${top}" x2="${xMid}" y2="${bottom}" style="stroke-dasharray:0"></line>
      <line class="matrix-mid" x1="${left}" y1="${yMid}" x2="${right}" y2="${yMid}" style="stroke-dasharray:0"></line>
      <rect x="${left}" y="${top}" width="${w}" height="${h}" fill="none" stroke="rgba(151,176,220,.22)"></rect>

      <text class="matrix-quadrant-title" x="${left + 14}" y="${top + 26}">底部背离 / 蓄势</text>
      <text class="matrix-quadrant-sub" x="${left + 14}" y="${top + 41}">T 低 · H 高</text>
      <text class="matrix-quadrant-title" x="${right - 14}" y="${top + 26}" text-anchor="end">扩散型强势</text>
      <text class="matrix-quadrant-sub" x="${right - 14}" y="${top + 41}" text-anchor="end">T 高 · H 高</text>
      <text class="matrix-quadrant-title" x="${left + 14}" y="${bottom - 26}">全面退潮 / 冰点</text>
      <text class="matrix-quadrant-sub" x="${left + 14}" y="${bottom - 11}">T 低 · H 低</text>
      <text class="matrix-quadrant-title" x="${right - 14}" y="${bottom - 26}" text-anchor="end">指数强 · 个股弱</text>
      <text class="matrix-quadrant-sub" x="${right - 14}" y="${bottom - 11}" text-anchor="end">T 高 · H 低</text>

      ${[0, 20, 40, 60, 80, 100].map((v) => `<line x1="${xT(v)}" y1="${bottom}" x2="${xT(v)}" y2="${bottom + 4}" stroke="rgba(151,176,220,.35)"></line>`).join("")}
      ${[0, 20, 40, 60, 80, 100].map((v) => `<line x1="${left - 4}" y1="${yH(v)}" x2="${left}" y2="${yH(v)}" stroke="rgba(151,176,220,.35)"></line>`).join("")}
      ${[0, 20, 40, 60, 80, 100].map((v) => `<text class="matrix-axis-label" x="${xT(v)}" y="${bottom + 18}" text-anchor="middle">${v}</text>`).join("")}
      ${[0, 20, 40, 60, 80, 100].map((v) => `<text class="matrix-axis-label" x="${left - 10}" y="${(yH(v) + 3.5).toFixed(1)}" text-anchor="end">${v}</text>`).join("")}
      <text class="matrix-axis-label" x="${left}" y="14" text-anchor="start">结构健康 H ↑</text>
      <text class="matrix-axis-label" x="${right}" y="350" text-anchor="end">情绪温度 T →</text>

      <line x1="${left}" y1="${py.toFixed(1)}" x2="${px.toFixed(1)}" y2="${py.toFixed(1)}" stroke="rgba(255,180,92,.28)" stroke-dasharray="3 5"></line>
      <line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${px.toFixed(1)}" y2="${bottom}" stroke="rgba(255,180,92,.28)" stroke-dasharray="3 5"></line>
      <circle class="matrix-dot-glow" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="18">
        <animate attributeName="r" values="14;22;14" dur="2.8s" repeatCount="indefinite"></animate>
        <animate attributeName="opacity" values="0.9;0.35;0.9" dur="2.8s" repeatCount="indefinite"></animate>
      </circle>
      <circle class="matrix-dot" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="6.2"></circle>
      <text class="matrix-dot-label" x="${px.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle">当前</text>
    </svg>`;

  document.getElementById("matrixChart").innerHTML = svg;
  const chip = document.getElementById("matrixChip");
  chip.className = `panel-chip tone-${d.state.tone}`;
  chip.textContent = `T ${fmt1(T)} · H ${fmt1(H)}`;
  document.getElementById("matrixNote").textContent = `当前 T=${fmt1(T)}、H=${fmt1(H)}，落在“${d.state.title}”区域。分界：T/H ≥60 为高、≤40 为低、40–60 为中性带。`;
}

/* ---------------- Data strip ---------------- */
function renderDataStrip() {
  const d = state.data;
  const title = document.getElementById("dataSourceTitle");
  const badge = document.getElementById("dataStatusBadge");
  title.textContent = d.dataStatus.source;
  badge.textContent = d.dataStatus.modeLabel;
  badge.className = `data-status-badge tone-${d.mode === "live" ? "good" : "warm"}`;
  const generated = new Date(d.generatedAt);
  const generatedLabel = Number.isNaN(generated.getTime())
    ? d.generatedAt
    : generated.toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const items = [
    ...(d.dataStatus.notes || []),
    `数据截至 ${d.asOf} · 模型版本 ${d.version} · 生成于 ${generatedLabel}`,
  ];
  document.getElementById("dataStripBody").innerHTML = items.map((t) => `<div>${esc(t)}</div>`).join("");
  document.getElementById("footerMeta").textContent =
    `观察窗口：${d.horizon} · 指标：${d.indicators.length} 个 · 模型版本：${d.version} · 数据截至：${d.asOf}`;
}

/* ---------------- Nav highlight ---------------- */
function setupNavObserver() {
  if (state.navObserved) return;
  state.navObserved = true;
  const links = [...document.querySelectorAll(".nav a")];
  const map = new Map(links.map((a) => [a.getAttribute("href").slice(1), a]));
  const sections = ["overview", "structure", "cycle", "indicators", "method"]
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  const obs = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        links.forEach((l) => l.classList.remove("active"));
        const link = map.get(entry.target.id);
        if (link) link.classList.add("active");
      });
    },
    { rootMargin: "-35% 0px -55% 0px", threshold: 0 }
  );
  sections.forEach((el) => obs.observe(el));
}

boot();
