#!/usr/bin/env python3
"""GitHub Actions 주간 실행용: Stooq 무료 시세로 우리 포트폴리오의
주간 수익률·누적 수익률을 계산해 data/performance.json 을 갱신한다.

외부 의존성 없이 표준 라이브러리만 사용한다.
매 실행마다 최근 2년치 일별 시세를 전부 다시 받아 멱등(idempotent)하게 재계산한다.
"""

import csv
import io
import json
import sys
import urllib.parse
import urllib.request
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOOKBACK_DAYS = 730
STOOQ_URL = "https://stooq.com/q/d/l/?s={symbol}&d1={d1}&d2={d2}&i=d"


def fetch_daily_closes(symbol, d1, d2):
    url = STOOQ_URL.format(symbol=urllib.parse.quote(symbol), d1=d1, d2=d2)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        body = resp.read().decode("utf-8")
    reader = csv.DictReader(io.StringIO(body))
    return [(row["Date"], float(row["Close"])) for row in reader if row.get("Close")]


def to_weekly(closes):
    """일별 종가를 ISO 주 단위(주별 마지막 거래일 종가)로 묶는다."""
    weeks = {}
    for day, close in closes:
        y, m, d = (int(part) for part in day.split("-"))
        iso = date(y, m, d).isocalendar()
        weeks[(iso[0], iso[1])] = (day, close)
    return [weeks[key] for key in sorted(weeks)]


def weekly_returns(weekly):
    returns = [(weekly[0][0], 0.0)]
    for prev, curr in zip(weekly, weekly[1:]):
        returns.append((curr[0], curr[1] / prev[1] - 1.0))
    return returns


def main():
    portfolio = json.loads((ROOT / "data" / "portfolio.json").read_text(encoding="utf-8"))
    d2 = date.today()
    d1 = d2 - timedelta(days=LOOKBACK_DAYS)
    d1_str, d2_str = d1.strftime("%Y%m%d"), d2.strftime("%Y%m%d")

    assets = portfolio["assets"]
    cash_weight = float(portfolio.get("cashWeight", 0))
    benchmark = portfolio.get("benchmark", {})
    symbols = {asset["symbol"] for asset in assets}
    if benchmark.get("symbol"):
        symbols.add(benchmark["symbol"])

    series = {}
    for symbol in sorted(symbols):
        closes = fetch_daily_closes(symbol, d1_str, d2_str)
        if len(closes) < 10:
            print(f"경고: {symbol} 시세를 충분히 가져오지 못했습니다 ({len(closes)}개)", file=sys.stderr)
        series[symbol] = dict(to_weekly(closes))
        print(f"{symbol}: 주 {len(series[symbol])}개 시계열 확보")

    # 모든 자산에 공통으로 존재하는 주 기준일만 사용한다.
    common_dates = None
    for symbol in symbols:
        dates = set(series[symbol])
        common_dates = dates if common_dates is None else common_dates & dates
    if not common_dates:
        raise SystemExit("공통 거래일이 없어 계산을 중단합니다.")
    dates = sorted(common_dates)

    asset_returns = {}
    for asset in assets:
        weekly = to_weekly_from_series(series[asset["symbol"]], dates)
        asset_returns[asset["id"]] = weekly_returns(weekly)

    bench_returns = None
    if benchmark.get("symbol"):
        bench_returns = weekly_returns(
            to_weekly_from_series(series[benchmark["symbol"]], dates)
        )

    invested_weight = sum(float(asset["weight"]) for asset in assets)
    history = []
    cumulative = 1.0
    bench_cum = 1.0
    for idx, day in enumerate(dates):
        weekly_ret = sum(
            asset_returns[asset["id"]][idx][1] * float(asset["weight"]) / 100.0
            for asset in assets
        ) + 0.0 * (cash_weight / 100.0)
        cumulative *= 1.0 + weekly_ret
        entry = {"date": day, "return": round(weekly_ret, 6), "cumulative": round(cumulative - 1.0, 6)}
        if bench_returns is not None:
            bench_cum *= 1.0 + bench_returns[idx][1]
            entry["benchmark"] = round(bench_cum - 1.0, 6)
        history.append(entry)

    latest = history[-1] if history else None
    latest_assets = []
    for asset in assets:
        rets = asset_returns[asset["id"]]
        last_price = series[asset["symbol"]][dates[-1]] if dates else None
        latest_assets.append({
            "id": asset["id"],
            "label": asset["label"],
            "weight": asset["weight"],
            "weeklyReturn": round(rets[-1][1], 6) if rets else None,
            "price": last_price,
        })

    result = {
        "updatedAt": date.today().isoformat(),
        "asOf": latest["date"] if latest else None,
        "history": history,
        "latest": latest,
        "assets": latest_assets,
    }
    (ROOT / "data" / "performance.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"갱신 완료: {len(history)}주, 최근 주 수익률 {latest['return'] * 100:.2f}%")


def to_weekly_from_series(symbol_series, dates):
    return [(day, symbol_series[day]) for day in dates]


if __name__ == "__main__":
    main()
