# -*- coding: utf-8 -*-
"""
시스템팬(쿨링팬) 시트용 '시스템팬' 표 만들기 + (PC에서) 상세 스펙 수집

두 가지로 씀
1) GitHub 크롤링 뒤 (인자 없음): 상품 페이지는 열지 않고, 저장소의 crawler/FanSpecCache.csv(스펙)와
   이번 가격(Fan.csv)으로 FanList.csv를 만듦. 스펙이 없는 새 제품은 비고에 "상세 스펙 못 읽음"
   + FanCodes.csv(제품별 다나와 상품 코드)를 csv 브랜치에 올려 PC 수집에 씀
2) PC에서 스펙 수집:  python fan_specs.py --fetch
   csv 브랜치의 FanCodes.csv를 받아, 스펙이 없는 제품만 상품 페이지를 읽어 FanSpecCache.csv를 이 폴더에 저장
   → 그 파일을 저장소 crawler/ 에 올리면 다음 크롤링부터 반영

입력
- crawl_data/Fan.csv            : 크롤러가 만든 가격 (Name, Option, Price)
- crawl_data/codes/Fan.json     : 줄마다 다나와 상품 코드
- csv 브랜치의 FanSpecCache.csv : 지난번에 읽은 상품 스펙 (같은 상품은 다시 읽지 않음)

출력 (워크플로가 csv 브랜치에 올림 → Apps Script가 '시스템팬' 탭으로 가져감)
- crawl_data/FanSpecCache.csv : 상품 코드별 스펙 원문 (다음 실행 때 재사용)
- crawl_data/FanList.csv      : '시스템팬' 탭 그대로 (1행 머리글, 2행 설명, 3행부터 제품)

규칙
- 같은 제품의 1개입·3팩·색상은 한 줄로 묶고 가격만 옵션으로 둠 ('가격 옵션' 칸: 옵션=가격|옵션=가격)
- 성능 점수: 120/140mm만 (기본 5 + 풍량·풍압 가점, 3핀 DC −1, 슬리브 −1, 30dBA 초과 −0.5). 그 밖의 크기는 점수 없음
- 추천 점수: 기본 6, 감점 1개 → 4, 2개↑ → 2, 감점 없고 가점 2개↑ → 8 (10은 시트 '시스템팬 수정' 탭에서 직접)
"""
import csv
import io
import json
import math
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

BASE = Path(__file__).resolve().parent
DATA = BASE / "crawl_data"
CACHE_FILE = BASE / "FanSpecCache.csv"   # 저장소에 올려 두는 스펙 (PC에서 수집)
CACHE_URLS = ["https://raw.githubusercontent.com/PC-CAL/PC-PARTS-DATA/main/crawler/FanSpecCache.csv",
              "https://raw.githubusercontent.com/PC-CAL/PC-PARTS-DATA/csv/FanSpecCache.csv"]
CODES_URL = "https://raw.githubusercontent.com/PC-CAL/PC-PARTS-DATA/csv/FanCodes.csv"
PAGE_URL = "https://prod.danawa.com/info/?pcode={}"
REFRESH_DAYS = 45          # 이보다 오래된 스펙은 다시 읽음 (한 번에 최대 REFRESH_MAX개)
REFRESH_MAX = 60
FETCH_GAP = 0.8            # 상품 페이지 사이 간격(초)
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")


def log(msg):
    print(f"[팬 스펙 {time.strftime('%H:%M:%S')}] {msg}", flush=True)


# ---------- 상품 페이지 읽기 ----------
def http_get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9", "Accept": "text/html"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


_TAG = re.compile(r"<[^>]+>")


def _clean(s):
    s = _TAG.sub(" ", s)
    for a, b in (("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", '"'), ("&#x27;", "'"), ("&#39;", "'"), ("&nbsp;", " ")):
        s = s.replace(a, b)
    return re.sub(r"\s+", " ", s).strip()


def parse_page(html):
    """다나와 상품 페이지 → {'title':…, 'desc':요약 스펙, 'table':{항목:값}}"""
    title = _clean((re.search(r"<title>([^<]*)</title>", html) or [None, ""])[1]).replace(" : 다나와 가격비교", "")
    desc = (re.search(r'<meta name="description" content="([^"]*)"', html) or [None, ""])[1]
    desc = _clean(desc)
    desc = desc.split("요약정보 : ", 1)[1] if "요약정보 : " in desc else ""
    table = {}
    for m in re.finditer(r"<th\b[^>]*>([\s\S]*?)</th>\s*<td\b[^>]*>([\s\S]*?)</td>", html):
        k, v = _clean(m.group(1)), _clean(m.group(2))
        if k and k not in table:
            table[k] = v
    return {"title": title, "desc": desc, "table": table}


