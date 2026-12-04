#!/usr/bin/env python3
"""GitHub Actions 주간 실행용: 무료 시세 API 로 우리 포트폴리오의
주간 수익률·누적 수익률·현재 자산(시드머니 기준)을 계산해
data/performance.json 을 갱신한다.

GitHub Actions 공유 러너 IP는 무료 시세 서비스에 집단 차단되는 경우가
많아, 소스를 3중화하고 재시도·직전 데이터 재사용으로 내결함성을 높인다.
"""

import csv
import io
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOOKBACK_DAYS = 730
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
YAHOO_HOSTS = ("query1.finance.yahoo.com", "query2.finance.yahoo.com")


def http_get(url, accept="*/*"):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    with urllib.request.urlopen(req, timeout=45) as resp:
        return resp.read().decode("utf-8")


def fetch_yahoo(symbol):
    """Yahoo Finance 차트 API: 최근 2년 일별 종가. 429 대비 재시도+호스트 로테이션."""
    errors = []
    for attempt, delay in enumerate((0, 5, 15, 30, 60), start=1):
        time.sleep(delay)
        for host in YAHOO_HOSTS:
            url = f"https://{host}/v8/finance/chart/{urllib.parse.quote(symbol)}?range=2y&interval=1d"
            try:
                payload = json.loads(http_get(url))
                result = (payload.get("chart", {}).get("result") or [None])[0]
                if not result:
                    raise RuntimeError("응답에 시세 없음")
                timestamps = result.get("timestamp") or []
                closes = (result.get("indicators", {}).get("quote") or [{}])[0].get("close") or []
                rows = [
                    (date.fromtimestamp(ts).isoformat(), round(float(c), 6))
                    for ts, c in zip(timestamps, closes)
                    if c is not None
                ]
                if len(rows) >= 10:
                    print(f"OK {symbol} (Yahoo/{host}, 시도 {attempt}): {len(rows)}행")
                    return rows
                errors.append(f"{host}: {len(rows)}행")
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{host}: {exc}")
    detail = "; ".join(errors[-4:])
    raise RuntimeError(f"Yahoo 재시도 소진 ({detail})")


def fetch_nasdaq(symbol):
    """Nasdaq 무료 historical API (키 불필요, ETF/주식용)."""
    d2 = date.today()
    d1 = d2 - timedelta(days=LOOKBACK_DAYS)
    url = (
        f"https://api.nasdaq.com/api/quote/{urllib.parse.quote(symbol)}/historical"
        f"?assetclass=etf&fromdate={d1:%Y-%m-%d}&todate={d2:%Y-%m-%d}&limit=9999"
    )
    body = http_get(url, accept="application/json")
    payload = json.loads(body)
    rows_table = ((payload.get("data") or {}).get("tradesTable") or {}).get("rows") or []
    rows = []
    for row in rows_table:
        close = str(row.get("close", "")).replace(",", "").replace("$", "")
        day_raw = str(row.get("date", "")).strip()
        try:
            day = datetime.strptime(day_raw, "%m/%d/%Y").date().isoformat()
            rows.append((day, float(close)))
        except ValueError:
            continue
    if len(rows) < 10:
        raise RuntimeError(f"Nasdaq {len(rows)}행")
    print(f"OK {symbol} (Nasdaq): {len(rows)}행")
    return rows


def fetch_naver(code):
    """네이버 금융 모바일 공개 API (m.stock.naver.com, 키·쿠키 불필요).
    국내 종목/ETF의 일별 종가를 페이지 순회로 최근 ~2년치 수집한다."""
    rows = []
    seen = set()
    page = 1
    while page <= 12 and len(rows) < 550:
        url = f"https://m.stock.naver.com/api/stock/{urllib.parse.quote(code)}/price?pageSize=100&page={page}"
        body = http_get(url)
        try:
            payload = json.loads(body)
        except json.JSONDecodeError:
            raise RuntimeError(f"응답이 JSON 아님: {body[:200]!r}")
        items = payload if isinstance(payload, list) else (payload.get("result") or [])
        if not items:
            break
        added = 0
        for item in items:
            day = str(item.get("localTradedAt", ""))[:10]
            close_raw = str(item.get("closePrice", "")).replace(",", "")
            try:
                datetime.strptime(day, "%Y-%m-%d")
                close = float(close_raw)
            except ValueError:
                continue
            if day not in seen:
                seen.add(day)
                rows.append((day, close))
                added += 1
        if added == 0:
            break
        page += 1
    rows.sort()
    if len(rows) < 10:
        raise RuntimeError(f"Naver {len(rows)}행")
    print(f"OK {code} (Naver mobile): {len(rows)}행")
    return rows


