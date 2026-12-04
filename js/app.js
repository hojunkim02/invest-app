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

const renderSummary = (perf) => {
  const latest = perf.latest;
  const stale = perf.staleSymbols ?? [];
  const staleNote = stale.length > 0 ? ` · 일부 종목(${stale.join(", ")}) 시세 지연` : "";
  document.querySelector("#updated-at").textContent = latest
    ? `기준일 ${perf.asOf} · 갱신 ${perf.updatedAt} · 매주 월요일 자동 업데이트${staleNote}`
    : "아직 시세 데이터가 없습니다. 첫 GitHub Actions 실행을 기다리는 중…";

  const current = document.querySelector("#current-value");
  current.textContent = latest ? fmtWon(latest.currentValue) : "–";
  const profitLine = document.querySelector("#profit-line");
  if (latest) {
    const rate = latest.currentValue / perf.seedMoney - 1;
    profitLine.textContent = `총 손익 ${fmtSignedWon(latest.totalProfit)} (${rate >= 0 ? "+" : ""}${(rate * 100).toFixed(2)}%)`;
    profitLine.className = `sub ${cls(latest.totalProfit)}`;
  }

  const setStat = (id, value, formatter) => {
    const el = document.querySelector(id);
    el.textContent = value == null ? "–" : formatter(value);
    el.className = `value ${cls(value)}`;
  };

  setStat("#seed-money", perf.seedMoney, fmtWon);
  setStat("#weekly-return", latest?.return, fmtPct);
  setStat("#cumulative-return", latest?.cumulative, fmtPct);
  setStat("#vs-benchmark", latest && latest.benchmark != null ? latest.cumulative - latest.benchmark : null, fmtPct);
};

const cell = (content, { className = "", tag = "td" } = {}) => {
  const el = document.createElement(tag);
  el.textContent = content ?? "";
  el.className = className;
  return el;
};

const renderAssetsTable = (perf) => {
  const tbody = document.querySelector("#assets-table tbody");
  const tfoot = document.querySelector("#assets-table tfoot");
  const assets = perf.assets ?? [];
  if (assets.length === 0) {
    tbody.append(cell("데이터가 아직 없습니다. 첫 자동 업데이트 후 표시됩니다.", { tag: "td" }));
    return;
  }

  for (const asset of assets) {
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
      cell(fmtWon(asset.invested), { className: "num" }),
      cell(fmtWon(asset.value), { className: "num" }),
      cell(fmtSignedWon(asset.profit), { className: `num ${cls(asset.profit)}` }),
    );
    tbody.append(row);
  }

  const cashInvested = perf.seedMoney * perf.cashWeight / 100;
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
    cell(fmtWon(perf.seedMoney), { className: "num" }),
    cell(fmtWon(latest?.currentValue), { className: "num" }),
    cell(fmtSignedWon(latest?.totalProfit), { className: `num ${cls(latest?.totalProfit)}` }),
  );
  tfoot.append(total);
};

const renderValueChart = (perf) => {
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
  const yTick = (value) => `${(value / 10_000_000).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}천만원`;
  new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: "내 포트폴리오", data: history.map(({ value }) => value), borderColor: "#2563eb", borderWidth: 2, pointRadius: 0, tension: 0.1 },
        { label: "S&P 500에 몰빵했다면", data: history.map(({ benchmarkValue }) => benchmarkValue), borderColor: "#9ca3af", borderWidth: 1.5, pointRadius: 0, tension: 0.1 },
      ],
    },
    options: {
      responsive: true,
      interaction: { intersect: false, mode: "index" },
      plugins: { legend: { labels: { color: "#1f2430", boxWidth: 12 } } },
      scales: {
        x: { ticks: { color: "#6b7280", maxTicksLimit: 8 }, grid: { color: "#f0f1f3" } },
        y: { ticks: { color: "#6b7280", callback: yTick }, grid: { color: "#f0f1f3" } },
      },
    },
  });
};

const main = async () => {
  try {
    const perf = await fetchJson("data/performance.json");
    renderSummary(perf);
    renderAssetsTable(perf);
    renderValueChart(perf);
  } catch (error) {
    document.querySelector("#updated-at").textContent = `데이터를 불러오지 못했습니다: ${error.message}`;
  }
};

main();
