const fmtPct = (value, digits = 2) =>
  value == null ? "–" : `${(value * 100).toFixed(digits)}%`;

const cls = (value) => (value == null ? "" : value >= 0 ? "up" : "down");

const fetchJson = async (path) => {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path} 로드 실패`);
  return response.json();
};

const renderSummary = (perf) => {
  const updatedAt = document.querySelector("#updated-at");
  const latest = perf.latest;
  updatedAt.textContent = latest
    ? `기준일 ${latest.date} · 갱신 ${perf.updatedAt} · 매주 월요일 자동 업데이트`
    : "아직 시세 데이터가 없습니다. 첫 GitHub Actions 실행을 기다리는 중…";

  const setStat = (id, value) => {
    const el = document.querySelector(id);
    el.textContent = value == null ? "–" : value >= 0 ? `+${fmtPct(value)}` : fmtPct(value);
    el.className = `value ${cls(value)}`;
  };

  setStat("#weekly-return", latest?.return);
  setStat("#cumulative-return", latest?.cumulative);
  const benchDiff = latest?.benchmark != null ? latest.cumulative - latest.benchmark : null;
  setStat("#vs-benchmark", benchDiff);

  const movers = document.querySelector("#asset-movers");
  movers.innerHTML = "";
  for (const asset of perf.assets ?? []) {
    const row = document.createElement("div");
    row.className = "mover";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = `${asset.label} (${asset.weight}%)`;
    const ret = document.createElement("span");
    ret.className = cls(asset.weeklyReturn);
    ret.textContent = fmtPct(asset.weeklyReturn);
    row.append(name, ret);
    movers.append(row);
  }
};

const renderPerformanceChart = (perf) => {
  const canvas = document.querySelector("#performance-chart");
  const history = perf.history ?? [];
  if (history.length === 0) {
    const empty = document.createElement("p");
    empty.className = "footnote";
    empty.textContent = "표시할 데이터가 없습니다. 첫 자동 업데이트 후 표시됩니다.";
    canvas.replaceWith(empty);
    return;
  }
  const labels = history.map(({ date }) => date.slice(0, 7));
  const toSeries = (key) => history.map((entry) => (entry[key] ?? 0) * 100);
  new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: "우리 포트폴리오", data: toSeries("cumulative"), borderColor: "#5b8def", borderWidth: 2, pointRadius: 0, tension: 0.1 },
        { label: "S&P 500", data: toSeries("benchmark"), borderColor: "#8b929e", borderWidth: 1.5, pointRadius: 0, tension: 0.1 },
      ],
    },
    options: {
      responsive: true,
      interaction: { intersect: false, mode: "index" },
      plugins: { legend: { labels: { color: "#e6e8ec", boxWidth: 12 } } },
      scales: {
        x: { ticks: { color: "#8b929e", maxTicksLimit: 8 }, grid: { color: "rgba(255,255,255,0.05)" } },
        y: { ticks: { color: "#8b929e", callback: (v) => `${v.toFixed(0)}%` }, grid: { color: "rgba(255,255,255,0.05)" } },
      },
    },
  });
};

const renderAllocationChart = (funds, portfolio) => {
  const colors = ["#5b8def", "#3fb27f", "#e0a452", "#8b929e"];
  const classMap = {
    spy: "주식", vea: "주식", vwo: "주식", kospi: "주식",
    agg: "채권", ief: "채권", gld: "대안투자",
  };
  const ours = Object.fromEntries(funds.classes.map((name) => [name, 0]));
  ours.현금성 = portfolio.cashWeight;
  for (const asset of portfolio.assets) {
    ours[classMap[asset.id] ?? "주식"] += asset.weight;
  }

  const datasets = funds.classes.map((clsName, idx) => ({
    label: clsName,
    backgroundColor: colors[idx],
    data: [...funds.funds.map((fund) => fund.allocation[clsName] ?? 0), ours[clsName] ?? 0],
  }));

  new Chart(document.querySelector("#allocation-chart"), {
    type: "bar",
    data: {
      labels: [...funds.funds.map(({ name }) => name), "▶ 우리 포트폴리오"],
      datasets,
    },
    options: {
      responsive: true,
      plugins: {
        legend: { labels: { color: "#e6e8ec", boxWidth: 12 } },
        tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${ctx.raw.toFixed(1)}%` } },
      },
      scales: {
        x: { stacked: true, ticks: { color: "#8b929e", font: { size: 10 } }, grid: { display: false } },
        y: { stacked: true, ticks: { color: "#8b929e", callback: (v) => `${v}%` }, grid: { color: "rgba(255,255,255,0.05)" } },
      },
    },
  });

  document.querySelector("#fund-sources").textContent =
    `출처: ${funds.funds.map(({ name, asOf }) => `${name} ${asOf}`).join(" · ")} (각 기관 공시 기반 근사치)`;
};

const main = async () => {
  try {
    const [funds, portfolio, perf] = await Promise.all([
      fetchJson("data/funds.json"),
      fetchJson("data/portfolio.json"),
      fetchJson("data/performance.json"),
    ]);
    renderSummary(perf);
    renderPerformanceChart(perf);
    renderAllocationChart(funds, portfolio);
  } catch (error) {
    document.querySelector("#updated-at").textContent = `데이터를 불러오지 못했습니다: ${error.message}`;
  }
};

main();
