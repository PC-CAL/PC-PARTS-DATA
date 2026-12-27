# -*- coding: utf-8 -*-
"""
그래픽카드 사기몰 가격 막기: 크롤링 직후(가격 기록·시트 가져오기 전) crawl_data/VGA.csv 의 급락 가격을 직전 정상 가격으로 바꿔 둠 (2026-12-27)

- 계기: 주말·연휴에 사기몰이 최저가로 잡혀 여러 제품이 한꺼번에 떨어졌다가 하루 이틀 뒤 돌아옴 (10/5 180여 종, 9/12 50여 종)
- 평소 가격 = 직전 가격과 최근 14일 중앙값 가운데 낮은 쪽 (history/prices.json)
- 막는 기준: 평소보다 20% 넘게 싸거나, 10% 넘게 싸진 제품이 이번에 8종 이상일 때 그 제품 전부
- 4일(평소의 60%도 안 되면 14일) 넘게 이어지면 진짜로 내린 것으로 보고 받아들임. 막고 있는 목록은 history/hold_vga.json
"""
import csv
import io
import json
import re
import statistics
import sys
from datetime import datetime, timedelta
from pathlib import Path

BASE = Path(__file__).resolve().parent
CSV, HIST, HOLD = BASE / "crawl_data" / "VGA.csv", BASE.parent / "history" / "prices.json", BASE.parent / "history" / "hold_vga.json"
SUMMARY = BASE / "crawl_summary.txt"
ONE, MANY, COUNT, DAYS, KEEP, KEEP_LOW = 0.8, 0.9, 8, 14, 4, 14


def usual_prices(hist, now):
    """{제품명|옵션: 평소 가격}. 14일 안에 가격이 있던 제품만"""
    t = [datetime.strptime(x, "%Y-%m-%d %H:%M") for x in hist["dates"]]
    first = next((i for i, x in enumerate(t) if now - x <= timedelta(days=DAYS)), len(t))
    out = {}
    for k, e in hist["items"].items():
        if not k.startswith("VGA|") or e.get("l", -1) < first:
            continue
        h, v, j = e["h"], [], -1
        for i in range(first, e["l"] + 1):
            while j + 1 < len(h) and h[j + 1][0] <= i:
                j += 1
            if j >= 0:
                v.append(h[j][1])
        if v:
            out[(e["n"], k.split("|")[2])] = min(v[-1], int(statistics.median(v)))
    return out


def judge(prices, usual, hold, now):
    """prices {열쇠: 이번 가격} → ({열쇠: 대신 쓸 가격}, 새 막는 목록)"""
    low = {k: p / usual[k] for k, p in prices.items() if usual.get(k) and p < usual[k] * MANY}
    many = sum(1 for k in low if "|".join(k) not in hold) >= COUNT
    out, new = {}, {}
    for k, r in low.items():
        s = "|".join(k)
        if not (r < ONE or many or s in hold):
            continue
        since = hold.get(s, {}).get("since") or now.strftime("%Y-%m-%d %H:%M")
        if now - datetime.strptime(since, "%Y-%m-%d %H:%M") > timedelta(days=KEEP_LOW if r < 0.6 else KEEP):
            continue
        out[k] = usual[k]
        new[s] = {"since": since, "seen": prices[k], "use": usual[k]}
    return out, new


def main():
    if not CSV.exists() or not HIST.exists():
        print("[급락 확인] VGA.csv 나 가격 기록이 없어 건너뜀")
        return
    now = datetime.now()
    text = CSV.read_bytes().decode("utf-8")
    bom, nl = "\ufeff" if text.startswith("\ufeff") else "", "\r\n" if "\r\n" in text else "\n"
    rows = list(csv.reader(io.StringIO(text.lstrip("\ufeff"), newline="")))
    head = rows[0]
    ni, pi, oi = head.index("Name"), head.index("Price"), [head.index(x) for x in ("Capacity", "Option", "Kit") if x in head]
    key = lambda r: (r[ni].strip(), " / ".join(x for x in (r[i].strip() for i in oi) if x))
    ok = [r for r in rows[1:] if len(r) == len(head) and re.sub(r"\D", "", r[pi]) and not re.search("중고|해외구매|리퍼", " ".join(r))]
    prices = {}
    for r in ok:
        p = int(re.sub(r"\D", "", r[pi]))
        prices[key(r)] = min(p, prices.get(key(r), p))
    hold = json.loads(HOLD.read_text(encoding="utf-8")) if HOLD.exists() else {}
    out, new = judge(prices, usual_prices(json.loads(HIST.read_text(encoding="utf-8")), now), hold, now)
    for r in ok:
        if key(r) in out and int(re.sub(r"\D", "", r[pi])) < out[key(r)]:
            print(f"[급락 확인] {r[ni]} {r[pi]}원 → 평소 가격 {out[key(r)]}원으로 둠")
            r[pi] = str(out[key(r)])
    if out:
        s = io.StringIO(newline="")
        csv.writer(s, lineterminator=nl).writerows(rows)
        CSV.write_bytes((bom + s.getvalue()).encode("utf-8"))
        if SUMMARY.exists():
            SUMMARY.write_text(SUMMARY.read_text(encoding="utf-8") + f", 그래픽카드 급락 {len(out)}개 막음", encoding="utf-8")
    if new != hold:
        HOLD.write_text(json.dumps(new, ensure_ascii=False, indent=0), encoding="utf-8")
    print(f"[급락 확인] 그래픽카드 {len(prices)}개 중 {len(out)}개 막음")


if __name__ == "__main__":
    sys.exit(main())
