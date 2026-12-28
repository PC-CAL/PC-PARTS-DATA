# -*- coding: utf-8 -*-
"""시험 7: 시트에 가격 없는 상품이 다나와에서 실제로 팔리는지 (저장 없음)"""
import json, random, re, time
import danawa_crawler_core as core
import crawl_actions as ca
import ghost_sellers as g
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None); n = 0
C = r"""const a=document.querySelector('[data-testid=MallItemRow] a[href*="cate1="]');return [(a?a.getAttribute('href').match(/cate1=.*?cate4=\\d*/)||[''] : [''])[0], (document.body.innerText.match(/일시품절|판매중지|단종|가격비교\\s*예정|판매\\s*준비\\s*중/)||[''])[0]]"""
try:
    for cat, name, code, ever in json.load(open("crawler/test_list.json")):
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
        print("확인", json.dumps([cat, name, code, ever, r["title"][:70], len(ss), len(good), g.lowest(good), sorted({x[0] for x in good})[:3], e], ensure_ascii=False), flush=True)
finally:
    b.quit()