_driver = None


def selenium_get(url):
    """urllib이 막히면 크롬(헤드리스)으로 읽음"""
    global _driver
    if _driver is None:
        from selenium import webdriver
        opt = webdriver.ChromeOptions()
        for a in ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--lang=ko-KR"]:
            opt.add_argument(a)
        opt.page_load_strategy = "eager"
        _driver = webdriver.Chrome(options=opt)
        try:
            ua = _driver.execute_script("return navigator.userAgent").replace("HeadlessChrome", "Chrome")
            _driver.execute_cdp_cmd("Network.setUserAgentOverride", {"userAgent": ua, "acceptLanguage": "ko-KR,ko"})
        except Exception:
            pass
        _driver.set_page_load_timeout(60)
    _driver.get(url)
    time.sleep(1.5)
    return _driver.page_source


_use_selenium = False


def fetch_spec(code):
    global _use_selenium
    url = PAGE_URL.format(code)
    for attempt in range(3):
        try:
            html = selenium_get(url) if _use_selenium else http_get(url)
            info = parse_page(html)
            if info["desc"] or info["table"]:
                return info
            if not _use_selenium:   # 내용이 비었으면 브라우저 방식으로 바꿔 다시
                log("빈 페이지 → 브라우저 방식으로 전환"); _use_selenium = True; continue
        except Exception as e:
            log(f"{code} 읽기 실패({attempt + 1}/3): {e}")
            if not _use_selenium and attempt == 1:
                log("브라우저 방식으로 전환"); _use_selenium = True
            time.sleep(3 * (attempt + 1))
    return None


# ---------- 스펙 정리 ----------
def spec_fields(info):
    """요약 스펙(desc) 위주로 읽고, 없는 값은 스펙 표(table)에서 보충"""
    desc, table = info.get("desc", ""), info.get("table", {})
    toks = [t.strip() for t in desc.split(" / ") if t.strip()]
    kv = {}
    flags = set()
    for t in toks:
        if ": " in t:
            k, v = t.split(": ", 1); kv[k.strip()] = v.strip()
        else:
            flags.add(t)

    def tget(*keys):
        for k in keys:
            if k in kv and kv[k]:
                return kv[k]
            for tk, tv in table.items():
                if tk == k or tk.endswith(" " + k):
                    if tv and tv != "○":
                        return tv
        return ""

    def has(word):
        if word in flags:
            return True
        return any((tk == word or tk.endswith(" " + word)) and tv == "○" for tk, tv in table.items())

    f = {}
    f["size"] = tget("팬 크기")
    th = next((t for t in flags if re.fullmatch(r"\d+(?:\.\d+)?T", t)), "") or tget("팬 두께")
    f["thick"] = th
    f["rpm"] = next((t for t in flags if re.fullmatch(r"[\d,~\-\s]+RPM", t)), "") or tget("최대 팬속도")
    f["cfm"] = tget("최대 풍량")
    f["press"] = tget("풍압(정압)")
    f["noise"] = tget("최대 팬소음")
    f["bearing"] = tget("베어링")
    conn = next((t for t in flags if re.fullmatch(r"[\d\-]+핀(?:\(IDE\))?", t)), "") or tget("팬 커넥터")
    f["conn"] = conn
    led = ""
    for t in toks:
        if t in ("non-LED", "RGB", "ARGB", "스펙트럼", "화이트", "레드", "블루", "그린", "오렌지", "퍼플", "핑크", "단색"):
            led = t; break
    led = led or tget("LED색상")
    volt = kv.get("작동전압", "") + " " + " ".join(k for k, v in table.items() if v == "○")
    # LED는 없음 / RGB / ARGB 세 가지로 (12/1 결정): 5V LED·이름에 ARGB → ARGB, 그 밖의 LED → RGB
    title = info.get("title", "")
    if re.search(r"A-?RGB|aRGB", title + " " + desc, re.I) or re.search(r"LED\s*5V", volt):
        f["led"] = "ARGB"
    elif not led or led.lower() in ("non-led", "없음"):
        f["led"] = "ARGB" if re.search(r"A-?RGB", title, re.I) else ("RGB" if re.search(r"RGB", title) else "없음")
    elif led in ("RGB", "ARGB", "스펙트럼"):
        f["led"] = "RGB"
    else:
        f["led"] = "LED"   # 단색 LED (화이트·레드 등)
    extra = []
    for w, label in (("PWM 지원", "PWM"), ("데이지체인", "데이지체인"), ("제로팬(0-dB기술)", "제로팬"), ("역방향", "리버스(역방향)"),
                     ("LCD", "LCD"), ("인디케이터", "인디케이터")):
        if has(w):
            extra.append(label)
    if "역방향" in (kv.get("바람방향", "") + table.get("바람방향", "")) and "리버스(역방향)" not in extra:
        extra.append("리버스(역방향)")
    f["extra"] = extra
    f["warranty"] = tget("A/S기간")
    f["maker"] = re.sub(r"\s*\(.*$", "", table.get("제조회사", "")).strip()
    f["count"] = tget("팬 개수")
    return f


