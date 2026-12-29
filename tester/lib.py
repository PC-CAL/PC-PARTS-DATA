"""웹 자동 테스터 공통 부분: 실제 웹 화면을 크롬으로 열고, 견적을 넣고, 화면에 나온 것을 읽음"""
import asyncio, hashlib, json, os, re, sys
from playwright.async_api import async_playwright

SITE = 'https://pc-cal.github.io/PC-PARTS-DATA/'
SIZES = {'PC': (1240, 1000, False), '폰': (360, 780, True)}

# 화면에 보이는 부품 줄을 통째로 읽음
JS_ROWS = r"""()=>{const r=document.querySelector('#pcc-host').shadowRoot;const opt=s=>s?s.options[s.selectedIndex].text:null;
return [...r.querySelectorAll('.part')].filter(x=>x.offsetWidth&&x.querySelector('.top .cat')).map(p=>{const q=t=>[...p.querySelectorAll('select')].find(s=>(s.title||'').startsWith(t));const cap=q('용량')||q('옵션')||null;
const cnt=[...p.querySelectorAll('select')].find(s=>/개수|세트 수/.test(s.title||''));
return {cat:(p.querySelector('.top .cat')||{}).textContent||'',name:opt(p.querySelector('select.cand'))||(p.querySelector('.cand')||{}).textContent||'',cap:opt(cap),caps:cap?[...cap.options].map(o=>o.text):[],cnt:opt(cnt),cnts:cnt?[...cnt.options].map(o=>o.text):[],price:(p.querySelector('.pr')||{}).textContent||'',check:/확인 필요/.test(p.innerText),text:p.innerText.replace(/\s+/g,' ')}})}"""
JS_ALL = r"""()=>document.querySelector('#pcc-host').shadowRoot.querySelector('.panel,.body').innerText"""
JS_WIDE = r"""()=>{const r=document.querySelector('#pcc-host').shadowRoot;return [...r.querySelectorAll('.part,.part select,.sum,.verdict')].filter(x=>x.offsetWidth&&x.getBoundingClientRect().right>innerWidth+1).length}"""
JS_SCORE = r"""()=>{const r=document.querySelector('#pcc-host').shadowRoot;const g=[...r.querySelectorAll('.sgrid2')].find(x=>x.offsetWidth);const v=[...r.querySelectorAll('.verdict .vt b')].find(x=>x.offsetWidth);
const n=g?[...g.querySelectorAll('.sv b')].map(x=>x.textContent):[];return {perf:n[0]||null,rec:n[1]||null,label:g?g.innerText.split('\n')[0]:null,verdict:v?v.textContent:null,title:(r.querySelector('.appname')||{}).textContent||''}}"""


class Page:
    """한 화면 크기에서 연 계산기"""
    def __init__(self, base, local=''): self.base, self.local = base, local

    async def open(self, pw, size, router=None, url=None):
        w, h, mob = SIZES[size]; self.size = size
        kw = {'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {'channel': 'chrome'}
        self.b = await pw.chromium.launch(args=['--no-sandbox'], **kw)
        self.ctx = await self.b.new_context(viewport={'width': w, 'height': h}, is_mobile=mob, has_touch=mob, locale='ko-KR', timezone_id='Asia/Seoul')
        self.pg = await self.ctx.new_page(); self.pg.set_default_timeout(15000); self.err = []
        self.pg.on('pageerror', lambda e: self.err.append(str(e)[:200]))
        if router: await self.ctx.route('**/*', router)
        await self.pg.goto(url or self.base); await self.ready(); return self

    async def ready(self):
        await self.pg.wait_for_selector('#pcc-host', state='attached', timeout=60000)
        await self.pg.locator('button:visible, textarea:visible').first.wait_for(timeout=60000)
        await self.pg.wait_for_timeout(3000)
        for _ in range(4):      # 패치노트 창 닫기
            m = self.pg.locator('.notes-modal')
            if not await m.count(): break
            k = m.first.locator('button', has_text='확인')
            await (k.first if await k.count() else m.first.locator('.x').first).click(); await self.pg.wait_for_timeout(300)

    async def calc(self, text):
        ta = self.pg.locator('textarea').first
        if not await ta.is_visible(): await self.pg.locator('button:visible', has_text='다시 입력').first.click(); await self.pg.wait_for_timeout(400)
        await ta.fill(text)
        await self.pg.locator('button', has_text='부품 찾기').first.click(); await self.pg.wait_for_timeout(1200)

    async def tab(self, name): await self.pg.locator('.tabs button', has_text=name).first.click(); await self.pg.wait_for_timeout(600)
    async def rows(self): return await self.pg.evaluate(JS_ROWS)
    async def text(self): return re.sub(r'[ \t\u00a0]+', ' ', await self.pg.evaluate(JS_ALL))
    async def score(self): return await self.pg.evaluate(JS_SCORE)
    async def wide(self): return await self.pg.evaluate(JS_WIDE)

    async def pick(self, cat, title, want, nth=0):
        """부품 줄의 선택 칸에서 글이 want로 시작하는 것을 고름"""
        p = self.pg.locator('.part:visible').filter(has=self.pg.locator('.cat', has_text=re.compile('^' + re.escape(cat) + '$'))).nth(nth)
        s = p.locator(f'select[title^="{title}"]').first
        i = await s.evaluate("(s,w)=>[...s.options].findIndex(o=>o.text.startsWith(w))", want)
        if i < 0: raise AssertionError(f'{cat} 선택 칸에 {want} 없음')
        await s.select_option(index=i); await self.pg.wait_for_timeout(700)

    async def remove(self, cat, nth=0):
        p = self.pg.locator('.part:visible').filter(has=self.pg.locator('.cat', has_text=re.compile('^' + re.escape(cat) + '$'))).nth(nth)
        await p.locator('.top .x').click(); await self.pg.wait_for_timeout(700)

    async def detail(self, cat, nth=0):
        """'상세'를 누르고 나온 화면 글"""
        p = self.pg.locator('.part:visible').filter(has=self.pg.locator('.cat', has_text=re.compile('^' + re.escape(cat) + '$'))).nth(nth)
        await p.locator('button.info', has_text='상세').first.click(); await self.pg.wait_for_timeout(1500)
        return await self.pg.evaluate("()=>{const r=document.querySelector('#pcc-host').shadowRoot;return [...r.querySelectorAll('table.prices')].filter(x=>x.offsetWidth).map(x=>x.innerText.replace(/\\s+/g,' ')).join(' | ')}"), await self.text()

    async def setting(self, name):
        """설정 창에서 단추 하나를 누르고 닫음"""
        s = self.pg.locator('header button:visible', has_text='설정')
        if not await s.count(): await self.pg.locator('header button:visible').last.click(); await self.pg.wait_for_timeout(300)
        await self.pg.locator('button:visible', has_text='설정').first.click(); await self.pg.wait_for_timeout(300)
        await self.pg.locator('.notes-modal .seg button', has_text=name).first.click(); await self.pg.wait_for_timeout(300)
        await self.pg.locator('.notes-modal .btn', has_text='확인').click(); await self.pg.wait_for_timeout(500)

    async def body(self, route):
        """서버가 주는 원래 답 (작업 환경에서는 저장소 파일)"""
        if self.local: return open(os.path.join(self.local, route.request.url.split('PC-PARTS-DATA/')[1].split('?')[0]), encoding='utf8').read()
        return (await (await route.fetch()).body()).decode()

    async def close(self): await self.b.close()
