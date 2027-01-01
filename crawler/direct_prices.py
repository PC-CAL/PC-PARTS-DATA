# -*- coding: utf-8 -*-
"""
다나와 목록에 안 나오는 시트 상품의 가격을 상품 페이지에서 직접 읽기: 크롤링 직후 crawl_data/*.csv 에 줄을 덧붙임 (2026-12-28)

- 계기: 리안리 HydroShift II OLED Curved 360Fanless 는 다나와가 분류를 써멀그리스·지지대 쪽으로 잘못 넣어 'CPU 수랭쿨러' 목록에 없음
- 대상: 시트에 링크(상품 코드)가 있는데 이번 크롤링 목록에는 그 코드가 없는 상품. 목록에 다시 나오면 저절로 빠짐(목록 가격을 씀)
- 순서: 지난번에 가격이 있던 것(매번) → 처음 보는 것(최근 등록순) → 본 지 DAYS 일이 지난 것. 한 번에 LIMIT 개까지만 엶
- 가격: 판매처 줄에서 품절 판매처(ghost_sellers.GHOST)를 뺀 최저가. 색상·용량이 여러 개면 다른 옵션도 같이 (판매처 적은 옵션은 뒤의 ghost_sellers.py 가 확인)
- 페이지를 못 열면 이틀 안에 읽어 둔 가격을 씀. 이번에 크롤링하지 않은(실패한) 카테고리는 건드리지 않음
- 기록: history/direct_prices.json. 되돌리기: crawl.yml 의 '목록에 없는 상품 가격' 단계와 이 파일, 기록 파일을 지우면 됨
"""
import csv
import io
import json
import os
import random
import re
import sys
import time
from datetime import datetime, timedelta

import ghost_sellers as g

STATE = g.BASE.parent / "history" / "direct_prices.json"
DAYS, LIMIT = 4, int(os.environ.get("DIRECT_LIMIT") or 60)
FIRST = ("92888903", "126323622", "49536776", "6274815")   # 12/28에 열어 보고 판매처가 있던 것: 처음에 먼저 봄
FILES = {"CPU": "CPU", "메인보드": "Mainboard", "RAM": "RAM", "그래픽카드": "VGA", "SSD": "SSD", "파워서플라이": "PSU", "케이스": "Case", "시스템팬": "Fan", "액세서리": "Accessory"}
KEYS = ("Name", "Capacity", "Option", "Kit")
JS = r"""
return {name:/ : 다나와 가격비교\s*$/.test(document.title)?document.title.replace(/ : 다나와 가격비교\s*$/,'').trim():'',
 opts:[...document.querySelectorAll('[data-testid=BundleList] li')].map(li=>{const a=li.querySelector('a[href*="pcode="]'),t=(li.innerText||'').replace(/\s+/g,' ');
  return {code:((a&&a.getAttribute('href')||'').match(/pcode=(\d+)/)||[])[1]||'',opt:(a&&a.getAttribute('aria-label')||'').trim(),
   price:(t.match(/([\d,]+)\s*원/)||[])[1]||'',malls:(t.match(/([\d,]+)\s*몰/)||[])[1]||''}}).filter(x=>x.code&&x.opt)};
"""


def log(x):
    print(f"[목록에 없는 상품] {x}", flush=True)


def sheet_codes():
    """{상품 코드: (CSV 이름, 시트 제품명)}"""
    tabs, out = json.loads(g.SHEET.read_text(encoding="utf-8"))["tabs"], {}
    for tab in g.TABS:
        kind = ""
        for r in csv.reader(io.StringIO(tabs.get(tab, ""))):
            if tab == "CPU쿨러" and r and re.search("수랭|공랭", r[0]):
                kind = "AIO Cooler" if "수랭" in r[0] else "Air Cooler"
            m = re.search(r"prod\.danawa\.com/info/?\?(?:[^\s,]*&)?pcode=(\d+)", " ".join(r))
            f = FILES.get(tab) or kind
            if m and f:
                out.setdefault(m[1], (f, next((x for x in r[1:4] if len(x) > 8), "").replace("\n", " ")))
    return out


def build(core, cat, code, page, ss):
    """상품 페이지 → 목록과 같은 모양의 줄들"""
    crawler = core.DanawaCrawler
    self = crawler.__new__(crawler)
    good = [x for x in ss if not any(z in x[0] for z in g.GHOST)]
    name, opts, own = re.sub(r"\s+", " ", page["name"]), page["opts"], g.lowest(good)
    mine = next((o for o in opts if o["code"] == code), None)
    if opts and not mine:
        return []
    if mine:
        tail = f"({mine['opt']})"
        if not name.endswith(tail):
            log(f"옵션 이름이 제품명과 안 맞아 건너뜀: {name} / {mine['opt']}")
            return []
        name = name[:-len(tail)].strip()
    out = []
    for o in opts or [{"code": code, "opt": "", "price": "", "malls": ""}]:
        me = o["code"] == code
        p = own if me else g.num(o["price"])
        if not p:
            continue
        r = self._StructuredNewRow(cat, name, o["opt"], str(p))
        out.append({k: str(r.get(k, "")).strip() for k in KEYS} | {"Price": str(p), "Code": opts[0]["code"] if opts else code, "Pcode": o["code"],
                                                                "Malls": "" if me else str(g.num(o["malls"]) or "")})
    return out


