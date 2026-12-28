# -*- coding: utf-8 -*-
"""시험 10: 다나와 쿨러/튜닝 하위 분류 번호 짝 찾기 (저장 없음)"""
import json, re, time
import danawa_crawler_core as core
import crawl_actions as ca
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None)
P = r"""const f=[...document.querySelectorAll('[data-testid=ProductListView] > [data-testid=ProductListItem]')].slice(0,40).map(it=>[((it.querySelector('[data-testid=ProductListTitle] a')||{}).textContent||'').trim(),(it.innerHTML.match(/pcode=(\d+)/)||[])[1]]);return f"""
try:
    b.get("https://prod.danawa.com/list/?cate=11236855"); time.sleep(8)
    h = b.page_source
    print("짝", sorted(set(re.findall(r'cate=(113\d+)', h)))[:40], flush=True)
    i = h.find("13668"); print("짝 13668", i, re.sub(r"\s+", " ", h[max(0, i - 400):i + 300]) if i > 0 else "", flush=True)
    for c in range(11336856, 11336870):
        try:
            b.get(f"https://prod.danawa.com/list/?cate={c}"); time.sleep(5)
            r = b.execute_script(P); hs = b.page_source
            m = sorted(set(re.findall(r'cate3[=\\":\s]+(\d+)', hs)))
            print("짝", c, b.title[:50], len(r), m[:6], r[:2], "팬리스있음" if "Fanless" in hs else "", flush=True)
        except Exception as e: print("짝", c, type(e).__name__, flush=True)
finally:
    b.quit()
