# -*- coding: utf-8 -*-
"""시험: 다나와 상품 페이지에서 판매처 이름을 읽을 수 있는지 (상품 8개, 저장·시트 반영 없음)"""
import random, sys, time
from urllib.robotparser import RobotFileParser
import danawa_crawler_core as core
import crawl_actions as ca

CODES = ["73884041", "89526308", "103482146", "69471746", "13050209", "14586383", "99914285", "17004971", "19091453", "14627657", "7831504", "71277848", "18200021", "18442058", "15382499", "67850639", "16384043", "14586413", "17224280", "17896439", "108354608", "70003622", "19974908", "123972011", "124952119", "72303590", "3433023", "14547962", "1699588", "92969423", "95201030", "2342129", "19691519", "75656840"]
FULL = set(CODES[:4])
JS = r"""
const rows=[...document.querySelectorAll('[data-testid=MallItemRow]')].map(r=>{
 const im=[...r.querySelectorAll('img[alt]')].map(x=>x.alt).filter(Boolean)[0]||'';
 const tx=(r.innerText||'').trim().split('\\n').map(x=>x.trim()).filter(Boolean);
 const pr=((r.innerText||'').match(/([\\d,]{4,})\\s*원/)||[])[1]||'';
 return {mall:im||tx[0]||'',price:pr,href:[...new Set([...r.querySelectorAll('a[href]')].map(a=>a.getAttribute('href')))].slice(0,3)};});
return {title:document.title,rows};
"""

def main():
    ca.patch_core(core)
    b = core.DanawaCrawler().CreateBrowser()
    try:
        b.get("https://prod.danawa.com/robots.txt")
        txt = b.execute_script("return document.body?document.body.innerText:''")
        if "Access Denied" in txt:
            print("차단 → 끝"); return 0
        print("robots.txt:\n" + txt[:1500])
        rp = RobotFileParser(); rp.parse(txt.splitlines())
        if "user-agent" in txt.lower() and not rp.can_fetch("*", "https://prod.danawa.com/info/?pcode=" + CODES[0]):
            print("상품 페이지 수집을 막아 둠 → 끝"); return 0
        for c in CODES:
            time.sleep(random.uniform(3, 6))
            try:
                b.get("https://prod.danawa.com/info/?pcode=" + c)
            except Exception as e:
                print(c, "열기 오류", type(e).__name__)
            time.sleep(4)
            r = b.execute_script(JS)
            m = {}
            for x in r["rows"]: m.setdefault(x["mall"], x["price"])
            print(f"=== {c} {r['title'][:60]} | {len(r['rows'])}줄 | " + " / ".join(f"{k} {v}" for k, v in list(m.items())[:14]))
            if "Access Denied" in r["title"]:
                print("차단 → 끝"); return 0
            if c in FULL:
                for x in r["rows"]: print("  링크:", x["mall"], x["price"], x["href"])
    finally:
        b.quit()

sys.exit(main())
