# -*- coding: utf-8 -*-
"""시험 14: 램 상품 페이지의 용량 옵션(품절 포함) 읽기 (저장 없음)"""
import json, re, time
import danawa_crawler_core as core
import crawl_actions as ca
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None)
J = r"""return {t:document.title,b:[...document.querySelectorAll('[data-testid=BundleList] li')].map(l=>[(l.querySelector('a')||{getAttribute(){}}).getAttribute('aria-label'),((l.querySelector('a')||{getAttribute(){return ''}}).getAttribute('href')||'').match(/pcode=(\d+)/)?.[1],l.innerText.replace(/\s+/g,' ')]),
more:[...document.querySelectorAll('button')].map(x=>x.innerText.trim()).filter(x=>/더보기|전체|펼치/.test(x)).slice(0,8),
spec:(document.body.innerText.match(/[^\n]*(메모리 용량|램개수|패키지 구성|용량)[^\n]*/g)||[]).slice(0,8)}"""
try:
    for c in ("80548106", "28443989", "16239491", "59829503", "40022765", "124377551"):
        b.get("https://prod.danawa.com/info/?pcode=" + c); time.sleep(6)
        print("용량", c, json.dumps(b.execute_script(J), ensure_ascii=False)[:1500], flush=True)
finally:
    b.quit()
