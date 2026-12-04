const fmtPct = (value, digits = 2) =>
  value == null ? "–" : `${(value * 100).toFixed(digits)}%`;

const fmtWon = (value) =>
  value == null ? "–" : `${Math.round(value).toLocaleString("ko-KR")}원`;

const fmtSignedWon = (value) =>
  value == null ? "–" : `${value >= 0 ? "+" : "−"}${Math.abs(Math.round(value)).toLocaleString("ko-KR")}원`;

const cls = (value) => (value == null ? "" : value >= 0 ? "up" : "down");

const fetchJson = async (path) => {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path} 로드 실패`);
  return response.json();
};

const RANGES = [
  { id: "1m", label: "1M", weeks: 5 },
  { id: "3m", label: "3M", weeks: 13 },
  { id: "6m", label: "6M", weeks: 26 },
  { id: "1y", label: "1Y", weeks: 52 },
  { id: "2y", label: "2Y", weeks: Infinity },
];

const state = { perf: null, seed: null, range: "2y", chart: null };

const getSeed = (perf) => {
  const saved = Number.parseFloat(localStorage.getItem("seedMoney"));
  if (Number.isFinite(saved) && saved > 0) return saved * 10_000;
  return perf.seedMoney ?? 10_000_000;
};

const setSeed = (won) => {
  state.seed = won;
  localStorage.setItem("seedMoney", String(Math.round(won / 10_000)));
};

const trailingMonthReturn = (history) => {
  if (history.length < 2) return null;
  const now = history.at(-1);
  const then = history.at(Math.max(1, history.length - 5));
  return (1 + now.cumulative) / (1 + then.cumulative) - 1;
};

const renderSummary = (perf, seed) => {
  const latest = perf.latest;
  document.querySelector("#updated-at").textContent = latest
    ? `기준일 ${perf.asOf} · 갱신 ${perf.updatedAt}`
    : "아직 시세 데이터가 없습니다.";

  const current = document.querySelector("#current-value");
  const profitLine = document.querySelector("#profit-line");
  if (latest) {
    const scale = seed / perf.seedMoney;
    const currentValue = latest.currentValue * scale;
    const totalProfit = currentValue - seed;
    current.textContent = fmtWon(currentValue);
    const rate = currentValue / seed - 1;
    profitLine.textContent = `총 손익 ${fmtSignedWon(totalProfit)} (${rate >= 0 ? "+" : ""}${(rate * 100).toFixed(2)}%)`;
    profitLine.className = `sub ${cls(totalProfit)}`;
  }

  const setStat = (id, value) => {
    const el = document.querySelector(id);
    el.textContent = value == null ? "–" : value >= 0 ? `+${fmtPct(value)}` : fmtPct(value);
    el.className = `value ${cls(value)}`;
  };

  setStat("#weekly-return", latest?.return);
  setStat("#monthly-return", trailingMonthReturn(perf.history ?? []));
  setStat("#cumulative-return", latest?.cumulative);
};

const cell = (content, { className = "", tag = "td" } = {}) => {
  const el = document.createElement(tag);
  el.textContent = content ?? "";
  el.className = className;
  return el;
};

const renderAssetsTable = (perf, seed) => {
  const tbody = document.querySelector("#assets-table tbody");
  const tfoot = document.querySelector("#assets-table tfoot");
  tbody.innerHTML = "";
  tfoot.innerHTML = "";
  const assets = perf.assets ?? [];
  if (assets.length === 0) {
    tbody.append(cell("데이터가 아직 없습니다.", { tag: "td" }));
    return;
  }

  const scale = seed / perf.seedMoney;
  let totalValue = 0;
  let totalProfit = 0;
  for (const asset of assets) {
    const value = asset.value * scale;
    const profit = value - asset.invested * scale;
    totalValue += value;
    totalProfit += profit;

    const name = document.createElement("td");
    const wrap = document.createElement("span");
    wrap.className = "asset-name";
    wrap.append(cell(asset.label, { tag: "span" }));
    const product = document.createElement("span");
    product.className = "sym";
    product.textContent = `${asset.product ?? ""} · ${asset.note ?? ""}`;
    wrap.append(product);
    name.append(wrap);

    const category = document.createElement("td");
    const catWrap = document.createElement("span");
    catWrap.className = "asset-name";
    const badge = document.createElement("span");
    badge.textContent = asset.assetClass ?? "";
    badge.className = `badge ${(asset.assetClass ?? "").trim()}`;
    catWrap.append(badge, cell(asset.market ?? "", { tag: "span" }));
    category.append(catWrap);

    const row = document.createElement("tr");
    row.append(
      name,
      category,
      cell(`${asset.weight}%`, { className: "num" }),
      cell(asset.price?.toLocaleString("ko-KR"), { className: "num" }),
      cell(fmtPct(asset.weeklyReturn), { className: `num ${cls(asset.weeklyReturn)}` }),
      cell(fmtWon(value), { className: "num" }),
      cell(fmtSignedWon(profit), { className: `num ${cls(profit)}` }),
    );
    tbody.append(row);
  }

  const cashInvested = seed * perf.cashWeight / 100;
  totalValue += cashInvested;
  const cashRow = document.createElement("tr");
  cashRow.append(
    cell("현금성 (예금·MMF)"),
    cell("현금 · 초단기"),
    cell(`${perf.cashWeight}%`, { className: "num" }),
    cell("–", { className: "num" }),
    cell("0.00%", { className: "num" }),
    cell(fmtWon(cashInvested), { className: "num" }),
    cell("±0원", { className: "num" }),
  );
  tbody.append(cashRow);

  const latest = perf.latest;
  const total = document.createElement("tr");
  total.append(
    cell("합계"),
    cell(""),
    cell("100%", { className: "num" }),
    cell("", { className: "num" }),
    cell(fmtPct(latest?.return), { className: `num ${cls(latest?.return)}` }),
    cell(fmtWon(totalValue), { className: "num" }),
    cell(fmtSignedWon(totalProfit), { className: `num ${cls(totalProfit)}` }),
  );
  tfoot.append(total);
};

const yTickWon = (value) => {
  if (Math.abs(value) >= 100_000_000) return `${(value / 100_000_000).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}억원`;
  if (Math.abs(value) >= 10_000_000) return `${(value / 10_000_000).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}천만원`;
  return `${Math.round(value / 10_000).toLocaleString("ko-KR")}만원`;
};

const renderValueChart = (perf, seed, rangeId) => {
  const canvas = document.querySelector("#value-chart");
  const history = perf.history ?? [];
  if (history.length === 0) {
    const empty = document.createElement("p");
    empty.style.cssText = "font-size:0.8rem;color:var(--muted)";
    empty.textContent = "표시할 데이터가 없습니다.";
    canvas.replaceWith(empty);
    return;
  }
  const range = RANGES.find(({ id }) => id === rangeId) ?? RANGES.at(-1);
  const shown = history.slice(-range.weeks);
  const scale = seed / perf.seedMoney;
  state.chart?.destroy();
  state.chart = new Chart(canvas, {
    type: "line",
    data: {
      labels: shown.map(({ date }) => date),
      datasets: [
        { data: shown.map(({ value }) => value * scale), borderColor: "#2563eb", borderWidth: 2, pointRadius: 0, tension: 0.1 },
      ],
    },
    options: {
      responsive: true,
      interaction: { intersect: false, mode: "index" },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (items) => shown[items[0].dataIndex]?.date ?? "",
            label: (ctx) => fmtWon(ctx.raw),
          },
        },
      },
      scales: {
        x: { ticks: { color: "#6b7280", maxTicksLimit: 8 }, grid: { display: false } },
        y: { ticks: { color: "#6b7280", callback: yTickWon }, grid: { color: "#f0f1f3" } },
      },
    },
  });
};

const renderRangeButtons = (rangeId) => {
  const wrap = document.querySelector("#range-buttons");
  wrap.innerHTML = "";
  for (const { id, label } of RANGES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `range-btn ${id === rangeId ? "active" : ""}`;
    button.textContent = label;
    button.addEventListener("click", () => {
      state.range = id;
      renderRangeButtons(id);
      renderValueChart(state.perf, state.seed, id);
    });
    wrap.append(button);
  }
};

const renderAll = () => {
  const { perf, seed, range } = state;
  if (!perf) return;
  renderSummary(perf, seed);
  renderAssetsTable(perf, seed);
  renderValueChart(perf, seed, range);
};

const main = async () => {
  try {
    const perf = await fetchJson("data/performance.json");
    state.perf = perf;
    state.seed = getSeed(perf);
    const seedInput = document.querySelector("#seed-input");
    seedInput.value = Math.round(state.seed / 10_000);
    seedInput.addEventListener("input", ({ target }) => {
      const manwon = Number.parseFloat(target.value);
      if (!Number.isFinite(manwon) || manwon <= 0) return;
      setSeed(manwon * 10_000);
      renderAll();
    });
    renderRangeButtons(state.range);
    renderAll();
  } catch (error) {
    document.querySelector("#updated-at").textContent = `데이터를 불러오지 못했습니다: ${error.message}`;
  }
};

main();
