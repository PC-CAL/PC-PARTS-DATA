# -*- coding: utf-8 -*-
"""시험: 다나와 상품 페이지에서 판매처 이름을 읽을 수 있는지 (상품 8개, 저장·시트 반영 없음)"""
import random, sys, time
from urllib.robotparser import RobotFileParser
import danawa_crawler_core as core
import crawl_actions as ca

CODES = ["92889065", "73884041", "13355441", "103482146", "64377899", "89526308", "122701293", "69471746"]
JS = r"""
const path=e=>{const o=[];for(let n=e,i=0;n&&n!==document.body&&i<6;n=n.parentElement,i++)o.push(n.tagName.toLowerCase()+(n.id?'#'+n.id:'')+(n.className&&n.className.split?'.'+n.className.trim().split(/\s+/).slice(0,2).join('.'):'')+(n.dataset&&n.dataset.testid?'['+n.dataset.testid+']':''));return o.join(' < ')};
const re=/제플|요테크|컴나무/,hit=[];
for(const i of document.querySelectorAll('img[alt]'))if(re.test(i.alt))hit.push('IMG '+i.alt+' @ '+path(i));
const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let t;
while(t=w.nextNode()){const s=t.textContent.trim();if(s&&s.length<60&&re.test(s)&&!/SCRIPT|STYLE/.test(t.parentElement.tagName))hit.push('TXT '+s+' @ '+path(t.parentElement));}
const rows=[...document.querySelectorAll('.diff_item, .lowest_list tbody tr, .high_list tbody tr, [data-testid*=Mall], [data-testid*=Seller], [data-testid*=Price] li')].map(r=>{
 const im=[...r.querySelectorAll('img[alt]')].map(x=>x.alt).filter(Boolean).slice(0,2).join('/');
 return ((r.className||r.dataset.testid||r.tagName)+': '+im+' | '+(r.innerText||'').replace(/\s+/g,' ').slice(0,90));});
return {title:document.title,len:document.body.innerText.length,sold:(document.body.innerText.match(/일시품절|품절|단종/g)||[]).length,hit:hit.slice(0,12),n:rows.length,rows:rows.slice(0,25)};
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
            time.sleep(random.uniform(4, 7))
            try:
                b.get("https://prod.danawa.com/info/?pcode=" + c)
            except Exception as e:
                print(c, "열기 오류", type(e).__name__)
            time.sleep(4)
            r = b.execute_script(JS)
            print(f"\n=== {c} {r['title'][:70]} | 글자 {r['len']} | 품절 표시 {r['sold']} | 행 {r['n']}")
            if "Access Denied" in r["title"]:
                print("차단 → 끝"); return 0
            for x in r["hit"]: print("  찾음:", x)
            for x in r["rows"]: print("  행:", x)
    finally:
        b.quit()

sys.exit(main())
