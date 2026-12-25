# -*- coding: utf-8 -*-
"""
GitHub Actions(리눅스 클라우드)에서 다나와 크롤러를 돌리는 실행 파일

- danawa_crawler_core.py 는 고치지 않고, 브라우저 부분만 리눅스용 헤드리스 크롬으로 바꿔 끼움
- 결과: crawler/crawl_data/<카테고리>.csv (성공한 카테고리만 생김)
- 요약: crawler/crawl_summary.txt (워크플로가 시트 가져오기 기록에 같이 보냄)
- 상품 코드: crawler/crawl_data/codes/<카테고리>.json (CSV 줄마다 다나와 상품 코드, 가격 추이 기록용)
  CSV 양식은 그대로 둠 (시트 가져오기에 영향 없음)
"""
import json
import re
import os
import sys
import time
import traceback
from pathlib import Path

MAX_OLD_LAYOUT = 30   # 구 화면이 이만큼 연속으로 나오면 그 카테고리는 실패 처리 (원래 코드는 무한 반복)

BASE = Path(__file__).resolve().parent
os.chdir(BASE)
sys.path.insert(0, str(BASE))


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


NETLOG = bool(os.environ.get("CATEGORIES", "").strip())   # 일부만 돌릴 때만 요청 기록을 남김


def print_netlog(browser, name):
    # 공개 기록에 남으므로 주소는 호스트·경로까지만, 접속 IP·쿠키·쿼리는 찍지 않음
    if browser is None:
        return
    req = {}
    for row in browser.get_log("performance"):
        m = json.loads(row["message"])["message"]
        q, kind = m.get("params", {}), m.get("method")
        i = q.get("requestId")
        if kind == "Network.requestWillBeSent" and q.get("type") in ("XHR", "Fetch"):
            u = q["request"]["url"].split("?")[0]
            if "danawa" in u.split("/")[2]:
                req[i] = {"m": q["request"]["method"], "u": u, "t": q["timestamp"], "r": "응답 없음", "id": i,
                          "post": q["request"].get("postData", "")}
        elif i in req and kind == "Network.responseReceived":
            req[i]["r"] = f"{q['response']['status']} ({q['timestamp'] - req[i]['t']:.1f}초)"
        elif i in req and kind == "Network.loadingFailed":
            req[i]["r"] += f" / 실패 {q.get('errorText')} ({q['timestamp'] - req[i]['t']:.1f}초)"
    print(f"[요청 기록] {name}: 다나와 요청 {len(req)}건")
    for v in list(req.values())[-12:]:
        print(f"[요청 기록]   {v['m']} {v['u'][:110]} → {v['r']}")
    # 목록 응답(마지막 2건)의 크기와 오류 표시, 다나와 페이지가 스스로 보고한 오류의 종류·문구만
    for v in [v for v in req.values() if v["m"] == "POST" and v["u"].endswith("/list/")][-2:]:
        try:
            t = browser.execute_cdp_cmd("Network.getResponseBody", {"requestId": v["id"]}).get("body", "")
            err = re.findall(r'(?m)^\w+:E\{.{0,200}', t)
            print(f"[요청 기록]   목록 응답 {len(t)}자, 상품 코드 {len(set(re.findall(r'productCode[^0-9]{1,6}([0-9]{5,})', t)))}개, 앞부분={t[:160]!r}, 오류={err[:2]}")
        except Exception as e:
            print(f"[요청 기록]   목록 응답 읽기 실패: {type(e).__name__}")
    for v in [v for v in req.values() if "sentry" in v["u"]][-3:]:
        t = v["post"]
        if not t:
            try:
                t = browser.execute_cdp_cmd("Network.getRequestPostData", {"requestId": v["id"]}).get("postData", "")
            except Exception:
                pass
        for ty, val in re.findall(r'"type":"(\w*(?:Error|Exception)\w*)","value":"((?:[^"\\]|\\.){0,240})', t)[:3]:
            print(f"[요청 기록]   페이지 오류: {ty}: {val}")