def fetch_krx(prod_id):
    """한국거래소(KRX) 공개 데이터 API (키 불필요, 지수 일별 종가)."""
    url = "https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd"
    d2 = date.today()
    d1 = d2 - timedelta(days=LOOKBACK_DAYS)
    form = urllib.parse.urlencode({
        "bld": "dbms/MDC/STAT/standard/MDCSTAT13501",
        "locale": "ko_KR",
        "prodId": prod_id,
        "strtDd": f"{d1:%Y%m%d}",
        "endDd": f"{d2:%Y%m%d}",
    }).encode()
    req = urllib.request.Request(url, data=form, headers={
        "User-Agent": UA,
        "Referer": "https://data.krx.co.kr/contents/MDC/MDI/mdiLoader",
        "Content-Type": "application/x-www-form-urlencoded",
    })
    with urllib.request.urlopen(req, timeout=45) as resp:
        body = resp.read().decode("utf-8")
    try:
        payload = json.loads(body)
    except json.JSONDecodeError:
        raise RuntimeError(f"응답이 JSON 아님: {body[:200]!r}")
    rows = []
    for row in payload.get("OutBlock_1") or []:
        try:
            day = datetime.strptime(str(row["TRD_DD"]), "%Y/%m/%d").date().isoformat()
            rows.append((day, float(str(row["CLSPRC"]).replace(",", ""))))
        except (KeyError, ValueError):
            continue
    if len(rows) < 10:
        raise RuntimeError(f"KRX {len(rows)}행")
    print(f"OK {prod_id} (KRX): {len(rows)}행")
    return rows


def fetch_stooq(symbol):
    """Stooq CSV (최후 예비): 최근 2년 일별 종가."""
    d2 = date.today()
    d1 = d2 - timedelta(days=LOOKBACK_DAYS)
    url = f"https://stooq.com/q/d/l/?s={urllib.parse.quote(symbol)}&d1={d1:%Y%m%d}&d2={d2:%Y%m%d}&i=d"
    body = http_get(url)
    if "Przekroczony" in body or "Exceeded" in body:
        raise RuntimeError("Stooq 일일 조회 한도 초과")
    reader = csv.DictReader(io.StringIO(body))
    rows = [
        (row["Date"], float(row["Close"]))
        for row in reader
        if row.get("Close") and row.get("Date")
    ]
    if len(rows) < 10:
        raise RuntimeError(f"Stooq {len(rows)}행")
    print(f"OK {symbol} (Stooq): {len(rows)}행")
    return rows


class FetchError(Exception):
    pass


def fetch_daily_closes(symbols_by_source):
    """{source: symbol} 매핑을 순서대로 시도한다. 모두 실패 시 FetchError."""
    errors = []
    for source, symbol in symbols_by_source.items():
        if not symbol:
            continue
        fetcher = {"yahoo": fetch_yahoo, "nasdaq": fetch_nasdaq, "naver": fetch_naver, "krx": fetch_krx, "stooq": fetch_stooq}[source]
        try:
            return fetcher(symbol)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{source}: {exc}")
    raise FetchError("; ".join(errors))


def to_weekly(closes):
    """일별 종가를 ISO 주 단위(주별 마지막 거래일 종가)로 묶는다."""
    weeks = {}
    for day, close in closes:
        y, m, d = (int(part) for part in day.split("-"))
        iso = date(y, m, d).isocalendar()
        weeks[(iso[0], iso[1])] = (day, close)
    return dict(weeks[key] for key in sorted(weeks))


