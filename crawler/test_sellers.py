# -*- coding: utf-8 -*-
"""시험 16: 다나와 유통사 브랜드 페이지의 램 목록(품절 용량 포함) 읽기 (저장 없음)"""
import json, random, re, time
import danawa_crawler_core as core
import crawl_actions as ca
ca.patch_core(core); b = core.DanawaCrawler.CreateBrowser(None)
IDS = {"seolin": "60798", "tammuz": "56580", "corsair": "", "coit": "", "patriot": "", "fineinfo": "", "adata": "", "teamgroup": "", "gskill": "", "klevv": "", "essencore": "", "crucial": "", "micron": "", "daewoncts": "", "asktech": "", "pny": "", "geil": "", "biwin": "", "apacer": "", "compuzone": ""}
J = r"""const s=new Set();for(const e of document.querySelectorAll('a,img,p,dt,strong,span')){const t=((e.alt||e.textContent)||'').replace(/\s+/g,' ').trim();
 if(t.length<140&&/DDR[45]/.test(t)&&/\(\d+GB(\([^)]*\))?\)$/.test(t))s.add(t)}
 return {n:[...s],m:[...document.querySelectorAll('a[href*="controller=prod"]')].map(a=>a.href).slice(0,40),t:document.title}"""
def go(u):
    time.sleep(random.uniform(2.5, 4)); b.get(u); time.sleep(1.5); return b.execute_script(J)
try:
    for i, seq in IDS.items():
        have, dry = set(), 0
        try:
            if not seq:
                r = go(f"https://brand.danawa.com/brand.php?id={i}")
                q = [m[1] for u in r["m"] if (m := re.search(r"menu_seq=(\d+)", u))]
                if not q: print("Y 건너뜀", i, r["t"][:40], flush=True); continue
                seq = q[0]
            for p in range(1, 45):
                r = go(f"https://brand.danawa.com/brand.php?page={p}&id={i}&controller=prod&menu_seq={seq}&prodMenuType=image")
                new = set(r["n"]) - have; have |= new; dry = 0 if new else dry + 1
                if dry >= 4: break
            for n in sorted(have): print("Z 용량", json.dumps([i, n], ensure_ascii=False), flush=True)
            print("Y 끝", i, seq, "쪽", p, "개", len(have), flush=True)
        except Exception as e: print("Y 오류", i, type(e).__name__, flush=True)
finally:
    b.quit()
