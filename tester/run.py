"""완본체 부품 계산기 웹 자동 테스터
  python3 tester/run.py                     웹 베타 전체 (PC·폰)
  python3 tester/run.py --target live       정식 웹
  python3 tester/run.py --only A11,A12 --size PC
결과: result/result.json, 어긋난 화면은 result/*.png"""
import argparse, asyncio, datetime, hashlib, os, sys, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
from cases import CASES, SINCE
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
ap = argparse.ArgumentParser(); ap.add_argument('--target', default='beta', choices=['beta', 'live']); ap.add_argument('--only', default=''); ap.add_argument('--size', default=''); ap.add_argument('--out', default='result'); ap.add_argument('--local', default=''); ap.add_argument('--jobs', type=int, default=3)
A = ap.parse_args(); os.makedirs(A.out, exist_ok=True)
URL = SITE + ('app/beta/?frame=1&mode=web' if A.target == 'beta' else 'app/'); FILE = 'script/beta/pc-parts-calculator.beta.user.js' if A.target == 'beta' else 'script/pc-parts-calculator.user.js'
TXT = open(HERE + '/quotes.txt', encoding='utf-8-sig', newline='').read().replace('\r\n', '\n')
def quote(n): return TXT[TXT.index(f'[{n} '):].split('-' * 48 + '\n')[1].split('\n====')[0].split('\n####')[0].strip()

def wait_deploy():
    """저장소의 파일과 웹에 올라간 파일이 같아질 때까지 기다림 (웹 반영에 1~3분 걸림)"""
    want = hashlib.sha256(open(os.path.join(ROOT, FILE), 'rb').read()).hexdigest()
    for i in range(40):
        try: got = hashlib.sha256(urllib.request.urlopen(f'{SITE}{FILE}?t={time.time()}', timeout=30).read()).hexdigest()
        except Exception as e: got = str(e)
        if got == want: print(f'웹 반영 확인 ({i * 15}초)'); return True
        time.sleep(15)
    print('경고: 10분이 지나도 웹 파일이 저장소와 다름'); return False

async def main():
    router = None
    if A.local: sys.path.insert(0, A.local); import harness; harness.CORE = ROOT + '/share/core.js'; router = harness.route
    same = True if A.local else wait_deploy(); ver = re.search(r'@version\s+(\S+)', open(os.path.join(ROOT, FILE), encoding='utf8').read())[1]
    num = lambda v: [int(x) for x in v.split('.')]; todo = [n for n in CASES if (not A.only or n in A.only.split(',')) and (n not in SINCE or num(ver) >= num(SINCE[n]))]; res = []; sem = asyncio.Semaphore(A.jobs)
    async with async_playwright() as pw:
        async def one(n, size):
            async with sem:
                out = []; P = Page(URL, ROOT if A.local else ''); c = lambda name, ok, got='': out.append({'name': name, 'ok': bool(ok), 'got': '' if ok and got == '' else str(got)[:200]})
                try:
                    await P.open(pw, size, router); await CASES[n](P, c, quote)
                    if n != 'A3' and n != 'A4': c('화면 밖으로 넘친 칸 없음', not await P.wide(), await P.wide())
                except Exception as e: c('끝까지 실행', False, type(e).__name__ + ': ' + str(e).split('\n')[0][:160])
                c('화면 오류 없음', not P.err, P.err); bad = [x for x in out if not x['ok']]
                if bad:
                    try: await P.pg.screenshot(path=f'{A.out}/{n}_{size}.png', full_page=False)
                    except Exception: pass
                try: await P.close()
                except Exception: pass
                res.append({'case': n, 'size': size, 'title': CASES[n].__doc__, 'checks': out}); print(('통과' if not bad else '어긋남'), n, size, f'{len(out) - len(bad)}/{len(out)}', flush=True)
        await asyncio.gather(*[one(n, s) for s in SIZES if not A.size or s == A.size for n in todo])
    order = list(CASES); res.sort(key=lambda r: (order.index(r['case']), r['size'])); bad = [(r, x) for r in res for x in r['checks'] if not x['ok']]; tot = sum(len(r['checks']) for r in res)
    json.dump({'target': A.target, 'version': ver, 'deployed': same, 'time': datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))).strftime('%Y-%m-%d %H:%M'), 'results': res}, open(A.out + '/result.json', 'w'), ensure_ascii=False, indent=1)
    L = [f'## {"웹 베타" if A.target == "beta" else "정식 웹"} {ver}: 확인 {tot}개 중 {tot - len(bad)}개 통과, {len(bad)}개 어긋남']
    for r in res: L.append(f'- {"✅" if all(x["ok"] for x in r["checks"]) else "❌"} {r["case"]} {r["title"]} ({r["size"]})' + ''.join(f'\n  - 어긋남: {x["name"]} — 나온 값: {x["got"]}' for x in r['checks'] if not x['ok']))
    print('\n'.join(L))
    if os.environ.get('GITHUB_STEP_SUMMARY'): open(os.environ['GITHUB_STEP_SUMMARY'], 'a').write('\n'.join(L) + '\n')
asyncio.run(main())
