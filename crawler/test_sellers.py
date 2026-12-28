# -*- coding: utf-8 -*-
"""시험 15: 기록 없는 램의 용량(페이지 제목·옵션) 읽기 (저장 없음)"""
import json, os, random, re, time
L = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "test_list.json"), encoding="utf-8"))
import danawa_crawler_core as core
import crawl_actions as ca
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None)
J = r"""return {t:document.title,b:[...document.querySelectorAll('[data-testid=BundleList] li')].map(l=>(l.querySelector('a')||{getAttribute(){}}).getAttribute('aria-label'))}"""
try:
    for i, n, c in L:
        time.sleep(random.uniform(2, 3.5))
        try:
            b.get("https://prod.danawa.com/info/?pcode=" + c)
            for _ in range(10):
                time.sleep(0.6); r = b.execute_script(J)
                if "다나와 가격비교" in r["t"]: break
            time.sleep(1.2); r = b.execute_script(J)
        except Exception as e: r = {"t": type(e).__name__, "b": []}
        print("용량", json.dumps([i, n, r["t"].replace(" : 다나와 가격비교", ""), r["b"]], ensure_ascii=False), flush=True)
finally:
    b.quit()
