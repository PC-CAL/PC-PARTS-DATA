# -*- coding: utf-8 -*-
"""시험 3: 목록의 옵션별 상품 코드, 상품 페이지의 판매처별 가격 (저장·시트 반영 없음)"""
import json, random, sys, time
import danawa_crawler_core as core
import crawl_actions as ca

L = r"""
return [...document.querySelectorAll('[data-testid=ProductListView] > [data-testid=ProductListItem]')].slice(0,arguments[0]).map(it=>({
 code:it.querySelector('[data-product-code]')?.getAttribute('data-product-code'),t:it.querySelector('[data-testid=ProductListTitle] a')?.textContent.trim(),
 rows:[...it.querySelectorAll('[data-testid=ProductListPriceCompare] li')].map(li=>({txt:(li.innerText||'').replace(/\s+/g,' ').slice(0,70),
  a:[...li.querySelectorAll('a[href]')].map(a=>(a.getAttribute('href').match(/pcode=\d+/)||[a.getAttribute('href').slice(0,60)])[0]),d:[...li.querySelectorAll('[data-product-code]')].map(x=>x.getAttribute('data-product-code'))})).slice(0,5)}));
"""
P = r"""
return {t:document.title,rows:[...document.querySelectorAll('[data-testid=MallItemRow]')].map(r=>{
 const img=[...r.querySelectorAll('img[alt]')].map(x=>x.alt.trim()).filter(Boolean)[0]||'';
 const lines=(r.innerText||'').split(String.fromCharCode(10)).map(x=>x.trim()).filter(Boolean);
 return {mall:img||lines[0]||'',lines:lines.slice(0,7)};})};
"""
def main():
    ca.patch_core(core)
    b = core.DanawaCrawler().CreateBrowser()
    try:
        for cate in ("11336856", "112752"):
            b.get("https://prod.danawa.com/list/?cate=" + cate); time.sleep(8)
            for x in b.execute_script(L, 7): print("목록", json.dumps(x, ensure_ascii=False))
        for c in ("69471746", "103482146", "122701293", "18442058"):
            time.sleep(random.uniform(3, 5)); b.get("https://prod.danawa.com/info/?pcode=" + c)
            n = -1
            for _ in range(16):
                time.sleep(0.5); r = b.execute_script(P)
                if r["rows"] and len(r["rows"]) == n: break
                n = len(r["rows"])
            print("상품", c, r["t"][:50], len(r["rows"]), "줄,", (_ + 1) / 2, "초")
            for x in r["rows"][:10]: print("   ", json.dumps(x, ensure_ascii=False))
    finally:
        b.quit()
sys.exit(main())
