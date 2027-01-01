# -*- coding: utf-8 -*-
"""
액세서리 가격 고르기: 크롤링 직후 crawl_data/Accessory.csv 를 시트 '액세서리' 탭에 있는 제품만 남기고 다시 씀 (2027-01-01)

- 계기: 스트리머 케이블은 다나와 'PC 부속 케이블'(1131819)에 있는데 700개가 넘고 대부분 SATA 케이블·전원 코드라, 다 남기면 가격 기록만 커짐
- 유니버설 스크린은 '케이스' 목록에 있어 Case.csv 에서 옮겨 적음 (Case.csv 는 그대로)
- 시트 제품: data.json 의 '액세서리' 탭 링크. 탭이 아직 올라오지 않았으면 아래 FIRST 로
- 되돌리기: crawl.yml 의 '액세서리 가격 고르기' 단계, CrawlingCategory.csv 의 Accessory 줄, 이 파일을 지우면 됨
"""
import csv
import json
import re
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
DATA = BASE / "crawl_data"
COLS = ["Name", "Option", "Price"]
FIRST = ("74253821 79386455 74253956 105813095 74253713 74253767 17430641 98768852 28575878 28575908 28575911 124086749 28575923 "
         "123993256 123993254 123993249 123993244 123993232 123993228 106709453 106709612 106709654 106709507 106709546 "
         "11869600 11869114 20613098 20612783 18487274").split()


def sheet_codes():
    try:
        tab = json.loads((BASE.parent / "data.json").read_text(encoding="utf-8"))["tabs"].get("액세서리", "")
    except Exception as e:
        print(f"[액세서리] data.json 읽기 실패({type(e).__name__}) → 처음 목록으로"); tab = ""
    return set(re.findall(r"pcode=(\d+)", tab)) or set(FIRST)


def load(name):
    """[(CSV 줄, 코드 줄)] — 파일이 없으면 빈 목록"""
    p, c = DATA / f"{name}.csv", DATA / "codes" / f"{name}.json"
    if not p.exists() or not c.exists():
        return []
    key = lambda r: (str(r.get("Name") or "").strip(), str(r.get("Option") or "").strip())
    codes = {key(x): x for x in json.loads(c.read_text(encoding="utf-8"))}
    with open(p, encoding="utf-8-sig", newline="") as fp:
        return [(r, codes[key(r)]) for r in csv.DictReader(fp) if key(r) in codes]


def main():
    want, mine = sheet_codes(), load("Accessory")
    if not mine:
        print("[액세서리] 이번에 받은 Accessory.csv가 없어 건너뜀 (이전 CSV 유지)"); return 0
    rows = mine + load("Case")
    # 시트 링크는 옵션 하나의 코드일 수 있어, 같은 제품(Code)의 다른 옵션도 같이 남김
    groups = {c["Code"] for _, c in rows if c["Code"] in want or c["Pcode"] in want}
    keep = [(r, c) for r, c in rows if c["Code"] in groups]
    with open(DATA / "Accessory.csv", "w", encoding="utf-8-sig", newline="") as fp:
        w = csv.writer(fp); w.writerow(COLS); w.writerows([r.get(k, "") for k in COLS] for r, _ in keep)
    (DATA / "codes" / "Accessory.json").write_text(json.dumps([c for _, c in keep], ensure_ascii=False), encoding="utf-8")
    seen = {c[k] for _, c in keep for k in ("Code", "Pcode")}
    print(f"[액세서리] 목록 {len(mine)}줄 → 시트 제품 {len(want & seen)}/{len(want)}개, {len(keep)}줄. 이번 목록에 없는 코드: {', '.join(sorted(want - seen)) or '없음'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
