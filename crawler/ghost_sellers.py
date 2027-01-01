# -*- coding: utf-8 -*-
"""
품절인데 다나와에 계속 노출되는 판매처의 가격 빼기: 크롤링 직후(가격 기록·시트 가져오기 전) crawl_data/*.csv 를 고침 (2026-12-28)

- 계기: 제플몰·요테크·컴나무 등에서만 파는 상품은 들어가 보면 품절인데 다나와에는 가격이 남아 있음 (사용자가 눌러 본 7종 모두 품절)
- 대상: 시트에 있는 상품 가운데 목록의 판매처 수가 MALLS 이하인 것만 다나와 상품 페이지를 열어 판매처 이름을 읽음 (판매몰에는 들어가지 않음)
    판매처가 GHOST 뿐       → 그 줄을 지움 (그 회차에 '가격 없음')
    다른 판매처도 있음       → GHOST를 뺀 최저가가 더 비싸면 그 가격으로 바꿈
- 확인한 결과는 history/ghost_sellers.json 에 두고, 가격·판매처 수가 그대로면 DAYS 동안 다시 열지 않음. 한 번에 LIMIT 개까지만 엶
- 페이지를 못 열거나 판매처 줄을 일부만 읽으면 가격을 그대로 둠
- 페이지는 열렸는데 판매처 줄이 하나도 없으면(숫자만 '8몰'로 남은 품절 상품) '가격 없음' (2026-12-31 사용자, 타무즈 M720 PRO)
    한 번 더 열어서 확인하고, 판매처가 많은 상품 하나를 열어 판매처가 정상으로 읽힐 때만 적용(다나와 화면이 바뀌었을 때 가격이 다 지워지지 않게). NOSELL_DAYS 마다 다시 확인
- 되돌리기: crawl.yml 의 '품절 판매처 빼기' 단계와 이 파일, history/ghost_sellers.json 을 지우면 다음 크롤링부터 예전 가격
"""
import csv
import io
import json
import os
import random
import re
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

BASE = Path(__file__).resolve().parent
DATA, STATE, SHEET = BASE / "crawl_data", BASE.parent / "history" / "ghost_sellers.json", BASE.parent / "data.json"
SUMMARY = BASE / "crawl_summary.txt"
# 다나와에 나오는 이름 (제이씨현시스템 = 제플몰, 제이에치존 = 컴나무)
GHOST = ("제이씨현시스템", "요테크", "제이에치존", "신제이컴", "메이드시스템")
# 제플몰에서만 팔아도 가격을 남기는 경우 (12/28 사용자가 6종을 눌러 확인: 4종 품절, 2종 판매중)
#   1) 갓 등록된 상품: 다나와 상품 번호는 등록 순서대로 커짐(한 달에 약 130만) → 이번 목록의 가장 큰 번호에서 NEW 이내(약 3주)
#   2) 판매중으로 확인된 상품: 이름 앞부분과 언제까지 믿을지. 날짜가 지나면 다시 품절로 봄
NEW = 900_000
KEEP = {"COUGAR UNIFACE MINI RGB": "2027-01-31"}
NOSELL_DAYS = 2
MALLS, DAYS, LIMIT = 12, 7, int(os.environ.get("GHOST_LIMIT") or 150)
TABS = ("CPU", "메인보드", "RAM", "그래픽카드", "SSD", "파워서플라이", "케이스", "CPU쿨러", "시스템팬", "액세서리")
JS = r"""
return {title:document.title,rows:[...document.querySelectorAll('[data-testid=MallItemRow]')].map(r=>({
 img:[...r.querySelectorAll('img[alt]')].map(x=>x.alt.trim()).filter(Boolean)[0]||'',
 lines:(r.innerText||'').split(String.fromCharCode(10)).map(x=>x.trim()).filter(Boolean).slice(0,8)}))};
"""


def num(x):
    return int(re.sub(r"\D", "", str(x or "")) or 0)