def read(browser, code):
    """(페이지, 판매처들) / 못 읽으면 None"""
    browser.get(f"https://prod.danawa.com/info/?pcode={code}")
    r, n, page = None, -1, None
    for i in range(16):
        time.sleep(0.5)
        r = browser.execute_script(g.JS)
        page = page if page and page["name"] else browser.execute_script(JS)
        if r["rows"] and len(r["rows"]) == n:
            break
        if not r["rows"] and page["name"] and i >= 7:   # 페이지는 떴는데 4초가 지나도 판매처가 없음 = 안 파는 상품
            break
        n = len(r["rows"])
    if not page["name"]:
        return None
    ss = g.sellers(r["rows"])
    if len(ss) != len(r["rows"]):
        log(f"판매처 줄을 다 못 읽음: {page['name']} ({len(ss)}/{len(r['rows'])}줄)")
        return None
    return browser.execute_script(JS), ss


def main():
    now, dry = datetime.now(), "--dry" in sys.argv
    stamp = now.strftime("%Y-%m-%d %H:%M")
    files = {p.stem: g.File(p) for p in sorted(g.DATA.glob("*.csv")) if ".partial" not in p.name and p.stem != "FanPrice" and (g.DATA / "codes" / p.name.replace(".csv", ".json")).exists()}
    codes = {k: json.loads((g.DATA / "codes" / f"{k}.json").read_text(encoding="utf-8")) for k in files}
    listed = {c.get(k) for v in codes.values() for c in v for k in ("Code", "Pcode")}
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}
    tg = {c: v for c, v in sheet_codes().items() if v[0] in files and c not in listed}
    age = lambda c: now - datetime.strptime(state[c]["t"], "%Y-%m-%d %H:%M")
    todo = [c for c in tg if c not in state or state[c]["rows"] or age(c) > timedelta(days=DAYS)]
    todo.sort(key=lambda c: (1, -int(c) if c not in FIRST else -10**10) if c not in state else (0, 0) if state[c]["rows"] else (2, -age(c).total_seconds()))
    log(f"{len(tg)}개 중 이번에 열어 볼 것 {min(len(todo), LIMIT)}/{len(todo)}개")

    import crawl_actions
    import danawa_crawler_core as core
    crawl_actions.patch_core(core)
    fails = done = 0
    if todo:
        browser = core.DanawaCrawler.CreateBrowser(None)
        try:
            for c in todo[:LIMIT]:
                if fails >= 5:
                    log("5번 이어서 읽지 못함 → 나머지는 다음 회차에"); break
                time.sleep(random.uniform(2.5, 5))
                try:
                    got = read(browser, c)
                except Exception as e:
                    log(f"{c} 열기 오류 {type(e).__name__}"); got = None
                if got is None:
                    fails += 1
                    continue
                fails, done = 0, done + 1
                rows = [] if re.search("중고|해외구매|리퍼비시", got[0]["name"]) or not got[1] else build(core, tg[c][0], c, *got)
                state[c] = {"n": tg[c][1], "t": stamp, "rows": rows}
        finally:
            browser.quit()

    added, seen = 0, set()
    for c in tg:
        s = state.get(c)
        if not s or not s["rows"] or age(c) > timedelta(days=2):
            continue
        f = files[tg[c][0]]
        have = {f.key(r) for r in f.rows if len(r) == len(f.head)}
        for r in s["rows"]:
            k = tuple(r[x] if x in f.head else "" for x in KEYS)
            if k in have or (f.path.stem, k) in seen:
                continue
            seen.add((f.path.stem, k))
            f.rows.append([r.get(h, "") for h in f.head])
            f.changed = True
            codes[f.path.stem].append({x: r[x] for x in (*KEYS, "Code", "Pcode", "Malls")})
            added += 1
            log(f"가격 넣음: {' '.join(x for x in k if x)} {int(r['Price']):,}원")
    if not dry:
        for k, f in files.items():
            if f.changed:
                f.save()
                (g.DATA / "codes" / f"{k}.json").write_text(json.dumps(codes[k], ensure_ascii=False), encoding="utf-8")
        state = {c: s for c, s in state.items() if age(c) < timedelta(days=30)}
        STATE.write_text(json.dumps(state, ensure_ascii=False, indent=0), encoding="utf-8")
        if added and g.SUMMARY.exists():
            g.SUMMARY.write_text(g.SUMMARY.read_text(encoding="utf-8") + f", 목록에 없는 상품 {added}줄 추가", encoding="utf-8")
    log(f"연 페이지 {done}개, 가격 넣음 {added}줄" + (" (시험이라 저장 안 함)" if dry else ""))


if __name__ == "__main__":
    sys.exit(main())