def weekly_returns(weekly):
    returns = [(weekly[0][0], 0.0)]
    for prev, curr in zip(weekly, weekly[1:]):
        returns.append((curr[0], curr[1] / prev[1] - 1.0))
    return returns


def load_previous():
    try:
        return json.loads((ROOT / "data" / "performance.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def main():
    portfolio = json.loads((ROOT / "data" / "portfolio.json").read_text(encoding="utf-8"))
    seed_money = float(portfolio.get("seedMoney", 10_000_000))
    assets = portfolio["assets"]
    cash_weight = float(portfolio.get("cashWeight", 0))
    benchmark = portfolio.get("benchmark", {})
    previous = load_previous()
    prev_series = previous.get("series") or {}

    targets = [
        (asset["id"], asset, "asset")
        for asset in assets
    ]
    if benchmark:
        targets.append(("__benchmark__", benchmark, "benchmark"))

    weekly_series = {}
    stale = []
    flat_bootstrap = []
    for key, spec, _kind in targets:
        symbols = {
            "nasdaq": spec.get("nasdaq"),
            "naver": spec.get("naver"),
            "krx": spec.get("krx"),
            "yahoo": spec.get("yahoo"),
            "stooq": spec.get("stooq"),
        }
        try:
            weekly_series[key] = to_weekly(fetch_daily_closes(symbols))
        except FetchError as exc:
            if prev_series.get(key):
                print(f"경고: {key} 시세 수집 실패 → 직전 데이터 재사용 ({exc})")
                weekly_series[key] = dict(prev_series[key])
                stale.append(key)
            else:
                print(f"경고: {key} 시세 수집 실패 → 평탄 시세로 부트스트랩 ({exc})")
                flat_bootstrap.append(key)

    fresh_keys = [key for key, _, _ in targets if key in weekly_series]
    if not fresh_keys:
        raise SystemExit("모든 종목 시세 수집에 실패했습니다.")
    fresh_dates = sorted(set().union(*(set(weekly_series[key]) for key in fresh_keys)))
    for key in flat_bootstrap:
        weekly_series[key] = {day: 1.0 for day in fresh_dates}
        stale.append(key)
    for key in stale:
        series = weekly_series[key]
        last_close = series[max(series)]
        for day in fresh_dates:
            if day not in series:
                series[day] = last_close

    dates = sorted(set.intersection(*(set(weekly_series[key]) for key, _, _ in targets)))
    if not dates:
        raise SystemExit("공통 거래일이 없어 계산을 중단합니다.")

    asset_returns = {
        asset["id"]: weekly_returns(
            [(day, weekly_series[asset["id"]][day]) for day in dates]
        )
        for asset in assets
    }
    bench_returns = weekly_returns([(day, weekly_series["__benchmark__"][day]) for day in dates])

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
    start_prices = {key: weekly_series[key][dates[0]] for key, _, _ in targets}
    latest_assets = []
    total_value = seed_money * cash_weight / 100.0
    total_profit = 0.0
    for asset in assets:
        start_price = start_prices[asset["id"]]
        last_price = weekly_series[asset["id"]][dates[-1]]
        invested = seed_money * float(asset["weight"]) / 100.0
        value = invested * last_price / start_price
        profit = value - invested
        total_value += value
        total_profit += profit
        latest_assets.append({
            "id": asset["id"],
            "label": asset["label"],
            "product": asset.get("product", ""),
            "assetClass": asset.get("assetClass", ""),
            "market": asset.get("market", ""),
            "note": asset.get("note", ""),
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
        "staleSymbols": stale,
        "history": history,
        "latest": {
            **latest,
            "currentValue": round(total_value),
            "totalProfit": round(total_profit),
        },
        "assets": latest_assets,
        "series": weekly_series,
    }
    (ROOT / "data" / "performance.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    stale_note = f" | 지연 종목: {', '.join(stale)}" if stale else ""
    print(
        f"갱신 완료: {len(history)}주 | 주간 {latest['return'] * 100:.2f}% | "
        f"현재 자산 {round(total_value):,}원 ({total_profit:+,.0f}원){stale_note}"
    )


if __name__ == "__main__":
    main()