def patch_core(core):
    from selenium import webdriver

    core.PAUSE_ON_ERROR = False
    core.NEW_LAYOUT_MAX_REOPEN = MAX_OLD_LAYOUT

    def create_browser(self):
        opt = webdriver.ChromeOptions()
        opt.page_load_strategy = "eager"
        for a in ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
                  "--window-size=1920,1080", "--lang=ko-KR", "--log-level=3", "--incognito"]:
            opt.add_argument(a)
        opt.add_experimental_option("prefs", {"intl.accept_languages": "ko-KR,ko"})
        opt.add_experimental_option("excludeSwitches", ["enable-logging"])
        if NETLOG:
            opt.set_capability("goog:loggingPrefs", {"performance": "ALL"})
        browser = webdriver.Chrome(options=opt)   # 셀레니움이 크롬 버전에 맞는 드라이버를 알아서 씀
        try:
            # 헤드리스 표시(HeadlessChrome)를 지우고 한국 시간대로 접속
            ua = browser.execute_script("return navigator.userAgent").replace("HeadlessChrome", "Chrome")
            browser.execute_cdp_cmd("Network.setUserAgentOverride", {"userAgent": ua, "acceptLanguage": "ko-KR,ko"})
            browser.execute_cdp_cmd("Emulation.setTimezoneOverride", {"timezoneId": "Asia/Seoul"})
        except Exception as e:
            log(f"브라우저 설정 일부 실패(무시): {e}")
        browser.implicitly_wait(core.IMPLICIT_WAIT)
        browser.set_page_load_timeout(core.PAGE_LOAD_TIMEOUT)
        return browser

    core.DanawaCrawler.CreateBrowser = create_browser

    # 일부 카테고리만 직접 돌릴 때: 오류가 나면 목록 요청에 다나와가 뭐라고 답했는지(응답 코드·걸린 시간) 기록
    if NETLOG:
        orig_diag = core.DanawaCrawler.SaveDiagnostics

        def save_diag(self, browser, name, stage, error):
            try:
                print_netlog(browser, name)
            except Exception as e:
                print(f"[요청 기록] 읽기 실패: {type(e).__name__}")
            return orig_diag(self, browser, name, stage, error)

        core.DanawaCrawler.SaveDiagnostics = save_diag

        # 진단: 90개 보기가 안 되면 같은 화면에서 60개·30개 보기가 되는지 확인
        orig_set = core.DanawaCrawler.SetPageSizeTo90

        def set_size(self, browser):
            try:
                return orig_set(self, browser)
            except Exception:
                try:
                    print_netlog(browser, "90개 보기")
                except Exception as e:
                    print(f"[요청 기록] 읽기 실패: {type(e).__name__}")
                for n in (60, 30):
                    try:
                        before = tuple(self._State(browser)["codes"])
                        core.Select(browser.find_element(core.By.CSS_SELECTOR, core.NEW_SIZE_CSS)).select_by_value(str(n))
                        time.sleep(6)
                        st = self._State(browser)
                        print(f"[보기 시험] {n}개: 설정={st['size']} 상품={st['count']} 바뀜={tuple(st['codes']) != before}")
                    except Exception as e:
                        print(f"[보기 시험] {n}개: {type(e).__name__}")
                raise

        core.DanawaCrawler.SetPageSizeTo90 = set_size

    # 시스템팬(Fan): 케이스·쿨러처럼 이름 + 옵션(1개입·3팩·색상) + 가격으로 저장 → fan_prices.py가 제품별로 묶어 FanPrice.csv
    orig_color = core.DanawaCrawler.IsColorCategory
    orig_cols = core.DanawaCrawler.GetCategoryColumns
    core.DanawaCrawler.IsColorCategory = lambda self, n: str(n).strip().upper() == "FAN" or orig_color(self, n)
    core.DanawaCrawler.GetCategoryColumns = lambda self, n: ["Name", "Option", "Price"] if str(n).strip().upper() == "FAN" else orig_cols(self, n)

    # 가격 추이용: CSV에 쓴 줄마다 다나와 상품 코드(pcode)를 따로 모아 둠
    orig_extract = core.DanawaCrawler.ExtractProductRows
    orig_write = core.DanawaCrawler.WriteStructuredRows

    def extract(self, browser, product, category_name):
        pid, rows = orig_extract(self, browser, product, category_name)
        code = re.sub(r"\D", "", str(pid or ""))
        for r in rows:
            r["_code"] = code
        return pid, rows

    def write(self, writer, category_name, rows):
        n = 0
        bucket = self._codes.setdefault(category_name, [])
        for r in rows:
            w = orig_write(self, writer, category_name, [r])
            if w:
                bucket.append({k: str(r.get(k, "")).strip() for k in ("Name", "Capacity", "Option", "Kit")} | {"Code": r.get("_code", "")})
            n += w
        return n

    core.DanawaCrawler.ExtractProductRows = extract
    core.DanawaCrawler.WriteStructuredRows = write


