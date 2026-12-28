# -*- coding: utf-8 -*-
"""시험 17: 유통사 브랜드 페이지 찾기 + 램 목록(품절 용량 포함) 읽기 (저장 없음)"""
import json, os, random, re, time
L = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "test_list.json"), encoding="utf-8"))
import danawa_crawler_core as core
import crawl_actions as ca
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None)
J = r"""const s=new Set();for(const e of document.querySelectorAll('a,img,p,dt,strong,span')){const t=((e.alt||e.textContent)||'').replace(/\s+/g,' ').trim();
 if(t.length<140&&/DDR[45]/.test(t)&&/\(\d+GB(\([^)]*\))?\)$/.test(t))s.add(t)}
 return {n:[...s],t:document.title,m:[...document.querySelectorAll('a')].map(a=>[(a.textContent||'').replace(/\s+/g,' ').trim().slice(0,20),(a.getAttribute('href')||'')+' '+(a.getAttribute('onclick')||'')]).filter(x=>/menu_seq|menuSeq|controller=prod/.test(x[1])).map(x=>[x[0],x[1].slice(0,150)]),
 b:[...new Set([...document.querySelectorAll('a[href*="brand.danawa.com"],a[href*="brandlog"]')].map(a=>a.href))].slice(0,6)}"""
def go(u):
    time.sleep(random.uniform(2.5, 4)); b.get(u); time.sleep(1.8); return b.execute_script(J)
ids = {"seolin": "60798", "tammuz": "56580", "corsair": "", "coit": ""}
try:
    for k, c, n in L:
        try:
            r = go("https://prod.danawa.com/info/?pcode=" + c)
            f = {m[1] for u in r["b"] if (m := re.search(r"[?&]id=([\w-]+)", u))}
            print("Y 브랜드", k, sorted(f), flush=True)
            for i in f: ids.setdefault(i, "")
        except Exception as e: print("Y 오류", k, type(e).__name__, flush=True)
    for i, seq in ids.items():
        try:
            if not seq:
                r = go(f"https://brand.danawa.com/brand.php?id={i}")
                q = [(t, m[1]) for t, u in r["m"] if (m := re.search(r"menu_?seq\D{1,4}(\d+)", u, re.I)) and (re.search("제품|상품|PRODUCT", t, re.I) or "controller=prod" in u)]
                if not q: print("Y 메뉴 모름", i, r["t"][:30], json.dumps(r["m"][:25], ensure_ascii=False), flush=True); continue
                seq = q[0][1]
            have = set()
            for typ in ("list", "image"):
                dry = 0
                for p in range(1, 45):
                    r = go(f"https://brand.danawa.com/brand.php?page={p}&category=874&controller=prod&id={i}&menu_seq={seq}&prodMenuType={typ}")
                    new = set(r["n"]) - have; have |= new; dry = 0 if new else dry + 1
                    if not r["n"] or dry >= 6: break
                print("Y 진행", i, typ, "쪽", p, "개", len(have), flush=True)
            for n in sorted(have): print("Z 용량", json.dumps([i, n], ensure_ascii=False), flush=True)
        except Exception as e: print("Y 오류", i, type(e).__name__, flush=True)
finally:
    b.quit()