def sellers(rows):
    """[(판매처, 가격, 현금 여부)]"""
    out = []
    for r in rows:
        lines = r["lines"]
        p = next((num(x) for x in lines if re.fullmatch(r"[\d,]+\s*원", x)), 0)
        name = r["img"] or (lines[0] if lines and lines[0] != "신고" else "")
        if name and p:
            out.append((name, p, "현금" in lines))
    return out


def lowest(ss):
    """다나와 목록과 같은 최저가: 카드로 살 수 있는 가격 중 최저, 없으면 현금 가격 중 최저"""
    card = [p for _, p, cash in ss if not cash]
    return min(card or [p for _, p, _ in ss], default=0)


def keep(code, name, ss, newest, now):
    """품절 판매처뿐이지만 가격을 남길 상품이면 이유"""
    if any(name.startswith(k) and now.strftime("%Y-%m-%d") <= d for k, d in KEEP.items()):
        return "판매중으로 확인된 상품"
    if any("제이씨현시스템" in x[0] for x in ss) and int(code) >= newest - NEW:
        return "갓 등록된 상품"
    return ""


def verdict(ss, listed):
    """0 = 가격 없음, 양수 = 대신 쓸 가격, None = 그대로"""
    good = [x for x in ss if not any(g in x[0] for g in GHOST)]
    if len(good) == len(ss):
        return None
    if not good:
        return 0
    p = lowest(good)
    return p if p > listed else None


class File:
    def __init__(self, path):
        text = path.read_bytes().decode("utf-8")
        self.path, self.bom, self.nl = path, "\ufeff" if text.startswith("\ufeff") else "", "\r\n" if "\r\n" in text else "\n"
        rows = list(csv.reader(io.StringIO(text.lstrip("\ufeff"), newline="")))
        self.head, self.rows, self.changed = rows[0], rows[1:], False
        self.pi = self.head.index("Price")
        self.ki = [self.head.index(c) if c in self.head else -1 for c in ("Name", "Capacity", "Option", "Kit")]

    def key(self, r):
        return tuple(r[i].strip() if 0 <= i < len(r) else "" for i in self.ki)

    def save(self):
        s = io.StringIO(newline="")
        csv.writer(s, lineterminator=self.nl).writerows([self.head] + self.rows)
        self.path.write_bytes((self.bom + s.getvalue()).encode("utf-8"))


def targets(files, now, state):
    """시트에 있고 판매처가 적은 줄: {상품 코드: {n, p, malls, where: [(파일, 줄)]}}"""
    tabs = json.loads(SHEET.read_text(encoding="utf-8"))["tabs"]
    sheet = set(re.findall(r"(?:pcode|code)=(\d+)", " ".join(tabs.get(t, "") for t in TABS)))
    out = {}
    for f in files:
        cp = DATA / "codes" / f"{f.path.stem}.json"
        if not cp.exists():
            continue
        info = {tuple((c.get(k) or "").strip() if k in f.head else "" for k in ("Name", "Capacity", "Option", "Kit")): c
                for c in json.loads(cp.read_text(encoding="utf-8"))}
        for r in f.rows:
            c = info.get(f.key(r)) if len(r) == len(f.head) else None
            if not c or not num(r[f.pi]) or re.search("중고|해외구매|리퍼", " ".join(r)):
                continue
            code, malls = c.get("Pcode") or "", num(c.get("Malls"))
            if not code or not 1 <= malls <= MALLS or not {code, c.get("Code")} & sheet:
                continue
            t = out.setdefault(code, {"n": " ".join(x for x in f.key(r) if x), "p": num(r[f.pi]), "malls": malls, "where": []})
            t["p"] = min(t["p"], num(r[f.pi]))
            t["where"].append((f, r))
    return out


def load(browser, c):
    """상품 페이지를 열어 판매처 줄을 읽음. 못 열면 None"""
    r, n = None, -1
    try:
        browser.get(f"https://prod.danawa.com/info/?pcode={c}")
        for i in range(16):
            time.sleep(0.5)
            if i == 3:
                browser.execute_script("window.scrollTo(0, 900)")
            r = browser.execute_script(JS)
            if r["rows"] and len(r["rows"]) == n or not r["rows"] and i >= 9 and opened(r):   # 5초가 지나도 판매처가 없으면 그만 기다림
                break
            n = len(r["rows"])
    except Exception as e:
        print(f"[판매처 확인] {c} 열기 오류 {type(e).__name__}")
        return None
    return r