def numv(s):
    m = re.findall(r"\d+(?:\.\d+)?", str(s or "").replace(",", ""))
    return max(float(x) for x in m) if m else None


SCORE_SIZES = (120.0, 140.0)   # 성능 점수는 120·140mm만 (크기별로 따로 분포를 봄)


def snap_size(v):
    """142mm·122.5mm 같은 표기는 표준 크기(140·120)로 묶음 (12/1)"""
    try:
        x = float(v)
    except (TypeError, ValueError):
        return v
    for std in (120, 140):
        if abs(x - std) <= 3:
            return str(std)
    return v


def name_size(base):
    """스펙에 크기가 없으면 제품명의 120/140으로 (리안리 TL Wireless 140 등)"""
    m = re.search(r"\b(120|140)\b", base)
    return m.group(1) if m else ""


LOGY = {"cfm": True, "press": True, "noise": False}   # 풍량·풍압은 비율(log), 소음은 dB 그대로


def rpm_fit(fs, k):
    """값 ≈ a + b·log10(최대 RPM) 회귀 (풍량·풍압은 log값). 같은 RPM대 대비로 판정하려고 씀 (12/1)"""
    ty = (lambda y: math.log10(y)) if LOGY[k] else (lambda y: y)
    pts = [(math.log10(numv(f["rpm"])), ty(numv(f[k]))) for f in fs
           if numv(f["rpm"]) and numv(f[k]) and numv(f[k]) > 0]
    if len(pts) < 20:
        return None
    mx = sum(x for x, _ in pts) / len(pts); my = sum(y for _, y in pts) / len(pts)
    b = sum((x - mx) * (y - my) for x, y in pts) / sum((x - mx) ** 2 for x, _ in pts)
    return my - b * mx, b


def rpm_res(f, k, fit):
    r, v = numv(f["rpm"]), numv(f[k])
    if not (fit and r and v is not None and v > 0):
        return None
    y = math.log10(v) if LOGY[k] else v
    return y - (fit[0] + fit[1] * math.log10(r))


def thresholds(fs):
    """크기별 하위 10%·30%, 상위 30%·10% 경계값 (풍량·풍압·소음). 값 없는 제품은 빼고 계산"""
    out = {}
    for size in SCORE_SIZES:
        t = {}
        for k in ("cfm", "press", "noise"):
            v = sorted(x for x in (numv(f[k]) for f in fs if numv(f["size"]) == size) if x is not None)
            if len(v) >= 20:
                q = lambda r: v[min(len(v) - 1, int(len(v) * r))]
                t[k] = (q(0.1), q(0.3), q(0.7), q(0.9))
        same = [f for f in fs if numv(f["size"]) == size]
        for k in ("cfm", "press", "noise"):
            fit = rpm_fit(same, k)
            v = sorted(x for x in (rpm_res(f, k, fit) for f in same) if x is not None)
            if fit and len(v) >= 20:
                q = lambda r: v[min(len(v) - 1, int(len(v) * r))]
                t[k + "_fit"] = fit
                t[k + "_res"] = (q(0.1), q(0.3), q(0.7), q(0.9))
        out[size] = t
    return out


