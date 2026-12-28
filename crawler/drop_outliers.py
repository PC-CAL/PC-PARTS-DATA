# -*- coding: utf-8 -*-
"""
비정상으로 싼 가격 빼기: 크롤링 직후(가격 기록·시트 가져오기 전)에 crawl_data/RAM.csv, SSD.csv 에서 해당 줄을 지움 (2026-12-26)

- 계기: 타무즈 DDR5-5600 CL46 S5 32GB 가 222,880원(샵다나와 미니샵 두 곳, 같은 제품 16GB 는 379,000원)
- 기준: 용량(GB)당 가격이 같은 종류 중앙값보다 아래 비율 미만
    RAM  DDR4·DDR5만, 종류 = 세대 + 노트북용 + ECC : 50%
    SSD  종류 = NVMe / 그 외                        : 30%  (정상 저가 제품이 34%까지 있음)
- 12/28 추가: 같은 제품에서 작은 용량이 더 큰 용량의 SWAP배 이상 비싸면 뺌
    (WD Blue SA510 2TB 2,032,200원 / 4TB 985,990원 → 눌러 보니 4TB 상품. 판매처가 옵션을 잘못 올린 것)
- 중고·해외구매·리퍼는 중앙값 계산에도 넣지 않고 지우지도 않음. 종류별 제품이 20개 미만이면 판단하지 않음
- 지운 줄의 제품은 그 회차에 '가격 없음'이 됨. 가격이 정상으로 돌아오면 다음 회차에 저절로 다시 들어옴
"""
import csv
import re
import statistics
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parent / "crawl_data"
SUMMARY = Path(__file__).resolve().parent / "crawl_summary.txt"
LIMIT = {"RAM": 0.5, "SSD": 0.3}
MIN_COUNT = 20
SWAP = 1.5


def cap_gb(t):
    m = re.search(r"(\d+(?:\.\d+)?)\s*(TB|GB)", t or "", re.I)
    return float(m[1]) * (1000 if m[2].upper() == "TB" else 1) if m else 0


def kind(cat, r):
    text = f"{r.get('Name', '')} {r.get('Option', '')}"
    if re.search(r"중고|해외구매|리퍼", text):
        return None
    if cat == "RAM":
        m = re.search(r"DDR[45]", text)
        return m and m[0] + (" 노트북" if "노트북" in text else "") + (" ECC" if re.search(r"ECC|REG", text) else "")
    return "NVMe" if "NVMe" in text else "그 외"


def find(cat, rows):
    """[(줄 번호, 줄, 중앙값 대비 비율)]"""
    groups = {}
    for i, r in enumerate(rows):
        price = int(re.sub(r"\D", "", r.get("Price") or "") or 0)
        c, k = cap_gb(r.get("Capacity")), kind(cat, r)
        if price and c and k:
            groups.setdefault(k, []).append((i, r, price / c))
    out = []
    for v in groups.values():
        if len(v) < MIN_COUNT:
            continue
        med = statistics.median(x[2] for x in v)
        out += [(i, r, u / med) for i, r, u in v if u < med * LIMIT[cat]]
    return out


def swapped(cat, rows):
    """[(줄 번호, 줄, 더 큰 용량 최저가 대비 배수)]"""
    groups, out = {}, []
    for i, r in enumerate(rows):
        price, c = int(re.sub(r"\D", "", r.get("Price") or "") or 0), cap_gb(r.get("Capacity"))
        if price and c and kind(cat, r) and "벌크" not in r["Name"]:   # 벌크는 용량마다 판매처가 달라 원래 값이 들쭉날쭉함
            groups.setdefault((r["Name"], r.get("Option"), re.sub(r"\d", "", r.get("Kit") or "")), []).append((i, r, c, price))
    for v in groups.values():
        for i, r, c, price in v:
            big = min((q for _, _, d, q in v if d > c), default=0)
            if big and price >= big * SWAP:
                out.append((i, r, price / big))
    return out


def clean(cat, path):
    raw = path.read_bytes().decode("utf-8")
    lines = raw.splitlines(keepends=True)
    head = next(csv.reader([lines[0].lstrip("\ufeff")]))
    rows = [dict(zip(head, next(csv.reader([x]), []))) for x in lines[1:]]
    bad, swap = find(cat, rows), swapped(cat, rows)
    cheap = {i for i, _, _ in bad}   # 큰 용량 쪽이 비정상으로 싸서 걸린 것이면 작은 용량은 그대로 둠
    ok = [r for i, r in enumerate(rows) if i not in cheap]
    names = {id(r) for _, r, _ in swapped(cat, ok)}
    swap = [x for x in swap if id(x[1]) in names]
    if not bad and not swap:
        return 0
    if len(bad) + len(swap) > max(10, len(rows) * 0.02):   # 한꺼번에 너무 많이 걸리면 기준이나 자료가 이상한 것 → 손대지 않음
        print(f"[이상 가격] {cat}: {len(bad) + len(swap)}개나 걸려 이번에는 지우지 않음")
        return 0
    for _, r, u in bad:
        print(f"[이상 가격] {cat} 제외: {r['Name']} {r.get('Capacity', '')} {r['Price']}원 (중앙값의 {u * 100:.0f}%)")
    for _, r, u in swap:
        print(f"[이상 가격] {cat} 제외: {r['Name']} {r.get('Capacity', '')} {r['Price']}원 (더 큰 용량의 {u:.1f}배)")
    drop = {i for i, _, _ in bad + swap}
    path.write_bytes((lines[0] + "".join(x for i, x in enumerate(lines[1:]) if i not in drop)).encode("utf-8"))
    return len(bad) + len(swap)


def main():
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else DATA
    n = 0
    for cat in LIMIT:
        p = folder / f"{cat}.csv"
        if p.exists():
            n += clean(cat, p)
    if n and folder == DATA and SUMMARY.exists():
        SUMMARY.write_text(SUMMARY.read_text(encoding="utf-8") + f", 이상 가격 {n}개 제외", encoding="utf-8")
    print(f"[이상 가격] 제외 {n}개")


if __name__ == "__main__":
    main()
