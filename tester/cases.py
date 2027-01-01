"""견적별 정답표. 번호는 quotes.txt(테스트 견적 모음)와 같음. 정답은 그 파일의 '확인할 곳'을 옮긴 것"""
import json, re
from lib import SITE

CASES = {}
SINCE = {'A14': '1.8.0.1', 'A15': '1.8.0.1', 'A16': '1.8.0.1', 'A17': '1.8.0.2', 'A20': '1.8.2', 'A21': '1.8.2'}   # 정식에 아직 없는 기능의 견적: {'A14': '1.8.0.1'} — 그보다 낮은 버전에서는 건너뜀
def case(n):
    def deco(f): CASES[n] = f; return f
    return deco

def by(rows, cat): return [r for r in rows if r['cat'] == cat]
def checks(t): i = t.rfind('호환성 검사\n'); j = t.find('부품 합계', i); return t[i:j if j > 0 else None]
won = lambda s: bool(re.search(r'\d,\d{3}원', s))


@case('A1')
async def a1(P, c, q):
    """오래 켜 둔 웹: 새 가격·새 버전 (서버 답만 '새것'으로 바꿔서 흉내)"""
    await P.calc(q('B1')); before = await P.rows(); old = [r['price'] for r in before if r['cat'] == 'CPU'][0]; new = '539,990'
    hit = {}
    async def ver(r):
        j = json.loads(await P.body(r)); j['hash'] = 'test' + '0' * 36; await r.fulfill(json=j, headers={'Access-Control-Allow-Origin': '*'})
    async def dat(r):
        t = await P.body(r); k = old.replace('원', '')
        n1 = t.count(k); t = t.replace(k, new).replace(k.replace(',', ''), new.replace(',', '')); t = re.sub(r'(가격 갱신 일자: )\d+년 \d+월 \d+일 \d+:\d+', r'\g<1>2027년 1월 2일 08:10', t); hit['n'] = n1
        await r.fulfill(body=t, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'})
    async def lat(r): await r.fulfill(json={'version': '9.9.9', 'beta': '9.9.9.9'}, headers={'Access-Control-Allow-Origin': '*'})
    await P.ctx.route('**/version.json*', ver); await P.ctx.route('**/data.json*', dat); await P.ctx.route('**/script/latest.json*', lat)
    await P.pg.evaluate("()=>{document.querySelector('#pcc-host').shadowRoot.activeElement?.blur();const o=Date.now.bind(Date);Date.now=()=>o()+11*60000;window.dispatchEvent(new Event('focus'))}")
    t = ''
    for _ in range(30):
        await P.pg.wait_for_timeout(500); t = await P.text()
        if '새 가격을 받았습니다' in t or '08:10' in t: break
    whole = await P.pg.evaluate("()=>document.querySelector('#pcc-host').shadowRoot.textContent")
    after = await P.rows()
    c('새 가격을 받았다는 알림', '새 가격을 받았습니다 (1/2 08:10' in whole)
    c('CPU 가격이 새 가격으로 바뀜', by(after, 'CPU')[0]['price'] == new + '원', by(after, 'CPU')[0]['price'])
    c('견적은 그대로', [r['name'] for r in after] == [r['name'] for r in before])
    c('새 버전 안내 띠', '새 버전(9.9.9' in whole)
    b = P.pg.locator('button:visible', has_text=re.compile('^새로고침$'))
    if await b.count():
        await b.first.click(); await P.pg.wait_for_timeout(1500); await P.ready()
        c("'새로고침'을 눌러도 견적이 남음", [r['name'] for r in await P.rows()] == [r['name'] for r in before])
    else: c("'새로고침' 단추", False, '단추 없음')


@case('A2')
async def a2(P, c, q):
    """SSD 개수 제한 없음"""
    await P.calc(q('A2')); s = by(await P.rows(), 'SSD')
    c('둘째 SSD 6개', s[1]['cnt'] == '6개', s[1]['cnt']); c('개수 목록 10개까지', s[1]['cnts'][-1] == '10개', s[1]['cnts'][-1])
    c("'동급 최저가: 담은 제품'", '동급 최저가: 담은 제품' in s[1]['text'])
    c('M.2 확장 카드 안내', '나머지 5개는 PCIe M.2 확장 카드가 따로 있어야 장착할 수 있습니다' in await P.text())
    box = "()=>[...document.querySelector('#pcc-host').shadowRoot.querySelectorAll('.part')].filter(x=>x.offsetWidth&&/^SSD/.test(x.innerText)).map(p=>[Math.round(p.getBoundingClientRect().height),...[...p.querySelectorAll('select')].slice(1).map(s=>Math.round(s.getBoundingClientRect().left))])"
    b = await P.pg.evaluate(box); names = [r['name'] for r in s]
    await P.pg.locator('.part:visible', has_text='GM9000').last.locator('button', has_text=re.compile('^주$')).click(); await P.pg.wait_for_timeout(700)
    a = await P.pg.evaluate(box); c('주·보조를 바꿔도 칸과 높이가 그대로', a == b, f'{b} → {a}')
    await P.pick('SSD', 'SSD 개수', '10개', 1); s = by(await P.rows(), 'SSD'); c('10개를 고르면 14개까지', s[1]['cnts'][-1] == '14개', s[1]['cnts'][-1])


@case('A3')
async def a3(P, c, q):
    """서로 다른 그래픽카드 2장 파워"""
    await P.calc(q('A3')); c('부품이 모두 잡힘', len(await P.rows()) == 8 and '찾지 못함:' not in await P.text(), len(await P.rows()))
    await P.tab('파워 계산'); t = await P.text()
    c('권장 1200W', re.search(r'권장\n1200W', t) is not None); c('RTX 5080 권장 + 보조 카드', 'RTX 5080 권장 + 보조 카드' in t)
    c('850W + 180W + 여유 20% → 1066W', all(x in t for x in ('(850W)', '(180W)', '여유 20%', '1066W')))
    await P.tab('계산기'); await P.remove('그래픽카드', 1); await P.tab('파워 계산'); t = await P.text()
    c('한 장을 빼면 NVIDIA 공식 권장 850W', 'NVIDIA 공식 권장' in t and re.search(r'권장\n850W', t) is not None)


@case('A4')
async def a4(P, c, q):
    """같은 그래픽카드 2장 파워"""
    await P.calc(q('A4')); await P.tab('파워 계산'); t = await P.text()
    c('권장 1200W', re.search(r'권장\n1200W', t) is not None); c('750W + 300W + 여유 20% → 1110W', all(x in t for x in ('(750W)', '(300W)', '여유 20%', '1110W')))


@case('A5')
async def a5(P, c, q):
    """성능 점수 계산 방식 (A6과 비교)"""
    g = {}
    for m in ('부품 평균', '게임 성능 비중'):
        await P.setting(m)
        for n in ('A5', 'A6'):
            await P.tab('계산기'); await P.calc(q(n)); g[m, n] = await P.score()
        c(f'{m}: 이름', g[m, 'A6']['title'] == ('전투력 계산기' if m[0] == '게' else '완본체 부품 계산기'), g[m, 'A6']['title'])
    f = lambda m, n: float(g[m, n]['perf'])
    c('부품 평균에서는 A6이 높음', f('부품 평균', 'A6') > f('부품 평균', 'A5'), f"A5 {f('부품 평균','A5')} / A6 {f('부품 평균','A6')}")
    c('게임 성능 비중에서는 A5가 높음', f('게임 성능 비중', 'A5') > f('게임 성능 비중', 'A6'), f"A5 {f('게임 성능 비중','A5')} / A6 {f('게임 성능 비중','A6')}")
    await P.calc(q('A6') + '\n시스템팬 : ARCTIC P12 Pro x3'); s = await P.score()
    c('시스템팬이 담김', len(by(await P.rows(), '시스템팬')) == 1)
    c('시스템팬을 더해도 점수·판정 그대로', all(s[k] == g['게임 성능 비중', 'A6'][k] for k in ('perf', 'rec', 'verdict')), f"{s['perf']}/{s['rec']}/{s['verdict']}")
    await P.setting('부품 평균'); c('되돌리면 원래 이름', (await P.score())['title'] == '완본체 부품 계산기')


@case('A7')
async def a7(P, c, q):
    """품절된 램 용량"""
    await P.calc(q('A7')); r = by(await P.rows(), 'RAM')[0]; g = [x.split(' ')[0] for x in r['caps']]
    c('목록에 32·64·96GB', {'32GB', '64GB', '96GB'} <= set(g), g); c('48GB 없음', '48GB' not in g)
    c('96GB 판매 정보 없음', r['cap'].startswith('96GB') and r['price'] == '판매 정보 없음', r['cap'] + ' / ' + r['price']); c('다른 용량의 최저가 안내 없음', '동일스펙 최저가: ' not in r['text'])
    await P.pick('RAM', '용량', '64GB ·'); r = by(await P.rows(), 'RAM')[0]; c('64GB는 가격과 최저가 안내가 나옴', won(r['price']) and '동일스펙 최저가: ' in r['text'], r['price'])
    d, _ = await P.detail('RAM'); c('상세 표에도 세 용량', all(x in d for x in ('32GB', '64GB', '96GB')) and '48GB (' not in d.replace('(48GB', ''), d[:60])


@case('A8')
async def a8(P, c, q):
    """가격이 전혀 없는 램"""
    await P.calc(q('A8')); r = by(await P.rows(), 'RAM')[0]
    c('48GB·192GB만', [x.split(' ')[0] for x in r['caps']] == ['48GB', '192GB'], r['caps']); c('둘 다 품절 표시', all('판매 정보 없음' in x or '품절, 마지막 ' in x for x in r['caps']), r['caps'])
    d, t = await P.detail('RAM'); c('상세에 나온 용량', re.search(r'나온 용량: 48GB, 192GB', t) is not None); c('용량별 마지막 가격 표', '마지막 가격' in d and won(d), d[:80])


@case('A9')
async def a9(P, c, q):
    """같은 용량, 다른 구성"""
    await P.calc(q('A9')); r = by(await P.rows(), 'RAM')[0]
    c("'64GB (16GB×4)'로 골라짐", r['cap'].startswith('64GB (16GB×4)'), r['cap']); c("'64GB'가 따로 있음", any(x.startswith('64GB ·') for x in r['caps']), r['caps'])
    d, _ = await P.detail('RAM'); c('상세에 두 구성이 따로', '64GB (32GB×2)' in d and '64GB (16GB×4)' in d)
    await P.pg.reload(); await P.ready(); await P.calc(q('A9')); await P.pick('RAM', '용량', '64GB ·'); r = by(await P.rows(), 'RAM')[0]; c('64GB는 가격과 최저가 안내가 나옴', won(r['price']) and '동일스펙 최저가: ' in r['text'], r['price'])


@case('A10')
async def a10(P, c, q):
    """4개 구성 램과 슬롯 2개 보드"""
    await P.calc(q('A10')); r = by(await P.rows(), 'RAM')[0]; c("'96GB (24GB×4)'", r['cap'].startswith('96GB (24GB×4)'), r['cap'])
    t = await P.text(); c('램 개수가 슬롯보다 많음', '램 개수가 슬롯보다 많음' in t and '슬롯 2개, 램 4개' in t)


def names(want):
    async def f(P, c, q, n):
        await P.calc(q(n)); rows = await P.rows()
        for cat, w in want.items(): g = [r['name'] for r in by(rows, cat)]; c(cat, any(w in x for x in g), ' / '.join(g) or '없음')
        return rows, await P.text()
    return f

@case('A11')
async def a11(P, c, q):
    """줄여 적은 이름 (AMD)"""
    rows, t = await names({'CPU': '9600X', '메인보드': 'ASUS PRIME B850M-A', 'RAM': 'Beast RGB 블랙 패키지', '그래픽카드': 'GIGABYTE 지포스 RTX 5070 GAMING OC D7 12GB', 'SSD': 'P41', '파워서플라이': 'MSI MAG A750GL 80PLUS', '케이스': '3RSYS T200 Quiet BTF', 'CPU쿨러': 'DEEPCOOL AG400'})(P, c, q, 'A11')
    c('부품 8개, 찾지 못함 없음', len(rows) == 8 and '찾지 못함:' not in t, len(rows))

@case('A12')
async def a12(P, c, q):
    """줄여 적은 이름 (인텔 DDR4)"""
    rows, t = await names({'CPU': '12400F', '메인보드': 'GIGABYTE H610M K D4', '그래픽카드': 'PALIT 지포스 RTX 5060 WHITE OC D7 8GB', 'SSD': '990 PRO', '파워서플라이': '풀체인지 600W', '케이스': 'darkFlash DS900 ARGB 강화유리'})(P, c, q, 'A12')
    c('찾지 못함 없음', '찾지 못함:' not in t)

@case('A13')
async def a13(P, c, q):
    """잡혀야 하는 줄과 잡히면 안 되는 줄"""
    rows, t = await names({'메인보드': 'ASUS PRIME B760M-A D4'})(P, c, q, 'A13')
    c('PALIT RTX 5070 OC는 담지 않음', len(rows) == 1 and '세부 모델명 미기재' in t, len(rows)); c('후보 3개', len(set(re.findall(r'PALIT 지포스 RTX 5070 [^\n]+', t))) == 3)

@case('A14')
async def a14(P, c, q):
    """라디에이터 팬 교체: 두께"""
    await P.calc(q('A14')); rows = await P.rows(); t = checks(await P.text())
    c('부품 5개', len(rows) == 5, len(rows)); c('기본 팬: 두께 문제 없음', '너무 두꺼움' not in t); c('기본 팬: 교체 안내 없음', '라디에이터 팬 교체' not in t)
    await P.pick('CPU쿨러', '라디에이터 팬', '라디 팬: 시스템팬으로 교체'); t = checks(await P.text())
    c('교체: 57mm로 너무 두꺼움', '360mm 수랭이 너무 두꺼움 (라디+팬 57mm)' in t); c('교체 안내', '라디에이터 팬 교체 (시스템팬 3개)' in t); c('화면 밖으로 넘친 칸 없음', await P.wide() == 0)
    await P.pg.reload(); await P.ready(); t = checks(await P.text())
    c('새로고침해도 남음', '360mm 수랭이 너무 두꺼움 (라디+팬 57mm)' in t)
    await P.pick('CPU쿨러', '라디에이터 팬', '라디 팬: 기본 팬'); c('되돌리면 문제 없음', '너무 두꺼움' not in checks(await P.text()))

@case('A15')
async def a15(P, c, q):
    """라디에이터 팬 교체: 팬 자리"""
    await P.calc(q('A15')); t = checks(await P.text()); c('기본 팬: 푸시풀 안내', '푸시풀(샌드위치)로 달아야' in t)
    await P.pick('CPU쿨러', '라디에이터 팬', '라디 팬: 시스템팬으로 교체'); t = checks(await P.text())
    c('교체: 푸시풀 안내 없음', '푸시풀(샌드위치)로 달아야' not in t); c('교체 안내', '라디에이터 팬 교체 (시스템팬 3개)' in t)
    await P.pick('CPU쿨러', '라디에이터 팬', '라디 팬: 교체, 기본 팬은 케이스에'); t = checks(await P.text())
    c('기본 팬도 사용: 1개 줄이라는 안내', '떼어 낸 기본 팬을 1개 줄여 달아도' in t); c('화면 밖으로 넘친 칸 없음', await P.wide() == 0)

@case('A16')
async def a16(P, c, q):
    """라디에이터 팬 교체 칸이 안 보여야 하는 견적"""
    await P.calc(q('A16')); rows = await P.rows(); c('부품 5개', len(rows) == 5, len(rows))
    c('라디 팬 칸 없음', await P.pg.locator('select[title="라디에이터 팬"]:visible').count() == 0); c('라디 위치 칸은 있음', await P.pg.locator('select[title="라디에이터 장착 위치"]:visible').count() == 1)

@case('A17')
async def a17(P, c, q):
    """품절된 램 용량의 마지막 가격"""
    await P.calc(q('A17')); await P.pg.wait_for_timeout(2500); r = by(await P.rows(), 'RAM')[0]
    c('동일스펙 계산 중: 아래 안내', re.search(r'담은 제품 64GB[^\n]*: 품절, 마지막 [\d,]+원 \((?:\d+년 )?\d+/\d+\)', r['text']) is not None, r['text'][-120:]); c('가격은 동일스펙 그대로', won(r['price']), r['price'])
    await P.pick('RAM', '가격 기준', '제품 최저가'); r = by(await P.rows(), 'RAM')[0]
    c('용량 목록에 마지막 가격', all(re.search(r' · 품절, 마지막 [\d,]+원 \((?:\d+년 )?\d+/\d+\)', x) for x in r['caps']), r['caps']); c('오른쪽 가격은 판매 정보 없음', r['price'] == '판매 정보 없음', r['price']); c('화면 밖으로 넘친 칸 없음', await P.wide() == 0)
    d, _ = await P.detail('RAM'); c('상세 표에도 마지막 가격', '품절 마지막 ' in d, d[:120])


@case('A20')
async def a20(P, c, q):
    """M.2와 USB4 공유 보드 찾기"""
    want = ['GIGABYTE X870 AORUS INFINITY', 'MSI MAG X870E 토마호크 WIFI7', 'ASUS ROG CROSSHAIR X870E DARK HERO']
    async def find(tag):
        await P.pg.reload(); await P.ready(); await P.tab('부품 검색')
        await P.pg.locator('button:visible', has_text=re.compile('^메인보드$')).first.click(); await P.pg.wait_for_timeout(500)
        await P.pg.locator('button:visible', has_text='+ 조건 추가').click(); await P.pg.wait_for_timeout(400)
        await P.pg.locator('button:visible', has_text=re.compile('^레인 공유 분류')).first.click(); await P.pg.wait_for_timeout(400)
        await P.pg.get_by_text(tag, exact=True).locator('visible=true').first.click(); await P.pg.wait_for_timeout(300)
        await P.pg.locator('button.fdone:visible').click(); await P.pg.wait_for_timeout(700); return await P.text()
    t = await find('M.2와 USB4 공유'); c("'M.2와 USB4 공유'에 세 보드가 나옴", all(w in t for w in want), [w for w in want if w not in t])
    t = await find('없음'); m = re.search(r'메인보드[^\n]*?(\d+)개', t); c("'없음'에는 안 나옴", bool(m) and not any(w in t for w in want), [w for w in want if w in t] or t[:120])


@case('A21')
async def a21(P, c, q):
    """이름에 X숫자가 든 부품의 개수"""
    await P.calc(q('A21')); rows = await P.rows(); g = by(rows, '그래픽카드'); r = by(rows, 'RAM')[0]; t = await P.text()
    c('그래픽카드 1장', len(g) == 1 and g[0]['cnt'] in ('1개', '', None), g[0]['cnt']); c('램 32GB 1세트', r['cap'].startswith('32GB') and r['cnt'] in ('1세트', '', None), [r['cap'], r['cnt']])
    c('X3 제품으로 잡힘', 'X3' in g[0]['name'], g[0]['name'])


@case('A22')
async def a22(P, c, q):
    """이름에 X숫자가 있고 개수도 적은 견적"""
    await P.calc(q('A22')); rows = await P.rows(); g = by(rows, '그래픽카드')[0]; r = by(rows, 'RAM')[0]
    c('그래픽카드 2장', g['cnt'] == '2개', g['cnt']); c("'256GB (64GB×4)'", r['cap'].startswith('256GB (64GB×4)'), r['cap']); c('가격이 나옴', won(r['price']), r['price'])


@case('A23')
async def a23(P, c, q):
    """램 16GB 1개: 점수와 싱글 채널 안내"""
    await P.calc(q('A23')); r = by(await P.rows(), 'RAM')[0]; s0 = await P.score(); t = await P.text()
    c("'성능 8 (16GB -1)'", '성능 8 (16GB -1)' in r['text'], r['text'][-80:]); c('싱글 채널 안내', '램 1개 (싱글 채널)' in t); c('화면 밖으로 넘친 칸 없음(1개)', await P.wide() == 0)
    await P.pick('RAM', '개수', '2개'); r = by(await P.rows(), 'RAM')[0]; s1 = await P.score(); t = await P.text()
    c("2개면 '성능 9'", '성능 9' in r['text'] and 'GB -1' not in r['text'], r['text'][-80:]); c('평균 성능이 오름', float(s1['perf']) > float(s0['perf']), [s0['perf'], s1['perf']]); c('안내가 없어짐', '램 1개 (싱글 채널)' not in t)


@case('A24')
async def a24(P, c, q):
    """램 64GB: 점수 +0.3"""
    await P.calc(q('A24')); r = by(await P.rows(), 'RAM')[0]; c("'성능 9.3 (64GB +0.3)'", '성능 9.3 (64GB +0.3)' in r['text'], r['text'][-80:])
    await P.pick('RAM', '용량', '32GB'); r = by(await P.rows(), 'RAM')[0]; c("32GB면 '성능 9'", '성능 9' in r['text'] and '+0.3' not in r['text'], r['text'][-80:])


@case('A25')
async def a25(P, c, q):
    """라이젠 8000번대 레인 제한 안내"""
    await P.calc(q('A25')); t = await P.text(); c('8500G는 x4', 'CPU 때문에 그래픽카드가 PCIe 4.0 x4로 작동' in t)
    await P.pg.reload(); await P.ready(); await P.calc(q('A25').replace('8500G', '8700F')); t = await P.text(); c('8700F는 x8', 'CPU 때문에 그래픽카드가 PCIe 4.0 x8로 작동' in t)
    await P.pg.reload(); await P.ready(); await P.calc(q('A25').replace('8500G', '7500F')); t = await P.text(); c('7500F는 안내 없음', 'CPU 때문에 그래픽카드가' not in t)


# ---------- 상시 점검 ----------
@case('B1')
async def b1(P, c, q):
    """정상 견적"""
    await P.calc(q('B1')); rows = await P.rows(); s = await P.score(); t = await P.text()
    c('부품 8개', len(rows) == 8, len(rows)); c('구성 변경 필요 없음', s['verdict'] == '구성 변경 필요 없음', s['verdict']); c('호환성 문제 없음', '문제를 찾지 못했습니다' in t)
    a = by(rows, 'SSD')[0]['price']; await P.pick('SSD', '가격 기준', '제품 최저가'); b = by(await P.rows(), 'SSD')[0]['price']; c('동급 → 제품 최저가로 바꾸면 금액이 바뀜', a != b and won(b), f'{a} → {b}')
    await P.pg.evaluate("()=>{window.__clip='';navigator.clipboard.writeText=async t=>{window.__clip=t}}")
    x = P.pg.locator('button:visible', has_text='링크 공유').last; await x.click(); await P.pg.wait_for_timeout(400); await P.pg.locator('button:visible', has_text='견적').last.click(); await P.pg.wait_for_timeout(1500)
    l = await P.pg.evaluate('()=>window.__clip'); m = re.search(r'https?://\S+', l or '')
    if not m: return c('링크 공유', False, '링크를 만들지 못함')
    g = await P.ctx.new_page(); er = []; g.on('pageerror', lambda e: er.append(str(e)[:100])); await g.goto(m[0]); await g.wait_for_timeout(5000); b = await g.evaluate('()=>document.body.innerText'); await g.close()
    lost = [r['name'] for r in rows if r['name'] not in b]; c('공유 링크를 열면 부품 8개가 그대로', not lost and not er, ' / '.join(lost + er))

@case('B2')
async def b2(P, c, q):
    """판매 페이지에서 복사한 글"""
    rows, t = await names({'CPU': '14700K', '메인보드': 'B760M', 'SSD': '990 PRO', '파워서플라이': 'ELITE GOLD 850', '케이스': 'DLX21', 'CPU쿨러': 'RC1400', '시스템팬': 'ARCTIC P12 Pro'})(P, c, q, 'B2')
    c('14700KF가 아님', 'KF' not in by(rows, 'CPU')[0]['name']); r = by(rows, 'RAM')[0]; c('램 32GB 1세트', r['cap'].startswith('32GB') and r['cnt'] == '1세트', f"{r['cap']} {r['cnt']}")
    f = by(rows, '시스템팬'); c('팬은 한 줄, 3개', len(f) == 1 and f[0]['cnt'] == '3개', [x['cnt'] for x in f]); c("케이블은 '찾지 못함'", ('찾지 못함:' in t and '스트리머' in t.split('찾지 못함:')[1][:200]) or '어떤 제품인지 정하지 못했습니다' in t)

@case('B3')
async def b3(P, c, q):
    """문제 많은 견적"""
    await P.calc(q('B3')); s = await P.score(); t = await P.text(); c('구성 변경 권장', s['verdict'] == '구성 변경 권장', s['verdict']); m = re.search(r'호환성 문제 (\d+)건, 주의 (\d+)건', t)
    c('문제 4건, 주의 3건', bool(m) and m.groups() == ('4', '3'), m and m[0]); c('0점 부품에 파워', re.search(r'0점 부품: [^\n]*파워', t) is not None)

@case('B4')
async def b4(P, c, q):
    """그래픽카드 2장 + SSD 2개"""
    await P.calc(q('B4')); s = await P.score(); t = await P.text(); r = await P.rows(); c('구성 변경 필요 없음', s['verdict'] == '구성 변경 필요 없음', s['verdict']); c('그래픽카드 2장·SSD 2개', len(by(r, '그래픽카드')) == 2 and len(by(r, 'SSD')) == 2)
    c('파워 1200W가 권장 이상', '담은 1200W (권장 이상)' in t); c('그래픽카드 2장 구성 (x8/x8)', '그래픽카드 2장 구성' in t and 'x8/x8' in t)

@case('B5')
async def b5(P, c, q):
    """팬 미포함 수랭"""
    x = q('B5'); await P.calc(x); t = await P.text(); f = by(await P.rows(), '시스템팬'); c('시스템팬 10개', bool(f) and f[0]['cnt'] == '10개', f and f[0]['cnt']); c('호환성 문제 없음', '문제를 찾지 못했습니다' in t)
    await P.calc('\n'.join(l for l in x.split('\n') if '시스템팬' not in l)); c("팬을 빼면 '팬 3개가 더 필요함'", '라디에이터에 달 팬 3개가 더 필요함' in await P.text())
    await P.calc(x.replace('리안리 HydroShift II OLED Curved 360Fanless', '리안리 GALAHAD II LCD 360').replace('x10', 'x9')); c('푸시풀 안내', '푸시풀' in await P.text())

@case('B6')
async def b6(P, c, q):
    """상단 유리 케이스"""
    await P.calc(q('B6')); g = await P.pg.evaluate("()=>[...document.querySelector('#pcc-host').shadowRoot.querySelectorAll('select[title=\"라디에이터 장착 위치\"]')].filter(x=>x.offsetWidth).flatMap(s=>[...s.options].map(o=>o.text))")
    c('측면 라디 흡기·배기를 고를 수 있음', any('측면' in x and '흡기' in x for x in g) and any('측면' in x and '배기' in x for x in g), g)

@case('B7')
async def b7(P, c, q):
    """BTF 전용 케이스 + 팬 헤더"""
    x = q('B7'); await P.calc(x); t = await P.text(); c('애즈락 AM5 + 라이젠 9000번대', '애즈락 AM5' in t); c('BTF 전용 케이스', '전용 케이스' in checks(t)); c('쿨러 가격', won(by(await P.rows(), 'CPU쿨러')[0]['price']))
    y = x.replace('ASRock A620AM-X', 'ASUS TUF Gaming B850-BTF WIFI W'); await P.calc(y); c('보드를 바꾸면 문제가 사라짐', '문제를 찾지 못했습니다' in await P.text())
    await P.calc(x.replace('P12 Pro PST x5', 'P12 Pro x5')); c("데이지체인 없는 팬이면 '팬 헤더 부족'", '팬 헤더 부족' in await P.text())

@case('B8')
async def b8(P, c, q):
    """빠진 부품 + 동봉 케이스"""
    await P.calc(q('B8')); t = await P.text(); s = await P.score(); r = await P.rows(); c('판정 보류', s['verdict'] == '판정 보류', s['verdict']); c('빠진 부품 RAM, 그래픽카드, SSD', '빠진 부품: RAM, 그래픽카드, SSD' in t)
    c('쿨러와 파워가 0원으로 담김', all(by(r, k) and by(r, k)[0]['price'].startswith('0원') for k in ('CPU쿨러', '파워서플라이')), [x['cat'] + ' ' + x['price'] for x in r]); c("없는 제품은 '찾지 못함'", '찾지 못함:' in t and 'zzqx' in t)

@case('B12')
async def b12(P, c, q):
    """보조 SSD + 전용 컨트롤러 팬"""
    await P.calc(q('B12')); t = await P.text(); s = await P.score(); c("'BIT-360 쿨러가 있어야 쓸 수 있는 팬'", 'BIT-360' in checks(t) and '있어야' in checks(t)); c('구성 변경 필요 없음', s['verdict'] == '구성 변경 필요 없음', s['verdict'])
    await P.pg.locator('.part:visible', has_text='삼성전자 990 M.2 NVMe 2TB').last.locator('button', has_text=re.compile('^주$')).click(); await P.pg.wait_for_timeout(700); m = await P.score()
    c('990을 주 SSD로 하면 점수와 판정이 내려감', float(m['perf']) < float(s['perf']) and m['verdict'] == '가격 보고 판단', f"{s['perf']} → {m['perf']}, {m['verdict']}")
    await P.pg.reload(); await P.ready(); c('새로고침해도 고른 주 SSD가 남음', (await P.score())['perf'] == m['perf'])
    await P.calc(q('B12').replace('SSD : 삼성전자 990 M.2 NVMe 2TB\n', '')); n = await P.score(); c('990을 빼도 점수·판정 그대로', (n['perf'], n['rec'], n['verdict']) == (s['perf'], s['rec'], s['verdict']), f"{n['perf']}/{n['rec']}")