def score(f, th=None):
    """→ 성능, 추천, 가점 목록, 감점 목록, 비고
    성능(12/1 확정): 기본 5, 풍량·풍압 상위 30% +0.5 / 상위 10% +1, 하위 30% −0.5 / 하위 10% −1,
    소음 조용한 30% +0.5 / 시끄러운 30% −0.5, 최대 RPM은 보지 않음, 풍압 불명은 점수 0 + 감점 요소에 표시,
    3핀(DC) −0.2, 슬리브 베어링 −0.1 (검토 중)"""
    size = numv(f["size"])
    cfm, press, noise = numv(f["cfm"]), numv(f["press"]), numv(f["noise"])
    wt = f["warranty"] or ""
    years = numv(wt) if "년" in wt else (numv(wt) / 12 if "개월" in wt and numv(wt) else None)
    plus, minus, notes = [], [], []
    three_pin = bool(re.fullmatch(r"3핀", f["conn"] or "")) and "PWM" not in f["extra"]
    sleeve = "슬리브" in (f["bearing"] or "") or "sleeve" in (f["bearing"] or "").lower()
    t = (th or {}).get(size, {})

    def band(k, v, low_good=False):
        if v is None or k not in t:
            return 0
        p10, p30, p70, p90 = t[k]
        d = 1 if v >= p90 else 0.5 if v >= p70 else -1 if v <= p10 else -0.5 if v <= p30 else 0
        return -d if low_good else d

    perf = ""
    if size in SCORE_SIZES:
        if cfm is None and press is None:
            notes.append("수치 미공개"); minus.append("수치 미공개")
            perf = 4   # 수치 미공개는 4점 고정 (12/1)
        else:
            # 혼합 공식 (12/2): 절대 풍량·풍압 ±0.5/±1 + RPM 대비 풍량·풍압·소음 각 ±0.5 + 최대 소음 시끄러운 30% −0.5
            def res_band(k, low_good=False):
                r = rpm_res(f, k, t.get(k + "_fit"))
                return None if r is None else band(k + "_res", r, low_good)
            h = lambda x: 0 if x is None else max(-0.5, min(0.5, x))
            ac, ap = band("cfm", cfm), band("press", press)
            rc, rp = res_band("cfm"), res_band("press")
            rn = None if noise is None else res_band("noise", low_good=True)
            an = 0 if noise is None else min(0, max(-0.5, band("noise", noise, low_good=True)))
            perf = 5 + ac + ap + h(rc) + h(rp) + (-0.5 if noise is None else h(rn)) + an \
                - (0.2 if three_pin else 0) - (0.1 if sleeve else 0)
            perf = max(1, min(10, round(perf, 1)))
            if ac > 0 or (rc or 0) > 0: plus.append("높은 풍량")
            if ap > 0 or (rp or 0) > 0: plus.append("높은 풍압")
            if (rn or 0) > 0: plus.append("RPM 대비 조용함" if an < 0 else "조용함")   # 최대 소음이 높으면 구분 (12/2)
            if noise is None: minus.append("소음 불명")   # 소음 미공개는 시끄러움과 같게 봄 (12/1)
            elif (rn or 0) < 0: minus.append("시끄러움")
            elif an < 0:   # 최대 소음만 높고 RPM 대비로는 평범 → 감점 대신 비고 (12/2)
                notes.append("최대 소음 높음" + (" (RPM 대비는 조용)" if (rn or 0) > 0 else " (RPM 대비는 평범)"))
            # 효율 세 항목이 모두 최상위면 제조사 스펙 과장 의심 (점수는 그대로)
            if (rc or 0) >= 1 and (rp or 0) >= 1 and (rn or 0) > 0:
                notes.append("스펙 과장 의심 (실측 확인 필요)")
    if press is None: minus.append("풍압 불명")
    if three_pin: minus.append("3핀(DC)")
    if sleeve: minus.append("슬리브 베어링")
    if years is not None and years >= 5: plus.append(f"보증 {int(years)}년")
    if "데이지체인" in f["extra"]: plus.append("데이지체인")
    lcd = next((e for e in f["extra"] if "LCD" in e), None)
    if lcd: plus.append(lcd)   # LCD 팬은 가점 요소에 화면 크기째로 (12/2)
    # 추천(12/1): 0/2/4/6/8/10 단계. 기본 6
    #  0: 수치 미공개 / 2: 감점 조건 2개 이상 / 4: 감점 조건 1개 (3핀·슬리브, 성능 4 이하, 시끄러움)
    #  8: 3핀·슬리브 아님(필수) + [성능 7 이상 / 조용함 / 부가기능 2개 이상(PWM·리버스 제외)] 중 하나
    #  10: 8점 조건 + 성능 8.5 이상
    rec = ""
    if size in SCORE_SIZES:
        if perf == 4 and "수치 미공개" in minus:
            rec = 0
        else:
            bad = sum([three_pin or sleeve, perf != "" and perf <= 4, "시끄러움" in minus or "소음 불명" in minus])
            feats = [e for e in f["extra"] if e not in ("PWM", "리버스(역방향)")]
            good = not (three_pin or sleeve) and (perf != "" and perf >= 7 or (any("조용함" in x for x in plus) and perf != "" and perf >= 6) or len(feats) >= 2)   # 조용함만으로는 성능 6 이상일 때 (12/2)
            rec = 2 if bad >= 2 else 4 if bad == 1 else (10 if good and perf >= 8.5 else 8 if good else 6)
    fmt = lambda v: ("" if v == "" else (str(int(v)) if float(v).is_integer() else f"{v:.1f}"))
    return fmt(perf), fmt(rec), plus, minus, notes


