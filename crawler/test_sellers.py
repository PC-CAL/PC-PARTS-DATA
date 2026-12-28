# -*- coding: utf-8 -*-
"""시험 9: 팬리스와 정상 수랭의 분류 표시 비교 (저장 없음)"""
import json, re, time, csv, io, os
HERE = os.path.dirname(os.path.abspath(__file__))
R = list(csv.reader(io.StringIO(json.load(open(os.path.join(HERE, "..", "data.json"), encoding="utf-8"))["tabs"]["CPU쿨러"])))
import danawa_crawler_core as core
import crawl_actions as ca
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None)
codes = [("팬리스", "122930582")] + [(r[2], re.findall(r"pcode=(\d+)", r[18])[0]) for r in R if "HydroShift" in r[2] and "Fanless" not in r[2] and re.search(r"pcode=\d+", r[18])][:3]
J = r"""const h=document.documentElement.innerHTML;const L=document.body.innerText.split('\n').map(x=>x.trim()).filter(Boolean);const i=L.findIndex(x=>/^전체 카테고리$/.test(x));
return {a:[...new Set([...document.querySelectorAll('a[href*="cate="]')].map(a=>a.textContent.trim().slice(0,20)+' '+(a.getAttribute('href').match(/cate=\d+/)||[''])[0]))].slice(0,12),t:L.slice(i,i+8),c:[...new Set(h.match(/(categoryCode|cate[1-4]|displayCategory\w*|cateCode)["'\\=:\s]+\d+/gi)||[])].slice(0,20)}"""
P = r"""return [...document.querySelectorAll('[data-testid=ProductListView] > [data-testid=ProductListItem]')].map(it=>((it.querySelector('[data-testid=ProductListTitle] a')||{}).textContent||'').trim())"""
try:
    for n, c in codes:
        b.get("https://prod.danawa.com/info/?pcode=" + c); time.sleep(5)
        print("분류", n, json.dumps(b.execute_script(J), ensure_ascii=False), flush=True)
    b.get("https://prod.danawa.com/list/?cate=11236855"); time.sleep(8)
    print("상위", b.title, json.dumps(b.execute_script(P)[:30], ensure_ascii=False), flush=True)
    print("상위글", (b.execute_script("return document.body.innerText") or "")[:900].replace("\n", " / "), flush=True)
finally:
    b.quit()
