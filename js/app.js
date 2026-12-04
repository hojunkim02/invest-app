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

const state = { perf: null, seed: null, charts: { value: null, monthly: null } };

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

const monthlyReturns = (history) => {
  const lastByMonth = new Map();
  for (const entry of history) {
    lastByMonth.set(entry.date.slice(0, 7), entry);
  }
  const months = [...lastByMonth.keys()].sort();
  const rows = [];
  let prevCumulative = 0;
  for (const month of months) {
    const { cumulative } = lastByMonth.get(month);
    rows.push({
      month,
      return: (1 + cumulative) / (1 + prevCumulative) - 1,
    });
    prevCumulative = cumulative;
  }
  return rows.slice(-12);
};

const renderSummary = (perf, seed) => {
  const latest = perf.latest;
  const stale = perf.staleSymbols ?? [];
  const staleNote = stale.length > 0 ? ` · 일부 종목(${stale.join(", ")}) 시세 지연` : "";
  document.querySelector("#updated-at").textContent = latest
    ? `기준일 ${perf.asOf} · 갱신 ${perf.updatedAt} · 매주 월요일 자동 업데이트${staleNote}`
    : "아직 시세 데이터가 없습니다. 첫 GitHub Actions 실행을 기다리는 중…";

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
    tbody.append(cell("데이터가 아직 없습니다. 첫 자동 업데이트 후 표시됩니다.", { tag: "td" }));
    return;
  }

  let totalValue = 0;
  let totalProfit = 0;
  for (const asset of assets) {
    const scale = seed / perf.seedMoney;
    const invested = asset.invested * scale;
    const value = asset.value * scale;
    const profit = value - invested;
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
      cell(fmtWon(invested), { className: "num" }),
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
    cell(fmtWon(seed), { className: "num" }),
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

const renderValueChart = (perf, seed) => {
  const canvas = document.querySelector("#value-chart");
  const history = perf.history ?? [];
  if (history.length === 0) {
    const empty = document.createElement("p");
    empty.style.cssText = "font-size:0.8rem;color:var(--muted)";
    empty.textContent = "표시할 데이터가 없습니다. 첫 자동 업데이트 후 표시됩니다.";
    canvas.replaceWith(empty);
    return;
  }
  const labels = history.map(({ date }) => date.slice(0, 7));
  const scale = seed / perf.seedMoney;
  state.charts.value?.destroy();
  state.charts.value = new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: "내 포트폴리오", data: history.map(({ value }) => value * scale), borderColor: "#2563eb", borderWidth: 2, pointRadius: 0, tension: 0.1 },
      ],
    },
    options: {
      responsive: true,
      interaction: { intersect: false, mode: "index" },
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: "#6b7280", maxTicksLimit: 8 }, grid: { color: "#f0f1f3" } },
        y: { ticks: { color: "#6b7280", callback: yTickWon }, grid: { color: "#f0f1f3" } },
      },
    },
  });
};

const renderMonthlyChart = (perf) => {
  const canvas = document.querySelector("#monthly-chart");
  const months = monthlyReturns(perf.history ?? []);
  if (months.length === 0) {
    const empty = document.createElement("p");
    empty.style.cssText = "font-size:0.8rem;color:var(--muted)";
    empty.textContent = "표시할 데이터가 없습니다.";
    canvas.replaceWith(empty);
    return;
  }
  state.charts.monthly?.destroy();
  state.charts.monthly = new Chart(canvas, {
    type: "bar",
    data: {
      labels: months.map(({ month }) => month),
      datasets: [
        {
          data: months.map(({ return: value }) => +(value * 100).toFixed(2)),
          backgroundColor: months.map(({ return: value }) => (value >= 0 ? "#d64545" : "#1e9e63")),
          borderRadius: 3,
        },
      ],
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => `${ctx.raw >= 0 ? "+" : ""}${ctx.raw}%` } } },
      scales: {
        x: { grid: { display: false }, ticks: { color: "#6b7280" } },
        y: { grid: { color: "#f0f1f3" }, ticks: { color: "#6b7280", callback: (v) => `${v}%` } },
      },
    },
  });
};

const renderAll = () => {
  const { perf, seed } = state;
  if (!perf) return;
  renderSummary(perf, seed);
  renderAssetsTable(perf, seed);
  renderValueChart(perf, seed);
  renderMonthlyChart(perf);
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
    renderAll();
  } catch (error) {
    document.querySelector("#updated-at").textContent = `데이터를 불러오지 못했습니다: ${error.message}`;
  }
};

main();