# ---------- 이름·옵션 묶기 ----------
PACK_RE = re.compile(r"\s*\(([^()]*(?:팩|개입|\d+개|블랙|화이트|black|white)[^()]*)\)\s*$", re.I)


# 유통사만 다른 같은 제품은 한 줄로 (옵션별 최저가). 해외구매·벌크는 제외 (12/1 결정)
DIST_RE = re.compile(r"\s+(서린|3RSYS|데이븐|마이크로닉스|브라보텍|대원씨티에스|인텍앤컴퍼니|피씨디렉트|아이보라|STCOM|제이씨현|웨이코스|코잇)$")
EXCLUDE_RE = re.compile(r"해외구매|벌크")


def split_name(name):
    """'ARCTIC P12 Pro PST (5팩, 블랙)' → ('ARCTIC P12 Pro PST', '5팩, 블랙')"""
    name = re.sub(r"\s+", " ", name or "").strip()
    m = PACK_RE.search(name)
    if m:
        return name[:m.start()].strip(), m.group(1).strip()
    return name, ""


def opt_rank(opt):
    """링크로 쓸 옵션 고르기: 블랙·1개 우선"""
    o = opt or ""
    return (0 if ("블랙" in o or "black" in o.lower() or not re.search(r"화이트|white|레드|핑크|그레이|실버", o, re.I)) else 1,
            0 if (re.search(r"(^|\D)1(개|팩)", o) or not re.search(r"\d+(개|팩)", o)) else 1)


FILL_PATH = BASE / "fan_fill.json"   # 다나와에 없는 값을 웹에서 찾아 적어 두는 파일
FILL = json.loads(FILL_PATH.read_text(encoding="utf-8")) if FILL_PATH.exists() else {}
FILL.setdefault("products", {}); FILL.setdefault("brand_warranty", {})
ALIAS = json.loads((BASE / "fan_alias.json").read_text(encoding="utf-8")) if (BASE / "fan_alias.json").exists() else {"brands": {}, "words": {}}


def make_alias(name):
    """제품 별명: 회사 한국어 별명 + 발음 가능한 영단어의 한국어 발음 + 원래 이름 (시트 다른 탭과 같은 규칙)"""
    toks = name.split()
    out = []
    if toks and toks[0] in ALIAS["brands"]:
        out += ALIAS["brands"][toks[0]].split()
    if len(toks) > 1 and toks[0] == "be" and toks[1].lower() == "quiet!":
        toks = toks[1:]
    for t in toks[1:]:
        for wd in re.findall(r"[A-Za-z]+", t):
            k = ALIAS["words"].get(wd)
            if k and k not in out:
                out.append(k)
    return " ".join(out + [name]) if out else name


def read_csv(path):
    with open(path, encoding="utf-8-sig", newline="") as fp:
        return list(csv.DictReader(fp))


def load_cache():
    text = None
    if CACHE_FILE.exists():
        text = CACHE_FILE.read_text(encoding="utf-8-sig")
    else:
        for u in CACHE_URLS:
            try:
                text = http_get(u); break
            except Exception:
                pass
    if text is None:
        log("스펙 캐시 없음"); return {}
    out = {}
    for r in csv.DictReader(io.StringIO(text)):
        try:
            out[r["Code"]] = {"date": r["Date"], "info": json.loads(r["Info"])}
        except Exception:
            pass
    log(f"지난 스펙 캐시 {len(out)}개")
    return out


HEAD = ["크기", "제품명", "제품 별명", "팬 두께", "최대 RPM", "최대 풍량", "풍압", "최대 소음", "베어링", "커넥터", "LED",
        "부가기능", "보증 기간", "이슈", "가점 요소", "감점 요소", "성능", "추천", "다나와 링크", "비고"]
DESC = ["팬 크기", "제품 풀네임", "검색용 별명", "팬 두께", "최대 팬속도", "최대 풍량(CFM)", "풍압(mmH₂O)", "최대 소음(dBA)",
        "베어링", "팬 커넥터", "LED", "PWM·데이지체인 등", "A/S 기간", "이슈", "가점 요소", "감점 요소",
        "10점 만점 (120·140mm만, 크기별 분포 기준 자동)", "10점 만점 (기준 논의 중)", "다나와 링크", "비고"]


