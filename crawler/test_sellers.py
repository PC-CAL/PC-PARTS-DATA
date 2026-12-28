# -*- coding: utf-8 -*-
"""시험 11: 상품 페이지의 옵션(색상·용량) 표 구조 (저장 없음)"""
import json, re, time
import danawa_crawler_core as core
import crawl_actions as ca
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None)
J = r"""const out=[];const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);const seen=new Set();
while(w.nextNode()){const t=w.currentNode;if(!/몰\s*$/.test(t.textContent)&&!/^\s*몰/.test(t.textContent))continue;let e=t.parentElement;for(let i=0;i<8&&e;i++,e=e.parentElement){if(e.tagName==='LI'||/pcode=/.test(e.getAttribute('href')||'')){break}}if(!e||seen.has(e))continue;seen.add(e);
let p=e.parentElement;out.push({tag:e.tagName,tid:e.getAttribute('data-testid'),ptid:(e.closest('[data-testid]')||{getAttribute(){}}).getAttribute('data-testid'),gp:p&&p.parentElement&&p.parentElement.getAttribute('data-testid'),text:e.innerText.replace(/\s+/g,' ').slice(0,90),html:e.outerHTML.replace(/class="[^"]*"/g,'').replace(/<svg.*?<\/svg>/gs,'').slice(0,650)});if(out.length>6)break}
return {t:document.title,o:out,ids:[...new Set([...document.querySelectorAll('[data-testid]')].map(x=>x.getAttribute('data-testid')))]}"""
try:
    for c in ("122930582", "122930541", "92888903", "49536776", "6274815"):
        b.get("https://prod.danawa.com/info/?pcode=" + c); time.sleep(6)
        r = b.execute_script(J); print("옵션", c, r["t"], flush=True)
        for x in r["o"][:5]: print("옵션  ", json.dumps(x, ensure_ascii=False), flush=True)
        if c == "122930582": print("옵션 표시", r["ids"], flush=True)
finally:
    b.quit()