def opened(r):
    return bool(r) and "다나와 가격비교" in r["title"]


def busiest(files):
    """판매처가 가장 많은 상품 코드 3개 (화면이 정상인지 보는 용도)"""
    best = {}
    for f in files:
        cp = DATA / "codes" / f"{f.path.stem}.json"
        for c in json.loads(cp.read_text(encoding="utf-8")) if cp.exists() else []:
            if c.get("Pcode"):
                best[c["Pcode"]] = max(best.get(c["Pcode"], 0), num(c.get("Malls")))
    return sorted(best, key=best.get, reverse=True)[:3]


def main():
    now, dry = datetime.now(), "--dry" in sys.argv
    files = [File(p) for p in sorted(DATA.glob("*.csv")) if ".partial" not in p.name and p.stem != "FanPrice"]
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}
    tg = targets(files, now, state)
    age = lambda c: now - datetime.strptime(state[c]["t"], "%Y-%m-%d %H:%M")
    has = lambda c: any(g in x for g in GHOST for x in state[c]["s"])
    # 문제의 판매처가 끼어 있던 상품은 가격만 바뀌어도 다시 봄. 없던 상품은 판매처 수가 바뀔 때만
    # 판매처가 없던 상품은 다시 팔 수 있어 NOSELL_DAYS 마다. 예전에 판매처를 못 읽어 그대로 둔 기록(판매처 빈칸)은 한 번 다시 봄
    fresh = lambda c: (c in state and state[c]["malls"] == tg[c]["malls"] and age(c) < timedelta(days=DAYS if state[c]["s"] else NOSELL_DAYS)
                       and (state[c]["s"] or state[c].get("none") or state[c].get("part"))
                       and (state[c]["p"] == tg[c]["p"] or not has(c)))
    todo = [c for c in tg if not fresh(c)]
    # 먼저 볼 순서: 전에 뺐는데 가격·판매처 수가 바뀐 것 → 처음 보는 것(판매처 적은 순) → 오래된 것
    todo.sort(key=lambda c: (0, 0) if c in state and (state[c].get("use") is not None or not state[c]["s"]) else (1, tg[c]["malls"]) if c not in state else (2, state[c]["t"]))
    print(f"[판매처 확인] 시트 상품 중 판매처 {MALLS}곳 이하 {len(tg)}개, 이번에 열어 볼 것 {min(len(todo), LIMIT)}/{len(todo)}개", flush=True)

    newest = max((int(c[k]) for f in files if (DATA / "codes" / f"{f.path.stem}.json").exists()
                  for c in json.loads((DATA / "codes" / f"{f.path.stem}.json").read_text(encoding="utf-8")) for k in ("Code", "Pcode") if str(c.get(k) or "").isdigit()), default=0)
    fails, part, nosell, read, normal = 0, [], [], 0, False
    stamp = now.strftime("%Y-%m-%d %H:%M")
    if todo:
        import crawl_actions
        import danawa_crawler_core as core
        crawl_actions.patch_core(core)
        browser = core.DanawaCrawler.CreateBrowser(None)
        try:
            began = time.time()
            for c in todo[:LIMIT]:
                if time.time() - began > 30 * 60:   # 단계 제한 시간(40분)을 넘기면 결과가 통째로 버려지므로 미리 멈춤
                    print("[판매처 확인] 30분이 지나 나머지는 다음 회차에"); break
                if fails >= 5:
                    print("[판매처 확인] 5번 이어서 읽지 못함 → 나머지는 다음 회차에"); break
                time.sleep(random.uniform(2.5, 5))
                r = load(browser, c)
                if opened(r) and not r["rows"]:   # 판매처 줄이 하나도 없으면 한 번 더 열어 확인
                    time.sleep(random.uniform(2.5, 5))
                    r = load(browser, c)
                    if opened(r) and not r["rows"]:
                        nosell.append(c); fails = 0
                        continue
                ss = sellers(r["rows"]) if r else []
                if not ss or len(ss) != len(r["rows"]):   # 판매처를 하나라도 못 읽으면 판단하지 않음
                    if opened(r):   # 페이지는 열렸는데 판매처 일부를 못 읽음 (가격은 그대로)
                        part.append(c); fails = 0
                    else:
                        fails += 1
                    print(f"[판매처 확인] 읽지 못함: {tg[c]['n']} ({len(ss)}/{len(r['rows']) if r else 0}줄)")
                    continue
                fails, read = 0, read + 1
                state[c] = {"n": tg[c]["n"], "t": stamp, "p": tg[c]["p"], "malls": tg[c]["malls"],
                            "use": verdict(ss, tg[c]["p"]), "s": sorted({x[0] for x in ss})[:8]}
                why = keep(c, tg[c]["n"], ss, newest, now) if state[c]["use"] == 0 else ""
                if why:
                    state[c]["use"] = None
                    print(f"[판매처 확인] 가격 남김({why}): {tg[c]['n']} {tg[c]['p']:,}원")
            if nosell:   # 판매처가 많은 상품은 지금도 판매처가 읽히는지
                for c in busiest(files):
                    time.sleep(random.uniform(2.5, 5))
                    r = load(browser, c)
                    if r and len(r["rows"]) >= 3:
                        normal = True
                        break
        finally:
            browser.quit()
        old = lambda c: {"n": tg[c]["n"], "t": stamp, "p": tg[c]["p"], "malls": tg[c]["malls"], "s": []}
        if normal:
            for c in nosell:
                state[c] = old(c) | {"use": 0, "none": 1}
            print(f"[판매처 확인] 판매처가 하나도 없는 상품 {len(nosell)}개")
        elif nosell:
            print(f"[판매처 확인] 판매처가 많은 상품도 판매처가 안 읽힘 → 판매처 없음 {len(nosell)}개는 적용하지 않음")
        if (len(part) + (0 if normal else len(nosell))) * 2 > read:
            print(f"[판매처 확인] 판매처가 안 읽힌 페이지가 많음 ({len(part) + len(nosell)}개, 읽은 것 {read}개) → 다나와 화면이 바뀌었는지 확인 필요")
        else:   # 몇 개뿐이면 매번 다시 열지 않게 '그대로'로 적어 둠
            for c in part:
                state[c] = old(c) | {"use": None, "part": 1}

    gone = swap = 0
    for c, t in tg.items():
        s = state.get(c)
        # 이번에 못 본 것은 예전 결과를 쓰되, 가격이 달라졌거나 2주가 넘었으면 쓰지 않음
        if not s or s.get("use") is None or s["p"] != t["p"] or age(c) > timedelta(days=14):
            continue
        for f, r in t["where"]:
            if s["use"] == 0:
                f.rows = [x for x in f.rows if x is not r]
                gone += 1
                print(f"[판매처 확인] 가격 없음: {t['n']} {t['p']:,}원 ({', '.join(s['s']) or '판매처 없음'})")
            elif num(r[f.pi]) < s["use"]:
                r[f.pi] = str(s["use"])
                swap += 1
                print(f"[판매처 확인] 가격 바꿈: {t['n']} {t['p']:,}원 → {s['use']:,}원")
            f.changed = True
    if not dry:
        for f in files:
            if f.changed:
                f.save()
        # 30일 넘게 다시 안 본 기록은 정리
        state = {c: s for c, s in state.items() if age(c) < timedelta(days=30)}
        STATE.write_text(json.dumps(state, ensure_ascii=False, indent=0), encoding="utf-8")
        if (gone or swap) and SUMMARY.exists():
            SUMMARY.write_text(SUMMARY.read_text(encoding="utf-8") + f", 품절 상품 {gone}개 제외·{swap}개 가격 바꿈", encoding="utf-8")
    print(f"[판매처 확인] 가격 없음 {gone}개, 가격 바꿈 {swap}개" + (" (시험이라 저장 안 함)" if dry else ""))


if __name__ == "__main__":
    sys.exit(main())