def main():
    fan_csv, codes_json = DATA / "Fan.csv", DATA / "codes" / "Fan.json"
    if not fan_csv.exists() or not codes_json.exists():
        log("Fan.csv 또는 상품 코드가 없어 건너뜀 (이번 크롤링에서 시스템팬 실패)"); return 0
    prices = read_csv(fan_csv)
    codes = json.loads(codes_json.read_text(encoding="utf-8"))
    code_of = {}
    for c in codes:
        code_of.setdefault((c.get("Name", "").strip(), c.get("Option", "").strip()), c.get("Code", ""))

    # 제품별로 묶기
    groups = {}
    for r in prices:
        raw_name, opt = (r.get("Name") or "").strip(), (r.get("Option") or "").strip()
        if EXCLUDE_RE.search(raw_name) or EXCLUDE_RE.search(opt):
            continue
        base, from_name = split_name(raw_name)
        base = DIST_RE.sub("", base).strip()
        opt_label = ", ".join(x for x in (from_name, opt) if x) or "기본"
        try:
            price = int(re.sub(r"\D", "", r.get("Price") or "") or 0)
        except ValueError:
            price = 0
        if not base or price <= 0:
            continue
        g = groups.setdefault(base, {"opts": {}, "codes": []})
        old = g["opts"].get(opt_label)
        if old is None or price < old:
            g["opts"][opt_label] = price
        code = code_of.get((raw_name, opt), "")
        if code:
            g["codes"].append((opt_rank(opt_label), code))
    log(f"가격 {len(prices)}행 → 제품 {len(groups)}개")

    cache = load_cache()
    ok = fail = 0
    for g in groups.values():
        g["codes"].sort()
        g["code"] = g["codes"][0][1] if g["codes"] else ""
    # PC 수집용 코드 목록 (제품별 대표 코드)
    with open(DATA / "FanCodes.csv", "w", encoding="utf-8", newline="") as fp:
        w = csv.writer(fp); w.writerow(["Name", "Code"])
        for base, g in sorted(groups.items()):
            if g["code"]:
                w.writerow([base, g["code"]])
    missing = sum(1 for g in groups.values() if g["code"] and g["code"] not in cache)
    log(f"스펙 있음 {len(groups) - missing}개 / 없음 {missing}개 (없는 제품은 PC에서 --fetch로 수집)")


    def fill_for(base):
        """웹 보충값. 없으면 색만 다른 녹투아 chromax 제품은 원래 모델 스펙을 그대로 씀 (12/1)"""
        if base in FILL.get("products", {}):
            return FILL["products"][base]
        if "chromax" in base.lower():
            sib = re.sub(r"\s*chromax[\w.]*", "", base, flags=re.I).strip()
            info = cache.get(groups.get(sib, {}).get("code", ""), {}).get("info")
            if info:
                return {k: v for k, v in spec_fields(info).items() if v}
        return {}

    # 성능 점수용 분포 (웹 보충값 포함, 크기별)
    pre = []
    for base, g in groups.items():
        info = cache.get(g.get("code", ""), {}).get("info")
        if info:
            ff = spec_fields(info)
            fill = fill_for(base)
            for k in ("cfm", "press", "noise"):
                if not ff.get(k): ff[k] = fill.get(k, "")
            ff["size"] = (re.search(r"\d+(?:\.\d+)?", ff["size"] or "") or [None])[0] or name_size(base)
            ff["size"] = snap_size(ff["size"])
            pre.append(ff)
    TH = thresholds(pre)
    log("성능 기준 " + ", ".join(f"{int(k)}mm " + " ".join(f"{n}={v}" for n, v in t.items()) for k, t in TH.items()))

    # 시트 표
    rows = []
    price_rows = []   # '시스템팬 CSV' 탭용: 제품명(유통사 뗀 이름) | 옵션 | 가격 → 확장 데이터 최저가 표로 들어감
    for base, g in groups.items():
        info = cache.get(g.get("code", ""), {}).get("info")
        f = spec_fields(info) if info else None
        if f is None:
            f = {k: "" for k in ("size", "thick", "rpm", "cfm", "press", "noise", "bearing", "conn", "led", "warranty", "maker", "count")}
            f["extra"] = []
        notes = []
        if not info:
            notes.append("상세 스펙 못 읽음")
        opts = sorted(g["opts"].items(), key=lambda kv: (opt_rank(kv[0]), kv[1]))
        price_txt = " | ".join(f"{o.replace('|', '/').replace('=', ' ')}={p}" for o, p in opts)
        colors = {c for o, _ in opts for c in re.findall(r"블랙|화이트|레드|핑크|그레이|실버|블루", o)}
        if len(colors) > 1:
            notes.append("페이지 하단에서 색상 선택 가능")
        # 웹에서 찾은 값(fan_fill.json)으로 빈 칸 채우기 → 그래도 없으면 '불명'
        fill = fill_for(base)
        brand = base.split()[0] if base else ""
        for k in ("thick", "rpm", "cfm", "press", "noise", "bearing", "conn", "warranty"):
            if not f.get(k):
                f[k] = fill.get(k) or (FILL["brand_warranty"].get(brand, "") if k == "warranty" else "")
        if fill.get("note"):
            notes.append(fill["note"])
        f["size"] = (re.search(r"\d+(?:\.\d+)?", f["size"] or "") or [None])[0] or name_size(base) or f["size"]
        f["size"] = snap_size(f["size"])
        # 4핀(IDE=몰렉스 제외)은 PWM으로 봄 — 다나와 스펙에 PWM 표기가 빠진 제품이 많음 (12/1)
        if f.get("conn") in ("4핀", "3-4핀") and "PWM" not in f["extra"]:
            f["extra"] = ["PWM"] + f["extra"]
        # 리안리 FLEX 시리즈는 데이지체인 지원 (다나와 표기 누락 보정, 12/2)
        if base.startswith("리안리") and "FLEX" in base.upper() and "데이지체인" not in f["extra"]:
            f["extra"].append("데이지체인")
        # LCD는 화면 크기까지: 리안리 FLEX 1.8", 그 외 1.6" (12/1)
        if re.search(r"\bLCD\b", base, re.I) and "LCD" not in f["extra"]:
            f["extra"].append("LCD")
        lcd = ('1.8" LCD' if "FLEX" in base.upper() else '1.6" LCD') if base.startswith("리안리") else "LCD"
        f["extra"] = [lcd if e == "LCD" else e for e in f["extra"]]
        issue = ("베어링 드르륵 소음 불량 사례 다수 (TL 시리즈)"
                 if re.match(r"리안리 UNI FAN TL\b", base) else "없음")
        # 리안리 RGB 연동 주의 (커세어 수랭처럼, 12/3): Wireless(FLEX 아님)는 L-Wireless 컨트롤러·L-Connect 3로만 조명 조절,
        # FLEX LCD는 수신기의 5V ARGB 연동 자리를 LCD 9핀 케이블과 같이 써서 메인보드 연동 시 LCD는 기본 화면만
        if base.startswith("리안리") and "FLEX" not in base.upper() and re.search(r"Wireless", base, re.I):
            notes.append("RGB 조절은 전용 프로그램 필요 (메인보드 ARGB 연동 불가, 속도는 PWM 연동 가능)")
        if base.startswith("리안리") and "FLEX" in base.upper() and re.search(r"\bLCD\b", base, re.I):
            notes.append("메인보드 5V ARGB 연동 시 LCD 9핀 케이블을 못 꽂아 LCD는 기본 화면만 사용 (LCD 꾸미기는 전용 프로그램 연결 필요)")
        perf, rec, plus, minus, n2 = score(f, TH)   # 채운 값으로 계산
        # 대체제 없는 제품(fan_fill.json rec10)은 감점 없이 8점이면 10점 (12/1)
        if rec == "8" and any(re.search(p, base) for p in FILL.get("rec10", [])):
            rec = "10"
        # 리안리 TL Wireless·FLEX(비LCD 포함)는 고RPM이라 시끄러움이 잡혀도 감점 대신 10점 (단종된 일반 TL은 제외)
        # LCD는 10점, LCD 없는 건 '성능 좋은 인피니티 미러 팬'이라 8점 (12/1)
        if re.match(r"리안리 UNI FAN TL\b.*(Wireless|FLEX)", base) and "3핀(DC)" not in minus \
                and "슬리브 베어링" not in minus and perf and float(perf) > 4:
            rec = "10" if "LCD" in base else "8"
        notes = n2 + notes
        for k in ("thick", "rpm", "cfm", "press", "noise", "bearing", "conn", "warranty", "led"):
            if not f.get(k):
                f[k] = "불명"
        m = re.search(r"\d+(?:\.\d+)?", f["size"] or "")
        size_txt = (f"{float(m.group()):g}mm" if m else "기타")   # '120mm 이상', '120mm(120x122.1mm)' → 120mm
        rows.append([size_txt, base, make_alias(base), f["thick"], f["rpm"], f["cfm"], f["press"], f["noise"], f["bearing"], f["conn"], f["led"],
                     ", ".join(f["extra"]) or "없음", f["warranty"], issue, ", ".join(plus) or "없음", ", ".join(minus) or "없음",
                     perf, rec, PAGE_URL.format(g["code"]) if g.get("code") else "", ", ".join(dict.fromkeys(notes))])
        price_rows.extend([base, o, p] for o, p in opts)

    # 정렬: 크기(120 → 140 → 나머지 작은 크기부터, 크기 모름은 맨 뒤), 같은 크기 안에서는 이름 숫자 → 영문 → 한글 순
    def name_key(t):
        return [(0 if ch.isdigit() else 1 if ch.isascii() else 2, ch.lower()) for ch in t]

    def size_key(r):
        n = numv(r[0])
        grp = 0 if n == 120.0 else 1 if n == 140.0 else 2 if n else 3
        return (grp, n or 0, name_key(r[1]))
    # 리버스(역방향)와 정방향은 깔맞춤으로 같이 사니 추천 점수를 높은 쪽으로 통일 (12/1)
    def pair_key(name):
        k = re.sub(r"\s*(리버스|Reverse)\b", "", name, flags=re.I)
        return k.strip()   # 녹투아 x25r은 원형(round) 프레임 별개 제품이라 묶지 않음
    best = {}
    for r in rows:
        if r[17] != "":
            best[pair_key(r[1])] = max(best.get(pair_key(r[1]), -1), float(r[17]))
    for r in rows:
        if r[17] != "" and best[pair_key(r[1])] > float(r[17]):
            r[17] = str(int(best[pair_key(r[1])]))
    rows.sort(key=size_key)
    prev = None
    for r in rows:   # 크기는 그룹 첫 줄에만 (다른 탭의 분류 칸처럼)
        cur = r[0]
        if cur == prev:
            r[0] = ""
        prev = cur
    with open(DATA / "FanList.csv", "w", encoding="utf-8", newline="") as fp:
        w = csv.writer(fp); w.writerow(HEAD); w.writerow(DESC); w.writerows(rows)
    log(f"FanList.csv {len(rows)}개 제품 저장")
    with open(DATA / "FanPrice.csv", "w", encoding="utf-8", newline="") as fp:
        w = csv.writer(fp); w.writerow(["Name", "Option", "Price"]); w.writerows(price_rows)
    log(f"FanPrice.csv {len(price_rows)}행 저장")
    summ = BASE / "crawl_summary.txt"
    if summ.exists():
        summ.write_text(summ.read_text(encoding="utf-8") + f" · 시스템팬 {len(rows)}개(스펙 없음 {missing})", encoding="utf-8")
    return 0


