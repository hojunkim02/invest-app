#!/usr/bin/env python3
"""GitHub Actions 주간 실행용: 무료 시세 API 로 우리 포트폴리오의
주간 수익률·누적 수익률·현재 자산(시드머니 기준)을 계산해
data/performance.json 을 갱신한다.

데이터 소스는 Yahoo Finance 차트 API(1차)와 Stooq CSV(2차) 이중화.
매 실행마다 최근 2년치 일별 시세를 전부 다시 받아 멱등하게 재계산한다.
"""

import csv
import io
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOOKBACK_DAYS = 730
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"


def http_get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=45) as resp:
        return resp.read().decode("utf-8")


def fetch_yahoo(symbol):
    """Yahoo Finance 차트 API: 최근 2년 일별 종가."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?range=2y&interval=1d"
    body = http_get(url)
    payload = json.loads(body)
    result = payload.get("chart", {}).get("result") or []
    if not result:
        raise RuntimeError(f"Yahoo 응답에 시세 없음: {body[:120]}")
    timestamps = result[0].get("timestamp") or []
    closes = (result[0].get("indicators", {}).get("quote") or [{}])[0].get("close") or []
    rows = []
    for ts, close in zip(timestamps, closes):
        if close is None:
            continue
        day = date.fromtimestamp(ts).isoformat()
        rows.append((day, round(float(close), 6)))
    return rows


def fetch_stooq(symbol):
    """Stooq CSV (예비 소스): 최근 2년 일별 종가."""
    d2 = date.today()
    d1 = d2 - timedelta(days=LOOKBACK_DAYS)
    url = f"https://stooq.com/q/d/l/?s={urllib.parse.quote(symbol)}&d1={d1:%Y%m%d}&d2={d2:%Y%m%d}&i=d"
    body = http_get(url)
    reader = csv.DictReader(io.StringIO(body))
    rows = [
        (row["Date"], float(row["Close"]))
        for row in reader
        if row.get("Close") and row.get("Date")
    ]
    return rows


def fetch_daily_closes(yahoo_symbol, stooq_symbol):
    errors = []
    for name, symbol, fetcher in (
        ("Yahoo", yahoo_symbol, fetch_yahoo),
        ("Stooq", stooq_symbol, fetch_stooq),
    ):
        if not symbol:
            continue
        try:
            rows = fetcher(symbol)
            if len(rows) >= 10:
                print(f"OK {symbol} ({name}): {len(rows)}행")
                return rows
            errors.append(f"{name}: {len(rows)}행")
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{name}: {exc}")
    raise RuntimeError(f"{yahoo_symbol}/{stooq_symbol} 시세 수집 실패 ({'; '.join(errors)})")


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
    seed_money = float(portfolio.get("seedMoney", 10_000_000))
    assets = portfolio["assets"]
    cash_weight = float(portfolio.get("cashWeight", 0))
    benchmark = portfolio.get("benchmark", {})

    series = {}
    targets = [(asset["id"], asset.get("yahoo"), asset.get("stooq")) for asset in assets]
    if benchmark:
        targets.append(("__benchmark__", benchmark.get("yahoo"), benchmark.get("stooq")))
    for key, yahoo_symbol, stooq_symbol in targets:
        series[key] = dict(to_weekly(fetch_daily_closes(yahoo_symbol, stooq_symbol)))

    common_dates = set.intersection(*(set(series[key]) for key, _, _ in targets))
    dates = sorted(common_dates)
    if not dates:
        raise SystemExit("공통 거래일이 없어 계산을 중단합니다.")

    asset_returns = {
        asset["id"]: weekly_returns(
            [(day, series[asset["id"]][day]) for day in dates]
        )
        for asset in assets
    }
    bench_returns = weekly_returns([(day, series["__benchmark__"][day]) for day in dates])

    history = []
    cumulative = 1.0
    bench_cum = 1.0
    for idx, day in enumerate(dates):
        weekly_ret = sum(
            asset_returns[asset["id"]][idx][1] * float(asset["weight"]) / 100.0
            for asset in assets
        )
        cumulative *= 1.0 + weekly_ret
        bench_cum *= 1.0 + bench_returns[idx][1]
        history.append({
            "date": day,
            "return": round(weekly_ret, 6),
            "cumulative": round(cumulative - 1.0, 6),
            "benchmark": round(bench_cum - 1.0, 6),
            "value": round(seed_money * cumulative),
            "benchmarkValue": round(seed_money * bench_cum),
        })

    latest = history[-1]
    start_prices = {key: series[key][dates[0]] for key, _, _ in targets}
    latest_assets = []
    total_value = seed_money * cash_weight / 100.0
    total_profit = 0.0
    for asset in assets:
        start_price = start_prices[asset["id"]]
        last_price = series[asset["id"]][dates[-1]]
        invested = seed_money * float(asset["weight"]) / 100.0
        value = invested * last_price / start_price
        profit = value - invested
        total_value += value
        total_profit += profit
        latest_assets.append({
            "id": asset["id"],
            "label": asset["label"],
            "weight": asset["weight"],
            "price": last_price,
            "startPrice": start_price,
            "weeklyReturn": round(asset_returns[asset["id"]][-1][1], 6),
            "invested": round(invested),
            "value": round(value),
            "profit": round(profit),
        })

    result = {
        "updatedAt": date.today().isoformat(),
        "asOf": latest["date"],
        "seedMoney": seed_money,
        "cashWeight": cash_weight,
        "history": history,
        "latest": {
            **latest,
            "currentValue": round(total_value),
            "totalProfit": round(total_profit),
        },
        "assets": latest_assets,
    }
    (ROOT / "data" / "performance.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        f"갱신 완료: {len(history)}주 | 주간 {latest['return'] * 100:.2f}% | "
        f"현재 자산 {round(total_value):,}원 ({total_profit:+,.0f}원)"
    )


if __name__ == "__main__":
    main()
