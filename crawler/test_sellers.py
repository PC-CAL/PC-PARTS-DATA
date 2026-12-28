# -*- coding: utf-8 -*-
"""시험 12: 상품 페이지 직접 읽기 — 목록 줄과 비교 (저장소에 저장 없음)"""
import json, re, shutil, sys
import direct_prices as d
pick = json.load(open(d.g.BASE / "test_pick.json", encoding="utf-8"))["pick"]
(d.g.DATA / "codes").mkdir(parents=True, exist_ok=True)
sheet = d.sheet_codes()
for p in d.g.BASE.glob("t_*.csv"):
    q = d.g.DATA / p.name[2:]; shutil.copy(p, q); f = d.g.File(q)
    gone = {v[0] for v in pick.values() if v}
    f.rows = [r for r in f.rows if r[0] not in gone]; f.save()
    (d.g.DATA / "codes" / (q.stem + ".json")).write_text(json.dumps([{"Name": "", "Code": c, "Pcode": c} for c in sheet if c not in pick]), encoding="utf-8")
before = {p.stem: len(d.g.File(p).rows) for p in d.g.DATA.glob("*.csv")}
sys.argv = ["x"]; d.main()
st = json.loads(d.STATE.read_text(encoding="utf-8"))
for c, v in pick.items():
    got = sorted([tuple(r[k] for k in (*d.KEYS, "Price")) for r in st.get(c, {}).get("rows", [])])
    if not v: print("비교", c, "새로", json.dumps(st.get(c), ensure_ascii=False)[:600]); continue
    want = sorted([tuple(r.get(k) or "" for k in (*d.KEYS, "Price")) for r in v[1]])
    print("비교", c, "이름·옵션 같음" if [x[:4] for x in got] == [x[:4] for x in want] else "이름·옵션 다름", "가격 같음" if got == want else "가격 다름", "" if got == want else json.dumps([got, want], ensure_ascii=False)[:900])
for p in sorted(d.g.DATA.glob("*.csv")):
    f = d.g.File(p); print("비교 파일", p.stem, before[p.stem], len(f.rows), "칸 수 이상" if any(len(r) != len(f.head) for r in f.rows) else "정상")