def fetch_main():
    """PC용: 스펙 없는 제품만 상품 페이지에서 읽어 FanSpecCache.csv 저장 (중간에 꺼도 이어서 가능)"""
    codes = list(csv.DictReader(io.StringIO(http_get(CODES_URL))))
    cache = load_cache()
    out_path = Path.cwd() / "FanSpecCache.csv"
    if out_path.exists():
        for r in csv.DictReader(io.StringIO(out_path.read_text(encoding="utf-8-sig"))):
            try: cache[r["Code"]] = {"date": r["Date"], "info": json.loads(r["Info"])}
            except Exception: pass
    todo = [r["Code"] for r in codes if r["Code"] and r["Code"] not in cache]
    log(f"제품 {len(codes)}개 중 스펙 없음 {len(todo)}개 → 읽기 시작")
    today = datetime.now().strftime("%Y-%m-%d")

    def save():
        with open(out_path, "w", encoding="utf-8", newline="") as fp:
            w = csv.writer(fp); w.writerow(["Code", "Date", "Info"])
            for c in sorted(cache):
                w.writerow([c, cache[c]["date"], json.dumps(cache[c]["info"], ensure_ascii=False)])
    ok = fail = 0
    for i, c in enumerate(todo, 1):
        info = fetch_spec(c)
        if info: cache[c] = {"date": today, "info": info}; ok += 1
        else: fail += 1
        if i % 25 == 0:
            save(); log(f"{i}/{len(todo)} (성공 {ok}, 실패 {fail}) 중간 저장")
        time.sleep(FETCH_GAP)
    save()
    log(f"끝: 성공 {ok}, 실패 {fail} → {out_path} (이 파일을 보내 주세요)")
    if _driver is not None:
        try: _driver.quit()
        except Exception: pass
    return 0


if __name__ == "__main__":
    sys.exit(fetch_main() if "--fetch" in sys.argv else main())
