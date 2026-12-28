# -*- coding: utf-8 -*-
"""시험 8: 시트에 가격 없는 상품이 다나와에서 실제로 팔리는지 + 목록에 빠진 상품의 분류 (저장 없음)"""
import json, os, random, time
HERE = os.path.dirname(os.path.abspath(__file__))
LIST = json.load(open(os.path.join(HERE, "test_list.json"), encoding="utf-8"))
import danawa_crawler_core as core
import crawl_actions as ca
import ghost_sellers as g
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None)
C = r"""const s=[...document.querySelectorAll('a[href*="cate"]')].map(a=>a.getAttribute('href')).filter(h=>/list\/?\?cate=/.test(h));
return [[...new Set(s)].slice(0,8), (document.body.innerText.match(/일시품절|판매중지|단종|가격비교\s*예정|판매\s*준비\s*중/)||[''])[0]]"""
P = r"""return [...document.querySelectorAll('[data-testid=ProductListView] > [data-testid=ProductListItem]')].map(it=>[(it.querySelector('[data-testid=ProductListTitle] a')||{}).textContent,(it.innerText||'').replace(/\s+/g,' ').slice(0,200),[...it.querySelectorAll('a[href*="pcode="]')].map(a=>(a.href.match(/pcode=(\d+)/)||[])[1]).filter((x,i,a)=>a.indexOf(x)===i)])"""
try:
    first = True
    for cat, name, code, ever in LIST:
        time.sleep(random.uniform(2.5, 4.5))
        try:
            b.get(f"https://prod.danawa.com/info/?pcode={code}")
            k = -1
            for _ in range(8):
                time.sleep(0.6); r = b.execute_script(g.JS)
                if r["rows"] and len(r["rows"]) == k: break
                k = len(r["rows"])
            ss = g.sellers(r["rows"]); good = [x for x in ss if not any(z in x[0] for z in g.GHOST)]; e = b.execute_script(C)
        except Exception as x:
            print("확인", json.dumps([cat, name, code, type(x).__name__], ensure_ascii=False)); continue
        print("확인", json.dumps([cat, name, code, ever, r["title"][:70], len(ss), len(good), g.lowest(good), sorted({x[0] for x in good})[:3], e if first else e[1]], ensure_ascii=False), flush=True)
        if first:
            first = False
            for u in ("https://prod.danawa.com/list/?cate=11336856&q=HydroShift", "https://prod.danawa.com/list/?cate=11336856&q=Fanless"):
                time.sleep(4); b.get(u); time.sleep(9)
                rows = b.execute_script(P); print("목록", u, len(rows), flush=True)
                for x in rows:
                    if "hydro" in str(x).lower() or "fanless" in str(x).lower(): print("목록", json.dumps(x, ensure_ascii=False), flush=True)
finally:
    b.quit()
