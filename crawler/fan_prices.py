"""
시스템팬 가격 묶기 (GitHub 크롤링 뒤 실행)

crawl_data/Fan.csv(다나와 이름·옵션·가격)를 제품별로 묶어 crawl_data/FanPrice.csv(제품명 | 옵션 | 가격)를 만듦
→ 시트 '시스템팬 CSV' 탭 → 확장 데이터 최저가 표. '시스템팬' 탭(제품·스펙·점수)은 사용자가 직접 관리 (12/3 결정, 자동 생성 없음)

규칙
- 제품명 끝 ' | 옵션'(12/11~)과 끝 괄호의 팩·개입·색상은 옵션으로 ('ARCTIC P12 Pro PST (5팩, 블랙)' → 'ARCTIC P12 Pro PST' / '5팩, 블랙')
- 유통사만 다른 같은 제품은 한 줄로 (옵션별 최저가). 해외구매·벌크 제외
- 시트 제품명은 여기서 만든 이름(유통사 뗀 다나와 이름)과 같아야 가격이 붙음
"""
import csv
import re
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
DATA = BASE / "crawl_data"
PACK_RE = re.compile(r"\s*\(([^()]*(?:팩|개입|\d+개|블랙|화이트|black|white)[^()]*)\)\s*$", re.I)
DIST_RE = re.compile(r"\s+(서린|3RSYS|데이븐|마이크로닉스|브라보텍|대원씨티에스|인텍앤컴퍼니|피씨디렉트|아이보라|STCOM|제이씨현|웨이코스|코잇)$")
EXCLUDE_RE = re.compile(r"해외구매|벌크")


def split_name(name):
    name = re.sub(r"\s+", " ", name or "").strip()
    # 12/11~ 다나와가 색상·팩 옵션을 '제품명 | 3팩, 화이트'처럼 붙여 줌 → 옵션으로
    if " | " in name:
        base, tail = name.split(" | ", 1)
        b2, inner = split_name(base)
        return b2, ", ".join(x for x in (inner, tail.strip()) if x)
    m = PACK_RE.search(name)
    return (name[:m.start()].strip(), m.group(1).strip()) if m else (name, "")


def opt_rank(opt):
    """블랙·1개 옵션 먼저"""
    o = opt or ""
    return (0 if ("블랙" in o or "black" in o.lower() or not re.search(r"화이트|white|레드|핑크|그레이|실버", o, re.I)) else 1,
            0 if (re.search(r"(^|\D)1(개|팩)", o) or not re.search(r"\d+(개|팩)", o)) else 1)


def main():
    src = DATA / "Fan.csv"
    if not src.exists():
        print("Fan.csv가 없어 건너뜀 (이번 크롤링에서 시스템팬 실패)"); return 0
    with open(src, encoding="utf-8-sig", newline="") as fp:
        rows = list(csv.DictReader(fp))
    groups = {}
    for r in rows:
        raw, opt = (r.get("Name") or "").strip(), (r.get("Option") or "").strip()
        if EXCLUDE_RE.search(raw) or EXCLUDE_RE.search(opt):
            continue
        base, from_name = split_name(raw)
        base = DIST_RE.sub("", base).strip()
        label = ", ".join(x for x in (from_name, opt) if x) or "기본"
        price = int(re.sub(r"\D", "", r.get("Price") or "") or 0)
        if not base or price <= 0:
            continue
        g = groups.setdefault(base, {})
        if label not in g or price < g[label]:
            g[label] = price
    out = [[b, o, p] for b, g in sorted(groups.items()) for o, p in sorted(g.items(), key=lambda kv: (opt_rank(kv[0]), kv[1]))]
    with open(DATA / "FanPrice.csv", "w", encoding="utf-8", newline="") as fp:
        w = csv.writer(fp); w.writerow(["Name", "Option", "Price"]); w.writerows(out)
    print(f"FanPrice.csv 제품 {len(groups)}개, {len(out)}행 저장")
    return 0


if __name__ == "__main__":
    sys.exit(main())