def save_codes(crawler, name):
    rows = crawler._codes.get(name, [])
    seen, out = set(), []
    for r in reversed(rows):   # 다시 시도한 경우 마지막 것만
        k = (r["Name"], r["Capacity"], r["Option"], r["Kit"])
        if k in seen:
            continue
        seen.add(k); out.append(r)
    folder = BASE / "crawl_data" / "codes"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{crawler.SanitizeFilename(name)}.json").write_text(json.dumps(out[::-1], ensure_ascii=False), encoding="utf-8")


BLOCKED_EXIT = 42   # 다나와(Akamai)가 이 러너 IP를 막음 → 워크플로가 새 실행(새 러너·새 IP)으로 다시 시도


def runner_info():
    # 러너가 어느 클라우드인지 (12/13: AWS 러너만 통과, Azure 러너는 전부 Access Denied)
    try:
        v = Path("/sys/class/dmi/id/sys_vendor").read_text().strip()
    except Exception:
        v = "?"
    return "AWS" if "Amazon" in v else "Azure" if "Microsoft" in v else v


def blocked(crawler, url):
    # 첫 카테고리 페이지를 한 번만 열어 차단인지 확인 (차단이면 기존처럼 카테고리마다 3번씩 재시도하지 않고 바로 종료)
    b = None
    try:
        b = crawler.CreateBrowser()
        b.set_page_load_timeout(40)
        try:
            b.get(url)
        except Exception as e:
            log(f"차단 확인: 페이지 열기 오류(무시하고 진행): {type(e).__name__}")
        for _ in range(16):
            t = (b.title or "") + " " + (b.execute_script("return document.body ? document.body.innerText.slice(0, 200) : ''") or "")
            if "Access Denied" in t or "permission to access" in t:
                return True
            if "다나와" in t or "danawa" in t.lower():
                return False
            time.sleep(1)
        return False   # 판단이 안 되면 원래대로 진행
    except Exception as e:
        log(f"차단 확인 실패(무시하고 진행): {e}")
        return False
    finally:
        try:
            b and b.quit()
        except Exception:
            pass


def main():
    import danawa_crawler_core as core
    patch_core(core)
    crawler = core.DanawaCrawler()
    crawler._codes = {}
    only = [x for x in os.environ.get("CATEGORIES", "").split(",") if x.strip()]
    if only:
        crawler.FilterCategories(only)
    probe_only = "--probe" in sys.argv           # 차단 확인만 하고 끝 (0 = 통과, 42 = 차단)
    if probe_only and not crawler.crawlingCategory:
        return 0
    if crawler.crawlingCategory and os.environ.get("SKIP_PROBE") != "1":
        t = time.time()
        if blocked(crawler, crawler.crawlingCategory[0][core.STR_URL]):
            msg = f"차단(Access Denied) · 러너 {runner_info()} · 시도 {os.environ.get('ATTEMPT', '1')}"
            (BASE / "crawl_summary.txt").write_text(msg, encoding="utf-8")
            log(f"✘ {msg} → 바로 종료 ({time.time() - t:.0f}초)")
            return BLOCKED_EXIT
        log(f"차단 확인 통과 · 러너 {runner_info()} ({time.time() - t:.0f}초)")
    if probe_only:
        return 0
    results = {}
    for cat in crawler.crawlingCategory:
        name = cat[core.STR_NAME]
        t = time.time()
        crawler._codes[name] = []
        log(f"▶ {name} 시작")
        try:
            ok = bool(crawler.CrawlingCategory(cat))
        except Exception:
            traceback.print_exc(); ok = False
        results[name] = ok
        if ok:
            try:
                save_codes(crawler, name)
            except Exception:
                traceback.print_exc()   # 코드 저장 실패는 크롤링 결과에 영향 없음
        log(f"{'✔' if ok else '✘'} {name} {'완료' if ok else '실패'} ({(time.time() - t) / 60:.1f}분)")
    done = [n for n, ok in results.items() if ok]
    failed = [n for n, ok in results.items() if not ok]
    summary = f"성공 {len(done)}/{len(results)}" + (f", 실패: {', '.join(failed)} (이전 CSV 유지)" if failed else "")
    (BASE / "crawl_summary.txt").write_text(summary, encoding="utf-8")
    log("결과 · " + summary)
    return 0 if done else 1


if __name__ == "__main__":
    sys.exit(main())
