# -*- coding: utf-8 -*-
"""시험 6: 상품 한 개의 상태 확인 (저장 없음)"""
import json, time
import danawa_crawler_core as core
import crawl_actions as ca
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None)
try:
    b.get("https://prod.danawa.com/info/?pcode=122930582"); time.sleep(6)
    t = b.execute_script("return document.body.innerText") or ""
    print("제품", b.title, b.current_url.split("&")[0])
    L = [x.strip() for x in t.split("\n") if x.strip()]
    for i in range(0, min(len(L), 330), 12): print("글", i, " / ".join(L[i:i + 12])[:420])
    for q in ("HydroShift II OLED Curved 360", "HydroShift Fanless"):
        time.sleep(4); b.get("https://prod.danawa.com/list/?cate=11336856&q=" + q.replace(" ", "+")); time.sleep(8)
        r = b.execute_script(r"""return [...document.querySelectorAll('[data-testid=ProductListView] > [data-testid=ProductListItem]')].map(it=>[it.querySelector('[data-product-code]')?.getAttribute('data-product-code'),it.querySelector('[data-testid=ProductListTitle] a')?.textContent.trim(),(it.querySelector('[data-testid=ProductListPriceCompare]')?.innerText||'').replace(/\s+/g,' ').slice(0,120)]).filter(x=>/hydro/i.test(x[1]||''))""")
        for x in r: print("목록", q, json.dumps(x, ensure_ascii=False))
finally:
    b.quit()
