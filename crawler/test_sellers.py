# -*- coding: utf-8 -*-
"""시험 5: 그래픽카드 상품 페이지의 전력 스펙 읽기 (저장 없음)"""
import json, random, re, sys, time
import danawa_crawler_core as core
import crawl_actions as ca
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None)
try:
    for c in "91871504 91908965 91909043 97117439 91908902 91909010 77461214 100698251 91871543 91909571".split():
        time.sleep(random.uniform(3, 5)); b.get("https://prod.danawa.com/info/?pcode=" + c); time.sleep(4)
        t = b.execute_script("return document.body.innerText") or ""
        L = [x.strip() for x in t.split("\n") if x.strip()]
        out = []
        for i, x in enumerate(L):
            if re.search(r"사용\s*전력|소비\s*전력|정격\s*파워|TBP|TGP|최대\s*전력", x): out.append(" ".join(L[i:i + 3])[:300])
        print("전력", c, b.title[:55], json.dumps(out[:6], ensure_ascii=False))
finally:
    b.quit()
