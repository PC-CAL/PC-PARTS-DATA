// ==UserScript==
// @name         완본체 부품 계산기 (베타)
// @namespace    https://github.com/PC-CAL/PC-PARTS-DATA/beta
// @version      1.8.5.1
// @updateURL    https://raw.githubusercontent.com/PC-CAL/PC-PARTS-DATA/main/script/beta/pc-parts-calculator.beta.user.js
// @downloadURL  https://raw.githubusercontent.com/PC-CAL/PC-PARTS-DATA/main/script/beta/pc-parts-calculator.beta.user.js
// @description  완본체 판매 페이지의 사양표를 OCR로 읽어 '완본체 부품리스트&계산기' 시트에서 부품 스펙과 다나와 최저가를 찾아 견적표로 만들어 줍니다.
// @license      MIT
// @match        *://*/*
// @noframes
// @require      https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.listValues
// @grant        GM.xmlHttpRequest
// @grant        GM.setClipboard
// @grant        GM.info
// @connect      pc-cal.github.io
// @connect      docs.google.com
// @connect      googleusercontent.com
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @connect      *
// @run-at       document-idle
// ==/UserScript==
// ※ 베타(시험판): 배포 전에 미리 써 보는 파일. 정식판은 script/pc-parts-calculator.user.js (그리즈포크·웹 버전은 정식판만 씀)

// ===== 웹 버전(pc-cal.github.io/PC-PARTS-DATA/app/): 이 파일을 그대로 불러와 실행 (1.1.25) =====
// 웹 페이지가 넣은 <script data-pcc-site-run>로 실행됐으면 웹 버전. 웹 페이지에 설치된 스크립트(탬퍼몽키 등)가 또 뜨면 그쪽은 물러남
const __pccSiteRun = !!(document.currentScript && document.currentScript.dataset && document.currentScript.dataset.pccSiteRun);
const __pccSitePage = document.documentElement.dataset.pccSite === '1';

// ===== 호환층: iOS Safari 'Userscripts' 앱처럼 GM.*(비동기)만 있는 환경에서도 동작 =====
// Tampermonkey·AdGuard처럼 GM_* 가 있으면 그대로 쓰고, 없으면 시작할 때 저장값을 한 번에 읽어 두고(메모리) 저장은 GM.setValue로 함
const __pccGM = (() => {
  const g = typeof GM !== 'undefined' ? GM : {};
  const old = {
    get: typeof GM_getValue === 'function' ? GM_getValue : null,
    set: typeof GM_setValue === 'function' ? GM_setValue : null,
    xhr: typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null,
    clip: typeof GM_setClipboard === 'function' ? GM_setClipboard : null,
    menu: typeof GM_registerMenuCommand === 'function' ? GM_registerMenuCommand : null,
    info: typeof GM_info !== 'undefined' ? GM_info : (g.info || undefined)
  };
  const KNOWN = ['pcc_theme', 'pcc_pics', 'pcc_imgs_v1', 'pcc_spec_full', 'pcc_export_mdesc', 'pcc_show_eval', 'pcc_off_sites', 'pcc_off_pages', 'pcc_export_guide', 'pcc_build_v1', 'pcc_cache_v1', 'pcc_partial_v1', 'pcc_saved_v1', 'pcc_partcmp_v1', 'pcc_show_fab', 'pcc_fab_pos', 'pcc_shortcut', 'pcc_notes_seen_v1', 'pcc_asm_default', 'pcc_export_eval', 'pcc_share_token_v1', 'pcc_notice_hidden_v1', 'pcc_share_last_v1'];
  const cache = {};
  const ls = { get: (k, d) => { try { const v = localStorage.getItem('pcc:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: (k, v) => { try { localStorage.setItem('pcc:' + k, JSON.stringify(v)); } catch (e) {} } };
  const ready = (async () => {
    if (old.get || typeof g.getValue !== 'function') return;
    let keys = [];
    try { keys = typeof g.listValues === 'function' ? await g.listValues() : []; } catch (e) {}
    keys = [...new Set([...(keys || []), ...KNOWN])];
    await Promise.all(keys.map(async k => { try { const v = await g.getValue(k); if (v !== undefined) cache[k] = v; } catch (e) {} }));
  })();
  const hasNew = typeof g.getValue === 'function';
  return {
    ready,
    getValue: old.get || ((k, d) => hasNew ? (k in cache ? cache[k] : d) : ls.get(k, d)),
    setValue: old.set || ((k, v) => { if (hasNew) { cache[k] = v; try { Promise.resolve(g.setValue(k, v)).catch(() => {}); } catch (e) {} } else ls.set(k, v); }),
    xhr: old.xhr || (typeof g.xmlHttpRequest === 'function' ? (d => g.xmlHttpRequest(d)) : (d => {   // 둘 다 없으면 fetch (같은 출처·CORS 허용 주소만)
      const o = { method: d.method || 'GET' };
      if (d.data != null) o.body = d.data;
      if (d.headers) o.headers = d.headers;
      fetch(d.url, o).then(async r => {
        const resp = d.responseType === 'blob' ? await r.blob() : await r.text();
        d.onload && d.onload({ status: r.status, response: resp, responseText: typeof resp === 'string' ? resp : '' });
      }).catch(e => d.onerror && d.onerror(e));
    })),
    clip: old.clip || (typeof g.setClipboard === 'function' ? ((t, type) => { try { Promise.resolve(g.setClipboard(t, type)).catch(() => {}); } catch (e) {} }) : ((t, type) => {
      // 1.1.29: 웹 버전 '표로 복사'는 HTML을 글자로 붙이지 않고 서식으로 복사 (안 되면 글자만)
      const plain = type && type.text != null ? String(type.text) : String(t).replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ');
      try {
        const html = type && /html/.test(type.type || type.mimetype || type);
        const cb = navigator.clipboard;
        if (html && cb && cb.write && typeof ClipboardItem === 'function') cb.write([new ClipboardItem({ 'text/html': new Blob([String(t)], { type: 'text/html' }), 'text/plain': new Blob([plain], { type: 'text/plain' }) })]).catch(() => cb.writeText(plain).catch(() => {}));
        else if (cb) Promise.resolve(cb.writeText(html ? plain : String(t))).catch(() => {});
      } catch (e) {}
    })),
    menu: old.menu,
    info: old.info
  };
})();

(async () => {
if (__pccSitePage && !__pccSiteRun) return;   // 웹 버전 페이지에서는 설치된 스크립트 대신 페이지가 불러온 최신본만 동작
await __pccGM.ready;
const GM_getValue = __pccGM.getValue, GM_setValue = __pccGM.setValue, GM_xmlhttpRequest = __pccGM.xhr,
  GM_setClipboard = __pccGM.clip, GM_registerMenuCommand = __pccGM.menu, GM_info = __pccGM.info;

// 1.2.0: 사이트별 끄기 — '이 사이트 전체 끄기'(기본 주소 단위, 하위 주소 포함)면 여기서 바로 멈춤(버튼·단축키·자동 동작 모두 없음)
//   다시 켜기: 스크립트 관리자 메뉴 '이 사이트에서 다시 켜기' 또는 다른 사이트 패널 설정의 '끈 사이트' 목록
if (!__pccSiteRun) {
  const offSites = GM_getValue('pcc_off_sites', []) || [];
  if (offSites.includes(location.hostname)) {
    if (typeof GM_registerMenuCommand === 'function') GM_registerMenuCommand('완본체 계산기: 이 사이트에서 다시 켜기', () => {
      GM_setValue('pcc_off_sites', (GM_getValue('pcc_off_sites', []) || []).filter(h => h !== location.hostname)); location.reload();
    });
    return;
  }
}

// ===== 핵심 로직: 데이터 읽기, 가격 연결, 검색 =====
const PCC = (() => {
  const SHEET_ID = '1BzS5KSx11k-oaLxc37x33lahjWviZfCqObnbBw54D0I';
  const SUMMARY_TAB = '확장 데이터';
  const FALLBACK_GIDS = {
    'CPU': '637254067', '메인보드': '120717471', 'RAM': '1508344536', '그래픽카드': '266339529',
    'SSD': '1124278766', '파워서플라이': '283513265', '케이스': '305915409', 'CPU쿨러': '383033569', '시스템팬': '1793205689',
    '확장 데이터': '1036540381'
  };
  // 부품 탭별 풀네임 열 위치(0부터), 별명 열은 그 다음 칸 — 1.1.34~: 머리글 '제품명'을 먼저 찾고, 없을 때만 이 값 사용
  const PARTS = [
    { cat: 'CPU', nameCol: 1 },
    { cat: '메인보드', nameCol: 3 },
    { cat: 'RAM', nameCol: 2 },
    { cat: '그래픽카드', nameCol: 3 },
    { cat: 'SSD', nameCol: 1 },
    { cat: '파워서플라이', nameCol: 2 },
    { cat: '케이스', nameCol: 1 },
    { cat: 'CPU쿨러', nameCol: 1 },
    { cat: '시스템팬', nameCol: 1 }   // 1.1.6~: 크롤러가 스펙·점수·가격 옵션까지 만든 표 (탭이 아직 없으면 건너뜀)
  ];

  function parseCsv(text) {
    text = String(text || '').replace(/^\uFEFF/, '');   // 1.1.30: 맨 앞 BOM이 첫 칸 이름에 붙지 않게
    const rows = []; let row = []; let field = ''; let q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (c !== '\r') field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  const num = s => { const d = String(s || '').replace(/[^\d.-]/g, ''); if (d === '') return null; const v = Number(d); return Number.isFinite(v) ? v : null; };   // 1.1.29: '-' 등은 null
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim();

  async function loadGids(fetchText) {
    try {
      const html = await fetchText(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/htmlview`);
      const map = {};
      for (const m of html.matchAll(/name:\s*"((?:[^"\\]|\\.)*)"[^}]*?gid:\s*"(\d+)"/g)) {
        try { map[JSON.parse('"' + m[1] + '"')] = m[2]; } catch (e) {}   // 1.1.30: 이름 하나가 깨져도 나머지 탭은 읽음
      }
      return Object.keys(map).length ? { ...FALLBACK_GIDS, ...map } : FALLBACK_GIDS;
    } catch (e) { return FALLBACK_GIDS; }
  }

  const exportUrl = gid => `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${gid}`;

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // 요청 하나: 429(요청 과다)·일시 오류면 기다렸다 다시 시도
  async function fetchWithRetry(fetchText, url, onWait) {
    const waits = [3000, 8000, 20000];
    for (let i = 0; ; i++) {
      try { return await fetchText(url); }
      catch (e) {
        const retryable = /HTTP (429|5\d\d)|네트워크 오류|시간 초과/.test(e.message);
        if (!retryable || i >= waits.length) throw e;
        if (onWait) onWait(Math.round(waits[i] / 1000));
        await sleep(waits[i]);
      }
    }
  }

  // 원본에서 필요한 탭을 하나씩 순서대로 받음. 이미 받은 탭(prev)은 건너뜀
  async function fetchAll(fetchText, opts = {}) {
    const { prev = {}, onProgress, onWait } = opts;
    let gids = FALLBACK_GIDS;
    const names = [SUMMARY_TAB, ...PARTS.map(p => p.cat)];
    const raw = { ...prev };
    let done = names.filter(n => raw[n]).length;
    for (const n of names) {
      if (raw[n]) continue;
      if (onProgress) onProgress(done, names.length, n);
      if (!gids[n] && gids === FALLBACK_GIDS) gids = await loadGids(fetchText);   // 1.1.29: 탭 번호를 모르면 목록을 먼저 읽음
      if (!gids[n]) { done++; continue; }   // 그래도 없으면(탭이 아직 없음) 건너뜀
      try {
        raw[n] = await fetchWithRetry(fetchText, exportUrl(gids[n]), onWait);
      } catch (e) {
        // 탭 번호가 바뀐 경우: 탭 목록을 한 번 다시 읽고 재시도
        if (/HTTP (400|404)/.test(e.message) && gids === FALLBACK_GIDS) {
          gids = await loadGids(fetchText);
          raw[n] = await fetchWithRetry(fetchText, exportUrl(gids[n]), onWait);
        } else {
          const err = new Error(e.message); err.partial = raw; throw err;
        }
      }
      done++;
      await sleep(1500);   // 탭 사이 간격 (구글 요청 제한 방지)
    }
    return raw;
  }

  // 시트 규칙 표가 비어 있을 때 쓰는 기본값 (계산기 함수와 같은 규칙)
  const DEFAULT_RULES = {
    strip: {
      'RAM': '\\s+(서린|파인인포|코잇|대원씨티에스|아스크텍|올로코리아|제이씨현|디앤디컴|아인스시스템|컴이지|대양케이스)\\s*$',
      'CPU쿨러': '\\s(서린|3RSYS|데이븐|마이크로닉스|브라보텍|대원씨티에스|인텍앤컴퍼니|피씨디렉트|아이보라|STCOM|벌크|해외구매)$',
      'SSD': '\\s+\\d+(?:\\.\\d+)?\\s*(?:TB|GB)\\s*$'
    },
    // 판매 페이지의 모호한 이름 → 실제 제품명 (시트 규칙 표의 '별칭'으로 추가 가능)
    aliases: [['LEXAR PCIe Gen4 NVMe 1TB SSD', 'Lexar NM790 M.2 NVMe 1TB']]
  };

  function buildRules(sum) {
    const rules = {
      version: '', priceDate: '',
      strip: Object.fromEntries(Object.entries(DEFAULT_RULES.strip).map(([k, v]) => [k, new RegExp(v)])),
      aliases: DEFAULT_RULES.aliases.map(([a, b]) => [a.toLowerCase(), b]),
      specNotes: null,   // 상세 스펙 항목 안내 { 분류: { 항목: 글 } } (시트 '스펙 안내' 줄 = 각 탭 2행 메모, 12/27)
      perfGuide: null,   // 성능 점수 기준 { 분류: [{ s: 점수, t: 기준, x: 예시 }] } (시트 '성능 기준' 줄 = '점수 기준' 탭, 12/27)
      topGlass: null,   // 상단 패널로 유리와 메쉬가 함께 들어 있고 보통 유리를 쓰는 케이스 (시트 '상단 유리' 줄, 12/27)
      fanLay: null   // 일반 규칙과 팬 방향이 다른 케이스 { 제품명: { 위치: { blade, role } } } (시트 '팬 배열' 줄, 12/26)
    };
    rules.version = norm(sum[0] && sum[0][6]);
    rules.priceDate = norm(sum[1] && sum[1][6]);
    for (const r of sum) {
      const cat = norm(r[5]), key = norm(r[6]), val = String(r[7] || '').trim();
      if (!cat || !val) continue;
      if (key === '이름에서 지울 패턴') { try { rules.strip[cat] = new RegExp(val); } catch (e) {} }
      else if (key === '스펙 안내') { const m = val.match(/^(.+?)\s*=>\s*([\s\S]+)$/); if (m) ((rules.specNotes ||= {})[cat] ||= {})[m[1]] = m[2]; }
      else if (key === '성능 기준') { const m = val.match(/^(.+?)\s*=>\s*(.+?)(?:\s*\|\|\s*(.*))?$/s); if (m) ((rules.perfGuide ||= {})[cat] ||= []).push({ s: m[1], t: m[2], x: m[3] || '' }); }
      else if (key === '상단 유리') (rules.topGlass ||= new Set()).add(norm(val));
      else if (key === '팬 배열') {
        const [n, v] = val.split(/\s*=>\s*/), o = {};
        for (const m of String(v || '').matchAll(/(전면|상단|후면|하단|측면)\s*(정방향|역방향)\s*(흡기|배기)/g)) o[m[1]] = { blade: m[2], role: m[3] };
        if (n) (rules.fanLay ||= {})[norm(n)] = o;
      }
      else if (key === '별칭') { const [from, to] = val.split(/\s*=>\s*/); if (from && to) rules.aliases.push([from.toLowerCase().replace(/\s+/g, ' ').trim(), to]); }
    }
    return rules;
  }

  const KO_EN = [['라이젠', 'ryzen'], ['라데온', 'radeon'], ['지포스', 'geforce'], ['쿨러마스터', 'coolermaster cooler master'], ['잘만', 'zalman'],
    ['씨게이트', 'seagate'], ['키오시아', 'kioxia'], ['삼성전자', 'samsung'], ['삼성', 'samsung'], ['마이크로닉스', 'micronics'], ['시소닉', 'seasonic'], ['커세어', 'corsair'],
    ['기가바이트', 'gigabyte'], ['아수스', 'asus'], ['애즈락', 'asrock'], ['인텔', 'intel'], ['코어 울트라', 'core ultra'], ['코어i', 'core i'], ['딥쿨', 'deepcool'],
    ['리안리', 'lianli lian li'], ['앱코', 'abko'], ['다크플래쉬', 'darkflash'], ['에센코어', 'essencore'], ['웨스턴디지털', 'wd'], ['마이크론', 'micron'], ['크루셜', 'crucial'],
    ['하이닉스', 'hynix'], ['슈퍼플라워', 'superflower'], ['에너지옵티머스', 'energy optimus'], ['화이트', 'white'], ['블랙', 'black'], ['벤전스', 'vengeance'], ['렉사', 'lexar'], ['써멀라이트', 'thermalright'], ['에이서', 'acer'],
    ['프레데터', 'predator'], ['지스킬', 'g.skill'], ['팀그룹', 'teamgroup'], ['하이트', 'hyte'], ['리버스', 'reverse'], ['스노우', 'snow'], ['킹덤', 'kingdom'], ['갤럭시', 'galax'], ['조텍', 'zotac'], ['게인워드', 'gainward'], ['맨리', 'manli'], ['지일', 'geil'], ['비콰이어트', 'bequiet'], ['바이윈', 'biwin'], ['킹스톤', 'kingston'], ['컴이지', 'comeasy'], ['타무즈', 'tammuz'],
    ['엣지', 'edge'], ['게이밍', 'gaming'], ['트리오', 'trio'], ['쉐도우', 'shadow'], ['벤투스', 'ventus'], ['뱅가드', 'vanguard'], ['박격포', 'mortar'], ['토마호크', 'tomahawk'],
    ['슈프림', 'suprim'], ['인스피어', 'inspire'], ['트라이프로져', 'trifrozr'], ['하이퍼프로져', 'hyperfrozr'], ['카본', 'carbon'], ['에이스', 'ace'], ['스틸레전드', 'steel legend'], ['챌린저', 'challenger'], ['파이썬', 'python'], ['피닉스', 'phoenix'], ['고스트', 'ghost']];
  // 판매 페이지·사양표에 자주 쓰는 제조사 줄임말·영문 표기 (12/6 크롤러에서 옮김): '기가 B850…' = GIGABYTE, '쓰리알' = 3RSYS, '에이수스' = ASUS,
  //   'TAMMUZ' = 타무즈 (시트 이름·별명이 한글뿐이라 영문이면 같은 규격의 다른 제조사와 점수가 같아짐, 12/7)
  const KO_SHORT = [[/(^|[\s(\[/:])기가(?=\s+[A-Za-z0-9])/g, '$1GIGABYTE'], [/쓰리알/g, '3RSYS'], [/에이수스/g, 'ASUS'], [/\bTAMMUZ\b/gi, '타무즈'], [/(?<!(?:sandisk|샌디스크|energy|에너지)\s*)\bOPTIMUS\b/gi, '옵티머스'], [/\bGel[lI]\b/g, 'GeIL']];
  const expandShort = s => { let o = String(s); for (const [re, e] of KO_SHORT) o = o.replace(re, e); return o; };
  const toEnglish = s => { let o = s; for (const [k, e] of KO_EN) o = o.split(k).join(e); return o === s ? '' : o; };

  function buildDb(raw) {
    const sum = parseCsv(raw[SUMMARY_TAB]);
    const rules = buildRules(sum);
    // 최저가 표: price[분류][이름][옵션] = 가격
    const price = {};
    const kits = {};   // 램 구성: kits[이름][용량] = '48G*4' (다나와 옵션의 "(48Gx4)", 확장 데이터 RAM구성 묶음)
    const kitPrice = {};   // 3개 이상 구성이 팔리는 용량만: kitPrice[이름][용량][구성] = 가격
    for (const r of sum.slice(1)) {
      if (norm(r[0]) === 'RAM구성') { const n = norm(r[1]), o = norm(r[2]), k = norm(r[3]); if (n && o && k) (kits[n] ||= {})[o] = k; continue; }
      const cat = norm(r[0]), name = norm(r[1]), opt = norm(r[2]), p = num(r[3]);
      if (!cat || !name || p === null) continue;
      if (cat === 'RAM구성가격') { const [c, k = ''] = opt.split('|').map(norm); if (c) ((kitPrice[name] ||= {})[c] ||= {})[k] = p; continue; }   // 옵션 = '64GB|16G*4', 구성을 모르면 '64GB|'
      ((price[cat] ||= {})[name] ||= {})[opt] = p;
    }
    const strip = (cat, s) => rules.strip[cat] ? norm(String(s).replace(rules.strip[cat], '')) : norm(s);

    const items = [];
    for (const part of PARTS) {
      if (raw[part.cat] == null) continue;   // 예전 데이터·시트에 아직 없는 탭
      const rows = parseCsv(raw[part.cat]);
      const header = (rows[0] || []).map(norm);
      const col = h => header.findIndex(x => x === h);
      // 1.1.34: 제품명 열을 머리글 '제품명'으로 찾음 (시트 앞쪽에 열이 늘어도 그대로 읽힘, 못 찾으면 기본 위치)
      const nameCol = (k => (k >= 0 ? k : part.nameCol))(col('제품명'));
      const hidden = [col('초성')];   // 1.1.34: 시트 정렬·찾기용 초성 분류 칸은 스펙에 넣지 않음
      const cols = {
        link: header.findIndex(x => x.includes('다나와')),
        note: col('비고'), perf: col('성능'), rec: col('추천'),
        issue: col('이슈'), plus: header.findIndex(x => x.startsWith('가점')),
        minus: header.findIndex(x => x.startsWith('감점')), warranty: col('보증 기간'), priceOpts: col('가격 옵션')
      };
      // 12/29: 램 '용량' 칸 (1행은 비어 있고 2행에만 이름이 있음) — 팔린 적 있는 용량을 직접 적은 것
      const capCol = part.cat === 'RAM' ? (rows[1] || []).findIndex(x => /^용량/.test(norm(x))) : -1;
      const special = new Set([nameCol, nameCol + 1, capCol, ...hidden, ...Object.values(cols)].filter(i => i >= 0));
      const specCols = header.map((h, i) => i).filter(i => header[i] && !special.has(i));
      const carry = [];   // 제품명 왼쪽 열(소켓·칩셋·분류 등)은 그룹 첫 행에만 있어서 위 값을 이어받음
      for (const r of rows.slice(2)) {
        for (let ci = 0; ci < nameCol; ci++) { if (norm(r[ci])) carry[ci] = norm(r[ci]); else if (norm(r[nameCol])) r[ci] = carry[ci] || ''; }
        const name = norm(r[nameCol]);
        if (!name || name === header[nameCol]) continue;
        const get = i => (i >= 0 ? norm(r[i]) : '');
        const it = {
          cat: part.cat, name, alias: norm(r[nameCol + 1]),
          allSpecs: specCols.map(i => [header[i], norm(r[i])]),   // 빈칸 포함 (상세 화면·전체 스펙용)
          specs: specCols.map(i => [header[i], norm(r[i])]).filter(([, v]) => v),
          perf: get(cols.perf), rec: get(cols.rec), issue: get(cols.issue),
          plus: get(cols.plus), minus: get(cols.minus), note: get(cols.note),
          link: get(cols.link), warranty: get(cols.warranty)
        };
        if (part.cat === 'SSD') {
          it.base = strip('SSD', name);
          // 1.5.5: 시트 용량 '1TB (1024GB)' → 가격·제품 찾기에는 앞의 1TB, 괄호(실제 용량)는 표시용으로 따로
          for (const arr of [it.allSpecs, it.specs]) { const c = arr.find(([h]) => h === '용량'), m = /^([\d.]+\s*[TG]B)\s*\(\s*([\d.]+\s*[TG]B)\s*\)$/i.exec(c ? c[1] : ''); if (m) { c[1] = m[1]; it.capReal = m[2]; } }
        }
        if (part.cat === '메인보드') {   // 규격(ATX·M-ATX·ITX·E-ATX)을 스펙 항목으로 넣음 (칩셋 바로 뒤)
          it.form = mbForm(it); it.formW = mbWidth(it);   // 1.2.2: E-ATX는 시트 '폼팩터'의 가로 폭(예: E-ATX(277mm))도 같이
          const f = ['규격', it.form + (it.formW ? `(${it.formW}mm)` : '')];
          for (const arr of [it.allSpecs, it.specs]) { const j = arr.findIndex(([h]) => h === '폼팩터'); if (j >= 0) arr.splice(j, 1); }   // 1.1.32: 시트 '폼팩터' 칸은 '규격' 하나로 (두 번 나오지 않게)
          for (const arr of [it.allSpecs, it.specs]) { const k = arr.findIndex(([h]) => h === '칩셋'); arr.splice(k >= 0 ? k + 1 : 0, 0, f); }
          // 레인 공유 문장을 읽어 분류 항목과 x8/x8 지원 여부를 레인 공유 여부 바로 뒤에 넣음
          const lane = (it.allSpecs.find(([h]) => h === '레인 공유 여부') || [])[1] || '';
          const lc = laneClass(lane, (it.allSpecs.find(([h]) => /^PCIe 슬롯$/i.test(h)) || [])[1] || '');
          const add = [['레인 공유 분류', lc.tags.join(', ')], ['x8/x8 지원', lc.x8x8 ? '지원' : '미지원']];
          for (const arr of [it.allSpecs, it.specs]) { const k = arr.findIndex(([h]) => h === '레인 공유 여부'); arr.splice(k >= 0 ? k + 1 : arr.length, 0, ...add); }
          it.laneLeft = lc.left;   // 분류하지 못한 문장 조각 (확인용)
          // 무선: 있음/없음으로 묶은 항목 + WIFI 규격·블루투스 버전 (이상·이하 비교용)
          const wl = (it.allSpecs.find(([h]) => /^WIFI/i.test(h)) || [])[1] || '';
          const wifi = (wl.match(/WIFI\s*(\d+E?)/i) || [])[1] || '', bt = (wl.match(/블루투스\s*(\d+(?:\.\d+)?)/) || [])[1] || '';
          const wadd = [['무선랜·블루투스', wifi || bt ? '있음' : '없음'], ['WIFI 규격', wifi ? 'WIFI ' + wifi.toUpperCase() : '없음'], ['블루투스 버전', bt || '없음']];
          for (const arr of [it.allSpecs, it.specs]) { const k = arr.findIndex(([h]) => /^WIFI/i.test(h)); arr.splice(k >= 0 ? k + 1 : arr.length, 0, ...wadd); }
          // 후면 커넥터(BTF) 여부 (규격 바로 뒤, 검색용, 1.1.20~)
          const bf = ['BTF', isBtf(it) ? 'BTF' : '일반'];
          for (const arr of [it.allSpecs, it.specs]) { const k = arr.findIndex(([h]) => h === '규격'); arr.splice(k >= 0 ? k + 1 : 0, 0, bf); }
          it.derived = new Set(['규격', 'BTF', '레인 공유 분류', 'x8/x8 지원', '무선랜·블루투스', 'WIFI 규격', '블루투스 버전']);
        }
        if (cols.priceOpts >= 0) {   // 시스템팬: '옵션=가격 | 옵션=가격' (크롤러가 채움)
          it.prices = get(cols.priceOpts).split('|').map(s => s.trim()).filter(Boolean).map(s => { const i = s.lastIndexOf('='); return { opt: norm(s.slice(0, i)), price: num(s.slice(i + 1)) }; }).filter(o => o.opt);
          if (!it.prices.length) it.prices = [{ opt: '', price: null }];
        } else it.prices = priceFor(it, price, rules, strip);
        if (part.cat === 'RAM') it.kits = kits[strip('RAM', name)] || null;
        const kitSplit = part.cat === 'RAM' ? splitKits(it, kitPrice[strip('RAM', name)]) : null;
        if (capCol >= 0) {
          // '96GB' = 보통 구성, '96GB(24Gx4)' = 4개 구성처럼 따로 적은 것. 같은 용량이 둘 다 있을 때만 선택지 이름을 나눔(저장한 견적·가격 기록의 이름이 바뀌지 않게)
          const L = [...get(capCol).matchAll(/(\d+)\s*GB(?:\s*\(\s*(\d+)\s*G[a-z]*\s*[x×*]\s*(\d+)\s*\))?/gi)].map(m => ({ c: m[1] + 'GB', k: m[2] ? m[2] + 'G*' + m[3] : '' }));
          it.ramCaps = [];
          for (const { c, k } of L) {
            const o = k && (kitSplit.has(c) || L.some(x => x.c === c && !x.k)) ? `${c}(${k.replace('*', 'x')})` : c;
            if (it.ramCaps.includes(o)) continue;
            it.ramCaps.push(o);
            if (o !== c && it.kits && it.kits[c] === k) { const p = it.prices.find(x => x.opt === c); if (p) p.opt = o; it.kits = { ...it.kits }; delete it.kits[c]; }   // 지금 가격이 4개 구성의 것이면 그쪽으로
            if (k && !(it.kits && it.kits[o])) it.kits = { ...(it.kits || {}), [o]: k };
          }
          for (const c of it.ramCaps) if (!it.prices.some(p => p.opt === c)) it.prices.push({ opt: c, price: null });
        }
        it.search = atxJoin((it.alias + ' ' + it.name).toLowerCase());
        it.search += ' ' + toEnglish(it.name.toLowerCase());   // 라이젠7 → ryzen7 처럼 영문 표기로도 찾기
        it.nameToks = atxJoin(it.name.toLowerCase()).replace(/[()\[\]]/g, ' ').split(/\s+/).filter(t => t.length > 1 && t !== '패키지');   // 패키지는 판매 페이지에 잘 안 적혀서 일치율에서 뺌
        items.push(it);
      }
    }
    blackRamPass(items);
    ramFromPass(items);
    ramCapPass(items);
    markBrandReq(items);   // 1.1.30: 제조사 필수 확인 표시
    deriveAll(items);   // 스펙 통합: 검색용 항목 추가
    if (rules.fanLay) for (const it of items) if (it.cat === '케이스') { const o = rules.fanLay[it.name]; it.fanLay = { own: !!o, pos: o || {}, glass: !!(rules.topGlass && rules.topGlass.has(it.name)) }; }   // 권장 팬 배열: 일반 규칙 + 시트에 적은 케이스별 방향
    // 번들: 동봉 부품을 가상 부품(가격 0)으로 만들어 본 부품을 담으면 같이 담김
    for (const b of BUNDLES) {
      for (const host of items.filter(it => it.cat === b.host && b.re.test(it.name))) {
        host.bundleKeys = host.bundleKeys || [];
        for (const c of b.parts) {
          const name = c.name;
          if (!items.some(x => x.cat === c.cat && x.name === name)) {
            // 1.2.2: like = 시트에 있는 같은 모델 — 스펙·점수·가감점을 그대로 가져옴 (일반 모델과 통일)
            const src = c.like ? items.find(x => x.cat === c.cat && x.name === c.like) : null;
            const sp = src ? (src.allSpecs || src.specs).map(x => x.slice()) : (c.specs || []).map(x => x.slice());
            const it = { cat: c.cat, name, alias: '', allSpecs: sp, specs: src ? src.specs.map(x => x.slice()) : sp, perf: src ? src.perf : c.perf, rec: src ? src.rec : c.rec,
              issue: src ? src.issue : c.issue, plus: src ? src.plus : c.plus, minus: src ? src.minus : c.minus,
              note: `${host.name}에 동봉 (가격은 ${b.host}에 포함)`, link: host.link, warranty: '', prices: [{ opt: '', price: 0, bundled: true }],
              bundleOf: host.name, bundleHost: b.host, noFans: !!c.noFans, aio: c.aio, derived: new Set() };
            it.search = name.toLowerCase(); it.nameToks = name.toLowerCase().split(/\s+/).filter(t => t.length > 1);
            items.push(it);
          }
          host.bundleKeys.push(c.cat + '|' + name);
          if (b.host === '케이스' && c.aio !== undefined) host.aioPos = c.aio;   // 동봉 수랭이 달려 있는 자리
        }
        if (b.host === '메인보드') host.bundleCooler = host.bundleKeys[0];   // 예전 이름 (호환)
      }
    }
    // 데이터 패치노트 (A 버전 | B 날짜 | C 분류 | D 내용, 최신이 위). GitHub 데이터에만 있음
    const noteRows = raw['데이터 패치노트'] ? parseCsv(raw['데이터 패치노트']).slice(1).map(r => ({ ver: norm(r[0]), date: norm(r[1]), kind: norm(r[2]), text: norm(r[3]) })) : [];
    const notes = noteRows.filter(n => /^v\d{8}-\d+$/.test(n.ver) && n.kind !== '공지');
    // 공지: 분류가 '공지'인 줄 (버전 칸은 비워도 됨). 줄이 있는 동안 패널 위쪽에 표시
    const notice = noteRows.filter(n => n.kind === '공지' && n.text).map(n => ({ date: n.date, text: n.text }));
    // 1.2.0: '감점 설명' 탭 → (분류|구분|문구) 설명 지도. 제품명이 적힌 줄이 우선, 빈칸이면 그 분류 전체
    const explain = new Map();
    if (raw['감점 설명']) for (const r of parseCsv(raw['감점 설명']).slice(2)) {
      const cat = norm(r[0]), term = norm(r[1]), text = norm(r[2]), only = norm(r[3]), kind = norm(r[4]) === '가점' ? '가점' : norm(r[4]) === '이슈' ? '이슈' : '감점';   // 12/24: '이슈' 구분 추가
      if (!cat || !term || !text) continue;
      explain.set(cat + '|' + kind + '|' + term + (only ? '|' + only : ''), text);
    }
    return { items, rules, price, notes, notice, explain, accs: buildAccs(raw, price) };
  }

  // 1.1.30: 제조사 필수 확인(brandReq) — 제조사·일반 단어·스펙을 뺀 '고유 모델 단어'가 4글자 이하이거나
  //   같은 분류의 다른 제조사도 쓰는 단어뿐이면(DUAL, PRIME, GAMING OC, P12, H9 등) 원문에 제조사가 있을 때만 확정
  function markBrandReq(items) {
    const canon = b => { const e = (toEnglish(b) || b).split(' ')[0]; return e === 'cooler' ? 'coolermaster' : e === 'lian' ? 'lianli' : e === 'western' ? 'wd' : e; };
    const brandOf = it => canon(it.name.toLowerCase().split(/\s+/)[0] || '');
    const NUMISH = /^\d+(\.\d+)?(gb|tb|w|mm|mhz|cm|t)?$/;
    const core = it => [...new Set(tokenize(it.name))].filter(t => t.length >= 2 && !BRANDS.has(t) && !GENERIC.has(t) && !KEY_TOKENS.has(t)
      && !isSpecTok(it.cat, t) && !NUMISH.test(t) && !/^(화이트|블랙|white|black|패키지|정품|벌크)$/.test(t) && canon(t) !== brandOf(it));
    const owners = {};
    for (const it of items) { const b = brandOf(it); for (const t of core(it)) ((owners[it.cat] ||= {})[t] ||= new Set()).add(b); }
    for (const it of items) {
      const first = it.name.toLowerCase().split(/\s+/)[0] || '', al = (it.alias || '').toLowerCase().split(/\s+/)[0] || '';
      const inName = tokenize(it.search).filter(t => BRANDS.has(t) && !GENERIC.has(t));   // 이름·별명에 들어 있는 제조사 이름 (협업 제품: 오쓰 X 쿨러마스터 등)
      it.brandKeys = [...new Set([first, al, brandOf(it), ...String(toEnglish(first) || '').split(' '), ...String(toEnglish(al) || '').split(' '), ...inName].filter(x => x && x.length >= 2))];
      const own = core(it).filter(t => owners[it.cat][t].size === 1);
      const len = t => t.replace(/[가-힣]/g, 'xx').length;   // 한글은 한 글자를 두 글자로 셈 (백사십 = 6)
      it.brandReq = !own.length || Math.max(...own.map(len)) <= 4;
    }
  }

  // ----- 흑금치(방열판 없는 램) 동일스펙 최저가 -----
  // 그룹 = 세대·클럭·CL(없으면 JEDEC 기본값)·CUDIMM·패키지 + 다이(하이닉스/삼성/마이크론/랜덤) + AS(정상/짧음) + 용량
  // 정상 AS(라이프타임·5년) 제품 → 정상 그룹 최저가
  // 짧은 AS 제품 → 짧은 그룹 최저가. 단, 같은 다이·스펙의 정상 제품이 같거나 더 싸면 정상 제품으로 바꿔 계산하고 알려줌
  const JEDEC_CL = { 4800: '40', 5200: '42', 5600: '46', 6400: '52', 3200: '22', 2666: '19' };
  const ramSpecOf = name => {
    const g = (name.match(/DDR\d-(\d+)/) || []);
    if (!g[0]) return '';
    const cl = (name.match(/CL(\d+)/) || [])[1] || JEDEC_CL[g[1]] || '';
    return `${g[0]}_${cl}${/CUDIMM/i.test(name) ? '_CU' : ''}${/패키지/.test(name) ? '_PKG' : ''}`;
  };
  const ramDie = d => /하이닉스/.test(d) ? '하이닉스' : /^\s*삼성/.test(d) ? '삼성' : /^\s*마이크론/.test(d) ? '마이크론' : '랜덤';
  const asOk = w => /라이프타임|5년/.test(String(w || ''));
  const isBlackRam = it => it.cat === 'RAM' && String(spec(it, '방열판과 RGB 유무')).trim() === '없음';
  // 12/26: 튜닝램 동일스펙 최저가 — 시트에 있는 제품 중 세대·클럭·CL·패키지 여부·용량이 같은 것의 최저가 (사용자 결정)
  //   예전에는 다나와 전체 매물의 표를 써서, 시트에서 일부러 뺀 제품(병행수입 등)이나 패키지를 한 장으로 잘못 등록한 매물이 기준이 되기도 했음
  function ramFromPass(items) {
    const ddrOf = it => (it.name.match(/DDR\d-\d+/) || [])[0] || (/DDR\d/.test(it.name) && /PC\d-\d+/.test(it.name) ? it.name.match(/DDR\d/)[0] + '-' + it.name.match(/PC\d-(\d+)/)[1] : '');
    const keyOf = it => { const d = ddrOf(it), c = (it.name.match(/CL(\d+)/) || [])[1] || ''; return d && c ? `${d}|${c}|${/CUDIMM/i.test(it.name)}|${isPkg(it)}` : ''; };
    const capKit = (it, o) => String(o).replace(/\(.*/, '') + '|' + sticksFor(it, o);
    const rams = items.filter(x => x.cat === 'RAM'), best = new Map();
    for (const it of rams) { const k = keyOf(it); if (k) for (const p of it.prices) if (p.price != null) { const q = k + '|' + capKit(it, p.opt), b = best.get(q); if (!b || p.price < b.price) best.set(q, { price: p.price, l: [it] }); else if (p.price === b.price) b.l.push(it); } }
    for (const it of rams) {
      if (it.ramGroup && it.ramGroup.spec) continue;   // 방열판 없는 램은 위에서 다이·AS까지 보고 따로 계산함
      const k = keyOf(it);
      for (const p of it.prices) {
        delete p.sameSpec; const b = k && best.get(k + '|' + capKit(it, p.opt)); if (!b) continue;
        const f = b.l.includes(it) ? it : b.l[0]; p.sameSpec = b.price; p.sameFrom = { name: f.name, link: f.link, more: b.l.length - 1 };
      }
      const live = it.prices.filter(p => p.price != null || p.sameSpec != null || (it.ramCaps && it.ramCaps.includes(p.opt))); if (live.length < it.prices.length) it.prices = live;   // 제품 가격도 기준 가격도 없는 용량은 뺌
    }
  }
  // 12/29: 용량이 적힌 램은 '적힌 용량 + 그 제품에 실제 가격이 있는 용량'만 (다른 제품에만 있는 용량이 뜨거나, 품절된 용량이 사라지지 않게). 빈칸이면 예전 방식
  function ramCapPass(items) {
    for (const it of items) if (it.ramCaps && it.ramCaps.length) it.prices = it.prices.filter(p => p.price != null || it.ramCaps.includes(p.opt)).sort((a, b) => (parseInt(a.opt) || 0) - (parseInt(b.opt) || 0) || a.opt.length - b.opt.length);
  }
  function blackRamPass(items) {
    const black = items.filter(isBlackRam);
    const groups = new Map();
    for (const it of black) {
      it.ramGroup = { spec: ramSpecOf(it.name), die: ramDie(spec(it, '다이')), ok: asOk(it.warranty) };
      const k = it.ramGroup.spec + '|' + it.ramGroup.die;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    }
    const cheapest = (list, opt, ok) => {
      let best = null;
      for (const x of list) {
        if (x.ramGroup.ok !== ok) continue;
        const p = (x.prices.find(o => o.opt === opt) || {}).price;
        if (p != null && (!best || p < best.price)) best = { it: x, price: p };
      }
      return best;
    };
    for (const it of black) {
      if (!it.ramGroup.spec) continue;
      const list = groups.get(it.ramGroup.spec + '|' + it.ramGroup.die);
      const caps = new Set(it.prices.map(o => o.opt));
      list.forEach(x => x.prices.forEach(o => { if (o.price != null) caps.add(o.opt); }));   // 품절이어도 같은 그룹 가격으로 계산
      it.prices = [...caps].map(opt => {
        const o = it.prices.find(x => x.opt === opt) || { opt, price: null };
        delete o.sameSpec;
        const nrm = cheapest(list, opt, true), sht = cheapest(list, opt, false);
        let pick = null, sub = false;
        if (it.ramGroup.ok) pick = nrm;
        else if (nrm && (!sht || sht.price >= nrm.price)) { pick = nrm; sub = true; }
        else pick = sht;
        if (pick) { o.sameSpec = pick.price; o.sameFrom = { name: pick.it.name, link: pick.it.link, sub, shortAs: !pick.it.ramGroup.ok, warranty: pick.it.warranty }; }
        return o;
      }).sort((a, b) => (parseInt(a.opt) || 0) - (parseInt(b.opt) || 0));
    }
  }

  // 같은 용량이 보통 구성(2개 이하)과 3개 이상 구성으로 함께 팔리면 나눔: '64GB'는 보통 구성 가격, '64GB(16Gx4)'는 따로. 한쪽만 팔리면 예전 그대로
  function splitKits(it, byCap) {
    const done = new Set(), n = k => Number((String(k).match(/\*\s*(\d+)/) || [])[1] || 1);
    for (const [c, ks] of Object.entries(byCap || {})) {
      const few = Object.entries(ks).filter(([k]) => n(k) <= 2).sort((a, b) => a[1] - b[1]), many = Object.entries(ks).filter(([k]) => n(k) > 2);
      const base = it.prices.find(x => x.opt === c); if (!few.length || !many.length || !base) continue;
      base.price = few[0][1]; it.kits = { ...(it.kits || {}) }; delete it.kits[c];
      const fk = few.find(([k]) => k); if (fk) it.kits[c] = fk[0];
      for (const [k, p] of many) { const o = `${c}(${k.replace('*', 'x')})`; it.prices.push({ opt: o, price: p }); it.kits[o] = k; }
      done.add(c);
    }
    return done;
  }

  // 부품 하나의 가격 목록: [{ opt, price, sameSpec?, sameFrom? }]
  function priceFor(it, price, rules, strip) {
    const P = price[it.cat] || {};
    const list = obj => Object.entries(obj || {}).map(([opt, p]) => ({ opt, price: p }));
    switch (it.cat) {
      case 'CPU': case '메인보드': case '그래픽카드': case '파워서플라이':
        return list(P[it.name]);
      case 'SSD': {
        const base = strip('SSD', it.name);
        const cap = (it.specs.find(([h]) => h === '용량') || [])[1] || '';
        const all = P[base] || {};
        // 이 행은 특정 용량 제품이므로, 그 용량 가격만 씀 (품절이면 가격 없음)
        return cap ? [{ opt: cap, price: all[cap] !== undefined ? all[cap] : null }] : list(all);
      }
      case '케이스': return list(P[it.name]);
      case '시스템팬': return list(P[it.name]);   // 확장 데이터 '시스템팬' 줄 (시스템팬 CSV 탭)
      case 'CPU쿨러': return list(P[strip('CPU쿨러', it.name)] || P[it.name]);
      case 'RAM': {
        const base = strip('RAM', it.name);
        const out = list(P[base]);
        const same = price['RAM동일스펙'] || {};
        const ddr = (it.name.match(/DDR\d-\d+/) || [])[0] ||
          (((it.name.match(/DDR\d/) || [])[0] && (it.name.match(/PC\d-(\d+)/) || [])[1]) ? (it.name.match(/DDR\d/)[0] + '-' + it.name.match(/PC\d-(\d+)/)[1]) : '');
        const cl = (it.name.match(/CL(\d+)/) || [])[1] || '';
        // 튜닝램 동일스펙: 세대·클럭·CL·용량(+패키지) 같은 다나와 매물 최저가 (흑금치는 buildDb 끝에서 따로 계산)
        const pkg = /패키지/.test(it.name) ? '_패키지' : '';
        // 1.1.24: 일시 품절로 제품 가격이 하나도 없으면 동일스펙 표의 용량들로 줄을 만들어 동일스펙 최저가라도 보이게 (예: PNY DDR5-5600 CL46)
        if (!out.length && ddr && cl) {
          const pre = `${ddr}_${cl}_`;
          for (const k of Object.keys(same)) {
            if (!k.startsWith(pre)) continue;
            const rest = k.slice(pre.length), isP = rest.endsWith('_패키지');
            if (isP !== !!pkg) continue;
            out.push({ opt: isP ? rest.slice(0, -'_패키지'.length) : rest, price: null });
          }
        }
        return out.map(({ opt, price: pr }) => {
          const o = { opt, price: pr ?? null };
          const key = `${ddr}_${cl}_${opt}`;
          const hit = same[key + pkg];   // 패키지는 패키지끼리만 비교 (시트가 아직 예전 방식이면 동일스펙 없이 제품 가격)
          if (hit && hit[''] !== undefined) o.sameSpec = hit[''];
          return o;
        }).sort((a, b) => (parseInt(a.opt) || 0) - (parseInt(b.opt) || 0));
      }
    }
    return [];
  }

  // 부품 검색: 띄어쓰기로 나눈 단어가 모두 들어간 제품
  //   못 찾으면 → 색상·괄호·'국내 정품' 같은 부가 단어를 빼고 다시 → 그래도 없으면 계산기와 같은 방식(비슷한 이름)으로 후보
  const SOFT_WORD = /^(블랙|black|화이트|white|실버|silver|그레이|gray|grey|핑크|pink|국내|정품|국내정품|벌크|bulk|정발|병행|멀티팩|박스|box|tray|신품|새제품)$/;
  function search(db, query, cat) {
    const toks = String(query || '').toLowerCase().replace(/[\[\](){}]/g, ' ').split(/\s+/).filter(Boolean);
    if (!toks.length) return [];
    const alt = t => [t, t.replace('bios', '바이오스'), t.replace('바이오스', 'bios'), t.replace('80플러스', '80plus')];   // 1.1.30: BIOS ↔ 바이오스 (시트는 '바이오스'로 통일)
    const by = ts => db.items.filter(it => (!cat || it.cat === cat) && ts.every(t => alt(t).some(a => it.search.includes(a))));
    let r = by(toks);
    if (r.length) return r;
    const core = toks.filter(t => !SOFT_WORD.test(t));
    if (core.length && core.length < toks.length) { r = by(core); if (r.length) return r; }
    const m = matchLine(db, (cat ? cat + ' : ' : '') + toks.join(' '));
    return ((m && m.cands) || []).filter(c => !cat || c.it.cat === cat).map(c => c.it);   // 1.1.26: 분류 이름만 쓴 줄('ssd')은 매칭 결과가 없음(null)
  }


  // ===== 여러 줄 부품 목록 매칭 =====
  const CAT_HINTS = [
    ['시스템팬', /시스템\s*(팬|쿨러)|케이스\s*팬|쿨링\s*팬|(^|\s)(fan|팬)(\s|$)/i],
    ['CPU쿨러', /(cpu\s*)?쿨러(?!\s*마스터)|cooler(?!\s*master)|수랭|공랭|aio/i],
    ['CPU', /^\s*(cpu|프로세서|씨피유)(?=[\s:：]|$)|라이젠|ryzen|코어\s*울트라|core\s*(ultra|i[3579])|i[3579]-\d{4,5}/i],
    ['메인보드', /메인\s*보드|마더\s*보드|m\/b|mainboard|motherboard|\b[abhxz]\d{3}[a-z]?m?\b/i],
    ['RAM', /^\s*(ram|램|메모리)(?=[\s:：]|$)|ddr[45]|\b008[45]-\d{4}/i],
    ['그래픽카드', /그래픽|vga|gpu|rtx|gtx|\brx\s?\d{4}|라데온|radeon|지포스|geforce|arc\s?[ab]\d{3}/i],
    ['SSD', /ssd|nvme|m\.2|\bsata\b/i],
    ['파워서플라이', /파워|psu|power|\d{3,4}\s?w\b|80\s?plus/i],
    ['케이스', /케이스|case|미들\s?타워|미니\s?타워|빅\s?타워/i]
  ];
  const NOISE = /(?<![가-힣A-Za-z])(국내\s*정품|정품|멀티팩|벌크|국내|정발|병행|박스|tray|bulk|box|신품|새제품|무상|as|기본|포함|장착|업그레이드)(?![가-힣A-Za-z])/gi;
  const LABEL = /^\s*(시스템\s*(?:팬|쿨러)|케이스\s*팬|쿨링\s*팬|(cpu\s*)?쿨러|cpu\s*cooler|cooler|cpu|프로세서|메인\s*보드|마더\s*보드|m\/b|mainboard|motherboard|ram|램|메모리|memory|그래픽\s*카드|vga|gpu|ssd|저장\s*장치|storage|하드|파워(\s*서플라이)?|power|psu|케이스|case|os|운영\s*체제)(?![a-z0-9가-힣])(?!\s*(master|마스터))\s*(\[[^\]]*\])?\s*[:：\-=]?\s*/i;
  // 파워 규격은 'ATX 3.1'·'ATX3.1' 두 가지로 적혀서 한 단어로 맞춤 (시트 이름도 섞여 있음)
  function atxJoin(t) { return t.replace(/\batx\s+(?=[23]\.\d)/g, 'atx'); }
  // OCR이 헷갈리는 비슷한 모양 글자를 같은 글자로 취급
  const SHAPE = { 'o': '0', 'd': '0', 'q': '0', 'i': '1', 'l': '1', '|': '1', 't': '1', '!': '1', 'b': '8', 'r': '8', 's': '5', 'g': '6', 'z': '2' };
  const shape = s => String(s).toLowerCase().replace(/[odqilt|!brsgz]/g, ch => SHAPE[ch]);
  const tokenize = s => {
    const base = atxJoin(String(s).toLowerCase()).replace(/[()\[\]{}|,·•★☆▶►※]/g, ' ').split(/\s+/).filter(t => t && t.length > 0);
    const extra = [];
    for (const t of base) {
      if (t.includes('-')) for (const p of t.split('-')) if (p.length >= 3) extra.push(p);   // PC5-5600 → 5600
      { const g = t.match(/^(ti|xt|evo|super)(oc|[a-z]{3,})$/) || t.match(/^([a-z]{2,}|\d{4})(oc)$/); if (g && !/^(doc|loc|soc|aoc|proc)$/.test(t)) extra.push(g[1], g[2]); }   // 1.1.30: TiOC·EVOOC·TiPolar처럼 붙어 읽힌 말
      { const v = t.match(/^(v\d)(d\d|\d{1,2}gb)$/); if (v) extra.push(v[1], v[2]); }   // 1.1.30: V1D7·V18GB
      // OCR이 영문 모델명 앞부분을 한글로 잘못 읽은 경우 (AI818 → 시818): 숫자 부분만 따로
      const hn = t.match(/^[가-힣]{1,2}(\d{3,5}[a-z]{0,3})$/);
      if (hn) extra.push(hn[1]);
      // RX9070XT, RTX5070Ti 처럼 붙어 쓴 모델명 → rx / 9070 / xt
      const m = t.match(/^([a-z]{2,4})(\d{3,5})([a-z]{1,5})?$/);
      if (m) { extra.push(m[1], m[2]); if (m[3]) extra.push(m[3]); }
      // 한글과 영문이 붙어 있으면 나눔 (게이밍X → 게이밍 / x)
      if (/[가-힣][a-z]|[a-z][가-힣]/.test(t)) for (const p of t.split(/(?<=[가-힣])(?=[a-z])|(?<=[a-z])(?=[가-힣])/)) if (p) extra.push(p);
      // 숫자와 한글이 붙어 있으면 나눔 (OCR이 띄어쓰기를 빠뜨린 786세븐팬 → 786 / 세븐팬)
      if (/\d[가-힣]|[가-힣]\d/.test(t)) for (const p of t.split(/(?<=\d)(?=[가-힣])|(?<=[가-힣])(?=\d)/)) if (p.length >= 2) extra.push(p);
    }
    return base.concat(extra);
  };

  const VENDORS = /(?<![가-힣A-Za-z])(피씨디렉트|제이씨현|대원씨티에스|이엠텍|인텍앤컴퍼니|아이보라|코잇|디앤디컴|에즈윈|웨이코스|STCOM|서린|파인인포|아스크텍|도우정보|명인일렉트로닉스)(?![가-힣A-Za-z])/gi;
  function parseLine(line) {
    // 12/25: '1테라'·'2T' → TB, '500기가' → GB, 붙여 쓴 삼성 SSD('990PRO') → '990 PRO'
    const rawLine = norm(line).replace(/(?<![\d.])([1248])\s*테라(?:\s*바이트)?/g, '$1TB').replace(/(?<![\d.a-z])([1248])T(?![a-z0-9가-힣])/gi, '$1TB')
      .replace(/(?<![\d.])(8|16|24|32|48|64|96|128|250|256|500|512)\s*기가(?!\s*바이트)/g, '$1GB').replace(/(?<![a-z0-9])(8[67]0|9[6789]0|9100)(pro|evo)(?![a-z])/gi, '$1 $2');
    let cat = '', hinted = false;
    const lab = rawLine.match(LABEL);
    if (lab) {   // "파워 : …"처럼 앞에 부품 종류가 적혀 있으면 그걸 우선
      const l = lab[1].toLowerCase().replace(/\s+/g, '');
      cat = /시스템\s*(팬|쿨러)|케이스\s*팬|쿨링\s*팬|^팬$|^fans?$/.test(l) ? '시스템팬' : /쿨러|cooler/.test(l) ? 'CPU쿨러' : /^(cpu|프로세서)$/.test(l) ? 'CPU' : /보드|m\/b|mainboard|motherboard/.test(l) ? '메인보드' : /^(ram|램|메모리|memory)$/.test(l) ? 'RAM'
        : /그래픽|vga|gpu/.test(l) ? '그래픽카드' : /ssd|저장|하드|storage/.test(l) ? 'SSD' : /파워|psu|power/.test(l) ? '파워서플라이' : /케이스|case/.test(l) ? '케이스' : '';
    }
    if (!cat) for (const [c, re] of CAT_HINTS) { if (re.test(rawLine)) { cat = c; hinted = true; break; } }
    // 1.8.2: 이름에 든 X숫자는 개수가 아님 (FLARE X5, TWIN X2, INNO3D … 16GB X3). 뒤에 개수를 또 적었으면 그것만 셈
    const cntLine = rawLine.replace(/((?:flare|플레어|twin|트윈|miracle|미라클|ichill|evolv|dynamic|ib-e|트레저|\d{3}d30)\s*)x\d(?![\d.a-z])/gi, '$1').replace(/(inno\s?3d|이노\s?3d)(.*?\s)x\s?3(?![\d.a-z])/i, '$1$2');
    let kitM = cntLine.match(/(\d+)\s?GB?\s?[x×*]\s?(\d)(?!\d)/i);          // 32GB(16GBx2), 16GX2 → 16GB 2개
    if (!kitM) {   // OCR이 G를 6으로 읽은 경우: 64GB (326BX 2) → 32GB×2 (적힌 전체 용량과 맞을 때만)
      const k6 = rawLine.match(/(\d{1,3})\s?6\s?B\s?[x×*]\s?(\d)(?!\d)/i), tot = rawLine.match(/(\d+)\s?GB\b/i);
      if (k6 && [8, 16, 24, 32, 48, 64].includes(Number(k6[1])) && (!tot || Number(tot[1]) === Number(k6[1]) * Number(k6[2]))) kitM = k6;
    }
    if (!kitM && (cat === 'RAM' || /DDR\d/i.test(rawLine))) {   // 램: GB 없이 "(16X1)", "16x2"처럼 낱개 용량×개수만 적은 경우
      const kn = rawLine.match(/\(?\b(8|16|24|32|48|64)\s?[x×*]\s?([1-8])\b\)?/i), tot = rawLine.match(/(\d+)\s?GB\b/i);
      if (kn && (!tot || Number(tot[1]) === Number(kn[1]) * Number(kn[2]))) kitM = kn;
    }
    const capM = kitM ? null : rawLine.match(/(\d+(?:\.\d+)?)\s?(TB|GB)\b/i);
    let cap = kitM ? kitM[1] + 'GB' : capM ? (capM[1] + capM[2].toUpperCase()) : '';
    if (!cap && (cat === 'RAM' || /DDR\d/i.test(rawLine))) { const g = rawLine.match(/(?<![\d.])(8|16|24|32|48|64)\s?G(?![a-z0-9])/i); if (g) cap = g[1] + 'GB'; }   // 1.1.30: 램 '16G' 표기
    if (!cap) {   // OCR로 16GB가 1668처럼 읽힌 경우 모양으로 찾기
      const caps = ['8GB', '16GB', '24GB', '32GB', '48GB', '64GB', '96GB', '128GB', '256GB', '500GB', '512GB', '1TB', '2TB', '4TB', '8TB'];
      const ts = tokenize(rawLine).map(shape);
      cap = caps.find(cp => ts.includes(shape(cp))) || '';
      if (!cap) { const s6 = v => v.replace(/8/g, '6'); cap = caps.find(cp => /gb$/i.test(cp) && ts.some(t => t.length >= 4 && s6(t) === s6(shape(cp)))) || ''; }   // B를 6으로 읽은 경우 (50066 → 500GB)
      if (!cap) { const tb = tokenize(rawLine).map(t => t.match(/^([1248])[7t1]{1,2}6?[8b]$/i)).find(Boolean); if (tb) cap = tb[1] + 'TB'; }   // 1TB → 1718, 1168 같은 오인식
    }
    const cntM = cntLine.match(/(?:^|[\s)\]]|gb)\s*[x×*]\s?(\d)(?![\d.a-z])|(\d)\s?(?:개|장)|(?<![a-wyz]\d{0,3})(\d)\s?ea/i);   // 모델명 끝의 '…L12EA'(EVERCOOL)는 개수가 아님
    const qtyM = rawLine.match(/\*\s?(\d)\s?(?:개|ea)/i);   // 1.1.30: 쇼핑몰 수량 표기 '*2 개'
    const count = kitM ? Number(kitM[2]) * (qtyM ? Number(qtyM[1]) : 1) : cntM ? Number(cntM[1] || cntM[2] || cntM[3]) : 0;   // 킷 표기(16GBx2)가 있으면 그 개수 × 주문 수량
    // 12/25(1.4.1.2): 시스템팬 두 자리 개수('x10', '*12', '10개', 최대 20개). 다른 부품의 'PCIe x16' 등과 헷갈리지 않게 시스템팬으로 찾은 줄에서만 씀. '120 x 120 x 15' 같은 크기 표기는 제외
    const fanN = /\d\s*(?:mm)?\s*[x×*]\s*\d+\s*(?:mm)?\s*[x×*]\s*\d/i.test(rawLine) ? [] : [...rawLine.matchAll(/(?:^|[\s)\]])([x×*]\s?(1\d|20))(?![\d.a-z])|(?<![\d.]|[a-wyz]\d{0,3})(1\d|20)\s?(?:개|ea)(?!\s*일체형)/gi)].map(m => [(m[1] || '').toLowerCase(), Number(m[2] || m[3])]);
    const color = /화이트|white|흰색|\bwh\b/i.test(rawLine) ? '화이트' : /블랙|black|검정|\bbk\b/i.test(rawLine) ? '블랙' : '';
    const text = rawLine.replace(LABEL, '').replace(NOISE, ' ')
      .replace(/\(?\s*\d+\s?GB?\s?[x×*]\s?\d\s*\)?/gi, ' ')            // (16GBx2), 16GX2
      .replace(/\(?\s*\d{1,3}\s?6\s?B\s?[x×*]\s?\d\s*\)?/gi, ' ')    // (326BX 2) = 32GB×2를 잘못 읽은 것
      .replace(kitM && !/G/i.test(kitM[0]) ? kitM[0] : /$^/, ' ')               // 램 (16X1)
      .replace(/\*\s?\d+\s?개/g, ' ').replace(/[™®]/g, ' ')                  // *1개, ™
      .replace(VENDORS, ' ')
      .replace(/(미들|미니|빅|풀)\s?타워/g, ' ')                                 // 케이스 크기 표기                                                   // 유통사명(피씨디렉트 등)
      .replace(/\(?(화이트|블랙|white|black|흰색|검정)\)?/gi, ' ');      // 색상은 따로 읽음
    const totM = kitM && rawLine.match(/(\d+)\s?GB?\s*\(\s*\d+\s?GB?\s?[x×*]\s?\d/i), kitAll = !!totM && Number(totM[1]) === Number(kitM[1]) * Number(kitM[2]);   // '64GB(16Gx4)': 한 세트의 구성을 적은 것
    return { line: rawLine, text: norm(text), cat, cap, count, color, hinted, fanN, kitAll };
  }

  // 두 자리 개수: 제품명에 든 글자(발키리 X12 등)는 개수로 보지 않음
  const fanLineCount = (it, p) => { const c = it.cat === '시스템팬' ? (p.fanN || []).filter(([t]) => !t || !(' ' + it.name.toLowerCase() + ' ').includes(' ' + t + ' ')) : []; return c.length ? c[c.length - 1][1] : p.count; };
  const KEY_TOKENS = new Set(['xt', 'xtx', 'ti', 'super', 'gre', 'x3d', 'xe', 'pro', 'plus', 'max', 'evo', 'oc', 'v2', 'v3', 'ii', 'iii', 'ice']);
  const BRANDS = new Set(['amd', 'intel', 'asus', 'msi', 'gigabyte', 'asrock', 'biostar', 'nvidia', 'corsair', 'kioxia', 'samsung', '삼성', '삼성전자', 'seagate', 'wd', 'sk', 'hynix', 'skhynix',
    'zalman', '잘만', '3rsys', 'cooler', 'master', 'coolermaster', 'nzxt', 'deepcool', 'lian', 'li', 'lianli', 'darkflash', 'antec', 'abko', '앱코', 'micronics', '마이크로닉스',
    'seasonic', 'superflower', 'thermalright', 'arctic', 'noctua', 'pccooler', 'id-cooling', 'bravotec', 'daven', '1stplayer', 'zotac', 'palit', 'galax', 'inno3d', 'sapphire',
    'powercolor', 'xfx', 'colorful', 'emtek', '이엠텍', 'teamgroup', 'g.skill', 'gskill', 'klevv', 'essencore', 'crucial', 'micron', 'kingston', 'adata', 'hiksemi', 'lexar', 'patriot', 'coolleo',
    '컴이지', '타무즈', '쿨러마스터', '리안리', '다크플래쉬', '에센코어', '써멀라이트', '브라보텍', '데이븐', '오쓰', '씨게이트', '키오시아', 'sk하이닉스', '하이닉스', '에이서', '기가바이트',
    '아수스', '애즈락', '갤럭시', '조텍', '렉사', '커세어', '시소닉', '슈퍼플라워', '에너지옵티머스', 'apacer', 'agi', 'hyte', 'acer', 'msi', '엠에스아이',
    '마이크론', '크루셜', '트랜센드', 'transcend', 'gainward', '게인워드', 'pny', 'v-color', 'vcolor', '비콰이어트', 'bequiet', 'geil', '지일', 'manli', '맨리', 'maxsun', '맥선', 'biwin', '바이윈', 'hikvision', '팀그룹', '지스킬', '패트리어트', '킹스턴', '에이데이터', '아다타', '클레브', '실리콘파워', 'siliconpower', '이노3d', '이노', '팔릿', '사파이어', '파워컬러', '컬러풀', '에즈윈', '애즈윈', '녹투아', '아틱', '딥쿨', '앤텍', '써멀테이크', 'thermaltake', '프렉탈', 'fractal', '비쿰', '뷰직', '시소닉']);
  // 여러 제품에 흔히 들어가는 말 (이것만 맞아서는 제품으로 인정하지 않음)
  const GENERIC = new Set(['ryzen', 'radeon', 'geforce', 'rtx', 'gtx', '라이젠', '라데온', '지포스', 'core', 'ultra', 'series', 'gaming', 'argb', 'rgb', 'white', 'black',
    '화이트', '블랙', 'm.2', 'nvme', 'ddr5', 'ddr4', 'wifi', 'atx', 'oc', 'pro', 'plus', 'mesh', '강화유리', 'edition', 'cooler', 'master', 'gold', '80plus',
    'new', 'ssd', 'pcie', 'gen4', 'gen5', 'sata', '1tb', '2tb', '4tb', '500gb', '512gb', '256gb', '8gb', '16gb', '32gb', '64gb', 'tb', 'gb']);
  // 1.1.30: 스펙만 나타내는 단어(파워 용량·등급, 메인보드 칩셋, 그래픽카드 칩셋·메모리, 수랭 크기) — 점수엔 쓰되 '제품 확정 근거'로는 쓰지 않음 (부품 종류별)
  const SPEC_TOK = {
    '파워서플라이': t => /^\d{3,4}w$/.test(t) || /^80plus/.test(t) || /^(브론즈|실버|골드|플래티넘|티타늄|스탠다드|bronze|silver|gold|platinum|titanium|standard|atx3(\.\d)?|atx)$/.test(t),
    '메인보드': t => /^[abhxz]\d{3}[a-z]?[mi]?$/.test(t),
    '그래픽카드': t => /^(rtx|gtx|rx|arc)?\d{4}(ti|xt|xtx|gre|super)?$/.test(t) || /^[ab]\d{3}$/.test(t) || /^\d{1,2}gb?$/.test(t) || /^g?d[67]x?$/.test(t),
    'CPU쿨러': t => /^(120|140|240|280|360|420)(mm)?$/.test(t)
  };
  const isSpecTok = (cat, t) => !!(SPEC_TOK[cat] && SPEC_TOK[cat](t));
  // 원문에 있는 '구분 숫자'(칩셋·용량·클럭·CPU 모델 번호)가 후보 이름에 없으면 감점 — 9070 XT ↔ 9060 XT, 16GB ↔ 8GB, 5600 ↔ 6400 등
  const DISTINCT = { ...SPEC_TOK, 'RAM': t => /^(ddr[345]-?)?\d{4}$/.test(t) && +t.slice(-4) >= 1600, 'CPU': t => /^\d{3,5}[a-z][a-z0-9]{0,4}$|^\d{4,5}$/.test(t) };
  const isDistinct = (cat, t) => !!(DISTINCT[cat] && DISTINCT[cat](t)) && /\d/.test(t);
  // 짧은 단어(3글자 이하)는 단어 단위로만 맞은 것으로 봄 (ice가 nice에 걸리지 않게)
  const hasTok = (it, t) => (t.length <= 3 ? (it.words || (it.words = new Set(tokenize(it.search)))).has(t) : it.search.includes(t));
  // 두 단어가 글자 하나만 다른지(바뀜·빠짐·더해짐)
  function near1(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, d = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++d > 1) return false;
      if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
    }
    return d + (a.length - i) + (b.length - j) <= 1;
  }
  function scoreItem(it, toks, stoks) {
    if (!toks.length) return 0;
    if (!it.shape) { it.shape = shape(it.search); it.nameShapes = it.nameToks.map(shape); }
    let w = 0, hit = 0;
    const ns = it.nameShapes;
    toks.forEach((t, i) => {
      // XT, Ti, SUPER 같은 짧은 등급 표기는 제품을 가르는 핵심이라 무게를 크게 줌
      const tw = KEY_TOKENS.has(t) ? 9 : Math.min(t.length, 6) + (/\d/.test(t) ? 3 : 0); w += tw;
      if (hasTok(it, t)) hit += tw;
      else if (/^[가-힣]{2,}$/.test(t) && (it.sq || (it.sq = it.search.replace(/\s+/g, ''))).includes(t)) hit += tw;   // 1.2.0: 붙여 쓴 한글(트윈엣지 ↔ 트윈 엣지)
      else if ((/\d/.test(t) || t.length >= 5) && stoks[i].length >= 3 && it.shape.includes(stoks[i])) hit += tw * 0.85;   // 모양 보정은 숫자가 섞였거나 긴 단어만
      else if (t.length >= 6 && /\d/.test(t) && ns.some(n => n.length >= 5 && near1(stoks[i], n))) hit += tw * 0.75;   // 글자 하나 더/덜 읽힘 (RC1I400N → RC1400N)
      else {   // 붙여 쓴 단어(MWE850, 게이밍X): 나눈 조각이 모두 제품명에 있으면 맞은 것으로
        const gm = t.match(/^([a-z]{2,4})(\d{3,5})([a-z]{1,5})?$/), parts = gm ? gm.slice(1).filter(Boolean)
          : /[가-힣][a-z]|[a-z][가-힣]/.test(t) ? t.split(/(?<=[가-힣])(?=[a-z])|(?<=[a-z])(?=[가-힣])/) : null;
        if (parts && parts.length > 1 && parts.every(q => hasTok(it, q))) hit += tw;
      }
    });
    const nt = it.nameToks;
    // 1.1.30: 일치율(cov)은 단어 단위로 — 느슨한 포함 비교 때문에 이름이 짧은 제품(B650M-K 등)이 높게 나오던 것 수정, 비중도 0.4 → 0.25
    const cov = nt.length ? nt.filter((t, j) => toks.some((x, i) => x === t || ((t.length >= 4 || /[가-힣]{2}|^(?=.*\d)[a-z0-9]{3}$/.test(t)) && x.includes(t)) || ((x.length >= 4 || /[가-힣]{2}/.test(x)) && t.includes(x))
      || (ns[j].length >= 3 && (stoks[i] === ns[j] || (ns[j].length >= 4 && stoks[i].includes(ns[j])))))).length / nt.length : 0;
    return 0.75 * (hit / w) + 0.25 * cov;
  }

  // 램을 "컴이지 DDR4 16GB"처럼 제조사·세대·용량만 적은 경우: 그 제조사의 같은 세대 램 중 그 용량이 있는 제품 (가격 낮은 순, 추정)
  function ramGuess(db, p, toks) {
    const gen = (p.line.match(/DDR\s?([345])/i) || [])[1];
    const lineBrands = toks.map(t => t.replace(/[\[\]]/g, '')).filter(t => BRANDS.has(t) && !GENERIC.has(t));
    if (!gen || (p.cat && p.cat !== 'RAM') || !lineBrands.length) return null;
    const optOk = q => !p.cap || String(q.opt).replace(/\s/g, '').toUpperCase() === p.cap;
    const low = it => { const ps = it.prices.filter(q => q.price != null && optOk(q)).map(q => q.price); return ps.length ? Math.min(...ps) : Infinity; };
    const g = db.items.filter(it => it.cat === 'RAM' && new RegExp('DDR' + gen, 'i').test(it.name) && (!p.cap || it.prices.some(optOk))
      && lineBrands.some(b => it.search.includes(b) || (toEnglish(b) && toEnglish(b).split(' ').some(e => e && it.search.includes(e)))))
      .sort((a, b) => low(a) - low(b));
    return g.length ? { ...p, cat: 'RAM', cands: g.slice(0, 8).map(it => ({ it, s: 0.5 })), guess: true } : null;
  }
  const NO_CHEAP = new Set(['그래픽카드', '메인보드', '파워서플라이']);
  // 원문에 그 제품의 제조사 이름(영문·한글 별명 포함)이 있는지
  // 1.2.1: 한글로 적은 제조사(기가바이트·아수스 등)도 영문 이름으로 바꿔서 확인
  const brandIn = (it, line) => { const l = String(line || '').toLowerCase().replace(/\s+/g, ''), e = (toEnglish(String(line || '').toLowerCase()) || '').replace(/\s+/g, ''); return (it.brandKeys || []).some(b => b && (l.includes(b) || (e && e.includes(b)))); };
  // 1.7.2.4: 줄여 적은 이름 — 분류마다 흔히 생략하는 말을 양쪽에서 빼고, 남은 단어가 서로 똑같은 제품이 하나뿐이면 그 제품으로 확정
  //   뺀 말 중 규격(용량·ATX 버전·80PLUS 등급·모듈러·BTF·ARGB)은 따로 기억해 두고, 원문에 적힌 규격이 제품과 다르면 확정하지 않음
  const SLIM = {
    '그래픽카드': [[/ (지포스|라데온|geforce|radeon|rtx|gtx|rx)(?= )/g], [/ (gddr\d|g?d[4-7])x?(?= )/g], [/ (\d{1,2})\s?gb?(?= )/g, 'gb']],
    '메인보드': [[/[ \/](?:ddr4|d4)(?= )/g, 'd4']],
    'SSD': [[/ (m\.2|nvme|ssd)(?= )/g]],
    'RAM': [[/ (?:패키지)(?= )/g, 'pkg'], [/ \d{1,3}\s?gb?(\s?[x×*]\s?\d)?(?= )/g], [/ [x×*]\s?\d(?= )/g]],
    '파워서플라이': [[/ 80\s?plus\s?(스탠다드|스탠더드|화이트|브론즈|실버|골드|플래티넘|티타늄|standard|white|bronze|silver|gold|platinum|titanium)?(?= )/g, 'grade'], [/ atx\s?(\d\.\d)(?= )/g, 'atx'], [/ ((?:풀|세미)?\s?모듈러)(?= )/g, 'mod']],
    '케이스': [[/ (강화유리)(?= )/g], [/ (?:btf)(?= )/g, 'btf']],
    'CPU쿨러': [[/ (?:a-?)?rgb(?= )/g, 'argb']]
  };
  const GRADE_KO = { standard: '스탠다드', '스탠더드': '스탠다드', white: '스탠다드', '화이트': '스탠다드', bronze: '브론즈', silver: '실버', gold: '골드', platinum: '플래티넘', titanium: '티타늄' };
  function slimWords(cat, text) {
    let t = ' ' + String(text || '').toLowerCase().replace(/[()\[\]{}|,]/g, ' ').replace(/(ddr[45])\s+(?=\d{4})/g, '$1-');
    if (cat === '그래픽카드') t = t.replace(/(rtx|gtx|rx)\s?(\d{4})/g, ' $1 $2 ').replace(/(\d{4})\s?(ti|super|xtx|xt|gre)(?![a-z0-9])/g, '$1 $2 ');
    t = t.replace(/\s+/g, ' ') + ' ';
    if (cat !== '파워서플라이') t = t.replace(/ 화이트(?= )/g, ' white').replace(/ 블랙(?= )/g, ' black');
    t = t.replace(/ 갤럭시 galax /g, ' galax ');
    const at = {};
    for (const [re, k] of SLIM[cat]) t = t.replace(re, (m, g) => { if (k) at[k] = (typeof g === 'string' ? GRADE_KO[g] || g : '1').replace(/\s/g, ''); return ''; });
    if (cat === '파워서플라이') t = t.replace(/ 화이트(?= )/g, ' white').replace(/ 블랙(?= )/g, ' black');
    return { key: [...new Set(t.split(' ').filter(Boolean))].sort().join(' '), at };
  }
  function slimHit(db, p) {
    const cats = p.cat ? (SLIM[p.cat] ? [p.cat] : []) : Object.keys(SLIM);
    if (!cats.length) return null;
    if (!db.slim) { db.slim = {}; db.items.forEach(it => { if (!SLIM[it.cat]) return; const k = slimWords(it.cat, it.name); const m = it.cat + '|' + k.key; (db.slim[m] = db.slim[m] || []).push({ it, at: k.at }); }); }
    const tail = v => v.replace(/\*\s?\d+\s?(?:개|ea)?(?=\s|$)|\s[x×]\s?\d{1,2}\s*$|\s\d{1,2}\s?(?:개|ea)\s*$/gi, ' ');
    const raw = String(p.line || '').replace(LABEL, ''), src = [raw, tail(raw), tail(raw.replace(NOISE, ' ').replace(VENDORS, ' '))];   // 'TWIN X2'처럼 이름 끝의 x2는 개수가 아닐 수 있어 그대로 먼저 봄
    for (const v of src.slice()) { const en = v.split(/\s+/).map(w => (/[가-힣]/.test(w) && !/^(화이트|블랙|지포스|라데온)$/.test(w) && toEnglish(w.toLowerCase())) || w).join(' '); if (en !== v) src.push(en); }
    for (const v of [...new Set(src)]) {
      const g = [];
      for (const c of cats) {
        const f = slimWords(c, v);
        for (const x of db.slim[c + '|' + f.key] || []) if (Object.keys(f.at).every(k => k === 'pkg' || (k === 'mod' && f.at[k] === '모듈러' ? x.at.mod : x.at[k] === f.at[k]))) g.push({ x, f });
      }
      if (g.length === 1) return g[0].x.it;
      if (g.length > 1) {   // 여러 개면, 원문에 안 적은 규격이 제품에도 없는 쪽이 하나뿐일 때만 (D4를 안 적은 보드 = DDR5 보드, BTF를 안 적은 케이스 = 일반판)
        const same = g.filter(({ x, f }) => Object.keys(x.at).every(k => k === 'gb' || k in f.at) && Object.keys(f.at).every(k => k in x.at));
        if (same.length === 1 && !('gb' in same[0].x.at && !('gb' in same[0].f.at))) return same[0].x.it;
        return null;
      }
    }
    return null;
  }
  function matchLine(db, line) {
    // 1.2.0: 칩셋 등급이 다음 단어와 붙은 표기 'RTX 5060 TiGAMING DUO' → '5060 Ti GAMING DUO'
    line = String(line || '').replace(/(\d{4}\s?)(Ti|XTX|XT|GRE|SUPER)(?=[A-Za-z가-힣]{2})/g, '$1$2 ')
      .replace(/(?:(MWE)\s*)?(GOLD|BRONZE)(\d{3,4})\s*(V\d)?\s*(?=ATX\s?\d)/gi, (m, a, b, c, d) => [a, b, c, d].filter(Boolean).join(' ') + ' ').replace(/(ATX\s?[23]\.\d)(?=80\s?PLUS)/gi, '$1 ');   // 1.5.3: 'MWEGOLD750V3ATX3.180PLUS'
    const p = parseLine(expandShort(line));
    if (!p.text || p.text.length < 2) return null;
    const toks = tokenize(p.text), stoks = toks.map(shape);
    // [AMD], [ASUS], [COOLER MASTER] 처럼 제조사 이름만 있는 줄은 제품이 아님 (다음 줄과 합쳐서 판단)
    // 두 단어 제조사([COOLER MASTER], [LIAN LI] 등)만 있는 줄도 제조사 줄로 봄 (OCR이 괄호를 빠뜨리거나 (·I로 읽어도)
    const multiBrand = /^[\[(|il1]?\s*(cooler\s*master|be\s*quiet!?|fractal\s*design|lian\s*li|thermal\s*take|deep\s*cool|team\s*group|western\s*digital|sk\s*hynix|super\s*flower|silicon\s*power|thermal\s*right|phanteks)\s*[\])|il1]?$/i.test(p.text.trim());
    if (multiBrand || toks.every(t => BRANDS.has(t.replace(/[\[\]]/g, '')) || GENERIC.has(t.replace(/[\[\]]/g, '')) || /^[^a-z0-9가-힣]+$/.test(t))) {
      const genericOnly = !multiBrand && toks.every(t => GENERIC.has(t.replace(/[\[\]]/g, '')) || /^[^a-z0-9가-힣]+$/.test(t));   // "PLUS (블랙)"처럼 제조사 없이 일반 단어만
      const rg = ramGuess(db, p, toks); if (rg) return rg;
      return { ...p, cands: [], weak: true, brandOnly: true, genericOnly, cat: p.cat };
    }
    const pool = p.cat ? db.items.filter(it => it.cat === p.cat) : db.items;
    let cands = pool.map(it => ({ it, s: scoreItem(it, toks, stoks) })).filter(x => x.s > 0.25);
    // 1.1.24: 이름 글자만 보고 짐작한 분류(예: 'FROZN A620'의 A620 → 메인보드)에서 못 찾으면 전체에서 다시 찾음
    //   (짐작한 분류의 최고점보다 다른 분류 제품이 훨씬 잘 맞으면 그쪽으로)
    if (p.hinted && pool !== db.items) {
      const all = db.items.filter(it => it.cat !== p.cat).map(it => ({ it, s: scoreItem(it, toks, stoks) })).filter(x => x.s > 0.25);
      const top = a => a.reduce((m, x) => Math.max(m, x.s), 0);
      if (all.length && top(all) >= 0.8 && top(all) > top(cands) + 0.2) { cands = all; p.cat = all.reduce((m, x) => x.s > m.s ? x : m).it.cat; }
    }
    // SSD는 용량까지 맞는 행을 우선 (OCR로 1TB가 118처럼 읽혀도 모양으로 비교)
    cands.forEach(x => { if (x.it.cat !== 'SSD') return; const c = (x.it.specs.find(([h]) => h === '용량') || [])[1]; if (c && (c === p.cap || stoks.includes(shape(c)))) x.s += 0.15; });
    cands.forEach(x => { if (x.it.cat !== 'SSD' && x.it.prices.some(q => q.price !== null)) x.s += 0.02; });
    // 제품명을 그대로 적은 줄이면 그 제품을 우선 (9950X가 9950X3D·9950X3D2와 동점이 되는 경우 등)
    const flat = v => String(v || '').toLowerCase().replace(/[\s\[\](){}]/g, '');
    const lineFlat = flat(norm(p.line || '').replace(LABEL, ''));   // 색상까지 그대로 비교 (p.text는 색상을 뺀 글자)
    // 12/25(1.4.1.3): 제품명 뒤에 개수('x3', '*2', '3개')가 붙은 줄도 개수를 떼면 제품명 그대로인지 봄 (개수까지 합쳐 그대로인 이름이 있으면 그쪽이 먼저)
    const lineFlatN = flat(norm(p.line || '').replace(LABEL, '').replace(/(?:\s+[x×]\s?\d{1,2}|\s*\*\s?\d{1,2}|\s+\d{1,2}(?=\s?(?:개|ea|장)))\s*(?:개|ea|장)?\s*$/i, ''));
    const sameName = v => cands.some(x => flat(x.it.name) === v || flat(x.it.alias) === v);
    const nameFlat = lineFlatN !== lineFlat && lineFlatN.length >= 6 && !sameName(lineFlat) && sameName(lineFlatN) ? lineFlatN : lineFlat;
    if (nameFlat.length >= 6) cands.forEach(x => { if (flat(x.it.name) === nameFlat || flat(x.it.alias) === nameFlat) { x.s += 0.1; x.exact = true; } });   // 1.1.30: 그대로 일치하면 아래 '가장 싼 후보'로 바꾸지 않음 (14700K → 14700KF 방지)
    // 원문에 제조사 이름이 있는데 후보에 없으면 감점 (예: LEXAR 램 → FASTRO 램 방지)
    const lineBrands = toks.map(t => t.replace(/[\[\]]/g, '')).filter(t => BRANDS.has(t) && !GENERIC.has(t));
    if (lineBrands.length) cands.forEach(x => {
      const ok = lineBrands.some(b => x.it.search.includes(b) || (toEnglish(b) && toEnglish(b).split(' ').some(e => e && x.it.search.includes(e))));
      if (!ok) x.s -= 0.4;   // 1.1.30: 0.15 → 0.4 (짧은 이름 보너스가 제조사 불일치를 이기지 않게)
    });
    {   // 다른 후보에는 있는데 이 후보에는 없을 때만 (다른 칸 글자가 섞인 줄의 엉뚱한 숫자는 무시)
      const has = (it, t, i) => hasTok(it, t) || (stoks[i].length >= 3 && (it.shape || (it.shape = shape(it.search))).includes(stoks[i])) || (/^\d{3,4}w$/.test(t) && new RegExp('[a-z]' + t.slice(0, -1) + '(?!\\d)').test(it.search));   // PN850M의 850 = 850W
      const dis = toks.map((t, i) => i).filter(i => cands.some(x => isDistinct(x.it.cat, toks[i]) && has(x.it, toks[i], i)));
      cands.forEach(x => { if (dis.some(i => isDistinct(x.it.cat, toks[i]) && !has(x.it, toks[i], i))) x.s -= 0.2; });
    }
    {   // 1.5.3: CPU 모델 번호가 이름에 그대로 있는 제품이 있으면, 뒤에 글자가 더 붙은 제품은 감점 (250K Plus가 더 싼 250KF Plus로 잡히던 것)
      const ws = it => it.words || (it.words = new Set(tokenize(it.search))), num = toks.filter(t => /^(2\d{2}|\d{4,5})[a-z0-9]{0,5}$/.test(t));
      const ex = num.filter(t => cands.some(x => x.it.cat === 'CPU' && ws(x.it).has(t)));
      if (ex.length) cands.forEach(x => { if (x.it.cat === 'CPU' && ex.some(t => !ws(x.it).has(t) && x.it.search.includes(t))) x.s -= 0.2; });
    }
    // 1.2.0: 그래픽카드 칩셋 등급(Ti·SUPER·XT·XTX·GRE)이 원문에 없는데 후보에만 있으면 감점 (RTX 5060 게이밍 트리오 → 5060 Ti 방지)
    { const lt = new Set(tokenize(p.line)); const lsq = String(p.line || '').toLowerCase().replace(/\s+/g, '');
      cands.forEach(x => { if (x.it.cat === '그래픽카드' && x.it.nameToks.some(t => /^(ti|super|xt|xtx|gre)$/.test(t) && !lt.has(t) && !new RegExp('\\d' + t + '(?![a-z])').test(lsq))) x.s -= 0.3; }); }
    // 원문에 '패키지'가 있으면 튜닝램 패키지 제품을 우선
    if (/패키지/.test(p.line)) cands.forEach(x => { if (x.it.cat === 'RAM') x.s += isPkg(x.it) ? 0.05 : -0.05; });
    // 이름에 색상이 붙는 제품(파워·메인보드·램 등): 원문 색상과 같은 쪽을 우선
    if (p.color) {
      const want = p.color === '화이트' ? /화이트|white/i : /블랙|black/i, other = p.color === '화이트' ? /블랙|black/i : /화이트|white/i;
      cands.forEach(x => { if (want.test(x.it.name)) x.s += 0.05; else if (other.test(x.it.name)) x.s -= 0.05; });
    }
    // 점수가 같으면 이름이 짧은 쪽을 위로 (7500 → 7500X3D보다 7500F: 긴 이름은 원문에 그 표기가 있어야 맞는 것)
    cands.sort((a, b) => (Math.abs(b.s - a.s) > 1e-9 || a.it.cat === 'SSD' ? b.s - a.s : a.it.name.length - b.it.name.length));
    // 제조사 없이 적힌 경우(예: "지포스 RTX 5060 8GB"): 점수가 거의 같은 후보 중 가장 싼 제품을 먼저
    // 1.1.30: 그래픽카드·메인보드·파워는 제조사 없이 적혀도 최저가로 고르지 않음 (세부 모델이 없으면 '찾지 못함'으로)
    if (!lineBrands.length && cands.length > 1 && !NO_CHEAP.has(cands[0].it.cat) && !cands[0].exact) {
      const cheap = x => { const ps = (x.it.prices || []).filter(q => q.price != null).map(q => q.price); return ps.length ? Math.min(...ps) : Infinity; };
      // 이름 길이 차이로 점수가 조금씩 다르므로 넉넉히 비교하되, 원문에 없는 등급 표기(Ti, SUPER 등)가 붙은 제품은 뺌
      const extraKey = x => x.it.nameToks.some(t => KEY_TOKENS.has(t) && !toks.includes(t) && !['oc', 'pro', 'plus', 'max', 'evo', 'v2', 'v3', 'ii', 'iii', 'ice'].includes(t));
      // 숫자 단어는 OCR 모양 보정까지 포함해 맞는지 봄 (SNS000 → SN5000: SN5100이 더 싸다고 앞으로 오지 않게)
      const shapeHit = (it, i) => stoks[i].length >= 3 && (it.shape || (it.shape = shape(it.search))).includes(stoks[i]);
      const numIdx = toks.map((t, i) => i).filter(i => /\d/.test(toks[i]));
      const exact = numIdx.filter(i => hasTok(cands[0].it, toks[i])), loose = numIdx.filter(i => !hasTok(cands[0].it, toks[i]) && shapeHit(cands[0].it, i));
      const tie = cands.filter(x => x.s >= cands[0].s - 0.1 && x.it.cat === cands[0].it.cat && !extraKey(x) && exact.every(i => hasTok(x.it, toks[i])) && loose.every(i => shapeHit(x.it, i)));
      // 1.2.2: 원문의 영문·한글 단어(Air 등)를 더 많이 가진 후보만 남기고 그중 최저가 (단어가 빠진 더 싼 제품으로 가지 않게)
      const wordHits = x => toks.filter(t => /^[a-z가-힣]{3,}$/.test(t) && !GENERIC.has(t) && hasTok(x.it, t)).length;
      const wmax = tie.length > 1 ? Math.max(...tie.map(wordHits)) : 0;
      if (tie.length > 1) tie.splice(0, tie.length, ...tie.filter(x => wordHits(x) === wmax));
      if (tie.length > 1) {
        const best = tie.reduce((a, b) => (cheap(b) < cheap(a) ? b : a));
        if (best !== cands[0] && cheap(best) < Infinity) { cands.splice(cands.indexOf(best), 1); cands.unshift(best); }
      }
    }
    const slim = cands.length && !cands[0].exact ? slimHit(db, p) : null;
    if (slim) { const x = cands.find(c => c.it === slim) || { it: slim, s: 0.9 }; return { ...p, cat: slim.cat, cands: [{ ...x, s: Math.max(x.s, 0.9) }, ...cands.filter(c => c !== x)].slice(0, 8), check: false }; }
    cands = cands.slice(0, 8);
    // 사진 속 글자 조각 같은 쓰레기 줄 거르기: 점수가 충분하고, 3글자 이상 단어가 실제로 하나 이상 맞아야 함
    const hitTok = (it, t, i) => hasTok(it, t) || (/^[가-힣]{2,}$/.test(t) && (it.sq || (it.sq = it.search.replace(/\s+/g, ''))).includes(t)) || ((/\d/.test(t) || t.length >= 5) && stoks[i].length >= 3 && it.shape && it.shape.includes(stoks[i]));
    const looseHit = it => toks.some((t, i) => (t.length >= 3 || /^[가-힣]{2,}$/.test(t)) && !GENERIC.has(t) && !BRANDS.has(t) && /[a-z가-힣]|\d{3}/.test(t) && hitTok(it, t, i));
    // 1.1.30: 스펙만 나타내는 단어(650W, B650M, RTX 5070, 360 등)는 제품 확정 근거에서 뺌
    //   단, 원문에 제조사가 있고 제품명의 단어가 모두 적혀 있으면 확정 (GIGABYTE B650M K, 오쓰 X 쿨러마스터 BRONZE 650 등 모델명이 짧은 제품)
    const lineSq = String(p.line || '').toLowerCase().replace(/\s+/g, '');
    const fullName = it => brandIn(it, p.line) && it.nameToks.filter(t => t.length >= 2 && !/^(화이트|블랙|white|black)$/.test(t)).every(t => lineSq.includes(t) || (toEnglish(t) && lineSq.includes(toEnglish(t).replace(/\s+/g, ''))));
    const shortModel = it => brandIn(it, p.line) && toks.some(t => /^[a-z]{2}$/.test(t) && !/^(oc|pc|hd|tb|gb|mb|wi|bt|ex4)$/.test(t) && !GENERIC.has(t) && !BRANDS.has(t) && (it.words || (it.words = new Set(tokenize(it.search)))).has(t));   // 1.2.0: GALAX EX GAMER의 EX
    // 1.2.1: 제조사 없이 적어도, 원문 단어를 모두 가진 제품이 시트에 하나뿐이고 제품명(제조사 뺀) 단어가 원문에 다 있으면 확정 (예: 'B650M K' → GIGABYTE B650M K)
    const onlyOne = it => toks.length > 0 && toks.every(t => hasTok(it, t)) && pool.filter(x => x.cat === it.cat && toks.every(t => hasTok(x, t))).length === 1
      && it.nameToks.filter(t => !/^(화이트|블랙|white|black)$/.test(t) && !(it.brandKeys || []).includes(t)).every(t => lineSq.includes(t));
    const strongHit = it => fullName(it) || shortModel(it) || onlyOne(it) || toks.some((t, i) => (t.length >= 3 || /^[가-힣]{2,}$/.test(t)) && !GENERIC.has(t) && !BRANDS.has(t) && !isSpecTok(it.cat, t) && /[a-z가-힣]|\d{3}/.test(t) && hitTok(it, t, i));
    // 짧은 모델명(D7, O11, H9 등 영문+숫자 2~3글자)은 제조사·부품 종류가 같이 적혀 있거나, 적힌 단어가 모두 제품명에 있을 때만 확실한 단어로 인정
    const shortHit = it => (p.cat || (toks.length >= 2 && toks.every(t => hasTok(it, t))) || lineBrands.some(b => it.search.includes(b) || (toEnglish(b) && toEnglish(b).split(' ').some(e => e && it.search.includes(e)))))
      && toks.some(t => /^(?=.*[a-z])(?=.*\d)[a-z0-9]{2,3}$/.test(t) && !isSpecTok(it.cat, t) && hasTok(it, t));
    const bestS = cands.reduce((m, x) => Math.max(m, x.s), 0);   // 싼 제품을 앞으로 옮겼어도 인정 기준은 가장 높은 점수로
    const picks = cands.slice(0, 3).map(x => x.it);
    // 1.1.30: 다른 칸 글자가 섞여 점수가 0.5 아래로 내려가도, 확실한 단어가 맞고 2위와 차이가 크면 인정
    const gap = cands.length > 1 ? cands[0].s - Math.max(...cands.slice(1).filter(x => x.it !== cands[0].it).map(x => x.s), 0) : 1;
    const distinctHit = it => toks.some((t, i) => isDistinct(it.cat, t) && t.length >= 4 && hitTok(it, t, i));   // CPU 모델 번호 등 구분 숫자가 맞음
    const enough = bestS >= 0.5 || (bestS >= 0.4 && gap >= 0.15) || (cands.length && bestS >= 0.3 && gap >= 0.2 && distinctHit(cands[0].it));
    if (!cands.length || !enough || !(strongHit(cands[0].it) || shortHit(cands[0].it))) {
      const rg = ramGuess(db, p, toks); if (rg) return rg;
      // 스펙 단어만 맞은 경우(예: '지포스 RTX 5060 8GB', '700W 80PLUS 브론즈'): 억지로 담지 않고 사유와 후보를 같이 넘김
      if (cands.length && enough && looseHit(cands[0].it)) return { ...p, cands: [], weak: true, cat: p.cat || cands[0].it.cat, why: '세부 모델명 미기재', picks };
      // 글자가 많이 깨졌어도 제조사 + 그 제조사 제품 중 하나에만 있는 단어가 맞으면 그 제품으로 (예: [오쓰]/7[786세븐팬 → 오쓰 ULTRA 세븐팬)
      if (lineBrands.length) {
        const brandOk = it => lineBrands.some(b => it.search.includes(b) || (toEnglish(b) && toEnglish(b).split(' ').some(e => e && it.search.includes(e))));
        const uniq = pool.filter(it => brandOk(it) && toks.some(t => t.length >= 3 && !GENERIC.has(t) && !BRANDS.has(t) && /[가-힣]{3,}|[a-z]{4,}/.test(t) && hasTok(it, t)));
        if (uniq.length === 1) return { ...p, cands: [{ it: uniq[0], s: 0.5 }], cat: p.cat || uniq[0].cat, guess: true };
      }
      return { ...p, cands: [], weak: true, cat: p.cat };
    }
    // 1.1.30: 이름이 짧거나 여러 제조사가 같이 쓰는 모델명(DUAL, P12, H9 등)은 원문에 제조사가 있어야 확정
    if (cands[0].it.brandReq && !brandIn(cands[0].it, p.line)) {   // 점수가 비슷한 후보 중 제조사가 맞는 제품이 있으면 그쪽으로
      const alt = cands.find(x => x.s >= cands[0].s - 0.1 && x.it.cat === cands[0].it.cat && (!x.it.brandReq || brandIn(x.it, p.line)) && strongHit(x.it));
      if (alt) { cands.splice(cands.indexOf(alt), 1); cands.unshift(alt); }
    }
    // 1.2.0: 원문에 적힌 제조사와 1위 후보의 제조사가 다르면 확정하지 않음 (이엠텍 STORM X → ASUS DUAL 방지, 시트에 없는 제품일 가능성)
    if (cands[0].it.cat === '그래픽카드' && tokenize(p.line).some(t => BRANDS.has(t) && !GENERIC.has(t)) && !brandIn(cands[0].it, p.line)) return { ...p, cands: [], weak: true, cat: p.cat || cands[0].it.cat, why: '시트에 없는 제품일 수 있음', picks };
    // 1.2.0: 제조사가 안 적혔어도, 원문 단어를 모두 가진 제품이 한 제조사뿐이면 확정 (B850M GAMING X WIFI6E → GIGABYTE, MWE GOLD 850 V3 → 쿨러마스터)
    //   다른 제조사 제품도 같은 단어를 다 가지면(DUAL, PRIME, B650M K 등) 지금처럼 '제조사 확인 필요'
    if (cands[0].it.brandReq && !brandIn(cands[0].it, p.line)) {
      const T = toks.filter(t => hasTok(cands[0].it, t));
      const key = T.filter(t => !GENERIC.has(t) && !BRANDS.has(t) && !isSpecTok(cands[0].it.cat, t) && !/^\d+(gb|tb|w)?$/.test(t));
      if (onlyOne(cands[0].it) || (key.length && key.some(t => t.length >= 3))) {   // 1.2.1: 시트에 하나뿐인 제품이면 짧은 이름도 확정
        const first = it => (it.name.split(/\s+/)[0] || '').toLowerCase();
        const same = pool.filter(it => it.cat === cands[0].it.cat && T.every(t => hasTok(it, t)));
        // 1.2.1: 후보가 그 제품 하나뿐이거나 색상만 다른 같은 제품이면 '확인 필요' 표시도 하지 않음
        const base = it => it.name.replace(/\s*(블랙|화이트|black|white)\s*/gi, ' ').replace(/\s+/g, ' ').trim();
        if (same.length && new Set(same.map(first)).size === 1) return { ...p, cands, cat: p.cat || cands[0].it.cat, check: new Set(same.map(base)).size > 1 };
      }
    }
    if (cands[0].it.brandReq && !brandIn(cands[0].it, p.line)) return { ...p, cands: [], weak: true, cat: p.cat || cands[0].it.cat, why: '제조사 확인 필요', picks };
    // 1.2.0: 그래픽카드·메인보드·파워를 제조사 없이 적었는데, 원문 단어를 다 가진 제품이 여러 제조사에 있으면 확정하지 않음
    //   (예: 'RTX 5060 DUAL OC 8GB' → ASUS DUAL·PALIT DUAL 둘 다 해당 → '제조사 확인 필요')
    if (NO_CHEAP.has(cands[0].it.cat) && !brandIn(cands[0].it, p.line) && !tokenize(p.line).some(t => BRANDS.has(t) && !GENERIC.has(t))) {
      const T = toks.filter(t => hasTok(cands[0].it, t));
      const first = it => (it.name.split(/\s+/)[0] || '').toLowerCase();
      const same = pool.filter(it => it.cat === cands[0].it.cat && T.every(t => hasTok(it, t)));
      if (new Set(same.map(first)).size > 1) return { ...p, cands: [], weak: true, cat: p.cat || cands[0].it.cat, why: '제조사 확인 필요', picks: cands.slice(0, 3).map(x => x.it) };
    }
    // 1.1.30: 분류 이름 없이 적힌 줄에서 1위와 비슷한 점수의 다른 종류 부품이 있으면(ASUS TUF GAMING, MSI MAG 등) 보류
    if (!p.cat) { const o = cands.find(x => x.it.cat !== cands[0].it.cat); if (o && cands[0].s - o.s < 0.05) return { ...p, cands: [], weak: true, cat: '', why: '부품 종류 확인 필요', picks: [cands[0].it, o.it] }; }
    return { ...p, cands, cat: p.cat || (cands[0] && cands[0].it.cat) || '', check: bestS < 0.8 || !strongHit(cands[0].it) };   // 1.1.30: 규격 숫자만 맞은 경우도 확인 필요
  }

  // 요약 줄(예: R7-9800X3D / RX9070 XT / 32GB / 1TB)은 건너뜀
  const isSummary = l => (l.match(/\s\/\s|\/\s|\s\//g) || []).length >= 2 && !LABEL.test(l);
  const top = m => (m && m.cands[0] ? m.cands[0].s : 0);

  function applyAliases(db, text) {
    let t = String(text || '');
    for (const [from, to] of (db.rules && db.rules.aliases) || []) {
      const re = new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s*'), 'gi');
      t = t.replace(re, to);
    }
    return t;
  }

  function matchText(db, text) {
    text = applyAliases(db, String(text || '').replace(/(?<![a-z])(?!(?:1\d\d|2[0-4]\d)\s?V\b)(\d{3,4})\s?(?:\\\/\\\/|\\\/|VV|V\/|W\\\/|VW|IW|V)(?![a-z0-9])/gi, '$1W').replace(/(?<=[a-z0-9]\s)(?:Il|lI|ll|1I|I1|Ii|iI)(?![a-z0-9])/gi, 'II'));   // OCR이 W를 \/ 나 VV로 읽은 경우
    // 사진 속 글자 조각(예: "2205 2", "IS", "ot")은 버림: 의미 있는 단어가 하나도 없으면 조각으로 봄
    const meaningful = l => /[a-z]{3,}|[가-힣]{2,}|[a-z]+\d+|\d+[a-z]+/i.test(l);
    // 빈 줄은 칸 경계(§)로 남겨서 다른 칸의 줄과 이어 붙지 않게 함
    // 1.2.0: SSD 속도 문구 '[순차읽기/쓰기 : 7400/6700 (MB/s)]'는 그 부분만 지움 (예전엔 '순차 읽기'가 든 줄을 통째로 버려 같은 줄의 SSD 이름까지 사라짐)
    const SEQ_RW = /[\[(]?\s*순차\s*(읽기|쓰기)(\s*\/\s*(읽기|쓰기))?\s*[:：]?\s*[\d,.]+\s*(MB\/?s)?(\s*\/\s*[\d,.]+)?\s*(\(?\s*MB\/?s\s*\)?)?\s*[\])]?/gi;
    const lines = String(text || '').split(/\r?\n|;/).map(l => l.replace(SEQ_RW, ' ').replace(/\s{2,}/g, ' ').trim()).map(l => (l === '' ? '§' : l))
      .filter(l => l === '§' || (l.length >= 2 && !isSummary(l) && (meaningful(l) || /^-{3,}$/.test(l))));
    // "메모리", "저장장치" 같은 칸 제목만 있는 줄은 다음 제품의 분류 힌트로 씀
    const HEAD = [['시스템팬', /^(시스템\s*(팬|쿨러)|케이스\s*팬|쿨링\s*팬|팬|fans?)$/i], ['CPU쿨러', /^(cpu\s*)?쿨러$|^cooler$/i], ['CPU', /^(cpu|프로세서)$/i], ['메인보드', /^(메인\s*보드|마더\s*보드|m\/b)$/i], ['RAM', /^(ram|램|메모리)$/i],
      ['그래픽카드', /^(그래픽\s*카드|vga|gpu)$/i], ['SSD', /^(ssd|저장\s*장치|스토리지)$/i], ['파워서플라이', /^(파워(\s*서플라이)?|psu)$/i], ['케이스', /^(케이스|case)$/i]];
    const STOP = /^(서비스|기타|os|운영\s*체제|a\/s|조립비?|배송|사은품|-{3,})$/i;
    const isHead = l => !!headCat(l) || STOP.test(squash(l)) || SKIPHEAD.test(squash(l).replace(/\s*\[[^\]]*\]$/, ''));
    const squash = l => { const t = l.replace(/[:：\s]+$/, '').trim(); return /^[가-힣\s]+$/.test(t) ? t.replace(/\s+/g, '') : t; };   // "저 장 장치" → "저장장치"
    // "프로세서 [CPU]", "그래픽카드 [VGA]", "MAINBOARD" 같은 칸 제목: 단어가 모두 부품 종류 이름이면 제목으로 봄
    const HEADWORD = { 'cpu': 'CPU', '프로세서': 'CPU', '쿨러': 'CPU쿨러', 'cooler': 'CPU쿨러', '메인보드': '메인보드', 'm/b': '메인보드', 'mainboard': '메인보드', 'motherboard': '메인보드',
      '그래픽카드': '그래픽카드', 'vga': '그래픽카드', 'gpu': '그래픽카드', '메모리': 'RAM', 'ram': 'RAM', 'memory': 'RAM', '저장장치': 'SSD', 'ssd': 'SSD', 'storage': 'SSD',
      '케이스': '케이스', 'case': '케이스', '파워': '파워서플라이', 'power': '파워서플라이', 'psu': '파워서플라이', '팬': '시스템팬', 'fan': '시스템팬', '시스템팬': '시스템팬', '쿨링팬': '시스템팬' };
    const headCat = l => {
      const h = HEAD.find(([, re]) => re.test(squash(l))); if (h) return h[0];
      const ws = squash(l).toLowerCase().replace(/[\[\]()]/g, ' ').split(/\s+/).filter(Boolean);
      if (!ws.length || ws.length > 3) return '';
      const cats = ws.map(w => HEADWORD[w]); if (cats.some(x => !x)) return '';
      return cats.includes('CPU쿨러') ? 'CPU쿨러' : cats[cats.length - 1];
    };
    const FAN_WORD = /^(\d+(mm|개|ea|x|rpm|핀|pin)?|x[1-9]\d?|led|pwm|fans?|cooling|쿨링|쿨링팬|시스템팬|팬|기본|기본팬|전면|후면|상단|하단|측면|포함|장착|usb|case|케이스|리버스|reverse|무선|wireless)$/i;   // 모델명이 아닌 팬 설명 단어
    // 부품이 아닌 칸 제목: 그 아래 줄은 다음 제목까지 건너뜀
    const SKIPHEAD = /^(fan|팬|시스템\s*팬|o\/s|os|운영체제(\s*\[os\])?|service|서비스|a\/s|배송|기타|무선랜|사운드)$/i;
    const same = (a, b) => a && b && a.cands[0] && b.cands[0] && a.cands[0].it === b.cands[0].it;
    const out = [];
    let pending = '', section = 0, skipping = false;
    const SERVICE = /무상|a\/s|as\s*지원|출장|방문|배송|설치|직영|보증|업데이트|※|미장착|상품코드|운영체제|free\s*dos|윈도우\s*미탑재|순차\s*읽기|제품\s*사양|\d+\s*[x×]\s*\d+\s*[x×]\s*\d+/i;   // 서비스·안내 문구, 치수
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] === '§') { pending = ''; skipping = false; continue; }
      const hc = headCat(lines[i]); if (hc) { pending = hc; skipping = false; continue; }
      if (SKIPHEAD.test(squash(lines[i]).replace(/\s*\[[^\]]*\]$/, ''))) { pending = ''; skipping = true; continue; }
      if (skipping) continue;
      if (/^-{3,}$/.test(lines[i])) { section++; pending = ''; skipping = false; continue; }   // 두 번째 읽기 결과 구분선
      if (/^\s*(o\/s|os|service|서비스|a\/s)\s*[:：]/i.test(lines[i])) continue;           // "OS : …" 처럼 부품이 아닌 줄
      if (/^\s*(fan|팬)\s*[:：]/i.test(lines[i])) {
        // 12/25: 'FAN : 기본 쿨링팬 3개'·'FAN : 120mm ARGB x4'는 케이스 기본 팬 설명이라 건너뛰고, 제조사와 모델명이 적힌 시스템팬만 담음
        const l = lines[i].replace(/^\s*(fan|팬)\s*[:：]\s*/i, '시스템팬 : '), m = matchLine(db, l), it = m && m.cands.length && m.cands[0].it;
        if (it && it.cat === '시스템팬' && brandIn(it, l) && tokenize(parseLine(l).text).some(t => t.length >= 2 && !FAN_WORD.test(t) && !BRANDS.has(t) && !GENERIC.has(t) && !(it.brandKeys || []).includes(t) && (hasTok(it, t) || (toEnglish(t) && hasTok(it, toEnglish(t)))))) { m.orig = lines[i]; m.section = section; out.push(m); pending = ''; }
        continue;
      }
      if (STOP.test(squash(lines[i])) || SERVICE.test(lines[i])) { pending = ''; continue; }
      const pendingWas = pending;
      let cur = pending ? `${pending} : ${lines[i]}` : lines[i];
      let m1 = matchLine(db, cur), joined = 0;
      // 칸 제목 힌트(위쪽의 '파워', '쿨러' 등)는 참고만: 힌트 종류로 못 찾았는데 힌트 없이 확실히 찾아지면 그쪽을 씀
      //   (사양표 칸 순서와 읽은 순서가 어긋나 '쿨러 칸' 아래에 파워 이름이 오는 경우 등)
      if (pending && !(m1 && m1.cands.length && top(m1) >= 0.5)) {
        const m0 = matchLine(db, lines[i]);
        if (m0 && m0.cands.length && top(m0) >= 0.5) { m1 = m0; cur = lines[i]; }
      }
      // 제품명이 여러 줄로 나뉜 경우: 다음 줄을 붙였을 때 같은 제품이거나 더 잘 맞으면 이어 붙임 (최대 3줄 추가)
      while (i + 1 < lines.length && joined < 3 && lines[i + 1] !== '§' && !LABEL.test(lines[i + 1]) && !isHead(lines[i + 1])) {
        const nxt = lines[i + 1];
        const m2 = matchLine(db, nxt), mc = matchLine(db, cur + ' ' + nxt);
        if (!mc) break;
        const p2 = parseLine(nxt);
        const cat2 = p2.cat || (m2 && m2.cands.length && top(m2) >= 0.5 ? m2.cands[0].it.cat : '');
        const curCat = m1 && m1.cands.length ? m1.cands[0].it.cat : '';
        const otherCat = cat2 && curCat && cat2 !== curCat;               // 다음 줄이 다른 종류 부품이면 합치지 않음
        const better = top(mc) >= 0.5 && top(mc) > Math.max(top(m1), top(m2)) + 0.04;
        // 다음 줄이 혼자서 '확실한 다른 제품'인지: 점수가 높고 1·2위 후보 차이가 뚜렷해야 함
        const sure2 = m2 && m2.cands.length && top(m2) >= 0.8 && (!m2.cands[1] || top(m2) - m2.cands[1].s >= 0.03);
        const continues = same(mc, m1) && !otherCat && (!sure2 || same(m2, m1));
        // 용량·개수만 있는 줄(예: 32GB(16GBx2))은 앞 줄에 붙임
        const attrOnly = m1 && m1.cands.length && /^[\s\d.()\[\]x×*+\/,~-]*(?:\d\s?(?:GB|TB|개)[\s\d.()\[\]x×*+\/,~GBTgbt개-]*)$/i.test(nxt);
        // 앞 줄이 혼자서는 거의 안 맞고(사진 속 영문 등) 다음 줄과 합치면 맞는 경우
        const weakLead = ((!m1 || top(m1) < 0.45) && top(mc) >= 0.5 && !otherCat) || (m1 && m1.brandOnly && joined === 0);   // 제조사 이름 줄은 다음 줄과 항상 합침
        const fragment = m2 && m2.genericOnly && !LABEL.test(nxt) && (!p2.cat || !curCat || p2.cat === curCat);   // "PLUS (블랙)", "M.2 NVMe"처럼 일반 단어뿐인 줄은 앞 제품명의 일부
        if (m2 && m2.brandOnly && !m2.genericOnly && !(m1 && m1.brandOnly && !m1.genericOnly)) break;   // 제조사 이름 줄은 새 제품의 시작
        // 다음 줄이 같은 종류 제품의 세부 이름(예: "ICE")이라 합쳐도 점수가 거의 그대로면 이어 붙임
        const mcCat = mc.cands.length ? mc.cands[0].it.cat : '';
        const refine = curCat && mcCat === curCat && !otherCat && !sure2 && top(mc) >= top(m1) - 0.02 && !(m2 && m2.brandOnly);
        // 앞 줄만으로는 비슷한 후보가 여럿(예: 같은 시리즈의 650W·750W·850W)인데, 다음 줄을 붙이면 그중 하나로 좁혀지는 경우
        const narrow = m1 && m1.cands.length > 1 && mc.cands.length && !otherCat && !sure2 && !(m2 && m2.brandOnly && !m2.genericOnly)
          && m1.cands.some(x => x.it === mc.cands[0].it && x.s >= top(m1) - 0.03);
        // 앞 줄도 못 찾았고 다음 줄도 못 찾는 짧은 줄이면(예: "잘만 N3O 백사심" + "PLUS (블랙)") 한 줄로 묶어 '찾지 못함'에 보여줌
        const missTail = !(m1 && m1.cands.length) && !(m2 && m2.cands.length) && !(m2 && m2.brandOnly && !m2.genericOnly) && !p2.cat && tokenize(p2.text).length <= 3 && !(mc.cands.length);
        if (!(better || (continues && !otherCat) || attrOnly || weakLead || fragment || refine || narrow || missTail)) break;
        cur = cur + ' ' + nxt; m1 = mc; i++; joined++;
      }
      if (pendingWas && cur.startsWith(pendingWas + ' : ') && !(m1 && m1.cands.length && top(m1) >= 0.5)) {   // 여러 줄을 합친 뒤에도 힌트 없이 다시 한 번
        const bare = cur.slice(pendingWas.length + 3), m0 = matchLine(db, bare);
        if (m0 && m0.cands.length && top(m0) >= 0.5) { m1 = m0; cur = bare; }
      }
      if (m1 && m1.cands.length) pending = '';   // 제품을 찾을 때까지 칸 제목 힌트 유지 (사진 속 글자 조각은 건너뜀)
      if (m1) { m1.orig = cur.replace(/^\S+\s:\s/, pendingWas ? '' : '$&'); m1.section = section; out.push(m1); }
    }
    out.forEach(m => { if (m.cands[0]) m.count = fanLineCount(m.cands[0].it, m); });   // 시스템팬 두 자리 개수
    return out;
  }


  // ===== OCR 단어 위치로 칸(열)을 나눠 줄을 다시 만들기 =====
  // words: [{ t, x0, y0, x1, y1, c }], width: 이미지 너비
  function wordsToText(words, width) {
    words = words.filter(w => w.t && w.t.trim());
    if (!words.length) return '';
    const hs = words.map(w => w.y1 - w.y0).sort((a, b) => a - b), medH = hs[Math.floor(hs.length / 2)] || 10;
    // 작은 안내 문구 제외. 신뢰도 낮은 단어는 바로 옆(같은 줄)에 확실한 단어가 있을 때만 남김 (굵은 한글 글꼴은 신뢰도가 낮게 나옴)
    words = words.filter(w => (w.y1 - w.y0) >= medH * 0.5);
    words = words.filter(w => w.c >= 25 || (w.c >= 5 && words.some(o => o !== w && o.c >= 60 && Math.abs((o.y0 + o.y1) - (w.y0 + w.y1)) < medH && Math.min(Math.abs(o.x0 - w.x1), Math.abs(w.x0 - o.x1)) < medH * 3)));
    // 1) 같은 높이의 단어를 한 줄로
    words.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
    const rows = [];
    for (const w of words) {
      const cy = (w.y0 + w.y1) / 2, r = rows[rows.length - 1];
      if (r && Math.abs(cy - r.cy) < medH * 0.6) { r.ws.push(w); r.cy = (r.cy * (r.ws.length - 1) + cy) / r.ws.length; } else rows.push({ cy, ws: [w] });
    }
    // 2) 한 줄 안에서 간격이 크게 벌어진 곳은 다른 칸으로 보고 나눔
    const gapMin = Math.max(medH * 1.1, width * 0.02);
    const segs = [];
    let maxSeg = 1, model = null;
    for (const r of rows) {
      r.ws.sort((a, b) => a.x0 - b.x0);
      const parts = [[r.ws[0]]];
      for (let i = 1; i < r.ws.length; i++) { if (r.ws[i].x0 - r.ws[i - 1].x1 > gapMin) parts.push([r.ws[i]]); else parts[parts.length - 1].push(r.ws[i]); }
      // 한글은 글자마다 단어로 나뉘어 나올 때가 많음: 간격이 좁으면 띄우지 않고 붙임 ("라 이 젠" → "라이젠")
      const HAN = /^[가-힣]+$/;
      const spaceBefore = (a, w) => {
        if (w.lid && w.lid === a.lid && w.sp != null) return w.sp;            // OCR 엔진이 알려준 띄어쓰기
        if (HAN.test(a.t) && HAN.test(w.t) && (a.t.length === 1 || w.t.length === 1) && w.x0 - a.x1 < medH * 0.5) return false;   // 한글 낱글자
        return true;
      };
      const joinWords = p => p.reduce((s, w, i) => s + (i && spaceBefore(p[i - 1], w) ? ' ' : '') + w.t, '');
      const ps = parts.map(p => ({ cy: r.cy, cx: (p[0].x0 + p[p.length - 1].x1) / 2, x0: p[0].x0, x1: Math.max(...p.map(w => w.x1)), t: joinWords(p) }));
      segs.push(...ps);
      if (ps.length > maxSeg) { maxSeg = ps.length; model = ps; }
    }
    // 칸이 하나뿐이면 원래 순서 그대로
    if (maxSeg === 1) return segs.map(s => s.t).join('\n');
    // "CPU | 제품명 | 수량" 같은 표 형식(왼쪽 칸이 부품 종류)은 줄 순서대로 이어 붙임
    const multi = rows.filter(r => segs.filter(s => s.cy === r.cy).length > 1);
    const labelLeft = multi.filter(r => { const first = segs.find(s => s.cy === r.cy); return first && LABEL.test(first.t + ' '); }).length;
    if (multi.length >= 2 && labelLeft >= multi.length * 0.5) return rows.map(r => segs.filter(s => s.cy === r.cy).map(s => s.t).join(' : ')).join('\n');
    // 3) 칸 나누기: 조각들의 가로 범위가 겹치는 것끼리 한 칸(띠)으로 묶음 (왼쪽 정렬·가운데 정렬 모두)
    let centers = null;
    const narrowSegs = segs.filter(s => s.x1 - s.x0 <= (width / maxSeg) * 1.15).sort((a, b) => a.x0 - b.x0);
    const bands = [];
    for (const s of narrowSegs) { const b = bands[bands.length - 1]; if (b && s.x0 <= b.x1 + medH * 0.5) b.x1 = Math.max(b.x1, s.x1); else bands.push({ x0: s.x0, x1: s.x1 }); }
    if (bands.length >= 2 && bands.length <= maxSeg + 1) {
      for (const s of segs) {
        let k = -1, best = 0;
        bands.forEach((b, j) => { const ov = Math.min(b.x1, s.x1) - Math.max(b.x0, s.x0); if (ov > best) { best = ov; k = j; } });
        if (k < 0) bands.forEach((b, j) => { if (k < 0 || Math.abs(s.cx - (b.x0 + b.x1) / 2) < Math.abs(s.cx - (bands[k].x0 + bands[k].x1) / 2)) k = j; });
        s.col = k;
      }
      centers = bands.map(b => (b.x0 + b.x1) / 2);
    } else {
      // 가장 많이 나뉜 줄의 칸 위치를 기준으로 모든 조각을 가까운 칸에 배정
      centers = model.map(s => s.cx);
      for (let it = 0; it < 3; it++) {   // 칸 중심을 조금씩 보정
        const sum = centers.map(() => 0), cnt = centers.map(() => 0);
        for (const s of segs) { let k = 0; centers.forEach((c, j) => { if (Math.abs(s.cx - c) < Math.abs(s.cx - centers[k])) k = j; }); s.col = k; sum[k] += s.cx; cnt[k]++; }
        centers.forEach((c, j) => { if (cnt[j]) centers[j] = sum[j] / cnt[j]; });
      }
    }
    const out = [];
    centers.map((c, j) => j).sort((a, b) => centers[a] - centers[b]).forEach(j => {
      // 같은 칸 안에서도 위아래 간격이 크게 벌어지면(사진이 끼어 있는 카드형) 다른 제품으로 보고 빈 줄을 넣음
      let prevCy = null;
      segs.filter(s => s.col === j).sort((a, b) => a.cy - b.cy).forEach(s => { if (prevCy !== null && s.cy - prevCy > medH * 3) out.push(''); out.push(s.t); prevCy = s.cy; });
      out.push('');
    });
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // 부품명처럼 보이는지 (영문 2자 이상이나 숫자 2자리 이상)
  const looksLikePart = l => !/^\s*\(.*\)\s*$/.test(l) && /[A-Za-z]{2,}|\d{2,}/.test(l) && tokenize(l).filter(t => t.length >= 2 && /[a-z0-9가-힣]/i.test(t)).length >= 2;


  // ===== 견적 점수 평균과 호환성 검사 =====
  // rows: [{ it, count }]  (it = buildDb의 부품, count = 램 개수)
  const spec = (it, h) => { const s = it && it.specs.find(([k]) => k === h); return s ? s[1] : ''; };
  const mm = s => { const m = String(s || '').match(/(\d+(?:\.\d+)?)\s*mm/i); return m ? Number(m[1]) : null; };
  const firstW = s => { const m = String(s || '').match(/(\d{2,4})\s*W/i); return m ? Number(m[1]) : null; };
  const scoreNum = s => { const v = parseFloat(String(s || '').replace(/[^\d.]/g, '')); return isNaN(v) ? null : v; };


  // ===== 파워 계산기 =====
  // 예상 최대 소비 전력(부하)을 부품별로 더하고, 마진(%)을 붙여 세 단계 용량을 냄
  //   사용 가능 +15% (부하율 약 87%) / 권장 +50% (약 67%) / 스윗스팟: 부하율 70% 이하가 되는 가장 작은 용량 (좋은 파워는 20~70%에서 효율 차이가 1%p 안쪽)
  //   용량은 실제 파워 용량 단위로 올림. 권장과 스윗스팟이 같은 용량이면 합침
  // opt: { fans: 추가 팬 수(팬갈이면 총 장착 팬 − 케이스 기본 팬, 음수 가능), hdd: HDD 수, gpuMax: 그래픽카드 최대 제한 전력 기준 }
  const PSU_W = { fan: 8, pump: 10, hdd: 10, nvme: 10, sata: 5, ram: 5, ramRgb: 7, mbHigh: 45, mbLow: 30, etc: 15 };
  const PSU_TIERS = [['min', '사용 가능', 15], ['rec', '권장', 50], ['sweet', '스윗스팟', 100 / 0.7 - 100]];   // 스윗스팟 = 부하 ÷ 0.7
  // 그래픽카드 칩셋 제조사(NVIDIA·AMD) 공식 권장 파워 (Required System Power). 긴 이름부터 맞춤
  //   RTX 50: 5090 1000W, 5080 850W, 5070 Ti 750W, 5070 650W, 5060 Ti 600W, 5060·5050 550W
  //   RX 9000: 9070 XT 750W, 9070 650W, 9060 XT 450W / 9070 GRE·9060은 공식 값을 못 찾아 같은 전력대 기준 추정(est)
  const GPU_PSU_REC = [['5090', 1000], ['5080', 850], ['5070 Ti', 750], ['5070', 650], ['5060 Ti', 600], ['5060', 550], ['5050', 550],
    ['RX 9070 XT', 750], ['RX 9070 GRE', 650, 'est'], ['RX 9070', 650], ['RX 9060 XT', 450], ['RX 9060', 450, 'est']];
  const gpuPsuRec = gpu => {
    if (!gpu) return null;
    const c = (spec(gpu, '칩셋') || gpu.name).toUpperCase().replace(/\s+/g, ' ');
    const hit = GPU_PSU_REC.find(([k]) => new RegExp('(^|[^0-9A-Z])' + k.toUpperCase().replace(/ /g, '\\s*') + '(?![0-9A-Z]|\\s*(TI|XT|GRE)\\b)').test(c));
    return hit ? { chip: hit[0], w: hit[1], est: !!hit[2], maker: /^RX/.test(hit[0]) ? 'AMD' : 'NVIDIA' } : null;
  };
  const GPU_MORE = 1.2;   // 그래픽카드 여러 장일 때 나머지 카드의 소비 전력에 두는 여유 (+20%)
  const PSU_SIZES = [450, 500, 550, 600, 650, 700, 750, 800, 850, 1000, 1200, 1300, 1500, 1600, 2000];
  const fanCount = s => { const t = String(s || ''); if (/^\s*(x|없음|-)?\s*$/i.test(t)) return 0; return [...t.matchAll(/\*\s*(\d+)\s*(?:\([^)]*\)\s*)?(?:\*\s*(\d+))?/g)].reduce((a, m) => a + Number(m[1]) * Number(m[2] || 1), 0); };   // '120mm*3(일체형)*2' = 3연팬 2세트 = 6개
  // 시스템팬 실제 장수: 개수 × 옵션 팩 수('3팩' → 3)
  const fanPack = opt => Number((String(opt || '').match(/(\d+)\s*팩/) || [])[1] || 1);
  // 1.1.26: 부가기능 'N개 일체형'(ZA-360 등)은 한 제품 = 팬 N개, 메인보드 헤더는 묶음당 1개
  const fanUni = it => Number((String(spec(it, '부가기능') || '').match(/(\d+)\s*개\s*일체형/) || [])[1] || 1);
  const fanBundles = r => (r.count || 1) * fanPack(r.opt);
  const fanUnits = r => fanBundles(r) * fanUni(r.it);
  const fanSize = it => Number((String(spec(it, '크기')).match(/(\d+)\s*mm/) || String(it && it.name || '').match(/\b(120|140)\b/) || [])[1] || 0);
  // ----- 케이스 팬 위치 (1.1.26) -----
  const FAN_POS = ['전면', '상단', '후면', '하단', '측면'];
  // 위치별 팬 자리: { 전면: { 120: 3, 140: 2 }, … } (한 위치의 '140mm*2, 120mm*3'은 둘 중 하나를 고르는 값)
  function caseFanSlots(cs) {
    const o = {};
    for (const p of FAN_POS) {
      const per = {};
      for (const m of String(spec(cs, p + '팬') || '').matchAll(/(\d+)\s*mm\s*\*\s*(\d+)/g)) per[m[1]] = Math.max(per[m[1]] || 0, Number(m[2]));
      o[p] = per;
    }
    return o;
  }
  // 케이스 '기본 팬 위치' 칸: 빈칸 = 위치 정보 없음(위치 검사 건너뜀), X = 기본 팬 없음, '동봉 120mm*3' = 상자에 따로 들어 있음(미장착)
  function caseFanPlaces(cs) {
    const t = String(spec(cs, '기본 팬 위치') || '').trim();
    if (!t) return { state: 'unknown', list: [], loose: 0 };
    if (/^x$/i.test(t)) return { state: 'none', list: [], loose: 0 };
    if (/^동봉/.test(t)) return { state: 'loose', list: [], loose: fanCount(t) };
    const list = [...t.matchAll(/(전면|상단|후면|하단|측면)\s*(\d+)\s*mm(R?)\s*\*\s*(\d+)\s*(\(일체형\))?/g)].map(m => ({ pos: m[1], size: Number(m[2]), n: Number(m[4]), rev: !!m[3], uni: !!m[5] }));
    return { state: list.length ? 'ok' : 'unknown', list, loose: 0 };
  }
  // 권장 팬 배열: 전면 = 정방향 흡기, 측면·하단 = 역방향 흡기, 상단·후면 = 정방향 배기. 구조가 다른 케이스는 it.fanLay.pos가 먼저
  const fanRole = (cs, p) => (cs.fanLay && cs.fanLay.pos[p]) || { role: /상단|후면/.test(p) ? '배기' : '흡기', blade: /측면|하단/.test(p) ? '역방향' : '정방향' };
  const isRevFan = it => /리버스|역방향/.test(spec(it, '부가기능')) || /리버스|reverse/i.test(it.name);
  // 전면·상단에 팬을 달 수 없고 측면·하단·후면으로만 숨 쉬는 어항형: 측면 라디를 흡기로도 배기로도 많이 씀 → 고를 수 있는 배열 목록
  //   in 측면·하단 흡기 + 후면 배기(제조사 권장, 기본) / out 하단 흡기 + 측면 라디·후면 배기 / mesh 상단을 메쉬로 바꿔 상단 배기 (유리·메쉬가 함께 든 케이스만)
  function fanModes(cs) {
    if (!cs || !cs.fanLay || cs.fanLay.own || cs.aioPos !== undefined) return [];
    const sl = caseFanSlots(cs), has = p => Object.keys(sl[p]).length > 0, glass = cs.fanLay.glass;
    if (has('전면') || (has('상단') && !glass) || !has('하단') || !has('측면') || !has('후면') || !/\d/.test(String(spec(cs, '측면 라디') || ''))) return [];
    return ['in', 'out', ...(glass ? ['mesh'] : [])];
  }
  // 수랭 라디 위치: '측면 배기'처럼 방향까지 고른 값에서 위치만 / 배기로 골랐는지
  const radAt = (rows, cool) => String((rows.find(r => r.it === cool) || {}).pos || '').replace(/\s*(흡기|배기)$/, '');
  const radIsOut = (rows, cool) => /배기$/.test(String((rows.find(r => r.it === cool) || {}).pos || ''));
  function caseFanLayout(cs, mode) {
    if (!cs || !cs.fanLay) return null;
    const modes = fanModes(cs), md = modes.includes(mode) ? mode : modes[0] || '', sideRad = Number((String(spec(cs, '측면 라디') || '').match(/(\d{3})\s*mm/) || [])[1] || 0);
    const slots = caseFanSlots(cs), places = caseFanPlaces(cs), list = [], fill = {};
    for (const p of ['전면', '측면', '하단', '상단', '후면']) {
      const per = slots[p], defs = places.state === 'ok' ? places.list.filter(d => d.pos === p) : [];
      if (!Object.keys(per).length && !defs.length) continue;
      if (p === '상단' && cs.fanLay.glass && md !== 'mesh') continue;   // 상단 유리
      if (p === '측면' && md === 'out') { list.push({ pos: p, rad: true, role: '배기', blade: '정방향', per, defs, have: 0, left: 0, odd: false }); continue; }   // 수랭 기본 팬을 그대로 씀
      if (p === cs.aioPos) { list.push({ pos: p, aio: true, role: '', blade: '', per, defs: [], have: 0, left: 0, odd: false }); continue; }   // 동봉 수랭 자리
      const { role, blade } = fanRole(cs, p), have = defs.reduce((a, d) => a + d.n, 0);
      const used = defs.reduce((a, d) => a + (per[d.size] ? d.n / per[d.size] : 1), 0), z0 = defs.length ? defs[0].size : 0;
      const rem = used > 0.999 ? {} : defs.length ? { [z0]: per[z0] - have } : per;   // 기본 팬이 일부만 달렸으면 같은 크기로 나머지
      const z = rem[120] ? 120 : Math.max(0, ...Object.keys(rem).map(Number));
      if (z) { (fill[blade] ||= {})[z] = ((fill[blade] || {})[z] || 0) + rem[z]; }
      list.push({ pos: p, role, blade, per, defs, have, left: z ? rem[z] : 0, odd: defs.some(d => d.rev !== (blade === '역방향')) });
    }
    list.sort((a, b) => (a.role === '배기') - (b.role === '배기'));   // 흡기부터
    return list.length ? { list, fill, own: cs.fanLay.own, state: places.state, loose: places.loose, modes, mode: md, sideRad } : null;
  }
  // 시스템팬 줄의 위치: '' = 자동(위치 안 고름), '전면' = 전부 전면, '전면1/후면2' = 나눠 달기 → { 전면: 1, 후면: 2 }
  function fanPosSplit(pos, units) {
    const t = String(pos || '').trim(); if (!t) return null;
    if (FAN_POS.includes(t)) return { [t]: units };
    const o = {}; for (const m of t.matchAll(/(전면|상단|후면|하단|측면)\s*(\d+)/g)) o[m[1]] = (o[m[1]] || 0) + Number(m[2]);
    return Object.keys(o).length ? o : null;
  }
  // 수랭 라디에이터 크기(120·240·360…)와 팬 크기
  function radInfo(cool) {
    if (!cool || !(/수랭/.test(spec(cool, '분류')) || /\//.test(spec(cool, '수치')))) return null;
    const size = Number((String(spec(cool, '분류') + ' ' + spec(cool, '라디 크기') + ' ' + cool.name).match(/(120|140|240|280|360|420|480)/) || [])[1] || 0);
    const fans = fanCount(spec(cool, '팬 사양')) || ({ 120: 1, 140: 1, 240: 2, 280: 2, 360: 3, 420: 3, 480: 4 }[size] || 0);
    return { size, fans, fanSize: /140/.test(spec(cool, '라디 계열')) || [140, 280, 420].includes(size) ? 140 : 120 };
  }
  // 12/25(1.4.1.1): 라디에이터 팬 계획. 팬 미포함(팬리스) 수랭은 견적의 시스템팬을 라디에이터에 먼저 달고 모자란 수만 따로 셈(이중 계산 방지)
  //   need 라디에 필요한 팬 / fill 시스템팬으로 채운 수 / lack 모자란 수 / extra 시스템팬 말고 라디 팬이 차지하는 자리 / second 푸시풀(라디 양쪽에 팬)로 더 겹쳐 달 수 있는 시스템팬 수
  //   at 라디와 같은 위치로 고른 시스템팬 수 / pp 그중 자리가 모자라 겹쳐 다는 수 / loose 위치를 안 고른 채 라디에 쓰인 수 / thick 라디+팬 두께, thick2 푸시풀 두께(mm)
  // 1.8.0.1: 쿨러 줄의 rfan = 'swap'(기본 팬을 떼고 시스템팬으로 교체) / 'reuse'(교체하고 뗀 기본 팬은 케이스 팬으로). 라디에 맞는 시스템팬이 견적에 있을 때만 적용
  function radSwapOk(rows) {
    const it = (rows.find(r => r.it && r.it.cat === 'CPU쿨러') || {}).it, rad = radInfo(it);
    if (!rad || !rad.fans || it.noFans || it.aio !== undefined || /^\s*(없음|미포함|x)/i.test(spec(it, '팬 사양'))) return false;
    return rows.some(r => r.it && r.it.cat === '시스템팬' && fanSize(r.it) === rad.fanSize && fanUni(r.it) <= rad.fans);
  }
  const radSwapOf = rows => { const r = rows.find(x => x.it && x.it.cat === 'CPU쿨러'), v = (r && r.rfan) || ''; return (v === 'swap' || v === 'reuse') && radSwapOk(rows) ? v : ''; };
  function radFanPlan(rows) {
    const cr = rows.find(r => r.it && r.it.cat === 'CPU쿨러'), it = cr && cr.it, rad = radInfo(it);
    if (!rad || !rad.fans) return null;
    const cs = (rows.find(r => r.it && r.it.cat === '케이스') || {}).it, aio = !!cs && it.bundleOf === cs.name && it.aio !== undefined;   // aio = 케이스 동봉 수랭 (자리 고정)
    const pos = aio ? it.aio : radAt(rows, it), need = rad.fans, z = rad.fanSize;
    const swap = radSwapOf(rows), reuse = swap === 'reuse' ? need : 0;   // 교체 = 팬 미포함 수랭과 똑같이 시스템팬을 라디에 먼저 씀. reuse 케이스 팬으로 돌린 기본 팬 수
    const fanless = !!swap || (!it.noFans && /^\s*(없음|미포함|x)/i.test(spec(it, '팬 사양')));
    const L = rows.filter(r => r.it && r.it.cat === '시스템팬' && fanSize(r.it) === z).map(r => {
      const u = fanUnits(r), sp = fanPosSplit(r.pos, u), here = sp && pos ? sp[pos] || 0 : 0;
      return { n: fanUni(r.it) > need ? 0 : sp ? (pos ? here : u) : u, here, free: !sp, rev: isRevFan(r.it), uni: fanUni(r.it), t: Number((String(spec(r.it, '팬 두께')).match(/([\d.]+)\s*T/i) || [])[1]) || 25 };
    }).filter(x => x.n).sort((a, b) => (b.here > 0) - (a.here > 0) || (b.n >= need) - (a.n >= need));   // 라디 위치로 고른 팬 → 한 줄로 다 채우는 팬 순으로 먼저 씀
    const all = L.reduce((a, x) => a + x.n, 0), at = L.reduce((a, x) => a + x.here, 0);
    const take = (from, k) => { let left = k, skip = from, t = 0, loose = 0, rev = true; for (const x of L) { const s = Math.min(skip, x.n); skip -= s; const g = Math.min(left, x.n - s); if (g > 0) { left -= g; t = Math.max(t, x.t); rev = rev && x.rev; if (x.free) loose += g; } } return { t, loose, rev: rev && left < k }; };
    const fill = fanless ? Math.min(need, all) : 0, lack = fanless ? need - fill : 0, extra = fanless ? lack : it.noFans || (aio && !pos) ? 0 : need, second = aio ? 0 : Math.min(need, all - fill);
    const one = take(0, fill), two = take(fill, second);
    const cap = cs && pos ? (caseFanSlots(cs)[pos] || {})[z] || 0 : 0, tot = at + (fanless ? Math.max(0, need - at) : need);
    const pp = cap && !aio ? Math.max(0, Math.min(tot - cap, need, tot - need)) : 0;
    const rt = parseFloat(spec(it, '라디 두께')) || 0, base = parseFloat(spec(it, '라디+팬 두께')) || 0;
    const thick = fanless && one.t && rt ? Math.round((rt + one.t) * 10) / 10 : base;
    return { swap, reuse, rev: one.rev, fanless, size: rad.size, fanSize: z, pos, need, fill, lack, extra, second, at, tot, pp, uni: Math.min(...L.map(x => x.uni), 9), loose: one.loose, fanT: one.t, thick, thick2: thick ? Math.round((thick + (two.t || 25)) * 10) / 10 : 0 };
  }
  // 푸시풀로 달 때 라디 자리별 두께 판정: ok 들어감 / near 1~2mm 초과 / over 두꺼움 / unk 케이스 최대 두께 미상 (라디 크기가 맞는 자리만)
  function pushPullFit(cs, plan) {
    return ['전면', '상단', '하단', '측면'].filter(p => (!plan.pos || p === plan.pos) && radFits(spec(cs, p + ' 라디'), plan.size)).map(p => {
      const mt = Number((String(spec(cs, p + ' 라디')).match(/최대\s*두께\s*(\d+)/) || [])[1] || 0), d = plan.thick2 - mt;
      return { p, mt, st: !mt || !plan.thick2 ? 'unk' : d > 2 ? 'over' : d > 0 ? 'near' : 'ok' };
    });
  }
  const pushPullText = (fit, plan) => `라디+팬 2겹 ${plan.thick2 ? '약 ' + plan.thick2 + 'mm' : '두께 미상'} · ` + fit.map(f => `${f.p}: ${f.st === 'unk' ? '케이스 최대 두께 미상(직접 확인)' : `최대 ${f.mt}mm${{ ok: ' (들어감)', near: ' (1~2mm 초과, 확인 필요)', over: ' (초과)' }[f.st]}`}`).join(' / ');
  // 팬갈이: 케이스 기본 팬 중 남겨 쓰는 개수 (케이스를 바꾸면 다시 전부 사용으로)
  function caseKeepOf(cs, all, opt) {
    if (!cs || !opt) return all;
    if (opt.caseKeep != null && opt.caseKeepFor === cs.name) return Math.max(0, Math.min(all, Math.round(Number(opt.caseKeep) || 0)));
    return opt.noCaseFans ? 0 : all;
  }
  // 짧은 그래픽카드 이름 (RTX 5060 Ti)
  const gpuTag = it => ((it.name.match(/(RTX|GTX|RX|ARC)\s*[A-Z]?\d{3,4}(\s*(Ti|XTX|XT|SUPER|GRE)\b)*/i) || [])[0] || it.name).trim();
  function psuCalc(rows, opt) {
    opt = opt || {};
    const one = cat => rows.find(r => r.it && r.it.cat === cat);
    const cpuR = one('CPU'), gpuRs = rows.filter(r => r.it && r.it.cat === '그래픽카드'), gpuR = mainGpu(rows), gpuN = gpuRs.reduce((a, r) => a + (r.count || 1), 0), mbR = one('메인보드'), coolR = one('CPU쿨러'), caseR = one('케이스'), ramRs = rows.filter(r => r.it && r.it.cat === 'RAM');
    const parts = [], gpuW = [];   // [이름, W, 설명] / 그래픽카드 한 장씩의 { it, w }
    if (cpuR) { const w = firstW(spec(cpuR.it, '소비 전력 / 권장 전원부')); if (w) parts.push(['CPU', w, '최대 소비 전력']); }
    for (const gpuR of gpuRs) {
      const t = spec(gpuR.it, '소비 전력(최대 제한 전력)'), base = firstW(t), mx = Number((String(t).match(/\((\d+)\s*W\)/i) || [])[1]) || null;
      const useMax = !!(opt.gpuMax && mx), w = useMax ? mx : base;
      const n = gpuR.count || 1;   // 듀얼 그래픽카드면 합산
      for (let i = 0; i < n; i++) gpuW.push({ it: gpuR.it, w: w || 0 });
      if (w) parts.push([gpuRs.length > 1 ? `그래픽카드 (${gpuR === mainGpu(rows) ? '주' : '보조'})` : '그래픽카드', w * n, (gpuRs.length > 1 ? gpuTag(gpuR.it) + ' · ' : '') + (useMax ? '최대 제한 전력' : '기본 전력') + (n > 1 ? ` ${w}W × ${n}개` : '')]);
    }
    if (mbR) { const c = spec(mbR.it, '칩셋') || mbR.it.name; const hi = /\b[XZ]\d{3}/i.test(c); parts.push(['메인보드', hi ? PSU_W.mbHigh : PSU_W.mbLow, hi ? 'X·Z 칩셋' : 'B·A·H 칩셋']); }
    if (ramRs.length) {   // 12/25: 램이 여러 줄이면 모두 더함
      const L = ramRs.map(r => { const rgb = /\/\s*있음/.test(spec(r.it, '방열판과 RGB 유무')); return { n: (r.count || 1) * (isPkg(r.it) ? sticksFor(r.it, r.opt) : 1), rgb, per: rgb ? PSU_W.ramRgb : PSU_W.ram }; });
      parts.push(['램', L.reduce((a, x) => a + x.n * x.per, 0), L.map(x => `${x.n}장 × ${x.per}W${x.rgb ? ' (RGB)' : ''}`).join(' + ')]);
    }
    const ssds = rows.filter(r => r.it && r.it.cat === 'SSD');
    if (ssds.length) {
      let nv = 0, sa = 0; ssds.forEach(r => { const n = r.count || 1; if (/sata/i.test(r.it.name + ' ' + spec(r.it, '분류'))) sa += n; else nv += n; });
      parts.push(['SSD', nv * PSU_W.nvme + sa * PSU_W.sata, [nv ? `NVMe ${nv}개 × ${PSU_W.nvme}W` : '', sa ? `SATA ${sa}개 × ${PSU_W.sata}W` : ''].filter(Boolean).join(', ')]);
    }
    // 팬: 쿨러 팬 + 케이스 기본 팬 + 추가 팬. 팬 미포함 수랭은 견적의 시스템팬을 라디에 먼저 쓰고, 모자라면 그만큼 단 기준
    let coolFans = 0, pump = false, coolNote = '';
    if (coolR) {
      const it = coolR.it, water = /\//.test(spec(it, '수치')) || /수랭/.test(spec(it, '분류'));
      pump = water; coolFans = it.noFans ? 0 : fanCount(spec(it, '팬 사양'));
      const rp = radFanPlan(rows);
      if (it.noFans) coolNote = ', 쿨러 팬은 케이스 기본 팬에 포함';
      else if (rp && rp.swap) { coolFans = rp.lack + rp.reuse; coolNote = `, 기본 팬을 떼고 시스템팬 ${rp.fill}개를 라디에 사용${rp.lack ? ` + 모자란 ${rp.lack}개` : ''}${rp.reuse ? ` + 케이스에 단 기본 팬 ${rp.reuse}개` : ''}`; }
      else if (rp && rp.fanless) { coolFans = rp.lack; coolNote = rp.fill ? `, 팬 미포함 → 시스템팬 ${rp.fill}개를 라디에 사용${rp.lack ? ` + 모자란 ${rp.lack}개` : ''}` : ', 팬 미포함 → 라디 크기만큼 단 기준'; }
      else if (!coolFans && water) {
        const m = it.name.match(/(120|140|240|280|360|420|480)/);
        if (m) { const z = Number(m[1]); coolFans = { 120: 1, 140: 1, 240: 2, 280: 2, 360: 3, 420: 3, 480: 4 }[z]; coolNote = ', 팬 미포함 → 라디 크기만큼 단 기준'; }
      }
    }
    // 1.1.25: 팬갈이 = '케이스 기본 팬 N개 중 몇 개 사용'(opt.caseKeep, 고를 때의 케이스 이름 opt.caseKeepFor와 같을 때만)
    const caseAll = caseR ? fanCount(spec(caseR.it, '기본 제공 팬')) : 0;
    const caseFans = caseKeepOf(caseR && caseR.it, caseAll, opt);
    const sysFans = rows.filter(r => r.it && r.it.cat === '시스템팬').reduce((a, r) => a + fanUnits(r), 0);   // 견적에 담은 시스템팬
    const extra = Math.round(Number(opt.fans) || 0), fans = Math.max(0, coolFans + caseFans + sysFans + extra);
    if (fans) parts.push(['팬', fans * PSU_W.fan, `${fans}개 × ${PSU_W.fan}W (쿨러 ${coolFans}${coolNote} · 케이스 기본 ${caseFans < caseAll ? `${caseFans}/${caseAll}` : caseFans}${sysFans ? ` · 시스템팬 ${sysFans}` : ''}${extra ? ` · 추가 ${extra > 0 ? '+' : ''}${extra}` : ''})`]);
    if (pump) parts.push(['수랭 펌프', PSU_W.pump, '']);
    const hdd = Math.max(0, Math.round(Number(opt.hdd) || 0));
    if (hdd) parts.push(['HDD', hdd * PSU_W.hdd, `${hdd}개 × ${PSU_W.hdd}W`]);
    parts.push(['USB·기타', PSU_W.etc, '키보드·마우스 등']);
    const load = parts.reduce((a, p) => a + p[1], 0);
    const size = w => PSU_SIZES.find(x => x >= w) || Math.ceil(w / 100) * 100;
    const tiers = PSU_TIERS.map(([key, label, pct]) => ({ key, label, pct, need: Math.round(load * (1 + pct / 100)), w: size(load * (1 + pct / 100)) }));
    // 권장: 그래픽카드 칩셋 제조사 공식 권장 파워를 우선 (단, '사용 가능'보다 작으면 사용 가능 용량으로)
    // 12/28: 여러 장이면 가장 많이 먹는 카드의 권장 파워 + 나머지 카드 소비 전력 + 여유 20% (소비 전력이나 권장 파워를 모르는 카드가 있으면 예전처럼 부하 +50%)
    let vr = gpuR && gpuN === 1 ? gpuPsuRec(gpuR.it) : null;
    if (gpuN > 1 && gpuW.every(g => g.w)) {
      const [top, ...rest] = gpuW.map(g => ({ ...g, rec: gpuPsuRec(g.it) })).sort((a, b) => b.w - a.w || ((b.rec || {}).w || 0) - ((a.rec || {}).w || 0));
      if (top.rec) { const more = rest.reduce((a, g) => a + g.w, 0); vr = { ...top.rec, more, n: rest.length, sum: Math.round(top.rec.w + more * GPU_MORE), tag: gpuTag(top.it) }; }
    }
    if (vr) {
      const base = vr.more ? size(vr.sum) : vr.w, w = Math.max(base, tiers[0].w);
      Object.assign(tiers[1], { w, need: vr.more ? Math.max(vr.sum, tiers[0].need) : w, vendor: vr, raised: w > base });
      if (tiers[2].w < w) tiers[2].w = tiers[2].need = w;
    }
    if (tiers[2].w < tiers[1].w) { tiers[2].w = tiers[1].w; tiers[2].need = tiers[1].need; }   // 스윗스팟이 권장보다 작으면 권장과 합침
    const merged = tiers[1].w === tiers[2].w;   // 권장 = 스윗스팟이면 한 줄로
    return { load, parts, tiers, merged, vendor: vr, ready: !!(cpuR || gpuR) };
  }
  // 동봉 부품: 쿨러가 들어 있는 메인보드, 수랭 쿨러·파워가 들어 있는 케이스 (시트에는 본 부품으로만 등록, 가격은 본 부품에 포함)
  // host = 본 부품 분류, re = 본 부품 이름, parts = 같이 담길 가상 부품 (스펙은 아는 것만, 점수 모르면 빈칸 → 평균에서 빠짐)
  // noFans: 쿨러 팬이 케이스 기본 팬으로 이미 잡혀 있어 파워 계산에서 쿨러 팬을 따로 세지 않음
  const AIO_ = (name, size, aio, plus, fans) => ({ cat: 'CPU쿨러', name, perf: '', rec: '', plus, minus: '', issue: '없음', noFans: !fans, aio, specs: [['분류', '수랭'], ['라디 크기', size], ...(fans ? [['팬 사양', fans]] : [])] });
  const V850_ = c => ({ cat: '파워서플라이', name: `쿨러마스터 V SFX Gold 850 (${c} 케이스 동봉)`, like: '쿨러마스터 V SFX Gold 850 ATX3.1', perf: '', rec: '', plus: '80PLUS 골드, SFX', minus: '', issue: '없음', specs: [['정격 출력', '850W'], ['80PLUS 인증', '골드'], ['80PLUS 등급', '골드'], ['규격', 'SFX']] });
  const BUNDLES = [
    { host: '메인보드', re: /CROSSHAIR\s*X870E.*류진\s*360.*20주년/i,
      parts: [{ cat: 'CPU쿨러', name: 'ASUS ROG 류진 360 20주년 리미티드 에디션 (메인보드 동봉)', perf: '8.3', rec: '10', plus: '커브드 OLED', minus: '없음', issue: '없음' }] },
    // 12/3: 케이스 탭 부가기능에 수랭 쿨러가 적힌 제품 (DeepCool 공식: 상단 칸에 360mm 수랭 기본 장착)
    { host: '케이스', re: /^DEEPCOOL\s+CL6600\b/i,
      parts: [{ cat: 'CPU쿨러', name: 'DeepCool 360mm 수랭 쿨러 (CL6600 케이스 동봉)', perf: '', rec: '', plus: '케이스 상단 칸에 미리 장착', minus: '', issue: '없음', noFans: true, aio: '상단',
        specs: [['분류', '수랭'], ['라디 크기', '360mm']] }] },
    // 쿨러마스터 공식: 280mm 수랭(140mm 팬 2개) + V850 SFX Gold 파워 동봉
    { host: '케이스', re: /NR200P\s*MAX/i,
      parts: [{ cat: 'CPU쿨러', name: '쿨러마스터 280mm 수랭 쿨러 (NR200P MAX 케이스 동봉)', perf: '', rec: '', plus: '케이스 상단에 미리 장착', minus: '', issue: '없음', aio: '상단',
                specs: [['분류', '수랭'], ['라디 크기', '280mm'], ['팬 사양', '140mm*2']] },
              // 1.2.2: 시트의 일반 모델(쿨러마스터 V SFX Gold 850 ATX3.1)과 통일 — 스펙·점수·가감점을 그 행에서 가져옴 (없으면 아래 기본값)
              { cat: '파워서플라이', name: '쿨러마스터 V SFX Gold 850 (NR200P MAX 케이스 동봉)', like: '쿨러마스터 V SFX Gold 850 ATX3.1', perf: '', rec: '', plus: '80PLUS 골드, SFX', minus: '', issue: '없음',
                specs: [['정격 출력', '850W'], ['80PLUS 인증', '골드'], ['80PLUS 등급', '골드'], ['규격', 'SFX']] }] },
    // 12/27: 시트에서 '수랭 쿨러 기본 제공'인 나머지 케이스. aio = 동봉 수랭이 차지하는 팬 자리 ('' = 시트의 팬 자리와 따로)
    { host: '케이스', re: /^Phanteks\s+EX5\s+PLUS$/i, parts: [AIO_('Phanteks Glacier One 360S25-SE (EX5 PLUS 케이스 동봉)', '360mm', '측면', '케이스 측면에 미리 장착')] },
    { host: '케이스', re: /^Phanteks\s+EX5\s+MAX$/i, parts: [AIO_('Phanteks Glacier One 360S25-SE LCD (EX5 MAX 케이스 동봉)', '360mm', '측면', '케이스 측면에 미리 장착, 6" LCD')] },
    { host: '케이스', re: /Ncore\s*100\s*MAX$/i, parts: [AIO_('쿨러마스터 120mm 수랭 쿨러 (Ncore 100 MAX 케이스 동봉)', '120mm', '', '케이스에 미리 장착', '120mm*1'), V850_('Ncore 100 MAX')] },
    { host: '케이스', re: /쿨러마스터\s+SHARK\s*X$/i, parts: [AIO_('쿨러마스터 MASTERLIQUID 120 ATMOS (SHARK X 케이스 동봉)', '120mm', '', '케이스에 미리 장착'), V850_('SHARK X')] },
    { host: '케이스', re: /쿨러마스터\s+SNEAKER\s*X$/i, parts: [{ ...AIO_('쿨러마스터 MasterLiquid PL360 FLUX (SNEAKER X 케이스 동봉)', '360mm', '', '케이스에 미리 장착', '120mm*3'), like: '쿨러마스터 MasterLiquid PL360 FLUX' }, V850_('SNEAKER X')] }
  ];
  // M.2 칸 읽기: '5.0 1개, 4.0 2개' / '5.0 x4 1개, 4.0 x2 1개' / '1번 5.0 x4, 2번 4.0 x2(SATA)' 모두 → [{gen, lanes, sata}]
  //   (SATA) = 그 슬롯이 M.2 SATA SSD도 지원 (12/10 시트 표기)
  function m2Slots_(v) {
    const out = [];
    for (const m of String(v || '').matchAll(/([345]\.0)\s*(?:x(\d))?(\s*\(SATA\))?(?:\s*\(조건부[^)]*\))?\s*(?:(\d+)\s*개)?/gi)) for (let i = 0; i < (Number(m[4]) || 1); i++) out.push({ gen: Number(m[1]), lanes: Number(m[2]) || 4, sata: !!m[3] });
    return out;
  }
  // 파워 정격 출력: 시트 '정격 출력'(용량 구간 + 이름 숫자로 만든 값) → 이름의 '1000W' → 없음
  //   '용량' 칸은 '1000~1299W' 같은 구간이라 그대로 읽으면 1299W로 잘못 읽힘
  function psuWatt(it) {
    if (!it) return null;
    const n = (it.name.match(/\d{3,4}/g) || []).map(Number).find(x => x >= 300 && x <= 2500);   // 'SF-850F14XG'처럼 W가 없는 이름
    return firstW(spec(it, '정격 출력')) || firstW(it.name) || n || null;
  }
  // 담은 파워가 어느 단계인지: 'low'(부족) | 'min'(사용 가능) | 'rec'(권장) | 'sweet'(스윗스팟)
  function psuTier(calc, pw) {
    if (!pw || !calc) return null;
    const [mn, rc, sw] = calc.tiers;
    return pw >= sw.need ? 'sweet' : pw >= rc.need ? 'rec' : pw >= mn.need ? 'min' : 'low';
  }

  // 12/25: 서로 다른 그래픽카드 2종 — 성능 점수가 높은 쪽이 '주', 나머지는 '보조' (점수·판정은 주만, 가격·전력·호환 검사는 모두)
  function mainGpu(rows) {
    return rows.filter(r => r.it && r.it.cat === '그래픽카드').reduce((a, r) => (!a || (scoreNum(r.it.perf) ?? -1) > (scoreNum(a.it.perf) ?? -1) ? r : a), null);
  }
  const noSubGpu = rows => { const g = mainGpu(rows); return rows.filter(r => !r.it || r.it.cat !== '그래픽카드' || r === g); };
  // 12/28: 서로 다른 SSD 여러 개 — 사용자가 고른 것(main), 없으면 성능 점수(같으면 추천)가 가장 높은 것이 주, 나머지는 보조. 점수·판정은 주만, 가격·호환 검사와 부품별 추천 경고는 모두
  function mainSsd(rows) {
    const p = r => scoreNum(r.it.perf) ?? -1, c = r => scoreNum(r.it.rec) ?? -1;
    const l = rows.filter(r => r.it && r.it.cat === 'SSD');
    return l.find(r => r.main) || l.reduce((a, r) => (!a || p(r) > p(a) || (p(r) === p(a) && c(r) > c(a)) ? r : a), null);
  }
  const mainOnly = rows => { const d = mainSsd(rows); return noSubGpu(rows).filter(r => !r.it || r.it.cat !== 'SSD' || r === d); };
  // 그래픽카드를 꽂을 수 있는 슬롯: x16 모양 + 우측이 뚫린 짧은 슬롯. '4.0 x16(@4) [7]' → { gen: 4, lanes: 4, pos: 7 }
  function gpuSlots(mb) {
    return [...String(mb ? spec(mb, 'PCIe 슬롯') : '').matchAll(/(\d)\.0\s*x(\d+)((?:\([^)]*\))*)\s*(?:\[(\d+)\])?/g)]
      .filter(m => m[2] === '16' || /뚫/.test(m[3])).map(m => ({ gen: Number(m[1]), lanes: Number((m[3].match(/@(\d+)/) || [])[1] || m[2]), pos: Number(m[4]) || 0 }));
  }
  // 12/29: 게임 성능 비중 (설정에서 고름). 그래픽카드나 CPU가 없으면 계산하지 않고, 다른 부품이 없으면 그만큼 빼고 나눔
  const GAME_W = { '그래픽카드': 50, 'CPU': 25, '파워서플라이': 7, '메인보드': 6, 'RAM': 5, 'SSD': 4, 'CPU쿨러': 3 };
  // 1.8.4: 램 성능 점수는 시트에서 클럭·CL로만 정함 → 견적에서는 담은 램의 총 용량만큼 더하고 뺌 (32GB 기준, 48GB부터는 게임과 디스코드·크롬을 같이 켤 여유). 추천 점수는 그대로
  const RAM_ADJ = [[48, 0.3], [32, 0], [24, -0.5], [16, -1], [0, -3]];
  function ramAdj(rows) {
    const g = rows.filter(r => r.it && r.it.cat === 'RAM').map(r => Number((String(r.opt || '').match(/(\d+)\s*GB/i) || [])[1] || 0) * (r.count || 1));
    if (!g.length || g.some(x => !x)) return { gb: 0, d: 0 };   // 용량을 모르면 그대로
    const gb = g.reduce((a, b) => a + b, 0); return { gb, d: RAM_ADJ.find(([k]) => gb >= k)[1] };
  }
  // 견적 안에서의 성능 점수 (글자). 램만 달라지고 나머지는 시트 점수 그대로
  function perfOf(r, rows) {
    const v = r.it.cat === 'RAM' ? scoreNum(r.it.perf) : null, d = v === null ? 0 : ramAdj(rows).d;
    return d ? String(Math.round(Math.max(0, Math.min(10, v + d)) * 10) / 10) : r.it.perf;
  }
  function gameScore(rs, rows) {
    const v = rs.map(r => [GAME_W[r.it.cat] || 0, scoreNum(perfOf(r, rows)), r.it.cat]).filter(x => x[0] && x[1] !== null), has = c => v.some(x => x[2] === c);
    return has('그래픽카드') && has('CPU') ? Math.round(v.reduce((a, x) => a + x[0] * x[1], 0) / v.reduce((a, x) => a + x[0], 0) * 100) / 100 : null;
  }
  function averageScores(rows, mode) {
    // 케이스(점수 없음)와 시스템팬(12/29, 담고 안 담고에 따라 점수가 출렁여서)은 빼고 나머지 부품의 평균
    const rs = mainOnly(rows).filter(r => r.it && r.it.cat !== '케이스' && r.it.cat !== '시스템팬'), game = mode === 'game';
    const avg = key => { const v = rs.map(r => scoreNum(key === 'perf' ? perfOf(r, rows) : r.it[key])).filter(x => x !== null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 100) / 100 : null; };
    return { perf: game ? gameScore(rs, rows) : avg('perf'), rec: avg('rec'), n: rs.length, game, label: game ? '게임 성능' : '평균 성능' };
  }

  // 1.2.0: 가점·감점 항목 설명 — [{t: 문구, d: 설명}] (설명이 없거나 문구와 같으면 d는 빈칸)
  function explainItems(db, it, kind) {
    const v = String((kind === '가점' ? it.plus : kind === '이슈' ? it.issue : it.minus) || '');   // 12/24: '이슈'도 — 따로 쓴 설명이 없으면 같은 문구의 감점 설명을 씀
    if (!v || /^\s*(없음|-)\s*$/.test(v)) return [];
    const ex = (db && db.explain) || new Map();
    return v.split(',').map(t => t.trim()).filter(t => t && !/^(없음|-)$/.test(t)).map(t => {
      const t0 = t.replace(/\s*\(\d{3}mm\)/, '');   // 1.2.2: 'E-ATX(277mm) 보드로…' 설명이 없으면 'E-ATX 보드로…' 설명
      const look = k => ex.get(it.cat + '|' + k + '|' + t + '|' + it.name) || ex.get(it.cat + '|' + k + '|' + t) || ex.get(it.cat + '|' + k + '|' + t0) || '';
      const d = look(kind) || (kind === '이슈' ? look('감점') : '');
      return { t, d: d && d !== t ? d : '' };
    });
  }
  // 1.2.0: 구성 안내 (평균 추천 아래) — 부품별 추천 점수(0·2·4·6·8·10)로 3단계
  //   구성 변경 필요 없음(12/28 전까지 '바로 이륙'): 평균 6.0↑ + 0·2점 없음 + 4점 2개까지, 또는 평균 7.0↑ + 0점 없음 (특가 완본체 분석: 업체 완본체의 4점 부품은 흔함 — 파워 약 80%)
  //   가격 보고 판단: 평균 5.0↑ + 0점 없음 + 2점 1개까지 / 구성 변경 권장: 그 외
  //   RTX 5070·RX 9070 GRE 이상 그래픽카드에 디램리스 SSD면 바로 이륙 불가 (상위 구성에서는 디램리스가 약점)
  const VERDICT = {
    go: ['구성 변경 필요 없음', '크게 아쉬운 부품 없음, 이 구성 그대로도 좋음'],
    ok: ['가격 보고 판단', '아쉬운 부품 있음, 가격이 괜찮다면 버릴 수준은 아님'],
    change: ['구성 변경 권장', '아쉬운 부품 많음, 가격이 싸더라도 부품 교체 권장']
  };
  const CAT_SHORT = { 'RAM': '램', '파워서플라이': '파워', 'CPU쿨러': '쿨러' };
  function buildVerdict(rows) {
    const rs = mainOnly(rows).filter(r => r.it && r.it.cat !== '케이스').map(r => ({ it: r.it, v: scoreNum(r.it.rec) })).filter(x => x.v !== null && (x.it.cat !== '시스템팬' || x.v === 0));   // 12/29: 시스템팬은 0점(이슈)일 때만
    if (!rs.length) return null;
    const avg = averageScores(rows).rec;
    const n = k => rs.filter(x => x.v === k).length, n0 = n(0), n2 = n(2), n4 = n(4);
    const gpu = rs.find(x => x.it.cat === '그래픽카드');
    const chip = gpu ? String(spec(gpu.it, '칩셋') || gpu.it.name) : '';
    const hiGpu = /(^|\D)50(70|80|90)(\D|$)|RX\s*9070/i.test(chip);
    const noDram = it => /HMB|없음/i.test(spec(it, '디램 스펙')) || ((it.allSpecs || []).find(([k]) => k === '디램') || [])[1] === '미탑재';   // 12/25: 디램 스펙이 '불명'이어도 분류가 디램리스면 디램리스로
    const dl = rs.filter(x => x.it.cat === 'SSD' && noDram(x.it));
    const dlWeak = hiGpu && dl.length > 0;
    const goOk = (avg >= 6 && n0 === 0 && n2 === 0 && n4 <= 2) || (avg >= 7 && n0 === 0);
    const tier = goOk && !dlWeak ? 'go' : (goOk || (avg >= 5 && n0 === 0 && n2 <= 1)) ? 'ok' : 'change';
    const why = it => { const m = String(it.minus || '').split(',').map(t => t.trim()).find(t => t && !/^(없음|-)$/.test(t)); return m || ''; };
    const label = x => `${CAT_SHORT[x.it.cat] || x.it.cat} ${x.v}점` + (why(x.it) ? `(${why(x.it)})` : '');
    const weak = tier === 'go' ? [] : rs.filter(x => x.v <= 4 && x.v > 0).sort((a, b) => a.v - b.v).map(label);
    const notes = tier === 'go' ? rs.filter(x => x.v === 2).map(label) : [];
    const zero = rs.filter(x => x.v === 0).map(x => CAT_SHORT[x.it.cat] || x.it.cat);
    if (dlWeak) weak.push('상위 그래픽카드 구성에 디램리스 SSD — 디램 SSD 교체 권장');
    return { tier, title: VERDICT[tier][0], text: VERDICT[tier][1], weak, notes, zero: [...new Set(zero)], avg };
  }
  // 1.2.0: 추천 점수 기준 (10~0, 사용자 확정 문구) — 기준표·ⓘ 팝오버에 씀
  const REC_GUIDE = [
    [10, '단점이 없거나 무시할 만하며, 메리트 큼'],
    [8, '약간의 단점이 있지만 장점이 더 큼'],
    [6, '눈에 띄는 장점도 큰 단점도 없는 무난한 제품'],
    [4, '뚜렷한 단점이 있어 이를 감수할 필요가 있음'],
    [2, '단점이 커서 구매 목적이 확실한 경우에만 고려'],
    [0, '안전이나 성능 관련 이슈가 있어, 아주 특수한 상황이 아니면 구매하지 말 것']
  ];
  const recGuideOf = v => { const n = typeof v === 'number' ? v : scoreNum(v); if (n === null) return ''; const g = REC_GUIDE.find(([k]) => n >= k - 0.0001) || REC_GUIDE[REC_GUIDE.length - 1]; return g[1]; };

  // 그래픽카드 칩셋 순서: NVIDIA와 AMD를 따로 줄 세움 (섞지 않음). 새 칩셋이 나오면 여기에 추가
  const GPU_CHIP_ORDER = {
    NVIDIA: ['5050', '5060', '5060 Ti 8GB', '5060 Ti 16GB', '5070', '5070 Ti', '5080', '5090'],
    AMD: ['RX 9060', 'RX 9060 XT 8GB', 'RX 9060 XT 16GB', 'RX 9070 GRE', 'RX 9070', 'RX 9070 XT']
  };
  // "5060 Ti"처럼 VRAM 없이 적으면 그 칩셋 전체(8GB~16GB) 범위로 봄
  function gpuChipRank(v) {
    const s = String(v || '').trim().toLowerCase().replace(/^(rtx|geforce|지포스)\s*/, '').replace(/\s+/g, ' ');
    for (const [fam, ord] of Object.entries(GPU_CHIP_ORDER)) {
      const lo = ord.map(x => x.toLowerCase());
      const ex = lo.indexOf(s); if (ex >= 0) return { fam, lo: ex, hi: ex };
      const pre = lo.map((x, i) => x.startsWith(s + ' ') ? i : -1).filter(i => i >= 0);
      if (pre.length) return { fam, lo: Math.min(...pre), hi: Math.max(...pre) };
    }
    return null;
  }
  function cpuSocket(name) {
    const n = String(name);
    if (/그래니트|라파엘|피닉스|호크\s*포인트|그라도|라이젠\d-[56]세대/.test(n)) return 'AM5';
    if (/버미어|세잔|르누아르|피카소|마티스|라이젠\d-[34]세대/.test(n)) return 'AM4';
    if (/애로우\s*레이크|울트라\d?\s*시리즈\s*2/.test(n)) return '1851';
    if (/엘더\s*레이크|랩터\s*레이크|1[234]세대/.test(n)) return '1700';
    return '';
  }
  function mbSocket(it) { const s = spec(it, '소켓'); const m = s.match(/AM\d|1[78]\d\d/i); return m ? m[0].toUpperCase() : ''; }
  function mbDdr(it) {
    const s = mbSocket(it);
    if (s === 'AM4') return 'DDR4';
    if (s === 'AM5' || s === '1851') return 'DDR5';
    if (s === '1700') {
      // 이름에 D4/D5가 없으면 최대 램 속도로 구분 (12/7: COLORFUL H610M-D V20A가 DDR5로 잡히던 문제) — 시트 1700 보드는 DDR4 3200~5333, DDR5 5600 이상
      if (/\bD4\b|DDR4/i.test(it.name)) return 'DDR4';
      if (/\bD5\b|DDR5/i.test(it.name)) return 'DDR5';
      const sp = Number(spec(it, '램 속도')) || 0;
      return sp && sp <= 5333 ? 'DDR4' : 'DDR5';
    }
    return '';
  }
  // 메인보드 규격: 이름의 칩셋 표기(B850M → M-ATX, B850I / B650ITX → ITX)와 감점 요소의 규격 표기로 정함 (시트 전체 대조 완료)
  const FORM = ['ITX', 'M-ATX', 'ATX', 'E-ATX', 'SSI-CEB', 'SSI-EEB'];
  // 튜닝램 패키지: 시트 옵션이 세트 전체 용량(예: 32GB = 16GB×2)이고 가격도 세트 가격
  // 패키지 판정: 이름의 '패키지'가 기준. 단, 다나와 구성이 전부 1장(16G*1 등)이거나 시트 비고에 [단품]이 있으면 단품 (1.1.8)
  //  다나와가 단품을 '패키지'로 등록한 경우 이름은 가격 대조 때문에 그대로 두고 여기서 단품으로 봄
  const kitSingle = it => {
    if (/\[단품\]/.test(it.note || '')) return true;
    const ks = it.kits ? Object.values(it.kits) : [];
    return ks.length > 0 && ks.every(k => { const m = String(k).match(/[*xX×]\s*(\d+)/); return m && Number(m[1]) === 1; });
  };
  //  반대로 이름에 '패키지'가 없어도 다나와 구성이 전부 2장 이상(16G*2 등)이면 패키지 (12/26, 예: ANACOMDA KING SNAKE 화이트)
  const kitMulti = it => { const ks = it.kits ? Object.values(it.kits) : []; return ks.length > 0 && !/\[단품\]/.test(it.note || '') && ks.every(k => { const m = String(k).match(/[*xX×]\s*(\d+)/); return m && Number(m[1]) >= 2; }); };
  const isPkg = it => !!it && it.cat === 'RAM' && (/패키지/.test(it.name) ? !kitSingle(it) : kitMulti(it));
  const PKG_STICKS = 2;   // 패키지 한 세트에 든 램 개수 (튜닝램은 대부분 2개 세트)
  // 판매 페이지의 "16GB×2"를 패키지 기준(32GB 1세트)으로 바꿈. 일반 램은 그대로
  function ramPack(it, cap, count, kitAll) {
    count = count || 1;
    if (!isPkg(it)) return { cap, count };
    const gb = c => { const m = String(c || '').match(/(\d+)\s*GB/i); return m ? Number(m[1]) : 0; };
    const on = it.prices.filter(p => p.price != null || p.sameSpec != null);   // 살 수 있는 용량을 먼저 보고, 하나도 없으면 적힌 용량으로
    const opts = new Set((on.length ? on : it.prices).map(p => gb(p.opt)).filter(Boolean));
    const g = gb(cap);
    if (!g) return { cap, count: 1 };
    // 4개 구성 제품이 따로 있으면 그것으로. 단, '16GB x4'처럼만 적혀 있고 4개 구성에 가격이 없으면 2개짜리 2세트로 볼 수 있는지 먼저 봄
    if (count > 2) { const q = it.prices.find(p => gb(p.opt) === g * count && sticksFor(it, p.opt) === count); if (q && (kitAll || on.includes(q) || !opts.has(g * PKG_STICKS))) return { cap: q.opt, count: 1 }; }
    // 원문이 낱개 용량×개수면 전체 용량으로 (16GB×2 → 32GB, 16GB×4 → 64GB)
    // 낱개 용량×세트 개수로 나눔 (16GB×2 → 32GB 1세트, 16GB×4 → 32GB 2세트)
    if (count > 1 && count % PKG_STICKS === 0 && (opts.has(g * PKG_STICKS) || !opts.size)) return { cap: g * PKG_STICKS + 'GB', count: count / PKG_STICKS };
    let total = g * count;
    if (count === 1 && !opts.has(g) && opts.has(g * PKG_STICKS)) total = g * PKG_STICKS;   // "16GB"만 적혀 있고 패키지에 16GB가 없으면 16GB×2 세트로 봄
    return { cap: total + 'GB', count: 1 };
  }

  // ----- 레인 공유 분류 -----
  // 결과 태그: 무엇과 무엇이 공유하는지 드러나게 (M.2와 메인 슬롯 공유, SATA와 서브 슬롯 공유, 서브 슬롯과 USB4 공유 …)
  // 듀얼 그래픽카드(2개 슬롯) 사용 시 x8 x8은 공유로 보지 않고 x8/x8 지원으로만 표시
  const LANE_ORDER = ['M.2와 메인 슬롯 공유', '서브 슬롯과 메인 슬롯 공유', 'M.2와 서브 슬롯 공유', 'SATA와 서브 슬롯 공유', '서브 슬롯끼리 공유', '서브 슬롯과 USB4 공유', 'M.2와 USB4 공유', 'USB 포트끼리 대역폭 공유', '저장장치끼리 공유', '상시 x2로 작동'];
  const MAIN_REF = /1번\s*슬롯|PCIe\s*1번|x8\s*x4|(?:5\.0|4\.0|PCIe)\s*x16\s*슬롯|5\.0\s*x16슬롯/i;
  const SUB_REF = /\(@\d\)|x[124]\s*슬롯|PCIe\s*[2-5]\s*번|x16\s*[2-5]번|PCIe\s*\d\.0\s*슬롯|^\s*[2-5]번\s*슬롯/i;
  function laneClass(text, pcie) {
    const tags = new Set(), left = [];
    let x8x8 = /x8\s*[·]?\s*x8/i.test(text) || /x16\(@8\)/i.test(pcie) || (String(pcie).match(/5\.0\s*x16(?!\s*\()/gi) || []).length >= 2;
    // 1.1.26: 슬롯 뒤의 케이스 기준 위치 '[2]', '[5], [7]'은 분류와 상관없으므로 지우고 읽음
    // 1.1.28: 가운뎃점(·) 표기도 읽음 — 'x8·x8' → 'x8 x8', '[5]·[7]' → 위치 표시, '…로 작동·2번 슬롯 비활성화' → 항목 구분
    const t = String(text || '').replace(/(x\d+)\s*·\s*(?=x\d)/gi, '$1 ').replace(/(\D)\s*·\s*(?=\d번\s*슬롯)/g, '$1, ')
      .replace(/\s*\[\d+\](?:\s*[,·]\s*\[\d+\])*/g, '').trim();
    if (!t || /^(레인\s*공유\s*)?없음$/.test(t)) return { tags: ['없음'], x8x8, left };
    let prevPcie = false;
    for (let c of t.split(/\s*\+\s*|,\s*(?=M\.2|PCIe|SATA|USB|듀얼|MCIO|U\.2|x\d|\d번\s*슬롯\s*비활성|사용\s*시|\d개|바이오스|[2-5]\.0)/i)) {
      c = c.trim(); if (!c) continue;
      const hit = [];
      const trig = c.match(/^(.*)(?:사용\s*시|작동\s*시)(.*)$/);
      const src = trig ? trig[1] : '', tgt = trig ? trig[2] : c;
      const dual = /듀얼\s*그래픽|(?:2개|슬롯)\s*(?:슬롯\s*)?사용\s*시\s*x8\s*x8|x16으로\s*작동\s*시|2개\s*슬롯\s*사용\s*시|슬롯\s*2개\s*사용\s*시/i.test(c) && !/M\.2|SATA/i.test(src);
      if (/바이오스/.test(c.replace(/\([^()]*\)/g, ''))) continue;   // "바이오스에서 변경 가능" 같은 설명만 있는 조각. 1.8.2: 괄호 안의 바이오스 설명은 빼고 봄 (공유가 통째로 빠지지 않게)
      if (dual) { x8x8 = x8x8 || /x8\s*x8/i.test(c); prevPcie = true; if (/상시/.test(c) && /x2|반토막/i.test(c)) tags.add('상시 x2로 작동'); continue; }
      if (/상시/.test(c) && /x2|반토막/i.test(c)) hit.push('상시 x2로 작동');
      const usb4 = /USB4|USB\s*40\s*Gbps|썬더볼트|thunderbolt/i.test(c);
      if (usb4 && /M\.2|x[24]\s*모드/i.test(c)) hit.push('M.2와 USB4 공유');
      else if (/USB/i.test(c) && /서로|끼리/.test(c) && !/M\.2|PCIe/i.test(c)) hit.push('USB 포트끼리 대역폭 공유');
      // PCIe 슬롯이 영향을 받는 경우 (대상 = "사용 시" 뒤, 없으면 문장 전체에서 M.2 부분을 뺀 나머지)
      const target = trig ? tgt : c.replace(/M\.2\s*\d번\s*슬롯(?:\([^)]*\))?(?:과|와)?/g, '');
      // 원인(사용 시 앞): M.2 / SATA / PCIe 슬롯. 앞이 비어 있으면 앞 문장의 M.2를 이어받은 것으로 봄
      const sM2 = !trig || /M\.2/i.test(src) || !/SATA|PCIe|x16|\(@|슬롯/i.test(src);
      const sSata = trig && /SATA/i.test(src) && !/M\.2/i.test(src);
      const sPcie = trig && /PCIe|x16|\(@/i.test(src.replace(/M\.2[^,]*?슬롯/g, ''));
      // M.2를 쓰면 다른 M.2가 느려지는 경우 ("M.2 3번 슬롯 사용 시 M.2 2번 슬롯 x2") → 저장장치끼리
      const m2m2 = trig && /M\.2/i.test(src) && /^\s*M\.2/i.test(tgt) && !/PCIe|x16|\(@/i.test(tgt);
      // 1.1.27: PCIe 슬롯이 우선인 경우 ("PCIe 4.0 x16(@4) 슬롯 사용 시 M.2 3번 슬롯 비활성화")
      const rev = trig && !/M\.2|SATA/i.test(src) && /PCIe|x16|\(@/i.test(src) && /^\s*M\.2/i.test(tgt);
      // 1.1.27: 둘이 나눠 쓰는 경우 ("M.2 3번 슬롯과 PCIe 4.0 x16(@4) 슬롯 동시 사용 시 둘 다 x2로 작동")
      const pairSrc = src.replace(/M\.2[^,]*?슬롯(?:과|와)?/g, '');
      const pair = trig && /동시/.test(src) && /M\.2/i.test(src) && /PCIe|x16|\(@/i.test(pairSrc) && !usb4;
      // 1.8.1: PCIe 서브 슬롯을 쓰면 SATA가 꺼지는 경우 ("PCIe 3.0 x16(@1) 슬롯 사용 시 SATA 0·1번 포트 비활성화") → 저장장치끼리가 아님
      const pSata = trig && !/M\.2|SATA/i.test(src) && /\(@\d\)|PCIe[^,]*x[124]\b/i.test(src) && /^\s*SATA/i.test(tgt);
      if (pSata) hit.push('SATA와 서브 슬롯 공유');
      else if (rev || pair) hit.push(/\(@\d\)|[2-5]번/.test(rev ? src : pairSrc) ? 'M.2와 서브 슬롯 공유' : 'M.2와 메인 슬롯 공유');
      else if (m2m2) hit.push('저장장치끼리 공유');
      else if (SUB_REF.test(target) && /PCIe|슬롯|x16|\(@/i.test(target) && !usb4) {
        if (sPcie && !/M\.2|SATA/i.test(src)) hit.push('서브 슬롯끼리 공유');
        else { if (sM2) hit.push('M.2와 서브 슬롯 공유'); if (sSata) hit.push('SATA와 서브 슬롯 공유'); }
      } else if (MAIN_REF.test(target) && !/상시/.test(target)) {
        if (sM2 || sSata) hit.push('M.2와 메인 슬롯 공유');
        // 1.1.27: "PCIe 5.0 x16 1번 슬롯 x8, 2번 슬롯 x4로 작동" → 서브 슬롯도
        if ((sM2 || sSata) && /1번\s*슬롯/.test(target) && /[2-5]번\s*슬롯/.test(target)) hit.push('M.2와 서브 슬롯 공유');
        if (sPcie) hit.push('서브 슬롯과 메인 슬롯 공유');
      } else if (usb4 && /PCIe|\(@/i.test(c)) hit.push('서브 슬롯과 USB4 공유');
      // 저장장치끼리 (M.2·SATA·U.2·MCIO)
      if (!pSata && /SATA|U\.2|MCIO/i.test(c) && !/PCIe|x16|슬롯\s*x2/i.test(target.replace(/SATA\s*\d/g, ''))) hit.push('저장장치끼리 공유');
      else if (/M\.2\s*\d번\s*슬롯은\s*\d번/i.test(c) || (/^M\.2\s*\d번\s*(?:슬롯\s*)?비활성/i.test(c))) hit.push('저장장치끼리 공유');
      // "2번 슬롯 비활성화"처럼 앞 문장에 이어지는 조각
      if (!hit.length && prevPcie && /^\d번\s*슬롯\s*비활성/.test(c)) hit.push('M.2와 서브 슬롯 공유');
      if (!hit.length) left.push(c);
      hit.forEach(h => tags.add(h));
      prevPcie = /PCIe|x16|슬롯/i.test(c);
    }
    const out = LANE_ORDER.filter(x => tags.has(x));
    return { tags: out.length ? out : ['없음'], x8x8, left };
  }

  // ----- 칩셋 등급 (같은 소켓 계열 안에서만 비교) -----
  const CHIP_TIER = {
    AM4: ['A520', 'B550', 'X570'], AM5: [['A620', 'A620(A)'], ['B840'], ['B650'], ['B650E', 'B850'], ['X670'], ['X870'], ['X670E'], ['X870E']],
    LGA1700: ['H610', 'B760', 'H770', 'Z790'], LGA1851: ['H810', 'B860', 'Z890']
  };
  function chipRank(chip) {
    const c = String(chip || '').toUpperCase().replace(/\s+/g, '').replace(/\(A\)$/, '');
    for (const [fam, tiers] of Object.entries(CHIP_TIER)) {
      const i = tiers.findIndex(t => (Array.isArray(t) ? t : [t]).some(x => x.toUpperCase().replace(/\(A\)$/, '') === c));
      if (i >= 0) return { fam, rank: i };
    }
    return null;
  }

  // 1.2.2: 메인보드 가로 폭(mm) — 시트 '폼팩터' 'E-ATX(277mm)' 또는 감점 요소 'E-ATX(277mm) 보드로…'
  function mbWidth(it) {
    if (!it || typeof it !== 'object') return null;
    const sf = String(((it.allSpecs || it.specs || []).find(([h]) => h === '폼팩터') || [])[1] || '') + ' ' + String(it.minus || '');
    const m = sf.match(/E-?ATX\s*\(\s*(\d{3})\s*mm\s*\)/i);
    return m ? Number(m[1]) : null;
  }
  function mbForm(itOrName) {
    const it = typeof itOrName === 'object' ? itOrName : null, n = String(it ? it.name : itOrName);
    if (it) {   // 1.1.32: 시트 '폼팩터' 칸이 있으면 그 값 (없으면 아래처럼 이름으로 판단)
      const sf = String(((it.allSpecs || it.specs || []).find(([h]) => h === '폼팩터') || [])[1] || '').replace(/\s*\(.*\)\s*$/, '').trim().toUpperCase().replace(/^MATX$/, 'M-ATX').replace(/^EATX$/, 'E-ATX').replace(/^MINI-?ITX$/, 'ITX');
      if (FORM.includes(sf)) return sf;
      if (it.form) return it.form;
    }
    if (/E-?ATX/i.test(n) || (it && /E-?ATX/i.test(it.minus || ''))) return 'E-ATX';   // 시트 감점 요소에 E-ATX라고 적힌 보드
    const mn = it ? String(it.minus || '') : '';   // 감점 요소에 적힌 규격 (이름으로 알 수 없는 보드용)
    if (/(?<![a-z])(M-?ATX|mATX|마이크로\s*ATX)/i.test(mn)) return 'M-ATX';
    if (/(?<![a-z])(Mini-?ITX|ITX)(?![a-z])/i.test(mn)) return 'ITX';
    if (/\b[ABHQXZ]\d{3}E?-G\b/i.test(n)) return 'M-ATX';   // ASUS ROG STRIX B850-G 처럼 M 없이 G로 표기하는 M-ATX
    if (/ITX/i.test(n)) return 'ITX';
    if (/M-?ATX|mATX/i.test(n)) return 'M-ATX';
    const m = n.match(/\b[ABHQXZ]\d{3}([A-Z]*)(?:-([A-Z]+))?/i);
    if (m) {
      const suf = (m[1] || '').toUpperCase(), part = (m[2] || '').toUpperCase();
      if (/I$/.test(suf) || part === 'I') return 'ITX';
      if (suf.includes('M')) return 'M-ATX';
    }
    return 'ATX';
  }
  // 후면 커넥터(BTF) 보드: 이름(BTF·프로젝트 제로) 또는 가점·부가기능의 'BTF 보드' (AORUS STEALTH, 토마호크 PZ 등 이름에 BTF가 없는 보드)
  const isBtf = x => typeof x === 'string' ? /BTF|프로젝트\s*제로|project\s*zero/i.test(x)
    : !!x && (/BTF|프로젝트\s*제로|project\s*zero/i.test(x.name || '') || /BTF\s*보드/i.test((x.plus || '') + ' ' + ((x.allSpecs || x.specs || []).find(([h]) => h === '부가기능') || [])[1]));
  // 전원부: "12+2페이즈, 총 600A Dr.MOS" / CPU "250W / 600A Dr.MOS"
  const ampOf = s => { const m = String(s || '').match(/(\d+)\s*A\b/); return m ? Number(m[1]) : null; };
  const vrmClass = s => (/SPS/i.test(s) ? 3 : /Dr\.?\s*MOS/i.test(s) ? 2 : /모스펫|mosfet/i.test(s) ? 1 : 0);
  const VRM_NAME = ['', '일반 모스펫', 'Dr.MOS', 'SPS'];
  // 수랭 라디에이터를 케이스 자리(전면/상단/하단/측면)에 달 수 있는지
  function radFits(posText, size) {
    const t = String(posText || '');
    if (!t || /^x$/i.test(t.trim()) || /불가|없음/.test(t) && !/\d{3}mm/.test(t)) return false;
    const max = Number((t.match(/(\d{3})\s*mm/) || [])[1] || 0);
    if (!max) return false;
    const fam = s => (s % 140 === 0 && s !== 840 ? 140 : 120);
    const banned = [...t.matchAll(/(\d{3})\s*mm\s*불가/g)].map(m => Number(m[1]));
    if (banned.includes(size) || banned.some(b => fam(b) === fam(size) && b <= size)) return false;
    if (fam(max) === fam(size)) return size <= max;
    // 다른 크기 계열: 560 자리 → 480까지, 420 자리 → 360까지, 480 자리 → 420까지(불가 표기 없으면), 360 자리 → 280, 280 자리 → 240, 240 자리 → 140
    const cross = { 560: 480, 420: 360, 480: 420, 360: 280, 280: 240, 240: 140, 140: 120 };
    return size <= (cross[max] || 0);
  }
  // 파워 CPU 보조전원 커넥터 목록: "8+(4+4) Y자 1개, 4+4 독립 1개" → ['8', '4+4', '4+4']
  function psuEps(text) {
    const out = [];
    for (const part of String(text || '').split(',')) {
      const m = part.match(/([\d+()]+)\s*(Y자|독립)\s*(\d+)\s*개/);
      if (!m) continue;
      const specTxt = m[1], n = Number(m[3]);
      let conns;
      if (m[2] === '독립') conns = [specTxt.replace(/[()]/g, '')];
      else if (specTxt === '4+4') conns = ['4+4', '4+4'];
      else conns = specTxt.split(/\+(?![^(]*\))/).map(s => s.replace(/[()]/g, ''));
      for (let i = 0; i < n; i++) out.push(...conns);
    }
    return out;
  }
  // 파워 PCIe 8핀 커넥터 개수: "독립 3개, Y자 1개" → 5개 (Y자 1개에 커넥터 2개)
  function psuPcie(text) {
    const t = String(text || ''); let n = 0, y = 0;
    for (const m of t.matchAll(/독립\s*(\d+)\s*개/g)) n += Number(m[1]);
    for (const m of t.matchAll(/Y자\s*(\d+)\s*개/g)) { n += Number(m[1]) * 2; y += Number(m[1]); }
    for (const m of t.matchAll(/8핀\s*(\d+)\s*개\s*\(그래픽카드측\)/g)) n += Number(m[1]);
    return { n, y, known: /\d/.test(t) };
  }

  // Y자 8핀 케이블을 써도 괜찮은 그래픽카드 최대 전력 (그래픽카드 8핀 개수별): 8핀 2개 카드는 약 220W, 3개 이상 카드는 약 360W까지
  const Y_CABLE_MAX_W = n8 => n8 <= 2 ? 220 : 360;
  // SSD 자체 방열판: 이름(히트싱크·heatsink·방열판) 또는 시트 비고·가점·이슈의 '방열판 탑재/포함'
  const ssdNotes = it => [it.note, it.plus, it.issue].filter(Boolean).join(' ');
  const ssdHasHeatsink = it => /히트싱크|heatsink|방열판/i.test(it.name) || /방열판(이|을)?\s*(탑재|포함|있음|장착|사이즈)|히트싱크(가|를)?\s*(탑재|포함)/i.test(ssdNotes(it));
  // ===== 액세서리 (01/01, 시트 '액세서리' 탭) — 점수가 없어 부품 목록(items)에 섞지 않고 따로 둠 =====
  // 연결 단자 글자 → { t: '24'|'eps'|'p8'|'h'(16핀), n: 개수 }. '8핀 2개'처럼 종류가 빠진 쪽은 반대쪽(파워 쪽) 종류를 따름
  const accPlug = (t, from) => {
    const n = Number((String(t).match(/핀\s*(\d+)\s*개/) || [])[1] || 1) * Number((String(t).match(/\((\d+)개 세트\)/) || [])[1] || 1);
    if (/24\s*핀/.test(t)) return { t: '24', n }; if (/16\s*핀/.test(t)) return { t: 'h', n };
    if (/8\s*핀/.test(t)) return { t: /PCIe/i.test(t) ? 'p8' : /CPU/i.test(t) ? 'eps' : from ? from.t : 'p8', n };
    return null;
  };
  function buildAccs(raw, price) {
    if (raw['액세서리'] == null) return [];
    const rows = parseCsv(raw['액세서리']), head = (rows[0] || []).map(norm), P = price['액세서리'] || {};
    return rows.slice(2).map(r => {
      const g = h => { const i = head.indexOf(h); return i >= 0 ? norm(r[i]) : ''; }, name = g('제품명');
      if (!name) return null;
      const conn = g('연결 단자'), [f, t] = conn.split('→').map(x => x.trim()), from = accPlug(f || ''), to = t ? accPlug(t, from) : null;
      if (to && from && /개 세트\)/.test(t)) from.n = to.n;
      const a = { cat: '액세서리', name, alias: g('제품 별명'), type: g('분류'), brand: g('제조사'), color: g('색상'), conn, size: g('길이·크기'), led: g('LED·화면'), ctrl: g('컨트롤러'), need: g('필요한 연결'),
        feat: g('부가기능'), warranty: g('보증 기간'), issue: g('이슈'), link: g('다나와 링크'), note: g('비고'), from, to };
      const q = P[name] || {}; a.prices = Object.keys(q).map(opt => ({ opt, price: q[opt] })).sort((x, y) => /화이트|white/i.test(x.opt) - /화이트|white/i.test(y.opt));
      a.search = accFlat([name, a.alias, a.color, a.type, conn, /h/.test((to || {}).t || '') ? '12v2x6 12vhpwr' : ''].join(' '));
      return a;
    }).filter(Boolean);
  }
  const accFlat = t => String(t || '').toLowerCase().replace(/[\s\-_·.,()]/g, '').replace(/[×*]/g, 'x').replace(/흰색/g, '화이트').replace(/검정색?|검은색/g, '블랙');
  // 이름 검색: 친 낱말이 모두 든 제품, 없으면 절반 넘게 맞는 제품 (시트 순서)
  function accSearch(db, q) {
    const L = (db && db.accs) || [], ws = String(q || '').replace(/듀얼\s*8\s*핀|8\s*핀\s*[x×*]\s*2/gi, '2x8핀').replace(/트리플\s*8\s*핀|8\s*핀\s*[x×*]\s*3/gi, '3x8핀').replace(/스트라이머|strimmer/gi, '스트리머').split(/\s+/).map(accFlat).filter(Boolean);
    if (!ws.length) return L.slice();
    const sc = L.map(a => ({ a, n: ws.filter(w => a.search.includes(w)).length })), best = Math.max(0, ...sc.map(x => x.n));
    return best * 2 < ws.length || !best ? [] : sc.filter(x => x.n === best).map(x => x.a);
  }
  // 사양 글에서 액세서리 줄 찾기 → { hits: [{ a, opt, c, line } 또는 { n, c, line }(제품을 못 정함)], rest: 그 줄을 뺀 글 }
  const ACC_FAM = [[/스트리머|스트라이머|strimm?er/i, /STRIMER/], [/유니버[설셜]\s*스크린|universal\s*screen/i, /Universal Screen/], [/(?<![a-z\d])dy\s?-?\s?2(?![a-z\d])/i, /^JONSBO DY-2/], [/유니파스|unifas/i, /UNIFAS/],
    [/(?:러빙쿨|lovingcool).*(?:(?<![a-z])e\s?-?\s?[23][48]|(?<!\d)24\s*(?:핀|pin)|8\s*(?:핀|pin)|슬리빙|연장)/i, /^러빙쿨/], [/glare\s?-?\s?line|글레어\s*라인/i, /GLARE-LINE/], [/ihtp\s*ec|ihtp.*케이블/i, /^iHTP/], [/xpg\s*(?:prime|프라임)\s*argb/i, /XPG PRIME/]];
  function accFromText(db, text, gpu) {
    const L = (db && db.accs) || [], hits = [], src = String(text || '');
    if (!L.length) return { hits, rest: src };
    const port = gpu ? spec(gpu, '전원 포트') : '', g8 = Number((port.match(/8핀\s*(\d+)\s*개/) || [])[1] || 0);
    const isPin = x => /핀|pin|2\s?x\s?6|vhpwr|컨트롤러|화이트|블랙/i.test(x) && !/[가-힣]/.test(x.replace(/핀|개|케이블|연장|듀얼|트리플|와이드|그래픽카드|메인보드|컨트롤러|미?포함|동봉|별매|화이트|블랙|용/g, ''));
    const rest = src.split(/\r?\n/).map(line => {
      const fam = ACC_FAM.find(([re]) => re.test(line)); if (!fam) return line;
      const all = L.filter(a => fam[1].test(a.name));
      if (!all.length || /무상|무료|증정|사은품|서비스|(?<!컨트롤러\s*)(?:별매|미포함)/.test(line)) return line;   // 덤으로 주는 것은 안 셈
      // '케이블 : …'이 아닌 줄(부품 줄 끝에 덧붙인 것, 제목 없는 줄)은 액세서리가 적힌 조각만 떼어 내고 나머지는 부품 인식으로
      const hd = (line.match(/^\s*([^:：]{1,14})[:：]/) || [])[1] || '', accHd = hd && (/케이블|튜닝|연장|액세서리|악세/.test(hd) || !/cpu|프로세서|보드|램|ram|메모리|그래픽|vga|gpu|ssd|hdd|저장|파워|psu|케이스|쿨러|팬|fan/i.test(hd));
      let t = line, left = '';
      if (!accHd) { const sg = line.split(/(\s\/\s|\s\+\s|[(),])/), i0 = sg.findIndex(x => fam[0].test(x));
        if (i0 >= 0) { let i1 = i0 + 1; while (i1 + 1 < sg.length && isPin(sg[i1 + 1])) i1 += 2; t = sg.slice(i0, i1).join(''); left = [...sg.slice(0, Math.max(0, i0 - 1)), ...sg.slice(i1)].join(''); if (i0 === 0 && hd) left = hd + ':' + left; } }
      t = t.replace(/^\s*[가-힣a-z /·]{2,12}\s*[:：]\s*/i, '').trim(); const got = [], part = !!hd && !accHd;
      if (!/[가-힣a-z\d]/i.test(left.replace(/^[^:：]*[:：]/, ''))) left = '';
      const code = t.match(/e\s?-?\s?([23][48])\s?([bw])(?![a-z])/i), exact = all.find(a => accFlat(t).includes(accFlat(a.name))) || (code && all.find(a => a.name.includes(`E-${code[1]}${code[2].toUpperCase()}`)));
      // 개수: 줄 끝의 'x2', '2개' ('8핀x2'의 x2는 단자 수라서 뺌)
      const c = Math.min(10, Math.max(1, Number((t.match(/(?<![핀\d])\s+[x×*]\s?(\d{1,2})\s*$/i) || t.match(/(\d{1,2})\s*개\s*$/) || [])[1] || 1)));
      const optOf = a => { const q = a.prices; if (q.length < 2) return q[0] ? q[0].opt : ''; const ctl = (a.ctrl.match(/^(\S+?)만 포함/) || [])[1];
        const w = ctl ? q.find(x => x.opt.includes(ctl) === /컨트롤러\s*(?:포함|동봉|세트)|-t(?![a-z])/i.test(t)) : /화이트|흰색|white/i.test(t) ? q.find(x => /화이트/.test(x.opt)) : q.find(x => /블랙/.test(x.opt)); return (w || q[0]).opt; };
      if (exact) { hits.push({ a: exact, opt: optOf(exact), c, line }); return left; }
      const x3 = /3\s*[x×*]\s*8|8\s*(?:핀|pin|p)?\s*[x×*]\s*3|트리플|triple/i.test(t), x2 = /2\s*[x×*]\s*8|8\s*(?:핀|pin|p)?\s*[x×*]\s*2|듀얼|dual/i.test(t), h = /12v\s?-?\s?2\s?x\s?6|12vhpwr|16\s*(?:핀|pin|p)|12\s*\+\s*4/i.test(t), eps = /cpu|eps|보조\s*전원/i.test(t);
      const kinds = [];
      if (/24\s*(?:핀|pin|p(?![a-z]))/i.test(t)) kinds.push(a => a.to && a.to.t === '24');
      if (h && /변환|\bto\b|→/i.test(t) && all.some(a => a.to && a.to.t === 'h' && a.from.t === 'p8')) kinds.push(a => a.to && a.to.t === 'h' && a.from.t === 'p8');
      else {
        if (h) kinds.push(a => a.to && a.to.t === 'h' && a.from.t === 'h' && /와이드|wide/i.test(t) === /WIDE/.test(a.name));
        if (eps && /8\s*(?:핀|pin|p)?|cpu/i.test(t)) kinds.push(a => a.to && a.to.t === 'eps');
        else if (x3 || x2 || /(?<![\d.])8\s*(?:핀|pin|p(?![a-z]))/i.test(t)) { const want = x3 ? 3 : x2 ? 2 : g8; kinds.push(a => a.to && a.to.t === 'p8' && (!want || a.to.n === want || !all.some(b => b.to && b.to.t === 'p8' && b.to.n === want))); }
      }
      if (!kinds.length) kinds.push(() => true);
      const plus = /플러스|plus|(?<![a-z])v2(?![a-z\d])/i.test(t), col = /화이트|흰색|white/i.test(t) ? '화이트' : /블랙|검정|black/i.test(t) ? '블랙' : '';
      const c1 = kinds.length > 1 ? 1 : c;
      for (const k of kinds) {
        let l = all.filter(k);
        if (/STRIMER/.test(fam[1].source)) l = l.filter(a => /PLUS/.test(a.name) === plus);
        const by = f => { const z = l.filter(f); if (z.length) l = z; };
        if (/rvs|리버스/i.test(t)) by(a => /RVS/.test(a.name)); else if (/std/i.test(t)) by(a => /STD/.test(a.name));
        if (col) by(a => a.color.includes(col));
        got.push(l.length === 1 ? { a: l[0], opt: optOf(l[0]), c: c1, line } : { n: t.slice(0, 60), c: c1, line });
      }
      const ok = got.filter(x => x.a); if (!ok.length && part) return line;
      hits.push(...(ok.length ? ok : got.slice(0, 1)));
      return left;
    }).join('\n');
    return { hits, rest };
  }
  // 액세서리 케이블 단자 ↔ 그래픽카드·메인보드·파워 (컨트롤러 유무는 일부러 안 봄: 리안리 팬 3팩에 들어 있거나 쓰던 것을 다시 쓰는 경우가 많음)
  function accChecks(acc, gpus, mb, psu, add) {
    const L = acc.filter(x => x.a && x.a.to), by = t => L.filter(x => x.a.to.t === t), cnt = l => l.reduce((a, x) => a + x.a.to.n * x.c, 0), nm = l => l.map(x => x.a.name + (x.c > 1 ? ` × ${x.c}` : '')).join(', ');
    let bad = 0; const say = (...a) => { bad++; add(...a); };
    const h = by('h'), p = by('p8'), eps = by('eps'), pH = psu ? String(spec(psu, '12V-2x6 케이블') || '') : '', p8 = psu ? psuPcie(spec(psu, 'PCIe 8핀 케이블')) : { known: false };
    if (gpus.length) {
      const port = gpus.map(g => spec(g, '전원 포트')), n8 = port.reduce((a, t) => a + Number((t.match(/8핀\s*(\d+)\s*개/) || [])[1] || 0), 0), nh = port.reduce((a, t) => a + (/12V-2x6|12VHPWR/i.test(t) ? Number((t.match(/12V[^,]*?(\d+)\s*개/) || [])[1] || 1) : 0), 0);
      if (n8 || nh) {
        if (h.length && !nh) say('warn', '액세서리 케이블이 그래픽카드 단자와 안 맞음', `${nm(h)}: 16핀 케이블인데 그래픽카드 전원 단자는 8핀 ${n8}개입니다.`);
        else if (cnt(h) > nh) say('note', '16핀 연장 케이블이 그래픽카드 단자보다 많음', `케이블 ${cnt(h)}개, 그래픽카드 16핀 ${nh}개`);
        if (p.length && !n8) /없음|별매/.test(pH) ? say('note', '8핀 연장 케이블은 변환 젠더 앞에 연결', `${nm(p)}: 그래픽카드 전원 단자가 16핀이라 바로 꽂을 수 없습니다. 파워의 8핀과 그래픽카드 동봉 변환 젠더 사이에 이어야 합니다.`)
          : say('warn', '액세서리 케이블이 그래픽카드 단자와 안 맞음', `${nm(p)}: 8핀 케이블인데 그래픽카드 전원 단자는 16핀(12V-2x6)입니다.`);
        else if (p.length && cnt(p) < n8) say('note', `그래픽카드 8핀 ${n8}개 중 ${cnt(p)}개만 연장됨`, `${nm(p)}. 남은 8핀은 파워 케이블을 바로 꽂아야 합니다.`);
        else if (p.length && cnt(p) > n8) say('note', `8핀 연장 케이블이 ${cnt(p) - n8}개 남음`, `${nm(p)}: 8핀 ${cnt(p)}개, 그래픽카드 전원 단자 8핀 ${n8}개`);
      }
      for (const x of L) { const m = String(x.a.issue || '').match(/RTX\s*(\d{4})/i); if (m && gpus.some(g => new RegExp(`\\b${m[1]}\\b`).test(g.name))) say('warn', `${x.a.name}: 확인 필요`, x.a.issue); }
    }
    if (psu) {
      const conv = h.filter(x => x.a.from && x.a.from.t === 'p8'), ext = h.filter(x => x.a.from && x.a.from.t === 'h'), need8 = conv.reduce((a, x) => a + x.a.from.n * x.c, 0);
      if (ext.length && /없음|별매/.test(pH)) say('warn', '파워에 16핀 케이블이 없어 연장 케이블을 바로 못 꽂음', `${nm(ext)}: 그래픽카드에 동봉된 변환 젠더 뒤에 이어야 합니다.`);
      if (need8 && p8.known && p8.n < need8) say('bad', '변환 케이블에 꽂을 파워 8핀이 부족함', `${nm(conv)}: 8핀 ${need8}개 필요, 파워 ${p8.n}개`);
    }
    if (eps.length && mb) {
      const conns = String(spec(mb, '보조전원')).split('+').map(t => t.trim()).filter(t => /^[48]$/.test(t)), n = cnt(eps);
      if (conns.length && n > conns.length) say('note', `CPU 8핀 연장 케이블이 ${n - conns.length}개 남음`, `${nm(eps)}: 8핀 ${n}개, 메인보드 CPU 보조전원 ${conns.join('+')}핀`);
      else if (conns.length && conns.includes('4')) say('note', 'CPU 보조전원 4핀에 꽂을 수 있는지 확인 필요', `메인보드 CPU 보조전원이 ${conns.join('+')}핀입니다. ${nm(eps)}의 커넥터가 4+4핀으로 나뉘어야 4핀 단자에 꽂힙니다.`);
    }
    if (mb) { const t = L.filter(x => /5V 3핀 ARGB/.test(x.a.need) && !/^포함/.test(x.a.ctrl)), ah = spec(mb, 'ARGB 헤더 수'); if (t.length && /^0/.test(ah)) say('warn', '메인보드에 ARGB 헤더가 없음', `${nm(t)}: 불빛을 켜려면 5V 3핀 ARGB 헤더나 별도 ARGB 컨트롤러가 필요합니다.`); }
    if (L.length && !bad && (gpus.length || mb)) add('ok', '액세서리 케이블 단자 일치');
  }

  function checkBuild(rows, opt) {
    const R = [];
    const add = (level, title, detail) => R.push({ level, title, detail: detail || '' });
    const one = cat => (rows.find(r => r.it && r.it.cat === cat) || {}).it;
    const cpu = one('CPU'), mb = one('메인보드'), gpu = (mainGpu(rows) || {}).it, psu = one('파워서플라이'), cs = one('케이스'), cool = one('CPU쿨러');
    const ramRows = rows.filter(r => r.it && r.it.cat === 'RAM'), ramRow = ramRows[0], ram = ramRow && ramRow.it;   // 1.1.30: 램이 여러 줄이면 개수는 합쳐서, 규격·속도는 줄마다
    const ssds = rows.filter(r => r.it && r.it.cat === 'SSD').map(r => r.it);
    // 12/25: 그래픽카드 여러 장 — 주 카드부터 한 장씩 펼친 목록
    const gpuRows = rows.filter(r => r.it && r.it.cat === '그래픽카드'), gpus = gpuRows.slice().sort((a, b) => (b.it === gpu) - (a.it === gpu)).flatMap(r => Array(r.count || 1).fill(r.it));

    // 1.8.4: 라이젠 8000번대(피닉스)는 그래픽카드 레인이 적음 — 8700·8600·8400은 4.0 x8, 8500G·8300G는 4.0 x4
    const phx = cpu && gpu && /피닉스|라이젠/.test(cpu.name) && (cpu.name.match(/(?<!\d)8([3-7])00G?E?F?(?![\dX])/i) || [])[1];
    if (phx) { const x4 = phx === '5' || phx === '3';
      add(x4 ? 'warn' : 'note', `CPU 때문에 그래픽카드가 PCIe 4.0 x${x4 ? 4 : 8}로 작동`, `이 CPU는 PCIe 5.0을 지원하지 않고 그래픽카드 레인도 ${x4 ? 4 : 8}개뿐이라, 메인보드 슬롯이 5.0 x16이어도 그대로 쓰지 못합니다. ${x4 ? '그래픽카드 성능 손해가 크므로 다른 CPU를 권장합니다.' : '상위 그래픽카드나 VRAM이 적은 그래픽카드는 성능이 떨어질 수 있습니다.'}`); }
    // CPU ↔ 메인보드 소켓
    if (cpu && mb) {
      const a = cpuSocket(cpu.name), b = mbSocket(mb);
      if (a && b) a === b ? add('ok', `CPU 소켓 일치 (${a})`) : add('bad', 'CPU와 메인보드 소켓이 다름', `CPU ${a}, 메인보드 ${b} → 장착할 수 없습니다.`);
      // 애즈락 AM5 보드 + 라이젠 9000번대(그래니트 릿지): CPU 손상(번) 보고가 많은 조합 (12/2 결정, 시트 점수 0/0과 함께)
      if (/asrock|애즈락/i.test(mb.name) && b === 'AM5' && /그래니트\s*릿지|라이젠\s*\d\s*-\s*6세대|\b9\d{3}X3D2?\b|\b9\d{3}[XF]?\b(?=.*라이젠|.*AMD)/i.test(cpu.name) && /라이젠|ryzen|AMD/i.test(cpu.name))
        add('bad', '애즈락 AM5 메인보드 + 라이젠 9000번대: CPU 손상(번) 보고 다수 조합', `${mb.name}와(과) ${cpu.name} 조합에서 CPU가 손상됐다는 보고가 많습니다. 다른 제조사 메인보드를 권장합니다.`);
      // 전원부
      const need = ampOf(spec(cpu, '소비 전력 / 권장 전원부')), needCls = vrmClass(spec(cpu, '소비 전력 / 권장 전원부'));
      const have = ampOf(spec(mb, '전원부 성능')), haveCls = vrmClass(spec(mb, '전원부 성능'));
      if (need && have) {
        if (have < need * 0.7) add('bad', '메인보드 전원부가 많이 부족함', `CPU 권장 ${need}A, 메인보드 ${have}A → 성능 저하·발열 위험이 큽니다.`);
        else if (have < need) add('warn', '메인보드 전원부가 권장보다 약함', `CPU 권장 ${need}A, 메인보드 ${have}A → 고부하에서 클럭이 떨어질 수 있습니다.`);
        else if (needCls && haveCls && haveCls < needCls) add('warn', '메인보드 전원부 소자가 권장보다 낮음', `권장 ${VRM_NAME[needCls]}, 메인보드 ${VRM_NAME[haveCls]} (용량은 ${have}A로 충분)`);
        else add('ok', `메인보드 전원부 충분 (${have}A / 권장 ${need}A)`);
      }
      // 최대 PPT가 정해진 보드 (전원부 성능 칸 "최대 PPT 120W" / "최대 PPT 90W 추정", 12/5): CPU 최대 소비 전력이 더 크면 최대 성능을 못 냄
      const cw = Number((String(spec(cpu, '소비 전력 / 권장 전원부')).match(/(\d+)\s*W/) || [])[1] || 0);
      const pm = String(spec(mb, '전원부 성능')).match(/최대\s*PPT\s*(\d+)\s*W(\s*추정)?/i);
      // 1.1.24: 10W 또는 5% 중 큰 값까지 넘는 건 차이가 작아 경고하지 않음
      if (pm && cw && cw > Number(pm[1]) + Math.max(10, Number(pm[1]) * 0.05)) {
        const est = !!pm[2];
        add(est ? 'note' : 'warn', `메인보드가 CPU 전력을 제한함 (최대 PPT ${pm[1]}W${est ? ' 추정' : ''})`,
          `${cpu.name}의 최대 소비 전력은 ${cw}W인데 이 메인보드는 ${pm[1]}W${est ? '(추정)' : ''}까지만 공급합니다. 고부하에서 CPU가 최대 성능을 내지 못합니다.`);
      }
      // 전원부 방열판 없음 + 전력 높은 CPU (12/5): 120W 이상 주의, 90~120W 안내
      if (/^없음$/.test(String(spec(mb, '전원부 방열판 등급')).trim()) && cw > 90) {
        if (cw >= 120) add('warn', '메인보드 전원부 방열판이 없음', `${cpu.name}(최대 ${cw}W)처럼 전력이 높은 CPU는 방열판 없는 전원부가 뜨거워져 고부하에서 클럭이 떨어질 수 있습니다.`);
        else add('note', '메인보드 전원부 방열판이 없음', `CPU 최대 ${cw}W: 오래 고부하를 걸면 전원부 온도가 높을 수 있습니다. 케이스 공기 흐름을 확인해 주세요.`);
      }
    }
    // 내장 그래픽 없는 CPU
    if (cpu && !gpu && !(opt && opt.partial)) {
      const noIgpu = /\d{3,5}K?F\b/i.test(cpu.name) || (/라이젠\d-4세대/.test(cpu.name) && !/\d{4}G/i.test(cpu.name));
      if (noIgpu) add('bad', '그래픽카드가 필요함', '내장 그래픽이 없는 CPU라 그래픽카드 없이는 화면이 나오지 않습니다.');
    }
    // 램 ↔ 메인보드
    if (ram && mb) {
      const want = mbDdr(mb), genOf = r => (spec(r, '세대').match(/DDR\d/) || [])[0] || (r.name.match(/DDR\d/) || [])[0] || '';
      const gens = [...new Set(ramRows.map(r => genOf(r.it)).filter(Boolean))];
      if (want && gens.length) gens.every(g => g === want) ? add('ok', `램 규격 일치 (${want})`) : add('bad', '램 규격이 메인보드와 다름', `메인보드 ${want}, 램 ${gens.join('·')} → 꽂을 수 없습니다.`);
      const sticks = r => (r.count || 1) * (isPkg(r.it) ? sticksFor(r.it, r.opt) : 1);
      const slots = Number(spec(mb, '램 슬롯')) || 0, cnt = ramRows.reduce((a, r) => a + sticks(r), 0);
      if (slots && cnt > slots) add('bad', '램 개수가 슬롯보다 많음', `메인보드 슬롯 ${slots}개, 램 ${cnt}개` + (ramRows.length > 1 ? ` (램 ${ramRows.length}종 합계)` : isPkg(ram) ? ` (패키지 ${ramRow.count || 1}세트, 세트당 ${cnt / (ramRow.count || 1)}장)` : ''));
      const maxSp = Number(spec(mb, '램 속도')) || 0;
      const speedOf = r => Number((spec(r, '클럭-CL').match(/^(\d{4,5})/) || [])[1] || (r.name.match(/-(\d{4,5})/) || [])[1] || 0);
      const speed = Math.max(0, ...ramRows.map(r => speedOf(r.it)));
      if (speed && maxSp && speed > maxSp) add('warn', '램 속도가 메인보드 최대보다 빠름', `램 ${speed}, 메인보드 최대 ${maxSp} → ${maxSp} 이하로 동작합니다.`);
    }
    // 1.8.4: 램을 1개만 담음 (싱글 채널)
    if (ram && ramRows.reduce((a, r) => a + (r.count || 1) * (isPkg(r.it) ? sticksFor(r.it, r.opt) : 1), 0) === 1) add('note', '램 1개 (싱글 채널)', `2개를 꽂을 때보다 게임 성능이 조금 낮습니다. 3D 캐시가 있는 라이젠(X3D)은 차이가 작고, 인텔은 더 큽니다.${cpu && !gpu ? ' 내장그래픽으로 쓰면 훨씬 크게 느려집니다.' : ''}`);
    if (new Set(ramRows.map(r => r.it.name)).size > 1) add('warn', '서로 다른 램을 함께 씀', `${[...new Set(ramRows.map(r => r.it.name))].join(' + ')} → 속도·타이밍이 낮은 쪽에 맞춰지고, 섞어 쓰면 부팅·안정성 문제가 생길 수 있습니다. 같은 제품(키트)을 권장합니다.`);
    // 램 이슈 '인텔 15세대 호환 X' + 15세대(LGA1851) CPU·메인보드 (1.1.24). '32GB 모델 인텔 15세대 호환 X'처럼 용량이 적힌 이슈는 그 용량일 때만
    for (const ramRow of ramRows) { const ram = ramRow.it;   // 1.1.30: 램 줄마다
    if (ram && ((cpu && cpuSocket(cpu.name) === '1851') || (mb && mbSocket(mb) === '1851'))) {
      const optGb = Number((String(ramRow.opt || '').match(/(\d+)\s*GB/i) || [])[1] || 0);
      for (const t of String(ram.issue || '').split(/\s*,\s*/)) {
        const m = t.match(/^(?:(\d+)\s*GB\s*모델\s*)?인텔\s*15\s*세대\s*호환\s*X/i);
        if (!m) continue;
        if (m[1] && optGb && Number(m[1]) !== optGb) continue;
        add(m[1] && !optGb ? 'warn' : 'bad', '램이 인텔 15세대(코어 울트라 200S)와 호환되지 않음',
          `${ram.name}${m[1] ? ` ${m[1]}GB 모델` : ''}은 인텔 15세대 플랫폼에서 호환 문제가 보고된 제품입니다.${m[1] && !optGb ? ' 고른 용량을 확인해 주세요.' : ' 다른 램을 권장합니다.'}`);
      }
    }
    }
    // 1.1.32: 파워 ↔ 케이스 (파워 탭 '규격'·'깊이' / 케이스 '파워서플라이' 칸의 규격·최대 길이)
    if (psu && cs && psu.bundleOf === cs.name) add('ok', '케이스 동봉 파워 (미리 장착, 규격·길이 검사 생략)');
    else if (psu && cs) {
      const pf = String(spec(psu, '규격') || '').toUpperCase().trim(), pd = Number((String(spec(psu, '깊이') || '').match(/(\d{2,3})\s*mm/) || [])[1] || 0);
      const csTxt = spec(cs, '파워서플라이') || '', cf = String(spec(cs, '파워 규격') || ''), cmax = Number((String(spec(cs, '파워 최대 길이') || '').match(/(\d{2,3})/) || [])[1] || 0);
      const forms = cf.split(/\s*,\s*/).filter(Boolean), atxOk = !csTxt || forms.includes('ATX') || !forms.length;
      if (pf === 'ATX' && csTxt && !atxOk) add('bad', '케이스가 ATX 파워를 지원하지 않음', `케이스 파워 규격 ${forms.join(', ')}, 담은 파워는 ATX입니다. SFX(-L) 파워가 필요합니다.`);
      else if (pf === 'SFX-L' && csTxt && !atxOk && !forms.includes('SFX-L')) add('bad', '케이스가 SFX-L 파워를 지원하지 않음', `케이스 파워 규격 ${forms.join(', ')}, 담은 파워는 SFX-L입니다.`);
      else if (/^SFX/.test(pf) && atxOk && csTxt && !forms.some(f => /^SFX/.test(f))) add('note', 'ATX 케이스에 SFX 파워', 'ATX 케이스에 SFX 파워를 달려면 SFX→ATX 변환 브래킷이 필요합니다(파워에 동봉된 경우가 많음).');
      if (pd && cmax) {
        if (pd > cmax) add('bad', '파워 길이가 케이스 최대보다 김', `파워 ${pd}mm, 케이스 파워 최대 길이 ${cmax}mm`);
        else if (cmax - pd < 10) add('warn', '파워 길이가 케이스 최대에 가까움', `파워 ${pd}mm, 케이스 최대 ${cmax}mm → 케이블 공간이 빠듯할 수 있습니다. 하단 팬·3.5" 베이와 겹치는지 확인하세요.`);
        else add('ok', `파워 길이 장착 가능 (${pd}mm → 케이스 최대 ${cmax}mm)`);
      }
    }
    // 케이스 ↔ 메인보드 규격
    if (cs && mb) {
      const supTxt = spec(cs, '최대 지원 보드 규격'), form = mbForm(mb);
      const sup = FORM.filter(f => new RegExp('(^|[^-])' + f.replace('-', '\\-') + '(?![A-Z])', 'i').test(supTxt.replace(/\(BTF\)/gi, '')));
      const maxIdx = Math.max(-1, ...sup.map(f => FORM.indexOf(f)));
      const mw = mb.formW || mbWidth(mb), wTxt = mw ? `(${mw}mm)` : '';
      // 1.2.2: E-ATX 보드 가로 폭 — 케이스 지원 규격의 E-ATX(NNNmm)와 비교, 케이스 폭이 안 알려졌으면 제조사 문의 안내
      const fits = maxIdx >= 0 && FORM.indexOf(form) <= maxIdx;
      const cw = Number((String(supTxt).match(/E-?ATX\s*\(\s*(?:최대\s*)?(\d{3})\s*mm/i) || [])[1] || 0);
      const eatx = fits && form === 'E-ATX' && FORM.indexOf('E-ATX') === maxIdx;   // 케이스 최대가 E-ATX일 때만 폭이 문제 (SSI-EEB 지원 케이스는 충분)
      // 12/26: BTF 메인보드 전용 케이스 (주의사항·감점의 'BTF 메인보드 전용') — 일반 보드는 장착 불가, 주의사항에 'ITX는 가능'처럼 적힌 규격만 예외
      const csNote = spec(cs, '주의사항') || '';
      const btfOnly = !isBtf(mb) && /BTF\)?\s*(메인\s*)?보드\s*전용/i.test(csNote + ' ' + (cs.minus || '')) && !(form && new RegExp('(^|[^A-Z-])' + form.replace('-', '\\-') + '[는도]?\\s*가능', 'i').test(csNote));
      if (btfOnly) add('bad', '후면 커넥터(BTF) 메인보드 전용 케이스', `지금 메인보드${form ? `(${form})` : ''}는 커넥터가 앞면에 있는 일반 보드입니다.\n이 케이스에는 후면 커넥터(BTF) 메인보드만 장착할 수 있습니다.`);
      if (maxIdx >= 0 && !fits) add('bad', '케이스가 메인보드 규격보다 작음', `메인보드 ${form}${wTxt}, 케이스 최대 ${supTxt}`);
      else if (eatx && mw && cw && mw > cw) add('bad', 'E-ATX 보드 가로 폭이 케이스 지원보다 넓음', `메인보드 가로 ${mw}mm, 케이스 E-ATX 지원 최대 ${cw}mm`);
      else if (maxIdx >= 0 && !btfOnly) {
        add('ok', `메인보드 규격 장착 가능 (${form}${wTxt} → 케이스 최대 ${FORM[maxIdx]}${eatx && cw ? `(${cw}mm)` : ''})`);
        if (eatx && !cw) add('warn', 'E-ATX 장착 가능 폭 제조사 문의 필요', `메인보드 ${mw ? '가로 ' + mw + 'mm' : 'E-ATX'}, 케이스는 E-ATX 지원만 적혀 있고 가로 최대 폭이 공개되지 않았습니다. E-ATX는 제품마다 폭이 달라(약 267~305mm) 제조사에 장착 가능 여부를 문의하세요.`);
      }
      if (isBtf(mb)) {
        // 'ATX(BTF)'처럼 적힌 BTF 지원 규격 이하만 장착 가능, 주의사항에 'M-ATX(BTF)는 미지원' 등이 있으면 그 규격은 불가
        const btfForms = [...supTxt.matchAll(/([A-Z-]+)\s*\(BTF\)/gi)].map(m => m[1].toUpperCase()).filter(f => FORM.includes(f));
        const btfMax = Math.max(-1, ...btfForms.map(f => FORM.indexOf(f)));
        const note = spec(cs, '주의사항') || '';
        const deny = form && new RegExp('(^|[^A-Z-])' + form.replace('-', '\\-') + '\\s*\\(BTF\\)[^,.]*(미지원|불가|안\\s*들어)', 'i').test(note);
        if (!/BTF/i.test(supTxt)) add('bad', 'BTF 메인보드를 지원하지 않는 케이스', `메인보드가 후면 커넥터(BTF) 방식인데 케이스 지원 규격은 "${supTxt}"입니다.`);
        else if (deny) add('bad', `이 케이스는 ${form}(BTF) 메인보드 미지원`, `케이스 지원 규격은 "${supTxt}"이고, 주의사항에 ${form}(BTF) 미지원으로 적혀 있습니다.`);
        else if (btfMax >= 0 && form && FORM.indexOf(form) > btfMax) add('bad', 'BTF 메인보드 규격이 케이스 지원보다 큼', `메인보드 ${form}(BTF), 케이스 BTF 지원 ${btfForms.join(', ')}(BTF)`);
        else add('ok', '후면 커넥터(BTF) 메인보드 지원 케이스');
      }
    }
    // M-ATX 2번 슬롯 보드 하단 헤더 간섭 (1.1.8, 퀘이사존 실험 기준: 57mm 이하 여유, 57~65mm 슈라우드 모양 따라, 65mm 이상 간섭 확률 높음)
    if (mb && gpu && /하단 헤더 간섭/.test([mb.issue, mb.note].filter(Boolean).join(' '))) {
      const t = mm(spec(gpu, '두께'));
      if (t != null && t >= 65) add('warn', '메인보드 하단 헤더와 그래픽카드 간섭 확률 높음', `그래픽카드 두께 ${t}mm (65mm 이상), 그래픽카드 슬롯이 2번 위치인 M-ATX 보드라 하단 헤더 커넥터와 닿을 가능성이 높습니다. 실사용 후기·사진으로 확인해 주세요.`);
      else if (t != null && t > 57) add('note', '메인보드 하단 헤더 간섭 주의', `그래픽카드 두께 ${t}mm (57~65mm), 슈라우드 모양에 따라 하단 헤더 커넥터와 닿을 수 있습니다. 직각형 슈라우드면 간섭 가능성이 높습니다.`);
    }
    // 케이스 ↔ 그래픽카드 길이
    if (cs && gpu) {
      const len = mm(spec(gpu, '가로 길이')), max = mm(spec(cs, '그래픽카드 최대 길이')) || mm(spec(cs, '그래픽카드'));
      const conds = String(spec(cs, '그래픽카드 길이 조건') || '').split(' / ').filter(Boolean);
      if (len && max) {
        if (len > max) add('bad', '그래픽카드가 케이스에 안 들어감', `그래픽카드 ${len}mm, 케이스 최대 ${max}mm`);
        else {
          // 주의사항의 조건부 길이 (예: 전면 라디에이터 장착 시 그래픽카드 최대 330mm)
          const over = conds.filter(c => { const n = Number((c.match(/최대\s*(\d+)\s*mm/) || [])[1] || 0); return n && len > n; });
          const shrink = conds.filter(c => /감소|-\s*쿨링팬/.test(c));
          if (over.length) add('warn', '조건에 따라 그래픽카드가 안 들어갈 수 있음', `그래픽카드 ${len}mm, 케이스 최대 ${max}mm. 단, ${over.join(' / ')}`);
          else if (max - len < 15) add('warn', '그래픽카드 길이 여유가 적음', `그래픽카드 ${len}mm, 케이스 최대 ${max}mm (여유 ${Math.round(max - len)}mm, 전면 라디·팬을 달면 부족할 수 있음)` + (shrink.length ? ` · ${shrink.join(' / ')}` : ''));
          else add('ok', `그래픽카드 길이 여유 (${len}mm / 최대 ${max}mm)` + (shrink.length ? ` · ${shrink.join(' / ')}` : ''));
        }
      }
    }
    // 12/25: 보조 그래픽카드 길이 + 그래픽카드 2장 슬롯 (슬롯 한 칸 = 20.32mm)
    if (cs && gpus.length > 1) {
      const max = mm(spec(cs, '그래픽카드 최대 길이')) || mm(spec(cs, '그래픽카드'));
      for (const g of new Set(gpus.filter(x => x !== gpu))) { const len = mm(spec(g, '가로 길이')); if (len && max && len > max) add('bad', '보조 그래픽카드가 케이스에 안 들어감', `${gpuTag(g)} ${len}mm, 케이스 최대 ${max}mm`); }
    }
    if (mb && gpus.length > 1) {
      const slots = gpuSlots(mb);
      if (slots.length && gpus.length > slots.length) add('bad', '그래픽카드를 꽂을 슬롯이 부족함', `그래픽카드 ${gpus.length}개, 메인보드에 그래픽카드를 꽂을 수 있는 슬롯 ${slots.length}개`);
      else if (slots.length && gpus.length === 2) {
        const bw = x => 2 ** x.gen * x.lanes, first = slots.reduce((a, x) => (bw(x) > bw(a) ? x : a)), U = 20.32;
        const t1 = mm(spec(gpus[0], '두께')) || 0, t2 = mm(spec(gpus[1], '두께')) || 0;
        const rest = slots.filter(x => x !== first), fit = rest.filter(x => !x.pos || !first.pos || (x.pos > first.pos ? (x.pos - first.pos) * U >= t1 : (first.pos - x.pos) * U >= t2));
        const at = (fit.length ? fit : rest).reduce((a, x) => (bw(x) > bw(a) ? x : a)), where = at.pos ? `${at.pos}번 슬롯` : '두 번째 슬롯';
        if (!fit.length) add('warn', '그래픽카드 2장의 간격이 부족함', `주 그래픽카드 두께 ${t1}mm가 ${where}을 가려, 보조 그래픽카드를 꽂으려면 라이저 케이블 등이 필요할 수 있습니다.`);
        else {
          const cn = cs && !/^\s*수직/.test(spec(cs, 'PCIe 슬롯')) ? Number((String(spec(cs, 'PCIe 슬롯')).match(/^\s*(\d+)/) || [])[1] || 0) : 0, use = Math.max(1, Math.ceil(t2 / U - 0.1));
          if (cn && at.pos && at.pos + use - 1 > cn) add('warn', '보조 그래픽카드가 케이스 슬롯 범위를 벗어남', `${where}부터 ${use}칸을 차지하는데 케이스 PCIe 슬롯은 ${cn}칸입니다. 아래쪽 파워 덮개·하단 팬과 닿을 수 있어 확인해 주세요.`);
          const x8 = /^지원/.test(spec(mb, 'x8/x8 지원')) && at.gen === first.gen && at.lanes >= 8;
          add('note', '그래픽카드 2장 구성', x8 ? `이 메인보드는 x8/x8을 지원해 두 장이 PCIe ${at.gen}.0 x8씩 나눠 동작합니다. (보조: ${where})` : `보조 그래픽카드는 ${where}에서 PCIe ${at.gen}.0 x${at.lanes} 속도로 동작합니다.`);
        }
      }
    }
    // 케이스 ↔ 쿨러 (케이스 동봉 수랭은 이미 장착돼 있어 장착 검사 생략)
    if (cool && cs && cool.bundleOf === cs.name) add('ok', `케이스 동봉 수랭 쿨러 (미리 장착, 라디 장착 검사 생략)`);
    else if (cool) {
      const type = spec(cool, '분류'), val = spec(cool, '수치');
      const water = /수랭/.test(type) && !/공랭/.test(type);
      if (cs && !water) {
        const h = mm(val), max = mm(spec(cs, '공랭 쿨러 최대 높이'));
        if (h && max) {
          if (h > max) add('bad', '공랭 쿨러가 케이스보다 높음', `쿨러 ${h}mm, 케이스 최대 ${max}mm → 옆판이 닫히지 않습니다.`);
          else if (max - h < 3) add('warn', '공랭 쿨러 높이 여유가 거의 없음', `쿨러 ${h}mm, 케이스 최대 ${max}mm`);
          else add('ok', `공랭 쿨러 높이 여유 (${h}mm / 최대 ${max}mm)`);
        }
      }
      if (cs && water) {
        const size = Number((type.match(/(\d{3})mm/) || [])[1] || 0);
        const radLen = Number((val.match(/^(\d+(?:\.\d+)?)mm/) || [])[1] || 0);
        const thick = (val.match(/\/\s*([\d.+]+)\s*mm/) || [])[1];
        const rp = radFanPlan(rows), useT = !!(rp && rp.fanless && rp.fanT && rp.thick);   // 팬 미포함 + 견적에 라디용 시스템팬이 있으면 그 팬의 실제 두께로
        const thickSum = (useT && rp.thick) || mm(spec(cool, '라디+팬 두께')) || (thick ? thick.split('+').reduce((a, b) => a + Number(b), 0) : 0);   // 팬리스·팬 두께 미상은 일반 25T 팬 기준
        const fanless = /25T 팬 기준/.test(spec(cool, '라디+팬 두께'));
        if (size) {
          // 1.1.26: 쿨러 줄에서 라디에이터 위치를 골랐으면 그 자리만 판정 (케이스에 그 위치 칸이 없으면 'X'로 봄)
          const radPos = radAt(rows, cool);
          const pos = [['전면', '전면 라디'], ['상단', '상단 라디'], ['하단', '하단 라디'], ['측면', '측면 라디']].filter(([n]) => !radPos || n === radPos)
            .map(([n, h]) => [n, spec(cs, h) || (radPos ? 'X' : '')]).filter(([, t]) => t);
          // 자리별 판정: 크기 미지원 / 두께 초과 / 길이 초과를 따로 구분 (1~2mm 초과는 가벼운 주의)
          const judge = pos.map(([n, t]) => {
            const mt = Number((t.match(/최대\s*두께\s*(\d+)/) || [])[1] || 0), ml = Number((t.match(/최대\s*길이\s*(\d+)/) || [])[1] || 0);
            if (!radFits(t, size)) return { n, t, why: 'size' };
            const dT = mt && thickSum ? thickSum - mt : 0, dL = ml && radLen ? radLen - ml : 0;
            if (dT > 2 || dL > 2) return { n, t, why: 'over', dT, dL, mt, ml };
            if (dT > 0 || dL > 0) return { n, t, why: 'near', dT, dL, mt, ml };
            return { n, t, why: 'ok' };
          });
          const ok = judge.filter(j => j.why === 'ok').map(j => [j.n, j.t]);
          const near = judge.filter(j => j.why === 'near');
          const why = j => j.why === 'size' ? (/^\s*x\s*$/i.test(j.t) ? '라디 자리 없음' : `${size}mm 미지원 (${j.t})`)
            : [j.dT > 0 ? `두께 ${j.dT}mm 초과 (라디+팬 ${thickSum}mm / 최대 ${j.mt}mm)` : '', j.dL > 0 ? `길이 ${j.dL}mm 초과 (라디 ${radLen}mm / 최대 ${j.ml}mm)` : ''].filter(Boolean).join(', ');
          const fanNote = useT ? ` · ${rp.swap ? '기본 팬을 떼고' : '팬 미포함 제품이라'} 견적의 시스템팬(${rp.fanT}T)을 라디에이터에 단 기준(라디+팬 ${thickSum}mm)으로 계산` : fanless ? ` · 팬리스(또는 팬 두께 미상) 제품이라 일반 25T 팬을 단 기준(라디+팬 ${thickSum}mm)으로 계산` : '';
          if (pos.length) {
            if (ok.length) add('ok', `${size}mm 수랭 장착 가능 (${ok.map(p => p[0]).join('·')})` + fanNote);
            else if (near.length) add('note', `${size}mm 수랭: 케이스 지원값보다 1~2mm 커서 확인 필요 (${near.map(j => j.n).join('·')})`, near.map(j => `${j.n}: ${why(j)}`).join(' / ') + ' · 오차 범위라 대부분 장착되지만, 팬·호스 위치에 따라 빠듯할 수 있습니다.' + fanNote);
            else {
              const fit = judge.filter(j => j.why !== 'size');   // 크기는 맞는 자리가 있으면 그 자리의 실패 이유로 제목을 정함
              const kinds = new Set((fit.length ? fit : judge).map(j => j.why === 'size' ? 'size' : (j.dT > 2 ? 'thick' : '') + (j.dL > 2 ? 'len' : '')));
              const title = radPos ? `${radPos}에 ${size}mm 수랭을 달 수 없음` : kinds.size === 1 && kinds.has('size') ? `케이스가 ${size}mm 수랭을 지원하지 않음`
                : [...kinds].every(k => k === 'thick') ? `${size}mm 수랭이 너무 두꺼움 (라디+팬 ${thickSum}mm)`
                : [...kinds].every(k => k === 'len') ? `${size}mm 수랭 라디에이터가 너무 김 (${radLen}mm)`
                : `${size}mm 수랭을 달 자리가 없음`;
              const none = judge.filter(j => j.why === 'size' && /^\s*x\s*$/i.test(j.t)).map(j => j.n);
              add('bad', title, judge.filter(j => !none.includes(j.n)).map(j => `${j.n}: ${why(j)}`).concat(none.length ? [`${none.join('·')}: 라디 자리 없음`] : []).join(' / ') + fanNote);
            }
          }
          // 최대두께 대신 권장두께만 적힌 자리: 넘으면 확인 필요
          const rec = ok.filter(([, t]) => { const r = Number((t.match(/권장\s*두께\s*(\d+)/) || [])[1] || 0); return r && thickSum > r; });
          if (rec.length) add('warn', '라디에이터가 케이스 권장 두께보다 두꺼움', `라디+팬 ${thickSum}mm, ${rec.map(([n, t]) => `${n} ${t}`).join(' / ')} (최대두께 미확인)`);
          // 상단 라디 + 램 높이 제한 (예: 메모리 높이 52mm 이하)
          const rh = Math.max(0, ...ramRows.map(r => mm(spec(r.it, '램 높이'))));
          for (const [n, t] of ok) { const lim = Number((t.match(/메모리\s*높이\s*(\d+)\s*mm/) || [])[1] || 0); if (lim && rh && rh > lim) add('warn', `${n}에 라디를 달면 램과 간섭`, `램 높이 ${rh}mm, 케이스 ${n} 라디 장착 시 램 최대 ${lim}mm`); }
        }
      }
      // 쿨러 소켓 제한 (주의사항: AMD 소켓 미지원, 인텔 ○ 소켓 전용, 서버용 소켓만 지원 등)
      if (cpu) {
        const sk = cpuSocket(cpu.name), okSk = coolerSocketOk(cool, sk);
        if (okSk === false) add('bad', 'CPU 쿨러가 이 소켓을 지원하지 않음', `CPU ${sk} · 쿨러 주의사항: ${spec(cool, '주의사항')} → 주의사항을 꼭 확인하세요.`);
      }
      // 램 높이 ↔ 공랭 쿨러
      if (ram && !water) {
        const rh = Math.max(0, ...ramRows.map(r => mm(spec(r.it, '램 높이')))), lim = spec(cool, '램 높이');
        if (rh && /간섭\s*없음/.test(lim)) add('ok', '램과 쿨러 간섭 없음');
        else if (rh && mm(lim)) rh > mm(lim) ? add('warn', '램이 쿨러 팬에 걸릴 수 있음', `램 높이 ${rh}mm, 쿨러 팬 아래 최대 ${mm(lim)}mm → 팬을 위로 올려 달아야 하고, 그만큼 쿨러가 높아집니다.`)
          : add('ok', `램과 쿨러 간섭 없음 (램 ${rh}mm / 최대 ${mm(lim)}mm)`);
      }
    }
    // 케이스 기본 팬이 MOLEX로 연결되는데 파워에 MOLEX 커넥터가 없는 경우
    if (psu && cs && /MOLEX/i.test(spec(cs, '기본 제공 팬'))) {
      const mx = spec(psu, 'MOLEX 커넥터'), n = Number((String(mx).match(/(\d+)/) || [])[1] || 0);
      if (mx && !n) add('warn', '케이스 팬은 MOLEX 연결인데 파워에 MOLEX 커넥터가 없음', 'SATA → MOLEX 변환 젠더를 쓰거나, 팬을 메인보드 팬 헤더(4핀)에 연결할 수 있는지 확인해 주세요.');
      else if (n) add('ok', `케이스 팬 MOLEX 연결 가능 (파워 MOLEX ${n}개)`);
    }
    // 그래픽카드가 x8 연결(RTX 5050·5060·5060 Ti)인데 메인보드 메인 슬롯이 PCIe 5.0보다 낮은 경우: 대역폭이 반으로 줄어 성능 하락이 체감될 수 있음
    if (mb && gpu && /NVIDIA|지포스|GEFORCE/i.test(spec(gpu, '칩셋 제조사') + ' ' + gpu.name) && /\b50(?:50|60)(?:\s*Ti)?\b/i.test(spec(gpu, '칩셋') || gpu.name)) {
      const gen = Number(((spec(mb, '메인 슬롯').match(/(\d)\.0/) || [])[1]) || 0);
      if (gen && gen < 5) {
        const m = /\bTi\b/i.test(spec(gpu, '칩셋') || gpu.name) ? '5060 Ti' : (spec(gpu, '칩셋') || gpu.name).match(/50\d0/)[0];
        add(gen <= 3 ? 'warn' : 'note', `${m}은 PCIe x8 연결이라 PCIe ${gen}.0 보드에서는 성능 하락이 체감될 수 있음`,
          `이 그래픽카드는 PCIe 5.0 x8로 설계되어 메인보드 메인 슬롯이 PCIe ${gen}.0 x16이면 대역폭이 ${gen === 4 ? '절반' : '1/4'} 수준으로 줄어듭니다. 특히 VRAM이 부족해지는 고사양 게임과 VRAM 8GB 모델에서 두드러질 수 있습니다.`);
      }
    }
    // 동봉 부품 (쿨러 동봉 메인보드, 수랭·파워 동봉 케이스)
    for (const host of [mb, cs].filter(h => h && h.bundleKeys)) {
      for (const cat of ['CPU쿨러', '파워서플라이']) {
        const inc = host.bundleKeys.find(k => k.startsWith(cat + '|')); if (!inc) continue;
        const word = cat === 'CPU쿨러' ? '쿨러' : '파워';
        const other = rows.filter(r => r.it && r.it.cat === cat && !r.it.bundleOf).map(r => r.it.name);
        if (other.length) add('note', `${host.cat}에 ${word}가 동봉돼 있음`, `${host.name}에는 ${inc.slice(cat.length + 1)}이(가) 포함돼 있어 ${other.join(', ')}은(는) 따로 사지 않아도 됩니다.`);
        else if (host.cat === '메인보드') add('note', '메인보드 동봉 쿨러 사용', '동봉 쿨러는 스펙 정보가 없어 케이스 라디에이터 장착·램 간섭은 확인하지 못합니다. 360mm 라디에이터 자리가 있는지 확인해 주세요.');
        else { const bi = rows.find(r => r.it && r.it.cat === cat && r.it.bundleOf); add('note', `케이스 동봉 ${word} 사용`, `${inc.slice(cat.length + 1)} (가격은 케이스에 포함` + (bi && bi.it.perf ? ', 점수는 같은 일반 모델 기준)' : ', 점수는 정보가 없어 평균에서 빠짐)')); }
      }
    }
    // CPU별 권장 쿨러 (12/3 사용자 기준): 3 = 수랭, 2 = 듀얼타워 공랭↑, 1 = 싱글타워 공랭↑
    //  수랭: 인텔 코어 울트라 7·9, 13·14세대 i7·i9, AMD 12코어 이상(대부분 고부하 작업, 12/3) / 듀얼: 코어 울트라 5, 13·14세대 i5 K, AMD 8코어 이상, X3D / 싱글: 그 밖의 i5·i3, AMD 6코어 이하
    if (cpu && cool) {
      const n = cpu.name, cores = Number((String(spec(cpu, '코어/스레드')).match(/(\d+)\s*코어/) || [])[1] || 0);
      let need = 0;
      if (/코어\s*울트라\s*[79]|ultra\s*[79]/i.test(n) || /코어\s*i[79]|core\s*i[79]/i.test(n)) need = 3;
      else if (/코어\s*울트라\s*5|ultra\s*5/i.test(n) || /i5-1[34]세대\s*1[34]\d{3}K/i.test(n.replace(/코어/, ''))) need = 2;
      else if (/코어\s*i[35]|core\s*i[35]/i.test(n)) need = 1;
      else if (/AMD|라이젠|ryzen|EPYC/i.test(n)) need = cores >= 12 ? 3 : (cores >= 8 || /X3D/i.test(n)) ? 2 : cores ? 1 : 0;
      const type = String(spec(cool, '분류')) + ' ' + String(spec(cool, '타워')) + ' ' + String(spec(cool, '쿨러 종류'));
      const have = /수랭/.test(type) ? 3 : /듀얼/.test(type) ? 2 : /싱글/.test(type) ? 1 : 0;
      const label = { 1: '싱글타워 공랭', 2: '듀얼타워 공랭', 3: '수랭' };
      if (need && have) {
        if (have >= need) add('ok', `쿨러 등급 적합 (${label[have]})`);   // 통과 항목(펼쳤을 때만 보임)
        else if (need - have === 1) add('note', `${label[need]} 이상 권장`, `${cpu.name}에는 ${label[need]} 이상을 권장합니다. 지금 쿨러(${label[have]})는 고부하 때 온도·소음이 높을 수 있습니다.`);
        else add('warn', `쿨러가 CPU에 비해 약함 (${label[need]} 권장)`, `${cpu.name}에는 ${label[need]}을(를) 권장합니다. 지금 쿨러는 ${label[have]}이라 고부하 때 온도가 크게 오르고 성능이 떨어질 수 있습니다.`);
      }
    }
    // 파워 용량 (파워 계산기: 부품별 예상 소비 전력 + 마진 %)
    if (psu) {
      const pw = psuWatt(psu);
      const pc = psuCalc(rows, opt && opt.psu);
      if (pw && pc.ready) {
        const [mn, rc, sw] = pc.tiers, t = psuTier(pc, pw), rate = Math.round(pc.load / pw * 100);
        // 그래픽카드 칩셋 공식 권장 파워(5080 850W 등) 이상이면 빨간 경고 대신 주의 (12/7: 270K Plus + 5080 + 850W가 741W×1.15=852W로 '부족'이던 문제)
        const gr = gpus.length > 1 ? null : gpuPsuRec(gpu);   // 공식 권장 파워는 한 장 기준
        if (t === 'low' && gr && pw >= gr.w) add('warn', '파워 용량 여유가 적음', `예상 최대 소비 ${pc.load}W, 파워 ${pw}W (부하율 약 ${rate}%) → ${gr.maker} 공식 권장(${gr.chip} ${gr.w}W${gr.est ? ' 추정' : ''})은 충족하지만, CPU와 그래픽카드를 동시에 최대로 쓰면 여유가 적습니다. 권장 ${rc.w}W`);
        else if (t === 'low') add('bad', '파워 용량 부족', `예상 최대 소비 ${pc.load}W → 최소 ${mn.w}W 이상 필요 (파워 ${pw}W)`);
        else if (t === 'min') add('warn', '파워 용량 여유가 적음', `예상 최대 소비 ${pc.load}W, 파워 ${pw}W (부하율 약 ${rate}%) → 사용은 가능하지만 권장 ${rc.w}W보다 작습니다.`);
        else add('ok', `파워 용량 ${t === 'sweet' ? '충분 · 스윗스팟' : '충분'} (예상 ${pc.load}W / ${pw}W, 부하율 약 ${rate}%)`);
      }
    }
    // 12/25: 그래픽카드 여러 장 — 전력 큰 카드부터 12V-2x6 케이블을 쓰고, 모자라면 8핀 변환 젠더로, 8핀은 모두 더해서 비교
    if (psu && gpus.length > 1) {
      const wOf = g => firstW(spec(g, '소비 전력(최대 제한 전력)')) || 0, p8 = psuPcie(spec(psu, 'PCIe 8핀 케이블')), h = String(spec(psu, '12V-2x6 케이블') || '');
      const none = /없음|별매/.test(h), hw = Number((h.match(/(\d{3})\s*W/) || [])[1] || 0), cnt = none ? 0 : Number((h.match(/(\d+)\s*개/) || [])[1] || 0), known = none || cnt > 0;
      let left = cnt, need = 0, needH = 0; const adapt = [], weakH = [], how = [];
      for (const g of gpus.slice().sort((a, b) => wOf(b) - wOf(a))) {
        const port = spec(g, '전원 포트'), w = wOf(g), n8 = Number((port.match(/8핀\s*(\d+)\s*개/) || [])[1] || 0), nh = /12V-2x6|12VHPWR/i.test(port) ? Number((port.match(/12V[^,]*?(\d+)\s*개/) || [])[1] || 1) : 0;
        if (nh) {
          needH += nh;
          if (!known || left >= nh) { left -= nh; if (hw && hw * nh < w) weakH.push(`${gpuTag(g)} ${w}W`); how.push(`${gpuTag(g)}: 12V-2x6 ${nh}개`); }
          else { const k = Math.max(2, Math.ceil(w / 150)); need += k; adapt.push(gpuTag(g)); how.push(`${gpuTag(g)}: 변환 젠더(8핀 ${k}개)`); }
        } else if (n8) { need += n8; how.push(`${gpuTag(g)}: 8핀 ${n8}개`); }
      }
      const det = how.join(' / ') + ` · 파워 12V-2x6 ${known ? cnt + '개' : '정보 미상'}, 8핀 ${p8.known ? p8.n + '개' : '정보 미상'}`;
      if (p8.known && need > p8.n) add('bad', `그래픽카드 ${gpus.length}장 전원 케이블 부족`, det);
      else if (weakH.length) add('warn', '12V-2x6 케이블 용량이 그래픽카드보다 낮음', `케이블 ${hw}W, ${weakH.join(', ')} · ${det}`);
      else if (adapt.length) add('warn', `12V-2x6 케이블이 모자라 ${adapt.join(', ')}은(는) 변환 젠더 사용`, det);
      else if ((needH && !known) || (need && !p8.known)) add('note', '그래픽카드 전원 케이블 정보 미상', det);
      else if (need && p8.n - p8.y < need) add('note', `그래픽카드 ${gpus.length}장 전원 연결 가능 (Y자 케이블 사용)`, det);
      else add('ok', `그래픽카드 ${gpus.length}장 전원 연결 가능 (${how.join(' / ')})`);
    }
    // 파워 케이블: 그래픽카드 전원
    else if (psu && gpu) {
      const port = spec(gpu, '전원 포트'), gw = firstW(spec(gpu, '소비 전력(최대 제한 전력)')) || 0;
      const p8 = psuPcie(spec(psu, 'PCIe 8핀 케이블')), h = spec(psu, '12V-2x6 케이블');
      const need8 = Number((port.match(/8핀\s*(\d+)\s*개/) || [])[1] || 0);
      if (/12V-2x6|12VHPWR/i.test(port)) {
        const hw = Number((h.match(/(\d{3})\s*W/) || [])[1] || 0);
        const none = /없음|별매/.test(h);   // '없음'·'별매'만 케이블 없음 (비었거나 '?'면 모르는 것으로 봄)
        if (hw && !none) hw >= gw ? add('ok', `그래픽카드 12V-2x6 케이블 연결 가능 (파워 ${hw}W 케이블)`) : add('warn', '12V-2x6 케이블 용량이 그래픽카드보다 낮음', `케이블 ${hw}W, 그래픽카드 ${gw}W`);
        else if (!none) add('note', /\d+\s*개/.test(h) ? '파워에 12V-2x6 케이블 있음 (케이블 최대 출력 미상)' : '파워 12V-2x6 케이블 정보 미상', `시트에 ${/\d+\s*개/.test(h) ? '케이블 출력(W)' : '12V-2x6 케이블 정보'}이 확인되지 않았습니다. ${/\d+\s*개/.test(h) ? '' : '케이블이 있는지, '}그래픽카드 ${gw || '?'}W보다 낮지 않은지 제품 설명서를 확인해 주세요.`);
        else {
          const n8 = Math.max(2, Math.ceil(gw / 150));
          if (p8.known) p8.n >= n8 ? add('warn', '파워에 12V-2x6 케이블이 없음', `그래픽카드에 동봉된 변환 젠더(8핀 ${n8}개)로 연결해야 합니다. 파워 8핀 ${p8.n}개로 연결은 가능합니다.`)
            : add('bad', '그래픽카드 전원 연결 불가', `12V-2x6 케이블이 없고, 변환 젠더에 필요한 8핀 ${n8}개보다 파워 8핀이 적습니다(${p8.n}개).`);
        }
      } else if (need8 && p8.known) {
        if (p8.n < need8) add('bad', '그래픽카드 8핀 케이블 부족', `그래픽카드 8핀 ${need8}개 필요, 파워 ${p8.n}개`);
        else {
          const useY = need8 >= 2 && p8.n - p8.y < need8, yMax = Y_CABLE_MAX_W(need8);
          if (useY && gw > yMax) add('warn', 'Y자 8핀 케이블을 써야 함', `그래픽카드 8핀 ${need8}개를 독립 케이블로 모두 연결할 수 없어 Y자 케이블 사용 (${gw}W 카드는 독립 케이블 권장, 8핀 ${need8}개 카드는 약 ${yMax}W까지 Y자 사용 가능)`);
          else if (useY) add('note', `그래픽카드 8핀 ${need8}개 연결 가능 (Y자 케이블 사용)`, `독립 케이블로 모두 연결할 수 없어 Y자 케이블로 8핀 2개를 함께 연결합니다. ${gw ? gw + 'W 카드라 ' : ''}사용은 가능하지만, 독립 케이블이 충분한 파워가 안전 마진이 더 높습니다.`);
          else add('ok', `그래픽카드 8핀 ${need8}개 연결 가능 (파워 ${p8.n}개)`);
        }
      }
    }
    // 1.1.26: 케이스 기본 팬이 장착되지 않고 상자에 따로 들어 있음('기본 팬 위치'가 '동봉 …')
    if (cs) { const cp = caseFanPlaces(cs); if (cp.state === 'loose' && cp.loose) add('note', `케이스 기본 팬 ${cp.loose}개 미장착`); }
    const radPlan = radFanPlan(rows);
    // 상단이 막힌 어항형에 수랭을 측면 흡기로 달면 기본 팬(정방향)은 바깥쪽에 달려 안쪽에는 라디에이터만 보임 → 보기 좋게 다는 두 방법
    if (cs && radPlan && radPlan.pos === '측면' && (radPlan.swap ? radPlan.fill && !radPlan.rev : !radPlan.fanless && !isRevFan(cool)) && fanModes(cs).length && !radIsOut(rows, cool) && !radPlan.pp && !(opt && opt.partial))
      add('note', '측면 흡기 라디에이터: 안쪽에 팬이 안 보임', radPlan.swap ? `라디에이터에 다는 시스템팬이 정방향이라, 흡기로 달면 팬이 라디에이터 바깥쪽에 가려집니다. 팬이 보이게 하려면 역방향(리버스) 팬 ${radPlan.need}개로 바꾸거나, 라디 위치를 '측면 라디 (배기)'로 고르세요.` : `수랭 기본 팬을 흡기로 달면 팬이 라디에이터 바깥쪽에 가려집니다. 팬이 보이게 하려면 안쪽에 역방향 ${radPlan.fanSize}mm 팬 ${radPlan.need}개를 더해 샌드위치로 달거나, 기본 팬을 떼고 역방향 팬 ${radPlan.need}개로 바꿔 답니다. 기본 팬을 그대로 쓰려면 라디 위치를 '측면 라디 (배기)'로 고르세요.`);
    if (radPlan && radPlan.fanless && !(opt && opt.partial)) {
      const { need, fill, lack, fanSize: z, size } = radPlan;
      if (radPlan.swap) {
        const keep = radPlan.reuse ? `떼어 낸 기본 팬 ${need}개는 케이스 팬으로 계산했습니다.` : `떼어 낸 기본 팬 ${need}개는 쓰지 않는 것으로 계산했습니다.`;
        if (lack) add('warn', `라디에이터에 달 시스템팬 ${lack}개가 더 필요함`, `라디에이터(${size}mm)의 기본 팬을 ${z}mm 시스템팬 ${need}개로 바꿔야 하는데 ${fill ? `${fill}개만 채웁니다` : '달 수 있는 팬이 없습니다'}. 시스템팬을 더 담아 주세요.${rows.some(r => r.it && r.it.cat === '시스템팬' && r.pos) ? ' 다른 위치를 고른 시스템팬은 라디에이터에 쓰지 않는 것으로 계산합니다.' : ''}`);
        else add('note', `라디에이터 팬 교체 (시스템팬 ${fill}개)`, `${keep} 쿨러 성능 점수는 기본 팬 기준입니다.`);
      }
      else if (lack) add('warn', `라디에이터에 달 팬 ${lack}개가 더 필요함`, `팬 미포함 수랭(${size}mm)이라 ${z}mm 팬 ${need}개가 필요한데, ${fill ? `견적의 시스템팬으로 ${fill}개만 채웁니다` : `견적에 ${z}mm 시스템팬이 없습니다`}. ${cs && new RegExp(z + 'mm').test(spec(cs, '기본 제공 팬')) ? `시스템팬을 더 담거나 케이스 기본 팬(${z}mm)을 옮겨 달아야 합니다.` : '시스템팬을 더 담아 주세요.'}`);
      else add('ok', `팬 미포함 수랭: 견적의 시스템팬 ${fill}개를 라디에이터에 사용`);
    }
    // 시스템팬: 케이스 팬 자리, 메인보드 팬·ARGB 헤더, 커넥터 방식 (개수 제한 없이 담고, 여기서 판단)
    const fanRows = rows.filter(r => r.it && r.it.cat === '시스템팬');
    if (fanRows.length) {
      const units = fanRows.reduce((a, r) => a + fanUnits(r), 0);
      const sizeOf = r => Number((String(spec(r.it, '크기')).match(/(\d+)\s*mm/) || [])[1] || 0);
      const bySize = {}; fanRows.forEach(r => { const z = sizeOf(r); bySize[z] = (bySize[z] || 0) + fanUnits(r); });
      const n = s => Number((String(s || '').match(/(\d+)/) || [])[1] || 0);
      const hubOpt = fanRows.some(r => /컨트롤러|허브/.test(r.opt || ''));
      const caseFeat = cs ? String(spec(cs, '부가기능') || '') : '';
      const fanHub = /팬\s*허브|팬허브/.test(caseFeat) || hubOpt, argbHub = /ARGB\s*\+?\s*팬?\s*허브|ARGB\s*허브/i.test(caseFeat) || hubOpt;
      // 수랭 라디에이터 팬도 케이스 팬 자리를 차지함 (팬 미포함 수랭은 시스템팬으로 채우고 모자란 수만, 푸시풀로 겹친 팬은 자리를 안 차지함)
      const radFans = radPlan ? radPlan.extra : 0, ppAt = radPlan ? radPlan.pp : 0, reuse = radPlan ? radPlan.reuse : 0;
      if (reuse) bySize[radPlan.fanSize] = (bySize[radPlan.fanSize] || 0) + reuse;   // 케이스에 다는 수랭 기본 팬
      if (cs) {
        const pos = ['전면', '상단', '후면', '하단', '측면'];
        const cap = { 120: n(spec(cs, '120mm 팬 장착 수')), 140: n(spec(cs, '140mm 팬 장착 수')) };
        const total = pos.reduce((a, p) => a + Math.max(n(spec(cs, p + ' 120mm 팬')), n(spec(cs, p + ' 140mm 팬'))), 0);
        const def = caseKeepOf(cs, n(spec(cs, '기본 팬 개수')), opt && opt.psu);   // 1.1.25: 파워 계산에서 남길 기본 팬 수를 정하면(팬갈이) 그만큼만 셈
        const more = radPlan ? radPlan.second - ppAt : 0;   // 아직 겹쳐 달 수 있는 수
        const seat = z => bySize[z] - (radPlan && Number(z) === radPlan.fanSize ? ppAt : 0);
        const lack = Object.keys(bySize).filter(z => (z === '120' || z === '140') && seat(z) > cap[z]);
        const odd = Object.keys(bySize).filter(z => z !== '120' && z !== '140');
        const use = units + reuse + radFans - ppAt, sum = `시스템팬 ${units}개${radPlan && radPlan.fill ? `(${radPlan.fill}개는 라디에이터에 사용)` : ''}${reuse ? ` + 떼어 낸 기본 팬 ${reuse}개` : ''}${radFans ? ` + 라디에이터 팬 ${radFans}개${radPlan.fanless ? '(더 필요한 팬)' : ''}` : ''}`;
        // 자리보다 많으면, 라디 양쪽에 겹쳐 다는 푸시풀(샌드위치)로 들어가는지 확인
        const over = Math.max(total ? use - total : 0, ...lack.map(z => seat(z) - cap[z]), 0);
        const ppN = over > 0 && radPlan ? Math.ceil((ppAt + over) / radPlan.uni) * radPlan.uni : 0;   // N개 일체형은 묶음 단위로
        const ppOk = over > 0 && over <= more && ppN <= radPlan.second && lack.every(z => Number(z) === radPlan.fanSize);
        const fit = ppOk ? pushPullFit(cs, radPlan) : [], ppBad = ppOk && fit.length && fit.every(f => f.st === 'over');
        const noReuse = reuse && over > 0 && over <= reuse ? ` · 떼어 낸 기본 팬을 ${over < reuse ? `${over}개 줄여 달면` : '케이스에 달지 않으면'} 들어갑니다.` : '';
        const ppNo = noReuse + (ppBad ? ` · 푸시풀(라디 양쪽에 팬)로 겹쳐 달아도 너무 두꺼움: ${pushPullText(fit, radPlan)}` : '');
        if (ppOk && fit.length && !ppBad) {
          const off = Math.min(def, Math.max(0, use + ppAt - ppN + def - total));
          add('note', `푸시풀(샌드위치)로 달아야 팬이 다 들어감`, `${sum}${radFans || reuse ? ` = ${units + reuse + radFans}개` : ''}, 케이스 팬 자리 ${total}개 → 시스템팬 ${ppN}개를 라디에이터 반대쪽에 겹쳐 달면 들어갑니다. ${pushPullText(fit, radPlan)}${off ? ` · 케이스 기본 팬 ${off}개는 떼고 다는 기준` : ''}${noReuse.replace('줄여 달면', '줄여 달아도').replace('달지 않으면', '달지 않아도')}`);
        }
        else if (lack.length) add('bad', '케이스에 시스템팬 자리가 부족함', lack.map(z => `${z}mm 팬 ${bySize[z]}개, 케이스 ${z}mm 자리 ${cap[z]}개`).join(' / ') + ppNo);
        else if (total && use > total) add('bad', '케이스 팬 자리보다 팬이 많음', `${sum}, 케이스 팬 자리 ${total}개` + ppNo);
        else if (total && use + def > total) add('note', '케이스 기본 팬을 바꿔 달아야 다 들어감', `기본 팬 ${def}개 + ${sum}${ppAt ? ` - 푸시풀로 겹친 팬 ${ppAt}개` : ''} = ${def + use}개, 케이스 팬 자리 ${total}개 → 기본 팬 일부를 떼고 교체하는 기준입니다.`);
        else if (total) add('ok', `케이스 팬 자리 여유 (기본 ${def} + 시스템팬 ${units}${radPlan && radPlan.fill ? `(라디 ${radPlan.fill})` : ''}${reuse ? ` + 떼어 낸 기본 팬 ${reuse}` : ''}${radFans ? ` + 라디 ${radFans}` : ''}${ppAt ? ` - 푸시풀 ${ppAt}` : ''} / 자리 ${total}개)`);
        if (odd.length) add('note', `${odd.map(z => (z === '0' ? '크기 미상' : z + 'mm')).join(', ')} 팬은 케이스 장착 위치 직접 확인 필요`, '케이스 팬 자리는 120mm·140mm 기준으로만 계산합니다.');
        // 1.1.26: 장착 위치 — 위치를 고른 팬(나눠 달기 포함)·라디에이터를 위치별로 모아 그 위치의 자리와 비교
        const slots = caseFanSlots(cs), places = caseFanPlaces(cs);
        const rad = radInfo(cool), radPos = rad ? (cool.bundleOf === cs.name && cool.aio !== undefined ? cool.aio : radAt(rows, cool)) : '';
        const keepAll = def === n(spec(cs, '기본 팬 개수'));   // 팬갈이로 기본 팬을 뗀다고 했으면 기본 팬 위치 안내는 생략
        const at = {}, placed = [];
        fanRows.forEach(r => {
          const u = fanUnits(r), sp = fanPosSplit(r.pos, u); if (!sp) return;
          const sum = Object.values(sp).reduce((a, b) => a + b, 0);
          if (sum !== u) add('warn', `${r.it.name}: 나눠 단 개수(${sum}개)가 팬 수(${u}개)와 다름`, `'${r.pos}' → 합이 ${u}개가 되게 고쳐 주세요.`);
          for (const [p, k] of Object.entries(sp)) { (at[p] ||= []).push({ size: sizeOf(r), n: k, name: r.it.name, uni: fanUni(r.it) }); placed.push(`${p} ${k}`); }
        });
        const sizeTxt = per => Object.entries(per).sort((a, b) => b[0] - a[0]).map(([z, k]) => `${z}mm ${k}자리`).join(' 또는 ') || '자리 없음';
        let posBad = false;
        for (const p of FAN_POS) {
          const list = at[p] || [], per = slots[p] || {}, radHere = !!rad && radPos === p;
          const need = {}; list.forEach(f => { need[f.size] = (need[f.size] || 0) + f.n; });
          if (radHere && radPlan) {   // 라디 자리: 라디 팬 + 같은 위치로 고른 시스템팬 - 푸시풀로 겹친 팬 (팬 미포함 수랭이면 고른 시스템팬이 곧 라디 팬)
            need[rad.fanSize] = radPlan.tot - ppAt;
            if (ppAt) {
              const fit = pushPullFit(cs, radPlan), thickBad = fit.length && fit.every(f => f.st === 'over');
              if (thickBad) posBad = true;
              add(thickBad ? 'bad' : 'note', thickBad ? `${p}에 푸시풀(샌드위치)로 달기에는 너무 두꺼움` : `${p} 라디에이터에 푸시풀(샌드위치)로 시스템팬 ${ppAt}개`, `라디 양쪽에 팬을 겹쳐 다는 구성으로 계산했습니다.${fit.length ? ' ' + pushPullText(fit, radPlan) : ''}`);
              const k = R.findIndex(x => /^푸시풀\(샌드위치\)로 달아야/.test(x.title)); if (k >= 0 && ppAt >= radPlan.second) R.splice(k, 1);
            }
          }
          if (!Object.keys(need).length) continue;
          const missing = list.filter(f => f.size && !per[f.size]);
          if (missing.length) { posBad = true; add('bad', `케이스 ${p}에 ${[...new Set(missing.map(f => f.size))].join('·')}mm 팬 자리가 없음`, `${missing.map(f => f.name).join(', ')} · 케이스 ${p}: ${sizeTxt(per)}`); continue; }
          const uniBad = list.filter(f => f.uni > 1 && Math.floor((per[f.size] || 0) / f.uni) < Math.round(f.n / f.uni));
          if (uniBad.length) { posBad = true; uniBad.forEach(f => add('bad', `${f.name}(${f.uni}개 일체형)이 ${p}에 안 들어감`, `일체형은 ${f.size}mm 자리 ${f.uni}개가 한 줄로 필요합니다. 케이스 ${p}: ${sizeTxt(per)}`)); continue; }
          const use = Object.entries(need).reduce((a, [z, k]) => a + (per[z] ? k / per[z] : 0), 0);
          if (use > 1.001) { posBad = true; add('bad', `케이스 ${p} 팬 자리 부족`, `${p}에 ${Object.entries(need).map(([z, k]) => `${z}mm ${k}개`).join(', ')}${radHere ? ` (라디에이터 팬${list.length ? ' 포함' : ''})` : ''} · 케이스 ${p}: ${sizeTxt(per)}`); continue; }
          // 기본 팬이 달린 위치면 떼고 교체 (기본 팬 위치 칸이 빈칸이면 위치 정보 없음 → 건너뜀, 동봉은 미장착이라 자리를 차지하지 않음)
          const defs = places.state === 'ok' && keepAll ? places.list.filter(d => d.pos === p) : [];
          const dUse = defs.reduce((a, d) => a + (per[d.size] ? d.n / per[d.size] : 0), 0);
          if (defs.length && use + dUse > 1.001) add('note', `${p} 기본 팬을 떼고 교체`, `${p}에 케이스 기본 팬 ${defs.map(d => `${d.size}mm ${d.n}개${d.uni ? '(일체형)' : ''}`).join(', ')}이(가) 달려 있어, 고른 ${radHere ? (list.length ? '라디에이터와 팬' : '라디에이터') : '팬'}을 달려면 기본 팬을 떼야 합니다.`);
        }
        // 위치를 안 고른 N개 일체형: 같은 크기 자리가 N개 이상인 위치가 있어야 함 (여러 개면 각각 다른 위치)
        fanRows.filter(r => !r.pos && fanUni(r.it) > 1).forEach(r => {
          const N = fanUni(r.it), z = sizeOf(r), sets = fanBundles(r);
          const room = FAN_POS.reduce((a, p) => a + Math.floor(((slots[p] || {})[z] || 0) / N), 0);
          if (room < sets) { posBad = true; add('bad', room ? `${r.it.name}(${N}개 일체형) ${sets}세트를 달 위치가 부족함` : `케이스에 ${r.it.name}(${N}개 일체형)을 달 위치가 없음`, `${z}mm 자리 ${N}개가 한 줄로 있는 위치가 ${room ? room + '곳' : '없음'} (${FAN_POS.map(p => `${p} ${sizeTxt(slots[p] || {})}`).join(' / ')})`); }
        });
        if (placed.length && !posBad) add('ok', `시스템팬 장착 위치 확인 (${placed.join(' · ')})`);
        // 역방향 흡기 자리(보통 측면·하단)에 정방향 팬을 고름: 달 수는 있으므로 참고만 (라디에이터에 다는 팬은 빼고)
        if (cs.fanLay && !posBad) {
          const ps = FAN_POS.filter(p => p !== '전면' && fanRole(cs, p).role === '흡기' && fanRole(cs, p).blade === '역방향' && p !== radPos && fanRows.some(r => !isRevFan(r.it) && (fanPosSplit(r.pos, fanUnits(r)) || {})[p]));
          if (ps.length) add('note', `${ps.join('·')}에 정방향 팬`, `${ps.join('·')}은 흡기 자리입니다. 정방향 팬을 흡기로 쓰려면 뒤집어 달아야 하고, 팬 뒷면이 보여 깔끔해 보이지 않습니다. 역방향(리버스) 팬을 권장합니다.`);
        }
        // 위치를 골랐고 기본 팬 위치도 알면 위치별 안내('○○ 기본 팬을 떼고 교체')가 더 정확하므로 전체 개수 기준 안내는 뺌
        if (!reuse && (placed.length || (radPos && cool.bundleOf !== cs.name)) && places.state === 'ok') { const k = R.findIndex(x => x.title === '케이스 기본 팬을 바꿔 달아야 다 들어감'); if (k >= 0) R.splice(k, 1); }
      }
      if (mb) {
        const heads = n(spec(mb, '팬헤더 수')), argbH = n(spec(mb, 'ARGB 헤더 수'));
        // 데이지체인 팬은 헤더 1개에 3개까지(12/26: 보통의 1A 헤더 기준, ARCTIC 안내와 같음), 아니면 팬마다 1개(1.1.26: N개 일체형은 한 세트당 1개) + CPU 쿨러 1개 + 수랭 펌프 1개
        //   무선 팬(리안리 UNI FAN Wireless 등)도 일부러 똑같이 셈: 수신기가 메인보드 4핀 팬 헤더로 전원을 받는 것이 기본 (SATA 분배 케이블은 선택). 1.1.25에서 뺐다가 되돌림
        const isDaisy = r => /데이지체인/.test(spec(r.it, '부가기능')), daisyTxt = fanRows.some(isDaisy) ? '\n데이지체인 팬은 헤더 1개에 3개까지 이어 다는 것으로 계산했습니다.' : '';
        const need = fanRows.reduce((a, r) => a + (/전용/.test(spec(r.it, '커넥터')) ? 0 : isDaisy(r) ? Math.ceil(fanUnits(r) / 3) : fanBundles(r)), 0) + (cool && !(radPlan && radPlan.fanless && !radPlan.lack) ? 1 : 0) + (reuse ? 1 : 0) + (radPlan ? 1 : 0);   // 팬 미포함 수랭에 시스템팬을 다 채웠으면 쿨러 팬 헤더는 시스템팬 쪽에서 이미 셈
        if (heads && need > heads) {
          if (fanHub) add('note', `팬 헤더 ${heads}개보다 연결할 팬이 많음 (팬 허브 사용)`, `${hubOpt ? '팬 컨트롤러(허브)' : '케이스 팬 허브'}로 연결하면 됩니다. 필요 헤더 약 ${need}개 (CPU 쿨러·펌프 포함)`);
          else add('warn', '메인보드 팬 헤더 부족', `필요 약 ${need}개 (시스템팬·CPU 쿨러${radPlan ? '·펌프' : ''}), 메인보드 팬 헤더 ${heads}개 → 팬 분배(Y자) 케이블이나 팬 허브가 필요합니다.${daisyTxt}`);
        }
        const argbN = fanRows.filter(r => /ARGB/i.test(spec(r.it, 'LED'))).length;
        if (argbN && !argbH && !argbHub) add('note', 'ARGB 팬인데 메인보드에 ARGB 헤더가 없음', 'ARGB 컨트롤러·허브가 없으면 조명 효과를 조절할 수 없습니다(팬 동작은 정상).');
      }
      // 12/27: 번들 쿨러의 전용 컨트롤러가 있어야 도는 팬 (감점 'BIT-360 없이 사용 불가') — 그 쿨러가 견적에 없으면 안내
      const lone = {}, flat = t => String(t).replace(/[\s-]/g, '').toUpperCase();
      for (const r of fanRows) { const m = String(r.it.minus || '').match(/([^\s,]+) 없이 사용 불가/); if (m && !(cool && flat(cool.name).includes(flat(m[1])))) (lone[m[1]] = lone[m[1]] || new Set()).add(r.it.name); }
      for (const k in lone) add(cool ? 'warn' : 'note', `${k} 쿨러가 있어야 쓸 수 있는 팬`, `${[...lone[k]].join(', ')}: ${k} 수랭 쿨러에 들어 있는 전용 컨트롤러에 꽂아야 작동합니다. ` + (cool ? `지금 쿨러(${cool.name})에는 이 컨트롤러가 없어 팬이 돌지 않습니다.` : `쿨러로 ${k}을 함께 골라 주세요.`));
      const conn = (re, ex) => fanRows.filter(r => re.test(spec(r.it, '커넥터')) && !(ex && ex.test(spec(r.it, '커넥터')))).map(r => r.it.name);
      const p3 = conn(/(^|[^-])3핀/, /3-4핀/), p2 = conn(/2핀/), molex = conn(/IDE/);
      if (p3.length) add('note', '3핀(DC) 팬 포함', `${p3.join(', ')}: 전압 방식으로 속도를 조절합니다. 바이오스에서 해당 팬 헤더를 DC 모드로 두세요.`);
      if (p2.length) add('note', '2핀 팬 포함 (속도 조절 불가)', `${p2.join(', ')}: 회전수 감지·속도 조절이 안 되며 항상 같은 속도로 돕니다.`);
      if (molex.length && psu && /\d/.test(spec(psu, 'MOLEX 커넥터')) && !n(spec(psu, 'MOLEX 커넥터'))) add('warn', 'MOLEX(IDE) 전원 팬인데 파워에 MOLEX 커넥터가 없음', `${molex.join(', ')}: SATA → MOLEX 변환 젠더가 필요합니다.`);
    }
    // 1.2.2: 빈 팬 자리 안내 — 기본 팬·위치 고른 시스템팬·라디에이터를 자리에 놓아 보고, 흡기(전면, 전면 자리가 없으면 측면·하단)나 배기(상단+후면 모두)가 통째로 비면 '참고'로 알려 줌
    if (cs && !(opt && opt.partial)) {
      const places = caseFanPlaces(cs);
      if (places.state !== 'unknown') {
        const slots = caseFanSlots(cs), cap = p => Math.max(0, ...Object.values(slots[p] || {}));
        const used = {}; FAN_POS.forEach(p => { used[p] = 0; });
        const put = (p, size, k) => { const per = slots[p] || {}; used[p] += per[size] ? k / per[size] : (cap(p) ? k / cap(p) : 0); };
        const defAll = places.state === 'ok' ? places.list.reduce((a, d) => a + d.n, 0) : 0;
        const def = places.state === 'ok' ? caseKeepOf(cs, defAll, opt && opt.psu) : 0;
        let loose = places.state === 'loose' ? places.loose : 0;
        if (places.state === 'ok' && def === defAll) places.list.forEach(d => put(d.pos, d.size, d.n)); else loose += def;   // 팬갈이로 일부만 남기면 어디 남길지 몰라 '위치 미정'으로 셈
        const sfRows = rows.filter(r => r.it && r.it.cat === '시스템팬');
        sfRows.forEach(r => { const u = fanUnits(r), sp = fanPosSplit(r.pos, u); if (sp) Object.entries(sp).forEach(([p, k]) => put(p, fanSize(r.it), k)); else loose += u; });
        const aioOn = cs.aioPos !== undefined && (!cool || rows.some(r => r.it && r.it.cat === 'CPU쿨러' && r.it.bundleOf === cs.name));   // 케이스에 수랭이 미리 달려 있음
        if (aioOn && cs.aioPos) used[cs.aioPos] = Math.max(1, used[cs.aioPos]);
        const rad = aioOn && cool && cool.bundleOf === cs.name ? null : radInfo(cool);
        if (radPlan) loose = Math.max(0, loose - radPlan.loose) + radPlan.reuse;   // 라디에 쓰는 시스템팬은 아래에서 라디 자리에 놓음
        let radNote = '';
        if (rad && rad.fans) {
          let rp = radAt(rows, cool);
          if (!rp) {   // 라디 위치를 안 골랐으면 비어 있는 라디 자리 중 상단 → 전면 → 측면 → 하단 순으로 단다고 봄
            rp = ['상단', '전면', '측면', '하단'].find(p => !used[p] && !(p === '상단' && cs.fanLay && cs.fanLay.glass) && (t => t && !/^\s*x\s*$/i.test(t) && (!rad.size || radFits(t, rad.size)))(String(spec(cs, p + ' 라디') || ''))) || '';
            if (rp) radNote = `라디에이터는 ${rp}으로 가정하였습니다.`;   // 상단·전면·측면·하단 모두 받침 ㄴ → '으로'
            else loose += rad.fans;   // 달 만한 라디 자리를 못 찾으면 '위치 미정' 팬으로 셈
          }
          if (rp) put(rp, rad.fanSize, rad.fans);
        }
        const glassTop = !!(cs.fanLay && cs.fanLay.glass) && used['상단'] < 0.001, sideOut = !!rad && radIsOut(rows, cool) && radAt(rows, cool) === '측면';   // 상단 유리로 쓰는 중 / 측면 라디를 배기로
        const empty = p => cap(p) && used[p] < 0.001 && !(p === '상단' && glassTop);
        if (cs.fanLay && cs.fanLay.glass && used['상단'] > 0.001) add('note', '상단에 팬·라디를 달려면 메쉬 패널로 바꿔야 함', '상단 유리와 메쉬 패널이 함께 들어 있는 케이스입니다. 유리를 달면 상단에는 팬이나 라디에이터를 달 수 없습니다.');
        // 12/24 통일: 빈 위치마다 '(위치) 팬 빈 상태로 출고, 추가 장착 가능' (역할·권장 문구 없음). 흡기 자리에 팬이 하나도 없을 때만 주의
        //   메인 흡기: 일반 케이스 = 전면 / 어항형(전면 자리 없음) = 측면·하단. 흡기 자리(전면·측면·하단) 어디에도 팬이 없으면 '흡기 팬 없음'
        const fish = !cap('전면'), main = fish ? ['측면', '하단'].filter(p => cap(p) && !(p === '측면' && sideOut)) : ['전면'];
        const own = cs.fanLay && cs.fanLay.own ? FAN_POS.filter(p => cap(p) && fanRole(cs, p).role === '흡기') : null;   // 구조가 다른 케이스의 흡기 자리
        const noIntake = own ? own.length > 0 && own.every(empty) : main.length && main.every(empty) && !['전면', '측면', '하단'].some(p => cap(p) && !empty(p) && !(p === '측면' && sideOut));
        const list = FAN_POS.filter(empty), spare = list.reduce((a, p) => a + cap(p), 0);
        if (list.length && spare > loose) {
          const txt = p => Object.entries(slots[p]).sort((a, b) => b[0] - a[0]).map(([z, k]) => `${z}mm ${k}자리`).join(' 또는 ');
          R.push({ level: noIntake ? 'warn' : 'note', tail: true, title: `${noIntake ? '흡기 팬 없음 · ' : ''}빈 팬 자리 (${list.join(', ')})`, detail: [radNote,
            loose ? `위치를 고르지 않은 팬 ${loose}개가 있어 실제 빈 자리는 더 적을 수 있습니다.` : '',
            ...list.map(p => `${p} 팬 빈 상태로 출고, 추가 장착 가능 (${txt(p)})` + (cs.fanLay ? `\n→ ${fanRole(cs, p).blade} 팬, ${fanRole(cs, p).role}` : '')),
            noIntake ? `흡기 자리(${own ? own.join('·') : fish ? main.join('·') : '전면'})에 팬이 하나도 없습니다.` : ''].filter(Boolean).join('\n') });
        }
      }
    }
    // 반본체(그래픽카드 없음): 나중에 그래픽카드를 살 때 볼 기준을 한데 모아 안내 (CPU 병목은 보류)
    if (!gpu && (cs || psu || mb) && !(opt && opt.partial)) {
      const lines = [];
      if (cs) {
        const max = mm(spec(cs, '그래픽카드 최대 길이')) || mm(spec(cs, '그래픽카드')), th = mm(spec(cs, '그래픽카드 최대두께'));
        const cond = String(spec(cs, '그래픽카드 길이 조건') || '');
        if (max) lines.push(`케이스: 그래픽카드 길이 최대 ${max}mm` + (th ? `, 두께 최대 ${th}mm` : '') + (cond ? ` (${cond})` : ''));
      }
      if (psu) {
        const h = String(spec(psu, '12V-2x6 케이블') || ''), p8 = psuPcie(spec(psu, 'PCIe 8핀 케이블'));
        const none = /없음|별매/.test(h), hw = Number((h.match(/(\d{3})\s*W/) || [])[1] || 0);
        const hTxt = none ? '12V-2x6 케이블 없음 (그래픽카드 동봉 변환 젠더 필요)' : hw ? `12V-2x6 케이블 있음 (최대 ${hw}W)` : /\d+\s*개/.test(h) ? '12V-2x6 케이블 있음 (최대 W 미상)' : '12V-2x6 케이블 정보 미상';
        const pTxt = p8.known ? `PCIe 8핀 독립 ${p8.n - p8.y * 2}개` + (p8.y ? ` + Y자 ${p8.y}개(8핀 ${p8.y * 2}개)` : '') : 'PCIe 8핀 정보 미상';
        const pw = psuWatt(psu);
        lines.push(`파워${pw ? ' ' + pw + 'W' : ''}: ${hTxt}, ${pTxt}`);
      }
      if (mb) {
        const ms = spec(mb, '메인 슬롯'), raw = spec(mb, 'PCIe 슬롯');
        if (ms || raw) lines.push(`메인보드: 그래픽카드 슬롯 ${ms || raw}` + (ms && /^[34]\.0/.test(ms) ? ' (PCIe 5.0 그래픽카드도 장착은 가능, 속도는 이 규격 기준)' : ''));
      }
      if (lines.length) add('note', '그래픽카드 없는 견적: 나중에 그래픽카드 고를 때 확인할 것', lines.join(' / '));
    }
    // 파워 케이블: CPU 보조전원
    if (psu && mb) {
      const need = String(spec(mb, '보조전원')).split('+').map(s => s.trim()).filter(s => /^[48]$/.test(s));
      const have = psuEps(spec(psu, 'CPU 보조전원'));
      if (need.length && have.length) {
        const pool = [...have]; const miss = [];
        for (const n of need.sort((a, b) => b - a)) {
          const i = n === '8' ? pool.findIndex(c => c === '8' || c === '4+4') : pool.findIndex(c => c === '4' || c === '4+4');
          if (i >= 0) pool.splice(i, 1); else miss.push(n);
        }
        const needTxt = need.join('+'), haveTxt = spec(psu, 'CPU 보조전원');
        if (!miss.length) add('ok', `CPU 보조전원 ${needTxt}핀 연결 가능`);
        else if (miss.length < need.length && need[0] === '8' && !(miss.length === need.length)) {
          // 첫 8핀만 꽂히면 부팅은 됨 (추가 4핀·8핀은 고부하용)
          const missTxt = miss.map(m => m + '핀').join(', ');
          add('warn', `CPU 보조전원 ${needTxt}핀 중 ${missTxt}을 못 꽂음`, `파워: ${haveTxt}. 8핀 하나만 꽂아도 대부분 동작하지만, 고성능 CPU는 모두 연결하는 걸 권장합니다.`);
        }
        else add('bad', 'CPU 보조전원 케이블 부족', `메인보드 ${needTxt}핀, 파워: ${haveTxt}`);
      }
    }
    // SSD 자리
    if (mb && ssds.length) {
      const ssdRows = rows.filter(r => r.it && r.it.cat === 'SSD'), cntOf = f => ssdRows.filter(r => f(r.it)).reduce((a, r) => a + (r.count || 1), 0);   // 1.1.30: SSD 개수 반영
      const m2 = cntOf(s => /M\.2|NVMe/i.test(s.name)), sata = cntOf(s => !/M\.2|NVMe/i.test(s.name));
      const m2Slots = m2Slots_(spec(mb, 'M.2')).length;
      const sataPorts = Number(spec(mb, 'SATA')) || 0;
      if (m2 && m2Slots) m2 <= m2Slots ? add('ok', `M.2 SSD ${m2}개 장착 가능 (슬롯 ${m2Slots}개)`) : add('bad', 'M.2 슬롯 부족', `M.2 SSD ${m2}개, 메인보드 슬롯 ${m2Slots}개. 나머지 ${m2 - m2Slots}개는 PCIe M.2 확장 카드가 따로 있어야 장착할 수 있습니다.`);
      if (sata && sataPorts && sata > sataPorts) add('bad', 'SATA 포트 부족', `SATA SSD ${sata}개, 메인보드 ${sataPorts}개`);
      // M.2 방열판: 방열판 없는 NVMe SSD가 메인보드 기본 방열판 수보다 많으면 사제 방열판 권장
      const raw = spec(mb, 'M.2 방열판 여부');
      if (raw && !/^\?$/.test(raw.trim())) {
        const hs = /^(없음|x|-)$/i.test(raw.trim()) ? 0 : Number((spec(mb, 'M.2 방열판 슬롯 수').match(/(\d+)/) || [])[1] || 0);
        const bare = rows.filter(r => r.it && r.it.cat === 'SSD' && /M\.2|NVMe/i.test(r.it.name) && !ssdHasHeatsink(r.it))
          .reduce((a, r) => a + (r.count || 1), 0);
        // SSD 자체 방열판이 큰 제품: 메인보드 M.2 방열판·그래픽카드와 간섭 확인
        rows.filter(r => r.it && r.it.cat === 'SSD' && /방열판\s*사이즈|방열판.*호환성/.test(ssdNotes(r.it))).forEach(r =>
          add('note', `${r.it.name}: 방열판이 커서 장착 확인 필요`, '자체 방열판이 큰 제품이라 메인보드 M.2 방열판을 떼야 하거나, 그래픽카드 등 주변 부품과 간섭될 수 있습니다. 장착할 슬롯 위치를 확인해 주세요.'));
        if (bare && bare > hs) add('note', hs ? `M.2 기본 방열판 ${hs}개, 방열판 없는 NVMe SSD ${bare}개` : '메인보드에 M.2 기본 방열판 없음',
          `방열판 없는 NVMe SSD ${bare - hs}개는 메인보드 방열판 없이 장착됩니다. 발열로 속도가 떨어질 수 있으니 사제 M.2 방열판 구매를 권장합니다.`);
      }
    }
    if (opt && opt.acc && opt.acc.length) accChecks(opt.acc, gpus, mb, psu, add);   // 액세서리 케이블 단자
    // 케이스 전면 USB-C ↔ 메인보드 헤더
    if (cs && mb) {
      const front = spec(cs, '전면 USB'), head = spec(mb, '전면 USB 헤더');
      // 12/24: 속도까지 비교 — 케이스 전면 C타입 속도(5·10·20Gbps)와 메인보드 전면 C타입 헤더 속도 중 낮은 쪽으로 동작
      const cGbps = t => Math.max(0, ...[...String(t).matchAll(/(\d+)\s*Gbps\s*Type-C/gi)].map(m => Number(m[1])));
      if (/Type-C/i.test(front) && head) {
        const cs2 = cGbps(front), mb2 = cGbps(head);
        if (!/Type-C/i.test(head)) add('warn', '케이스 전면 C타입 포트를 못 씀', '메인보드에 전면 C타입 헤더가 없습니다.');
        else if (cs2 && mb2 && mb2 < cs2) add('note', `케이스 전면 C타입 ${cs2}Gbps → ${mb2}Gbps로 동작`, `케이스 전면 C타입은 ${cs2}Gbps를 지원하지만 메인보드 전면 C타입 헤더가 ${mb2}Gbps라 ${mb2}Gbps 속도로 동작합니다.`);
        else add('ok', `케이스 전면 C타입 포트 사용 가능${cs2 ? ` (${cs2}Gbps${mb2 > cs2 ? `, 메인보드 헤더 ${mb2}Gbps` : ''})` : ''}`);
      }
    }
    const order = { bad: 0, warn: 1, note: 2, ok: 3 };   // 1.1.29: note 순위 명시
    return R.sort((a, b) => (order[a.level] ?? 9) - (order[b.level] ?? 9) || (a.tail ? 1 : 0) - (b.tail ? 1 : 0));   // 12/24: 빈 팬 자리(tail)는 같은 등급 맨 아래
  }


  // ===== 부품 검색창에서 묻기: "B850M MAX GAMING 레인 공유", "7800X3D랑 B850M 박격포 호환" =====
  // [질문에 들어간 말, 시트 열 이름]
  const ASK_SPEC = [
    [/레인\s*공유/, /레인 공유/], [/보조\s*전원(?!\s*포트)/, /보조전원|CPU 보조전원/], [/전원부/, /전원부/],
    [/m\.?2/i, /^M\.2/], [/sata/i, /^SATA/], [/램\s*슬롯|메모리\s*슬롯/, /램 슬롯/], [/램\s*속도|메모리\s*속도|최대\s*속도/, /램 속도/],
    [/램\s*용량|메모리\s*용량|최대\s*용량/, /램 용량/], [/pci-?e\s*슬롯|확장\s*슬롯|pcie/i, /PCIe 슬롯|PCIE 슬롯/i], [/(?<![a-z])usb(?![a-z])|헤더/i, /USB|^A$|^C$/],
    [/와이파이|wi-?fi|블루투스/i, /WIFI/i], [/유선\s*랜|랜\s*속도|\blan\b/i, /유선랜/], [/사운드|오디오/, /사운드/], [/방열판/, /방열판/],
    [/그래픽\s*카드\s*길이|vga\s*길이/i, /^그래픽카드$|가로 길이/], [/파워\s*길이/, /^파워서플라이$/], [/길이/, /길이/], [/두께/, /두께/],
    [/쿨러\s*높이/, /공랭 쿨러|수치/], [/램\s*높이/, /램 높이/], [/높이/, /높이|수치/], [/소비\s*전력|전력|tdp/i, /소비 전력/],
    [/전원\s*포트|커넥터|8핀|12v/i, /전원 포트|8핀|12V-2x6|SATA 전원|MOLEX/], [/클럭/, /클럭/], [/캐시/, /캐시/], [/코어|스레드/, /코어/],
    [/(?<![가-힣])다이(?![가-힣])/, /^다이$/], [/보증|(?<![a-z])a\/?s(?![a-z])/i, /보증|AS 기간/], [/컨트롤러/, /컨트롤러/], [/낸드/, /낸드/], [/디램|dram/i, /디램/],
    [/읽기|쓰기|속도/, /읽기|쓰기/], [/tbw|내구/i, /TBW/], [/slc/i, /SLC/], [/모듈러/, /모듈러/], [/콘덴서|커패시터/, /콘덴서/],
    [/oem/i, /OEM/], [/인증|80\s*plus|효율|사이[버베]네틱스|cybenetics/i, /80PLUS|Cybenetics|효율/], [/(?<!저)소음(?!\s*(?:적|낮|없|이 적|이 낮))|데시벨/, /소음/], [/케이블/, /케이블|커넥터/], [/라디|수랭/, /라디/],
    [/(?<![가-힣])팬(?:\s*구성|\s*개수)?(?![가-힣])/, /팬/], [/사이즈|크기/, /사이즈|가로 길이|세로 길이|^규격$/], [/보드\s*규격|지원\s*규격|(?<![가-힣])규격(?![가-힣])|폼\s*팩터|form\s*factor/i, /보드 규격|^규격$/], [/확장|베이|하드/, /^확장$/],
    [/호스/, /호스/], [/주의/, /주의사항/], [/소켓/, /소켓/], [/칩셋/, /칩셋/], [/(?<![가-힣\d-])세대(?![가-힣])/, /^세대$/], [/(?<![가-힣a-z-])타입(?![가-힣])/i, /^타입$/]
  ];
  const ASK_EXTRA = [[/이슈|문제/, 'issue', '이슈'], [/장점|가점/, 'plus', '가점 요소'], [/단점|감점/, 'minus', '감점 요소'],
    [/점수|평가/, 'score', '점수'], [/가격|최저가|얼마/, 'price', '최저가']];
  const ASK_FILLER = /알려\s*줘|알려\s*주세요|뭐야|뭔가요|어때|어떄|어떤가요|인가요|있어|있나요|여부|정보|스펙|사양|몇\s*개|몇|\?|？/g;
  const COMPAT_Q = /호환|맞아|맞나|맞는지|들어가|장착\s*(가능|돼|되)|같이\s*써|쓸\s*수/;

  function stripParticles(s) {
    return s.split(/\s+/).map(t => t.replace(/(이랑|랑|하고|의|은|는|이|가|을|를|와|과|에|도)$/, m => (t.length - m.length >= 2 ? '' : m))).join(' ');
  }
  function findPart(db, text, cat) {
    const q = stripParticles(text).replace(/\s+/g, ' ').trim();
    if (q.replace(/[^a-z0-9가-힣]/gi, '').length < 2) return null;
    let hits = search(db, q, cat);
    if (hits.length) {
      const ql = q.toLowerCase();
      hits = hits.map(it => ({ it, s: (it.name.toLowerCase().includes(ql) ? 0 : 1) * 1000 + it.name.length })).sort((a, b) => a.s - b.s).map(x => x.it);
      return { it: hits[0], others: hits.slice(1, 4) };
    }
    const m = matchLine(db, cat ? `${cat} : ${q}` : q);
    return m && m.cands.length ? { it: m.cands[0].it, others: m.cands.slice(1, 4).map(x => x.it), guess: true } : null;
  }

  function askSpec(db, query, cat) {
    let q = ' ' + String(query || '').replace(/80\s*플러스/g, '80PLUS') + ' ';
    // 호환 질문: 부품 두 개 이상
    if (COMPAT_Q.test(q)) {
      const body = q.replace(COMPAT_Q, ' ').replace(/(되나요|돼|되|해|할까|하나요|한가요|은지|는지|인지)\s*$/g, ' ').replace(ASK_FILLER, ' ');
      const segs = body.split(/(?:이랑|랑|하고|와|과)(?=\s)|[,/+&]|\s그리고\s|\s및\s/).map(s => s.trim()).filter(s => s.replace(/[^a-z0-9가-힣]/gi, '').length >= 2);
      if (segs.length >= 2) {
        const parts = segs.map(s => findPart(db, s)).filter(Boolean);
        if (parts.length >= 2) return { kind: 'compat', parts, checks: checkBuild(parts.map(p => ({ it: p.it, count: 1 })), { partial: true }) };   // 1.1.31: 부품 몇 개만 물어본 것 → 전체 견적 기준 항목은 뺌
      }
    }
    let pats = [], extras = [];
    for (const [re, hp] of ASK_SPEC) { const m = q.match(re); if (m) { pats.push({ hp, word: m[0] }); q = q.replace(re, ' '); } }
    for (const [re, key, label] of ASK_EXTRA) if (re.test(q)) { extras.push([key, label]); q = q.replace(re, ' '); }
    if (!pats.length && !extras.length) return null;
    let rest = q.replace(ASK_FILLER, ' ').replace(/\s+/g, ' ').trim();
    if (!rest && search(db, query, cat).length) return null;   // 12/25: '80PLUS'·'모듈러'처럼 항목 말만 적었는데 그 말이 든 제품이 있으면 일반 검색으로
    let found = findPart(db, rest, cat);
    if (!found) return { kind: 'spec', rest, part: null };
    // 질문 말이 사실 제품 이름의 일부였던 경우(예: "B850M MAX GAMING WIFI"의 WIFI)는 이름으로 되돌림
    const inName = w => found.it.name.toLowerCase().includes(w.toLowerCase().trim());
    if (pats.some(p => inName(p.word))) {
      const back = pats.filter(p => inName(p.word));
      pats = pats.filter(p => !inName(p.word));
      if (!pats.length && !extras.length) return null;
      rest = (rest + ' ' + back.map(p => p.word).join(' ')).trim();
      found = findPart(db, rest, cat) || found;
    }
    const it = found.it, fields = [];
    for (const [h, v] of it.specs) if (pats.some(p => p.hp.test(h))) fields.push([h, v]);
    for (const [key, label] of extras) {
      if (key === 'score') { if (it.perf || it.rec) fields.push([label, `성능 ${it.perf || '-'} / 추천 ${it.rec || '-'}`]); }
      else if (key === 'price') fields.push([label, it.prices.length ? it.prices.map(p => (p.opt ? p.opt + ' ' : '') + (p.price == null ? '판매 정보 없음' : p.price.toLocaleString('ko-KR') + '원')).join(', ') : '판매 정보 없음']);
      else fields.push([label, it[key] || '없음']);
    }
    return { kind: 'spec', rest, part: found, fields };
  }


  // 패키지 1세트의 램 개수: 보통 2개, 세트가 128GB를 넘으면 4개 (192GB = 48GB×4)
  const pkgSticks = gb => (gb > 128 ? 4 : PKG_STICKS);
  // 그 용량의 램 장수: 다나와 구성(48G*4)이 있으면 그것, 없으면 패키지는 위 규칙, 일반 램은 1장
  function sticksFor(it, cap) {
    const gb = Number((String(cap || '').match(/(\d+)\s*GB/i) || [])[1] || 0);
    const k = it && it.kits && it.kits[cap]; const m = k && String(k).match(/(\d+)\s*G\w*\s*[*xX×]\s*(\d+)/);
    if (m && Number(m[2]) > 0) return Number(m[2]);
    return isPkg(it) ? pkgSticks(gb) : 1;
  }
  // 화면에 보일 용량: 보통 구성은 '96GB', 3개 이상 구성은 '96GB (24GB×4)'
  function ramOptText(it, opt) {
    const b = String(opt || '').replace(/\(.*/, ''), g = Number((b.match(/(\d+)\s*GB/i) || [])[1] || 0), n = g && isPkg(it) ? sticksFor(it, opt) : 1;
    return n > 2 ? `${b} (${g / n}GB×${n})` : b;
  }
  // ===== 스펙 통합: 시트 원문에서 검색용 항목을 만들어 원래 항목 바로 뒤에 넣음 =====
  // 비교 방식: rank = 순서 목록으로 이상·이하, max = "20+10" 중 큰 값, tags = 쉼표로 나뉜 값 하나하나, num = 첫 숫자
  const FIELD_META = {
    '모스펫 종류': { type: 'rank', order: ['일반', 'Dr.MOS', 'SPS'] },
    '전원부 방열판 등급': { type: 'rank', order: ['없음', '좌측', '좌측+상단', '좌측+상단 히트파이프 연결', '좌측+상단 쿨링팬', '좌측+상단 쿨링팬·히트파이프'] },
    '사운드 등급': { type: 'rank', order: ['ALC897급', 'ALC1220·ALC4080급', 'ALC1220·ALC4080급+앰프', 'ALC1220·ALC4080급+DAC'] },
    '디버그 표시': { type: 'rank', order: ['없음', '디버그 LED', 'POST CODE'] },
    '부가기능 태그': { type: 'tags' },
    '전면 C타입 헤더 속도': { type: 'max' }, '후면 C타입 최고 속도': { type: 'max' }, '랜 속도': { type: 'max' }, '전면 C타입 속도': { type: 'max' },
    '썬더볼트': { type: 'rank', order: ['없음', 'Thunderbolt 4', 'Thunderbolt 5'] },
    '레거시 PCI': { type: 'rank', order: ['없음', '있음'] },
    '다이 제조사': { type: 'tags' }, '다이 근거': { type: 'rank', order: ['수율로 추정', '공식 확정'] },
    '다이 종류': { type: 'tags' }, '수율': { type: 'rank', order: ['일반', '선별', '고수율', '고수율 선별'] },
    '보증 기간': { type: 'rank', order: ['6개월', '1년', '제조일로부터 1년6개월', '2년', '3년', '5년', '7년', '10년', '리미티드 라이프타임'], alias: { '라이프타임': '리미티드 라이프타임' } },
    '이슈 태그': { type: 'tags' }, '유통 용량': { type: 'tags' },
    '쿨링 등급': { type: 'rank', order: ['최하급기', '하급기', '중하급기', '중급기', '중상급기', '상급기', '최상급기'] },
    '베이퍼챔버 여부': { type: 'rank', order: ['없음', '혼재', '있음'] },
    '인터페이스': { type: 'rank', order: ['PCIe 3.0', 'PCIe 4.0', 'PCIe 5.0'] },
    '용량 급': { type: 'rank', order: ['128GB급', '250GB급', '500GB급', '1TB급', '2TB급', '4TB급', '8TB급'] },
    '컨트롤러 제조사': { type: 'tags' }, '낸드 제조사': { type: 'tags' },
    '80PLUS 등급': { type: 'rank', order: ['미인증', '스탠다드', '브론즈', '실버', '골드', '플래티넘', '티타늄'] },
    'CPU 보조전원 구성': { type: 'rank', order: ['8', '8+4', '8+8'] },
    '모듈러 방식': { type: 'rank', order: ['논모듈러', '세미모듈러', '풀모듈러'] },
    'Cybenetics 효율': { type: 'rank', order: ['브론즈', '실버', '골드', '플래티넘', '티타늄', '다이아몬드'] },
    'Cybenetics 소음': { type: 'rank', order: ['스탠다드', '스탠다드+', '스탠다드++', 'A-', 'A', 'A+', 'A++'] },
    '보드 규격 등급': { type: 'rank', order: FORM }, '규격': { type: 'rank', order: FORM },
    '메인 슬롯': { type: 'rank', order: ['3.0 x16', '4.0 x16', '5.0 x16'] },
    '기타 크기 팬': { type: 'tags' }, '레인 공유 분류': { type: 'tags' },
    'BTF 지원': { type: 'tags' }, '파워 규격': { type: 'tags' },
    '전면 라디 최대두께': { type: 'num', unknownPass: /미확인/ }, '상단 라디 최대두께': { type: 'num', unknownPass: /미확인/ },
    '하단 라디 최대두께': { type: 'num', unknownPass: /미확인/ }, '측면 라디 최대두께': { type: 'num', unknownPass: /미확인/ }
  };
  // 순서 목록에서 값의 위치 (값 뒤에 붙은 설명은 무시: "상급 (rev 1.0은 …)" → 상급)
  function rankOf(h, v) {
    const m = FIELD_META[h]; if (!m || m.type !== 'rank') return -1;
    let s = String(v || '').trim();
    if (m.alias) for (const [a, b] of Object.entries(m.alias)) if (s === a || s.startsWith(a + ' ')) s = b;
    let best = -1, len = 0;
    m.order.forEach((o, i) => { if ((s === o || s.startsWith(o + ' ') || s.startsWith(o + '(')) && o.length >= len) { best = i; len = o.length; } });
    return best;
  }
  function putAfter(it, after, pairs) {
    pairs = pairs.filter(Boolean);
    const dk = it.derived || (it.derived = new Set()); pairs.forEach(([h]) => dk.add(h));   // 검색용으로 만든 항목 표시 (상세 스펙 '전체 항목'에서 거름)
    for (const arr of [it.allSpecs, it.specs]) {
      const add = arr === it.specs ? pairs.filter(([, v]) => v !== '' && v != null) : pairs;
      let k = typeof after === 'string' ? arr.findIndex(([h]) => h === after) : -1;
      if (typeof after !== 'string') k = arr.findIndex(([h]) => after.test(h));
      arr.splice(k >= 0 ? k + 1 : arr.length, 0, ...add.map(([h, v]) => [h, v == null ? '' : String(v)]));
    }
  }
  const sv = (it, h) => { const s = (it.allSpecs || it.specs).find(([k]) => (typeof h === 'string' ? k === h : h.test(k))); return s ? String(s[1] || '').trim() : ''; };
  const sumCnt = (s, re) => [...String(s).matchAll(re)].reduce((a, m) => a + Number(m[1]), 0);
  const unk = s => /^(불명|\?|)$/.test(String(s || '').trim());
  const maxPlus = arr => arr.length ? arr.sort((a, b) => b - a).map(x => +(+x).toFixed(1)).join('+') : '';

  // ----- CPU -----
  function deriveCpu(it) {
    const sock = cpuSocket(it.name);
    putAfter(it, '제조사', [['소켓', sock ? (/^AM/.test(sock) ? sock : 'LGA' + sock) : '']]);
    const ct = sv(it, '코어/스레드');
    if (ct) {
      const pe = ct.match(/P\s*(\d+)\s*\+\s*E\s*(\d+)/i), c1 = ct.match(/(\d+)\s*코어/), th = ct.match(/(\d+)\s*스레드/);
      const cores = pe ? Number(pe[1]) + Number(pe[2]) : c1 ? Number(c1[1]) : 0;
      putAfter(it, '코어/스레드', [['코어 수', cores ? cores + '코어' : ''], ['스레드 수', th ? th[1] + '스레드' : '']]);
    }
    const pw = sv(it, /^소비\s*전력\s*\/\s*권장\s*전원부/);
    if (pw) {
      const [a, b] = pw.split(/\s*\/\s*/);
      putAfter(it, /^소비\s*전력\s*\/\s*권장\s*전원부/, [['소비 전력', (String(a).match(/(\d+)\s*W/i) || [])[1] ? (String(a).match(/(\d+)\s*W/i))[1] + 'W' : ''], ['권장 전원부', b && /\d+\s*A/.test(b) ? b.trim() : '']]);
    }
    const l3 = sv(it, 'L3 캐시');
    if (l3) putAfter(it, 'L3 캐시', [['CCD당 L3 캐시', l3]]);   // 96+32MB는 CCD별 값 (합치지 않음)
  }

  // ----- 메인보드 -----
  function deriveMainboard(it) {
    const m2 = sv(it, 'M.2');
    if (m2) { const ms = m2Slots_(m2); putAfter(it, 'M.2', [['M.2 전체 슬롯 수', ms.length + '개'], ['M.2 5.0 슬롯 수', ms.filter(x => x.gen === 5).length + '개'], ['M.2 SATA 지원 슬롯 수', ms.filter(x => x.sata).length + '개']]); }
    const ra = sv(it, 'A'), rc = sv(it, 'C');
    if (ra !== '' || rc !== '') putAfter(it, 'C', [['후면 A타입 수', ra !== '' ? Number(ra) + '개' : ''], ['후면 C타입 수', rc !== '' ? Number(rc) + '개' : '']]);
    // 팬/RGB 헤더
    const fr = sv(it, /팬\/RGB/);
    if (fr) {
      let fan = 0, argb = 0, rgb = 0, own = 0;
      for (const p of fr.split(/\s*,\s*/)) {
        const n = Number((p.match(/(\d+)\s*개/) || [])[1] || 0);
        if (/NZXT|수랭\s*전용|전용/.test(p)) own += n;
        else if (/팬\s*헤더/.test(p)) fan += n;
        else if (/ARGB/i.test(p)) argb += n;
        else if (/RGB/i.test(p)) rgb += n;
      }
      putAfter(it, /팬\/RGB/, [['팬헤더 수', fan + '개'], ['ARGB 헤더 수', argb + '개'], ['12V RGB 헤더 수', rgb + '개'], ['전용 커넥터 수', own + '개']]);
    }
    // 전원부: 총 전류, 모스펫 종류
    const vr = sv(it, '전원부 성능');
    if (vr) {
      const a = (vr.match(/(\d+)\s*A\b/) || [])[1];
      const kind = /SPS/i.test(vr) ? 'SPS' : /Dr\.?\s*MOS/i.test(vr) ? 'Dr.MOS' : /모스펫/.test(vr) ? '일반' : '';
      putAfter(it, '전원부 성능', [['전원부 총 전류', a ? a + 'A' : ''], ['모스펫 종류', kind]]);
    }
    // 전원부 방열판 등급: 없음 < 좌측(한쪽만) < 좌측+상단(두 면 이상) < 히트파이프 < 쿨링팬 < 쿨링팬+히트파이프 ((A)/(S) 표기는 쓰지 않음)
    const hs = sv(it, '방열판');
    if (hs) {
      let g;
      if (/^없음/.test(hs)) g = '없음';
      else if (/쿨링팬/.test(hs) && /히트파이프/.test(hs)) g = '좌측+상단 쿨링팬·히트파이프';
      else if (/쿨링팬/.test(hs)) g = '좌측+상단 쿨링팬';
      else if (/히트파이프/.test(hs)) g = '좌측+상단 히트파이프 연결';
      else if (/\+/.test(hs.replace(/\s*\([AS]\)/gi, ''))) g = '좌측+상단';
      else g = '좌측';   // 좌측·상단 한쪽만
      putAfter(it, '방열판', [['전원부 방열판 등급', g]]);
    }
    // M.2 방열판: 슬롯 수, 양면 슬롯 수, 무나사 슬롯 수
    const m2h = sv(it, 'M.2 방열판 여부');
    if (m2h) {
      const sl = m2Heatsinks(m2h);
      if (sl) { const v = Object.values(sl); putAfter(it, 'M.2 방열판 여부', [['M.2 방열판 슬롯 수', v.length + '개'], ['양면 방열판 슬롯 수', v.filter(x => x.dbl).length + '개'], ['무나사 방열판 슬롯 수', v.filter(x => x.free).length + '개']]); }
    }
    const clip = sv(it, /M\.2 이지/);
    if (clip && !unk(clip)) putAfter(it, /M\.2 이지/, [['이지 클립 슬롯 수', (/없음/.test(clip) ? 0 : (clip.replace(/번.*$/, '').match(/\d+/g) || []).length) + '개']]);
    // PCIe 슬롯
    const pc = sv(it, /^PCIe 슬롯$/i);
    if (pc) {
      const slots = [];
      for (const m of pc.matchAll(/([345]\.0)\s*[xX](\d+)\s*(?:\(?@(\d+)\)?)?(?:\s*(\d+)\s*개)?/g)) for (let i = 0; i < (Number(m[4]) || 1); i++) slots.push({ gen: Number(m[1]), phys: Number(m[2]), el: Number(m[3] || m[2]) });
      const legacy = (pc.match(/레거시\s*PCI/g) || []).length;
      const x16 = slots.filter(s => s.phys === 16);
      const main = x16.sort((a, b) => b.el - a.el || b.gen - a.gen)[0];
      const open = [...pc.matchAll(/\(([^)]*뚫려[^)]*)\)/g)].filter(m => !/간섭/.test(m[1])).length;
      // 슬롯 위치: 시트에 "5.0 x16 [2]"처럼 대괄호로 적힌 확장 슬롯 칸 번호 (맨 위 칸 = 1번)
      const pos = [...pc.matchAll(/\[(\d)\]/g)].map(m => m[1]);
      const posText = pos.length ? pc.split(/,\s*/).map(p => { const n = (p.match(/\[(\d)\]/) || [])[1], g = (p.match(/([345]\.0)\s*[xX](\d+)(?:\s*\(?@(\d+)\)?)?/) || []);
        return n ? `${n}번 칸${g[1] ? ` ${g[1]} x${g[3] || g[2]}` : /레거시/.test(p) ? ' PCI' : ''}` : ''; }).filter(Boolean).join(' · ') : '';
      putAfter(it, /^PCIe 슬롯$/i, [['메인 슬롯', main ? `${main.gen.toFixed(1)} x${main.el}` : ''], ['x16 형태 슬롯 수', x16.length + '개'], ['전체 슬롯 수', slots.length + legacy + '개'],
        ...(posText ? [['슬롯 위치', posText]] : []), ['레거시 PCI', legacy ? '있음' : '없음'], ['우측 뚫림 슬롯 수', open + '개']]);
    }
    // 전면 USB 헤더
    const fu = sv(it, '전면 USB 헤더');
    if (fu) putAfter(it, '전면 USB 헤더', frontUsb(fu, '헤더'));
    // 후면 USB
    const ru = sv(it, '후면 USB 포트');
    if (ru) {
      const r = ru.replace(/Typc/gi, 'Type');
      const tb = (r.match(/Thunderbolt\s*(\d)/i) || [])[1];
      const cs = [...r.matchAll(/(\d+)\s*Gbps\s*Type-C/gi)].map(m => Number(m[1])); if (tb) cs.push(40);
      putAfter(it, '후면 USB 포트', [['썬더볼트', tb ? 'Thunderbolt ' + tb : '없음'], ['후면 C타입 최고 속도', cs.length ? Math.max(...cs) + 'Gbps' : '없음'],
        ['후면 A타입 3.x 수', sumCnt(r, /Gbps\s*Type-A\s*(\d+)\s*개/gi) + '개'], ['후면 2.0 수', sumCnt(r, /(?<![\d.])2\.0\s*(\d+)\s*개/g) + '개']]);
    }
    // 유선랜: 내부망용 제외
    const lan = sv(it, '유선랜 속도');
    if (lan) {
      const parts = lan.split(/,\s*(?=[\d내])/).filter(p => !/내부망/.test(p));
      const sp = parts.map(p => Number((p.match(/([\d.]+)\s*Gbps/) || [])[1])).filter(Boolean);
      putAfter(it, '유선랜 속도', [['랜 속도', sp.length ? maxPlus(sp) + 'Gbps' : ''], ['랜 포트 수', sp.length + '개']]);
    }
    // 사운드 등급
    const snd = sv(it, '사운드칩셋');
    if (snd && !unk(snd)) {
      let cur = snd, note = '';
      const rev = snd.match(/rev\s*([\d.]+)\s*:\s*([^,]+),\s*rev\s*([\d.]+)\s*이후\s*:\s*(.+)$/i);
      if (rev) { cur = rev[4]; note = ` (rev ${rev[1]}은 ${rev[2].replace(/리얼텍\s*/, '').trim()} — 중고 거래 시 유의)`; }
      const hi = /ALC\s*(1220|4080|4082|4050)|S1220|S1200A|ALCS1200/i.test(cur), lo = /ALC\s*(897|887|892|1200(?!A))/i.test(cur) && !hi;
      const dac = /DAC/i.test(cur), amp = /앰프/.test(cur);
      const H = 'ALC1220·ALC4080급';
      let g = hi ? H : lo ? 'ALC897급' : (dac ? H : '');
      if (g === H && dac) g = H + '+DAC'; else if (g === H && amp) g = H + '+앰프';
      if (g && dac && !hi && !lo) note = ' (DAC 단독, 별도 코덱 없음)' + note;
      if (g) putAfter(it, '사운드칩셋', [['사운드 등급', g + note]]);
    }
    // 부가기능: 태그 정리 + 디버그 표시
    const ex = sv(it, '부가기능');
    if (ex) {
      const tags = new Set();
      for (let t of ex.split(/\s*,\s*/)) {
        t = t.trim(); if (!t || t === '없음') continue;
        if (/커스텀\s*가능(한)?\s*리셋/.test(t)) { tags.add('리셋 버튼'); tags.add('커스텀 버튼'); continue; }
        if (/커스텀\s*(가능\s*)?버튼/.test(t)) { tags.add('커스텀 버튼'); continue; }
        if (/전면\s*C포트.*W\s*출력/.test(t)) { tags.add('전면 C포트 고속충전'); continue; }
        if (/백플레이트/.test(t)) { tags.add('백플레이트'); continue; }
        if (/램\s*쿨러|램쿨러/.test(t)) { tags.add('램 쿨러'); continue; }
        tags.add(t);
      }
      const dbg = /POST\s*CODE/i.test(ex) ? 'POST CODE' : /디버그\s*LED/i.test(ex) ? '디버그 LED' : '없음';
      putAfter(it, '부가기능', [['부가기능 태그', [...tags].join(', ') || '없음'], ['디버그 표시', dbg]]);
    }
  }
  // M.2 방열판 문장 → {슬롯번호: {dbl, free}} (해석 못 하면 null)
  function m2Heatsinks(s) {
    s = String(s).trim();
    if (/^없음$/.test(s)) return {};
    const slots = {}; let pend = [], i = 0;
    while (i < s.length) {
      const m = s.slice(i).match(/^\d+/);
      if (m) {
        i += m[0].length; let dbl = false;
        if (s.slice(i, i + 4) === '(양면)') { dbl = true; i += 4; }
        pend.push([Number(m[0]), dbl]);
        const g = s.slice(i).match(/^\s*번/);
        if (g) {
          i += g[0].length; let j = i, depth = 0;
          while (j < s.length) { const ch = s[j]; if (ch === '(') depth++; else if (ch === ')') depth = Math.max(0, depth - 1); else if (ch === ',' && !depth && /^,\s*\d/.test(s.slice(j))) break; j++; }
          const tail = s.slice(i, j); i = j;
          pend.forEach(([n, d]) => { slots[n] = { dbl: d || /양면/.test(tail), free: /무나사/.test(tail) }; });
          pend = [];
        }
        continue;
      }
      i++;
    }
    return pend.length || !Object.keys(slots).length ? null : slots;
  }
  // 전면 USB(메인보드 헤더·케이스 포트) 공통
  function frontUsb(s, kind) {
    const cs = [...s.matchAll(/(\d+)\s*Gbps\s*Type-C\s*(\d+)\s*개/gi)].flatMap(m => Array(Number(m[2])).fill(Number(m[1])));
    const n = kind === '헤더' ? '헤더 ' : '';
    return [[`전면 C타입 ${kind === '헤더' ? '헤더 ' : ''}속도`, cs.length ? maxPlus(cs) + 'Gbps' : (/미지원/.test(s) ? '' : '없음')], [`전면 C타입 ${n}수`, cs.length + '개'],
      [`전면 A타입 ${n}수`, sumCnt(s, /Gbps\s*Type-A\s*(\d+)\s*개/gi) + '개'],
      [`전면 2.0 ${n}수`, sumCnt(s, /(?<![\d.])(?:2\.0|1\.[01])\s*(\d+)\s*개/g) + '개' + (/(?<![\d.])1\.[01]\s*\d+\s*개/.test(s) ? ' (USB 1.x 포함, 속도 느림)' : '')]];
  }

  // ----- 램 -----
  function deriveRam(it) {
    const ccl = sv(it, '클럭-CL') || '';
    const nm = it.name.match(/DDR\d-(\d+)M?\s*.*?CL(\d+)/);
    const m = ccl.match(/(\d+)\s*CL(\d+)/) || (nm && [null, nm[1], nm[2]]);
    if (m) putAfter(it, '클럭-CL', [['클럭', m[1]], ['CL', m[2]], ['클럭÷CL', `${Math.round(Number(m[1]) / Number(m[2]))} (기준: 6000 CL30 = 200)`]]);
    const d = sv(it, '다이');
    if (d) {
      const maker = /^랜덤/.test(d) ? '랜덤' : /삼성/.test(d) && /마이크론/.test(d) ? '삼성전자, 마이크론' : /하이닉스/.test(d) ? 'SK하이닉스' : /삼성/.test(d) ? '삼성전자' : /마이크론/.test(d) ? '마이크론' : '';
      const basis = !maker || maker === '랜덤' ? '' : (maker === 'SK하이닉스' && !/확정|[AM]\s*다이/.test(d)) ? '수율로 추정' : '공식 확정';
      const kind = (d.match(/([AM])\s*다이/) || [])[1];
      const yld = /고수율/.test(d) && /선별/.test(d) ? '고수율 선별' : /고수율/.test(d) ? '고수율' : /선별/.test(d) ? '선별' : '일반';
      putAfter(it, '다이', [['다이 제조사', maker], ['다이 근거', basis], ['다이 종류', kind ? kind + '다이' : '미표기'], ['수율', yld]]);
    }
    const hr = sv(it, '방열판과 RGB 유무');
    if (hr) { const [a, b] = hr.split('/'); putAfter(it, '방열판과 RGB 유무', [['방열판', /있음/.test(a) ? '있음' : '없음'], ['RGB', /있음/.test(b || '') ? '있음' : '없음']]); }
    if (it.warranty) putAfter(it, '램 높이', [['보증 기간', it.warranty]]);
    // 이슈 태그 (용량이 적힌 이슈는 "(32GB 모델만)"으로)
    {
      const tags = it.issue && it.issue !== '없음' ? it.issue.split(/\s*,\s*/).filter(Boolean).map(t => { const c = t.match(/^(\d+\s*GB)\s*모델\s*(.+)$/i); return c ? `${c[2]} (${c[1].replace(/\s/g, '')} 모델만)` : t; }) : [];
      putAfter(it, /^(보증 기간|램 높이)$/, [['이슈 태그', tags.join(', ') || '없음']]);
    }
    // 유통 용량 (가격이 있는 용량, 제품 1개 기준)
    const caps = [...new Set((it.prices || []).filter(p => p.price != null).map(p => String(p.opt || '').replace(/\(.*/, '')).filter(Boolean))];
    putAfter(it, '클럭÷CL', [['유통 용량', caps.join(', ') || '없음']]);
  }
  // 용량을 고른 경우 그 용량 기준으로 바뀌는 값 (다이 종류 M다이, 용량이 적힌 이슈)
  function ramCapView(it, cap) {
    const out = {};
    const gb = Number((String(cap).match(/(\d+)\s*GB/i) || [])[1] || 0);
    if (!gb) return out;
    const stick = isPkg(it) ? gb / sticksFor(it, cap) : gb;
    const note = (it.note || '') + ' ' + (it.plus || '');
    const noted = [...note.matchAll(/(\d+)\s*GB\s*모델은?\s*M\s*다이/gi)].some(m => Number(m[1]) === gb);
    const black = String(sv(it, '방열판과 RGB 유무')).trim() === '없음';
    const hynix = /하이닉스/.test(sv(it, '다이'));
    if (noted || (!black && hynix && stick % 24 === 0)) out['다이 종류'] = 'M다이';
    const iss = sv(it, '이슈 태그');
    if (iss) out['이슈 태그'] = iss.split(/\s*,\s*/).filter(t => { const c = t.match(/\((\d+)GB 모델만\)/); return !c || Number(c[1]) === gb; }).join(', ') || '없음';
    return out;
  }

  // ----- 그래픽카드 -----
  function deriveGpu(it) {
    const th = sv(it, '두께'); const slot = (th.match(/([\d.]+)\s*슬롯/) || [])[1];
    if (th) putAfter(it, '두께', [['슬롯 수', slot ? slot + '슬롯' : '']]);
    const pw = sv(it, '전원 포트');
    if (pw) putAfter(it, '전원 포트', [['커넥터 종류', /12V-2x6/i.test(pw) ? '12V-2x6' : /8핀/.test(pw) ? '8핀' : ''], ['8핀 개수', sumCnt(pw, /8핀\s*(\d+)\s*개/g) + '개']]);
    const vr = sv(it, '전원부'); const a = (vr.match(/총\s*(\d+)\s*A/) || [])[1];
    if (vr) putAfter(it, '전원부', [['전원부 총 전류', a ? a + 'A' : '']]);
    const pc = sv(it, /^소비 전력/);
    if (pc) {
      const b = (pc.match(/^(\d+)\s*W/) || [])[1], mx = (pc.match(/\((\d+)\s*W\)/) || [])[1], pl = (pc.match(/\+\s*(\d+)\s*%/) || [])[1];
      putAfter(it, /^소비 전력/, [['기본 전력', b ? b + 'W' : ''], ['최대 제한 전력', mx ? mx + 'W' : ''], ['파워 리밋', pl ? '+' + pl + '%' : '']]);
    }
    const bc = sv(it, '부스트 클럭'); const oc = (bc.match(/\(\+?(\d+)\s*MHz\)/i) || [])[1];
    if (bc) putAfter(it, '부스트 클럭', [['팩토리 오버', oc != null ? '+' + oc + 'MHz' : '']]);
    const fan = sv(it, '쿨링팬');
    if (fan) {
      const water = /수랭/.test(fan);
      const sizes = [...fan.matchAll(/(\d+)\s*mm\s*(\d+)\s*개/g)];
      let n = sizes.length ? sizes.reduce((s, m) => s + Number(m[2]), 0) : Number((fan.match(/(\d+)\s*개/) || [])[1] || 0);
      let rear = /후면\s*\d+\s*개/.test(fan) ? '있음' : '없음';
      if (/후면\s*별도/.test(fan)) { rear = '별도 장착 가능'; const last = sizes[sizes.length - 1]; if (last) n -= Number(last[2]); }
      const big = sizes.length ? Math.max(...sizes.map(m => Number(m[1]))) : 0;
      putAfter(it, '쿨링팬', [['팬 개수', n + '개'], ['후면 팬', rear], ['팬 크기', big ? big + 'mm' : '불명'], ['쿨링 방식', water ? '수랭' : '공랭']]);
    }
    const hp = sv(it, '히트파이프');
    if (hp) putAfter(it, '히트파이프', [['히트파이프 개수', /^X$/i.test(hp) ? '0개' : (sumCnt(hp, /(\d+)\s*개/g) ? sumCnt(hp, /(\d+)\s*개/g) + '개' : '')]]);
    const vc = sv(it, '베이퍼챔버');
    if (vc) putAfter(it, '베이퍼챔버', [['베이퍼챔버 여부', /^O$/i.test(vc) ? '있음' : /△/.test(vc) ? '혼재' : /^X$/i.test(vc) ? '없음' : '']]);
    const tier = sv(it, /상·중·하급기/);
    if (tier) putAfter(it, /상·중·하급기/, [['쿨링 등급', /의미없음/.test(tier) ? '' : tier.replace(/\(.*\)/, '').trim()]]);
    const vram = (it.name.match(/(\d+)\s*GB?\b/i) || [])[1];
    putAfter(it, '칩셋', [['VRAM 용량', vram ? vram + 'GB' : '']]);
  }

  // ----- SSD -----
  const NAND_FAB = /^(삼성|SK하이닉스|마이크론|Western Digital|WD|Sandisk|샌디스크|키오시아|솔리다임|인텔|YMTC)/i;
  function ssdCapClass(v) {
    const m = String(v).match(/([\d.]+)\s*(TB|GB)/i); if (!m) return null;
    const g = Number(m[1]) * (/TB/i.test(m[2]) ? 1000 : 1);
    for (const [lo, hi, c, tb] of [[100, 150, '128GB급', 0.125], [200, 300, '250GB급', 0.25], [400, 600, '500GB급', 0.5], [900, 1100, '1TB급', 1], [1800, 2100, '2TB급', 2], [3500, 4200, '4TB급', 4], [7000, 8500, '8TB급', 8]])
      if (g >= lo && g <= hi) return { c, tb };
    return { c: '', tb: g / 1000 };
  }
  function deriveSsd(it) {
    const cls = sv(it, '분류');
    if (cls) putAfter(it, '분류', [['인터페이스', (cls.match(/PCIe\s*[\d.]+/i) || [''])[0].replace(/\s+/, ' ')], ['낸드 종류', (cls.match(/TLC|QLC|MLC/i) || [''])[0].toUpperCase()], ['디램', /탑재/.test(cls) ? '탑재' : /리스/.test(cls) ? '미탑재' : '']]);
    const cc = ssdCapClass(sv(it, '용량'));
    putAfter(it, '용량', [['용량 급', cc ? cc.c : '']]);
    const ctl = sv(it, '컨트롤러');
    if (ctl && !unk(ctl)) {
      const mk = new Set(ctl.split(/\s*,\s*/).map(p => (p.match(/^(삼성전자|삼성|SK\s*하이닉스|마이크론|파이슨|실리콘모션|막시오|이노그릿|리얼텍|WD|테나페|마벨|불명)/) || [])[1]).filter(Boolean).map(x => x.replace(/^삼성전자$/, '삼성').replace(/\s/g, '')));
      putAfter(it, '컨트롤러', [['컨트롤러 제조사', [...mk].join(', ')]]);
    }
    const nand = sv(it, '낸드 정보');
    if (nand && !unk(nand)) {
      const makers = ['마이크론', '키오시아', '도시바', 'SK하이닉스', '삼성전자', 'YMTC', '인텔', '스펙텍'].filter(m => nand.replace(/SK\s+하이닉스/g, 'SK하이닉스').includes(m));
      const mixed = makers.length > 1 || /혼용|,/.test(nand.replace(/\([^)]*\)/g, '')) ? '혼용' : '단일';
      const fab = NAND_FAB.test(it.name.replace(/^인텔\s+/, '인텔 '));
      putAfter(it, '낸드 정보', [['낸드 제조사', makers.join(', ')], ['낸드 혼용', mixed], ['낸드 안내', fab ? '' : '확인된 낸드이며 제조사가 언제든 바꿀 수 있음']]);
    }
    const dr = sv(it, '디램 스펙');
    if (dr) {
      const kind = /HMB/i.test(dr) ? 'HMB' : (dr.match(/LPDDR\d+X?|DDR\d+L?/i) || ['불명'])[0].toUpperCase();
      const mm = dr.match(/(\d+(?:\.\d+)?)\s*(GB|MB)(?!\*)/i);
      let per = '';
      if (kind !== 'HMB' && mm && cc && cc.tb) { const g = Number(mm[1]) / (/GB/i.test(mm[2]) ? 1 : 1024); per = `${+(g / cc.tb).toFixed(2)}GB/TB (기준: TB당 1GB)`; }
      putAfter(it, '디램 스펙', [['디램 종류', kind], ['TB당 디램', per]]);
    }
    const tbw = sv(it, 'TBW'); const t = (tbw.match(/^([\d.]+)\s*TB/) || [])[1];
    if (tbw) putAfter(it, 'TBW', [['TB당 TBW', t && cc && cc.tb ? String(Math.round(Number(t) / cc.tb)) : '']]);
    if (it.warranty) putAfter(it, 'TBW', [['보증 기간', it.warranty]]);
  }

  // ----- 파워서플라이 -----
  function derivePsu(it) {
    const grp = sv(it, '용량');
    const lo = Number((grp.match(/(\d{3,4})/) || [])[1] || 0), hiM = grp.match(/~\s*(\d{3,4})/);
    const hi = hiM ? Number(hiM[1]) : /이상/.test(grp) ? 99999 : lo + 99;
    const w = (it.name.match(/\d{3,4}/g) || []).map(Number).find(n => n >= lo && n <= hi);
    putAfter(it, '용량', [['정격 출력', w ? w + 'W' : '']]);
    const p80 = sv(it, '80PLUS 인증');
    if (p80) putAfter(it, '80PLUS 인증', [['80PLUS 등급', p80.replace(/\s/g, '')]]);
    const oem = sv(it, 'OEM 제조사');
    if (oem) putAfter(it, 'OEM 제조사', [['자체제작', /자체제작/.test(oem) ? '예' : '아니오']]);
    const mod = sv(it, '모듈러 여부');
    if (mod) putAfter(it, '모듈러 여부', [['모듈러 방식', /^O$/i.test(mod) ? '풀모듈러' : /△/.test(mod) ? '세미모듈러' : /^X$/i.test(mod) ? '논모듈러' : '']]);
    const as = sv(it, 'AS 기간');
    if (as) { const y = as.match(/^(\d+)\s*년/), mo = as.match(/^(\d+)\s*개월/); putAfter(it, 'AS 기간', [['무상 AS', y ? y[1] + '년' : mo ? (Number(mo[1]) / 12).toFixed(1) + '년' : '']]); }
    const cap = sv(it, '콘덴서');
    if (cap && !unk(cap)) {
      const seg = n => (cap.match(new RegExp(n + '차\\s*:\\s*([^]*?)(?=\\d차\\s*:|$)')) || [])[1] || '';
      const org = s => ['일본', '대만', '중국', '홍콩', '한국'].filter(o => s.includes(o)).join('+');
      const s1 = seg(1), s2 = seg(2), tmp = (s1.match(/(\d+)\s*℃/) || [])[1];
      putAfter(it, '콘덴서', [['1차 콘덴서 원산지', org(s1)], ['1차 콘덴서 온도', tmp ? tmp + '℃' : ''], ['2차 콘덴서 원산지', org(s2)]]);
    }
    const eps = sv(it, 'CPU 보조전원');
    if (eps) {
      let n8 = 0, n4 = 0; const kinds = new Set();
      for (const m of eps.matchAll(/(8\+\(4\+4\)|8\+4|4\+4|8)\s*(?:핀\s*)?(Y자|독립)\s*(\d+)\s*개/g)) {
        const [t, k, c] = [m[1], m[2], Number(m[3])]; kinds.add(k);
        const per = t === '8+(4+4)' ? [2, 0] : t === '8+4' ? [1, 1] : t === '4+4' ? (k === 'Y자' ? [2, 0] : [1, 0]) : [1, 0];
        n8 += per[0] * c; n4 += per[1] * c;
      }
      const conf = n8 >= 2 ? '8+8' : n8 === 1 && n4 ? '8+4' : n8 === 1 ? '8' : '';
      putAfter(it, 'CPU 보조전원', [['CPU 보조전원 구성', conf + (n8 > 2 ? ` (8핀 ${n8}개)` : '')], ['보조전원 케이블', [...kinds].sort().join('+')]]);
    }
    const p8 = sv(it, 'PCIe 8핀 케이블');
    if (p8) {
      // 12V-2x6(파워측)-8핀 2개(그래픽카드측) 케이블은 독립 케이블 2개로 셈 (300W까지 출력 가능)
      const adp = sumCnt(p8, /8핀\s*(\d+)\s*개\s*\(그래픽카드측\)/g);
      const ind = sumCnt(p8.replace(/\([^)]*\)/g, ''), /독립\s*(\d+)\s*개/g) + adp, y = sumCnt(p8.replace(/\([^)]*\)/g, ''), /Y자\s*(\d+)\s*개/g);
      putAfter(it, 'PCIe 8핀 케이블', [['PCIe 8핀 커넥터 수', ind + y * 2 + '개'], ['PCIe 케이블 가닥 수', ind + y + '개']]);   // 가닥 = 독립 + Y자 (Y자 2개 = 2가닥)
    }
    const h6 = sv(it, '12V-2x6 케이블');
    if (h6) { const no = /없음|별매/.test(h6), c = no ? 0 : Number((h6.match(/(\d+)\s*개/) || [])[1] || 0), wt = (h6.match(/(\d+)\s*W/) || [])[1]; putAfter(it, '12V-2x6 케이블', [['12V-2x6 개수', no ? '0개' : c ? c + '개' : '불명'], ['12V-2x6 최대 W', no ? '' : wt ? wt + 'W' : '불명']]); }
    const sata = sv(it, 'SATA 전원 커넥터'), molex = sv(it, 'MOLEX 커넥터');
    if (sata) putAfter(it, 'SATA 전원 커넥터', [['SATA 커넥터 수', ((sata.match(/^(\d+)/) || [])[1] || 0) + '개']]);
    if (molex) putAfter(it, 'MOLEX 커넥터', [['MOLEX 커넥터 수', ((molex.match(/^(\d+)/) || [])[1] || 0) + '개']]);
    const cy = sv(it, 'Cybenetics 인증');
    if (cy && cy !== '없음') {
      const pick = (s, re) => { const all = [...s.matchAll(re)]; const v230 = all.find(m => /230/.test(m[1])); return (v230 || all[0] || [])[2] || ''; };
      const ef = (cy.match(/효율\s*:\s*([^,]+)/) || [])[1] || '', no = (cy.match(/소음\s*:\s*(.+)$/) || [])[1] || '';
      putAfter(it, 'Cybenetics 인증', [['Cybenetics 효율', pick(ef, /(\d+V)\s*([가-힣]+)/g)], ['Cybenetics 소음', pick(no, /(\d+V)\s*([A-Z가-힣]+[+\-]*)/g)]]);
    }
  }

  // ----- 케이스 -----
  const RAD120 = [120, 240, 360, 480], RAD140 = [140, 280, 420, 560];
  function deriveCase(it) {
    const sz = sv(it, '사이즈'); const d = sz.match(/(\d+(?:\.\d+)?)\s*\*\s*(\d+(?:\.\d+)?)\s*\*\s*(\d+(?:\.\d+)?)/);
    putAfter(it, '사이즈', [['가로', d ? d[1] + 'mm' : ''], ['깊이', d ? d[2] + 'mm' : ''], ['높이', d ? d[3] + 'mm' : ''], ['부피', d ? (d[1] * d[2] * d[3] / 1e6).toFixed(1) + 'L' : '']]);
    const bd = sv(it, '최대 지원 보드 규격');
    if (bd) {
      const plain = bd.replace(/\(BTF\)/gi, ''); const sup = FORM.filter(f => new RegExp('(^|[^-])' + f.replace('-', '\\-') + '(?![A-Z])', 'i').test(plain));
      const btf = [...bd.matchAll(/([A-Z-]+)\(BTF\)/gi)].map(m => m[1] + ' BTF');
      putAfter(it, '최대 지원 보드 규격', [['보드 규격 등급', sup.length ? FORM[Math.max(...sup.map(f => FORM.indexOf(f)))] : ''], ['BTF 지원', btf.join(', ') || '미지원']]);
    }
    const df = sv(it, '기본 제공 팬');
    if (df) {
      // '120mm*3(일체형)*2'처럼 일체형 묶음이 여러 세트면 곱함 (1.1.25)
      const fans = [...df.matchAll(/(\d+)\s*mm(R?)\s*\*\s*(\d*)\s*(?:\([^)]*\)\s*)?(?:\*\s*(\d+))?/g)];
      const cnt = m => Number(m[3] || 1) * Number(m[4] || 1);
      const n = fans.reduce((s, m) => s + cnt(m), 0), r = fans.filter(m => m[2]).reduce((s, m) => s + cnt(m), 0);
      putAfter(it, '기본 제공 팬', [['기본 팬 개수', /^X$/i.test(df) ? '0개' : n + '개'], ['리버스팬 개수', r + '개'], ['기본 팬 크기', fans.length ? Math.max(...fans.map(m => Number(m[1]))) + 'mm' : ''], ['팬 MOLEX 연결', /MOLEX/i.test(df) ? '예' : '아니오']]);
    }
    // 위치마다 '200mm*2, 140mm*3, 120mm*4'는 크기 중 하나를 고르는 값 → 크기끼리 더하지 않고 크기별로 위치를 더함
    let tot = 0, tot140 = 0; const other = {};
    for (const p of ['전면', '상단', '후면', '하단', '측면']) {
      const t = sv(it, p + '팬'); if (!t) continue;
      const per = {};
      for (const m of t.matchAll(/(\d+)\s*mm\s*\*\s*(\d+)/g)) per[m[1]] = Math.max(per[m[1]] || 0, Number(m[2]));
      const n120 = per[120] || 0, n140 = per[140] || 0; tot += n120; tot140 += n140;
      for (const [sz, n] of Object.entries(per)) if (sz !== '120' && sz !== '140') other[sz] = (other[sz] || 0) + n;
      putAfter(it, p + '팬', [[p + ' 120mm 팬', n120 + '개'], [p + ' 140mm 팬', n140 + '개']]);
    }
    const oth = Object.entries(other).sort((a, b) => b[0] - a[0]).map(([sz, n]) => `${sz}mm ${n}개`).join(', ');
    putAfter(it, '측면 140mm 팬', [['120mm 팬 장착 수', tot + '개'], ['140mm 팬 장착 수', tot140 + '개'], ['기타 크기 팬', oth || '없음']]);
    for (const p of ['전면', '상단', '하단', '측면']) {
      const t = sv(it, p + ' 라디'); if (!t) continue;
      const none = /^X$/i.test(t.trim());
      const f120 = none ? 0 : Math.max(0, ...RAD120.filter(s => radFits(t, s)));
      const f140 = none ? 0 : Math.max(0, ...RAD140.filter(s => radFits(t, s)));
      const th = (t.match(/최대\s*두께\s*([\d+]+)\s*mm/) || [])[1], rec = (t.match(/권장\s*두께\s*(\d+)\s*mm/) || [])[1];
      const len = (t.match(/최대\s*길이\s*(\d+)\s*mm/) || [])[1];
      putAfter(it, p + ' 라디', [[p + ' 라디 120계열', f120 ? f120 + 'mm' : '없음'], [p + ' 라디 140계열', f140 ? f140 + 'mm' : '없음'],
        [p + ' 라디 최대두께', th ? th.split('+').reduce((a, b) => a + Number(b), 0) + 'mm' : rec ? `${rec}mm 권장 (최대두께 미확인)` : ''], [p + ' 라디 최대길이', len ? len + 'mm' : '']]);
    }
    const gp = sv(it, '그래픽카드');
    if (gp) {
      const lens = [...gp.replace(/최대\s*두께\s*\d+\s*mm/, '').matchAll(/(\d+)/g)].map(m => Number(m[1]));
      const th = (gp.match(/최대\s*두께\s*(\d+)/) || [])[1];
      const cond = sv(it, '주의사항').split(/\s*,\s*/).filter(s => /그래픽카드/.test(s) && /최대|감소|-/.test(s) && !/세로|수직|지지대|최대\s*두께/.test(s));
      if (/~/.test(gp) && !cond.length) cond.unshift('전면 쿨링팬 장착 시 쿨링팬 두께만큼 감소');
      putAfter(it, '그래픽카드', [['그래픽카드 최대 길이', lens.length ? Math.max(...lens) + 'mm' : ''], ['그래픽카드 최대두께', th ? th + 'mm' : ''], ['그래픽카드 길이 조건', [...new Set(cond)].join(' / ')]]);
    }
    const ps = sv(it, '파워서플라이');
    if (ps) {
      const ff = []; let rest = ps;
      for (const [f, re] of [['SFX-L', /SFX-L/i], ['SFX', /SFX/i], ['FLEX ATX', /FLEX\s*ATX/i], ['ATX', /ATX/i]]) if (re.test(rest)) { ff.push(f); rest = rest.replace(new RegExp(re.source, 'gi'), ''); }
      const len = (ps.match(/(\d+)\s*mm/) || [])[1];
      putAfter(it, '파워서플라이', [['파워 규격', ff.length ? ff.join(', ') : 'ATX'], ['파워 최대 길이', len ? len + 'mm' : '불명']]);
    }
    const fu = sv(it, '전면 USB');
    if (fu) putAfter(it, '전면 USB', frontUsb(fu, '포트'));
    const bay = sv(it, '확장');
    if (bay && !/불명|없음/.test(bay)) {
      let s25 = 0, s35 = 0;
      const or = bay.match(/2\.5"\s*(\d+)\s*개\s*혹은\s*3\.5"\s*(\d+)\s*개/);
      if (or) { s25 += Number(or[1]); s35 += Number(or[2]); }
      const rest = or ? bay.replace(or[0], '') : bay;
      s25 += sumCnt(rest, /2\.5"\s*(\d+)\s*개/g); s35 += sumCnt(rest, /3\.5"\s*(\d+)\s*개/g);
      const both = sumCnt(rest, /겸용\s*(\d+)\s*개/g); s25 += both; s35 += both;
      const multi = sumCnt(rest, /멀티\s*(\d+)\s*개/g);
      let mNote = '';
      if (multi) {
        const nt = sv(it, '주의사항');
        const mm = nt.match(/멀티[^,]*?2\.5"\s*(?:최대\s*)?(\d+)\s*개[^,]*?3\.5"\s*(?:최대\s*)?(\d+)\s*개/);
        if (mm) { s25 += multi * Number(mm[1]); s35 += multi * Number(mm[2]); } else mNote = ' (멀티 브라켓 별도, 상세페이지 확인)';
      }
      // 별매 브라켓: 주의사항의 '별매 브라켓(2.5" +N개, 3.5" +N개, 겸용 +N개, 멀티 +N개)' → 추가 구매 시 최대 개수 함께 표시
      let x25 = 0, x35 = 0, xNote = '';
      const nt2 = sv(it, '주의사항') || '';
      const opt = nt2.match(/별매\s*브라켓\s*\(([^)]*)\)/);
      if (opt) {
        const o = opt[1];
        x25 += sumCnt(o, /2\.5"\s*\+\s*(\d+)\s*개/g); x35 += sumCnt(o, /3\.5"\s*\+\s*(\d+)\s*개/g);
        const ob = sumCnt(o, /겸용\s*\+\s*(\d+)\s*개/g); x25 += ob; x35 += ob;
        const om = sumCnt(o, /멀티\s*\+\s*(\d+)\s*개/g);
        if (om) {
          const mm = nt2.match(/멀티[^,]*?2\.5"\s*(?:최대\s*)?(\d+)\s*개[^,]*?3\.5"\s*(?:최대\s*)?(\d+)\s*개/);
          if (mm) { x25 += om * Number(mm[1]); x35 += om * Number(mm[2]); }
        }
        if (!x25 && !x35) xNote = ' (별매 브라켓으로 추가 가능, 상세페이지 확인)';
      }
      const fmt = (b, x) => b + '개' + mNote + (x ? ' (별매 브라켓 포함 ' + (b + x) + '개)' : xNote);
      putAfter(it, '확장', [['2.5" 최대', fmt(s25, x25)], ['3.5" 최대', fmt(s35, x35)]]);
    }
    const ex = sv(it, '부가기능');
    if (ex) {
      const tags = new Set();
      for (const t of ex.split(/\s*,\s*/)) {
        if (!t || t === '없음') continue;
        if (/ARGB\s*\+\s*팬허브/.test(t)) { tags.add('ARGB허브'); tags.add('팬허브'); continue; }
        if (/그래픽카드\s*지지대/.test(t)) { tags.add('그래픽카드 지지대'); continue; }
        if (/수직/.test(t) || /라이저/.test(t)) { tags.add('PCIe 수직 장착'); continue; }
        tags.add(t.replace(/\s*\d+\s*개$/, ''));
      }
      putAfter(it, '부가기능', [['부가기능 태그', [...tags].join(', ') || '없음']]);
    }
  }

  // ----- CPU쿨러 -----
  function deriveCooler(it) {
    const cls = sv(it, '분류'), water = /수랭/.test(cls);
    const rs = Number((cls.match(/(\d{3})\s*mm/) || [])[1] || 0);
    const air = !water && /공랭/.test(cls);
    // 공랭은 라디 항목, 수랭은 타워 항목을 넣지 않음 (상세 스펙에 '-'로 쓸데없이 나오지 않게)
    putAfter(it, '분류', [['쿨러 종류', water ? '수랭' : air ? '공랭' : ''], water ? null : ['타워', /듀얼/.test(cls) ? '듀얼타워' : /싱글/.test(cls) ? '싱글타워' : ''],
      air ? null : ['라디 크기', rs ? rs + 'mm' : ''], air ? null : ['라디 계열', rs ? (RAD140.includes(rs) ? '140mm 계열' : '120mm 계열') : '']]);
    // 시트 '펌프 RPM' 칸은 공랭이면 히트파이프 정보 → 이름을 '히트파이프'로
    if (air) for (const arr of [it.allSpecs, it.specs]) arr.forEach(x => { if (x[0] === '펌프 RPM') x[0] = '히트파이프'; });
    if (air) for (const arr of [it.allSpecs, it.specs]) { const i = arr.findIndex(([h, v]) => h === '수랭 호스' && /해당\s*없음|^-?$/.test(String(v).trim())); if (i >= 0) arr.splice(i, 1); }
    const pr = sv(it, air ? '히트파이프' : '펌프 RPM');
    if (pr) putAfter(it, air ? '히트파이프' : '펌프 RPM', water ? [['펌프 최대 RPM', (pr.match(/(\d+)\s*RPM/i) || [])[1] ? (pr.match(/(\d+)\s*RPM/i))[1] + 'RPM' : '']] : [['히트파이프 개수', sumCnt(pr, /mm\s*(\d+)\s*개/g) ? sumCnt(pr, /mm\s*(\d+)\s*개/g) + '개' : '']]);
    const fs = sv(it, '팬 사양');
    if (fs && fs !== '없음') {
      const fans = [...fs.matchAll(/(?<![\d.])(\d+(?:\.\d+)?|\?)\s*(R?)mm(R?)(?!H)(?:\s*\*\s*(\d+))?/g)];
      const n = fans.reduce((s, m) => s + Number(m[4] || 1), 0), r = fans.filter(m => m[2] || m[3]).reduce((s, m) => s + Number(m[4] || 1), 0);
      const sizes = fans.map(m => Number(m[1])).filter(Boolean);
      putAfter(it, '팬 사양', [['팬 개수', n + '개'], ['팬 크기', sizes.length ? Math.max(...sizes) + 'mm' : '불명'], ['리버스팬 개수', r + '개']]);
    }
    const v = sv(it, '수치');
    if (v && !unk(v)) {
      if (!water) putAfter(it, '수치', [['쿨러 높이', (v.match(/(\d+(?:\.\d+)?)\s*mm/) || [])[1] ? (v.match(/(\d+(?:\.\d+)?)\s*mm/))[1] + 'mm' : '']]);
      else {
        const m = v.match(/^([\d.?]+)\s*mm\s*\/\s*([\d.?]+)\s*\+\s*([\d.?@]+)\s*mm/);
        if (m) {
          // 팬리스(@)·팬 두께 미상(?)은 일반 25T(25mm) 팬을 단 것으로 계산
          const fanless = m[3] === '@', fanUnk = m[3] === '?', rt = Number(m[2]), ft = fanless || fanUnk ? 25 : Number(m[3]);
          const note = fanless ? ' (팬 미포함, 일반 25T 팬 기준으로 계산)' : fanUnk ? ' (팬 두께 미상, 일반 25T 팬 기준으로 계산)' : '';
          putAfter(it, '수치', [['라디 길이', isNaN(Number(m[1])) ? '' : m[1] + 'mm'], ['라디 두께', isNaN(rt) ? '' : rt + 'mm'], ['팬 두께', fanless ? '팬 미포함' : fanUnk ? '불명' : isNaN(ft) ? '' : ft + 'mm'],
            ['라디+팬 두께', isNaN(rt) || isNaN(ft) ? '' : (rt + ft) + 'mm' + note]]);
        }
      }
    }
    const rh = sv(it, '램 높이');
    if (rh) putAfter(it, '램 높이', [['램 최대 높이', /간섭\s*없음/.test(rh) ? '제한 없음' : (rh.match(/([\d.]+)\s*mm/) || [])[1] ? (rh.match(/([\d.]+)\s*mm/))[1] + 'mm' : '']]);
    const ex = sv(it, '부가기능');
    if (ex) {
      const tags = new Set();
      for (const t of ex.split(/\s*,\s*/)) {
        if (!t || t === '없음') continue;
        if (/LCD|OLED|디스플레이/.test(t)) { tags.add('화면'); tags.add(/OLED/.test(t) ? 'OLED 화면' : /LCD/.test(t) ? 'LCD 화면' : '디지털 디스플레이'); continue; }
        if (/ARGB\s*\+\s*팬허브/.test(t)) { tags.add('ARGB허브'); tags.add('팬허브'); continue; }
        tags.add(t);
      }
      putAfter(it, '부가기능', [['부가기능 태그', [...tags].join(', ') || '없음']]);
    }
  }
  // 쿨러 주의사항의 소켓 제한 → 지원 여부 판단 (true 지원 / false 미지원 / null 모름)
  function coolerSocketOk(cool, socket) {
    const t = sv(cool, '주의사항') + ' ' + (cool.issue || '');
    if (!socket || !t.trim()) return null;
    const amd = /^AM\d/.test(socket), intel = /^\d{4}$/.test(socket);
    if (/서버용\s*소켓만|워크스테이션\s*전용/.test(t)) return false;
    if (/AMD\s*(TR\d|SP\d)[^,]*전용/.test(t)) return false;
    if (amd && /AMD\s*소켓\s*미지원|인텔[^,]*전용/.test(t)) return false;
    if (intel && /인텔\s*소켓\s*미지원|AMD[^,]*전용/.test(t)) return false;
    const only = t.match(/인텔\s*(\d{4})\s*소켓\s*전용/);
    if (only && intel && only[1] !== socket) return false;
    return null;
  }
  function deriveAll(items) {
    const fn = { 'CPU': deriveCpu, '메인보드': deriveMainboard, 'RAM': deriveRam, '그래픽카드': deriveGpu, 'SSD': deriveSsd, '파워서플라이': derivePsu, '케이스': deriveCase, 'CPU쿨러': deriveCooler };
    for (const it of items) { try { fn[it.cat] && fn[it.cat](it); } catch (e) { it.deriveError = String(e); } }
  }

  // ----- 상세 스펙 표 (스크립트 화면·이미지·공유 페이지 공용, 11/30 ui.js에서 옮김) -----
  const ramCapText = (it, r) => {
    if (isPkg(it)) {
      const g = Number((String(r.opt || '').match(/(\d+)\s*GB/i) || [])[1] || 0);
      return `${String(r.opt || '').replace(/\(.*/, '')} 패키지${g ? `(${g / sticksFor(it, r.opt)}GB×${sticksFor(it, r.opt)})` : ''}` + ((r.count || 1) > 1 ? ` × ${r.count}세트` : '');
    }
    return `${r.opt || ''} × ${r.count || 1}개`.trim();
  };
  const SPEC_KEYS = {
    'CPU': [['코어/스레드'], ['소비 전력 / 권장 전원부', '전력·권장 전원부'], ['최대 클럭'], ['L3 캐시']],
    '메인보드': [['소켓'], ['칩셋'], ['규격'], ['전원부 성능', '전원부'], ['램 슬롯'], ['램 속도', '램 최대 속도'], ['M.2'], ['SATA'], ['PCIe 슬롯'], ['전면 USB 헤더'], ['유선랜 속도', '유선랜'], ['WIFI, 블루투스', '무선']],
    'RAM': [['@ramcap', '용량'], ['세대'], ['클럭-CL', '클럭'], ['다이'], ['방열판과 RGB 유무', '방열판/RGB'], ['방열판 색상'], ['램 높이'], ['보증 기간']],
    '그래픽카드': [['칩셋'], ['가로 길이', '길이'], ['두께'], ['전원 포트'], ['전원부'], ['소비 전력(최대 제한 전력)', '소비 전력'], ['쿨링팬']],
    'SSD': [['용량'], ['컨트롤러'], ['낸드 정보', '낸드'], ['디램 스펙', '디램'], ['순차 읽기'], ['순차 쓰기'], ['보증 기간'], ['TBW']],
    '파워서플라이': [['@watt', '용량'], ['80PLUS 인증'], ['규격'], ['깊이', '길이'], ['모듈러 여부', '모듈러'], ['AS 기간'], ['CPU 보조전원'], ['PCIe 8핀 케이블', 'PCIe 8핀'], ['12V-2x6 케이블', '12V-2x6'], ['Cybenetics 인증']],
    '케이스': [['타입'], ['사이즈', '크기(mm)'], ['최대 지원 보드 규격', '지원 보드'], ['기본 제공 팬'], ['공랭 쿨러 최대 높이', '쿨러 높이'], ['전면 라디'], ['상단 라디'], ['그래픽카드', '그래픽카드 길이'], ['전면 USB']],
    'CPU쿨러': [['분류'], ['팬 사양'], ['수치', '높이 / 라디'], ['수랭 호스'], ['램 높이', '램 간섭 높이'], ['보증 기간']]
  };
  // 상세 스펙 '전체 항목': 남길 검색용 항목 / 여러 값을 합친 시트 칸 → 나눠서 보여 줄 항목 (11/27 결정)
  const SPEC_KEEP = { 'CPU': ['소켓'], '메인보드': ['규격', 'BTF', 'x8/x8 지원'], 'RAM': ['클럭÷CL', '보증 기간'], '그래픽카드': ['슬롯 수'], 'SSD': ['TB당 TBW', '보증 기간'],
    '파워서플라이': ['정격 출력'], '케이스': ['부피'], 'CPU쿨러': [] };
  const SPEC_SPLIT = {
    'CPU': { '코어/스레드': ['코어 수', '스레드 수'], '소비 전력 / 권장 전원부': ['소비 전력', '권장 전원부'] },
    '메인보드': { '팬/RGB 헤더': ['팬헤더 수', 'ARGB 헤더 수', '12V RGB 헤더 수', '전용 커넥터 수'], 'WIFI, 블루투스': ['WIFI 규격', '블루투스 버전'] },
    'RAM': { '클럭-CL': ['클럭', 'CL'], '방열판과 RGB 유무': ['방열판', 'RGB'] },
    '그래픽카드': { '소비 전력(최대 제한 전력)': ['기본 전력', '최대 제한 전력'], '쿨링팬': ['팬 개수', '팬 크기'] },
    'SSD': { '분류': ['인터페이스', '낸드 종류', '디램'] },
    '파워서플라이': { 'Cybenetics 인증': ['Cybenetics 효율', 'Cybenetics 소음'] },   // 12V-2x6은 '600W 1개'처럼 합친 채로 (11/27)
    '케이스': { '사이즈': ['가로', '깊이', '높이'] },
    'CPU쿨러': { '수치': ['쿨러 높이', '라디 길이', '라디 두께', '라디+팬 두께'] }
  };
  // ----- 상세 스펙 표시 다듬기 (11/27): 단위 붙이기, 기호 → 말, 합친 칸 정리 -----
  // 바이오스 업데이트로 달라질 수 있는 값은 값 옆 괄호로 바로 표시 (맨 아래 주석은 이미지·휴대폰에서 놓치기 쉬움)
  const BIOS_MARK = ' (바이오스 업데이트로 달라질 수 있음)', BIOS_NOTE = '';
  const hasBios = () => false;
  const unit = (v, u) => /^\d+(\.\d+)?$/.test(String(v).trim()) ? String(v).trim() + u : v;
  // 파워 정격 출력 + 12V 가용(감점·가점·비고의 '12V 가용률 91%(456W)', 99% 미만만)
  function psuRated(it) {
    const w = psuWatt(it); if (!w) return '';
    const m = [it.minus, it.plus, it.note].filter(Boolean).join(' ').match(/12V\s*가용률?\s*(\d+(?:\.\d+)?)\s*%\s*\(\s*(\d+)\s*W\s*\)/i);
    return `${w}W` + (m && Number(m[1]) < 99 ? ` (12V 가용: ${m[2]}W)` : '');
  }
  // 그래픽카드·메인보드 보증 기간: 기본 3년 + 가점 요소의 '보증 추가 1년' / '보증 1년 연장'
  function warrantyGM(it) {
    const m = String(it.plus || '').match(/보증\s*(?:추가\s*(\d+)\s*년|(\d+)\s*년\s*(?:연장|추가))/);
    const add = m ? Number(m[1] || m[2]) : 0;
    return add ? `${3 + add}년 (기본 3년 + 추가 ${add}년)` : '3년';
  }
  // 메인보드 후면 USB: 속도별 풀 스펙을 A·C로 나누고 뒤에 총 개수 (Thunderbolt는 C)
  function rearUsb(full, a, c) {
    const A = [], C = [];
    String(full || '').split(/\s*,\s*/).filter(Boolean).forEach(p => {
      const t = p.replace(/Typc-C/gi, 'Type-C');
      (/Type-?C|Thunderbolt/i.test(t) ? C : A).push(t.replace(/\s*Type-?[AC]\s*/i, ' ').replace(/\s+/g, ' ').trim());
    });
    const sum = arr => arr.reduce((n, p) => n + (Number((p.match(/(\d+)\s*개/) || [])[1]) || 0), 0);
    const line = (arr, tot) => { const n = /^\d+$/.test(String(tot).trim()) ? Number(tot) : sum(arr); return n ? `${arr.length ? arr.join(', ') + ' ' : ''}(총 ${n}개)` : '없음'; };
    return [['후면 USB-A', line(A, a)], ['후면 USB-C', line(C, c)]];
  }
  const MODULAR = { 'X': '일체형', '△': '세미모듈러', 'O': '풀모듈러' };
  // pairs: [시트 칸 이름, 값]
  function polishSpecs(it, pairs) {
    const cat = it.cat;
    let out = pairs.map(([k, v]) => {
      v = String(v ?? '').trim();
      if (cat === '메인보드') {
        if (k === '램 슬롯' || k === 'SATA') v = unit(v, '개');
        else if (k === '램 용량') v = v && v !== '-' ? unit(v, 'GB') + BIOS_MARK : v;
        else if (k === '램 속도') v = v && v !== '-' ? unit(v, 'MT/s') + BIOS_MARK : v;
        else if (k === 'PCB') v = unit(v, '레이어');
        else if (/^PCIe 슬롯$/i.test(k)) v = v.replace(/\s*\[(\d)\]/g, ' ($1번 칸)');   // 시트의 칸 번호 [2] → (2번 칸)
        else if (k === 'M.2') v = v.replace(/(^|,\s*)(\d+)\s*:\s*/g, '$1$2번 ').replace(/\s*\(SATA\)/gi, ' (SATA 겸용)')
          .replace(/\s*\(뒤\)/g, ' (뒷면)').replace(/\s*\(DIMM\.2\)/gi, ' (DIMM.2 카드)').replace(/\s*\(확장카드\)/g, ' (확장 카드)').replace(/\s*\(램 옆\)/g, ' (램 옆)');   // '1번 4.0 x4(SATA)' → '1번 4.0 x4 (SATA 겸용)' (예전 '1: ' 표기도), 1.1.24: (뒤)·(DIMM.2)·(확장카드)·(램 옆) 띄어 쓰고 풀어 씀
        else if (k === 'x8/x8 지원' && v === '지원') {   // 듀얼 그래픽카드에 쓰는 두 슬롯(CPU 연결 5.0 x16 형태) 위치가 있으면 함께 표시
          const pc = String(((it.allSpecs || it.specs).find(([h]) => /^PCIe 슬롯$/i.test(h)) || [])[1] || '');
          const two = pc.split(/,\s*/).map(q => ({ m: q.match(/5\.0\s*x16(?:\s*\(@(\d+)\))?/i), n: (q.match(/\[(\d)\]/) || [])[1] })).filter(o => o.m && o.n && (!o.m[1] || o.m[1] === '8')).slice(0, 2);
          v = two.length === 2 ? `x8 x8 듀얼글카 사용 가능(슬롯 ${two[0].n}번 ${two[1].n}번)` : 'x8 x8 듀얼글카 사용 가능';
        }
        else if (k === '보조전원') v = /^\d+(\+\d+)*$/.test(v) ? v + '핀' : v;
      } else if (cat === '파워서플라이') {
        if (k === '모듈러 여부') v = MODULAR[v] || v;
        else if (k === '용량' || k === '@watt') return ['정격 출력', psuRated(it) || v];
        else if (k === '정격 출력') return null;   // 위 '용량' 자리로 옮김
      } else if (cat === '케이스') {
        if (k === '확장') return ['드라이브 베이', v];
        if (/(라디|팬)$/.test(k) && k !== '기본 제공 팬' && /^[xX]$/.test(v)) v = '미지원';   // 측면팬 X 등도 같이
        if (/USB [AC]타입$/.test(k)) v = unit(v, '개');
      } else if (cat === 'SSD') {
        if (k === '보증 기간' && (!v || v === '-')) v = '불명';
      }
      return [k, v];
    }).filter(Boolean);
    // 메인보드 M.2 (1.1.23): 'M.2' = 속도·레인별 개수 (빠른 순, SATA 겸용 수), 'M.2 상세' = 위쪽 슬롯부터 순서
    if (cat === '메인보드') {
      const i = out.findIndex(([k]) => k === 'M.2');
      if (i >= 0 && /\d+번/.test(out[i][1])) {
        const ms = m2Slots_(out[i][1].replace(/\s*\(SATA 겸용\)/g, '(SATA)')), cnt = new Map();
        ms.slice().sort((a, b) => b.gen - a.gen || b.lanes - a.lanes).forEach(x => { const t = `${x.gen.toFixed(1)} x${x.lanes}`; cnt.set(t, (cnt.get(t) || 0) + 1); });
        const sata = ms.filter(x => x.sata).length;
        const sum = [...cnt].map(([t, n]) => `${t} ${n}개`).join(', ') + (sata ? ` (SATA 겸용 ${sata}개)` : '');
        if (ms.length) out.splice(i, 1, ['M.2', sum], ['M.2 상세', out[i][1]]);
      }
    }
    if (cat === '메인보드') {
      const i = out.findIndex(([k]) => k === '후면 USB 포트');
      if (i >= 0) {
        const g = l => (out.find(([k]) => k === l) || [])[1] || '';
        const rep = rearUsb(out[i][1], g('후면 USB A타입'), g('후면 USB C타입'));
        out = out.filter(([k]) => k !== '후면 USB A타입' && k !== '후면 USB C타입');
        out.splice(out.findIndex(([k]) => k === '후면 USB 포트'), 1, ...rep);
      }
    }
    if (cat === 'SSD' && !out.some(([k]) => k === '보증 기간')) {
      const j = out.findIndex(([k]) => /TBW$/.test(k));
      out.splice(j >= 0 ? j + 1 : out.length, 0, ['보증 기간', '불명']);
    }
    if (cat === '그래픽카드' || cat === '메인보드') out.push(['보증 기간', warrantyGM(it)]);
    return out;
  }
  // 상세 스펙 표: 맨 앞에 평가(이슈·가점·감점 요소)를 붙임 — 견적 상세 스펙(화면·텍스트·이미지·링크 공유), 비교 공유 모두 같은 표
  function specPairsFor(it, r, full) {
    return [['이슈', it.issue || '없음'], ['가점 요소', it.plus || '없음'], ['감점 요소', it.minus || '없음']].concat(specPairsBody(it, r, full));
  }
  // full=true: 시트의 모든 스펙 항목 (용량·개수, 메인보드 규격은 맨 앞에 덧붙임)
  function specPairsBody(it, r, full) {
    const ps = specPairsBase(it, r, full);
    return it.capReal ? ps.map(([h, v]) => [h, h === '용량' ? `${v} (${it.capReal})` : v]) : ps;
  }
  function specPairsBase(it, r, full) {
    r = r || {};
    if (full) {
      const head = [];
      if (it.cat === 'RAM') head.push(['용량', ramCapText(it, r)]);
      if ((it.cat === '케이스' || it.cat === 'CPU쿨러') && r.opt) head.push(['고른 색상', r.opt]);   // 1.1.32: 시트 '색상'(판매 색상)과 구분
      // 시트 원래 칸은 모두, 검색용 항목은 새 정보를 주는 것(SPEC_KEEP)만. 여러 값을 합친 칸은 나눈 항목(SPEC_SPLIT)으로 바꿔 보여 줌
      const all = it.allSpecs || it.specs, der = it.derived || new Set(), val = h => String((all.find(([k]) => k === h) || [])[1] || '').trim();
      const keep = new Set(SPEC_KEEP[it.cat] || []), split = SPEC_SPLIT[it.cat] || {};
      let prev = '';
      const body = [];
      for (const [h, v] of all) {
        if (der.has(h) && !keep.has(h)) continue;
        if (split[h]) {
          const parts = split[h].filter(k => der.has(k) && (it.cat !== 'CPU쿨러' || val(k)));   // 쿨러는 공랭·수랭에 해당 없는 칸은 뺌
          if (parts.length && parts.some(val)) { parts.forEach(k => body.push([k, val(k)])); prev = h; continue; }
        }
        const label = /^[AC]$/.test(h) ? `${/전면/.test(prev) ? '전면' : '후면'} USB ${h}타입` : h;
        if (!/^[AC]$/.test(h)) prev = h;
        body.push([label, String(v || '').trim()]);
      }
      return head.concat(polishSpecs(it, body)).map(([k, v]) => [k, v || '-']);   // 빈칸도 '-'로 남겨서 어떤 항목이 비었는지 보이게
    }
    // 주요 항목도 시트 칸 순서대로 (용량처럼 시트에 없는 항목은 맨 앞, 파워 용량은 시트 '용량' 자리)
    const order = (it.allSpecs || it.specs).map(([h]) => h), idx = h => h === '@ramcap' ? -1 : order.indexOf(h === '@watt' ? '용량' : h);
    const keys = (SPEC_KEYS[it.cat] || []).filter(([h]) => h[0] === '@' || idx(h) >= 0)   // 그 제품에 없는 칸(공랭의 수랭 호스 등)은 뺌
      .sort((a, b) => idx(a[0]) - idx(b[0]));
    const label = new Map(keys.map(([h, l]) => [h, l || h]));
    const raw = keys.map(([h]) => [h, h === '@ramcap' ? ramCapText(it, r) : h === '@watt' ? (it.name.match(/\d{3,4}\s*W/i) || [spec(it, '용량')])[0] : spec(it, h)]);
    return polishSpecs(it, raw).map(([k, v]) => [label.get(k) && k !== '정격 출력' ? label.get(k) : k, String(v || '').trim() || '-']);
  }

  // 12/26: 가점·감점 문구 중 용량·등급·타워 형태마다 기준이 달라, 사양이 같아도 한쪽만 적히거나 반대로 적히는 것들
  //   (예: 8핀 Y자 2개 = 700W대는 가점, 800W대는 감점). 비교표에서만 빼고 아래 스펙 줄로 비교함. [문구, 같은 내용이 나오는 스펙 줄]
  //   모든 제품에 같은 기준으로 적힌 문구(디램리스, 전면 C포트 미제공 등)와 신뢰도·이슈·호환성 문구는 빼지 않음
  const CMP_REL = {
    '파워서플라이': [[/^Cybenetics (티타늄|플래티넘|골드|실버|브론즈) 인증$/, 'Cybenetics 효율'], [/^Cybenetics 인증 없음$/, 'Cybenetics 인증'], [/^소음 A\+{1,2}로 (매우 )?우수$/, 'Cybenetics 소음'],
      [/^80PLUS (티타늄|플래티넘|골드|실버|브론즈)$/, '80PLUS 인증'], [/^8핀 (독립 |Y자 )?케이블 \d+개( 제공)?$/, 'PCIe 8핀 케이블'],
      [/^12V-2x6 (제공|없음|\d+개|케이블 \d+개 제공|최대 출력 \d+W)$/, '12V-2x6 케이블'], [/^((1차|2차|1·2차) )?콘덴서 ((대만제|중국제|홍콩제|홍콩·대만제)( 85℃)?|85℃|스펙 불명)$/, '콘덴서'],
      [/^(1차|1·2차) 일본제 콘덴서$/, '콘덴서'], [/^(풀모듈러|(세미 )?모듈러 설계|케이블 일체형)$/, '모듈러 여부'], [/^AS \d+(년|개월)$/, 'AS 기간'], [/^MOLEX 케이블 없음$/, 'MOLEX 커넥터']],
    '메인보드': [[/^\d+레이어 PCB$/, 'PCB'], [/^(M\.2 슬롯 \d+개|M\.2 PCIe 5\.0 지원|5\.0 M\.2 슬롯 \d+개|M\.2 SATA 지원)$/, 'M.2'], [/^ITX 보드$/, '규격'], [/^SATA 포트 \d+개$/, 'SATA'],
      [/^(썬더볼트[45](·5)? 공식 지원|USB4 지원|후면 USB-C (미)?지원)$/, '후면 USB-C'], [/^전면 USB-C 헤더 지원$/, '전면 USB 헤더'], [/^((\d+(\.\d+)?Gbps )?(듀얼 )?랜포트 지원)$/, '유선랜 속도'],
      [/^Dr\.MOS 전원부$/, '전원부 성능'], [/^PCIe 5\.0 (미)?지원$/, 'PCIe 슬롯'], [/^램 슬롯 \d+개$/, '램 슬롯'], [/^WIFI (미)?지원$/, 'WIFI 규격']],
    'RAM': [[/^SK하이닉스 [MA]?다이 확정$/, '다이'], [/^방열판 탑재$/, '방열판'], [/^라이프타임 워런티$/, '보증 기간']],
    '그래픽카드': [[/^베이퍼챔버 (미)?탑재$/, '베이퍼챔버'], [/^[23]팬 제품(으로 (높은|낮은) 쿨링 성능)?$/, '팬 개수']],
    'SSD': [[/^(높은|낮은) TBW$/, 'TB당 TBW']],
    'CPU쿨러': [[/^히트파이프 \d+개$/, '히트파이프'], [/^(2팬|팬 \d+개|(중앙에 )?1[34][05]mm (\d팬|팬) 사용)$/, '팬 사양'], [/^보증(기간 불명| \d+년)$/, '보증 기간']],
    '시스템팬': [[/^높은 풍량$/, '최대 풍량'], [/^(높은|낮은) 풍압$/, '풍압'], [/^(조용함|시끄러움)$/, '최대 소음']]
  };

  // 12/26: 스펙 줄에서 가장 좋은 값(초록)을 고르는 기준 — 전 분류 조사 결과
  //   f(값, 다른 칸 읽기) → 숫자, 또는 숫자 묶음(모든 숫자가 같거나 높은 쪽만 초록), 모르면 null
  //   min: 작을수록 좋음, same: 이 칸들이 모두 같을 때만 비교, null: 우열이 없는 줄
  //   seg: 칸 전체 대신 나은 글자 부분만 칠함 (사용자 결정: 12V RGB 헤더, 그래픽카드 출력 포트, 메인 PCIe 슬롯) — [{ k 이름, n 숫자, a 시작, b 끝 }], 같은 이름끼리 비교
  //   일부러 뺀 줄: 크기·두께·CPU 전력·RPM(용도에 따라 장단점이 갈림), 케이스 팬·라디 자리(구조가 달라 우열을 가리기 어려움), 색상·소켓·칩셋 등
  //   그래픽카드 전력은 칩셋이 같으면 오버클럭 여유라 높을수록 좋음, SSD 용량·파워 정격 출력도 클수록 좋음 (사용자 결정)
  const cbNum = v => { const m = String(v || '').match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
  const cbWatt = v => (/불명|추정/.test(String(v || '')) ? null : cbNum(v));
  const cbCnt = v => (/^(없음|미지원|X)$/i.test(String(v || '').trim()) ? 0 : cbNum(v));
  const cbRank = h => (v, get) => { const r = rankOf(h, get(h)); return r >= 0 ? r : null; };
  const cbYear = v => { const t = String(v || ''), y = t.match(/(\d+(?:\.\d+)?)\s*년/), m = t.match(/(\d+)\s*개월/); return /라이프타임/.test(t) ? 100 : y ? Number(y[1]) + (/^\D*\d+년\s*6개월/.test(t) ? 0.5 : 0) - (/(팬|LCD|AMOLED) \d/.test(t) ? 0.01 : 0) : m ? Number(m[1]) / 12 : null; };   // '5년 (팬 3년)'은 '5년'보다 조금 아래
  const cbSteps = (list, steps) => steps.map(s => list.reduce((n, [v, c]) => n + (v >= s ? c : 0), 0));   // 'N 이상 몇 개'를 속도마다
  const cbUsb = v => { const t = String(v || '').replace(/\(총[^)]*\)/, ''); if (cbCnt(t) === 0 && !/개/.test(t)) return [0, 0, 0, 0, 0, 0];
    const L = [...t.matchAll(/(Thunderbolt\s*\d|\d+(?:\.\d+)?\s*Gbps|\d+\s*Mbps|[12]\.[01])[^,\d]*(\d+)\s*개/g)].map(m => [/Thunderbolt\s*5/.test(m[1]) ? 80 : /Thunderbolt/.test(m[1]) ? 40 : /Gbps/.test(m[1]) ? parseFloat(m[1]) : 0.4, Number(m[2])]);
    return L.length ? cbSteps(L, [80, 40, 20, 10, 5, 0]) : null; };
  const cbM2 = v => { const L = [...String(v || '').matchAll(/(\d)\.0 x(\d)\s*(\d+)개/g)].map(m => [Number(m[2]) * 2 ** (Number(m[1]) - 3), Number(m[3])]); return L.length ? cbSteps(L, [16, 8, 4, 0]) : null; };
  // 히트파이프: 굵기를 다 알면 (개수, 단면적), 다 모르면 개수만. 일부만 알면 비교 안 함
  const cbPipe = vals => { const P = vals.map(v => { const d = [...String(v || '').matchAll(/(\d+)mm\s*(\d+)개/g)].map(m => [Number(m[1]), Number(m[2])]); if (d.length) return { k: 1, s: [d.reduce((n, x) => n + x[1], 0), d.reduce((n, x) => n + x[0] ** 2 * x[1], 0)] }; const m = String(v || '').match(/^(\d+)개/); return m ? { k: 0, s: [Number(m[1])] } : null; });
    const ks = new Set(P.filter(Boolean).map(x => x.k)); return P.map(x => (x && ks.size === 1 ? x.s : null)); };
  const cbPart = re => v => [...String(v || '').matchAll(re)].map(m => ({ k: m[1] || '', n: Number(m[2]), a: m.index, b: m.index + m[0].length }));
  const cbSlot = v => { const L = [...String(v || '').matchAll(/(\d)\.0\s*x16(?!\s*\(@)/gi)]; if (!L.length) return []; const m = L.reduce((x, y) => (Number(y[1]) > Number(x[1]) ? y : x)); return [{ k: '', n: Number(m[1]), a: m.index, b: m.index + m[0].length }]; };   // 그래픽카드 자리(x16으로 도는 슬롯) 중 가장 빠른 것
  const CB = { num: { f: cbNum }, cnt: { f: cbCnt }, usb: { f: cbUsb }, pipe: { all: cbPipe }, rank: h => ({ f: cbRank(h) }) };
  const CMP_ALL = { '보증 기간': { f: cbYear } };
  const CMP_BEST = {
    'CPU': { '코어 수': { f: cbNum, same: ['제조사'] }, '스레드 수': { f: cbNum, same: ['제조사'] }, '최대 클럭': { f: cbNum, same: ['제조사'] },
      'L3 캐시': { f: v => { const m = String(v).match(/(\d+)(?:\+(\d+))?\s*MB/); return m ? Number(m[1]) + Number(m[2] || 0) : null; }, same: ['제조사'] } },
    '메인보드': { '규격': null, '전원부 성능': { f: (v, get) => cbNum(get('전원부 총 전류')) }, 'PCB': CB.num, '방열판': CB.rank('전원부 방열판 등급'),
      '보조전원': { f: v => (String(v).match(/\d+/g) || []).reduce((n, x) => n + Number(x), 0) || null }, '램 용량': CB.num, '램 속도': CB.num, 'M.2': { f: cbM2 }, 'SATA': CB.cnt,
      'M.2 방열판 여부': { f: (v, get) => cbNum(get('M.2 방열판 슬롯 수')) }, 'M.2 이지 클립': { f: (v, get) => cbNum(get('이지 클립 슬롯 수')) }, 'PCIE 슬롯 이지 래치': { f: v => (/없음/.test(v) ? 0 : (String(v).match(/\d+/g) || []).length || null) },
      '팬헤더 수': CB.cnt, 'ARGB 헤더 수': CB.cnt, '12V RGB 헤더 수': { seg: cbPart(/()(\d+)개/g) }, 'PCIe 슬롯': { seg: cbSlot }, '전면 USB 헤더': CB.usb, '후면 USB-A': CB.usb, '후면 USB-C': CB.usb,
      '유선랜 속도': { f: v => { const g = [...String(v).matchAll(/([\d.]+)Gbps/g)].map(m => Number(m[1])); return g.length ? Math.max(...g) * 100 + g.reduce((a, b) => a + b, 0) : null; } },
      'WIFI 규격': { f: v => (/없음/.test(v) ? 0 : /7/.test(v) ? 4 : /6E/i.test(v) ? 3 : /6/.test(v) ? 2 : /5/.test(v) ? 1 : null) }, '블루투스 버전': CB.cnt, '사운드칩셋': CB.rank('사운드 등급') },
    'RAM': { '클럭': { f: cbNum, same: ['세대'] }, 'CL': { f: cbNum, min: true, same: ['세대', '클럭'] }, '클럭÷CL': { f: cbNum, same: ['세대'] } },
    '그래픽카드': { '전원부': { f: (v, get) => cbNum(get('전원부 총 전류')) }, '부스트 클럭': { f: cbNum, same: ['칩셋'] }, '기본 전력': { f: cbWatt, same: ['칩셋'] }, '최대 제한 전력': { f: cbWatt, same: ['칩셋'] }, '팬 개수': CB.num, '히트파이프': CB.pipe, '베이퍼챔버': CB.rank('베이퍼챔버 여부'), '상·중·하급기 여부': { f: cbRank('쿨링 등급'), same: ['칩셋'] },
      '출력 포트': { seg: cbPart(/(DP|HDMI|USB-C)\s*(\d+)/g) } },
    'SSD': { '용량': { f: v => { const m = String(v).match(/([\d.]+)\s*(TB|GB)/); return m ? Number(m[1]) * (m[2] === 'TB' ? 1000 : 1) : null; } }, '낸드 종류': { f: v => (v === 'TLC' ? 1 : v === 'QLC' ? 0 : null) }, '디램': { f: v => (v === '탑재' ? 1 : v === '미탑재' ? 0 : null) }, '순차 읽기': CB.num, '순차 쓰기': CB.num, '랜덤 4K 읽기': CB.num, '랜덤 4K 쓰기': CB.num,
      'SLC 캐싱': { f: v => (/,/.test(v) ? null : cbNum(v)), same: ['용량 급'] }, 'TBW': { f: cbNum, same: ['용량 급'] }, 'TB당 TBW': CB.num },
    '파워서플라이': { '정격 출력': CB.num, '규격': null, 'CPU 보조전원': { f: (v, get) => { const r = rankOf('CPU 보조전원 구성', get('CPU 보조전원 구성')), n = String(get('CPU 보조전원 구성')).match(/8핀 (\d)개/); return r < 0 ? null : r * 10 + (n ? Number(n[1]) : 0) + (get('보조전원 케이블') === '독립' ? 0.5 : 0); } } },
    '케이스': { '최대 지원 보드 규격': CB.rank('보드 규격 등급'), '기본 제공 팬': { f: (v, get) => cbNum(get('기본 팬 개수')) }, '공랭 쿨러 최대 높이': CB.cnt, '그래픽카드': CB.num, 'PCIe 슬롯': { f: v => cbNum((String(v).match(/^\d+/) || [])[0]) }, '파워서플라이': CB.num,
      '전면 USB': CB.usb, '전면 USB A타입': CB.cnt, '전면 USB C타입': CB.cnt,
      '드라이브 베이': { f: (v, get) => { const a = cbNum(get('2.5" 최대')), b = cbNum(get('3.5" 최대')); return a == null || b == null ? null : [a, b]; } } },
    'CPU쿨러': { '히트파이프': CB.pipe, '램 높이': { f: v => (/간섭 없음/.test(v) ? 999 : cbNum(v)) } },
    '시스템팬': { '최대 풍량': CB.num, '풍압': CB.num, '최대 소음': { f: cbNum, min: true } }
  };
  // ----- 부품 비교표 데이터 (스크립트 화면·이미지·공유 페이지 공용, 11/30) -----
  // 결과: [{ label, txt: [...], differ, best: Set(열 번호) }]
  // opts[i]: 견적에 담았던 옵션(램·SSD 용량 등). 있으면 그 옵션 가격으로, 없으면 모든 옵션 중 최저가로 비교
  function compareRows(items, onlyDiff, opts) {
    const wonF = p => Math.round(p).toLocaleString('ko-KR') + '원';
    const optOf = i => (opts && opts[i] && items[i].prices.some(p => p.opt === opts[i])) ? opts[i] : '';
    const minP = (it, i) => { const o = optOf(i); if (o) { const p = it.prices.find(x => x.opt === o); return p ? p.price : null; } const ps = it.prices.map(p => p.price).filter(p => p !== null); return ps.length ? Math.min(...ps) : null; };
    const allOf = (it, h) => { const s = (it.allSpecs || it.specs).find(([k]) => k === h); return s ? s[1] : ''; };
    const out = [];
    const row = (label, vals, best, fmt) => {
      const txt = vals.map((v, i) => (fmt ? fmt(v, i) : v == null || v === '' ? '-' : String(v)));
      const differ = new Set(txt).size > 1;
      if (onlyDiff && !differ) return;
      const bestIdx = new Set();
      if (best && differ) {
        const sc = vals.map(best.score);
        if (sc.some(Array.isArray)) {
          const vs = sc.filter(Array.isArray), top = x => vs.every(y => y.every((n, k) => x[k] >= n));
          if (vs.length > 1 && !vs.every(top)) sc.forEach((x, i) => { if (Array.isArray(x) && top(x)) bestIdx.add(i); });
        } else {
          const nums = sc.filter(x => x != null && x >= 0), tgt = best.dir === 'min' ? Math.min(...nums) : Math.max(...nums);
          if (nums.length > 1 && (nums.some(x => x !== tgt) || (!best.strict && nums.length < sc.length))) sc.forEach((x, i) => { if (x === tgt) bestIdx.add(i); });
        }
      }
      out.push({ label, txt, differ, best: bestIdx });
    };
    row('최저가', items.map(minP), { dir: 'min', score: v => (v == null ? null : Number(v)) }, (p, i) => (p == null ? '가격 없음' : wonF(p) + (optOf(i) ? ` (${optOf(i)})` : items[i].prices.length > 1 ? '~' : '')));
    if (items[0].cat !== '케이스') { row('성능 점수', items.map(it => it.perf), { dir: 'max', score: v => (v == null || v === '' ? null : parseFloat(v)) }); row('추천 점수', items.map(it => it.rec), { dir: 'max', score: v => (v == null || v === '' ? null : parseFloat(v)) }); }
    // 1.2.2: 이슈·가점·감점은 항목 단위로 비교 — 모든 제품에 같은 항목(예: '1차 콘덴서 대만제', 8핀 케이블 2개(Y자·독립 무관))은 강조하지 않고, 다른 항목만 parts[i][j].u로 표시
    // 스펙 줄 (12/26: 가점·감점에서 뺄 문구를 정하려고 먼저 만듦). 쿨러는 상세 스펙 표에 보증 기간이 없어 비교표에만 붙임
    const pairs = items.map(it => { const ps = specPairsBody(it, {}, true); if (it.cat === 'CPU쿨러' && !ps.some(([k]) => k === '보증 기간')) ps.push(['보증 기간', it.warranty || '-']); return ps; });
    const rel = items.length > 1 ? CMP_REL[items[0].cat] || [] : [];
    // 그 제품의 스펙 줄에 값이 있을 때만 뺌 (빈칸이면 문구를 남겨 정보가 사라지지 않게)
    const isRel = (t, i) => rel.some(([re, key]) => re.test(t) && pairs[i].some(([k, v]) => k === key && v && v !== '-'));
    const listRow = (label, vals) => {
      let hid = false;
      const split = (v, i) => String(v || '').split(/,\s*(?![^()]*\))/).map(t => t.trim()).filter(t => t && !/^(없음|-)$/.test(t)).filter(t => { if (label === '이슈' || !isRel(t, i)) return true; hid = true; return false; });
      const norm = t => t.replace(/\s+/g, '').replace(/Y자|독립/g, '').toLowerCase();
      const lists = vals.map(split), sets = lists.map(l => new Set(l.map(norm)));
      const parts = lists.map(l => l.map(t => ({ t, u: items.length > 1 && !sets.every(st => st.has(norm(t))) })));
      const differ = parts.some(p => p.some(x => x.u)) || new Set(sets.map(st => st.size)).size > 1;
      if (onlyDiff && !differ) return;
      if (hid && lists.every(l => !l.length)) return;   // 뺀 뒤 모두 비면 줄을 숨김
      out.push({ label, txt: lists.map(l => l.length ? l.join(', ') : hid ? '-' : '없음'), differ, best: new Set(), parts, list: true });
    };
    listRow('이슈', items.map(it => it.issue)); listRow('가점 요소', items.map(it => it.plus)); listRow('감점 요소', items.map(it => it.minus));
    // 스펙 줄: 상세 스펙 '전체 항목'과 같은 정리본 (검색용으로만 만든 중복 항목은 빼고, 합친 칸은 나눈 항목으로, 1.1.21~)
    //   최고값 표시는 원래 값으로 계산 (정리본은 '8레이어'처럼 단위가 붙음)
    const heads = [];
    pairs.forEach(ps => { let at = 0; ps.forEach(([h]) => { if (!h) return; const k = heads.indexOf(h); if (k < 0) heads.splice(at++, 0, h); else at = k + 1; }); });
    heads.forEach(h => {
      const meta = FIELD_META[h], vals = pairs.map(ps => { const x = ps.find(([k]) => k === h); return x && x[1] !== '-' ? x[1] : ''; });
      const raw = items.map(it => allOf(it, h));
      // 1.2.2: AS 기간(길수록)·12V-2x6 케이블(출력 W 클수록)도 가장 좋은 값 초록
      const extra = { 'AS 기간': v => { const t = String(v || ''), y = t.match(/(\d+(?:\.\d+)?)\s*년/), m = t.match(/(\d+)\s*개월/); return y ? Number(y[1]) : m ? Number(m[1]) / 12 : null; },
        '모듈러 여부': v => { const t = String(v || ''); return /풀/.test(t) ? 2 : /세미/.test(t) ? 1 : /일체|일반|논모듈러/.test(t) ? 0 : null; },   // 일반(일체형) < 세미 < 풀
        '80PLUS 인증': v => { const r = rankOf('80PLUS 등급', String(v || '').replace(/\s/g, '')); return r >= 0 ? r : null; },   // 12/25
        'MOLEX 커넥터': v => { const m = String(v || '').match(/(\d+)/); return m ? Number(m[1]) : /없음|X/i.test(String(v)) ? 0 : null; },   // 12/24: 커넥터 수는 많을수록
        'PCIe 8핀 케이블': v => { const t = String(v || ''), sum = re => [...t.matchAll(re)].reduce((n, m) => n + Number(m[1]), 0), a = sum(/독립\s*(\d+)\s*개/g), y = sum(/Y자\s*(\d+)\s*개/g) + (/12V-2x6\(파워측\)/.test(t) ? 1 : 0); return a + y ? a + y + a / 100 : null; },
        'SATA 전원 커넥터': v => { const m = String(v || '').match(/(\d+)/); return m ? Number(m[1]) : null; },
        '12V-2x6 케이블': v => { const t = String(v || ''); if (/없음|별매/.test(t)) return 0; const w = t.match(/(\d+)\s*W/i), n = Math.max(1, ...[...t.matchAll(/(\d+)\s*개/g)].map(m => Number(m[1]))); return w ? Number(w[1]) + n / 100 : null; } }[h];   // 12/26: 출력이 같으면 개수로
      const rule = h in CMP_ALL ? CMP_ALL[h] : (CMP_BEST[items[0].cat] || {})[h];
      if (rule && rule.seg) {
        const P = vals.map(v => rule.seg(v)), top = {};
        P.forEach(l => l.forEach(x => { top[x.k] = Math.max(top[x.k] || 0, x.n); }));
        const known = P.filter(l => l.length), worse = k => known.some(l => ((l.find(x => x.k === k) || {}).n || 0) < top[k]);   // 모두 같으면 안 칠함
        row(h, vals, null);
        if (out.length && out[out.length - 1].label === h) out[out.length - 1].seg = P.map(l => l.filter(x => x.n > 0 && x.n === top[x.k] && worse(x.k)).map(x => [x.a, x.b]));
        return;
      }
      if (rule !== undefined) {   // 12/26: 조건(같은 칩셋 등)이 안 맞거나 우열이 없는 줄(null)은 초록 없이
        const same = rule && (rule.same || []).every(k => { const x = items.map(it => String(allOf(it, k) || '').trim()); return x[0] && x.every(y => y === x[0]); });
        const sc = same ? (rule.all ? rule.all(vals) : vals.map((v, i) => (v === '' && !rule.empty ? null : rule.f(v, k => allOf(items[i], k))))) : null;
        row(h, vals, sc ? { dir: rule.min ? 'min' : 'max', score: (v, i) => sc[i], strict: true } : null); return;
      }
      row(h, vals, meta && meta.type === 'rank' ? { dir: 'max', score: (v, i) => rankOf(h, raw[i]) } : extra ? { dir: 'max', score: (v, i) => { const x = extra(v); return x != null ? x : extra(raw[i]); } } : null);
      if (/^(유통사|Cybenetics 리포트)$/.test(h) && out.length && out[out.length - 1].label === h) out[out.length - 1].differ = false;   // 1.2.2: 제품마다 당연히 다른 항목은 강조 안 함
    });
    return out;
  }
  // ----- 부품 짧은 ID (링크 공유용): '분류|제품명'의 FNV-1a 해시 → base62 6글자 -----
  function partId(key) {
    let h = 0x811c9dc5, h2 = 0x01000193;
    for (const ch of String(key)) { const c = ch.codePointAt(0); h = Math.imul(h ^ c, 0x01000193) >>> 0; h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0; }
    const A = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let n = (h % 916132832) * 1, s = '';   // 62^5 ≈ 9.16억 → 앞 5글자 + h2로 1글자
    for (let i = 0; i < 5; i++) { s = A[n % 62] + s; n = Math.floor(n / 62); }
    return s + A[h2 % 62];
  }
  // ── 동급 대체 부품 (12/26) ── 값이 크게 튄 제품이면 대신 쓸 수 있는 더 싼 제품을 돌려줌, 아니면 null
  //   (기준을 바꾸면 화면의 openAltHelp 설명도 같이 고칠 것)
  //   SSD: 같은 용량, 인터페이스·낸드·디램이 같거나 위(3.0 디램 탑재는 4.0 이상과), 순차 쓰기가 절반 이상(모르면 안 따짐), 원래 제품에 없던 감점이 있는 제품은 뺌 → 가장 싼 것보다 50% 이상 비쌀 때
  //   그래픽카드: 같은 칩셋·용량·화이트 여부, 급이 같거나 위, 수랭 제외 → 두 번째로 싼 것보다 30% 이상 비쌀 때 (하나만 유독 싼 값에 맞추지 않으려고)
  const GA_MIN = 30000, GA_TIER = ['최하급기', '하급기', '중하급기', '중급기', '중상급기', '상급기', '최상급기'];
  const gaCache = new WeakMap();
  const gaTags = t => String(t || '').split(',').map(x => x.trim()).filter(x => x && x !== '없음');
  function gaInfo(it) {
    let g = gaCache.get(it); if (g) return g;
    const s = Object.fromEntries(specPairsFor(it, {}, true)), minus = gaTags(it.minus), all = `${it.minus || ''} ${it.issue || ''}`;
    g = { perf: Number(it.perf) || 0, rec: Number(it.rec) || 0, minus };
    if (it.cat === 'SSD') {
      const f = /PCIe (\d)/.exec(s['인터페이스'] || ''), m = String((it.prices[0] || {}).opt || s['용량'] || '').match(/([\d.]+)\s*(TB|GB)/), gb = m ? (m[2] === 'TB' ? m[1] * 1000 : Number(m[1])) : 0;
      Object.assign(g, { cap: !gb ? '' : gb <= 140 ? 128 : gb <= 280 ? 256 : gb <= 520 ? 512 : Math.round(gb / 1000) * 1000, gen: f ? Number(f[1]) : 2, tlc: s['낸드 종류'] === 'TLC' ? 1 : 0, dram: f && s['디램'] !== '미탑재' ? 1 : 0,
        w: Number((String(s['순차 쓰기'] || '').replace(/,/g, '').match(/[\d.]+/) || [0])[0]), bulk: /벌크|병행/.test(it.name), small: /2230|2242/.test(it.name), bad: /급사|환불|재생낸드|상세스펙 불명/.test(all) });
    } else if (it.cat === '그래픽카드') {
      Object.assign(g, { chip: String(s['칩셋'] || '').replace(/\s*\d+GB$/, ''), vram: (it.name.match(/(\d+)GB/g) || []).pop() || '', white: /화이트/.test(s['색상'] || '') && !/블랙/.test(s['색상'] || ''),
        tier: GA_TIER.indexOf(String(s['상·중·하급기 여부'] || '').replace(/\(.*\)/, '').trim()), aio: /워터포스|수랭|LIQUID|리퀴드|하이드로/i.test(it.name) });
    }
    gaCache.set(it, g); return g;
  }
  //   any: 튀지 않았어도 더 싼 동급이 있으면 돌려줌 (hot: 튄 것인지)
  function gradeAlt(items, it, opt, price, any) {
    if (!it || !(price > 0) || (it.cat !== 'SSD' && it.cat !== '그래픽카드')) return null;
    const ssd = it.cat === 'SSD', a = gaInfo(it), out = [];
    if (ssd ? !a.cap : !a.chip) return null;
    const known = t => a.minus.includes(t) || (/^중국산 (낸드|컨트롤러)$/.test(t) && a.minus.includes('중국산 컨트롤러·낸드'));
    for (const x of items) {
      if (x === it || x.cat !== it.cat || !(x.prices || []).length) continue;
      const p = x.prices.filter(q => q.price > 0).sort((m, n) => m.price - n.price)[0]; if (!p || p.price >= price) continue;
      const b = gaInfo(x); if (!ssd && b.rec < a.rec - 2) continue;   // SSD는 스펙(인터페이스·낸드·디램·성능)과 '없던 감점'으로만 정함 (사용자 결정)
      if (ssd ? b.cap !== a.cap || (b.bulk && !a.bulk) || b.small !== a.small || b.gen < (a.gen === 3 && a.dram ? 4 : a.gen) || b.tlc < a.tlc || b.dram < a.dram || b.perf < a.perf - 0.301 || (a.w && b.w && b.w < a.w * 0.5) || b.bad || !b.minus.every(known)
        : b.chip !== a.chip || b.vram !== a.vram || b.white !== a.white || b.aio || b.tier < a.tier || b.perf < a.perf - 0.101) continue;
      out.push({ it: x, opt: p.opt || '', price: p.price });
    }
    out.sort((m, n) => m.price - n.price);
    const r = out[ssd ? 0 : 1];
    if (!r) return null;
    r.hot = price >= r.price * (ssd ? 1.5 : 1.3) && price - r.price >= GA_MIN;
    return r.hot || any ? r : null;
  }
  return { GAME_W, ramAdj, perfOf, gradeAlt, mainGpu, mainSsd, gpuSlots, gpuTag, explainItems, buildVerdict, VERDICT, REC_GUIDE, recGuideOf, fanCount, fanUnits, fanBundles, fanUni, fanSize, caseFanSlots, caseFanPlaces, caseFanLayout, fanModes, fanPosSplit, radInfo, radFanPlan, radSwapOk, radSwapOf, fanLineCount, FAN_POS, compareRows, partId, specPairsFor, ramCapText, ramOptText, SPEC_KEYS, BIOS_MARK, SHEET_ID, SUMMARY_TAB, PARTS, GPU_CHIP_ORDER, gpuChipRank, pkgSticks, sticksFor, FIELD_META, rankOf, ramCapView, coolerSocketOk, m2Heatsinks, laneClass, chipRank, LANE_ORDER, askSpec, averageScores, checkBuild, accSearch, accFromText, psuCalc, caseKeepOf, psuTier, psuWatt, gpuPsuRec, PSU_W, mbForm, isPkg, ramPack, PKG_STICKS, cpuSocket, radFits, psuEps, psuPcie, fetchAll, buildDb, search, parseCsv, num, matchText, matchLine, parseLine, looksLikePart, wordsToText };
})();

// ===== 화면 =====
(function () {
  'use strict';
  const CACHE_KEY = 'pcc_cache_v1', PARTIAL_KEY = 'pcc_partial_v1', BUILD_KEY = 'pcc_build_v1';
  const FAB_KEY = 'pcc_show_fab', KEY_KEY = 'pcc_shortcut', FABSTYLE_KEY = 'pcc_fab_style';
  // 1.2.0: 사이트별 끄기 — ① 이 사이트 전체(시작할 때 바로 멈춤, 위쪽 처리) ② 이 페이지에서만(주소의 경로+쿼리 일치, # 뒤는 무시 → 화면 버튼만 숨김)
  const OFF_SITES = 'pcc_off_sites', OFF_PAGES = 'pcc_off_pages';
  const pageKey = () => location.hostname + location.pathname + location.search;
  const pageOff = () => !__pccSiteRun && (GM_getValue(OFF_PAGES, []) || []).includes(pageKey());
  const setList = (k, f) => GM_setValue(k, f(GM_getValue(k, []) || []));
  function siteOffRow(row, closeSettings) {
    const list = el('div', { class: 'offlist' });
    const draw = () => {
      const sites = GM_getValue(OFF_SITES, []) || [], pages = GM_getValue(OFF_PAGES, []) || [];
      list.replaceChildren(...(sites.length || pages.length ? [
        ...sites.map(h => el('div', { class: 'offitem' }, el('span', { text: h + ' (사이트 전체)' }), el('button', { class: 'x', text: '×', title: '다시 켜기', onclick: () => { setList(OFF_SITES, l => l.filter(x => x !== h)); draw(); showToast(h + '에서 다시 켭니다. 그 사이트를 새로 고치면 적용됩니다.', 2500); } }))),
        ...pages.map(k => el('div', { class: 'offitem' }, el('span', { text: k + ' (이 페이지만)' }), el('button', { class: 'x', text: '×', title: '다시 켜기', onclick: () => { setList(OFF_PAGES, l => l.filter(x => x !== k)); draw(); applyFab(); } })))
      ] : [el('div', { class: 'hint', text: '끈 사이트가 없습니다.' })]));
    };
    draw();
    const offSite = () => { if (!confirm(location.hostname + ' 사이트 전체에서 계산기를 끌까요?\n버튼·단축키가 모두 멈추고, 스크립트 관리자 메뉴나 다른 사이트의 설정에서 다시 켤 수 있습니다.')) return;
      setList(OFF_SITES, l => [...new Set([...l, location.hostname])]); closeSettings(); closePanel && closePanel(); host._pccOff = true; host.remove(); };
    const offPage = () => { setList(OFF_PAGES, l => [...new Set([...l, pageKey()])]); draw(); applyFab(); showToast('이 페이지에서 화면 버튼을 숨겼습니다. 단축키로는 열 수 있습니다.', 2500); };
    return row('사이트별 끄기',
      el('div', { class: 'btnrow' }, el('button', { class: 'btn ghost sm', text: '이 사이트에서 끄기', onclick: offSite }), el('button', { class: 'btn ghost sm', text: '이 페이지에서만 끄기', onclick: offPage })),
      el('div', { class: 'hint', text: "'이 사이트에서 끄기'는 그 사이트 전체에서 버튼·단축키를 모두 멈춥니다. '이 페이지에서만 끄기'는 지금 주소에서만 화면 버튼을 숨깁니다." }),
      list);
  }
  const CACHE_HOURS = 6;
  const CATS = ['전체', 'CPU', '메인보드', 'RAM', '그래픽카드', 'SSD', '파워서플라이', '케이스', 'CPU쿨러', '시스템팬'];
  const CAT_ORDER = CATS.slice(1);

  const fetchText = (url, timeout = 30000) => new Promise((resolve, reject) => {
    GM_xmlhttpRequest({
      method: 'GET', url, timeout,
      onload: r => (r.status >= 200 && r.status < 300) ? resolve(r.responseText) : reject(new Error('HTTP ' + r.status)),
      onerror: () => reject(new Error('네트워크 오류')),
      ontimeout: () => reject(new Error('시간 초과'))
    });
  });

  let db = null;
  const state = { mode: 'build', cat: '전체', query: '', selected: null, loading: false, error: '', progress: '' };
  // 견적: rows = [{ key, cat, opt, count, ramMode, line, cands:[key...] }], misses = [line...]
  let build = GM_getValue(BUILD_KEY, null) || { text: '', rows: [], misses: [], sale: '', discount: '' };
  const saveBuild = () => GM_setValue(BUILD_KEY, build);
  const keyOf = it => it.cat + '|' + it.name;
  let byKey = new Map();

  // 데이터 받기: ① GitHub에 올라간 파일(빠름, 버전이 바뀔 때만 받음) → ② 실패하면 구글 시트에서 직접(느림)
  const DATA_BASE = 'https://pc-cal.github.io/PC-PARTS-DATA/';
  const CHECK_MIN = 10;   // 버전 확인 간격(분): 이 시간 안에 다시 열면 확인 없이 바로 씀
  // 스크립트 새 버전 확인 (12/5): GitHub가 스크립트의 @version을 읽어 script/latest.json으로 만들어 둠 → 지금 버전보다 높으면 알림 띠
  const UPDATE_URL = 'https://greasyfork.org/ko/scripts/607272';
  const curScriptVer = () => (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '';
  const verCmp = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
  async function checkScriptUpdate() {
    try {
      const j = JSON.parse(await fetchText(DATA_BASE + 'script/latest.json?t=' + Date.now()));
      const v = __pccSiteRun && /베타/.test(GM_info.script.name || '') ? j && j.beta : j && j.version;
      if (/^\d+(\.\d+)+$/.test(v || '') && v !== state.latestScript) { state.latestScript = v; renderNotice(); }
    } catch (e) { /* 확인 실패는 조용히 넘어감 */ }
  }
  async function fromGitHub(cache, force) {
    const v = JSON.parse(await fetchText(DATA_BASE + 'version.json?t=' + Date.now()));
    if (!v || !v.version) throw new Error('버전 정보 없음');
    const tag = v.hash || v.version;   // 데이터 내용이 바뀌면 hash가 바뀜 (버전을 안 올린 수정도 반영)
    if (!force && cache && cache.src === 'gh' && cache.ver === tag) return { same: true, ver: tag };
    state.progress = '새 데이터 받는 중…'; render();
    const d = JSON.parse(await fetchBig(DATA_BASE + 'data.json?v=' + encodeURIComponent(tag)));
    if (!d || !d.tabs || !d.tabs[PCC.SUMMARY_TAB]) throw new Error('데이터 파일 형식 오류');
    return { ts: Date.now(), raw: d.tabs, ver: tag, src: 'gh', checked: Date.now() };
  }
  // 큰 파일(data.json 약 2MB): 제한 시간 90초, 최대 3번 시도, 확장 요청이 실패하면 페이지 fetch로도 시도
  async function fetchBig(url) {
    let last;
    for (let i = 0; i < 3; i++) {
      try { return await fetchText(url, 90000); } catch (e) { last = e; }
      try { const r = await fetch(url, { cache: 'no-store' }); if (r.ok) return await r.text(); last = new Error('HTTP ' + r.status); } catch (e) { last = e; }
      if (i < 2) { state.progress = `새 데이터 받는 중… (다시 시도 ${i + 1}/2)`; render(); await new Promise(r => setTimeout(r, 3000 * (i + 1))); }
    }
    throw last;
  }
  async function fromGoogle() {
    const partial = GM_getValue(PARTIAL_KEY, null);
    const prev = partial && (Date.now() - partial.ts) < 3600 * 1000 ? partial.raw : {};
    const raw = await PCC.fetchAll(fetchText, {
      prev,
      onProgress: (done, total, name) => { state.progress = `구글 시트에서 받는 중… (${done}/${total}) ${name}`; render(); },
      onWait: sec => { state.progress = `구글이 요청을 잠시 제한해서 ${sec}초 후 다시 시도합니다…`; render(); }
    });
    GM_setValue(PARTIAL_KEY, null);
    return { ts: Date.now(), raw, src: 'google', checked: Date.now() };
  }
  // 지금 데이터의 다나와 가격 갱신 뒤 지난 시간(시간). 모르면 0
  function priceAgeH() {
    const m = db && String(db.rules.priceDate || '').match(/(\d{4})년\s*(\d+)월\s*(\d+)일\s*(?:(\d{1,2}):(\d{2}))?/);
    return m ? Math.floor((Date.now() - new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0))) / 3600000) : 0;
  }
  async function loadData(force, auto) {
    if (!auto) { state.ghRetry = 0; clearTimeout(state.retryTimer); }
    state.error = ''; state.progress = '';
    if (force && !auto) { const c = imgs || GM_getValue(IMGS_KEY, null); imgs = c ? { ...c, ts: 0 } : null; imgsFail = 0; }   // '새로고침'이면 사진 목록도 다시 받음
    let cache = GM_getValue(CACHE_KEY, null);
    // 저장된 데이터가 있으면 먼저 그것으로 화면을 띄우고, 뒤에서 새 버전만 확인
    if (cache && cache.raw && !db) { try { setDb(PCC.buildDb(cache.raw), cache.ts); } catch (e) { cache = null; } }
    if (!force && cache && db && cache.checked && Date.now() - cache.checked < CHECK_MIN * 60000) { render(); return; }
    state.loading = !db; state.fetching = true; render();
    checkScriptUpdate();
    try {
      let next = null;
      try {
        const r = await fromGitHub(cache, force);
        if (r.same) { cache.checked = Date.now(); GM_setValue(CACHE_KEY, cache); }
        else next = r;
      } catch (ghErr) {
        // GitHub를 못 쓰면: 저장된 데이터가 있으면 오래됐어도 그대로 보여 주고 안내 (구글로 넘어가면 요청 제한에 걸리기 쉬움)
        // 구글 시트에서 직접 받는 건 저장된 데이터가 전혀 없을 때만
        if (cache && cache.raw && db) {
          // 휴대폰 등에서 받기가 실패하면 저장된 데이터를 그대로 쓰면서 뒤에서 조용히 다시 받음 (30초 → 2분 → 5분)
          // 그동안은 경고를 띄우지 않고, 끝내 못 받았을 때 저장된 데이터의 가격이 24시간 넘게 지났을 때만 안내
          const wait = [30, 120, 300][state.ghRetry || 0];
          if (wait) {
            state.ghRetry = (state.ghRetry || 0) + 1; state.retrying = true;
            clearTimeout(state.retryTimer);
            state.retryTimer = setTimeout(() => { if (!state.loading && state.fetching !== true) loadData(true, true); }, wait * 1000);
          } else {
            state.retrying = false; state.ghRetry = 0;
            if (priceAgeH() >= 24) state.error = '최신 데이터를 받지 못해 저장된 이전 데이터를 표시하고 있습니다. 잠시 뒤 "새로고침"을 눌러 주세요.';
          }
        } else next = await fromGoogle();
      }
      if (next) { cache = next; GM_setValue(CACHE_KEY, cache); setDb(PCC.buildDb(cache.raw), cache.ts); }
      if (next || (cache && cache.checked && Date.now() - cache.checked < 60000)) { state.retrying = false; state.ghRetry = 0; clearTimeout(state.retryTimer); }
    } catch (e) {
      if (e.partial) GM_setValue(PARTIAL_KEY, { ts: Date.now(), raw: e.partial });
      state.error = /429/.test(e.message)
        ? '구글이 요청을 일시적으로 제한하고 있습니다. 몇 분 뒤에 "새로고침"을 눌러 주세요. 받은 부분은 저장해 두었다가 이어서 받습니다.'
        : '데이터를 불러오지 못했습니다: ' + e.message;
      if (db) state.error += ' (저장된 이전 데이터를 표시합니다)';
    }
    state.loading = false; state.fetching = false; state.progress = ''; render();
  }
  let accMap = new Map();   // 액세서리 이름 → 시트 제품
  function setDb(d, ts) { db = d; db.loadedAt = ts; byKey = new Map(db.items.map(it => [keyOf(it), it])); accMap = new Map((db.accs || []).map(a => [a.name, a])); if (state.selected) state.selected = byKey.get(keyOf(state.selected)) || null; try { if (recheckBuild(build)) saveBuild(); } catch (e) {} if (!panel.hidden) setTimeout(() => showNotes(true), 0); }

  // 웹 버전을 오래 켜 둔 경우 (12/27): 다른 탭·앱에 갔다 돌아오면 새 스크립트 버전(안내 띠)과 새 가격(자동 반영)을 확인. 켜 둔 채로는 30분마다
  //   확인 간격은 CHECK_MIN(10분). 가격은 글을 입력하는 중이거나 창(내보내기 등)이 열려 있으면 끝난 뒤에 바꿈
  let backAt = Date.now(), backBusy = false, lastTouch = Date.now(), lastKeyAt = 0;
  const backTyping = () => { const a = root.activeElement; return !!root.querySelector('.notes-modal') || (!!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !/^(checkbox|radio)$/.test(a.type) && Date.now() - lastKeyAt < 15000); };
  async function backCheck(withData) {
    if (backBusy || !db || state.loading || state.fetching || Date.now() - backAt < CHECK_MIN * 60000) return;
    backAt = Date.now(); checkScriptUpdate();
    if (!withData) return;
    backBusy = true;
    try {
      const v = JSON.parse(await fetchText(DATA_BASE + 'version.json?t=' + Date.now())), tag = v && (v.hash || v.version);
      let c = GM_getValue(CACHE_KEY, null);
      if (!tag || (c && c.ver === tag && c.ts === db.loadedAt)) { if (tag) { c.checked = Date.now(); GM_setValue(CACHE_KEY, c); } return; }
      if (!c || c.ver !== tag) {   // 다른 탭이 이미 받아 둔 것이면 그대로 씀
        const d = JSON.parse(await fetchText(DATA_BASE + 'data.json?v=' + encodeURIComponent(tag), 90000));
        if (!d || !d.tabs || !d.tabs[PCC.SUMMARY_TAB]) return;
        c = { ts: Date.now(), raw: d.tabs, ver: tag, src: 'gh', checked: Date.now() };
      }
      const nd = PCC.buildDb(c.raw);
      while (backTyping()) await new Promise(ok => setTimeout(ok, 2000));
      if (state.loading || state.fetching) return;   // 그사이 위쪽 '새로고침'을 누름
      const was = db.rules.priceDate;
      GM_setValue(CACHE_KEY, c); for (const k in trends) delete trends[k];
      setDb(nd, c.ts); state.error = ''; render();
      const t = String(db.rules.priceDate || '').match(/(\d+)월\s*(\d+)일\s*(\d{1,2}:\d{2})?/);
      showToast(db.rules.priceDate !== was && t ? `새 가격을 받았습니다 (${t[1]}/${t[2]}${t[3] ? ' ' + t[3] : ''} 기준)` : '부품 데이터를 새로 받았습니다', 4000);
    } catch (e) { /* 실패하면 다음에 돌아왔을 때 다시 */ } finally { backBusy = false; }
  }
  function watchBack() {
    const on = () => { if (document.visibilityState === 'visible') backCheck(true); };
    document.addEventListener('visibilitychange', on); window.addEventListener('focus', on); window.addEventListener('pageshow', on);
    for (const e of ['pointerdown', 'keydown', 'input', 'wheel']) window.addEventListener(e, () => { lastTouch = Date.now(); if (e === 'keydown' || e === 'input') lastKeyAt = lastTouch; }, { capture: true, passive: true });
    setInterval(() => { if (document.visibilityState === 'visible') backCheck(Date.now() - lastTouch > 5 * 60000); }, 30 * 60000);   // 보고 있는 중이면 버전만, 5분 넘게 안 만졌으면 가격도
  }

  // ----- 데이터 패치노트 -----
  // 처음 열 때 마지막으로 본 버전 이후 기록만 한 번 띄우고, 다음 판올림 전까지는 다시 안 띄움. '패치노트' 버튼으로 전체 보기
  const NOTES_SEEN_KEY = 'pcc_notes_seen_v1';
  const verKey = v => { const m = String(v).match(/v(\d{8})-(\d+)/); return m ? Number(m[1]) * 1000 + Number(m[2]) : 0; };
  function showNotes(onlyNew) {
    if (!db) return;
    const notes = (db.notes || []).filter(n => n.text);   // 내용이 빈 줄은 건너뜀
    if (onlyNew) {
      if (!notes.length || root.querySelector('.notes-modal')) return;
      const latest = Math.max(...notes.map(n => verKey(n.ver)));
      const seen = verKey(GM_getValue(NOTES_SEEN_KEY, ''));
      if (latest <= seen) return;
      // 처음 쓰는 사람은 가장 최근 버전만, 그 뒤로는 마지막으로 본 버전 이후 전부
      const show = seen ? notes.filter(n => verKey(n.ver) > seen) : notes.filter(n => verKey(n.ver) === latest);
      GM_setValue(NOTES_SEEN_KEY, notes.find(n => verKey(n.ver) === latest).ver);
      openNotesModal(show, '데이터가 업데이트되었습니다');
    } else {
      openNotesModal(notes, '패치노트');   // 데이터 탭(기본, 맨 앞) + 스크립트 탭
    }
  }
  // 데이터 패치노트 탭 (시트) 링크
  const NOTES_SHEET_URL = 'https://docs.google.com/spreadsheets/d/' + PCC.SHEET_ID + '/htmlview?gid=1908038046';   // 보기 전용 (편집 권한 요청 버튼 안 뜸)
  // 스크립트 패치노트: 1.0 배포부터 기록 (판올림할 때 맨 위에 ['버전', '추가|수정|삭제', '내용'] 추가)
  const SCRIPT_NOTES = [
    ['1.8.5.1', '추가', "'+ 액세서리 추가'에서 시트에 있는 액세서리(리안리 스트리머·유니버설 스크린, ARGB 연장 케이블 등 29종)를 검색해 담기. 다나와 최저가가 자동으로 들어가고 색상·컨트롤러 포함 여부도 고를 수 있음. 목록에 없는 것은 전처럼 이름과 가격을 직접 적음"],
    ['1.8.5.1', '추가', "사양 글에 적힌 스트리머·유니버설 스크린·ARGB 연장 케이블을 찾아 액세서리 칸에 담음"],
    ['1.8.5.1', '추가', "담은 케이블이 그래픽카드·메인보드·파워 단자와 맞지 않거나 개수가 다르면 호환성 확인에 안내"],
    ['1.8.5.1', '개선', "메인보드 색상 조건을 '기판', '방열판', '은색', 'PCB 색'으로도 찾을 수 있음"],
    ['1.8.5', '추가', "부품 검색의 '칩셋 이상·이하' 조건에 B840·X670·X670E 추가. AM5 순서는 A620 < B840 < B650 < B650E·B850 < X670 < X870 < X670E < X870E"],
    ['1.8.4', '변경', "견적의 램 성능 점수에 총 용량을 반영. 32GB를 기준으로 24GB는 -0.5, 16GB는 -1, 16GB 미만은 -3, 48GB 이상은 +0.3이고 이유를 점수 옆에 표시. 평균 성능에도 반영되며 추천 점수와 부품 검색·비교의 점수는 그대로"],
    ['1.8.4', '추가', "라이젠 8000번대에 그래픽카드를 담으면 'CPU 때문에 그래픽카드가 PCIe 4.0 x8(8500G는 x4)로 작동' 안내"],
    ['1.8.4', '추가', "램을 1개만 담은 견적에 싱글 채널 안내"],
    ['1.8.3', '수정', "휴대폰에서 품절된 램의 용량 선택 칸이 글자가 길면 화면 밖으로 넘치던 문제"],
    ['1.8.2', '추가', "같은 용량의 램이 두 가지 구성(예: 64GB = 32GB×2, 16GB×4)으로 함께 팔릴 때 가격을 구성별로 따로 표시. 4개 구성이 더 싸도 2개 구성 자리에 그 가격이 나오지 않음"],
    ['1.8.2', '수정', "부품 검색의 '레인 공유 분류' 조건에서 M.2와 USB4가 대역폭을 나눠 쓰는 메인보드 등 24종(X870·X870E 위주)이 '없음'으로 나오거나 분류 일부가 빠지던 문제"],
    ['1.8.2', '수정', "제품 이름에 든 X숫자를 개수로 세던 문제. 'FLARE X5' 램이 5개, INNO3D 'TWIN X2'·'X3' 그래픽카드가 2~3장으로 잡히던 것을 1개로 바로잡음"],
    ['1.8.2', '수정', "작년에 품절된 제품의 마지막 가격 날짜가 길어져 휴대폰 화면을 넘치던 문제. '26년 7/15'처럼 짧게 표시"],
    ['1.8.1', '추가', "수랭 쿨러의 라디에이터 팬을 견적에 담은 시스템팬으로 교체한 구성을 계산. 떼어 낸 기본 팬을 케이스에 쓰는 것도 선택 가능하며, 두께·팬 자리·팬 헤더·전력에 모두 반영. 쿨러 성능 점수는 기본 팬 기준 그대로"],
    ['1.8.1', '추가', "품절된 램 용량에 마지막으로 팔린 가격과 날짜를 표시. 보여 주기만 하고 합계에는 넣지 않음"],
    ['1.8.1', '수정', "PCIe 슬롯을 쓰면 SATA 포트가 꺼지는 메인보드(B850 EAGLE ICE)가 '저장장치끼리 공유'로 분류되던 문제. 'SATA와 서브 슬롯 공유'로 바로잡음"],
    ['1.8.1', '수정', "부품 비교에서 시스템팬의 '낮은 풍압' 감점도 '높은 풍압'처럼 풍압 줄의 값으로 비교"],
    ['1.8.0', '추가', "설정의 '성능 점수 계산'에 '게임 성능 비중' 추가. 그래픽카드와 CPU에 비중을 크게 두고 계산하며, 켜면 위쪽 이름이 '전투력 계산기'로 바뀜. 기본은 지금처럼 '부품 평균'"],
    ['1.8.0', '추가', "램 용량을 구성별로 구분. 같은 64GB라도 32GB×2와 16GB×4를 따로 고를 수 있고, 4개 구성은 메인보드 슬롯 수와 맞는지도 검사"],
    ['1.8.0', '변경', "램 용량 목록에 실제로 나온 용량만 표시. 품절된 용량도 '판매 정보 없음'으로 목록에 남음"],
    ['1.8.0', '변경', "시스템팬은 평균 성능·추천 점수에 넣지 않음. 팬을 더하거나 빼도 점수가 그대로"],
    ['1.8.0', '수정', "제품 이름을 줄여 적으면 못 찾거나 비슷한 다른 제품으로 잡히던 문제. '지포스', 'D7', 용량, '80PLUS', 'BTF' 등을 빼고 적어도 찾음"],
    ['1.7.2', '변경', "서로 다르거나 같은 그래픽카드를 2장 이상 담으면 권장 파워를 '전력을 가장 많이 쓰는 카드의 제조사 권장 파워 + 나머지 카드 소비 전력 + 여유 20%'로 계산. 소비 전력이나 제조사 권장 파워를 모르는 카드가 있으면 예전 방식 그대로"],
    ['1.7.2', '변경', "SSD가 여러 종류일 때 '주 SSD로' 버튼 대신 [주|보조] 두 칸으로 선택. 바꿔도 옆 칸과 줄 높이가 움직이지 않음"],
    ['1.7.1', '변경', "같은 SSD 개수를 4개까지만 고를 수 있던 제한을 없앰. 메인보드 M.2 슬롯보다 많으면 PCIe M.2 확장 카드가 필요하다고 안내"],
    ['1.7.1', '변경', "담은 SSD가 이미 동급 최저가일 때와 '동급 최저가란?' 설명에서도 '이 제품' 대신 '담은 제품'으로 표시"],
    ['1.7.0', '추가', "어두운 화면: 설정의 '화면 밝기'에서 밝게·어둡게·기기 설정 중 선택. 이미지·표·공유 링크는 밝은 화면 그대로"],
    ['1.7.0', '추가', "SSD가 여러 종류면 줄마다 '주'·'보조' 표시. 평균 점수와 판정은 주 SSD만 쓰고, '주 SSD로' 버튼으로 직접 고를 수 있음 (고르지 않으면 성능 점수가 가장 높은 SSD). 가격·전력·호환성 검사에는 모두 포함"],
    ['1.7.0', '추가', "지금 가격이 없는 제품의 상세에 마지막으로 확인된 가격과 날짜, 가격 추이 표시. 견적 합계에는 넣지 않음"],
    ['1.7.0', '추가', "호환성 검사: 전용 컨트롤러가 있어야 작동하는 팬(darkFlash BIT-12 등)을 다른 쿨러와 담으면 안내"],
    ['1.7.0', '추가', "웹 버전을 오래 켜 둔 경우 새 버전이 나오면 새로고침 안내, 새 가격은 화면으로 돌아왔을 때 자동 반영"],
    ['1.7.0', '변경', "견적 판정 '바로 이륙'을 '구성 변경 필요 없음'으로 변경"],
    ['1.7.0', '변경', "가격 추이의 1개월·3개월·전체 버튼을 항상 표시하고, 가격이 바뀌지 않은 제품도 그래프 표시"],
    ['1.7.0', '변경', "부품 검색에서 다른 분류를 눌렀을 때 결과가 없으면 검색어를 비우고 안내. 원래 분류로 돌아가는 버튼 추가"],
    ['1.7.0', '변경', "램·SSD의 동일스펙·동급 최저가 안내에서 담은 제품의 가격을 '이 제품은' 대신 '담은 제품은'으로 표시"],
    ['1.7.0', '수정', "가격 추이에서 2주 넘게 이어진 할인 가격이 잘못된 값으로 걸러져 안 보이던 문제"],
    ['1.7.0', '수정', "전용 컨트롤러에 꽂는 팬을 메인보드 팬 헤더 개수에 넣어 계산하던 문제"],
    ['1.6.0', '추가', "제품 상세에 '가격 추이' 그래프: 가격표에서 고른 옵션의 다나와 최저가 변화를 최고·최저 표시와 함께 보여 줌. 그래프를 누르거나 마우스를 올리면 그 시점의 가격 표시"],
    ['1.6.0', '추가', "성능 점수 기준표: 부품 상세의 성능 점수 옆 ⓘ를 누르면 분류별 기준이 나오고, 지금 제품이 속한 줄을 강조. 부품 비교의 '성능 점수' 줄에서도 볼 수 있음"],
    ['1.6.0', '추가', "상세 스펙 항목 안내: 달라질 수 있거나 헷갈리기 쉬운 스펙(메인보드 램 속도, SSD 낸드, 파워 콘덴서 등) 옆 ⓘ에 설명"],
    ['1.6.0', '추가', "권장 팬 배열: 상단 패널을 유리와 메쉬 중에 고를 수 있는 어항형 케이스는 버튼으로 두 배열을 전환. 수랭 라디에이터 위치에 '측면 배기' 추가"],
    ['1.6.0', '추가', "호환성 검사: 수랭을 측면 흡기로 달면 팬이 라디에이터에 가려 안 보일 수 있다는 참고 안내. 상단이 유리인 케이스는 상단을 빈 팬 자리로 안내하지 않음"],
    ['1.6.0', '변경', "기본 테마 색을 초록에서 남색으로 변경하고, 남색을 원본 시트와 같은 색으로 바꿈. 웹 버전의 불러오는 화면도 같은 색. 초록을 쓰던 경우 설정의 '테마 색'에서 다시 고르면 유지됨"],
    ['1.6.0', '변경', "램 상세 화면의 노란 패키지 안내 제거 (계산기에서는 그대로 안내)"],
    ['1.6.0', '수정', "560mm 라디에이터 자리에 480mm 이하 수랭을 못 단다고 판정하던 문제"],
    ['1.6.0', '수정', "크기에 소수점이 있는 케이스 53개의 가로·깊이·높이·부피가 비어 있고 크기 조건 검색에서 빠지던 문제"],
    ['1.6.0', '수정', "조건 검색의 값 목록에서 쉼표로 이어진 값이 하나로 묶여 나오던 문제"],
    ['1.6.0', '수정', "좁은 화면에서 램 상세의 가격표가 화면 밖으로 넘치던 문제"],
    ['1.5.7', '추가', "케이스 상세에 '권장 팬 배열': 자리마다 정방향·역방향 팬 중 무엇을 달고 흡기·배기 중 어느 쪽인지, 기본 팬과 빈 자리, 모두 채울 때 필요한 팬 수를 표시. 보드를 돌려 다는 케이스처럼 구조가 다른 케이스는 그 구조에 맞춰 표시"],
    ['1.5.7', '추가', "호환성 검사: 빈 팬 자리에 달 팬 방향 표시, 역방향 흡기 자리에 정방향 팬을 고르면 참고 안내"],
    ['1.5.7', '변경', "수랭이 동봉된 케이스(Phanteks EX5 PLUS·MAX, 쿨러마스터 Ncore 100 MAX·SHARK X·SNEAKER X)를 담으면 동봉 수랭과 파워도 0원으로 함께 담김"],
    ['1.5.7', '수정', "수랭이 동봉된 케이스에서 라디에이터가 달린 자리를 빈 팬 자리로 안내하던 문제"],
    ['1.5.7', '개선', "조건 검색: 조건 이름과 글자가 달라도 같은 뜻으로 쓰는 말로 찾음 (예: 용량 → 정격 출력, 브이램 → VRAM 용량). 제조사·칩셋·태그 이름처럼 시트에 적힌 값으로도 찾음"],
    ['1.5.7', '변경', "넓은 화면: 견적을 비워도 2단을 유지하고 부품 8칸과 점수·호환성 칸을 '대기 중'으로 표시. 부품 칸의 '찾기 →'를 누르면 그 분류 검색으로 이동"],
    ['1.5.6', '수정', "부품 검색 '+ 조건 추가'의 조건 검색칸에 한글을 입력하면 자음·모음이 따로 떨어지던 문제"],
    ['1.5.5', '추가', "SSD 상세와 부품 비교의 용량에 실제 용량을 괄호로 표시: 1TB (1000GB), 1TB (1024GB). 가격과 동급 최저가는 지금처럼 같은 1TB로 계산"],
    ['1.5.4', '추가', "SSD 가격 기준 '동급 최저가': 램의 동일스펙 최저가처럼, 같은 급이거나 더 좋은 SSD 중 가장 싼 가격으로 계산(기본값). 제품은 그대로 두고 가격만 바뀌며, '제품 최저가'로 바꿀 수 있음. 동급 기준은 가격 기준 옆 ⓘ에서 확인"],
    ['1.5.4', '추가', "부품 비교: 숫자가 아닌 스펙도 우열이 분명하면 더 좋은 쪽을 초록으로 표시. 한 칸에 여러 값이 있으면 더 좋은 부분만 표시"],
    ['1.5.4', '추가', "그래픽카드 값이 같은 칩셋의 다른 제품보다 30% 이상 비싸면 노란 안내로 알림"],
    ['1.5.4', '변경', "램 '동일스펙 최저가'는 부품 목록에 있는 제품 중에서만 고르고, 어떤 제품의 가격인지 이름을 함께 표시"],
    ['1.5.4', '수정', "SSD 용량을 직접 바꾼 견적을 새로고침하거나 다시 열면 '지금 기준으로는 …(으)로 찾습니다' 안내가 잘못 뜨던 문제"],
    ['1.5.4', '수정', "휴대폰에서 화면을 내린 채 설명 창을 열면 화면 밖에 뜨던 문제"],
    ['1.5.3', '수정', "CPU 이름을 줄여 적으면(예: '울트라5 250K Plus', '14700K') 값이 더 싼 KF 제품으로 잡히던 문제"],
    ['1.5.3', '수정', "파워 이름의 'ATX3.1'과 'ATX 3.1' 표기 차이 때문에 다른 제품으로 잡히거나 못 찾던 문제 (쿨러마스터 ELITE GOLD, FSP VIC GM·MEGA GM, 마이크로닉스 WIZMAX 등)"],
    ['1.5.2', '추가', "액세서리 직접 추가: 목록에 없는 제품(스트리머 케이블, 유니버설 스크린 등)을 이름·가격·개수로 적어 총합에 더하기. 저장·견적 비교·내보내기·공유 링크에도 같이 나옴"],
    ['1.5.2', '추가', "판정 보류일 때 빠진 부품 분류로 바로 가는 '찾기' 버튼"],
    ['1.5.2', '변경', "부품 비교: 용량·등급마다 기준이 달라 사양이 같아도 한쪽만 적히던 가점·감점(8핀 케이블, Cybenetics 인증 등)은 빼고 스펙 줄에서 비교. PCIe 8핀·12V-2x6 케이블은 개수까지 보고 가장 좋은 값을 초록으로 표시, CPU쿨러는 보증 기간 줄 추가"],
    ['1.5.2', '변경', "'사이베네틱스' 표기를 'Cybenetics'로 통일"],
    ['1.5.2', '수정', "BTF 메인보드 전용 케이스에 일반 메인보드를 담아도 장착 불가로 안내하지 않던 문제"],
    ['1.5.2', '수정', "램 '동일스펙 최저가'와 '제품 최저가'를 바꾸면 옆 선택 칸이 밀리던 문제, 부품 검색에서 견적에 담으면 목록이 맨 위로 올라가던 문제"],
    ['1.5.2', '수정', "메인보드 팬 헤더 부족 안내: 데이지체인 팬(예: ARCTIC P12 Pro PST)을 낱개로 여러 개 담으면 팬마다 헤더를 하나씩 쓰는 것으로 세던 문제. 이제 헤더 1개에 3개까지 이어 다는 것으로 계산"],
    ['1.5.2', '변경', "PC·펼친 폴드의 부품 검색: 오른쪽 상세에서 '견적에 담기'를 눌러도 계산기로 넘어가지 않고 보던 목록 유지"],
    ['1.5.2', '수정', "휴대폰 가로 화면: 부품 검색 목록이 한두 줄만 보이고 스크롤이 어색하던 문제"],
    ['1.5.1', '추가', "제품 사진: 사진이 없던 제품 37개도 표시 (용량만 다른 SSD는 같은 모델 사진, 다나와에 사진이 없는 제품은 제조사·판매처 사진)"],
    ['1.5.0', '추가', "제품 사진: 부품 상세·부품 비교·부품 검색 목록에 다나와 제품 사진 표시. 상세와 비교의 사진은 누르면 크게 보기 (설정 '제품 사진'에서 끌 수 있음)"],
    ['1.5.0', '변경', "부품 검색 목록: 휴대폰과 펼친 폴드는 제품 이름을 맨 위에 넓게 두고 그 아래에 사진·가격·점수·담기, PC는 점수를 가격 아래로 모으고 마우스를 올린 줄을 강조"],
    ['1.5.0', '변경', "부품 검색 필터: 펼친 폴드는 가격·판매 중·정렬을 한 줄로, 휴대폰은 두 줄로 줄여 목록이 더 보이게 / '+ 조건 추가' 예시를 분류마다 다르게"],
    ['1.5.0', '수정', "부품 검색에서 최소 가격을 적고 바로 최대 가격 칸을 누르면 커서가 풀려 이어서 적을 수 없던 문제"],
    ['1.4.3', '추가', "테마 색 고르기: 설정에서 초록(기본)·남색·청록·먹색·보라 중에 선택. 내보내는 이미지·표와 공유 링크도 같은 색으로 (웹 버전에도 '설정' 버튼 추가)"],
    ['1.4.3', '수정', "이름에 색이 들어 있고 색 옵션이 없는 제품(예: NOCTUA NH-U12A chromax.black)이 '판매 정보 없음'으로 나와 총합에서 빠지던 문제"],
    ['1.4.3', '수정', "견적 비교의 부품 합계·총합·평균 점수가 연한 회색이라 잘 안 보이던 것을 진한 글자로"],
    ['1.4.2', '추가', "팬 미포함(팬리스) 수랭: 견적에 담은 시스템팬을 라디에이터에 먼저 다는 것으로 계산(팬 자리·소비 전력·팬 헤더·라디에이터 두께). 모자라면 '라디에이터에 달 팬 N개가 더 필요함'으로 안내"],
    ['1.4.2', '추가', "시스템팬이 케이스 자리보다 많을 때, 라디에이터 양쪽에 겹쳐 다는 푸시풀(샌드위치)로 들어가는지 두께까지 확인"],
    ['1.4.2', '수정', "부품 인식: 제품명 뒤에 'x1'·'x3'·'3개' 같은 개수가 붙으면 비슷한 다른 제품으로 잡히던 문제 (예: RTX 5060 Ti 16GB x1 → 8GB, 14700K x1 → 14700KF)"],
    ['1.4.2', '수정', "부품 인식: 시스템팬 'x10'·'12개'처럼 두 자리 개수(최대 20개)도 인식"],
    ['1.4.1', '변경', "견적 비교: 같은 부품은 같은 배경색, 다르면 다른 색으로 (모두 같으면 흰색) — 화면·이미지·표 복사·링크 공유 모두"],
    ['1.4.1', '변경', "구성 판정의 '아쉬운 점'·'참고'를 한 항목에 한 줄씩 (같은 문구가 겹치면 '× 2'로 합침), 견적 이미지의 '빈 팬 자리' 참고도 위치별로 한 줄씩"],
    ['1.4.0', '추가', "서로 다른 그래픽카드 2장(예: RTX 5080 + RTX 5060 Ti): 담을 때 [바꾸기]·[추가]를 고르고, 가격·소비 전력은 합쳐 계산, 평균 점수·판정은 성능이 높은 쪽(주)으로. 슬롯 수·카드 간격·케이스 길이·전원 케이블도 검사"],
    ['1.4.0', '추가', "파워 계산: '자세히 찾기'와 빠진 CPU·그래픽카드 '없음' 칩으로 부품 검색에서 골라 담으면 바로 돌아옴, '권장 ○○W 이상 파워 찾기'"],
    ['1.4.0', '추가', "이슈에도 쉬운 설명 (가점·감점처럼 눌러서 보기)"],
    ['1.4.0', '추가', "부품 비교: '+ 비교할 부품 찾기'로 같은 종류의 부품을 이어서 담기 / 부품 비교·견적 비교: ◀ ▶로 좌우 순서 바꾸기(복사·이미지·링크도 같은 순서), 견적 비교는 먼저 체크한 견적이 왼쪽"],
    ['1.4.0', '추가', "부품 검색: '디램리스'·'디램 없는 SSD'·'디램 있는 SSD' / SSD 스펙의 디램 표시를 '탑재·미탑재'로"],
    ['1.4.0', '수정', "부품 인식: '990PRO'처럼 붙여 쓴 이름, '1테라'·'2T'·'500기가' 용량 표기 / 공유 페이지의 '지금 가격'에 SSD 개수가 빠지던 문제"],
    ['1.4.0', '변경', "화면: 펼친 폴드 같은 넓은 터치 화면도 좌우 2단, 휴대폰은 부품을 카드로 나누고 제품 이름 칸을 넓게, 좁은 휴대폰은 탭 줄만 위에 고정"],
    ['1.4.0', '변경', "내보내기: 표·이미지·링크 공유를 누르면 바로 아래에서 견적·상세 스펙·둘 다 중에 고르기 (이미지는 저장·복사 선택을 기억)"],
    ['1.4.0', '변경', "설명을 펼치거나 목록이 길어질 때 스크롤바 때문에 화면이 밀리지 않게, 부품 상세에서 돌아오면 목록에서 보던 자리로"],
    ['1.4.0', '수정', "판매가·할인에 적은 금액이 칸에서 사라지고, 다시 눌렀다 나오면 0원이 되던 문제"],
    ['1.4.0', '수정', "부품 상세의 '견적에 담기'로 CPU·메인보드·파워·케이스·쿨러를 담으면 바뀌지 않고 하나 더 담기던 문제"],
    ['1.4.0', '수정', "부품 검색 '관련순'에도 가격 범위와 '판매 중인 제품만'을 적용(숨긴 제품 수와 '모두 보기' 표시) / 조립비를 0원으로 적을 수 있게 / '80PLUS'·'와이파이'·'80플러스' 한 단어 검색"],
    ['1.4.0', '수정', "계산: 램을 여러 줄 담으면 소비 전력을 모두 합침, 달 자리가 없는 라디에이터 팬도 빈 팬 자리 안내에 반영, 디램 스펙이 '불명'인 디램리스 SSD도 판정에 반영 / 견적 글의 'FAN : 제품 이름' 줄도 시스템팬으로 인식"],
    ['1.3.0', '추가', "견적 판정 보류: CPU·메인보드·RAM·그래픽카드·SSD·파워·케이스·CPU쿨러 중 빠진 부품이 있으면 판정 대신 '판정 보류'와 빠진 부품 표시, 부품 목록 아래 '없음' 칩을 누르면 그 분류 부품 검색으로"],
    ['1.3.0', '추가', "호환성: E-ATX 메인보드 가로 폭과 케이스 지원 폭 비교 (폭이 공개되지 않은 케이스는 제조사 문의 안내)"],
    ['1.3.0', '추가', "호환성: 케이스 빈 팬 자리 안내('(위치) 팬 빈 상태로 출고, 추가 장착 가능'), 흡기 자리에 팬이 하나도 없으면 '흡기 팬 없음' 주의"],
    ['1.3.0', '추가', "호환성: 케이스 전면 C타입 속도와 메인보드 전면 C타입 헤더 속도 비교, 케이스 가점 'NGbps Type-C 지원'에 '(현재 조합: 10Gbps로 동작)' 꼬리말"],
    ['1.3.0', '추가', "부품 검색 조건 패널: 분류별 조건을 묶음으로 정리, 조건 검색, 가격 범위(한글 단위 입력), 숫자 범위, 있음·없음 토글"],
    ['1.3.0', '추가', "견적 이미지 '가감점 설명 포함'(기본 켬): 가점·감점마다 굵은 키워드와 쉬운 설명을 한 줄로"],
    ['1.3.0', '추가', "저장한 견적: 저장할 때 이름 입력, 여러 개 골라 한 번에 삭제(확인창) / 예전 견적은 지금 기준으로 다시 확인해 [바꾸기]·[그대로 두기] 안내"],
    ['1.3.0', '수정', "부품 인식: '삼성'처럼 줄여 쓴 제조사, OPTIMUS(옵티머스) 표기 인식, 이름이 비슷한 제품은 원문 단어와 더 많이 맞는 제품 우선(예: Air 모델)"],
    ['1.3.0', '수정', "NR200P MAX 동봉 파워를 V SFX Gold 850 ATX3.1 스펙·점수로 평가 / 웹 버전에서 내용이 짧은데도 빈 스크롤바가 뜨던 문제"],
    ['1.3.0', '수정', "견적 이미지: 단어 중간 줄바꿈 없앰, 가감점 줄을 오른쪽 끝까지, 참고 줄 위치 중복 정리, 합계는 라벨 왼쪽·금액 오른쪽에 '총합'만 강조"],
    ['1.3.0', '수정', "램 '동일스펙 최저가'일 때 옵션 단가도 동일스펙 값으로 표시 (단가 × 개수 = 금액), 기준 제품 문구를 '동일스펙 최저가 (AS 3년): …'로"],
    ['1.3.0', '변경', "넓은 화면(PC 웹): 오른쪽 칸을 점수·파워·호환성·합계·내보내기 카드로, 부품 '상세'는 오른쪽 칸에 바로 열기"],
    ['1.3.0', '변경', "판정 옆 ⓘ는 판정 기준(지금 판정 강조), '추천 점수 기준'은 계산기 버튼 줄로 / 계산기 버튼 줄: [부품 목록 | 상세 스펙] 전환, 가감점 표시, 견적 저장"],
    ['1.3.0', '변경', "합계 칸 4줄 고정(부품 합계·조립비·OS·총합), '부품+조립비'를 '총합'으로 / 내보내기 버튼 3칸 격자, 옵션은 '점수·가감점·이슈 포함' 아래 하위 옵션으로"],
    ['1.3.0', '변경', "부품 상세 평가를 가점·감점·이슈 블록으로, '설명 ▾' 버튼으로 펼침 / 부품 비교표: 다른 항목만 강조, 더 나은 쪽 초록(가격·추천 점수·모듈러·AS·12V-2x6·MOLEX 등), 감점·이슈는 항목 단위 비교"],
    ['1.3.0', '변경', "호환성 안내: 등급별 바탕색 통일(참고 파랑·주의 노랑·문제 빨강), 문장마다 줄바꿈, 문제가 없으면 '문제를 찾지 못했습니다 · 참고 N개'"],
    ['1.3.0', '변경', "그 밖에: 부품 줄의 '상세·다나와'를 맨 앞으로, 체크박스 테마색, 터치 화면 억·만·천 버튼 제거, 입력창 높이 자동, 분류별 조건 검색 예시, 판매가 예시를 견적 총합 근처로"],
    ['1.2.1', '추가', "계산기 '가감점 보기' 버튼: 부품마다 가점·감점·이슈를 보이거나 숨김. 점선이 있는 항목은 누르면(또는 마우스를 올리면) 설명이 나옴"],
    ['1.2.1', '수정', "부품 인식: 한글로 적은 제조사(기가바이트 등)도 제조사로 확인, 시트에 하나뿐인 제품은 제조사 없이 짧게 적어도 찾음 (예: 'B650M K' → GIGABYTE B650M K)"],
    ['1.2.1', '변경', "추천 2·0점 경고 줄은 그 제품의 이유만 표시 (예: '⚠ 추천 0점: 디램리스, QLC'). 점수 기준은 ⓘ 추천 점수표에서 확인"],
    ['1.2.0', '추가', "평균 추천 아래 구성 안내: 바로 이륙(구성 변경 없이 바로 구매해도 좋음) / 가격 보고 판단(아쉬운 부품 있음, 가격이 괜찮다면 버릴 수준은 아님) / 구성 변경 권장 — 아쉬운 점·0점 부품을 같이 표시, RTX 5070·RX 9070 GRE 이상에 디램리스 SSD면 바로 이륙 제외"],
    ['1.2.0', '추가', "추천 점수 기준(10~0점) 보기: 평균 추천·부품 상세·부품 비교의 ⓘ, 공유 페이지의 접는 기준표·'기준 보기', 견적 이미지에 '추천 점수 기준표 포함' 선택"],
    ['1.2.0', '추가', "추천 2·0점 부품은 경고 한 줄(기준 문구 · 이유) — 견적·부품 상세·공유 페이지·이미지 / 부품 상세의 가점·감점 항목마다 쉬운 설명"],
    ['1.2.0', '추가', "사이트별 끄기: 설정·메뉴에서 '이 사이트에서 끄기'(버튼·단축키 모두 멈춤) / '이 페이지에서만 끄기'(화면 버튼만 숨김), 끈 목록에서 다시 켜기"],
    ['1.2.0', '수정', "부품 인식: 한글 모델명(트윈 엣지·듀얼·펄스·이글 등), 제조사 없이 적어도 한 제조사에만 있는 이름(MWE GOLD 850 V3, B850M GAMING X WIFI6E 등), 'RTX 5060 TiGAMING'처럼 붙은 표기, SSD 속도 문구가 같은 줄에 있는 경우 / 여러 제조사가 쓰는 이름(DUAL 등)만 적혔거나 적힌 제조사와 다르면 '제조사 확인 필요', 원문에 없는 Ti·XT로 잘못 고르지 않게"],
    ['1.2.0', '수정', "다나와(새 페이지)에서 화면 버튼이 사라지던 문제 / PC에서 '50만' 입력 후 Enter를 누르면 50원이 되던 문제(부품 가격 직접 입력도 한글 단위 가능), 휴대폰 가격 칸에 [억][만][천] 단위 버튼"],
    ['1.2.0', '수정', "부품 검색에서 분류·필터를 바꿀 때마다 휴대폰 키보드가 올라오던 문제 / 높이가 낮은 창(폴드 가로 분할 등)에서 검색 조건이 목록과 함께 스크롤 / 파워 계산·부품 비교 검색창을 부품 검색과 같은 모양(분류 5×2 칸)으로"],
    ['1.1.34', '수정', "계산기 '완본체 판매가'·'할인·적립' 칸의 예시 문구가 잘려 보이던 것을 짧게 ('예: 493만')"],
    ['1.1.34', '수정', "시트 부품 탭의 제품명 열을 머리글로 찾도록 바꿈 (케이스·CPU쿨러에 초성 분류 열이 생겨도 그대로 읽힘)"],
    ['1.1.33', '수정', "(버그) 1.1.31부터 패널 안을 누를 때마다 화면이 다시 그려져 입력칸(사양 붙여넣기·판매가 등)에 글자를 칠 수 없던 문제 수정"],
    ['1.1.32', '추가', "호환성: 파워 길이(깊이)와 케이스 파워 최대 길이 비교, 파워 규격(ATX·SFX·SFX-L)과 케이스 지원 규격 비교 / 상세 스펙에 파워 규격·깊이"],
    ['1.1.32', '수정', "시트에 새로 생긴 칸과 겹치던 항목 정리: 메인보드는 시트 '폼팩터'를 '규격'으로 한 번만(이름으로 판단하던 것보다 시트 값 우선), 케이스·쿨러의 고른 색은 '고른 색상'으로(시트 '색상'은 판매 색상)"],
    ['1.1.31', '수정', "사진·글에서 읽은 개수(x3·2개)를 시스템팬·그래픽카드·SSD에도 반영(가격·팬 자리 계산), SSD 개수 선택칸, 'X3D'를 3개로 읽지 않게 / 부품 검색 호환성 질문에 전체 견적 기준 안내(그래픽카드 없는 견적·그래픽카드가 필요함)가 뜨지 않게"],
    ['1.1.31', '추가', "부품 상세의 '다나와 최저가 ↗'를 누르면 다나와로 / 검색 목록 맨 아래 줄의 '담기' 메뉴는 위로 펼침 / ESC로 '담기' 메뉴·설정·패치노트·공유·오류 제보 창 닫기 / 웹 버전은 설정(화면 버튼·단축키·스크립트 업데이트) 버튼을 빼고, 단축키로 화면이 닫히지 않게"],
    ['1.1.31', '추가', "완본체 판매가·할인 칸에 '493만', '49.3만', '1억 2천만'처럼 한글 단위로 입력 가능 / 파워 계산: 담은 파워가 들어가는 카드에 '현재 견적' 표시 / 부품 비교: 이슈 '없음'은 옅게·이슈가 있으면 빨강, 빼기(×)는 칸 오른쪽 위"],
    ['1.1.31', '변경', "한글 단어 중간에서 줄바꿈하지 않게, 입력칸 테두리 테마색, 검색 목록 '담기' 버튼 옅게(마우스를 올리면 강조), 작은 휴대폰(360px 이하) 분류 칸 글자 조정"],
    ['1.1.31', '변경', "부품 검색 목록에 성능·추천 점수, '+' 대신 '담기 ▾' 버튼 / 부품 상세: 분류·제품명 → 가격(크게) → 점수 → 견적에 담기·비교에 담기 순서, 이미지·복사·공유는 오른쪽 위 작은 버튼 / 부품 비교: 제품마다 다른 줄은 연한 노랑, '견적에 담기' 버튼 높이 맞춤, '다른 항목만' 글자 진하게 / 웹 버전: 알림은 오른쪽 아래, 탭은 알약 모양, 파워 계산 내역 펼침·옵션 한 줄에 하나"],
    ['1.1.31', '변경', "부품 검색: 분류 5×2 칸, 돋보기·지우기(×), 필터는 왼쪽·정렬은 오른쪽 / 웹 버전: 넓은 화면(1080px~)은 위쪽을 한 줄 탑바로, 계산기 탭은 왼쪽 부품·오른쪽 점수·호환성·합계(고정) 2단, 부품 검색은 오른쪽 칸에 상세, 파워 계산은 왼쪽 옵션·오른쪽 소비 전력·용량 카드, 부품 비교는 넓게(최대 1400px), '원본 시트' 버튼 다시 표시, 닫기 숨김 / 접힌 입력 영역에 '비우기'"],
    ['1.1.30', '추가', "계산기 '추가로 찾기' 버튼(입력한 글의 부품을 지금 견적에 더함), '찾지 못함' 줄에 이유(세부 모델명 미기재·제조사 확인 필요 등)와 후보 버튼, 확신이 낮은 부품에 '확인 필요' 표시"],
    ['1.1.30', '수정', "사진 글자 인식: 제조사·모델명이 다른 비슷한 제품으로 잘못 담던 문제 개선(그래픽카드 칩셋만 적힌 줄은 '찾지 못함'으로), 붙어 읽힌 TiOC·EVOOC·V1D7 처리, 램 '16G'·'*2 개' 수량, GelL·게인워드·맨리 등 제조사 이름 추가"],
    ['1.1.30', '변경', "계산기: 부품을 담은 뒤 입력 영역을 한 줄로 접음(사진 추가·다시 입력·추가로 찾기), '부품 찾기'만 초록 버튼, 오류 제보는 맨 아래로, 안내 문구는 ⓘ로 접음 / 위쪽 정보를 한 줄로, '원본 시트'는 설정으로 / 검색 목록 '+'로 견적·비교에 바로 담기 / 비교표 머리줄·첫 열 고정"],
    ['1.1.30', '수정', "호환성: 램이 여러 줄이면 개수를 합쳐 슬롯과 비교하고 서로 다른 램 혼용 경고, SSD 개수 반영 / 제품명을 그대로 적으면 더 싼 비슷한 제품(14700K → 14700KF 등)으로 바뀌지 않게, '230V'를 230W로 읽지 않게 / 넓은 비교 화면이 창 밖으로 밀리던 것, 저장·복사 오류 처리, 웹 버전 OCR 엔진은 처음 읽을 때 불러옴"],
    ['1.1.30', '수정', "부품 검색 BIOS ↔ 바이오스, 부품 비교표 복사에 버튼 글자가 섞이던 문제, 저장한 견적 비교에 그래픽카드·시스템팬 개수 표시, 견적 이미지의 '참고' 제목, 다크모드 체크박스·'다른 항목만' 줄바꿈·분류 선택칸 잘림"],
    ['1.1.29', '수정', "가격 직접 입력에서 Esc로 취소해도 저장되던 문제, 웹 버전 '표로 복사'가 HTML 글자로 복사되던 문제, 견적 글의 '시스템팬 :' 줄 인식, 전력 계산 화면의 케이스 기본 팬 개수(일체형 세트)를 고침"],
    ['1.1.29', '수정', '구글 시트에서 직접 받을 때 시스템팬 탭 번호 누락, 호환성 점검 결과 정렬(참고 항목), 숫자 칸의 \'-\' 처리 등 자잘한 오류 수정'],
    ['1.1.28', '수정', "레인 공유 칸의 가운뎃점(·) 표기도 읽음 ('x8·x8', 'M.2 3·4번 슬롯', '…x8로 작동·2번 슬롯 비활성화', '[5]·[7]')"],
    ['1.1.27', '수정', "레인 공유 분류: 'PCIe 슬롯 사용 시 M.2 ○번 슬롯 비활성화'(PCIe 우선), 'M.2 ○번 슬롯과 PCIe 슬롯 동시 사용 시 둘 다 x2로 작동', '1번 슬롯 x8, 2번 슬롯 x4로 작동' 문장도 읽음 (시트 레인 공유 칸 검수 반영 준비)"],
    ['1.1.27', '수정', '상세 스펙·부품 비교에서 PCIe 슬롯을 한 줄에 슬롯 하나씩 표시 (좁은 화면에서 슬롯 설명이 중간에 잘리던 문제)'],
    ['1.1.26', '추가', "시스템팬 줄마다 케이스 장착 위치 고르기(케이스를 담았으면 그 팬 크기가 들어가는 위치만, 기본 팬 개수 표시 · 나눠 달기는 '전면2/후면1'처럼 직접 입력), 수랭 쿨러는 라디에이터 위치 고르기. 위치별 자리 부족·자리 없음, 기본 팬 자리에 달면 '기본 팬을 떼고 교체', 라디와 시스템팬을 같은 위치에 고르면 푸시풀 확인 안내, 견적 이미지·링크에 위치 표시"],
    ['1.1.26', '추가', "일체형 시스템팬(부가기능 '3개 일체형' 등): 한 제품을 팬 N개로 셈(파워 계산·케이스 팬 자리), 메인보드 팬 헤더는 세트당 1개, 같은 크기 자리가 N개 이상인 위치가 없으면 경고(여러 세트면 위치마다 하나씩)"],
    ['1.1.26', '추가', "케이스 기본 팬이 장착되지 않고 따로 들어 있는 케이스는 '케이스 기본 팬 N개 미장착' 안내"],
    ['1.1.26', '추가', "부품 검색 'SSD+캐싱'처럼 '검색어+항목': 결과마다 그 항목 값(예: SLC 캐싱)을 같이 표시. 분류 이름(SSD·케이스 등)을 쓰면 그 분류 전체"],
    ['1.1.26', '수정', "레인 공유 칸에 케이스 기준 슬롯 위치 '[2]'가 붙은 문장('PCIe 5.0 x16 [2] 슬롯 x8로 반토막')을 분류하지 못하던 문제, 검색창에 분류 이름만('ssd') 입력하면 결과가 안 나오던 문제"],
    ['1.1.25', '수정', "케이스 기본 팬이 '120mm*3(일체형)*2'처럼 일체형 묶음 여러 세트로 적힌 경우 팬 개수를 잘못 세던 문제 (예: DAVEN D7 Mesh 세븐팬 4개·6개 → 7개)"],
    ['1.1.25', '추가', "설치 없이 쓰는 웹 버전: pc-cal.github.io/PC-PARTS-DATA/app/ (스크립트와 같은 파일로 동작해 기능이 같음, 판매 페이지 OCR 대신 사양표 이미지 붙여넣기·올리기 사용, 저장 견적은 브라우저별로 따로)"],
    ['1.1.25', '변경', "파워 계산: 견적에 담은 시스템팬은 자동으로 세고, 시스템팬을 담으면 칸 이름이 '그 외 추가 팬'(견적에 없는 팬만), 팬갈이는 '케이스 기본 팬 N개 중 몇 개 사용' 칸 하나로 정리(추가 팬 음수 입력 없앰, 예전에 음수로 넣은 값은 자동으로 옮김, 케이스 팬 자리 판단에도 반영)"],
    ['1.1.24', '추가', "램 이슈 '인텔 15세대 호환 X' + 15세대(코어 울트라 200S) CPU·메인보드 조합 경고(용량이 적힌 이슈는 그 용량일 때만), 일시 품절로 제품 가격이 없는 튜닝램도 동일스펙 최저가로 계산(예: PNY DDR5-5600 CL46)"],
    ['1.1.24', '변경', "공유 버튼을 '이미지 복사/저장'과 '링크로 공유'로 나눔(저장한 견적 비교 화면 포함), 화면 버튼 투명도 슬라이더를 오른쪽으로 갈수록 투명하게, 메인보드 최대 PPT보다 CPU 전력이 10W 또는 5% 이내로만 크면 경고하지 않음, 메인보드 'M.2 상세'의 (뒤)·(DIMM.2)·(확장카드) 표기를 (뒷면)·(DIMM.2 카드)·(확장 카드)로"],
    ['1.1.24', '수정', "이름에 칩셋 같은 글자가 들어간 부품(예: ID-COOLING FROZN A620 PRO XE ARGB의 A620)을 메인보드로 잘못 짐작해 못 찾던 문제"],
    ['1.1.23', '변경', "메인보드 M.2를 두 줄로: 'M.2'는 속도별 개수 (예: 5.0 x4 2개, 4.0 x4 1개 (SATA 겸용 1개)), 'M.2 상세'는 위쪽 슬롯부터 순서"],
    ['1.1.22', '추가', "메인보드 M.2를 위쪽 슬롯부터 순서대로 표시 (예: 1번 5.0 x4, 2번 4.0 x4 (SATA 겸용)), 부품 검색에 'M.2 SATA 지원 슬롯 수' 항목 추가 (M.2 SATA SSD를 꽂을 수 있는 슬롯)"],
    ['1.1.21', '변경', "부품 검색의 제품 상세 '스펙'과 부품 비교 표를 견적 공유 '전체 항목'과 같은 정리본으로 (후면 USB A·C타입 수, 전원부 총 전류, M.2 슬롯 수, 슬롯 위치, 사운드 등급, 부가기능 태그처럼 다른 칸을 다시 적거나 검색용으로만 만든 항목은 빼고, 팬/RGB 헤더·WIFI 같은 합친 칸은 나눠서). 검색 조건과 비교 표의 최고값 표시는 그대로"],
    ['1.1.20', '추가', "메인보드 'BTF' 항목(BTF / 일반)으로 후면 커넥터 보드 검색. 이름에 BTF가 없어도 가점·부가기능에 'BTF 보드'가 있으면 BTF로 보고 케이스 호환성 검사에도 반영 (AORUS STEALTH, 토마호크 PZ 등)"],
    ['1.1.19', '추가', '케이스 2.5"·3.5" 최대 개수에 별매 브라켓을 샀을 때의 개수도 함께 표시 (예: 2개 (별매 브라켓 포함 4개))'],
    ['1.1.18', '수정', 'OCR·붙여넣기 인식에서 제조사 줄임말과 영문 표기를 알아듣게 함: "기가"(GIGABYTE), "쓰리알"(3RSYS), "에이수스"(ASUS), "TAMMUZ"(타무즈)'],
    ['1.1.17', '수정', '파워가 그래픽카드 칩셋 공식 권장 용량(예: RTX 5080 850W) 이상이면 계산상 여유가 조금 모자라도 빨간 "파워 용량 부족" 대신 "여유가 적음" 주의로 표시'],
    ['1.1.16', '수정', '이름에 D4가 없는 DDR4 메인보드(예: COLORFUL H610M-D V20A)를 DDR5로 보던 문제 수정: 인텔 12~14세대(LGA1700) 보드는 이름에 D4/D5가 없으면 최대 램 속도로 구분(5333 이하 DDR4)'],
    ['1.1.15', '추가', '최대 PPT가 정해진 메인보드(A620 등)에 그보다 전력이 큰 CPU를 담으면 주의(추정값이면 안내), 전원부 방열판 없는 메인보드 + 전력 높은 CPU 주의(120W 이상)·안내(90~120W), 새 스크립트 버전이 있으면 알림 띠, 설정에 업데이트 확인 버튼(그리즈포크)'],
    ['1.1.14', '추가', 'CPU별 권장 쿨러 안내: 코어 울트라 7·9, i7·i9, 라이젠 12코어 이상 → 수랭 / 코어 울트라 5, i5 K, 라이젠 8코어 이상·X3D → 듀얼타워 공랭 / 나머지 → 싱글타워 공랭. 한 단계 낮으면 안내, 두 단계 낮으면 주의'],
    ['1.1.13', '추가', '애즈락 AM5 메인보드 + 라이젠 9000번대 조합 빨간 경고(CPU 손상 보고 다수), 유튜브 등 Trusted Types 사이트에서 패널이 안 뜨던 문제 대응, 설정에 화면 버튼 꾸미기(문구·색상·크기·투명도), 수랭 쿨러·파워가 들어 있는 케이스(DeepCool CL6600, 쿨러마스터 NR200P MAX)를 담으면 동봉 쿨러·파워도 같이 담기고 안내(가격 0, 라디 장착 검사 생략, 파워 계산 반영)'],
    ['1.1.12', '수정', '데이터를 새로 받는 동안 "이전 데이터"·"가격 갱신 안 됨" 경고가 뜨던 문제 수정: 받기에 실패하면 저장된 데이터를 그대로 쓰면서 뒤에서 자동으로 다시 받고(30초·2분·5분), 끝내 못 받았는데 가격이 24시간 넘게 지났을 때만 안내'],
    ['1.1.11', '추가', '견적의 시스템팬 판단: 케이스 팬 자리(크기별·라디에이터 팬 포함, 기본 팬 교체 필요 안내), 메인보드 팬 헤더 부족(데이지체인·팬 허브 반영), ARGB 헤더 없음, 3핀·2핀·MOLEX 팬 안내, 파워 계산에 담은 시스템팬 수(팩 옵션 포함) 반영'],
    ['1.1.10', '수정/추가', '휴대폰 등에서 데이터를 받는 동안 "다나와 가격이 갱신되지 않았습니다"가 잘못 뜨던 문제 수정(받기가 끝난 뒤 판단), 그래픽카드 없는 견적에 나중에 그래픽카드 고를 때 확인할 것 안내(케이스 길이·두께, 파워 12V-2x6·8핀, 메인보드 슬롯 규격)'],
    ['1.1.9', '수정', 'OCR 안정성 향상'],
    ['1.1.8', '수정', '견적 링크에 직접 입력한 완본체 판매가·체감가 포함, M-ATX(그래픽카드 2번 슬롯) 보드 하단 헤더 간섭 안내(그래픽카드 두께 57mm 초과 주의·65mm 이상 경고), 다나와에 패키지로 등록된 단품 램(구성 1장 또는 시트 비고 [단품])은 단품으로 계산, 12V-2x6 케이블 개수가 확인된 파워는 출력(W) 확인 안내만 표시'],
    ['1.1.7', '수정', '시스템팬 가격을 다른 부품처럼 확장 데이터(시스템팬 CSV 탭)에서 읽음. 옵션 기본값은 블랙 낱개'],
    ['1.1.6', '추가', '시스템팬 분류: 검색·계산기·부품 비교에서 시스템팬 사용 (여러 제품·개수 담기, 1개입·3팩 등 가격 옵션). 데이터는 크롤러가 다나와 스펙까지 자동 수집'],
    ['1.1.5', '수정', '링크 압축 (견적 링크·견적 비교 링크 길이 단축, 예전 링크도 그대로 열림)'],
    ['1.1.4', '수정', '저장한 견적 비교의 상세 스펙 비교(이미지·링크): 램·SSD 최저가를 모든 용량 중 최저가가 아니라 견적에 담았던 용량 가격으로 비교 (용량은 제품 이름 옆에 표시, 같은 제품도 용량이 다르면 따로 비교)'],
    ['1.1.3', '수정', '부품 비교 레인 공유: "M.2 ○번 사용 시 M.2 ○번 x2"처럼 M.2끼리 영향을 주는 경우를 "저장장치끼리 공유"로 분류 (서브 슬롯 공유로 잘못 나오던 문제)'],
    ['1.1.2', '수정', '견적 상세 스펙(화면·텍스트·이미지 복사, 견적 링크 공유)에 이슈·가점 요소·감점 요소가 빠져 있던 문제: 각 부품 스펙 맨 앞에 표시'],
    ['1.1.1', '수정', '데이터 받기 안정화: GitHub 데이터 받기 제한 시간 90초·최대 3번 시도, 실패해도 저장된 데이터가 있으면 구글 시트로 넘어가지 않고 그대로 표시(○시간 전 데이터 안내) → "구글이 요청을 제한해서 대기 중"이 거의 안 뜸'],
    ['1.1.1', '추가', '파워 계산: 그래픽카드 2개 이상 담기 (계산기 탭 그래픽카드 줄에서 개수 선택, 담은 메인보드의 x16 슬롯 수까지 · 보드가 없으면 2개까지). 소비 전력·가격 합산'],
    ['1.1.1', '수정', '화면 버튼 위치: 가까운 모서리 기준으로 기억하고 세로로 긴 화면·넓은 화면 위치를 따로 저장 (폴더블 접고 펼 때 위치가 틀어지지 않음)'],
    ['1.1.1', '수정', '설정 창 안내 문구 오타 수정 (모바일에서는 단축키 안내를 빼고 "15초 동안 숨깁니다"로 표시)'],
    ['1.1.0', '수정', '견적 링크 공유: 서버에 저장하지 않고 링크 안에 견적을 담아 만료 없이 열림 (공유 당시 가격·지금 가격 함께 표시, 상세 스펙은 열 때 최신 데이터). 예전 링크는 12시간까지 그대로 열림'],
    ['1.0.9', '추가', '저장한 견적 비교: "이미지·링크" 버튼 — 견적 비교표와 상세 스펙 비교를 이미지로 저장·복사, 링크로 공유 (견적 비교 링크는 만료 없음, 열 때마다 지금 가격)'],
    ['1.0.8', '추가', '메인보드 상세 스펙: PCIe 슬롯이 몇 번째 확장 슬롯 칸에 있는지 표시 (예: 5.0 x16 (2번 칸)), 검색용 \'슬롯 위치\' 항목'],
    ['1.0.8', '추가', "메인보드 x8/x8 지원 표시에 듀얼 그래픽카드 슬롯 위치 함께 표시 (예: x8 x8 듀얼글카 사용 가능(슬롯 2번 7번))"],
    ['1.0.7', '수정', '견적 인식: OCR이 모델명·용량을 잘못 읽은 경우(SNS000 → SN5000, 50066 → 500GB) 다른 모델로 바뀌거나 못 찾던 문제'],
    ['1.0.7', '수정', '견적 인식: 띄어쓰기가 빠지거나 글자가 깨진 줄도 제조사와 그 제조사 제품에만 있는 단어(예: 오쓰 + 세븐팬)로 찾음'],
    ['1.0.7', '수정', '견적 인식: 점수가 같은 후보는 이름이 짧은 제품을 위로 (라이젠5 7500 → 7500X3D보다 7500F)'],
    ['1.0.6', '추가', '부품 비교표 이미지 저장·복사, 부품 상세 스펙·비교표 링크 공유 (만료 없음, 열 때마다 최신 데이터)'],
    ['1.0.6', '수정', "상세 스펙: 바이오스 업데이트로 달라질 수 있는 값(램 용량·속도)을 맨 아래 ⓘ 대신 값 옆 괄호로 표시"],
    ['1.0.5', '수정', '수랭 호환성: 장착 불가 이유를 자리별로 구분 (크기 미지원·두께 초과·길이 초과), 1~2mm 초과는 가벼운 주의로 안내'],
    ['1.0.4', '수정', "일부 휴대폰 환경에서 링크로 공유·오류 제보 이미지가 'Unexpected end of JSON input'으로 실패하던 문제"],
    ['1.0.3', '수정', "호환성 검사: 케이스가 지원하는 BTF 규격 확인 (주의사항의 'M-ATX(BTF)는 미지원' 반영, 예: Phanteks EVOLV X2)"],
    ['1.0.2', '추가', '부품 검색 상세 화면: 스펙 이미지 복사 버튼 (PC), 튜닝램 패키지 입력 안내(전체 용량·1세트)'],
    ['1.0.2', '수정', '일부 사이트에서 패널 검색칸에 T·X 같은 글자를 치면 사이트 단축키가 작동해 새로고침되던 문제'],
    ['1.0.1', '수정', "오류 제보: '이미지 같이 보내기'를 항상 표시, OCR 이미지가 없으면 이미지 파일(최대 3장)을 직접 골라 보낼 수 있음"],
    ['1.0.0', '추가', '정식 공개: OCR 견적, 호환성 검사, 파워 계산, 견적 저장·비교, 부품 검색·비교, 이미지 내보내기, 링크로 공유(12시간), 오류 제보(구글 폼·GitHub)'],
    ['1.0.0', '수정', 'OCR: 칸 제목과 제품 순서가 어긋나도 찾기(쿨러 칸 아래 파워 등), [COOLER MASTER] 같은 두 단어 제조사 인식, 제품명을 그대로 적으면 그 제품 우선, 같은 부품이 두 줄로 담기던 문제']
  ].map(([ver, kind, text]) => ({ ver: 'v' + ver, date: '', kind, text }));
  // 설정 (Tampermonkey 메뉴 없이도 쓸 수 있게 패널 안에서): 화면 버튼, 버튼 위치, 단축키
  // ----- 테마 색 (12/25, 1.4.2.1) -----
  //   설정 > 테마 색. 기본은 남색(시트 표지색, 1.5.7.6~. 전에는 초록이고 초록은 빈 값으로 저장했음). 이미지·표 복사·공유 링크도 같은 색. 점수(좋음 초록)·주의·문제·참고 색은 뜻이 있어서 그대로 둠
  const THEME_KEY = 'pcc_theme', THEME_VARS = { '#375623': 'tc', '#2d5016': 'tc-d', '#2b4516': 'tc-k', '#3a5a1f': 'tc-kb', '#5b7f3a': 'tc-s', '#8fb07a': 'tc-l1', '#b7cfa6': 'tc-l2', '#e2efda': 'tc-b3', '#e6f2df': 'tc-b2', '#eef6ea': 'tc-b1', '#f4f8f1': 'tc-b0', '#edf0eb': 'tc-ln', '#dfe9d6': 'tc-hs', '#e7efe1': 'tc-b4', '#f3f6f1': 'tc-b5', '#1a7f37': 'tc-a', '#116329': 'tc-ah' };   // 뒤의 둘은 링크 글자 (초록 테마에서는 예전 색 그대로)
  const THEMES = { navy: ['남색', ['#1f3b8c', '#102a8d', '#10287a', '#193797', '#3457b7', '#738dc9', '#a3b5dc', '#dae2f3', '#dfe6f5', '#eaeef8', '#f1f4f9', '#ebedf1', '#d6ddec', '#e1e6f2', '#f1f3f7', '#1f3b8c', '#102a8d']],
    green: ['초록', null],
    teal: ['청록', ['#17555d', '#094f58', '#0b444b', '#115963', '#297f8b', '#6eb3bc', '#9dd1d8', '#d5f0f4', '#dbf3f6', '#e7f7f9', '#eff8fa', '#eaf0f1', '#d2eaed', '#def0f2', '#f0f6f7', '#17555d', '#094f58']],
    ink: ['먹색', ['#2e343c', '#242b33', '#20252c', '#2d343d', '#4b545e', '#8d949d', '#b4bac1', '#e1e4e8', '#e6e8eb', '#eef0f2', '#f3f4f6', '#ededee', '#dddfe2', '#e6e8ea', '#f3f3f4', '#2e343c', '#242b33']],
    violet: ['보라', ['#3e2d6a', '#321e66', '#2f1f5b', '#3b296f', '#5a4692', '#897baf', '#b1a7ce', '#e0dbee', '#e4dff2', '#edeaf6', '#f3f1f8', '#ecebf0', '#dbd6e9', '#e5e1ef', '#f2f1f6', '#3e2d6a', '#321e66']] };
  // ----- 어두운 화면 (12/27, 1.6.0.1) -----
  //   밝은 화면의 스타일을 속성별(글자·바탕·선)로 어두운 색으로 바꿔 씀 → 색을 새로 넣을 때 어두운 색을 따로 적지 않아도 됨. 이미지·표 내보내기는 이 스타일을 쓰지 않아서 항상 밝은 색
  const DARK_KEY = 'pcc_dark', darkMq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
  const darkMode = () => { const v = GM_getValue(DARK_KEY, ''); return v === 'dark' || v === 'auto' ? v : ''; };
  const AVG_KEY = 'pcc_avg', avgMode = () => (GM_getValue(AVG_KEY, '') === 'game' ? 'game' : '');   // 12/29: '' 부품 평균(기본) / 'game' 게임 성능 비중
  const isDark = () => darkMode() === 'dark' || (darkMode() === 'auto' && !!(darkMq && darkMq.matches));
  const DARK_BG = '#171b21';
  function darkColor(hex, kind) {
    const x = hex.length === 4 ? hex.slice(1).replace(/./g, '$&$&') : hex.slice(1, 7), [R, G, B] = [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16) / 255);
    const mx = Math.max(R, G, B), mn = Math.min(R, G, B), c = mx - mn, l = (mx + mn) / 2, gray = c < (kind === 'text' ? 0.11 : 0.035), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const h = !c ? 0 : (mx === R ? ((G - B) / c + 6) % 6 : mx === G ? (B - R) / c + 2 : (R - G) / c + 4) * 60, sat = !c ? 0 : c / (1 - Math.abs(2 * l - 1));
    const out = (H, S, L) => { const a = S * Math.min(L, 1 - L); return '#' + [0, 8, 4].map(n => { const k = (n + H / 30) % 12; return Math.round((L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, '0'); }).join(''); };
    if (kind === 'text') return l > 0.82 ? hex : gray ? out(212, 0.16, clamp(0.92 - Math.max(0, l - 0.14) * 0.72, 0.5, 0.92)) : out(h, clamp(sat * 0.9, 0.35, 0.85), 0.72);
    if (kind === 'line') return gray ? (l > 0.97 ? DARK_BG : l > 0.65 ? out(214, 0.12, 0.23 + (1 - l) * 0.6) : out(214, 0.1, 0.52)) : l > 0.65 ? out(h, clamp(sat * 0.5, 0.2, 0.42), 0.34) : out(h, clamp(sat * 0.8, 0.25, 0.7), 0.56);
    if (/^#f3f4f6$/i.test(hex)) return '#0d1014';   // 넓은 화면의 바깥 배경: 카드보다 어둡게
    if (gray) return l > 0.99 ? DARK_BG : l > 0.65 ? out(214, 0.15, 0.115 + (1 - l) * 1.05) : l < 0.3 ? out(214, 0.12, 0.27) : hex;
    if (l > 0.935) return out(h, clamp(sat * 0.4, 0.16, 0.34), 0.14 + (1 - l) * 0.6);   // 넓은 안내 상자
    return l > 0.55 ? out(h, clamp(sat * 0.55, 0.22, 0.45), 0.165 + (1 - l) * 0.35) : out(h, sat, Math.max(l, 0.34));
  }
  // 파랑·보라는 같은 밝기 값이어도 눈에 어둡게 보임 → 카드 바탕과의 대비가 기준에 닿을 때까지 흰색을 섞음 (글자 10.5 · 선 5.2 · 채운 바탕 2.75, 초록·청록은 이미 넘어서 거의 그대로)
  const rgbOf = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const lumOf = h => { const f = rgbOf(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const darkTheme = (c, kind, i) => { const base = darkColor(c, kind); if (lumOf(c) > 0.2) return base;   // 연한 색(칩 바탕 등)은 그대로
    const need = kind === 'text' ? 10.5 : kind === 'line' ? 5.2 : i ? 3.1 : 2.75, bg = lumOf(DARK_BG) + 0.05; let x = base;
    for (let t = 0.01; (lumOf(x) + 0.05) / bg < need && t < 0.9; t += 0.01) x = '#' + rgbOf(base).map(v => Math.round(v * (1 - t) + 255 * t).toString(16).padStart(2, '0')).join('');
    return x; };
  const kindOf = p => (/^(color|fill|stroke|accent-color)$/.test(p) ? 'text' : /^(border|outline|box-shadow|scrollbar)/.test(p) ? 'line' : 'bg');
  function darkCss(css) {
    return css.replace(/([a-z-]+)(\s*:\s*)([^;{}]*)/g, (all, p, colon, v) => {
      if (p.startsWith('--') || !/#[0-9a-fA-F]{3,6}\b|var\(--tc|rgba\(/.test(v)) return all.replace('color-scheme: light', 'color-scheme: dark');
      const k = p === 'stroke' && /#[de]/i.test(v) ? 'line' : kindOf(p);   // 그래프 눈금선
      return p + colon + v.replace(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g, c => ((p === 'fill' || p === 'stroke') && /^#f{3,6}$/i.test(c) ? DARK_BG : darkColor(c, k)))
        .replace(/var\(--(tc[\w-]*)\)/g, k === 'bg' ? 'var(--$1)' : k === 'text' ? 'var(--$1-x)' : 'var(--$1-y)')
        .replace(/rgba\(255,\s*255,\s*255,\s*(0|\.9\d*)\)/g, 'rgba(23,27,33,$1)').replace(/rgba\(0,\s*0,\s*0,\s*\.(\d+)\)/g, (m, a) => (k === 'line' ? `rgba(0,0,0,${Math.min(0.7, ('0.' + a) * 3).toFixed(2)})` : m));
    });
  }
  const themeId = () => { const t = GM_getValue(THEME_KEY, ''); return THEMES[t] ? t : 'navy'; };
  const tc = c => { const t = THEMES[themeId()][1]; return t ? t[Object.keys(THEME_VARS).indexOf(c)] || c : c; };   // 초록 테마의 색 → 지금 테마의 색
  const withTheme = url => (themeId() === 'green' ? url : url + '&t=' + themeId()) + (avgMode() ? '&w=g' : '');   // 공유 페이지도 같은 색으로
  function openSettings() {
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    capturing = false;
    const close = () => { if (capturing) { capturing = false; showToast('단축키 변경을 취소했습니다.', 1500); } m.remove(); };   // 12/25: 단축키를 바꾸다 창을 닫으면 입력 대기도 끝냄
    const fabChk = el('input', { type: 'checkbox' }); fabChk.checked = !!GM_getValue(FAB_KEY, fabDefault());
    if (!canHideFab()) { fabChk.checked = true; fabChk.disabled = true; }
    fabChk.addEventListener('change', () => { GM_setValue(FAB_KEY, fabChk.checked); applyFab(); showToast(fabChk.checked ? '화면 버튼을 켰습니다.' : `화면 버튼을 숨겼습니다. ${comboText(getShortcut())}${HAS_MENU ? ' 또는 Tampermonkey 메뉴' : ''}로 열 수 있습니다.`, 2500); });
    const keyText = el('b', { text: comboText(getShortcut()) });
    const row = (label, ...kids) => el('div', { class: 'set-row' }, el('div', { class: 'set-l', text: label }), el('div', { class: 'set-v' }, ...kids));
    const themeRow = () => {
      const bs = Object.entries(THEMES).map(([id, [n, p]]) => el('button', { class: 'thm', title: n + (id === 'navy' ? ' (기본)' : ''), onclick: () => {
        GM_setValue(THEME_KEY, id); applyTheme(); mark();
        if (!__pccSiteRun) { const o = m.querySelector('.fabset'); if (o) o.replaceWith(fabRow()); }   // '화면 버튼' 첫 색도 새 테마 색으로
      } }, el('i', { style: 'background:' + (p ? p[0] : '#375623') }), el('span', { text: n })));
      const mark = () => bs.forEach((b, i) => b.classList.toggle('on', Object.keys(THEMES)[i] === themeId()));
      mark();
      return row('테마 색', el('div', { class: 'thms' }, ...bs), el('div', { class: 'hint', text: '바로 적용됩니다. 내보내는 이미지·표와 공유 링크도 같은 색으로 나갑니다.' }));
    };
    const darkRow = () => {
      const L = [['', '밝게', '#ffffff'], ['dark', '어둡게', DARK_BG], ['auto', '기기 설정', 'linear-gradient(135deg, #ffffff 50%, ' + DARK_BG + ' 50%)']];
      const bs = L.map(([id, n, c]) => el('button', { class: 'thm', title: id === 'auto' ? '휴대폰·PC의 어두운 모드를 따라감' : n, onclick: () => { GM_setValue(DARK_KEY, id); applyTheme(); mark(); } }, el('i', { style: 'background:' + c + ';box-shadow:0 0 0 1px #8b949e' }), el('span', { text: n })));
      const mark = () => bs.forEach((b, i) => b.classList.toggle('on', L[i][0] === darkMode()));
      mark();
      return row('화면 밝기', el('div', { class: 'thms' }, ...bs), el('div', { class: 'hint', text: '내보내는 이미지·표와 공유 링크는 항상 밝은 화면으로 나갑니다.' }));
    };
    const avgRow = () => {
      const L = [['', '부품 평균'], ['game', '게임 성능 비중']];
      const bs = L.map(([id, n]) => el('button', { type: 'button', text: n, onclick: () => { GM_setValue(AVG_KEY, id); mark(); applyTitle(); render(); } }));
      const mark = () => bs.forEach((b, i) => { const on = L[i][0] === avgMode(); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      mark();
      return row('성능 점수 계산', el('div', { class: 'seg' }, ...bs),
        el('div', { class: 'hint', text: `부품 평균: 모든 부품을 똑같이 평균 (기본) / 게임 성능 비중: 그래픽카드 ${PCC.GAME_W['그래픽카드']}, CPU ${PCC.GAME_W.CPU}, 나머지 ${100 - PCC.GAME_W['그래픽카드'] - PCC.GAME_W.CPU}` }),
        el('div', { class: 'hint', text: '이미지·글·공유 링크에도 고른 방식으로 나갑니다.' }));
    };
    const picsRow = () => {
      const c = el('input', { type: 'checkbox' }); c.checked = picsOn();
      c.addEventListener('change', () => { GM_setValue(PICS_KEY, c.checked); render(); });
      return row('제품 사진', el('label', { class: 'set-chk' }, c, ' 부품 검색·상세·비교에 사진 보이기'), el('div', { class: 'hint', text: '사진은 다나와에서 바로 불러옵니다. 데이터를 아끼려면 끄세요.' }));
    };
    const fabRow = () => {
            const st = fabStyle(), save = patch => { GM_setValue(FABSTYLE_KEY, Object.assign(fabStyle(), patch)); styleFab(); if (typeof placeFab === 'function') placeFab(); };
            const txt = el('input', { type: 'text', value: st.text || '', placeholder: '완본체 계산기', maxlength: '12', style: 'width:130px' });
            txt.addEventListener('input', () => save({ text: txt.value }));
            const COLORS = [[tc('#375623'), '테마 색과 같게'], ['#1f6feb', '파랑'], ['#8250df', '보라'], ['#cf222e', '빨강'], ['#d4a72c', '노랑'], ['#24292f', '검정'], ['#ffffff', '흰색']];
            const pick = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(st.color || '') ? st.color : tc('#375623'), title: '직접 고르기', style: 'width:32px;height:24px;padding:0;border:none;background:none' });
            pick.addEventListener('input', () => save({ color: pick.value }));
            const sw = COLORS.map(([c, n]) => el('button', { class: 'btn ghost sm', title: n, style: `width:24px;height:24px;padding:0;background:${c};border:1px solid #d0d7de`, onclick: () => { pick.value = c; save({ color: c === tc('#375623') ? '' : c }); } }));
            const size = el('select', {}, ...[['s', '작게'], ['m', '보통'], ['l', '크게']].map(([v, n]) => el('option', { value: v, text: n })));
            size.value = st.size || 'm'; size.addEventListener('change', () => save({ size: size.value === 'm' ? '' : size.value }));
            // 1.1.24: 오른쪽으로 갈수록 더 투명하게 (슬라이더 = 투명도 0~60, 저장값은 예전처럼 불투명도 alpha 40~100)
            const alpha = el('input', { type: 'range', min: '0', max: '60', step: '10', value: String(100 - (st.alpha || 100)), style: 'width:110px;vertical-align:middle' });
            alpha.addEventListener('input', () => save({ alpha: 100 - Number(alpha.value) }));
            const r = row('버튼 꾸미기',
              el('div', {}, '문구 ', txt),
              el('div', { style: 'margin-top:6px;display:flex;gap:4px;align-items:center;flex-wrap:wrap' }, '색상 ', ...sw, pick),
              el('div', { class: 'mt6' }, '크기 ', size, '  투명도 ', alpha),
              el('div', { class: 'mt6' }, el('button', { class: 'btn ghost sm', text: '기본으로', onclick: () => { GM_setValue(FABSTYLE_KEY, null); txt.value = ''; pick.value = tc('#375623'); size.value = 'm'; alpha.value = '0'; styleFab(); if (typeof placeFab === 'function') placeFab(); } })),
              el('div', { class: 'hint', text: '사이트 색과 겹치거나 휴대폰에서 버튼이 클 때 바꿔 보세요. 바로 적용됩니다.' }));
            r.classList.add('fabset'); return r;
    };
    const m = el('div', { class: 'notes-modal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box' },
        el('div', { class: 'notes-hd' }, el('b', { text: '설정' }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        el('div', { class: 'notes-list' },
          themeRow(),
          darkRow(),
          avgRow(),
          picsRow(),
          ...(__pccSiteRun ? [] : [   // 웹 버전은 화면 버튼·단축키가 없어서 테마 색·제품 사진만
          row('화면 버튼', el('label', { class: 'set-chk' }, fabChk, ' 화면에 "완본체 계산기" 버튼 보이기'),
            el('div', { class: 'hint', text: canHideFab() ? '숨기면 단축키나 Tampermonkey 메뉴로만 열 수 있습니다.' : '휴대폰이나 AdGuard처럼 메뉴가 없는 환경에서는 패널을 열 방법이 없어지므로 숨길 수 없습니다.' })),
          siteOffRow(row, close),
          row('원본 시트', el('button', { class: 'btn ghost sm', text: '원본 구글 시트 열기', onclick: () => window.open('https://docs.google.com/spreadsheets/d/' + PCC.SHEET_ID + '/copy', '_blank', 'noopener') }),
            el('div', { class: 'hint', text: '사본 만들기 화면이 열립니다.' })),
          row('버튼 위치', el('button', { class: 'btn ghost sm', text: '처음 위치로', onclick: () => { GM_setValue(FABPOS_KEY, null); placeFab(); showToast('화면 버튼을 오른쪽 아래로 옮겼습니다.', 1500); } }),
            el('div', { class: 'hint', text: '버튼은 끌어서 옮길 수 있고, 옮긴 위치를 기억합니다. 캡처할 때는 버튼을 길게 누르면 15초 동안 숨' + (isTouch ? '깁니다.' : '기고, Alt+Shift+H로 숨기기/다시 보이기를 할 수 있습니다.') })),
          row('스크립트 업데이트',
            el('div', {}, `지금 v${curScriptVer() || '?'}` + (state.latestScript ? (verCmp(state.latestScript, curScriptVer()) > 0 ? ` · 새 버전 v${state.latestScript} 있음` : ' · 최신') : ''), ' ',
              el('button', { class: 'btn sm', text: '업데이트 확인', onclick: () => window.open(UPDATE_URL, '_blank', 'noopener') })),
            el('div', { class: 'hint', text: '그리즈포크 페이지가 열립니다. 스크립트 관리자(탬퍼몽키 등)가 새 버전이면 업데이트, 같으면 재설치 화면을 보여 줍니다.' })),
          fabRow(),
          isTouch ? null : row('단축키', el('span', {}, '지금: ', keyText, ' '),
            el('button', { class: 'btn ghost sm', text: '바꾸기', onclick: () => { capturing = true; showToast('원하는 단축키를 누르세요. 지금: ' + comboText(getShortcut()) + ' (취소: Esc)'); const t = setInterval(() => { if (!capturing) { clearInterval(t); keyText.textContent = comboText(getShortcut()); } }, 300); } }),
            el('div', { class: 'hint', text: '아무 페이지에서나 이 단축키로 패널을 열고 닫습니다. 다른 기능과 겹치면 바꿔 주세요. (웨일은 Alt+Shift+P가 겹칩니다)' })),
          null])),   // 데이터 새로고침은 패널 위쪽 버튼으로 (설정에서는 뺌, 11/28)
        el('div', { class: 'btnrow jend' }, el('button', { class: 'btn sm', text: '확인', onclick: close }))));
    panel.append(m); pinModal(m);
  }

  // 분류 배지: '추가/수정'처럼 여러 개면 칸을 나눠 각자 색으로 (2개면 반반, 3개면 3분할)
  const kindBadge = kind => {
    const parts = String(kind).split(/\s*[\/·,]\s*/).filter(Boolean);
    if (parts.length < 2) return el('span', { class: 'notes-kind k-' + kind, text: kind });
    return el('span', { class: 'notes-kind multi' }, parts.map(k => el('span', { class: 'seg k-' + k, text: k })));
  };
  // 패치노트 팝업: [데이터] [스크립트] 탭, 데이터가 항상 맨 앞·기본
  function openNotesModal(dataList, title) {
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    const listView = (list, empty) => {
      if (!list.length) return el('div', { class: 'notes-empty', text: empty });
      const groups = [];
      for (const n of list) { let g = groups.find(x => x.ver === n.ver); if (!g) groups.push(g = { ver: n.ver, date: n.date, rows: [] }); g.rows.push(n); }
      return groups.map(g => el('div', { class: 'notes-ver' },
        el('div', { class: 'notes-vt' }, el('b', { text: g.ver }), el('span', { class: 'muted', text: ' ' + g.date })),
        g.rows.map(r => el('div', { class: 'notes-row' }, r.kind ? kindBadge(r.kind) : null, el('span', { text: r.text })))));
    };
    const tabs = [
      ['데이터', () => listView(dataList, db && db.notes ? '데이터 패치노트가 없습니다.' : '데이터 패치노트는 GitHub 데이터에서만 볼 수 있습니다. 새로고침 후 다시 열어 주세요.')],
      ['스크립트', () => listView(SCRIPT_NOTES, '스크립트 패치노트는 1.0 배포부터 기록합니다.')]];
    const body = el('div', { class: 'notes-list' });
    const link = el('a', { class: 'notes-link', href: NOTES_SHEET_URL, target: '_blank', rel: 'noopener', text: '시트에서 전체 보기 ↗' });
    const tabBtns = tabs.map(([name, view], i) => el('button', { class: 'notes-tab', text: name, onclick: () => show(i) }));
    const show = i => {
      tabBtns.forEach((b, j) => b.classList.toggle('on', i === j));
      const v = tabs[i][1](); body.replaceChildren(...(Array.isArray(v) ? v : [v])); body.scrollTop = 0;
      link.style.visibility = i === 0 ? 'visible' : 'hidden';   // 시트 링크는 데이터 탭에서만
    };
    const close = () => m.remove();
    const m = el('div', { class: 'notes-modal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box' },
        el('div', { class: 'notes-hd' }, el('b', { text: title }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        el('div', { class: 'notes-tabs' }, tabBtns),
        body,
        el('div', { class: 'btnrow jsb aic' }, link,
          el('button', { class: 'btn sm', text: '확인', onclick: close }))));
    panel.append(m); pinModal(m);
    show(0);
  }

  // ----- 화면 틀 -----
  const host = document.createElement('div');
  host.id = 'pcc-host';
  if (__pccSiteRun) { const old = document.getElementById('pcc-host'); if (old) old.remove(); }
  // 1.2.2: 웹 버전은 화면 전체를 덮는 패널 안에서만 스크롤 — 브라우저 확장 등이 바깥 페이지에 강제로 띄우는 빈 스크롤바를 막음
  if (__pccSiteRun) { try { document.documentElement.style.setProperty('overflow', 'hidden', 'important'); document.body.style.setProperty('overflow', 'hidden', 'important'); } catch (e) {} }   // 웹 버전: 먼저 뜬 설치 스크립트 화면은 치움
  const root = host.attachShadow({ mode: 'open' });
  // 유튜브처럼 Trusted Types를 쓰는 사이트는 innerHTML에 글자를 바로 넣으면 막힘 → 이 스크립트 전용 정책으로 감싸서 넣음
  // (정책 이름이 막힌 사이트는 예전처럼 그대로 시도. 사이트 전체에 영향을 주는 'default' 정책은 만들지 않음)
  const ttPolicy = (() => {
    try { if (window.trustedTypes && trustedTypes.createPolicy) return trustedTypes.createPolicy('pcc-calculator', { createHTML: x => x }); } catch (e) { }
    return null;
  })();
  const setHTML = (node, html) => { node.innerHTML = ttPolicy ? ttPolicy.createHTML(html) : html; };
  setHTML(root, `
  <style>
    :host { --r-xs: 4px; --r-sm: 6px; --r-md: 8px; --r-lg: 10px; --r-pill: 999px;
      --fs-xs: 11px; --fs-sm: 12px; --fs-md: 13px; --fs-lg: 14px; --fs-xl: 16px; --fs-2xl: 18px; --fs-3xl: 26px; }   /* 12/24 2차: 모서리·글자 크기 토큰 */
    :host { --tc: #375623; --tc-d: #2d5016; --tc-k: #2b4516; --tc-kb: #3a5a1f; --tc-s: #5b7f3a; --tc-l1: #8fb07a; --tc-l2: #b7cfa6; --tc-b3: #e2efda; --tc-b2: #e6f2df; --tc-b1: #eef6ea; --tc-b0: #f4f8f1; --tc-ln: #edf0eb; --tc-hs: #dfe9d6; --tc-b4: #e7efe1; --tc-b5: #f3f6f1; --tc-a: #1a7f37; --tc-ah: #116329; }   /* 12/25(1.4.2.1): 테마 색 (설정에서 고르면 아래 테마 스타일이 덮어씀) */
    :host { all: initial; color-scheme: light; }
    * { box-sizing: border-box; font-family: 'Pretendard','Malgun Gothic','Apple SD Gothic Neo',sans-serif; }
    .fab { position: fixed; right: 20px; bottom: 20px; touch-action: none; z-index: 2147483646; height: 44px; padding: 0 16px; border-radius: var(--r-pill);
      border: none; background: var(--tc); color: #fff; font-size: var(--fs-md); font-weight: 700; cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,.25); white-space: nowrap; }
    .panel { position: fixed; top: 0; right: 0; z-index: 2147483647; width: 560px; max-width: 100vw; height: 100vh; background: #fff;
      color: #1f2328; box-shadow: -4px 0 18px rgba(0,0,0,.18); display: flex; flex-direction: column; font-size: var(--fs-md); }
    .panel[hidden], .fab[hidden] { display: none; }
    header { background: var(--tc); color: #fff; padding: 10px 12px 0; }
    header .row { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; }
    header h1 { font-size: var(--fs-xl); margin: 0; flex: 1 0 auto; white-space: nowrap; }   /* 제목은 줄바꿈 없이, 자리가 모자라면 버튼이 다음 줄로 */
    header .hbtns { display: flex; gap: 6px; flex-wrap: wrap; margin-left: auto; }
    header .meta { font-size: var(--fs-xs); opacity: .85; margin-top: 4px; line-height: 1.5; }
    header .meta .mrow { display: flex; flex-wrap: wrap; column-gap: 0; } header .meta .mi { white-space: nowrap; } header .meta .mi + .mi::before { content: '·'; margin: 0 6px; }
    header button { background: rgba(255,255,255,.15); color: #fff; border: 1px solid rgba(255,255,255,.35); border-radius: var(--r-sm);
      padding: 3px 8px; font-size: var(--fs-sm); cursor: pointer; }
    header button[data-act=close] { background: #cf222e; border-color: #cf222e; font-weight: 700; } header button[data-act=close]:hover { background: #a40e26; }
    .tabs { display: flex; gap: 2px; margin-top: 8px; }
    .tabs button { flex: 1; border: none; border-radius: 8px 8px 0 0; background: rgba(255,255,255,.12); color: #fff; padding: 7px 4px; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .tabs button.on { background: #fff; color: var(--tc); font-weight: 700; }
    @media (max-width: 440px) { .tabs button { font-size: 12px; padding: 7px 2px; } }
    .controls { padding: 10px 12px; border-bottom: 1px solid #e5e7eb; display: flex; flex-direction: column; gap: 8px; }
    /* 1.1.31: 웹 버전 */
    .panel.web header button[data-act=close] { display: none; }
    .detail .dsub { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; }
    .btn.xs { padding: 2px 7px; font-size: var(--fs-xs); min-height: 0; }
    .detail .bigprice { display: flex; align-items: baseline; gap: 8px; margin: 10px 0 4px; } .detail .bigprice b { font-size: var(--fs-3xl); color: #1f2328; }
    .detail .dnlink { color: var(--tc-a); text-decoration: underline; text-underline-offset: 2px; font-weight: 400; font-size: var(--fs-sm); } .detail .dnlink:hover { color: var(--tc-ah); }
    .detail .dmain { margin: 12px 0 4px; } .detail .dmain .btn { flex: 1; justify-content: center; }
    .layout-split { display: block; } .side[hidden] { display: none; }
    /* 12/24: 넓은 화면 2단 배치는 900px부터 (폴드8 펼침 933 등). 위쪽 머리(제목·탭 한 줄)는 탭 글자가 잘리지 않게 1080px부터 */
    @media (min-width: 850px) {
      .panel:is(.web,.split2), .panel:is(.web,.split2).wide { inset: 0; width: 100vw; height: 100vh; right: 0; background: #f3f4f6; box-shadow: none; }
      .panel.split2, .panel.split2.wide { left: 0; width: auto; }   /* 1.3.0.4: 스크립트 전체화면은 스크롤바 폭만큼 왼쪽이 잘리지 않게 */
      .panel:is(.web,.split2) .notice, .panel:is(.web,.split2) .controls, .panel:is(.web,.split2) .body { width: 100%; max-width: 960px; margin: 0 auto; box-sizing: border-box; background: #fff; }
      .panel:is(.web,.split2)[data-view=build] .notice, .panel:is(.web,.split2)[data-view=build] .controls, .panel:is(.web,.split2)[data-view=build] .body { max-width: 1280px; }
      .panel:is(.web,.split2)[data-view=parts] .controls, .panel:is(.web,.split2)[data-view=parts] .body, .panel:is(.web,.split2)[data-view=saved] .controls, .panel:is(.web,.split2)[data-view=saved] .body { max-width: 1400px; }
      /* 12/25: 본문 스크롤바는 흰 칸 바로 바깥에 — 스크롤바가 있든 없든 위쪽 검색 조건과 오른쪽 끝이 맞게 */
      .panel:is(.web,.split2) { --mw: 960px; } .panel:is(.web,.split2)[data-view=build] { --mw: 1280px; } .panel:is(.web,.split2):is([data-view=parts],[data-view=saved]) { --mw: 1400px; }
      .panel:is(.web,.split2):not(.sideon) .body { --ml: max(0px, calc((100% - var(--mw)) / 2)); max-width: none; margin: 0 0 0 var(--ml); width: min(calc(100% - var(--ml)), calc(var(--mw) + var(--sbw, 0px))); }
      .panel:is(.web,.split2) .body { background: linear-gradient(#fff, #fff) no-repeat 0 0 / calc(100% - var(--sbw, 0px)) 100% border-box; }
      .panel:is(.web,.split2) .body.splitbody { background: transparent; padding: 0; }
      .panel:is(.web,.split2) .body.splitbody .layout-split { --sm: calc(16px - max(0px, (100vw - var(--mw)) / 2)); margin: 16px max(0px, var(--sm) - var(--sbw, 0px)) 16px max(0px, var(--sm)); }   /* 12/25: 화면 폭이 좁아 양옆이 붙으면(폴드 펼침 등) 부품 검색 탭과 같은 16px 여백 */
      .panel:is(.web,.split2) .layout-split { display: grid; grid-template-columns: minmax(0, 1.4fr) 380px; gap: 24px; align-items: start; }
      .panel:is(.web,.split2) .lcol, .panel:is(.web,.split2) .rcol { background: #fff; border: 1px solid #e5e7eb; border-radius: var(--r-lg); overflow: hidden; }
      .panel:is(.web,.split2) .lcol .controls { max-width: none; }
      /* 부품 검색: 목록은 왼쪽, 상세는 오른쪽 고정 칸 */
      .panel:is(.web,.split2).sideon .notice, .panel:is(.web,.split2).sideon .controls, .panel:is(.web,.split2).sideon .body { max-width: none; width: calc(min(1280px, 100vw - 32px) - 404px); margin-left: max(16px, calc((100vw - 1280px) / 2)); margin-right: auto; }
      .panel:is(.web,.split2).sideon .body { width: calc(min(1280px, 100vw - 32px) - 404px + var(--sbw, 0px)); }
      .panel:is(.web,.split2) .side { position: absolute; right: max(16px, calc((100vw - 1280px) / 2)); bottom: 16px; width: 380px; overflow-y: auto; background: #fff; border: 1px solid #e5e7eb; border-radius: var(--r-lg); }
      .panel:is(.web,.split2) .side .back { display: none; } .panel:is(.web,.split2) .side .detail > .dtop { justify-content: space-between !important; margin-bottom: 4px; }
      .panel:is(.web,.split2) .item.cur { background: var(--tc-b1); box-shadow: inset 3px 0 0 var(--tc); }
      .panel:is(.web,.split2) .part.cur { background: var(--tc-b1); box-shadow: inset 3px 0 0 var(--tc); } .panel:is(.web,.split2) .bside { padding: 12px 14px; }
      .panel:is(.web,.split2) table.cmp th:first-child { width: 110px; }
      .panel:is(.web,.split2) .lcol .popts { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
      .panel:is(.web,.split2) .lcol .popts label:has(input:not([type=checkbox])) { display: grid; grid-template-columns: 1fr 72px 84px; align-items: center; gap: 8px; }
      .panel:is(.web,.split2) .lcol .popts label input:not([type=checkbox]) { width: 72px; box-sizing: border-box; }
      .panel:is(.web,.split2) .rcol { position: sticky; top: 16px; max-height: calc(var(--bodyh, calc(100vh - 78px)) - 33px); overflow-y: auto; }   /* 12/24: 보이는 영역 높이(--bodyh)에 맞춤 — 머리말이 두 줄인 폴드에서 끝까지 내릴 때 밀려 올라가던 문제 */
      /* 12/25: 오른쪽 칸 스크롤바 자리를 미리 비워 둠 — 설명을 펼쳐 스크롤바가 생겨도 내용 폭이 그대로 (--sbw = 얇은 스크롤바 폭, 터치 기기는 0) */
      .panel:is(.web,.split2) .side, .panel:is(.web,.split2) .rcol { scrollbar-width: thin; scrollbar-color: #c4cad1 transparent; scrollbar-gutter: stable; }
      .panel:is(.web,.split2) .side > .detail { padding-right: calc(12px - min(var(--sbw, 0px), 10px)); }
      .panel:is(.web,.split2) .rcol:not(.cards) > .sum { padding-right: calc(14px - min(var(--sbw, 0px), 10px)) !important; }
      .panel:is(.web,.split2) .rcol.cards { background: none; border: none; border-radius: 0; display: flex; flex-direction: column; gap: 12px; padding-bottom: 2px; }
      .panel:is(.web,.split2) .rcol.cards > * { background: #fff; border: 1px solid #e5e7eb !important; border-radius: var(--r-lg); margin: 0 !important; flex: none; }
      .panel:is(.web,.split2) .rcol.cards > .sum { padding: 12px 14px !important; }
    }
    @media (min-width: 850px) and (max-width: 1079px) { .panel:is(.web,.split2) .layout-split { grid-template-columns: minmax(0, 1fr) 340px; gap: 16px; } .panel:is(.web,.split2).sideon .notice, .panel:is(.web,.split2).sideon .controls, .panel:is(.web,.split2).sideon .body { width: calc(100vw - 32px - 364px); } .panel:is(.web,.split2).sideon .body { width: calc(100vw - 32px - 364px + var(--sbw, 0px)); } .panel:is(.web,.split2) .side { width: 340px; } }
    @media (min-width: 1080px) {
      .panel:is(.web,.split2) header { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "t tabs b" "m tabs b"; column-gap: 24px; align-items: center;
        min-height: 60px; box-sizing: border-box; padding: 6px max(16px, calc((100vw - 1280px) / 2)) 0; }
      .panel:is(.web,.split2) header .row { display: contents; }
      .panel:is(.web,.split2) header h1 { grid-area: t; flex: none; align-self: end; margin-top: 2px; }
      .panel:is(.web,.split2) header .meta { grid-area: m; margin: 2px 0 6px; align-self: start; }
      .panel:is(.web,.split2) header .hbtns { grid-area: b; margin: 0; }
      .panel:is(.web,.split2) header { padding-bottom: 6px; }
      .panel:is(.web,.split2) header .tabs { grid-area: tabs; align-self: center; margin: 0; justify-self: center; width: 100%; max-width: 680px; gap: 4px; background: rgba(0,0,0,.18); padding: 4px; border-radius: var(--r-pill); box-sizing: border-box; }
      .panel:is(.web,.split2) header .tabs button { border-radius: 999px; background: transparent; padding: 7px 10px; }
      .panel:is(.web,.split2) header .tabs button:hover { background: rgba(255,255,255,.12); } .panel:is(.web,.split2) header .tabs button.on { background: #fff; color: var(--tc); }
    }
    .panel, .notes, .detail { word-break: keep-all; overflow-wrap: break-word; }   /* 1.1.31: 한글 단어 중간에서 줄바꿈하지 않게 */
    input:focus, textarea:focus, select:focus { outline: 2px solid var(--tc); outline-offset: -1px; border-color: var(--tc); }
    input, textarea, select { font-size: var(--fs-md); border: 1px solid #c9ced6; border-radius: var(--r-sm); padding: 6px 8px; background: #fff; color: #1f2328; }
    .controls input { width: 100%; padding: 8px 10px; }
    textarea { width: 100%; min-height: 96px; resize: vertical; line-height: 1.45; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { border: 1px solid #c9ced6; background: #fff; border-radius: var(--r-pill); padding: 3px 9px; font-size: var(--fs-sm); cursor: pointer; color: #1f2328; }
    .chip.on { background: var(--tc); border-color: var(--tc); color: #fff; }
    /* 1.1.31: 부품 검색 분류 5×2 균등 칸, 선택 안 한 칸은 테두리 없이 연한 회색 */
    .chips.catgrid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px 8px; margin-top: 8px; }
    .catgrid .chip { border-color: transparent; background: #f1f3f5; border-radius: var(--r-md); padding: 6px 2px; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .catgrid .chip:hover { background: #e6e9ed; } .catgrid .chip.on { background: var(--tc); color: #fff; }
    @media (max-width: 480px) { .chips.catgrid { gap: 5px; } .catgrid .chip { font-size: 11px; padding: 6px 0; letter-spacing: -.3px; } }
    @media (max-width: 360px) { .chips.catgrid { gap: 4px; } .catgrid .chip { font-size: 10px; letter-spacing: -.5px; } }
    .sbox { position: relative; display: flex; align-items: center; }
    .sbox .sicon { position: absolute; left: 9px; color: #8c959f; font-size: 19px; pointer-events: none; line-height: 1; }
    .sbox input[type=search] { padding-left: 32px; padding-right: 30px; }
    .sbox input[type=search]::-webkit-search-cancel-button { display: none; }
    .sbox .sclear { position: absolute; right: 6px; border: none; background: #e6e9ed; color: #57606a; width: 20px; height: 20px; border-radius: 50%; cursor: pointer; padding: 0; line-height: 20px; font-size: var(--fs-md); }
    .sbox .sclear[hidden] { display: none; }
    .btn { border: 1px solid var(--tc); background: var(--tc); color: #fff; border-radius: var(--r-sm); padding: 6px 12px; font-size: var(--fs-md); cursor: pointer; }
    .btn.ghost { background: #fff; color: var(--tc); }
    .btn.sm { padding: 3px 8px; font-size: var(--fs-sm); }
    .btnrow { display: flex; gap: 6px; flex-wrap: wrap; }
    .btn { white-space: nowrap; } .btnrow > .btn, .btnrow > label { flex: none; }
    .btnrow > span.hint { flex-basis: 100%; margin-top: 2px; }   /* 버튼 줄의 안내 문구는 항상 버튼 아래 줄로 (버튼 글자가 쪼개지지 않게) */
    .body { flex: 1; overflow-y: auto; }
    /* 12/25: 내용이 길어져 스크롤바가 생겨도 폭이 바뀌지 않게 — 얇은 스크롤바 + 자리 미리 비움 */
    .body, .cmpwrap, .notes-list, .filters .vpop { scrollbar-width: thin; scrollbar-color: #c4cad1 transparent; scrollbar-gutter: stable; }
    /* 1.2.0: 낮은 창(폴드 가로 분할·키보드가 올라온 화면 등): 머리글은 한 줄로 줄여 위에 고정, 검색 조건은 목록과 함께 스크롤 */
    @media (max-height: 520px) {
      .panel:not(.web) { overflow-y: auto; }
      .panel:not(.web) header { position: sticky; top: 0; z-index: 3; padding-top: 6px; }
      .panel:not(.web) header .meta { display: none; }
      .panel:not(.web) .tabs { margin-top: 4px; }
      .panel:not(.web) .body { flex: none; overflow: visible; }
      /* 12/26: 웹 버전도 (휴대폰을 가로로 눕히면 입력칸이 길어져 '부품 찾기'가 화면 밖으로 밀리고 스크롤도 안 되던 문제). 계산기·파워 2단은 왼쪽·오른쪽 칸이 따로 스크롤되므로 그대로 */
      .panel.web:not(:has(> .body.splitbody)) { overflow-y: auto; }
      .panel.web:not(:has(> .body.splitbody)) header { position: sticky; top: calc(-1 * var(--hdtabs, 0px)); z-index: 4; }
      .panel.web:not(:has(> .body.splitbody)) > .body { flex: none; overflow: visible; }
      .panel.web:not(:has(> .body.splitbody)) .cmpwrap.fit table.cmp tr:first-child th { top: calc(var(--tabh, 0px) - 1.5px); }   /* 비교표 머리줄은 탭 줄 바로 아래에 고정 */
      .panel:is(.web,.split2).sideon .side { position: fixed; bottom: 8px; }   /* 부품 검색 2단: 목록을 내려도 오른쪽 상세는 제자리 (위쪽 위치는 placeSide) */
    }
    .msg { padding: 14px 12px; color: #57606a; line-height: 1.5; white-space: pre-line; }
    .msg.qgone { padding: 10px 12px 4px; overflow-wrap: anywhere; }
    .msg.qgone .btn { white-space: nowrap; }
    .hint { font-size: var(--fs-sm); color: #6e7781; line-height: 1.45; white-space: pre-line; }   /* 12/24: 문장마다 줄을 나눈 안내(\n)를 그대로 */
    .err { color: #b42318; }
    .item { padding: 9px 12px; border-bottom: 1px solid #f0f1f3; cursor: pointer; display: flex; gap: 8px; align-items: baseline; }
    .item:hover { background: var(--tc-b0); }
    .cat { font-size: var(--fs-xs); color: var(--tc); background: var(--tc-b3); border-radius: var(--r-xs); padding: 1px 5px; white-space: nowrap; }
    .item .nm { flex: 1; }
    .item { position: relative; } .item .qadd { flex: none; align-self: center; height: 26px; border: 1px solid #d0d7de; border-radius: var(--r-sm); background: #fff; color: #57606a; font-size: var(--fs-sm); font-weight: 500; cursor: pointer; padding: 0 8px; white-space: nowrap; } .item:hover .qadd { border-color: var(--tc-l1); color: var(--tc); } .item .qadd:hover { background: var(--tc-b1); border-color: var(--tc); color: var(--tc); }
    .item .qmenu.up { top: auto; bottom: 100%; } .item .qmenu { position: absolute; right: 8px; top: 100%; z-index: 20; display: flex; gap: 4px; padding: 6px; background: #fff; border: 1px solid #d0d7de; border-radius: var(--r-sm); box-shadow: 0 4px 12px rgba(0,0,0,.12); }
    .pr { white-space: nowrap; font-weight: 600; }
    .muted { color: #8b949e; font-weight: 400; }
    .detail { padding: 12px; }
    .back { background: none; border: none; color: var(--tc); cursor: pointer; padding: 0; font-size: var(--fs-md); margin-bottom: 8px; }
    .detail h2 { font-size: var(--fs-xl); margin: 6px 0 10px; line-height: 1.4; }
    .sec { margin: 14px 0 6px; font-weight: 700; font-size: var(--fs-md); }
    table { width: 100%; border-collapse: collapse; font-size: var(--fs-md); }
    td, th { font-size: var(--fs-md); border-bottom: 1px solid #eef0f2; padding: 6px 4px; text-align: left; vertical-align: top; line-height: 1.45; }
    th { color: #57606a; font-weight: 500; width: 38%; }
    .num { text-align: right; white-space: nowrap; }
    .scores { display: flex; gap: 8px; }
    .score { flex: 1; background: #f6f8fa; border-radius: var(--r-md); padding: 8px; text-align: center; }
    .score b { display: block; font-size: var(--fs-2xl); margin-top: 2px; }
    .detail table.prices td.num { font-size: var(--fs-2xl); font-weight: 700; vertical-align: middle; }   /* 상세 화면 최저가: 점수와 같은 크기 */
    .detail table.prices td, .detail table.prices th { vertical-align: middle; }
    .detail table.prices .tag { font-size: var(--fs-xs); font-weight: 400; }
    .samefrom { font-size: var(--fs-xs); color: #4b5563; text-decoration: none; flex-basis: 100%; }
    a.samefrom:hover { text-decoration: underline; }
    .samefrom.sub { color: #b45309; font-weight: 600; }
    .detail table.prices .samefrom { font-weight: 400; }
    .note { background: #fff8e6; border: 1px solid #f2d48a; border-radius: var(--r-sm); padding: 8px; line-height: 1.5; white-space: pre-wrap; }
    a.link { display: inline-block; margin-top: 12px; color: #fff; background: var(--tc); padding: 6px 12px; border-radius: var(--r-sm); text-decoration: none; }
    .tag { font-size: var(--fs-xs); color: #8b5e00; background: #fff1cc; border-radius: var(--r-xs); padding: 0 4px; margin-left: 4px; }
    .part { padding: 10px 12px; border-bottom: 1px solid #eef0f2; }
    .part .top { display: flex; gap: 6px; align-items: center; }
    .part select.cand { flex: 1; min-width: 0; }
    .part .sub span:has(> select), .part .sub span:has(> span > select), .part .sub select { max-width: 100%; min-width: 0; }
    .part .sub { display: flex; gap: 6px; align-items: center; margin-top: 6px; flex-wrap: wrap; }
    .part .sub .pr { margin-left: auto; font-size: var(--fs-lg); }
    .part .sub .scorebox { margin-left: auto; display: inline-flex; gap: 4px; }
    .part .sub .scorebox + .pr { margin-left: 8px; }
    .sc { font-size: var(--fs-xs); padding: 1px 6px; border-radius: var(--r-lg); background: #eef0f2; color: #57606a; white-space: nowrap; font-weight: 600; }
    .sc.hi { background: #dafbe1; color: #1a7f37; } .sc.mid { background: #fff8c5; color: #7d5600; } .sc.lo { background: #ffebe9; color: #cf222e; }
    .sum label.asm { display: inline-flex; gap: 4px; align-items: center; cursor: pointer; } .sum label.asm input { width: auto; margin: 0; }
    .sum .line.sub { margin-top: -2px; }
    .sopts { display: flex; gap: 6px; align-items: center; margin-top: 8px; flex-wrap: wrap; justify-content: space-between; }
    .sopts .sleft { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .sopts input[type=checkbox] { accent-color: var(--tc); }
    .sopts select, .sopts input.maxprice { font-size: var(--fs-sm); padding: 4px 6px; height: 28px; box-sizing: border-box; border: 1px solid #d0d7de; border-radius: var(--r-sm); }
    .sopts select { width: auto; } .sopts input.maxprice { width: 110px; flex: none; }
    .sopts label { display: inline-flex; gap: 4px; align-items: center; white-space: nowrap; } .sopts input[type=checkbox] { width: auto; margin: 0; flex: none; }
    .item.rank .rk { flex: none; width: 22px; text-align: right; color: #8b949e; font-size: var(--fs-sm); font-weight: 700; }
    .item .scorebox { display: inline-flex; gap: 3px; flex: none; }
    .seg { display: inline-flex; border: 1px solid #d0d7de; border-radius: var(--r-sm); overflow: hidden; }
    .seg button { border: none; background: #fff; padding: 4px 10px; font-size: var(--fs-sm); cursor: pointer; color: #57606a; font-family: inherit; }
    .seg button.on { background: var(--tc); color: #fff; }
    .scard { margin: 8px 12px; padding: 10px 12px; background: #f6f8fa; border-left: 4px solid var(--tc); border-radius: var(--r-sm); }
    .scard .shead { display: flex; gap: 6px; align-items: center; margin-bottom: 6px; } .scard .snm { font-weight: 700; flex: 1; min-width: 0; }
    .sgrid { display: grid; grid-template-columns: max-content 1fr; gap: 3px 10px; font-size: var(--fs-sm); }
    .sgrid .sk { color: #57606a; font-weight: 600; white-space: nowrap; } .sgrid .sv { line-height: 1.45; word-break: keep-all; } .sgrid .sv.empty { color: #b0b7bf; }
    .filters { margin-top: 6px; }
    .filters .frow { display: grid; grid-template-columns: minmax(0, 1.25fr) 88px minmax(0, 1fr) 22px; gap: 4px; align-items: center; margin-bottom: 4px; }
    .filters select, .filters input { font-size: var(--fs-sm); padding: 4px 6px; border: 1px solid #d0d7de; border-radius: var(--r-sm); min-width: 0; width: 100%; height: 28px; box-sizing: border-box; }
    .filters select { text-overflow: ellipsis; white-space: nowrap; overflow: hidden; }
    .filters .vwrap { position: relative; min-width: 0; display: flex; } .filters .vwrap input { flex: 1; width: 100%; text-overflow: ellipsis; }
    .filters .vopt .ck { display: inline-block; width: 16px; color: var(--tc); }
    @media (max-width: 520px) { .filters .frow { grid-template-columns: 88px minmax(0, 1fr) 22px; } .filters .frow select:first-child { grid-column: 1 / 3; grid-row: 1; }
      .filters .frow > .x { grid-column: 3; grid-row: 1; } .filters .frow select:nth-child(2) { grid-column: 1; grid-row: 2; } .filters .frow .vwrap { grid-column: 2; grid-row: 2; } }
    /* 좁은 화면: 추천 목록은 이름·가격을 첫 줄, 점수는 이름 아래 줄로 (이름이 세로로 쪼개지지 않게) */
    @media (max-width: 480px) { .item.rank { flex-wrap: wrap; row-gap: 3px; } .item.rank .nm { flex: 1 1 0; min-width: 0; } .item.rank .pr { order: 1; }
      .item.rank .scorebox { order: 2; flex-basis: 100%; padding-left: 30px; }
      .item.withsc { flex-wrap: wrap; row-gap: 3px; align-items: flex-start; } .item.withsc .nm { flex: 1 1 0; min-width: 0; } .item.withsc .pr, .item.withsc .qadd { order: 1; align-self: flex-start; } .item.withsc .scorebox { order: 2; flex-basis: 100%; } }
    /* 아주 좁은 화면(폴드 커버 등): 탭은 가로로 밀어서 보기 */
    @media (max-width: 340px) { .tabs { overflow-x: auto; scrollbar-width: none; } .tabs button { flex: none; padding: 7px 8px; font-size: 12px; } header .hbtns { gap: 4px; } header .hbtns button { padding: 3px 6px; font-size: 11px; } }
    .filters .vpop { display: none; position: absolute; top: 100%; right: 0; min-width: 100%; width: max-content; max-width: 320px; z-index: 30; max-height: 220px; overflow-y: auto; background: #fff; border: 1px solid #d0d7de; border-radius: var(--r-sm); box-shadow: 0 4px 12px rgba(0,0,0,.12); margin-top: 2px; }
    .filters .vpop.on { display: block; }
    .filters .vopt { padding: 5px 8px; font-size: var(--fs-sm); cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .filters .vopt:hover, .filters .vopt.hi { background: var(--tc-b1); } .filters .vopt.cur { font-weight: 700; color: var(--tc); }
    .filters .faddrow { display: flex; gap: 4px; align-items: center; margin-top: 2px; }
    .filters .fadd { flex: 1; height: 28px; box-sizing: border-box; border: 1px dashed var(--tc-l1); border-radius: var(--r-sm); background: none; color: var(--tc); font-size: var(--fs-sm); cursor: pointer; }
    .filters .fadd:hover { background: var(--tc-b1); }
    .filters .finfo { flex: none; width: 28px; height: 28px; border: none; background: none; color: #57606a; font-size: var(--fs-lg); cursor: pointer; padding: 0; }
    .filters .fhint { font-size: var(--fs-xs); color: #8b949e; line-height: 1.4; margin: 2px 0 4px 2px; }
    .fhelp .notes-kind { flex: none; min-width: 72px; text-align: center; box-sizing: border-box; }
    .filters .frowhint { margin: -2px 0 6px 4px; }
    .filters .x { border: none; background: none; color: #8b949e; cursor: pointer; font-size: var(--fs-xl); padding: 0; width: 22px; height: 28px; }
    .panel.wide { width: min(980px, 100vw); }
    .saved { padding: 10px 12px; border-bottom: 1px solid #eef0f2; } .saved .srow { display: flex; gap: 8px; align-items: center; font-weight: 700; }
    .saved .sub2 { font-size: var(--fs-sm); color: #57606a; margin-top: 3px; line-height: 1.45; }
    .good { color: #1a7f37; } .bad { color: #cf222e; } .warnc { color: #9a6700; } .muted { color: #8b949e; }
    .cmpwrap { overflow: auto; max-height: 78vh; padding: 0 calc(12px - min(var(--sbw, 0px), 10px)) 0 12px; margin: 8px 0 16px; }   /* 1.1.30: 표 안에서 세로로 스크롤해야 머리줄이 고정됨 */
    table.cmp tr:first-child th { position: sticky; top: 0; z-index: 2; box-shadow: inset 0 -1px 0 #e5e7eb; } table.cmp th:first-child { position: sticky; left: 0; z-index: 1; } table.cmp tr:first-child th:first-child { z-index: 3; }
    .cmpwrap.fit table.cmp tr:first-child th { top: -1.5px; }
    table.estcmp.one tr:first-child th:has(.btn) { padding: 0 8px; height: 36px; vertical-align: middle; } table.estcmp.one .enm { display: inline-block; white-space: nowrap; vertical-align: middle; } table.estcmp.one tr:first-child th .mvrow { left: auto; bottom: 0; top: 0; }
    .cmpwrap.fit { overflow: visible; max-height: none; padding: 0 12px; }
    table.cmp { border-collapse: collapse; width: 100%; font-size: 12px; table-layout: fixed; }
    table.cmp th, table.cmp td { border: 1px solid #e5e7eb; padding: 6px 8px; vertical-align: top; text-align: left; }
    table.cmp tr:first-child th { background: var(--tc-b3); font-size: 13px; } table.cmp th:first-child { width: 84px; background: #f6f8fa; }
    table.cmp td.diff .cn { font-weight: 700; } table.cmp .cs { color: #57606a; margin-top: 2px; } table.cmp .cp + .cp { margin-top: 6px; }
    table.cmp tr.sumr td { font-weight: 600; } table.cmp td.best { background: #dafbe1; color: #1a7f37; } table.cmp td .bs { background: #dafbe1; color: #1a7f37; border-radius: 3px; padding: 0 3px; }
    table.cmp tr.drow td { font-weight: 600; } table.cmp tr.drow th { background: #fff4cc; box-shadow: inset 3px 0 0 #e3b341; }   /* 1.2.2: 다른 줄은 이름 칸만 노랑(왼쪽 선) + 값 굵게 — 표 전체가 노랗지 않게 */
    table.cmp td.plist { font-weight: 400 !important; } table.cmp td.plist .cm { color: #6b7280; } table.cmp td.plist .uq { font-weight: 700; border-radius: 3px; padding: 0 1px 0 3px; }
    table.cmp td.pl-minus .uq { background: #fde8e8; color: #8b1a1a; } table.cmp td.pl-plus .uq { background: #e3f2dc; color: #2d5016; }
    table.cmp tr:not(.drow):not(.sumr) td:not(.best):not(.plist) { color: #6b7280; }   /* 1.2.2: 같은 값 줄은 회색으로 낮춤 */
    table.cmp .replink { color: var(--tc); font-weight: 600; } table.cmp .clab { color: #6b7280; font-weight: 400; }
    table.cmp tr:first-child th:has(.btn) { padding-bottom: 40px; padding-right: 26px; } table.cmp tr:first-child th .x { position: absolute; top: 6px; right: 6px; }
    table.cmp td.iss-none { color: #8c959f; font-weight: 400 !important; } table.cmp td.iss-yes { color: #cf222e; } table.cmp td.diff:not(.best) { background: #fff8e1; } table.cmp td.diff.tn1 { background: #e6f1fc; } table.cmp td.diff.tn2 { background: #f1e9fb; } table.cmp td.diff.tn3 { background: #fdeadf; } table.cmp tr:first-child th .mvrow { position: absolute; left: 8px; right: 8px; bottom: 8px; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; } .mvrow .mvb { margin-left: auto; display: inline-flex; gap: 3px; } .mvrow .mvb .btn { padding: 2px 6px; font-size: 10px; min-height: 26px; } .mvrow .mvb .btn:disabled { opacity: .3; cursor: default; } @media (max-width: 1000px) { table.cmp tr:first-child:has(th:nth-child(6)) th:has(.btn) { padding-bottom: 72px; } }   /* 견적에 담기 버튼 높이 맞춤 */ table.cmp tr:first-child th a { color: var(--tc-a); font-weight: 700; } table.cmp th .x { border: none; background: none; color: #8c959f; cursor: pointer; padding: 0 2px; } .cmpwrap + .cmpwrap { margin-top: 14px; }
    .answer { padding: 12px; background: #f6f8fa; border-bottom: 1px solid #e5e7eb; }
    .answer .ans-part { display: flex; gap: 6px; align-items: center; margin-bottom: 6px; } .answer .ans-part .info { font-size: var(--fs-md); font-weight: 700; text-align: left; }
    .answer table { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); } .answer th { text-align: left; color: #57606a; font-weight: 600; padding: 3px 8px 3px 0; width: 34%; vertical-align: top; }
    .answer td { padding: 3px 0; line-height: 1.45; }
    .compat .ci { display: flex; gap: 8px; align-items: flex-start; padding: 5px 0; }
    .compat .ic { flex: none; width: 18px; height: 18px; border-radius: 50%; font-size: var(--fs-xs); font-weight: 700; display: flex; align-items: center; justify-content: center; color: #fff; margin-top: 1px; }
    .compat .bad .ic { background: #cf222e; } .compat .warn .ic { background: #bf8700; } .compat .ok .ic { background: #1a7f37; } .compat .note .ic { background: #0969da; }
    .compat .ct { font-weight: 600; } .compat .bad .ct { color: #cf222e; } .compat .warn .ct { color: #9a6700; }
    .compat .cd { font-size: var(--fs-sm); color: #57606a; line-height: 1.45; white-space: pre-line; }   /* 1.2.2: 문장마다 줄바꿈(\n) */
    .compat details { margin-top: 4px; } .compat summary { cursor: pointer; font-size: var(--fs-sm); color: #57606a; }
    .sum .avg { font-weight: 700; }
    .sum.pline1 { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: var(--fs-md); cursor: pointer; border-top: 1px solid #e5e7eb; padding: 8px 12px; } .sum.pline1:hover { background: var(--tc-b1); } .pline1 .plink { color: #0969da; font-size: var(--fs-sm); flex: none; }
    .sum.power { display: block; border-top: 1px solid #e5e7eb; }
    .power details summary { cursor: pointer; font-size: var(--fs-md); } .power .pload { font-size: var(--fs-2xl); color: #24292f; }
    .power .pline { display: grid; grid-template-columns: 72px 1fr auto; gap: 6px; font-size: var(--fs-sm); padding: 2px 0 2px 14px; } .power .pline b { text-align: right; }
    .power .ptiles { display: grid; gap: 6px; margin: 8px 0 6px; }
    .power .ptile { background: #fff; border: 1px solid #e5e7eb; border-radius: var(--r-md); padding: 6px 8px; text-align: center; position: relative; }
    .power .ptile.cur { background: var(--tc-b1); padding-top: 13px; } .power .ptile .pcur { position: absolute; top: -9px; left: 50%; transform: translateX(-50%); background: var(--tc); color: #fff; font-size: var(--fs-xs); padding: 1px 7px; border-radius: var(--r-pill); white-space: nowrap; }
    .power .ptiles { margin-top: 12px; }
    .power .ptile.main { border: 2px solid var(--tc); } .power .pl { font-size: var(--fs-sm); color: #57606a; } .power .pv { font-size: var(--fs-2xl); font-weight: 700; color: var(--tc); } .power .pd { font-size: var(--fs-xs); color: #8b949e; }
    .power .pnow { font-size: var(--fs-md); font-weight: 600; margin: 2px 0 6px; }
    .power .popts { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; font-size: var(--fs-sm); margin-bottom: 4px; }
    .power .popts input[type=number] { width: 48px; height: 26px; padding: 2px 4px; border: 1px solid #d0d7de; border-radius: var(--r-sm); text-align: right; } .power .popts label { display: inline-flex; align-items: center; gap: 4px; }
    .sum.scores { display: block; border-top: none; padding-bottom: 8px; } .scores .sgrid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .scores .stile { background: #fff; border: 1px solid #e5e7eb; border-radius: var(--r-md); padding: 8px 10px; text-align: center; }
    /* 1.2.0: 구성 안내·추천 점수 기준표 */
    .verdict { margin-top: 8px; border-radius: var(--r-md); padding: 8px 10px; border: 1px solid #e5e7eb; background: #fff; }
    .verdict .vt { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; } .verdict .vt b { font-size: var(--fs-lg); }
    .verdict.go { border-color: #a7d8b4; background: #f0faf3; } .verdict.go .vt b { color: #1a7f37; }
    .verdict.ok { border-color: #ead9a0; background: #fffbea; } .verdict.ok .vt b { color: #7d5600; }
    .verdict.hold { border-color: #d0d7de; background: #f6f8fa; } .verdict.hold .vt b { color: #57606a; }
    .verdict.change { border-color: #f2b8b5; background: #fff5f4; } .verdict.change .vt b { color: #cf222e; }
    .verdict .vl { font-size: var(--fs-sm); color: #3d444d; margin-top: 3px; line-height: 1.5; } .verdict .vz { color: #cf222e; font-weight: 600; }
    .ginfo { border: 1px solid #c9d1d9; background: #fff; color: #57606a; border-radius: 50%; width: 18px; height: 18px; padding: 0; font-size: var(--fs-xs); line-height: 16px; cursor: pointer; flex: none; }
    .panel:has(> .notes-modal) { overflow: hidden !important; }
    .ginfo:hover { background: #f1f3f5; }
    .althelp p { margin: 6px 0; line-height: 1.55; } .althelp .ahh { margin-top: 12px; font-weight: 700; }
    .althelp .ahpair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 8px 0; } .althelp .ahpair > div { border: 1px solid #d8dee4; border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .althelp .ahpair span { color: #57606a; font-size: var(--fs-xs); } .althelp .ahpair b { overflow-wrap: anywhere; } .althelp .ahpair em { font-style: normal; margin-top: auto; }
    .althelp .ahv { display: flex; flex-wrap: wrap; gap: 0 12px; margin-top: 2px; color: #57606a; font-size: var(--fs-sm); }
    .recguide { margin-top: 6px; border: 1px solid #e5e7eb; border-radius: var(--r-md); padding: 6px 8px; background: #fff; font-size: var(--fs-sm); }
    .actrow .chk { display: inline-flex; flex: none; gap: 5px; align-items: center; font-size: var(--fs-sm); color: #24292f; cursor: pointer; white-space: nowrap; } .actrow .chk input { width: auto; margin: 0; flex: none; } .actrow .linkbtn { flex: none; white-space: nowrap; } .actrow .savegrp { margin-left: auto; display: inline-flex; gap: 6px; align-items: center; }
    .linkbtn { background: none; border: none; padding: 2px 0; font-size: var(--fs-sm); color: #57606a; cursor: pointer; text-decoration: underline dotted; text-underline-offset: 3px; } .linkbtn.on, .linkbtn:hover { color: var(--tc); }
    .seg.vseg { margin: 0; }
    input[type=checkbox], input[type=radio], input[type=range] { accent-color: var(--tc); }   /* 1.2.2: 체크박스 등 테마색 */
    .btn.delsel:not(:disabled) { color: #cf222e; border-color: #cf222e; }
    .sum .line.off .asm { color: #8c959f; } .sum .line.off .wonbox input, .sum .wonbox.off input { color: #8c959f; background: #f6f8fa; }
    .suggest { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0 2px; padding: 6px 8px; border-radius: var(--r-sm); background: #ddf4ff; border: 1px solid #54aeff; font-size: var(--fs-md); color: #0a3069; }
    .expgrid .btn.key { background: var(--tc-b1); border-width: 2px; padding: 10px 6px; }
    .reportln { display: flex; justify-content: flex-end; padding: 4px 2px 0; } .panel:is(.web,.split2) .rcol.cards > .reportln { background: none; border: none !important; padding: 0 2px; }
    .verdict .vl.vw { color: #9a6700; font-weight: 600; }
    .pline1 .pl { display: flex; flex-direction: column; gap: 2px; } .pline1 .plv { display: flex; flex-wrap: wrap; gap: 2px 12px; } .pline1 .plv > span { white-space: nowrap; }
    textarea { padding-bottom: 10px; }
    .expdrop { position: absolute; right: 0; top: calc(100% + 4px); z-index: 30; min-width: 120px; display: flex; flex-direction: column; background: #fff; border: 1px solid #d0d7de; border-radius: var(--r-md); box-shadow: 0 6px 18px rgba(0,0,0,.15); padding: 4px; } .expdrop[hidden] { display: none; }
    .expdrop button { border: none; background: none; text-align: left; padding: 7px 10px; font-size: var(--fs-md); border-radius: var(--r-sm); cursor: pointer; color: #24292f; font-family: inherit; white-space: nowrap; } .expdrop button:hover { background: var(--tc-b1); color: var(--tc); }
    .evsec { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .evwrap { display: flex; flex-direction: column; gap: 12px; margin: 4px 0 8px; }
    .evh { font-size: var(--fs-sm); font-weight: 700; color: #57606a; margin-bottom: 6px; }
    .evnone { font-size: var(--fs-md); color: #9ca3af; padding-left: 2px; }
    .fanl { border: 1px solid #e3e7eb; border-radius: var(--r-md); font-size: var(--fs-md); line-height: 1.45; }
    .fanr { display: grid; grid-template-columns: 34px minmax(0,1fr) auto; gap: 8px; align-items: center; padding: 7px 10px; } .fanr + .fanr { border-top: 1px solid #e3e7eb; } .fanr.need { display: block; }
    .fanb { font-size: var(--fs-sm); font-weight: 700; padding: 1px 9px; border-radius: var(--r-pill); white-space: nowrap; } .fanb.in { background: #ddf0ff; color: #0a4f8f; } .fanb.out { background: #fdebd3; color: #8a4600; }
    .fanseg { margin-bottom: 8px; }
    .trend { box-sizing: border-box; width: 100%; clear: both; margin: 10px 0 12px; border: 1px solid #d8dee4; border-radius: var(--r-lg); background: #fff; color: #24292f; } .trend[hidden] { display: none; }
    .trend .tdh { display: flex; justify-content: space-between; align-items: center; gap: 8px; width: 100%; padding: 9px 11px; background: none; border: 0; font: inherit; color: inherit; text-align: left; } .trend button.tdh { cursor: pointer; } .trend .tdo { margin-right: 6px; } .trend .tdo::after { content: ' ·'; font-weight: 400; }
    .trend .tdok { color: #1a7f37; } .trend .tdup { color: #bc4c00; } .trend .tdc { margin: 0 11px; } .trend .tdnote { padding: 4px 11px 9px; } .trend .tdseg { margin: 0 11px 6px; }
    .tdwrap { position: relative; } .tdsvg { display: block; touch-action: pan-y; } .tdsvg .tdg { stroke: #e6e9ed; } .tdsvg .tdt { font-size: 11px; fill: #57606a; } .tdsvg .tdl { fill: none; stroke: var(--tc); stroke-width: 2; stroke-linejoin: round; } .tdsvg .tdnow { fill: var(--tc); } .tdsvg .tdlow { fill: #fff; stroke: #0969da; stroke-width: 2; } .tdsvg.hov .tdm.hi { opacity: 0; } .tdsvg .tdhigh { fill: #fff; stroke: #bc4c00; stroke-width: 2; } .tdsvg .tdm { font-size: 12px; font-weight: 700; paint-order: stroke; stroke: #fff; stroke-width: 3px; stroke-linejoin: round; } .tdsvg .tdm.hi { fill: #bc4c00; } .tdsvg .tdm.lo { fill: #0969da; } .tdsvg .tdv { stroke: #8b949e; stroke-dasharray: 3 3; }
    .tdread { position: absolute; top: -4px; transform: translateX(-50%); background: #24292f; color: #fff; border-radius: 6px; padding: 3px 8px; font-size: 12px; white-space: nowrap; pointer-events: none; }
    .detail table.prices td.num .samefrom { display: block; white-space: normal; word-break: keep-all; line-height: 1.4; } .detail table.prices td:first-child .samefrom { white-space: nowrap; }   /* 기준 제품 이름이 길어 램 가격표가 화면 밖으로 넘치던 것 */
    .detail tr.tdrow { cursor: pointer; } .detail tr.tdsel > :first-child { box-shadow: inset 3px 0 0 var(--tc); }
    .waitc .wv { color: #8b949e !important; } .waitc .sec, .waitc .plt { color: #57606a; }
    .waitrow { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; background: #fff; border: 1px dashed #d0d7de; border-radius: var(--r-lg); padding: 11px 13px; margin-top: 8px; font: inherit; cursor: pointer; } .waitrow .hint { flex: 1; } .waitrow:hover { border-color: var(--tc); }
    .evb { border-left: 3px solid #d0d7de; background: #f6f8fa; border-radius: 0 var(--r-md) var(--r-md) 0; padding: 7px 10px; font-size: var(--fs-md); line-height: 1.45; }
    .evb + .evb { margin-top: 9px; }
    .evb.plus { border-left-color: #4b7a2a; background: #f1f7ec; } .evb.minus { border-left-color: #cf222e; background: #fff1f0; } .evb.issue { border-left-color: #d4760b; background: #fff6e8; }
    .evb .evt { font-weight: 700; display: flex; gap: 6px; align-items: baseline; } .evb .evm { flex: none; width: 10px; }
    .evb.plus .evm { color: var(--tc); } .evb.minus .evm { color: #cf222e; } .evb.issue .evm { color: #b35900; }
    .evb.hasd { cursor: pointer; } .evb .evc { margin-left: auto; flex: none; align-self: center; display: inline-flex; align-items: center; gap: 3px; font-size: var(--fs-sm); font-weight: 600; color: #57606a; background: #fff; border: 1px solid #d0d7de; border-radius: var(--r-pill); padding: 1px 8px; line-height: 16px; white-space: nowrap; } .evb .evc i { font-style: normal; font-size: var(--fs-xs); transition: transform .15s; } .evb.open .evc i { transform: rotate(180deg); } .evb .evx, .evb.open .evo { display: none; } .evb.open .evx { display: inline; } .evb.hasd:hover .evc { border-color: #8c959f; color: #24292f; }
    .evb .evd { display: none; margin-top: 3px; padding-left: 16px; font-size: var(--fs-sm); color: #57606a; font-weight: 400; } .evb.open .evd { display: block; }
    .prange { display: inline-flex; gap: 4px; align-items: center; flex-wrap: wrap; } .prange .wonbox { display: inline-flex; flex-direction: column; } .prange .maxprice { width: 150px; } .prange .wonprev { font-size: var(--fs-xs); color: #57606a; }
    .filters .fchips { display: flex; flex-wrap: wrap; gap: 6px; margin: 2px 0 6px; } .filters .fchip { display: inline-flex; align-items: center; border: 1px solid var(--tc-l2); background: var(--tc-b1); border-radius: var(--r-pill); padding: 0 2px 0 10px; font-size: var(--fs-sm); }
    .filters .fchip .fct { border: none; background: none; color: var(--tc-d); font-size: var(--fs-sm); padding: 4px 2px; cursor: pointer; font-family: inherit; } .filters .fchip .x { border: none; background: none; color: #57606a; cursor: pointer; font-size: var(--fs-lg); padding: 0 6px; }
    .filters .fname { font-weight: 700; font-size: var(--fs-md); color: #24292f; align-self: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .filters .frow { grid-template-columns: minmax(0, 1fr) 88px minmax(0, 1.2fr) auto 22px !important; } .filters .frow.frange { grid-template-columns: minmax(0, 1fr) minmax(0, .8fr) auto minmax(0, .8fr) auto 22px !important; }
    .filters .fdone { padding: 3px 10px; } .filters .fadd.on { border-style: solid; background: var(--tc-b1); }
    .fpopw { position: relative; margin-top: 6px; } .fpop { position: relative; border: 1px solid var(--tc-l2); border-radius: var(--r-lg); background: #fff; box-shadow: 0 6px 18px rgba(0,0,0,.10); padding: 0 10px 10px; }
    .fpopw .ffade { position: absolute; left: 1px; right: 1px; bottom: 1px; height: 34px; border-radius: 0 0 10px 10px; background: linear-gradient(rgba(255,255,255,0), #fff 85%); pointer-events: none; } .fpopw .ffade[hidden] { display: none; }
    .fpop .fpqw { background: #fff; padding: 10px 0 8px; } .fpop .fpq { width: 100%; box-sizing: border-box; margin: 0; padding: 6px 8px; border: 1px solid #d0d7de; border-radius: var(--r-sm); font-size: var(--fs-md); background: #fff; }
    .fpop > .fgrp:first-child { margin-top: 10px; }
    .fpop .fgrp + .fgrp { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--tc-ln); } .fpop .fgh { font-size: var(--fs-sm); font-weight: 700; color: var(--tc-s); margin-bottom: 6px; }
    .fpop .fgrid { display: flex; flex-wrap: wrap; gap: 5px 6px; }
    .fpop .fchipbtn { border: 1px solid #d0d7de; background: #fff; border-radius: var(--r-pill); padding: 4px 11px; max-width: 100%; font-size: var(--fs-sm); text-align: left; cursor: pointer; color: #24292f; font-family: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fpop .fchipbtn:hover { border-color: var(--tc); background: var(--tc-b1); } .fpop .fchipbtn.used { border-color: var(--tc); background: var(--tc-b1); color: var(--tc-d); font-weight: 700; }
    .fpop .fradt { border-collapse: collapse; width: 100%; font-size: var(--fs-sm); table-layout: fixed; } .fpop .fradt tr > :first-child { width: 44px; } .fpop .fradt th { font-weight: 600; color: #57606a; padding: 3px; text-align: center; } .fpop .fradt td { padding: 2px; text-align: center; } .fpop .fradt .fchipbtn { width: 100%; text-align: center; border-radius: var(--r-sm); padding: 4px 6px; }
    .filters .fchips .faddrow.inl { margin: 0; } .filters .fchips .faddrow.inl .fadd { flex: none; width: auto; padding: 0 14px; height: 26px; }
    @media (max-width: 600px) { .filters .fchips .faddrow.inl { flex-basis: 100%; } .filters .fchips .faddrow.inl .fadd { flex: 1; height: 28px; } .fpop { max-height: none; box-shadow: none; } .fpopw .ffade { display: none; } .filters .frow, .filters .frow.frange { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 22px !important; } .filters .frow .fname { grid-column: 1 / -1; } }
    .filters .frow.ftrow { grid-template-columns: minmax(0, 1fr) minmax(0, 2.4fr) auto 22px !important; } .filters .ftog { display: flex; flex-wrap: wrap; gap: 5px; }
    .filters .ftog button { border: 1px solid #d0d7de; background: #fff; border-radius: var(--r-pill); padding: 4px 12px; font-size: var(--fs-sm); cursor: pointer; font-family: inherit; color: #24292f; }
    .filters .ftog button.on { background: var(--tc); border-color: var(--tc); color: #fff; font-weight: 700; }
    @media (max-width: 600px) { .filters .frow.ftrow { grid-template-columns: minmax(0, 1fr) auto 22px !important; } .filters .frow.ftrow .ftog { grid-column: 1 / -1; grid-row: 2; } }
    .sclose:hover { color: #cf222e !important; border-color: #cf222e !important; background: #fff1f0 !important; }   /* 1.2.2: 닫기는 마우스를 올렸을 때만 빨강 */
    .btn.danger { background: #cf222e; border-color: #cf222e; color: #fff; }
    .actrow .savegrp { position: relative; } .savepop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 20; width: min(320px, 86vw); background: #fff; border: 1px solid #d0d7de; border-radius: var(--r-md); padding: 8px; box-shadow: 0 6px 18px rgba(0,0,0,.15); } .savepop .savename { width: 100%; box-sizing: border-box; padding: 7px 8px; font-size: var(--fs-lg); border: 1px solid #d0d7de; border-radius: var(--r-sm); }
    /* 1.2.2: 버튼 줄이 왼쪽에 몰리지 않게 크기·간격을 키우고 넓은 화면에서는 줄 전체를 씀 */
    .actrow { gap: 10px 18px; padding: 4px 0; } .actrow .seg.vseg button { padding: 7px 18px; font-size: var(--fs-md); }
    .actrow .chk, .actrow .linkbtn { font-size: var(--fs-md); } .actrow .chk input { width: 16px; height: 16px; }
    .actrow .savegrp .btn.sm { padding: 7px 22px; font-size: var(--fs-md); font-weight: 600; }
    @media (min-width: 700px) { .actrow { justify-content: space-between; } .actrow .savegrp { margin-left: 0; } .panel:is(.web,.split2) .actrow .seg.vseg { min-width: 260px; } .panel:is(.web,.split2) .actrow .seg.vseg button { flex: 1; } .panel:is(.web,.split2) .actrow .savegrp .btn.sm:not(.ghost) { min-width: 130px; } }
    .expgrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; } .expgrid .btn { padding: 11px 6px; font-size: var(--fs-lg); font-weight: 600; }
    .recguide div { display: flex; gap: 8px; padding: 2px 0; } .recguide b { flex: none; width: 34px; text-align: right; } .recguide .cur { background: #f6f8fa; font-weight: 600; border-radius: var(--r-xs); }
    .recguide .z { color: #cf222e; }
    .score .scl { display: inline-flex; align-items: center; justify-content: center; gap: 5px; } .score .ginfo, th .ginfo { position: relative; } .score .ginfo::after { content: ''; position: absolute; inset: -9px; } .ginfo.on { border-color: var(--tc); color: var(--tc); }
    .recguide.pg b { width: 58px; text-align: center; } .recguide.pg > div { padding: 4px 6px; line-height: 1.5; } .recguide.pg span { word-break: keep-all; overflow-wrap: anywhere; } .recguide.pg i { font-style: normal; font-weight: 400; color: #6b7280; }
    .recguide.pg .pgh { display: block; border-bottom: 1px solid #e5e7eb; margin-bottom: 4px; padding-bottom: 6px; } .recguide.pg .pgh b { width: auto; display: block; text-align: left; } .recguide.pg .pgh span, .recguide.pg .pga span { color: #57606a; }
    .recguide.pg .cur { background: var(--tc-b3); } .recguide.pg .pga { border-top: 1px solid #e5e7eb; margin-top: 4px; padding-top: 6px; }
    .pgr > td .recguide { position: sticky; left: 0; margin: 2px 0; max-width: min(640px, calc(100vw - 48px)); white-space: normal; text-align: left; }
    .pev { margin: 3px 0 2px; font-size: var(--fs-sm); line-height: 1.5; } .pevl b { font-weight: 600; } .pevl.plus b { color: #1a7f37; } .pevl.minus b { color: #cf222e; } .pevl.iss { color: #7d5600; } .pevl .hasd { border-bottom: 1px dotted #b0b7bf; cursor: pointer; } .pevl .hasd:hover, .pevl .hasd.on { background: #eef1f4; border-radius: var(--r-xs); }
    .pevpop { margin: 2px 0 4px 14px; padding: 5px 9px; background: #f6f8fa; border: 1px solid #d0d7de; border-radius: var(--r-sm); font-size: var(--fs-sm); color: #3d444d; line-height: 1.5; } .pevpop b { color: #1f2328; }
    .lowrec { font-size: var(--fs-sm); color: #9a6700; margin: 2px 0; line-height: 1.45; } .lowrec.z { color: #cf222e; font-weight: 600; }
    .dhead .recguide, th .recguide { flex-basis: 100%; font-weight: 400; text-align: left; min-width: 220px; }
    .exitem + .exitem { margin-top: 4px; }
    .whyline { font-size: var(--fs-sm); color: #6e7781; margin: 1px 0 2px 14px; line-height: 1.45; }
    .scores .sl { font-size: var(--fs-sm); color: #57606a; } .scores .sv b { font-size: var(--fs-3xl); color: var(--tc); line-height: 1.2; } .scores .sv span { font-size: var(--fs-md); color: #8b949e; }
    .exbox .exh { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; } .exbox .exh .hint { flex: 1; min-width: 0; }
    .exrow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; } .exrow input, .exrow select { min-height: 32px; box-sizing: border-box; }
    .exrow .exname { flex: 1 1 200px; min-width: 0; } .exrow .exr { display: inline-flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 6px; margin-left: auto; }
    .exbox { container-type: inline-size; } @container (max-width: 640px) { .exrow .exname { flex-basis: 100%; } }   /* 칸이 좁으면 모든 줄을 '이름 / 개수·가격' 두 줄로 통일 */
    .exinfo { flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 2px 8px; margin-top: -2px; } .exinfo:empty { display: none; } .exinfo a { color: var(--tc); }
    @container (max-width: 640px) { .exrow .exdrop { order: 1; } .exrow .exr { order: 2; flex-wrap: wrap; max-width: 100%; gap: 6px 4px; } .exrow .exr > .hint { flex-basis: 100%; text-align: right; } .exrow .exr > .hint:empty { display: none; } .exrow .exinfo { order: 3; } .exrow .exr select { min-width: 0; flex: 0 1 auto; } .exrow .exr .wonbox input { width: 106px; } }   /* 폰: 이름 → 제품 목록 → 개수·가격 */
    .exdrop { flex-basis: 100%; max-height: 260px; overflow: auto; border: 1px solid #d0d7de; border-radius: var(--r-sm); background: #fff; } .exdrop[hidden] { display: none; }
    .exdrop button { display: flex; width: 100%; gap: 8px; align-items: center; justify-content: space-between; text-align: left; background: none; border: none; border-bottom: 1px solid #eaeef2; padding: 7px 9px; cursor: pointer; font: inherit; color: inherit; } .exdrop button:last-child { border-bottom: none; } .exdrop button:hover, .exdrop button.on { background: #ddf4ff; }
    .exdrop .an { min-width: 0; display: flex; flex-direction: column; } .exdrop .an b { font-weight: 600; } .exdrop .ap { flex: none; white-space: nowrap; }
    .exrow .wonbox { margin-left: 0; } .exrow .wonbox input { width: 136px; text-align: right; }
    .part .src { font-size: var(--fs-xs); color: #8b949e; margin-top: 4px; display: flex; gap: 2px; align-items: center; min-width: 0; }
    .edtext { cursor: text; border-bottom: 1px dashed #c4c9cf; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .edtext:hover { background: #f3f6fa; color: #1f2328; }
    .edtext.grow { flex: 1; }
    .edhint { flex: none; color: #b0b7bf; }
    .textinput { flex: 1; min-width: 0; font-size: var(--fs-sm); padding: 2px 6px; }
    .x { border: none; background: none; color: #8b949e; font-size: var(--fs-xl); cursor: pointer; padding: 0 2px; }
    .info { border: none; background: none; color: var(--tc); cursor: pointer; font-size: var(--fs-sm); padding: 0 2px; text-decoration: underline; font-family: inherit; }
    .expopts { display: flex; flex-direction: column; gap: 4px; margin-top: 10px; }
    .expopts label { display: flex; gap: 5px; align-items: center; cursor: pointer; width: fit-content; }
    .expopts .expsub { padding-left: 6px; } .expopts .expel { color: #8c959f; font-size: var(--fs-sm); width: 12px; }
    .expopts .expsub.off { opacity: .45; cursor: not-allowed; }
    /* 12/24: 호환성 항목 등급별 바탕 통일 — 참고=연파랑+파란 i, 주의=연노랑+!, 문제=연빨강+✗ (전역 .note 스타일이 섞이지 않게 다시 정의) */
    .compat .ci.note, .compat .ci.warn, .compat .ci.bad { border-radius: var(--r-sm); padding: 6px 10px 6px 8px; margin: 4px 0; white-space: normal; line-height: normal; }
    .compat .ci.note { background: #f1f8ff; border: 1px solid #c8e1ff; } .compat .ci.warn { background: #fff8e6; border: 1px solid #f2d48a; } .compat .ci.bad { background: #fff5f4; border: 1px solid #f2b8b5; }
    .verdict .vi { display: flex; gap: 5px; } .verdict .vi::before { content: '·'; flex: none; } .verdict .vi span { min-width: 0; } .verdict .vi .vb { display: inline-block; }
    .verdict .vtx { margin-top: 2px; font-size: var(--fs-md); }
    .verdict .vgo { display: flex; flex-wrap: wrap; gap: 6px; margin: 7px 0 6px; }
    .vguide .vrow { display: grid; grid-template-columns: 92px 1fr; gap: 8px; padding: 3px 6px; border-left: 3px solid transparent; border-radius: var(--r-xs); } .vguide .vrow b { width: auto; text-align: left; font-weight: 600; }
    .vguide .vrow.cur { font-weight: 400; } .vguide .vrow.cur b { font-weight: 800; }
    .vguide .vrow.go.cur { background: #e6f4ea; border-left-color: #1a7f37; } .vguide .vrow.ok.cur { background: #fdf3d4; border-left-color: #d4a72c; } .vguide .vrow.change.cur { background: #fdeceb; border-left-color: #cf222e; }
    .part .sfline { margin: 4px 0 0; }
    .edhint { color: #6e7781 !important; font-size: var(--fs-lg); }
    .expgrid .btn.key { background: var(--tc-b2); border-color: var(--tc-kb); color: var(--tc-k); }
    .lackcats { padding: 7px 12px; border-bottom: 1px solid #eef0f2; display: flex; flex-wrap: wrap; gap: 5px; align-items: center; font-size: var(--fs-md); color: #6b7280; }
    .lackcats b { color: #8b5e00; font-weight: 600; }
    .lackcats .lackchip { border: 1px dashed #d4a72c; background: transparent; color: #8b5e00; border-radius: var(--r-pill); padding: 1px 9px; font-size: var(--fs-sm); cursor: pointer; }
    .lackcats .lackchip:hover { background: #fffbf0; }
    .lackcats .hint { margin-left: 4px; font-size: var(--fs-sm); }
    .miss { padding: 8px 12px; border-bottom: 1px solid #eef0f2; color: #8b5e00; background: #fffbf0; display: flex; gap: 6px; align-items: center; }
    .miss span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .miss .misspicks { flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; font-size: var(--fs-sm); }
    .miss .misspicks .btn { max-width: 100%; white-space: normal; text-align: left; }
    .pwpick select, .pwpick input { height: 28px; box-sizing: border-box; padding: 3px 8px; font-size: var(--fs-md); line-height: 20px; }
    .sum { padding: 12px; background: #f6f8fa; border-top: 1px solid #e5e7eb; }
    .sum .line { display: flex; justify-content: space-between; align-items: center; padding: 3px 0; gap: 8px; }
    .sum .line input { width: 130px; text-align: right; }
    .sum .big { font-size: var(--fs-xl); font-weight: 700; }
    .good { color: #1a7f37; } .bad { color: #cf222e; }
    .editable { cursor: pointer; border-bottom: 1px dashed #c9ced6; }
    .priceinput { width: 110px; text-align: right; margin-left: auto; }
    .offlist { margin-top: 6px; display: flex; flex-direction: column; gap: 3px; } .offitem { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: var(--fs-sm); background: #f6f8fa; border-radius: var(--r-sm); padding: 3px 8px; word-break: break-all; }
    .wonbox { display: inline-flex; flex-direction: column; align-items: flex-end; gap: 3px; margin-left: auto; }
    .wonbox .wonunits { display: flex; gap: 4px; }
    .wonbox .wonunits button { font: inherit; font-size: var(--fs-sm); padding: 2px 9px; border: 1px solid var(--line, #ccc); border-radius: var(--r-sm); background: #fff; color: inherit; cursor: pointer; }
    .wonbox .wonprev { font-size: var(--fs-xs); color: #888; min-height: 0; }
    .wonbox .wonprev:empty { display: none; }
    .alts { margin-top: 6px; background: #fff8e6; border: 1px solid #f2d48a; border-radius: var(--r-sm); padding: 6px; display: flex; flex-direction: column; gap: 4px; }
    .alt { display: flex; justify-content: space-between; gap: 8px; text-align: left; border: 1px solid #e5d3a1; background: #fff; border-radius: var(--r-xs); padding: 5px 8px; cursor: pointer; font-size: var(--fs-sm); color: #1f2328; }
    .alt:hover { background: #fffbf0; } .alt span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tipbtn { border: none; background: none; color: #57606a; cursor: pointer; font-size: var(--fs-lg); padding: 0 4px; }
    .foldbar { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; padding: 6px 10px; background: #f6f8fa; border: 1px solid #e5e7eb; border-radius: var(--r-sm); } .foldbar > .hint { flex: 1; min-width: 140px; }
    .ocrbar { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; } .ocrbar > .btn { flex: none; } .ocrbar > .hint.onlymouse, .ocrbar > .hint.onlytouch { flex-basis: 100%; }
    .ocrstat { font-size: var(--fs-sm); color: var(--tc); }
    .actline { margin-top: 10px; padding-top: 10px; border-top: 1px solid #e5e7eb; align-items: center; } .tclink { color: var(--tc); font-weight: 600; }
    .notes-modal { position: absolute; inset: 0; z-index: 50; background: rgba(15,18,22,.45); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .notes-box { background: #fff; border-radius: var(--r-lg); width: 100%; max-width: 520px; max-height: 80%; display: flex; flex-direction: column; box-shadow: 0 8px 28px rgba(0,0,0,.25); padding: 12px 14px; }
    .notes-hd { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; } .notes-hd .x { border: none; background: none; font-size: var(--fs-2xl); cursor: pointer; color: #8b949e; }
    .thms { display: flex; flex-wrap: wrap; gap: 6px; } .thm { display: inline-flex; align-items: center; gap: 6px; border: 1px solid #d0d7de; border-radius: var(--r-pill); background: #fff; color: #1f2328; padding: 4px 11px 4px 5px; font-size: var(--fs-sm); font-family: inherit; cursor: pointer; }
    .thm i { width: 18px; height: 18px; border-radius: 50%; flex: none; } .thm:hover { border-color: #8c959f; } .thm.on { border-color: var(--tc); box-shadow: 0 0 0 1px var(--tc); font-weight: 700; }
    .set-row { display: grid; grid-template-columns: 72px 1fr; gap: 8px; padding: 10px 0; border-bottom: 1px solid #eef0f2; } .set-l { font-weight: 700; padding-top: 3px; } .set-v { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; } .set-chk { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; }
    .notice:empty { display: none; } .notice { padding: 6px 10px 0; display: flex; flex-direction: column; gap: 4px; }
    .nt { display: flex; gap: 6px; align-items: flex-start; font-size: var(--fs-md); line-height: 1.45; padding: 6px 8px; border-radius: var(--r-sm); }
    .nt-info { background: #fff8c5; color: #4d3800; border: 1px solid #eac54f; } .nt-warn { background: #fff1e5; color: #7d3a00; border: 1px solid #f0b37e; }
    .nt-ic { flex: none; font-weight: 700; } .nt-tx { flex: 1; } .nt-x { flex: none; border: none; background: none; font-size: var(--fs-lg); line-height: 1; cursor: pointer; color: inherit; padding: 0 2px; }
    .notes-tabs { display: flex; gap: 4px; margin-bottom: 8px; border-bottom: 1px solid #eef0f2; }
    .notes-tab { border: none; background: none; padding: 5px 12px; font-size: var(--fs-md); color: #57606a; cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; }
    .notes-tab.on { color: var(--tc); font-weight: 700; border-bottom-color: var(--tc); }
    .notes-empty { color: #8b949e; font-size: var(--fs-md); padding: 16px 0; text-align: center; }
    .notes-list { overflow-y: auto; flex: 1; font-size: var(--fs-md); line-height: 1.5; }
    .notes-ver { padding: 6px 0; border-top: 1px solid #eaeef2; } .notes-ver:first-child { border-top: none; }
    .notes-row { display: flex; gap: 6px; align-items: flex-start; margin-top: 3px; }
    .notes-link { font-size: var(--fs-sm); color: #0969da; text-decoration: none; } .notes-link:hover { text-decoration: underline; }
    .notes-kind { flex: none; font-size: var(--fs-xs); padding: 0 6px; border-radius: var(--r-pill); background: #eaeef2; color: #57606a; line-height: 18px; }
    .notes-kind.k-추가 { background: #dafbe1; color: #1a7f37; } .notes-kind.k-삭제 { background: #ffebe9; color: #cf222e; } .notes-kind.k-수정 { background: #ddf4ff; color: #0969da; } .notes-kind.k-변경 { background: #fbefff; color: #8250df; }
    .notes-kind.multi { display: inline-flex; padding: 0; overflow: hidden; background: none; } .notes-kind .seg { padding: 0 6px; background: #eaeef2; color: #57606a; }
    .notes-kind .seg.k-추가 { background: #dafbe1; color: #1a7f37; } .notes-kind .seg.k-삭제 { background: #ffebe9; color: #cf222e; } .notes-kind .seg.k-수정 { background: #ddf4ff; color: #0969da; } .notes-kind .seg.k-변경 { background: #fbefff; color: #8250df; }
    .crop { position: fixed; inset: 0; z-index: 2147483647; background: rgba(15,18,22,.82); display: flex; flex-direction: column; }
    .crop .bar { background: #fff; padding: 10px 14px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: var(--fs-md); color: #1f2328; }
    .crop .bar b { flex: 1; min-width: 200px; }
    .crop .area { flex: 1; overflow: auto; padding: 16px; display: flex; justify-content: center; }
    .crop .stage { position: relative; align-self: flex-start; cursor: crosshair; user-select: none; margin: 20px; }
    .crop .stage img { display: block; max-width: calc(100vw - 88px); height: auto; pointer-events: none; }
    .crop .sel { position: absolute; border: 2px solid #4ade80; background: rgba(74,222,128,.08); box-shadow: 0 0 0 9999px rgba(0,0,0,.45); cursor: move; box-sizing: border-box; }
    .crop .hd { position: absolute; width: 40px; height: 40px; margin: -20px 0 0 -20px; z-index: 2; touch-action: none; }
    .crop .hd::after { content: ''; position: absolute; left: 13px; top: 13px; width: 14px; height: 14px; background: #fff; border: 2px solid #22a34a; border-radius: 3px; box-sizing: border-box; }
    .crop .hd-nw { left: 0; top: 0; cursor: nwse-resize; } .crop .hd-ne { left: 100%; top: 0; cursor: nesw-resize; } .crop .hd-sw { left: 0; top: 100%; cursor: nesw-resize; } .crop .hd-se { left: 100%; top: 100%; cursor: nwse-resize; }
    .crop .hd-n { left: 50%; top: 0; cursor: ns-resize; } .crop .hd-s { left: 50%; top: 100%; cursor: ns-resize; } .crop .hd-w { left: 0; top: 50%; cursor: ew-resize; } .crop .hd-e { left: 100%; top: 50%; cursor: ew-resize; }
    .crop .hd-n::after, .crop .hd-s::after { left: 8px; top: 15px; width: 24px; height: 10px; } .crop .hd-w::after, .crop .hd-e::after { left: 15px; top: 8px; width: 10px; height: 24px; }
    .crop.shots .area { align-items: flex-start; } .crop.shots img { max-width: 100%; height: auto; background: #fff; cursor: zoom-in; } .crop.shots img.zoom { max-width: none; cursor: zoom-out; }
    .crop .stage { touch-action: none; }
    .onlytouch { display: none; }

    /* ===== 12/24 UI 1차 정리 (전수검사 승인 항목) ===== */
    :host { word-break: keep-all; overflow-wrap: break-word; }   /* 7: 창 밖 요소(사진 자르기·OCR 이미지 보기·알림)도 단어 단위 줄바꿈 */
    .crop, .toast { word-break: keep-all; overflow-wrap: break-word; }
    /* 1: 부품 줄 — 분류 칩 열 고정(80px)으로 제품 드롭다운 시작선 맞춤 */
    .part .top { display: grid; grid-template-columns: 80px minmax(0, 1fr); grid-auto-flow: column; grid-auto-columns: auto; gap: 6px; align-items: center; }
    .part .top .cat { justify-self: start; }
    /* 3: 입력 컨트롤 높이 — 기본 32px / 작게 28px (height 고정 대신 min-height) */
    .part select.cand, .part .sub select, .sbox input[type=search], .controls input:not([type=checkbox]):not([type=radio]) { min-height: 32px; box-sizing: border-box; }
    .sopts select, .sopts input.maxprice, .filters select, .filters input, .filters .fadd, .filters .fchips .faddrow.inl .fadd, .item .qadd, .fpop .fpq { height: auto; min-height: 28px; box-sizing: border-box; }
    .part .sub .info { min-height: 32px; display: inline-flex; align-items: center; }
    .sc { border-radius: var(--r-pill); } .fpop .fchipbtn { border-radius: var(--r-pill); }
    /* 4: 호환성 항목 상자 */
    .compat .ci.note, .compat .ci.warn, .compat .ci.bad { padding: 6px 10px; border-radius: var(--r-md); }
    .compat .ci.ok { padding: 5px 11px; }   /* 상자 테두리 1px + 10px → 아이콘 시작선 맞춤 */
    /* 4: 주의 표시 — 글자 '⚠' 대신 원형 ! (14px) */
    .wi { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 14px; height: 14px; border-radius: 50%; background: #bf8700; color: #fff; font-size: 10px; font-weight: 700; line-height: 1; margin-right: 5px; vertical-align: -2px; font-style: normal; }
    .wi.z, .vz .wi, .lowrec.z .wi { background: #cf222e; }
    /* 5: 누르는 정보 버튼은 .ginfo 원 하나로 */
    .linkbtn:has(.ginfo) { display: inline-flex; align-items: center; text-decoration: none; } .linkbtn .lt { text-decoration: underline dotted; text-underline-offset: 3px; }
    .linkbtn .ginfo { display: inline-block; box-sizing: border-box; width: 16px; height: 16px; line-height: 14px; font-size: 10px; margin-right: 5px; text-align: center; cursor: inherit; text-decoration: none; }
    .linkbtn:hover .ginfo, .linkbtn.on .ginfo { border-color: var(--tc); color: var(--tc); }
    .tipbtn.ginfo, .filters .finfo.ginfo { width: 18px; height: 18px; padding: 0; font-size: var(--fs-xs); line-height: 16px; color: #57606a; border: 1px solid #c9d1d9; background: #fff; align-self: center; margin: 0 5px; }
    /* 6: 합계 칸 금액은 입력칸 안쪽 여백만큼 / 카드 첫 제목 위 여백 없음 */
    .sum.totals .line > span:last-child:not(.hint) { padding-right: 9px; }
    .sum > .sec:first-child, .cards .sum > .sec:first-child { margin-top: 0; }
    /* 8: 소규모 마감 */
    .item { padding: 10px 12px; }
    .x, .filters .x, .notes-hd .x, .filters .fchip .x { color: #8c959f; }
    .part .samefrom { font-size: var(--fs-sm); }
    .part .src { font-size: var(--fs-sm); } .part .src .edhint { font-size: var(--fs-md); }
    /* 펼침 화살표: 버튼 안 ▾는 0.85em·글자색 */
    .caret { font-size: .85em; color: currentColor; margin-left: 2px; }
    .evb .evc i { display: inline-flex; font-size: inherit; } .evb .evc i svg { width: 14px; height: 14px; display: block; }
    .evb.plus .evc i { color: #4d6b1f; } .evb.minus .evc i { color: #9b3324; } .evb.issue .evc i { color: #b35900; }
    /* 스펙 표 라벨 열 상한 140px */
    .sgrid { grid-template-columns: minmax(84px, fit-content(140px)) 1fr; } .sgrid .sk { white-space: normal; }
    /* 2: 넓은 화면 파워 계산 탭 카드 = 공통 카드 (12px 14px, 모서리 10px) */
    @media (min-width: 850px) {
      .panel:is(.web,.split2) .layout-split .sum.power { padding: 12px 14px; background: #fff; border-top: none; }
      .panel:is(.web,.split2) .layout-split .lcol > .sum.power { border-top: 1px solid #eef0f2; }
    }
    /* 12/24 2차: 자주 쓰던 인라인 스타일을 클래스로 (인라인과 같은 우선순위가 되게 !important) */
    .mt4 { margin-top: 4px !important; } .mt6 { margin-top: 6px !important; } .mt8 { margin-top: 8px !important; } .mb6 { margin-bottom: 6px !important; }
    .pt0 { padding-top: 0 !important; } .py6 { padding-top: 6px !important; padding-bottom: 6px !important; }
    .jend { justify-content: flex-end !important; } .jsb { justify-content: space-between !important; } .aic { align-items: center !important; }
    .fnone { flex: none !important; } .f1 { flex: 1 !important; }
    .jc { justify-content: center !important; } .my2 { margin-top: 2px !important; margin-bottom: 2px !important; } .mla { margin-left: auto !important; } .mb12 { margin-bottom: 12px !important; }
    .nowrap { white-space: nowrap !important; } .fw4 { font-weight: 400 !important; } .fb100 { flex-basis: 100% !important; }
    .altnote { display: flex; gap: 8px; align-items: flex-start; margin: 8px 0; padding: 9px 11px; border-radius: var(--r-sm); background: #fff4d6; border: 1.5px solid #e0a100; border-left-width: 5px; color: #4a3500; font-size: var(--fs-md); line-height: 1.5; text-align: left; } .altnote b { color: #8a4b00; } .altnote .wi { flex: none; margin-top: 2px; } .altnote .altlink { color: #8a4b00; font-size: var(--fs-sm); }
    .pkgnote { margin: 6px 0; padding: 6px 10px; border-radius: var(--r-sm); background: #fff8c5; border: 1px solid #d4a72c; color: #5c4400; font-size: var(--fs-md); font-weight: 600; }
    .difflbl { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; color: #1f2328; font-size: var(--fs-sm); cursor: pointer; }
    .spi { vertical-align: 1px; margin-left: 2px; position: relative; } .spi::after { content: ''; position: absolute; inset: -9px; } .spi:hover, .spi.on { border-color: var(--tc); color: var(--tc); } .spnote { margin-top: 5px; padding: 6px 9px; border-left: 3px solid var(--tc); background: #f6f8fa; color: #57606a; font-size: var(--fs-sm); line-height: 1.5; font-weight: 400; white-space: normal; word-break: keep-all; }
    .spect td, .spect th { overflow-wrap: anywhere; }   /* 상세 스펙 표: 긴 값(띄어쓰기 없는 영문 등)도 칸 안에서 줄바꿈 */
    .part .sub .ptail { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; flex-wrap: nowrap; }
    .part .sub .ptail .scorebox, .part .sub .ptail .pr, .part .sub .scorebox + .pr { margin-left: 0; }
    .expgrid .tblmenu { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; padding: 8px; background: #f6f8fa; border: 1px solid #e5e7eb; border-radius: var(--r-md); }
    .expgrid .tblmenu .btn { font-size: var(--fs-md); font-weight: 600; padding: 7px 4px; }
    .expgrid .btn.on, .expgrid .btn.key.on { background: var(--tc); border-color: var(--tc); color: #fff; }   /* 12/24: 열린 펼침 버튼은 진한 초록 채움 (닫힌 이미지·링크의 연두 강조와 구분) */
    .expgrid .tblmenu .tmhd { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; }
    .expgrid .tblmenu .tmft { grid-column: 1 / -1; margin: 0; }
    .seg.sm button { padding: 3px 12px; font-size: var(--fs-sm); }
    .expgrid .expkey { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }   /* 이미지·링크 공유는 둘째 줄 2칸 */
    /* 12/24 비교 추가 모드 */
    .cmpbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 0 8px; padding: 6px 8px 6px 12px; background: var(--tc-b1); border: 1px solid var(--tc-l2); border-radius: var(--r-md); font-size: var(--fs-md); }
    /* 12/25 파워 계산 탭: 자세히 찾기·없음 칩·파워 찾기, 그래픽카드 주/보조 표시 */
    .pwsrow { display: flex; gap: 6px; align-items: stretch; } .pwsrow .sbox { flex: 1 1 0; min-width: 0; } .pwsrow .pwfind { flex: none; min-height: 32px; white-space: nowrap; }
    .lackcats.pwlack { border-bottom: 0; padding: 8px 0 0; } .pwlack .hint { font-size: 12px; margin: 0 0 0 4px; }
    .power .pwpsu { display: block; margin: 2px 0 8px; min-height: 28px; }
    .gtag { align-self: center; font-size: var(--fs-xs); font-weight: 600; color: var(--tc); background: var(--tc-b1); border: 1px solid var(--tc-l2); border-radius: var(--r-pill); padding: 0 7px; } .gtag.sub2 { color: #57606a; background: #f6f8fa; border-color: #d0d7de; }
    .seg.ssdm { align-self: center; flex: none; } .seg.ssdm button { padding: 2px 9px; font-weight: 600; min-height: 24px; } .seg.ssdm button.on.aux { background: #eaeef2; color: #424a53; } .seg.ssdm button:disabled { color: #8c959f; cursor: default; }
    .askbox .btnrow { flex-wrap: wrap; }
    @media (min-width: 850px) and (max-width: 1079px) { .item.rank:has(.pwadd) .scorebox { padding-left: 30px; } }
    .pwpick .pwlist + .hint { margin-top: 6px; }
    @media (max-width: 480px), (min-width: 850px) and (max-width: 1079px) { .item:has(.pwadd) { flex-wrap: wrap; row-gap: 4px; } .item:has(.pwadd) .nm { flex: 1 1 45%; } .item:has(.pwadd) .scorebox { order: 2; flex: 1 1 55%; } .item:has(.pwadd) .qadd { order: 3; align-self: center; margin-left: auto; } }
    .cmpbar .cmpt { flex: 1 1 auto; min-width: 0; font-weight: 600; color: var(--tc-d); }
    .cmpbar .cmpn { flex: none; margin-left: auto; }
    .catgrid .chip.lock { opacity: .4; cursor: not-allowed; }
    .item .qadd.cmpadd { color: var(--tc); border-color: var(--tc-l1); font-weight: 600; } .qadd.cmpadd.done, .btn.cmpadd.done { background: var(--tc); border-color: var(--tc); color: #fff; }
    .cmpfind { flex: none; }
    .cmplegend { flex-basis: 100%; display: grid; grid-template-columns: 12px minmax(0, 1fr); gap: 3px 6px; align-items: center; font-size: var(--fs-sm); color: #6e7781; line-height: 1.45; }
    .cmplegend .sw { width: 12px; height: 12px; border-radius: 3px; box-sizing: border-box; } .cmplegend .sw.best { background: #dafbe1; border: 1px solid #1a7f37; } .cmplegend .sw.diff { background: #fff4cc; border: 1px solid #e3b341; }
    /* 12/24 좁은 폰(480px 이하): ① 탭 줄만 위에 남기고 나머지는 목록과 함께 스크롤 (제목·버튼 줄은 위로 밀려 올라감)
       ② 부품 줄은 [분류 칩 … ×] / [제품 드롭다운 전체 폭] 두 줄 */
    @media (max-width: 480px) {
      .panel { overflow-y: auto; }
      .panel header { position: sticky; top: calc(-1 * var(--hdtabs, 0px)); z-index: 3; }
      .panel .body { flex: none; overflow: visible; }
      .part .top { grid-template-columns: auto minmax(0, 1fr) auto; grid-auto-flow: row; row-gap: 6px; }
      .part .top .cat { grid-column: 1; grid-row: 1; }
      .part .top > .tag { grid-column: 2; grid-row: 1; justify-self: start; }
      .part .top .x { grid-column: 3; grid-row: 1; justify-self: end; }
      .part .top select.cand { grid-column: 1 / -1; grid-row: 2; }
    }
    /* 12/24 UI 수정항목 ② 검색창 높이·간격 통일 (부품 검색·파워 계산 바로 담기) */
    .sbox input[type=search] { height: auto; min-height: 32px; padding-top: 5px; padding-bottom: 5px; line-height: 20px; font-size: var(--fs-md); }
    .sbox + .chips.catgrid { margin-top: 8px; } .controls > .sbox + .chips.catgrid { margin-top: 0; }   /* 부품 검색 칸은 줄 간격(gap 8px)이 이미 있어서 */
    @media (max-width: 600px), (pointer: coarse) { .sbox input[type=search] { font-size: 16px; padding-top: 6px; padding-bottom: 6px; } }   /* 폰: 아이폰 확대 방지 16px을 작은 검색창까지 */
    /* 12/24 UI 수정항목 ⑤ 부품 줄 카드형 — 1단 화면(849px 이하) 전부 */
    @media (max-width: 849px) {
      .part, .miss { margin: 6px 6px 0; border: 1px solid #dfe3e8; border-radius: var(--r-md); }
      .part + :not(.part):not(.miss), .miss + :not(.part):not(.miss) { margin-top: 6px; }
    }
    /* ⑤ 2단(850px 이상): 왼쪽 칸 큰 상자 대신 입력 영역·부품마다 카드 (오른쪽 칸과 같은 짜임) */
    @media (min-width: 850px) {
      .panel:is(.web,.split2) .lcol { background: none; border: none; border-radius: 0; overflow: visible; display: flex; flex-direction: column; gap: 8px; }
      .panel:is(.web,.split2) .lcol > * { background: #fff; border: 1px solid #e5e7eb; border-radius: var(--r-lg); margin: 0; }
      .panel:is(.web,.split2) .lcol > .part, .panel:is(.web,.split2) .lcol > .miss { border-radius: var(--r-md); border-color: #dfe3e8; }
      .panel:is(.web,.split2) .lcol > .miss { background: #fffbf0; }
      .panel:is(.web,.split2) .lcol > .lackcats { border-style: dashed; border-color: #e3c77a; }
      .panel:is(.web,.split2) .lcol > .part.cur { background: var(--tc-b1); box-shadow: inset 3px 0 0 var(--tc); border-color: var(--tc-l2); }
    }
    /* 휴대폰 (좁은 화면·터치) */
    @media (max-width: 600px), (pointer: coarse) {
      .panel, .panel.wide { left: 0; width: auto; max-width: none; height: 100dvh; box-shadow: none; font-size: 14px; }
      .fab { right: 12px; bottom: 12px; height: 40px; padding: 0 14px; }
      .onlytouch { display: inline; } .onlymouse { display: none; }
      .btn, button.chip, header button { min-height: 34px; }
      .btn.sm { min-height: 30px; padding: 4px 10px; }
      select, input, textarea { font-size: 16px; }   /* 16px 미만이면 아이폰이 입력할 때 화면을 확대함 */
      .part select.cand { min-width: 0; width: 100%; }
      .part .sub { flex-wrap: wrap; }
      .cmpwrap { overflow: auto; } .answer { overflow-x: auto; }
      table.cmp { min-width: 560px; }
      .crop .bar { padding: 8px 10px; } .crop .bar b { min-width: 100%; font-size: 13px; }
      .crop .area { padding: 4px; } .crop .stage { margin: 18px; } .crop .stage img { max-width: calc(100vw - 48px); }
      .sum .line input { width: 120px; }
      .part .sub .pr:has(.tag) { display: inline-flex; flex-direction: column; align-items: flex-end; } .part .sub .pr .tag { margin: 2px 0 0; font-size: 11px; }   /* 12/24: 직접 입력 태그는 가격 아래 줄 */
    }
    .pic { position: relative; display: flex; align-items: center; justify-content: center; background: #fff; box-sizing: border-box; overflow: hidden; padding: 0; border: none; font: inherit; cursor: zoom-in; } .pic.no { cursor: default; }
    .pic .zi { position: absolute; right: 5px; bottom: 5px; width: 24px; height: 24px; padding: 2px; box-sizing: border-box; border: 1px solid #d0d7de; border-radius: var(--r-sm); background: rgba(255,255,255,.92); color: #424a53; } .pic .zi svg { display: block; width: 100%; height: 100%; } .pic:hover .zi { color: var(--tc); border-color: var(--tc-l2); }
    .picmodal .notes-hd { align-items: flex-start; gap: 10px; line-height: 1.4; } .picmodal img { width: 100%; flex: 0 1 auto; min-height: 0; aspect-ratio: 1; max-height: 65vh; object-fit: contain; margin: 4px 0 12px; } .picmodal .btn { justify-content: center; text-align: center; text-decoration: none; flex: none; } .pic img { width: 100%; height: 100%; object-fit: contain; display: block; }
    .detail > .pic { float: right; width: 132px; height: 132px; margin: 4px 0 8px 12px; border: 1px solid #e5e7eb; border-radius: var(--r-md); } .detail > .pic:hover { border-color: var(--tc-l2); } .detail > .pic.no { display: none; }
    .detail > .pic:not(.no) ~ .bigprice { flex-wrap: wrap; gap: 0 8px; } .detail .dnlink { white-space: nowrap; }
    .detail > .scores, .detail > .dhead, .detail > table, .detail > .dmain, .detail > .msg { clear: both; }
    table.cmp .picr .pic { width: 120px; height: 120px; max-width: 100%; } table.cmp .picr .pic.no { height: auto; justify-content: flex-start; } table.cmp .picr .pic.no::after { content: '사진 없음'; color: #8c959f; font-weight: 400; }
    @media (min-width: 850px) and (max-width: 1079px) { .panel:is(.web,.split2) .detail > .pic { width: 108px; height: 108px; } }
    @media (max-width: 480px) { .detail > .pic { width: 104px; height: 104px; } table.cmp .picr .pic { width: 96px; height: 96px; } }
    /* 사진이 있는 검색 목록 — PC: 번호 | 사진 | 이름 | 가격(아래에 점수) | 담기 */
    .item.haspic { --tw: 44px; display: grid; grid-template-columns: var(--tw) minmax(0, 1fr) auto auto; grid-template-areas: 'th nm pr qa' 'th nm mt qa'; column-gap: 12px; row-gap: 2px; align-items: center; padding-top: 7px; padding-bottom: 7px; }
    .item.haspic.ranked { grid-template-columns: 22px var(--tw) minmax(0, 1fr) auto auto; grid-template-areas: 'rk th nm pr qa' 'rk th nm mt qa'; }
    .item.haspic .rk { grid-area: rk; text-align: right; color: #8b949e; font-size: var(--fs-sm); font-weight: 700; margin-right: -4px; }
    .item.haspic .nm { grid-area: nm; min-width: 0; line-height: 1.35; text-wrap: pretty; } .item.haspic .pr { grid-area: pr; justify-self: end; align-self: end; line-height: 1.3; } .item.haspic .qadd { grid-area: qa; align-self: center; margin: 0; }
    .item.haspic .meta { grid-area: mt; justify-self: end; align-self: start; display: inline-flex; gap: 4px; align-items: center; white-space: nowrap; } .item.haspic .scorebox { padding: 0; } .item.haspic .meta .xv { color: #57606a; font-size: var(--fs-sm); }
    .item.haspic.nometa .pr { grid-row: 1 / 3; align-self: center; }
    .item .th { grid-area: th; display: flex; align-items: center; justify-content: center; padding: 2px; width: var(--tw); height: 44px; box-sizing: border-box; border: 1px solid #e5e7eb; border-radius: var(--r-sm); background: #f6f8fa; overflow: hidden; } .item .th:has(img) { background: #fff; }
    .item .th img { width: 100%; height: 100%; object-fit: contain; display: block; } .panel.web .item.haspic.bar { --tw: 68px; } .panel.web .item.bar .th { padding: 0; } .panel.web .item.bar .th img { width: 54px; height: 54px; flex: none; }
    /* 휴대폰·펼친 폴드(2단): 이름을 맨 위에 한 줄로 넓게, 아래에 사진 | 가격·점수 | 담기 */
    @media (max-width: 480px), (min-width: 850px) and (max-width: 1079px) {
      .item.haspic { --tw: 48px; grid-template-columns: var(--tw) minmax(0, 1fr) auto; grid-template-areas: 'nm nm nm' 'th pr qa' 'th mt qa'; column-gap: 10px; row-gap: 0; padding-top: 6px; padding-bottom: 7px; }
      .item.haspic.bar, .panel.web .item.haspic.bar { --tw: 72px; } .item.bar .th { padding: 0; } .item.bar .th img, .panel.web .item.bar .th img { width: 58px; height: 58px; flex: none; } .item.haspic.ranked { grid-template-columns: 20px var(--tw) minmax(0, 1fr) auto; grid-template-areas: 'rk nm nm nm' '. th pr qa' '. th mt qa'; }
      .item.haspic .rk { align-self: start; line-height: 1.6; margin-right: 0; text-align: left; } .item.haspic .nm { margin-bottom: 3px; } .item .th { height: 48px; }
      .item.haspic .pr, .item.haspic .meta { justify-self: start; } .item.haspic .pr { align-self: end; margin-bottom: 1px; } .item.haspic .meta { margin-top: 1px; } .item.haspic.nometa .pr { grid-row: 2 / 4; margin: 0; }
    }
    /* PC: 마우스를 올린 줄을 옅게 강조, 이름은 최대 두 줄 (오른쪽 가격·점수 두 줄과 높이를 맞춤) */
    @media (hover: hover) and (pointer: fine) { .item:hover { background: var(--tc-b1); } }
    @media (min-width: 481px) and (max-width: 849px), (min-width: 1080px) { .item.haspic .nm { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; } }
    /* 2단 중간 폭(펼친 폴드 등): 가격 범위 · 판매 중인 제품만 · 정렬을 한 줄에 */
    @media (min-width: 850px) and (max-width: 1079px) {
      .panel:is(.web,.split2) .sopts { flex-wrap: nowrap; gap: 8px; align-items: flex-start; } .panel:is(.web,.split2) .sopts .sleft { flex: 1 1 0; min-width: 0; flex-wrap: nowrap; gap: 8px; align-items: flex-start; } .panel:is(.web,.split2) .sopts label { min-height: 28px; }
      .panel:is(.web,.split2) .sopts .prange { flex: 0 1 240px; min-width: 0; flex-wrap: nowrap; align-items: flex-start; } .panel:is(.web,.split2) .sopts .prange > .hint { line-height: 28px; } .panel:is(.web,.split2) .sopts .wonbox { flex: 1 1 0; min-width: 0; margin: 0; }
      .panel:is(.web,.split2) .sopts .prange .maxprice { width: 100%; min-width: 0; } .panel:is(.web,.split2) .sopts .sortsel { flex: none; }
    }
    /* 휴대폰: 가격 범위 한 줄, '판매 중인 제품만'과 정렬 한 줄 (전에는 세 줄) */
    @media (max-width: 480px) { .sopts { row-gap: 6px; } .sopts .sleft { display: contents; } .sopts .prange { flex: 0 0 100%; flex-wrap: nowrap; align-items: flex-start; } .sopts .prange > .hint { line-height: 32px; } .sopts .wonbox { flex: 1 1 0; min-width: 0; margin: 0; } .sopts .prange .maxprice { width: 100%; min-width: 0; } .sopts .sortsel { margin-left: auto; } }
  </style>
  <button class="fab" title="완본체 계산기 열기" hidden>완본체 계산기</button>
  <div class="panel" hidden>
    <header>
      <div class="row"><h1><span class="appname">완본체 부품 계산기</span> <span style="background:#ffd33d;color:#24292f;border-radius:4px;padding:0 5px;font-size:11px;vertical-align:middle">베타</span></h1><div class="hbtns"><button data-act="notes" title="데이터·스크립트 패치노트">패치노트</button><button data-act="settings" title="화면 버튼·단축키 설정">설정</button><button data-act="refresh">새로고침</button><button data-act="close">닫기</button></div></div>
      <div class="meta"></div>
      <div class="tabs"><button data-mode="build">계산기</button><button data-mode="power">파워 계산</button><button data-mode="saved">저장한 견적</button><button data-mode="search">부품 검색</button><button data-mode="parts">부품 비교</button></div>
    </header>
    <div class="notice"></div>
    <div class="controls"></div>
    <div class="body"></div>
  </div>`);

  const $ = s => root.querySelector(s);
  const panel = $('.panel'), body = $('.body'), meta = $('.meta'), controls = $('.controls'), fab = $('.fab'), noticeBox = $('.notice');
  // 12/24 베타 시험: 웹 베타 '환경 > 스크립트 패널: 오른쪽 560'이면 넓은 터치 화면(850px 이상)에서도 스크립트 패널을 오른쪽 560px로 (판매 페이지가 왼쪽에 보임)
  if (!__pccSiteRun && (window.__pccBetaPanel === 'side' || window.__pccBetaPanel === 'half')) {   // half: 화면 절반(최소 400px)
    panel.classList.add('sidepanel');
    root.append(Object.assign(document.createElement('style'), { textContent: '@media (min-width: 850px) { .panel.sidepanel, .panel.sidepanel.wide { width: ' + (window.__pccBetaPanel === 'half' ? 'max(400px, 50vw)' : '560px') + ' !important; right: 0 !important; box-shadow: -8px 0 24px rgba(0,0,0,.2) !important; } }' }));   // el()은 아직 정의 전
  }
  // 1.3.0.4: 휴대폰·태블릿(터치)에서 스크립트 패널은 화면 전체 — 850px 이상(폴드 펼침 등)이면 웹 버전처럼 좌우 2단
  if (!__pccSiteRun && !panel.classList.contains('sidepanel') && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) panel.classList.add('split2');
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach(k => k != null && k !== false && n.append(k));
    return n;
  };
  const applyTitle = () => { const n = root.querySelector('.appname'); if (n) n.textContent = avgMode() ? '전투력 계산기' : '완본체 부품 계산기'; };
  applyTitle();
  const themeStyle = el('style');
  root.append(themeStyle);
  const baseStyle = root.querySelector('style'), lightCss = baseStyle.textContent; let darkText = '', darkNow = false;
  function applyTheme() {
    const t = THEMES[themeId()][1], dark = isDark(), ks = Object.keys(THEME_VARS);
    if (dark !== darkNow) { darkNow = dark; baseStyle.textContent = dark ? darkText || (darkText = darkCss(lightCss)) : lightCss; host.toggleAttribute('data-dark', dark); }
    themeStyle.textContent = dark ? ':host { ' + Object.values(THEME_VARS).map((v, i) => { const c = t ? t[i] : ks[i]; return `--${v}: ${darkTheme(c, 'bg', i)}; --${v}-x: ${darkTheme(c, 'text')}; --${v}-y: ${darkTheme(c, 'line')};`; }).join(' ') + ' }'
        + ' .item .th:has(img), .pic:has(img), .crop.shots img { background: #fff; } .item .th img, .pic img, .picmodal img { filter: brightness(.9); } .panel { border-color: #3a424d; }'
      : t ? ':host { ' + Object.values(THEME_VARS).map((v, i) => `--${v}: ${t[i]};`).join(' ') + ' }' : '';
    if (__pccSiteRun) document.documentElement.style.background = dark ? DARK_BG : '';
  }
  applyTheme();
  if (darkMq && darkMq.addEventListener) darkMq.addEventListener('change', () => { if (darkMode() === 'auto') applyTheme(); });
  // 제품 사진: 다나와 사진 주소는 상품 코드 뒤에 임의의 글자가 붙어서 코드만으로는 못 만듦 → 크롤러가 모은 images.json(상품 코드 → 파일 이름)을
  //   사진이 처음 필요할 때 한 번 받아 저장(7일마다, 없는 제품이면 12시간마다 다시). 사진 자체는 다나와에서 바로 띄움
  const PICS_KEY = 'pcc_pics', IMGS_KEY = 'pcc_imgs_v1', picsOn = () => GM_getValue(PICS_KEY, true) !== false;
  let imgs = null, imgsJob = null, imgsFail = 0;
  const pcodeOf = it => ((it && it.link || '').match(/[?&]pcode=(\d+)/) || [])[1] || '';
  // 다나와 링크가 없는 제품은 images.json에 "분류|제품명"으로 적혀 있음 (같은 모델의 다른 용량 사진 등)
  const picOf = it => { const m = imgs && imgs.m, c = pcodeOf(it); return !m || !it ? '' : c && m[c] ? c : m[it.cat + '|' + it.name] ? it.cat + '|' + it.name : ''; };
  const imgsOld = it => { if (!imgs) imgs = GM_getValue(IMGS_KEY, null); return (!imgs || !imgs.m || Date.now() - imgs.ts > (picOf(it) ? 7 * 864e5 : 432e5)) && Date.now() - imgsFail > 3e5; };
  const loadImgs = () => imgsJob || (imgsJob = fetchText(DATA_BASE + 'images.json?t=' + Math.floor(Date.now() / 36e5)).then(t => { const m = JSON.parse(t); imgs = { ts: Date.now(), m }; GM_setValue(IMGS_KEY, imgs); })
    .catch(() => { imgsFail = Date.now(); }).then(() => { imgsJob = null; }));
  function imgUrl(it) {
    const c = picOf(it), n = c && imgs.m[c]; if (!n) return '';
    if (n.startsWith('https://')) return n; if (n.startsWith('pic/')) return DATA_BASE + n;   // 다나와에 사진이 없는 제품: 다른 곳의 사진 주소 / 저장소 pic 폴더에 올린 사진
    const z = c.padStart(9, '0');
    return 'https://img.danuri.io/catalog-image/' + (n.includes('/') ? n : `${z.slice(6)}/${z.slice(3, 6)}/${z.slice(0, 3)}/${n}`);
  }
  // 사진 크게 보기 (상세·비교 공용): 이미 받은 사진을 먼저 띄우고 큰 사진(600)이 오면 바꿈
  function openPic(it, src) {
    const u = imgUrl(it); if (!u) return;
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    const close = () => m.remove(), im = el('img', { alt: it.name + ' 사진', referrerpolicy: 'no-referrer' }), big = el('img', { referrerpolicy: 'no-referrer' });
    im.src = src; big.addEventListener('load', () => { im.src = big.src; }); big.src = u + '?shrink=600:600';
    const m = el('div', { class: 'notes-modal picmodal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box' },
        el('div', { class: 'notes-hd' }, el('b', { text: it.name }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        im, /^https:\/\//.test(it.link) ? el('a', { class: 'btn', href: it.link, target: '_blank', rel: 'noopener noreferrer', text: pcodeOf(it) ? '다나와에서 보기 ↗' : '제품 페이지 보기 ↗' }) : null));
    panel.append(m); pinModal(m);
  }
  const zoomIcon = () => {   // 돋보기 (사이트 보안 설정에 안 걸리게 요소로 그림)
    const S = (t, a) => { const n = document.createElementNS('http://www.w3.org/2000/svg', t); Object.entries(a).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
    const g = S('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'aria-hidden': 'true' });
    g.append(S('circle', { cx: '10.5', cy: '10.5', r: '5.5' }), S('path', { d: 'M15 15l4.5 4.5M10.5 8.3v4.4M8.3 10.5h4.4' })); return el('span', { class: 'zi' }, g);
  };
  // 사진 칸 하나 (누르면 크게 보기). 사진이 없거나 못 불러오면 'no' 표시 → 상세는 칸을 숨기고 비교는 '사진 없음'
  function picBox(it, done) {
    const box = el('button', { type: 'button', class: 'pic', title: '크게 보기', 'aria-label': it.name + ' 사진 크게 보기', onclick: e => { e.stopPropagation(); const i = box.querySelector('img'); if (i && i.naturalWidth) openPic(it, i.src); } });
    const no = () => { box.replaceChildren(); box.disabled = true; box.removeAttribute('title'); box.setAttribute('aria-label', '사진 없음'); box.classList.add('no'); if (done) done(); };
    const put = () => {
      const u = imgUrl(it); if (!u) { no(); return; }
      const im = el('img', { alt: '', referrerpolicy: 'no-referrer', decoding: 'async' }); let n = 0;
      const small = () => { n++; im.src = u + '?shrink=160:160'; };
      im.addEventListener('error', () => { if (n) no(); else small(); });   // 큰 크기만 안 되거나 아주 늦는(7초 이상) 사진이 가끔 있음 → 작은 크기로 한 번 더
      setTimeout(() => { if (!n && !im.naturalWidth) small(); }, 3000);
      im.src = u + '?shrink=330:330'; box.append(im, zoomIcon());
    };
    if (imgsOld(it)) loadImgs().then(put); else put();
    return box;
  }
  // 검색 목록용 작은 사진: 칸 크기가 정해져 있어 사진이 늦거나 없어도 줄이 흔들리지 않음. 화면 근처에 왔을 때만 받음
  function thumb(it) {
    const box = el('span', { class: 'th' });
    const put = () => {
      const u = imgUrl(it); if (!u) return;
      const im = el('img', { alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', width: '48', height: '48' });
      im.addEventListener('error', () => im.remove()); im.src = u + '?shrink=160:160'; box.append(im);
    };
    if (imgsOld(it)) loadImgs().then(put); else put();
    return box;
  }
  // 사진이 있는 목록 줄 (추천순·이름 검색·'검색어+항목' 공용). meta = 분류·점수·항목 값 (가격 아래)
  //   이름 끝의 짧은 낱말(1TB, II, W 등)은 앞 낱말과 붙여서 혼자 다음 줄로 떨어지지 않게
  //   RAM·SSD만 있는 목록은 사진 칸을 옆으로 넓힘 (막대 모양이라 정사각 칸에서는 가늘게 보임. 섞인 목록은 가격 줄이 어긋나지 않게 그대로)
  function picItem(it, i, num, ...meta) {
    const p = minPrice(it), ms = meta.filter(Boolean), bar = currentResults.every(x => x.cat === 'RAM' || x.cat === 'SSD');
    return el('div', { class: 'item haspic' + (num ? ' ranked' : '') + (ms.length ? '' : ' nometa') + (bar ? ' bar' : ''), 'data-idx': String(i) },
      num ? el('span', { class: 'rk', text: num }) : null, thumb(it), el('span', { class: 'nm', text: it.name.replace(/ (\S{1,5})$/, '\u00a0$1'), onmouseenter: e => { const n = e.currentTarget; n.title = n.scrollHeight > n.clientHeight + 2 ? it.name : ''; } }),
      el('span', { class: 'pr' + (p === null ? ' muted' : ''), text: p === null ? '가격 없음' : (it.prices.length > 1 ? won(p) + '~' : won(p)) }),
      ms.length ? el('span', { class: 'meta' }, ...ms) : null, quickAdd(it));
  }
  const won = p => (p === null || p === undefined) ? '-' : Math.round(p).toLocaleString('ko-KR') + '원';
  const minPrice = it => { const ps = it.prices.map(p => p.price).filter(p => p !== null); return ps.length ? Math.min(...ps) : null; };
  const optLabel = cat => cat === 'SSD' || cat === 'RAM' ? '용량' : (cat === '케이스' || cat === 'CPU쿨러') ? '색상' : '옵션';

  // ----- 견적 계산 -----
  function defaultOpt(it, cap, color) {
    const ps = it.prices;
    if (it.cat === 'SSD') return ps[0] ? ps[0].opt : '';
    if (cap && (it.cat === 'RAM')) return cap;                       // 품절이어도 요청한 용량 유지
    if (color && (it.cat === '케이스' || it.cat === 'CPU쿨러' || it.cat === '시스템팬')) {
      const m = ps.find(p => p.opt.includes(color)); if (m) return m.opt;
      // 12/25(1.4.2.1): 색 옵션이 아예 없는 제품은 이름에 든 색(chromax.black, WHITE LED 등)일 뿐이라 있는 옵션을 고름. 색 옵션이 있거나 시트 색상과 다르면 예전처럼 요청한 색상 유지
      const own = spec(it, '색상');
      if (!ps.length || (own && !own.includes(color)) || ps.some(p => /블랙|화이트|실버|그레이|레드|핑크|블루|골드|브라운|베이지|그린|퍼플|옐로|오렌지|네이비|우드|크림|민트|투톤|black|white|silver|gr[ae]y|red|pink|blue|gold/i.test(p.opt))) return color;
    }
    if (!ps.length) return '';
    // 색상이 안 적혀 있으면 블랙(기본 색) 쪽을 먼저 고름
    if (!color && (it.cat === '케이스' || it.cat === 'CPU쿨러' || it.cat === '시스템팬')) {
      const single = p => it.cat !== '시스템팬' || !/(^|\D)([2-9]|\d{2,})\s*(개|팩)/.test(p.opt);   // 시스템팬은 낱개(1개) 옵션 먼저
      const blk = ps.find(p => /블랙|black/i.test(p.opt) && p.price !== null && single(p)) || ps.find(p => /블랙|black/i.test(p.opt) && p.price !== null) || ps.find(p => /블랙|black/i.test(p.opt));
      if (blk) return blk.opt;
    }
    const priced = ps.filter(p => p.price !== null);
    return (priced.length ? priced.reduce((a, b) => (a.price <= b.price ? a : b)) : ps.find(p => p.sameSpec != null) || ps[0]).opt;
  }
  // 12/26: 값이 크게 튄 SSD·그래픽카드의 비교 기준 제품 (없으면 null). 가격 자료가 바뀌면 새로 계산
  const altCache = new WeakMap();
  const altOf = (it, p) => { if (!it || !p || !p.price || (it.cat !== 'SSD' && it.cat !== '그래픽카드')) return null; if (!altCache.has(p)) altCache.set(p, PCC.gradeAlt(db.items, it, p.opt || '', p.price, it.cat === 'SSD')); return altCache.get(p); };
  // SSD는 '제품 최저가'를 직접 고른 줄만 제품 가격, 나머지는 동급 최저가
  const altSame = (row, a) => { const m = row.altMode || (row.ramMode === 'product' ? 'product' : ''); return m !== 'product'; };   // 1.5.2.7: 램처럼 모두 동급이 기본
  const altShow = a => a.hot && !a.ssd;   // 노란 상자는 값이 튄 그래픽카드만. SSD는 램처럼 altCalm 한 줄 (1.5.4)
  const altCalm = a => !a || !a.ssd ? '' : a.on ? `동급 최저가: ${a.name} (담은 제품은 ${a.n > 1 ? '1개 ' : ''}${won(a.own / a.n)})` : '';
  // 견적 한 줄의 동급 정보: SSD는 '동급 최저가'가 기본(row.ramMode가 'product'가 아니면), 제품은 그대로 두고 가격만 불러옴. 그래픽카드는 안내만(on: false)
  function rowAlt(row) {
    const it = byKey.get(row.key); if (!it || row.custom != null) return null;
    const p = row.opt ? it.prices.find(x => x.opt === row.opt) : it.prices[0], a = altOf(it, p); if (!a) return null;
    const n = row.count || 1;
    return { ssd: it.cat === 'SSD', on: it.cat === 'SSD' && altSame(row, a), hot: !!a.hot, it: a.it, name: a.it.name, unit: a.price, price: a.price * n, own: p.price * n, n, pct: Math.round((p.price / a.price - 1) * 100) };
  }
  const altTag = row => { const a = rowAlt(row); return a && a.on ? ' (동급 최저가)' : ''; };
  // 안내 글: 화면·이미지·글 복사·링크 공유에서 같은 문장
  const altNote = a => ({ h: `같은 칩셋 제품보다 ${a.pct}% 이상 비쌉니다`, t: `매물이 적어 가격이 튀었을 수 있습니다. 할인율이 실제보다 높게 나올 수 있으니 확인하세요.` });
  const altWarn = (h, t, extra) => el('div', { class: 'altnote' }, el('i', { class: 'wi' }, '!'), el('div', {}, el('b', { text: h }), t ? el('div', { text: t }) : null, extra || null));
  function rowPrice(row) {
    if (row.custom != null) return row.custom;   // 사용자가 직접 입력한 가격 우선
    { const a = rowAlt(row); if (a && a.on) return a.price; }
    const it = byKey.get(row.key); if (!it) return null;
    const p = row.opt ? it.prices.find(x => x.opt === row.opt) : it.prices[0];
    if (!p) return null;
    let v = p.price;
    if (it.cat === 'RAM') { if (row.ramMode === 'same' && p.sameSpec != null) v = p.sameSpec; if (v != null) v *= (row.count || 1); }
    if (['그래픽카드', '시스템팬', 'SSD'].includes(it.cat) && v != null) v *= (row.count || 1);   // 듀얼 그래픽카드, 시스템팬·SSD 여러 개 (1.1.31: SSD)
    return v;
  }
  // 램 용량 표기: 패키지는 "32GB 패키지(16GB×2)", 일반 램은 "16GB × 2개"
  const ramCapText = PCC.ramCapText;
  const optText = (it, o) => (it && it.cat === 'RAM' ? PCC.ramOptText(it, o) : o || '');   // 램 4개 구성은 '96GB (24GB×4)'
  const ramQty = r => (r.count || 1) > 1 ? (PCC.isPkg(byKey.get(r.key)) ? ` × ${r.count}세트` : ' × ' + r.count) : '';
  const rowQty = r => ['RAM', '그래픽카드', '시스템팬', 'SSD'].includes(r.cat) ? ramQty(r) : '';   // 1.1.30: 견적 비교에 그래픽카드·시스템팬 개수도
  const estPerf = (r, rs) => PCC.perfOf({ it: byKey.get(r.key) }, rs.map(x => ({ it: byKey.get(x.key), opt: x.opt, count: x.count || 1 })));   // 1.8.4: 견적 비교의 성능 점수 (rs = 그 견적의 같은 분류 줄)
  // 흑금치 동일스펙 최저가의 기준 제품 (다나와 링크)
  function sameFromEl(p, own) {
    const f = p && p.sameFrom; if (!f) return null;
    // 12/26: 튜닝램도 제품 이름이 나오고, 담은 제품 자신이 최저가면 그렇게 적음
    const nm = own && f.name === own.name ? '담은 제품' : f.name + (f.more ? ` 외 ${f.more}개` : ''), mine = own && f.name !== own.name && p.price != null && p.price !== p.sameSpec ? ` (담은 제품은 1${PCC.isPkg(own) ? '세트' : '개'} ${won(p.price)})` : '';
    const txt = (f.sub ? `AS 정상 제품이 더 저렴 → ${nm}` : f.shortAs ? `동일스펙 최저가 (AS ${f.warranty}): ${nm}` : `동일스펙 최저가: ${nm}`) + mine;   // 12/24: 무슨 최저가인지 바로 읽히게
    return /^https?:/.test(f.link || '') ? el('a', { class: 'samefrom' + (f.sub ? ' sub' : ''), href: f.link, target: '_blank', rel: 'noopener', text: txt }) : el('span', { class: 'samefrom' + (f.sub ? ' sub' : ''), text: txt });
  }
  const PKG_NOTE = '2개 묶음으로 파는 튜닝램(패키지)은 전체 용량(예: 32GB)으로 고르고, 개수는 1세트로 두세요.';
  const pkgNote = () => el('div', { class: 'pkgnote', }, el('i', { class: 'wi' }, '!'), PKG_NOTE);
  function makeRow(it, extra = {}) {
    return { key: keyOf(it), cat: it.cat, opt: defaultOpt(it, extra.cap, extra.color), count: extra.count || 1,
      ramMode: 'same', line: extra.line || '', cands: extra.cands || [keyOf(it)] };
  }
  // 1.1.31: 읽은 개수(x3·2개)를 그대로 쓰는 분류 (케이스 등은 '팬 x3 포함' 같은 글이 있어 제외)
  const COUNT_CATS = ['시스템팬', '그래픽카드', 'SSD'];
  const packOf = (it, cap, count, kitAll) => it.cat === 'RAM' ? PCC.ramPack(it, cap, count || 1, kitAll) : { cap, count: COUNT_CATS.includes(it.cat) ? (count || 1) : 1 };
  function rowFromMatch(m) {
    const it = m.cands[0].it;
    const rp = packOf(it, m.cap, m.count, m.kitAll);
    const row = makeRow(it, { cap: rp.cap, color: m.color, count: rp.count, line: m.orig || m.line, cands: m.cands.map(c => keyOf(c.it)) });
    row.score = m.cands[0].s;
    if (m.check) row.check = true;   // 1.1.30: 비슷한 제품과 점수 차이가 작으면 '확인 필요'
    return row;
  }
  // 읽은 글자를 고쳤을 때: 그 줄만 다시 찾고, 위쪽 글상자의 같은 부분도 고쳐 둠 (다시 "부품 찾기"를 눌러도 유지)
  function fixText(oldText, newText) {
    const parts = String(oldText || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return;
    const re = new RegExp(parts.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'));
    if (re.test(build.text)) build.text = build.text.replace(re, () => newText);
    else build.text = (build.text.trim() ? build.text.trim() + '\n' : '') + newText;
  }
  function rematch(newText, hintCat) {
    const t = newText.trim();
    if (!t) return null;
    const q = hintCat && !PCC.parseLine(t).cat ? `${hintCat} : ${t}` : t;
    let m = PCC.matchText(db, q).find(x => x.cands.length);
    if (!m && q !== t) m = PCC.matchText(db, t).find(x => x.cands.length);   // 분류 힌트가 틀렸을 수도 있음
    return m || null;
  }
  function editRowText(idx, newText) {
    const row = build.rows[idx], t = newText.trim();
    if (!row || !t || t === (row.line || '')) { render(); return; }
    fixText(row.line, t);
    const m = rematch(t, row.cat);
    if (m) { const n = rowFromMatch(m); n.line = t; build.rows[idx] = n; }
    else { build.rows.splice(idx, 1); build.misses.push(t); showToast('고친 글자로도 부품을 찾지 못했습니다.', 2000); }
    build.rows.sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat));
    saveBuild(); render();
  }
  function editMissText(idx, newText) {
    const old = build.misses[idx], t = newText.trim();
    if (old == null || !t || t === old) { render(); return; }
    fixText(old, t);
    const m = rematch(t, PCC.parseLine(old).cat);
    if (m) {
      build.misses.splice(idx, 1); if (build.missInfo) delete build.missInfo[old];
      const n = rowFromMatch(m); n.line = t;
      const same = build.rows.findIndex(x => x.key === n.key);
      if (same >= 0) build.rows[same] = n; else build.rows.push(n);
      build.rows.sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat));
    } else { build.misses[idx] = t; showToast('고친 글자로도 부품을 찾지 못했습니다.', 2000); }
    saveBuild(); render();
  }
  // 글자를 눌러서 바로 고치는 입력칸
  function editableText(text, onSave, cls) {
    const span = el('span', { class: 'edtext ' + (cls || ''), title: '눌러서 읽은 글자 고치기', text });
    span.addEventListener('click', () => {
      const inp = el('input', { class: 'textinput', value: text });
      let closed = false;
      const done = save => { if (closed) return; closed = true; if (save) onSave(inp.value); else render(); };
      inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
      inp.addEventListener('blur', () => done(true));
      span.replaceWith(inp); inp.focus(); inp.select();
    });
    return span;
  }
  // 1.1.30: '찾지 못함' 줄에 이유와 후보를 같이 기억 (그래픽카드 칩셋만 적힌 줄, 제조사 없는 비슷한 이름 등)
  function pushMiss(m) {
    if (/^\s*(os|운영|윈도우|windows)/i.test(m.line) || !PCC.looksLikePart(m.orig || m.line) || m.brandOnly || m.section) return;
    const l = m.orig || m.line;
    build.misses.push(l);
    if (m.why || (m.picks || []).length) (build.missInfo = build.missInfo || {})[l] = { why: m.why || '', picks: (m.picks || []).map(keyOf) };
  }
  // 줄 하나에서 찾은 행들을 정리: 두 번 읽은 결과·같은 종류 조각은 더 잘 맞는 쪽만
  function addMatched(rows, row) {
    const dupIdx = rows.findIndex(x => x.key === row.key);
    const sameIdx = dupIdx >= 0 ? dupIdx : rows.findIndex(x => x.cat === row.cat && !(x.score >= 0.85 && row.score >= 0.85));
    if (sameIdx >= 0) { if (row.score > rows[sameIdx].score) rows[sameIdx] = row; return; }
    rows.push(row);
  }
  // 1.1.30: '추가로 찾기' — 입력한 글의 부품을 지금 견적에 더함 (기존 줄 유지, 같은 부품은 중복 안 함·램/SSD는 허용), 입력창은 비움
  function runMatchAdd() {
    const fresh = [];
    const ax0 = PCC.accFromText(db, build.text), ms0 = PCC.matchText(db, ax0.rest), ax = ax0.hits.length ? PCC.accFromText(db, build.text, accGpu(ms0) || accGpu(build.rows.map(r => ({ cands: [{ it: byKey.get(r.key) || {} }] })))) : ax0, axn = addAccHits(ax.hits, false);   // 01/01: 액세서리 줄은 따로
    for (const m of ms0) { if (!m.cands.length) pushMiss(m); else addMatched(fresh, rowFromMatch(m)); }
    let added = 0;
    for (const r of fresh) {
      if (!['RAM', 'SSD'].includes(r.cat) && build.rows.some(x => x.key === r.key)) continue;
      build.rows.push(r); added++;
    }
    build.rows.sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat));
    build.misses = [...new Set(build.misses)];
    build.text = '';
    state.inFold = build.rows.length > 0;
    saveBuild(); render();
    showToast(added || axn ? `${[added ? `부품 ${added}개` : '', axn ? `액세서리 ${axn}개` : ''].filter(Boolean).join(', ')}를 견적에 더했습니다.` : '새로 더할 부품을 찾지 못했습니다.', 1800);
  }
  function clearBuild() { build = { text: '', rows: [], misses: [], missInfo: {}, sale: '', discount: '' }; ocrShots = []; state.inFold = false; saveBuild(); render(); }
  function runMatch() {
    const ax0 = PCC.accFromText(db, build.text), results = PCC.matchText(db, ax0.rest);   // 01/01: 액세서리 줄(스트리머 등)은 빼서 액세서리 칸으로
    addAccHits(ax0.hits.length ? PCC.accFromText(db, build.text, accGpu(results)).hits : [], true);
    const prev = build.rows || [];   // 다시 찾기 전 행 (손으로 바꾼 내용을 살리기 위해)
    build.rows = []; build.misses = []; build.missInfo = {};
    for (const m of results) {
      if (!m.cands.length) { pushMiss(m); continue; }
      // 같은 부품이 이미 있거나(두 번 읽은 결과·사진 속 글자), 같은 종류인데 둘 중 하나라도 확실하지 않으면 더 잘 맞는 쪽만 남김
      // 단, 둘 다 확실하게 다른 제품이면(예: SSD 2개) 둘 다 둠
      addMatched(build.rows, rowFromMatch(m));
    }
    // 사진을 나눠 여러 번 읽을 때 앞에서 손으로 고친 내용 유지:
    //   같은 읽은 글자에서 나온 행은 고른 후보·옵션·개수·직접 입력 가격·램 가격 기준을 그대로,
    //   '부품 직접 추가'로 넣은 행(읽은 글자 없음)은 그대로 남김
    for (const r of build.rows) {
      const o = prev.find(x => x.line && x.line === r.line);
      if (!o) continue;
      Object.assign(r, { key: o.key, cat: o.cat, opt: o.opt, count: o.count, custom: o.custom, ramMode: o.ramMode, altMode: o.altMode, check: o.check });
      if (!r.cands.includes(o.key)) r.cands.unshift(o.key);
    }
    for (const o of prev) if (!o.line && !build.rows.some(x => x.key === o.key)) build.rows.push(o);
    // 손으로 고친 내용을 되살리면서 같은 부품이 두 줄이 될 수 있음 → 램·SSD 말고는 같은 부품 하나만 (두 번 읽은 결과 등)
    build.rows = build.rows.filter((r, i, a) => ['RAM', 'SSD'].includes(r.cat) || a.findIndex(x => x.key === r.key) === i);
    build.rows.sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat));
    // 이미 찾은 종류의 부품 조각(두 번 읽기에서 나온 잔여 줄 등)은 '찾지 못함'에서 뺌
    const have = new Set(build.rows.map(r => r.cat));
    build.misses = [...new Set(build.misses)].filter(l => !have.has(PCC.parseLine(l).cat));
    for (const l of Object.keys(build.missInfo)) if (!build.misses.includes(l)) delete build.missInfo[l];
    state.inFold = build.rows.length > 0;   // 1.1.30: 담은 직후 입력 영역을 접음 (접힌 바에서 다시 펼침)
    saveBuild(); render();
  }
  // 화면은 그대로 두고 견적에만 담기 (부품 비교·파워 계산 탭용)
  function addQuiet(it) { const pt = panel.scrollTop, bt = body.scrollTop; putPart(it, () => { render(); panel.scrollTop = pt; body.scrollTop = bt; }); }   // 12/26: 담은 뒤에도 보던 자리 유지
  // 12/25: 그래픽카드는 여러 장 담을 수 있음 (서로 다른 2종 포함). 한도 = 메인보드에서 그래픽카드를 꽂을 수 있는 슬롯 수 (보드가 없으면 2)
  // 그래픽카드가 여러 줄이면 주 카드(성능 점수 높은 쪽)를 항상 위로 (적은 순서와 상관없이)
  function gpuFirst(rows) {
    const at = rows.map((r, i) => (r.cat === '그래픽카드' && byKey.get(r.key) ? i : -1)).filter(i => i >= 0); if (at.length < 2) return rows;
    const pf = r => parseFloat(byKey.get(r.key).perf) || 0, g = at.map(i => rows[i]).sort((a, b) => pf(b) - pf(a)), out = rows.slice();
    at.forEach((i, k) => { out[i] = g[k]; }); return out;
  }
  const gpuRowsOf = () => build.rows.filter(r => r.cat === '그래픽카드' && byKey.get(r.key));
  function gpuMax() {
    const mb = build.rows.map(r => byKey.get(r.key)).find(x => x && x.cat === '메인보드'), n = mb ? PCC.gpuSlots(mb).length : 0;
    return n || 2;
  }
  // 견적에 담기 (한 개만 담는 분류는 바꿈, 그래픽카드는 같은 제품이면 +1, 다른 제품이면 물어봄). done: 담은 뒤 할 일
  function putPart(it, done) {
    const fin = msg => {
      const pf = r => { const x = byKey.get(r.key); return (x && parseFloat(x.perf)) || 0; };
      build.rows.sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat) || (a.cat === '그래픽카드' ? pf(b) - pf(a) : 0));
      saveBuild(); showToast(msg, 1800); done();
    };
    if (it.cat === '그래픽카드') {
      const g = gpuRowsOf(), tot = g.reduce((a, r) => a + (r.count || 1), 0), max = gpuMax(), same = g.find(r => r.key === keyOf(it));
      if (same) {
        if (tot >= max) { showToast(`이미 담은 그래픽카드입니다. (이 견적은 최대 ${max}개)`, 2200); return; }
        same.count = (same.count || 1) + 1; fin(`같은 그래픽카드를 하나 더 담았습니다 (${same.count}개)`); return;
      }
      if (g.length) {
        const swap = r => () => { const old = byKey.get(r.key); build.rows[build.rows.indexOf(r)] = makeRow(it); fin(`그래픽카드를 바꿨습니다: ${PCC.gpuTag(old)} → ${PCC.gpuTag(it)}`); };
        askChoice('그래픽카드가 이미 있습니다', `담긴 것\n${g.map(r => '· ' + byKey.get(r.key).name + ((r.count || 1) > 1 ? ' × ' + r.count : '')).join('\n')}\n새로 담을 것\n· ${it.name}` + (tot >= max ? `\n\n메인보드에 그래픽카드를 꽂을 슬롯이 ${max}개라 더 추가할 수 없습니다.` : ''),
          [...g.map(r => [g.length > 1 ? `${PCC.gpuTag(byKey.get(r.key))} 대신 담기` : '바꾸기', swap(r)]), ...(tot < max ? [[`${tot + 1}번째 그래픽카드로 추가`, () => { build.rows.push(makeRow(it)); fin(`그래픽카드를 추가했습니다 (모두 ${tot + 1}개)`); }]] : [])]);
        return;
      }
    }
    const one = !['RAM', 'SSD', '시스템팬', '그래픽카드'].includes(it.cat);   // CPU·보드·파워·케이스·쿨러는 한 개만: 같은 종류가 있으면 바꿈
    const k = one ? build.rows.findIndex(r => r.cat === it.cat) : -1;
    if (k >= 0) build.rows[k] = makeRow(it); else build.rows.push(makeRow(it));
    fin(`견적에 담았습니다: ${it.name}` + (k >= 0 ? ` (기존 ${it.cat} 바꿈)` : ''));
  }
  // 버튼 여러 개로 고르는 창 (취소·Esc·바깥 누르면 닫힘)
  function askChoice(title, msg, btns) {
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    const close = () => { m.remove(); document.removeEventListener('keydown', key, true); };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    const m = el('div', { class: 'notes-modal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box askbox', style: 'max-width:380px' },
        el('div', { class: 'notes-hd' }, el('b', { text: title }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        el('div', { style: 'padding:4px 0 12px;line-height:1.5;white-space:pre-line;max-height:50vh;overflow-y:auto', text: msg }),
        el('div', { class: 'btnrow jend' }, el('button', { class: 'btn ghost sm', text: '취소', onclick: close }), btns.map(([t, fn], i) => el('button', { class: 'btn sm' + (i === btns.length - 1 ? '' : ' ghost'), text: t, onclick: () => { close(); fn(); } })))));
    panel.append(m); pinModal(m); document.addEventListener('keydown', key, true);
  }
  // 12/24: 케이스 가점 'NGbps Type-C 지원'에 지금 견적의 메인보드 기준 꼬리말 — 보드 헤더가 더 느리면 '(현재 조합: 10Gbps로 동작)', 헤더가 없으면 '사용 불가'
  //   점수·시트 값은 그대로, 표시할 때만 붙임. 보드가 없거나 속도가 같거나 빠르면 붙이지 않음
  function cTypeTail(it) {
    if (!it || it.cat !== '케이스') return null;
    const mb = checkRows().map(r => r.it).find(x => x && x.cat === '메인보드'); if (!mb) return null;
    const sv = (x, k) => String((x.allSpecs.find(([a]) => a === k) || [])[1] || '');
    const gb = t => Math.max(0, ...[...t.matchAll(/(\d+)\s*Gbps\s*Type-C/gi)].map(m => Number(m[1])));
    const head = sv(mb, '전면 USB 헤더'), cs = gb(sv(it, '전면 USB'));
    if (!head || !cs) return null;
    if (!/Type-C/i.test(head)) return ' (현재 조합: 메인보드에 C타입 헤더가 없어 사용 불가)';
    const m = gb(head); return m && m < cs ? ` (현재 조합: ${m}Gbps로 동작)` : null;
  }
  const withCTail = (it, items) => { const tl = cTypeTail(it); return tl ? items.map(x => /Type-C|C타입/i.test(x.t) ? { ...x, t: x.t + tl } : x) : items; };
  // 1.2.1: 계산기 부품 줄의 가점·감점·이슈 (토글). 항목에 마우스를 올리면 '감점 설명' 탭의 설명
  function partEvalLines(it) {
    if (!it) return null;
    const box = el('div', { class: 'pev' });
    // 1.2.2: 설명이 있는 항목은 눌러서 바로 아래에 설명 팝업 (마우스를 올려도 보임), 다시 누르면 닫힘
    let open = null;
    const pop = (sp, x, row) => {
      const was = open && open.sp === sp;
      if (open) { open.box.remove(); open.sp.classList.remove('on'); open = null; }
      if (was) return;
      const b = el('div', { class: 'pevpop' }, el('b', { text: x.t }), el('span', { text: ' — ' + x.d }));
      row.after(b); sp.classList.add('on'); open = { sp, box: b };
    };
    const line = (mark, cls, label, items) => {
      if (!items.length) return;
      const row = el('div', { class: 'pevl ' + cls }, el('b', { text: mark + ' ' + label + ': ' }));
      items.forEach((x, i) => {
        if (i) row.append(', ');
        const sp = el('span', { text: x.t, title: x.d || '', class: x.d ? 'hasd' : '' });
        if (x.d) { sp.setAttribute('role', 'button'); sp.tabIndex = 0; sp.addEventListener('click', e => { e.stopPropagation(); pop(sp, x, row); }); }
        row.append(sp);
      });
      box.append(row);
    };
    line('+', 'plus', '가점', withCTail(it, PCC.explainItems(db, it, '가점')));
    line('−', 'minus', '감점', PCC.explainItems(db, it, '감점'));
    line('!', 'iss', '이슈', PCC.explainItems(db, it, '이슈'));
    return box.children.length ? box : null;
  }
  // 1.2.0: 추천 2·0점 부품 경고 줄 — '⚠ 기준 문구 · 이유: 감점 요소 앞 1~2개' (4점은 표시 안 함)
  const lowWhy = it => String(it.minus || '').split(',').map(t => t.trim()).filter(t => t && !/^(없음|-)$/.test(t)).slice(0, 2).join(', ');
  // 1.2.1: 기준 문구(점수표에 있음)는 빼고 이 제품의 이유만 — '⚠ 추천 0점: 디램리스, QLC'
  function lowRecWarn(it) {
    const n = parseFloat(it && it.rec);
    if (!it || it.cat === '케이스' || isNaN(n) || n > 2) return null;
    const w = lowWhy(it);
    return el('div', { class: 'lowrec' + (n === 0 ? ' z' : '') }, el('i', { class: 'wi' }, '!'), `추천 ${n}점` + (w ? `: ${w}` : ''));
  }
  // 1.1.30: 검색 목록 행의 '+' — 상세로 들어가지 않고 견적·비교에 바로 담기
  const scoreBadges = it => {   // 1.1.31: 검색 목록에도 성능·추천 점수
    const lv = v => { const n = parseFloat(v); return isNaN(n) ? '' : n < 5 ? 'lo' : n < 7 ? 'mid' : 'hi'; };
    return it.cat !== '케이스' && (it.perf || it.rec) ? el('span', { class: 'scorebox' },
      el('span', { class: 'sc ' + lv(it.perf), text: '성능 ' + (it.perf || '-') }), el('span', { class: 'sc ' + lv(it.rec), text: '추천 ' + (it.rec || '-') })) : null;
  };
  // ----- 12/24 비교 추가 모드: 부품 비교 탭 '+ 비교할 부품 찾기' → 부품 검색 탭을 비교 담기 전용으로 -----
  //   일반 검색 상태(검색어·분류·조건·정렬·가격)는 들어갈 때 따로 보관하고 나올 때 되돌림
  //   분류: 비교에 담긴 부품이 있으면 마지막에 담은 부품의 분류로 고정, 비어 있으면 '전체' → 첫 부품을 담는 순간 그 분류로 고정
  const CMP_SNAP = ['query', 'cat', 'filters', 'fEdit', 'fPop', 'fQ', 'sort', 'minPrice', 'maxPrice', 'onlyPriced', 'side', 'selected'];
  const cmpLockCat = () => { const l = loadPartCmp().map(k => byKey.get(k)).filter(Boolean); return l.length ? l[l.length - 1].cat : null; };
  function enterCmpMode() {
    const snap = {}; CMP_SNAP.forEach(k => { snap[k] = state[k]; });
    state.cmpMode = { snap, free: false };
    Object.assign(state, { query: '', cat: cmpLockCat() || '전체', filters: [], fEdit: null, fPop: false, fQ: '', sort: 'auto', minPrice: '', maxPrice: '', side: null, selected: null, mode: 'search' });
    if (searchInput) searchInput.value = '';
    render();
  }
  function exitCmpMode() {
    if (!state.cmpMode) return;
    const snap = state.cmpMode.snap; state.cmpMode = null;
    Object.assign(state, snap);
    if (searchInput) searchInput.value = state.query || '';
  }
  // 담기·빼기 뒤 화면 갱신: 목록을 다시 그리지 않고 버튼·배너 숫자만 바꿈 (스크롤 위치 유지). 첫 부품이면 분류 고정을 위해 다시 그림
  function cmpToggle(it) {
    const before = loadPartCmp(), had = before.includes(keyOf(it));
    togglePartCmp(it);
    const after = loadPartCmp(), dropped = before.filter(k => !after.includes(k) && k !== keyOf(it)).map(k => byKey.get(k)).filter(Boolean);
    showToast(had ? '비교표에서 뺐습니다.' : dropped.length ? `비교표는 최대 ${PCMP_MAX}개라 먼저 담은 ${dropped[0].name}을(를) 뺐습니다.` : `비교표에 담았습니다 (${after.length}개)`, dropped.length ? 2600 : 1500);
    if (state.cmpMode && !state.cmpMode.free && !had && before.length === 0 && state.cat !== it.cat) { state.cat = it.cat; state.filters = []; state.fEdit = null; state.fPop = false; render(); return; }
    refreshCmpUI();
  }
  function cmpBtn(it, big) {
    const on = inPartCmp(it);
    return el('button', { class: (big ? 'btn ghost' : 'qadd') + ' cmpadd' + (on ? ' done' : ''), 'data-ck': keyOf(it), title: on ? '비교표에 담겨 있습니다. 누르면 뺍니다.' : '비교표에 담기',
      text: on ? '담김 ✓' : (big ? '+ 비교에 담기' : '+ 비교'), onclick: e => { e.stopPropagation(); cmpToggle(it); } });
  }
  function refreshCmpUI() {
    const l = loadPartCmp();
    root.querySelectorAll('.cmpadd[data-ck]').forEach(b => { const on = l.includes(b.dataset.ck), big = b.classList.contains('btn');
      b.classList.toggle('done', on); b.textContent = on ? '담김 ✓' : (big ? '+ 비교에 담기' : '+ 비교'); b.title = on ? '비교표에 담겨 있습니다. 누르면 뺍니다.' : '비교표에 담기'; });
    const n = root.querySelector('.cmpbar .cmpn'); if (n) n.textContent = `비교표 보기 (현재 ${l.length}개)`;
  }
  function cmpBar() {
    const lock = !state.cmpMode.free && state.cat !== '전체' ? state.cat : '';
    return el('div', { class: 'cmpbar' },
      el('span', { class: 'cmpt', text: `비교표에 추가할 ${lock || '부품'} 선택 중` }),
      lock ? el('button', { class: 'linkbtn cmpfree', title: '분류 고정을 풀고 다른 분류도 비교표에 담기', text: '다른 분류', onclick: () => { state.cmpMode.free = true; render(); } }) : null,
      el('button', { class: 'btn sm cmpn', text: `비교표 보기 (현재 ${loadPartCmp().length}개)`, onclick: () => { exitCmpMode(); state.mode = 'parts'; render(); } }));
  }
  // ----- 12/25 파워 계산 추가 모드: 파워 계산 탭 '자세히 찾기'·'없음' 칩 → 부품 검색 탭에서 골라 담고 바로 돌아옴 -----
  //   비교 추가 모드(state.cmpMode)와 따로 둠. 일반 검색 상태는 들어갈 때 보관, 나올 때 되돌림
  function enterPwMode(cat, lock) {
    if (state.cmpMode) exitCmpMode();
    const snap = {}; CMP_SNAP.forEach(k => { snap[k] = state[k]; });
    state.pwMode = { snap, lock: !!lock };
    Object.assign(state, { query: '', cat: cat || '전체', filters: [], fEdit: null, fPop: false, fQ: '', sort: 'auto', minPrice: '', maxPrice: '', side: null, selected: null, mode: 'search' });
    if (searchInput) searchInput.value = '';
    panel.scrollTop = 0; render();
  }
  function exitPwMode() {
    if (!state.pwMode) return;
    const snap = state.pwMode.snap; state.pwMode = null;
    Object.assign(state, snap);
    if (searchInput) searchInput.value = state.query || '';
  }
  const backToPower = () => { exitPwMode(); state.selected = null; state.mode = 'power'; panel.scrollTop = 0; render(); };
  const pwBtn = (it, big) => el('button', { class: big ? 'btn' : 'qadd cmpadd pwadd', title: '견적에 담고 파워 계산 탭으로 돌아가기', text: '+ 담고 돌아가기', onclick: e => { e.stopPropagation(); putPart(it, () => { state.pwQ = ''; backToPower(); }); } });
  const pwBar = () => el('div', { class: 'cmpbar pwbar' },
    el('span', { class: 'cmpt', text: `파워 계산에 담을 ${state.cat !== '전체' ? state.cat : '부품'} 선택 중 · 담으면 바로 돌아갑니다` }),
    el('button', { class: 'btn sm cmpn', text: '파워 계산으로 돌아가기', onclick: backToPower }));
  function quickAdd(it) {
    if (state.pwMode) return pwBtn(it);
    if (state.cmpMode) return cmpBtn(it);
    return el('button', { class: 'qadd', title: '견적에 담기 / 비교에 담기 고르기', onclick: e => {
      e.stopPropagation();
      const host = e.currentTarget.parentNode, old = root.querySelector('.qmenu');
      if (old) { const same = old.parentNode === host; old.remove(); if (same) return; }
      const m = el('div', { class: 'qmenu', onclick: ev => ev.stopPropagation() },
        el('button', { class: 'btn ghost sm', text: '견적에 담기', onclick: () => { m.remove(); addQuiet(it); } }),
        el('button', { class: 'btn ghost sm', text: inPartCmp(it) ? '비교에서 빼기' : '비교에 담기', onclick: () => { m.remove(); togglePartCmp(it); showToast(inPartCmp(it) ? `부품 비교에 담았습니다 (${loadPartCmp().length}개)` : '부품 비교에서 뺐습니다.', 1500); } }));
      host.append(m);
      // 1.1.31: 목록 맨 아래면 위로 펼침 (스크롤 칸 밖으로 잘리지 않게)
      const sc = m.closest('.body') || body, rb = sc.getBoundingClientRect(), rm = m.getBoundingClientRect();
      if (rm.bottom > Math.min(rb.bottom, window.innerHeight) - 4) m.classList.add('up');
    } }, '담기', el('span', { class: 'caret', text: '▾' }));
  }
  // 부품 상세의 '견적에 담기': 한 개만 담는 분류는 바꾸고, 그래픽카드는 물어봄 (다른 담기 버튼과 같은 규칙)
  //   12/26: 2단 화면의 부품 검색에서는 목록이 옆에 보이므로 그대로 둠 (목록의 '담기'와 같은 동작)
  function addToBuild(it) { if (isWide() && state.mode === 'search') { addQuiet(it); return; } putPart(it, () => { state.mode = 'build'; state.selected = null; render(); }); }


  // ----- OCR (Tesseract.js, 브라우저 안에서 처리) -----
  let ocrWorker = null, ocrStatus = '';
  const setOcrStatus = s => { ocrStatus = s; const n = root.querySelector('.ocrstat'); if (n) n.textContent = s; };
  async function getWorker() {
    if (ocrWorker) return ocrWorker;
    if (typeof Tesseract === 'undefined' && typeof window.__pccLoadOcr === 'function') { setOcrStatus('OCR 엔진 불러오는 중…'); try { await window.__pccLoadOcr(); } catch (e) {} }   // 1.1.30: 웹 버전은 처음 읽을 때 불러옴
    if (typeof Tesseract === 'undefined') throw new Error('OCR 엔진 파일을 불러오지 못했습니다.');
    setOcrStatus('OCR 엔진 준비 중… (처음 한 번은 한국어 데이터를 받느라 조금 걸립니다)');
    ocrWorker = await Tesseract.createWorker('kor+eng', 1, {
      logger: m => { if (m.status && typeof m.progress === 'number' && m.status !== 'recognizing text') setOcrStatus(`OCR 준비 중… ${Math.round(m.progress * 100)}%`); }
    });
    return ocrWorker;
  }
  // 읽기 좋게 확대하고 흑백으로 바꿈
  function prepCanvas(bitmap, r, invert) {
    const sw = r ? r.w : bitmap.width, sh = r ? r.h : bitmap.height;
    let scale = sw < 900 ? 3 : sw < 1600 ? 2 : 1;
    while (scale > 1 && (sw * scale > 6000 || sw * sh * scale * scale > 24e6)) scale--;
    const c = document.createElement('canvas'); c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
    const g = c.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(bitmap, r ? r.x : 0, r ? r.y : 0, sw, sh, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height), a = d.data, W = c.width, H = c.height;
    const L = new Uint8ClampedArray(W * H);
    for (let i = 0, p = 0; i < a.length; i += 4, p++) L[p] = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
    // 어두운 바탕(남색 상자 등)의 흰 글씨는 밝기를 뒤집어 검은 글씨로 바꿈: 16px 칸 평균 → 주변 5×5칸 평균이 어두우면 뒤집기
    const T = 16, tw = Math.ceil(W / T), th = Math.ceil(H / T), tm = new Float32Array(tw * th), tc = new Uint16Array(tw * th);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = ((y / T) | 0) * tw + ((x / T) | 0); tm[k] += L[y * W + x]; tc[k]++; }
    for (let k = 0; k < tm.length; k++) tm[k] /= tc[k] || 1;
    const R = 2, dark = new Uint8Array(tw * th);
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      let s = 0, n = 0;
      for (let yy = Math.max(0, ty - R); yy <= Math.min(th - 1, ty + R); yy++) for (let xx = Math.max(0, tx - R); xx <= Math.min(tw - 1, tx + R); xx++) { s += tm[yy * tw + xx]; n++; }
      dark[ty * tw + tx] = s / n < 100 ? 1 : 0;
    }
    let darkCount = 0; for (let k = 0; k < dark.length; k++) darkCount += dark[k];
    c.darkFrac = darkCount / dark.length;
    if (!invert) dark.fill(0);
    for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) {
      const v = dark[((y / T) | 0) * tw + ((x / T) | 0)] ? 255 - L[p] : L[p];
      const i = p * 4; a[i] = a[i + 1] = a[i + 2] = v;
    }
    g.putImageData(d, 0, 0);
    return c;
  }

  // 어두운 상자(남색 바탕 등) 찾기: 8px 칸 단위로 어두운 곳을 이어 붙여 직사각형 상자를 찾음
  function findDarkBoxes(bitmap, r) {
    const sx = r ? r.x : 0, sy = r ? r.y : 0, W = r ? r.w : bitmap.width, H = r ? r.h : bitmap.height;
    const k = Math.min(1, 1600 / W);   // 너무 큰 이미지는 줄여서 계산
    const cw = Math.max(1, Math.round(W * k)), ch = Math.max(1, Math.round(H * k));
    const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
    const g = cv.getContext('2d'); g.drawImage(bitmap, sx, sy, W, H, 0, 0, cw, ch);
    const d = g.getImageData(0, 0, cw, ch).data, T = 8, tw = Math.ceil(cw / T), th = Math.ceil(ch / T);
    const m = new Float32Array(tw * th), n = new Uint16Array(tw * th);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const i = (y * cw + x) * 4, kk = ((y / T) | 0) * tw + ((x / T) | 0); m[kk] += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n[kk]++; }
    const dark = new Uint8Array(tw * th); for (let i = 0; i < m.length; i++) dark[i] = m[i] / n[i] < 90 ? 1 : 0;
    const seen = new Uint8Array(tw * th), boxes = [];
    for (let s = 0; s < dark.length; s++) {
      if (!dark[s] || seen[s]) continue;
      const q = [s]; seen[s] = 1; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, cnt = 0;
      while (q.length) {
        const kk = q.pop(); cnt++; const x = kk % tw, y = (kk / tw) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= tw || ny >= th) continue; const nk = ny * tw + nx; if (dark[nk] && !seen[nk]) { seen[nk] = 1; q.push(nk); } }
      }
      const bw = (x1 - x0 + 1) * T, bh = (y1 - y0 + 1) * T, fill = cnt / ((x1 - x0 + 1) * (y1 - y0 + 1));
      if (bw >= cw * 0.12 && bh >= 24 && bh <= ch * 0.5 && fill > 0.8) boxes.push({ x: x0 * T / k, y: y0 * T / k, w: bw / k, h: bh / k });
    }
    return boxes.sort((a, b) => (a.y - b.y) || (a.x - b.x));
  }
  // 상자 하나를 잘라 밝기를 뒤집고 크게 키움
  function boxCanvas(bitmap, r, b) {
    const sx = (r ? r.x : 0) + b.x, sy = (r ? r.y : 0) + b.y;
    const scale = b.w < 400 ? 3 : 2;
    const c = document.createElement('canvas'); c.width = Math.round(b.w * scale); c.height = Math.round(b.h * scale);
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bitmap, sx, sy, b.w, b.h, 0, 0, c.width, c.height);
    const id = g.getImageData(0, 0, c.width, c.height), a = id.data;
    for (let i = 0; i < a.length; i += 4) { const v = 255 - (0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]); a[i] = a[i + 1] = a[i + 2] = v; }
    g.putImageData(id, 0, 0);
    return c;
  }

  async function runOcr(bitmap, region) {
    try {
      const w = await getWorker();
      setOcrStatus('글자 읽는 중…');
      // 단어 위치로 칸(열)을 나누고 줄을 다시 만듦. 작은 안내 문구와 신뢰도 낮은 조각은 뺌
      const readOnce = async canvas => {
        const { data } = await w.recognize(canvas, {}, { text: true, blocks: true });
        const words = [];
        let lid = 0;
        for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
          // 단어 정보가 없으면 줄 단위로라도 씀
          const ws = l.words && l.words.length ? l.words : [{ text: l.text, bbox: l.bbox, confidence: l.confidence }];
          // 줄 글자(l.text)에서 각 단어 앞에 띄어쓰기가 있었는지 알아냄 (한글은 글자마다 단어로 나뉘어 나옴)
          const lt = l.text || ''; let pos = 0; lid++;
          for (const wd of ws) {
            const t = (wd.text || '').trim(); let sp = null;
            const at = t ? lt.indexOf(t, pos) : -1;
            if (at >= 0) { sp = at > pos ? /\s/.test(lt.slice(pos, at)) : pos === 0; pos = at + t.length; }
            words.push({ t, x0: wd.bbox.x0, y0: wd.bbox.y0, x1: wd.bbox.x1, y1: wd.bbox.y1, c: wd.confidence, lid, sp });
          }
        }
        return { data, words, text: words.length ? PCC.wordsToText(words, canvas.width) : data.text.split('\n').map(s => s.trim()).filter(Boolean).join('\n') };
      };
      const c1 = prepCanvas(bitmap, region, false);
      const r1 = await readOnce(c1);
      let text = r1.text, data = r1.data;
      const boxes = c1.darkFrac > 0.03 ? findDarkBoxes(bitmap, region) : [];
      if (boxes.length >= 2) {
        // 제품명이 어두운 상자 안에 있는 형식: 상자마다 따로 읽음 (상자 하나 = 제품 하나)
        const k = c1.width / (region ? region.w : bitmap.width);   // 전체 읽기 좌표 → 원본 좌표
        const pageWords = r1.words.map(wd => ({ ...wd, x0: wd.x0 / k, x1: wd.x1 / k, y0: wd.y0 / k, y1: wd.y1 / k }));
        const blocks = [];
        await w.setParameters({ tessedit_pageseg_mode: '6' });
        try {
          for (let bi = 0; bi < boxes.length; bi++) {
            const b = boxes[bi];
            setOcrStatus(`제품명 상자 읽는 중… (${bi + 1}/${boxes.length})`);
            const { data: bd } = await w.recognize(boxCanvas(bitmap, region, b));
            const line = bd.text.split('\n').map(s => s.trim()).filter(Boolean).join(' ');
            if (!line) continue;
            // 같은 칸에서 위쪽 상자와 이 상자 사이의 맨 위 줄 = 칸 제목(예: "그래픽카드")
            const above = boxes.filter(o => o !== b && o.y + o.h <= b.y && o.x < b.x + b.w && b.x < o.x + o.w).reduce((m, o) => Math.max(m, o.y + o.h), 0);
            const hw = pageWords.filter(wd => (wd.x0 + wd.x1) / 2 > b.x && (wd.x0 + wd.x1) / 2 < b.x + b.w && wd.y0 >= above && wd.y1 <= b.y);
            let head = '';
            if (hw.length) { const top = Math.min(...hw.map(wd => wd.y0)); head = hw.filter(wd => wd.y0 < top + (wd.y1 - wd.y0) * 0.6).sort((p, q) => p.x0 - q.x0).map(wd => wd.t).join(' '); }
            blocks.push((head ? head + '\n' : '') + line);
          }
        } finally { await w.setParameters({ tessedit_pageseg_mode: '3' }); }
        if (blocks.length) text = blocks.join('\n') + '\n-----\n' + text;
      } else if (c1.darkFrac > 0.03) {
        // 어두운 바탕(흰 글씨)이 있으면 밝기를 뒤집어 한 번 더 읽고 합침 (중복은 부품 찾기에서 정리)
        setOcrStatus('어두운 바탕의 글자를 한 번 더 읽는 중…');
        const r2 = await readOnce(prepCanvas(bitmap, region, true));
        if (r2.text) text += '\n-----\n' + r2.text;
      }
      if (!text) { setOcrStatus('읽을 수 있는 글자가 없었습니다. 사양 부분만 더 좁게 선택해 보세요.'); return; }
      build.text = (build.text.trim() ? build.text.trim() + '\n' : '') + text;
      setOcrStatus(`인식 완료 (신뢰도 ${Math.round(data.confidence)}%). 결과를 확인하고 틀린 글자는 고친 뒤 다시 "부품 찾기"를 눌러도 됩니다.`);
      state.mode = 'build'; runMatch();
      setOcrStatus(ocrStatus);
    } catch (e) {
      const w0 = ocrWorker; ocrWorker = null; if (w0) { try { w0.terminate(); } catch (_) {} }   // 오류가 난 엔진은 끝내고 다음에 새로 만듦
      setOcrStatus('OCR을 실행하지 못했습니다. 이 사이트의 보안 설정이 막고 있을 수 있습니다. 다른 사이트(예: 다나와)에서 패널을 열고 캡처를 붙여넣어 보세요. (' + (e && e.message || e) + ')');
    }
  }
  // 이미지 범위 선택 창
  async function openCrop(blob) {
    const url = URL.createObjectURL(blob);
    let bitmap;
    try { bitmap = await createImageBitmap(blob); }
    catch (e) {   // SVG 등 createImageBitmap이 못 여는 형식은 이미지 태그로 열어서 변환
      try {
        const im = new Image(); im.src = url; await im.decode();
        const c = document.createElement('canvas'); c.width = im.naturalWidth || 1000; c.height = im.naturalHeight || 1000;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        bitmap = c;
      } catch (e2) { URL.revokeObjectURL(url); openPanel(); setOcrStatus('이미지를 열 수 없습니다.'); return; }
    }
    // 자르기 방식: 처음엔 이미지 전체가 선택된 상태 → 테두리·모서리 손잡이를 끌어 잘라냄, 상자 안을 끌면 이동, 상자 밖을 끌면 새로 그림
    const img = el('img', { src: url, alt: '' });
    const HANDLES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
    const sel = el('div', { class: 'sel' }, HANDLES.map(h => el('i', { class: 'hd hd-' + h, 'data-h': h })));
    const stage = el('div', { class: 'stage' }, img, sel);
    let rect = null, act = null, onMove, onUp, onKey;
    const W = () => img.clientWidth, H = () => img.clientHeight, MIN = 24;
    const full = () => ({ x: 0, y: 0, w: W(), h: H() });
    const isFull = () => !rect || (rect.x < 2 && rect.y < 2 && rect.w > W() - 4 && rect.h > H() - 4);
    const draw = () => Object.assign(sel.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.w + 'px', height: rect.h + 'px' });
    const pos = e => { const b = stage.getBoundingClientRect(); return { x: Math.max(0, Math.min(e.clientX - b.left, b.width)), y: Math.max(0, Math.min(e.clientY - b.top, b.height)) }; };
    const reset = () => { rect = full(); draw(); };
    const ready = () => { if (W()) reset(); else setTimeout(ready, 50); };
    img.addEventListener('load', ready); if (img.complete) ready();
    stage.addEventListener('pointerdown', e => {
      e.preventDefault(); try { stage.setPointerCapture(e.pointerId); } catch (_) {}
      const p = pos(e), h = e.target.dataset && e.target.dataset.h;
      const inside = rect && p.x > rect.x && p.x < rect.x + rect.w && p.y > rect.y && p.y < rect.y + rect.h;
      act = h ? { kind: 'resize', h, p0: p, r0: { ...rect } } : inside ? { kind: 'move', p0: p, r0: { ...rect } } : { kind: 'new', p0: p };
    });
    window.addEventListener('pointermove', onMove = e => {
      if (!act) return;
      const p = pos(e), dx = p.x - act.p0.x, dy = p.y - act.p0.y;
      if (act.kind === 'new') rect = { x: Math.min(act.p0.x, p.x), y: Math.min(act.p0.y, p.y), w: Math.abs(dx), h: Math.abs(dy) };
      else if (act.kind === 'move') { const r = act.r0; rect = { ...r, x: Math.max(0, Math.min(r.x + dx, W() - r.w)), y: Math.max(0, Math.min(r.y + dy, H() - r.h)) }; }
      else {
        const r = act.r0; let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
        if (act.h.includes('w')) x0 = Math.max(0, Math.min(r.x + dx, x1 - MIN));
        if (act.h.includes('e')) x1 = Math.min(W(), Math.max(x1 + dx, x0 + MIN));
        if (act.h.includes('n')) y0 = Math.max(0, Math.min(r.y + dy, y1 - MIN));
        if (act.h.includes('s')) y1 = Math.min(H(), Math.max(y1 + dy, y0 + MIN));
        rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      }
      draw();
    });
    window.addEventListener('pointerup', onUp = () => { if (!act) return; const k = act.kind; act = null; if (k === 'new' && (rect.w < MIN || rect.h < MIN)) reset(); });
    window.addEventListener('pointercancel', onUp);
    // Enter: 읽기 / Esc: 닫기
    window.addEventListener('keydown', onKey = e => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
    }, true);
    const close = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); window.removeEventListener('keydown', onKey, true); URL.revokeObjectURL(url); modal.remove(); };
    const free = () => { if (bitmap.close) bitmap.close(); };   // 큰 이미지의 메모리를 바로 돌려줌
    const cancel = () => { close(); free(); };
    const go = () => {
      let region = null;
      if (!isFull()) {
        const k = bitmap.width / W();
        region = { x: Math.round(rect.x * k), y: Math.round(rect.y * k), w: Math.round(rect.w * k), h: Math.round(rect.h * k) };
      }
      keepShot(bitmap, region);
      close(); openPanel(); state.mode = 'build'; render(); runOcr(bitmap, region).finally(free);
    };
    const modal = el('div', { class: 'crop' },
      el('div', { class: 'bar' },
        el('b', { text: isTouch ? '테두리나 모서리를 끌어서 사양 부분만 남기세요. 좁게 고를수록 정확합니다.' : '테두리·모서리를 끌어 사양 부분만 남기고 Enter를 누르세요. (상자 밖을 끌면 새로 그림)' }),
        el('button', { class: 'btn', text: '읽기', title: 'Enter', onclick: () => go() }),
        el('button', { class: 'btn ghost', text: '처음으로', title: '이미지 전체 선택', onclick: () => reset() }),
        el('button', { class: 'btn ghost', text: '취소', onclick: () => cancel() })),
      el('div', { class: 'area' }, stage));
    root.append(modal);
  }
  // OCR에 넣은 이미지(잘라낸 부분)를 패널을 쓰는 동안만 보관 → '선택한 이미지'로 확인. '비우기'를 누르면 같이 지움
  let ocrShots = [];
  function keepShot(bitmap, region) {
    try {
      const r = region || { x: 0, y: 0, w: bitmap.width, h: bitmap.height }, k = Math.min(1, 1600 / r.w);
      const c = document.createElement('canvas'); c.width = Math.round(r.w * k); c.height = Math.round(r.h * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bitmap, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
      ocrShots.push(c.toDataURL('image/jpeg', 0.85));
      if (ocrShots.length > 10) ocrShots.shift();
    } catch (e) {}
  }
  function openShots(start) {
    if (!ocrShots.length) return;
    let i = Math.min(start ?? ocrShots.length - 1, ocrShots.length - 1);
    const img = el('img', { alt: '선택한 이미지', title: '누르면 확대/맞춤' });
    const cnt = el('span', { class: 'hint' });
    const prev = el('button', { class: 'btn ghost sm', text: '◀ 이전', onclick: () => show(i - 1) }), next = el('button', { class: 'btn ghost sm', text: '다음 ▶', onclick: () => show(i + 1) });
    const show = n => { i = Math.max(0, Math.min(n, ocrShots.length - 1)); img.src = ocrShots[i]; img.classList.remove('zoom'); cnt.textContent = `${i + 1} / ${ocrShots.length}`; prev.disabled = i === 0; next.disabled = i === ocrShots.length - 1; };
    img.addEventListener('click', () => img.classList.toggle('zoom'));
    const close = () => { window.removeEventListener('keydown', key, true); m.remove(); };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === 'ArrowLeft') show(i - 1); else if (e.key === 'ArrowRight') show(i + 1); };
    window.addEventListener('keydown', key, true);
    const m = el('div', { class: 'crop shots' },
      el('div', { class: 'bar' }, el('b', { text: 'OCR에 넣은 이미지 (누르면 확대/맞춤)' }, el('div', { class: 'hint fw4', text: '이미지는 용량 때문에 저장하지 않아서, 다른 페이지로 가거나 새로고침하면 사라집니다. 읽은 글자와 견적은 그대로 남습니다.' })), ocrShots.length > 1 ? prev : '', ocrShots.length > 1 ? cnt : '', ocrShots.length > 1 ? next : '',
        el('button', { class: 'btn', text: '닫기', onclick: close })),
      el('div', { class: 'area' }, img));
    root.append(m); show(i);
  }
  // 페이지의 이미지를 클릭해서 고르기
  function pickPageImage() {
    closePanel();
    showToast(isTouch ? '사양이 담긴 이미지를 누르세요. (취소: 이 알림 누르기)' : '사양이 담긴 이미지를 클릭하세요. (취소: Esc)');
    const cancelTap = () => { done(); openPanel(); };
    toast.addEventListener('click', cancelTap, { once: true });
    let hovered = null, oldOutline = '';
    const over = e => { const t = e.target; if (t.tagName !== 'IMG' || t === hovered) return; out(); hovered = t; oldOutline = t.style.outline; t.style.outline = '4px solid #4ade80'; };
    const out = () => { if (hovered) { hovered.style.outline = oldOutline; hovered = null; } };
    const done = () => { toast.removeEventListener('click', cancelTap); document.removeEventListener('mouseover', over, true); document.removeEventListener('click', click, true); document.removeEventListener('keydown', key, true); out(); toast.style.display = 'none'; };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); done(); openPanel(); } };
    const click = e => {
      const t = e.target; if (t.tagName !== 'IMG') return;
      e.preventDefault(); e.stopPropagation();
      const src = t.currentSrc || t.src; done();
      showToast('이미지를 불러오는 중…');
      GM_xmlhttpRequest({ method: 'GET', url: src, responseType: 'blob', timeout: 30000,
        onload: r => { toast.style.display = 'none'; if (r.status >= 200 && r.status < 300 && r.response) openCrop(r.response); else { openPanel(); setOcrStatus('이미지를 받지 못했습니다 (HTTP ' + r.status + ').'); } },
        onerror: () => { toast.style.display = 'none'; openPanel(); setOcrStatus('이미지를 받지 못했습니다.'); },
        ontimeout: () => { toast.style.display = 'none'; openPanel(); setOcrStatus('이미지를 받는 데 시간이 너무 걸립니다.'); } });
    };
    document.addEventListener('mouseover', over, true); document.addEventListener('click', click, true); document.addEventListener('keydown', key, true);
  }
  // 패널에서 Ctrl+V 로 캡처 이미지 붙여넣기
  panel.addEventListener('paste', e => {
    const item = [...(e.clipboardData && e.clipboardData.items || [])].find(i => i.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault(); const blob = item.getAsFile(); if (blob) openCrop(blob);
  });


  const checkRows = () => build.rows.map(r => ({ it: byKey.get(r.key), count: r.count || 1, opt: r.opt, pos: r.pos || '', rfan: r.rfan || '', main: !!r.main })).filter(x => x.it);

  // ----- 내보내기 -----
  // ----- 조립비 (시트 계산기와 같은 컴퓨존 기준: 싱글공랭 3.5만, 듀얼공랭 4만, 수랭 4.5만, OS 설치 +1만) -----
  const ASM_DEF = { single: 35000, dual: 40000, water: 45000, os: 10000 };
  const ASM_NAME = { single: '싱글공랭', dual: '듀얼공랭', water: '수랭' };
  const asmOn = b => (b.asm !== undefined ? !!b.asm : GM_getValue('pcc_asm_default', true) !== false);
  function asmType(rows) {
    const r = rows.find(x => x.cat === 'CPU쿨러'), it = r && byKey.get(r.key);
    if (!it) return { type: 'single', note: '쿨러 없음(기본 쿨러)' };
    const t = spec(it, '분류');
    return { type: /수랭/.test(t) && !/공랭/.test(t) ? 'water' : /싱글/.test(t) ? 'single' : 'dual' };
  }
  function asmCalc(b) {
    if (!asmOn(b)) return null;
    const t = asmType(b.rows || []);
    const base = ASM_DEF[t.type] + (b.asmOs ? ASM_DEF.os : 0);
    const fee = b.asmCustom != null ? b.asmCustom : base;
    return { type: t.type, fee, base, label: `조립비 (${t.note || ASM_NAME[t.type]}${b.asmOs ? ' + OS 설치' : ''}${b.asmCustom != null ? ', 직접 입력' : ''})` };
  }

  // 1.1.26: 케이스 장착 위치 (시스템팬: 팬 자리 / 수랭 쿨러: 라디에이터 자리). 케이스를 먼저 담았으면 그 팬 크기가 들어가는 위치만
  function posSelect(row, it) {
    const cs = build.rows.map(r => byKey.get(r.key)).find(x => x && x.cat === '케이스');
    const cur = row.pos || '', opts = [['', it.cat === '시스템팬' ? '위치 자동' : '라디 위치 자동']];
    if (it.cat === '시스템팬') {
      const z = PCC.fanSize(it), N = PCC.fanUni(it), units = PCC.fanUnits({ it, count: row.count, opt: row.opt });
      const slots = cs ? PCC.caseFanSlots(cs) : null, places = cs ? PCC.caseFanPlaces(cs) : null;
      for (const p of PCC.FAN_POS) {
        if (!slots) { opts.push([p, p]); continue; }
        const cap = (slots[p] || {})[z] || 0;
        if (!cap || (N > 1 && cap < N)) { if (cur === p) opts.push([p, p + ' (자리 없음)']); continue; }
        const dn = places && places.state === 'ok' ? places.list.filter(d => d.pos === p).reduce((a, d) => a + d.n, 0) : 0;
        if (cs.aioPos === p) { if (cur === p) opts.push([p, p + ' (기본 제공 수랭 자리)']); continue; }
        opts.push([p, `${p} (${z ? z + 'mm ' : ''}${cap}자리${dn ? ' · 기본 팬 ' + dn : ''})`]);
      }
      if (N > 1) { /* 일체형은 나눠 달 수 없음 */ } else if (units > 1) {
        if (cur && !PCC.FAN_POS.includes(cur)) opts.push([cur, '나눠 달기: ' + cur]);
        opts.push(['__split', '나눠 달기 (직접 입력)']);
      }
    } else {
      const rad = PCC.radInfo(it);
      for (const p of ['전면', '상단', '하단', '측면']) {
        const t = cs ? String((cs.specs.find(([k]) => k === p + ' 라디') || [])[1] || '') : '';
        const ok = !cs || (t && !/^\s*x\s*$/i.test(t) && (!rad.size || PCC.radFits(t, rad.size)));
        if (ok && p === '측면' && cs && PCC.fanModes(cs).length) opts.push([p, '측면 라디 (흡기)'], ['측면 배기', '측면 라디 (배기)']);
        else if (ok) opts.push([p, p + ' 라디']); else if (cur === p) opts.push([p, p + ' 라디 (자리 없음)']);
      }
    }
    if (cur && !opts.some(o => o[0] === cur)) opts.push([cur, cur]);
    const sel = el('select', { title: it.cat === '시스템팬' ? '케이스 장착 위치' : '라디에이터 장착 위치' }, opts.map(([v, t]) => el('option', { value: v, selected: v === cur, text: t })));
    sel.addEventListener('change', () => {
      if (sel.value !== '__split') { row.pos = sel.value; saveBuild(); render(); return; }
      const inp = el('input', { class: 'priceinput', placeholder: '예: 전면2/후면1', value: PCC.FAN_POS.includes(cur) ? '' : cur, title: '위치마다 개수를 적어 주세요. 합 = 팬 개수' });
      let done = false;
      const fin = save => {
        if (done) return; done = true;
        if (save) { const v = inp.value.trim(), sp = PCC.fanPosSplit(v, 0); row.pos = PCC.FAN_POS.includes(v) ? v : sp ? Object.entries(sp).map(([p, k]) => p + k).join('/') : ''; saveBuild(); }
        render();
      };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') fin(true); else if (e.key === 'Escape') fin(false); });
      inp.addEventListener('blur', () => fin(true));
      sel.replaceWith(inp); inp.focus(); inp.select();
    });
    return sel;
  }
  // 1.8.0.1: 라디에이터 팬 교체 (견적에 라디에 맞는 시스템팬이 있을 때만 보임)
  const RFAN = [['', '라디 팬: 기본 팬'], ['swap', '라디 팬: 시스템팬으로 교체'], ['reuse', '라디 팬: 교체, 기본 팬은 케이스에']];
  function radFanSelect(row) {
    const sel = el('select', { title: '라디에이터 팬' }, RFAN.map(([v, t]) => el('option', { value: v, selected: v === (row.rfan || ''), text: t })));
    sel.addEventListener('change', () => { if (sel.value) row.rfan = sel.value; else delete row.rfan; saveBuild(); render(); });
    return sel;
  }
  const posText = r => { const it = byKey.get(r.key); if (!it) return ''; const sw = it.cat === 'CPU쿨러' && r.rfan ? PCC.radSwapOf(checkRows()) : '';
    return [r.pos ? (it.cat === 'CPU쿨러' ? '라디 ' + r.pos : r.pos) : '', sw ? '라디 팬 교체' + (sw === 'reuse' ? ', 기본 팬은 케이스에' : '') : ''].filter(Boolean).join(', '); };

  function exportData() {
    const n = v => { const d = String(v || '').replace(/[^\d]/g, ''); return d ? Number(d) : 0; };
    const rows = build.rows.map(r => {
      const it = byKey.get(r.key); if (!it) return null;
      const opt = it.cat === 'SSD' ? '' : optText(it, r.opt);
      const parts = [it.name];
      if (opt && !it.name.includes(opt)) parts.push(opt);
      if (it.cat === 'RAM' && (r.count || 1) > 1) parts.push(PCC.isPkg(it) ? `× ${r.count}세트` : '× ' + r.count);   // 패키지는 이름에 '패키지'가 이미 있음
      if (['그래픽카드', '시스템팬', 'SSD'].includes(it.cat) && (r.count || 1) > 1) parts.push('× ' + r.count);
      if (posText(r)) parts.push(`(${posText(r)})`);   // 1.1.26: 장착 위치
      const p = rowPrice(r);
      const clean = s => (/^(없음|x|-|해당\s*없음|불명|\s*)$/i.test(String(s || '').trim()) ? '' : String(s).trim());
      return { it, cat: it.cat, name: parts.join(' ') + (r.custom != null ? ' (가격 직접 입력)' : ''), price: p, perf: PCC.perfOf({ it }, checkRows()), rec: it.rec,
        plus: clean(it.plus) && withCTail(it, clean(it.plus).split(',').map(t => ({ t: t.trim() }))).map(x => x.t).join(', '), minus: clean(it.minus), issue: clean(it.issue),   // 12/24: C타입 꼬리말
        ram: it.cat === 'RAM' ? (r.ramMode === 'same' ? '동일스펙 최저가' : '제품 최저가') : '', alt: rowAlt(r),
        ramFrom: (() => { if (it.cat !== 'RAM' || r.ramMode !== 'same' || r.custom != null) return ''; const q = r.opt ? it.prices.find(x => x.opt === r.opt) : it.prices[0], e = sameFromEl(q, it); return e && q.sameSpec !== q.price ? e.textContent : ''; })() };   // 12/26: 램 동일스펙 최저가의 기준 제품
    }).filter(Boolean);
    const parts = rows.reduce((s, r) => s + (r.price || 0), 0);
    const asm = asmCalc(build);
    const ex = exOf(build), exS = exSum(ex), total = parts + exS + (asm ? asm.fee : 0);
    const sale = n(build.sale), disc = n(build.discount), real = Math.max(0, sale - disc);
    const diff = total - real, rate = total ? diff / total * 100 : 0;
    const date = (db.rules.priceDate || '').replace(/^.*?:\s*/, '');
    const avg = PCC.averageScores(checkRows(), avgMode());
    let verdict = PCC.buildVerdict(checkRows());   // 1.2.0: 구성 안내
    { const lack = lackCats(); if (verdict && lack.length) verdict = { tier: 'hold', title: '판정 보류', text: `빠진 부품: ${lack.join(', ')}`, zero: verdict.zero, weak: [], notes: [] }; }   // 1.2.2: 빠진 부품이 있으면 내보내기·이미지·공유도 '판정 보류'
    const issues = PCC.checkBuild(checkRows(), { psu: build.psu, acc: accRows(build) }).filter(x => x.level !== 'ok').map(x => ({ ...x, detail: String(x.detail || '').replace(/\s*\n\s*/g, ' '), dl: String(x.detail || '').split(/\s*\n\s*/).filter(Boolean) }));   // 내보내기·이미지는 한 줄로
    return { rows: [...rows, ...ex.map(x => ({ it: null, cat: '액세서리', name: exName(x), price: x.p == null ? null : x.p * x.c, pt: exPrice(x) }))], ex, exS, parts, asm, total, sale, disc, real, diff, rate, date, avg, verdict, issues, version: db.rules.version.replace(/^.*?:\s*/, ''), missing: rows.filter(r => r.price == null).length };
  }
  const priceText = p => p == null ? '판매 정보 없음' : won(p);
  const rowPT = r => r.pt || priceText(r.price) + (r.alt && r.alt.on ? ' (동급 최저가)' : '');
  const altLine = a => { const x = altNote(a); return `※ ${x.h}. ${x.t}`; };
  const rowPT0 = r => r.pt || priceText(r.price);   // 액세서리는 '가격 미입력'
  const scoreText = r => (r.perf || r.rec) ? `${r.perf || '-'} / ${r.rec || '-'}` : '-';
  const avgText = a => `${a.game ? '게임 성능' : '성능'} ${a.perf ?? '-'} / 추천 ${a.rec ?? '-'}`;
  const summaryLines = (d, withScore) => {
    const out = [`부품 합계: ${won(d.parts)}` + (d.missing ? ` (판매 정보 없는 부품 ${d.missing}개 제외)` : '')];
    if (d.ex.length) out.push(`액세서리: ${won(d.exS)}`);
    if (d.asm) out.push(`${d.asm.label}: ${won(d.asm.fee)}`);
    if (d.asm || d.ex.length) out.push(`총합: ${won(d.total)}`);
    if (d.sale) {
      out.push(`판매가: ${won(d.sale)}` + (d.disc ? ` / 할인·적립: ${won(d.disc)} / 체감가: ${won(d.real)}` : ''));
      const base = '총합';
      out.push(`${base}보다 ${d.diff >= 0 ? '저렴' : '비쌈'}: ${won(Math.abs(d.diff))} (${Math.abs(d.rate).toFixed(1)}%)`);
    }
    if (withScore && d.avg && (d.avg.perf !== null || d.avg.rec !== null)) out.push(`평균 점수 (케이스·시스템팬 제외): ${avgText(d.avg)}`);
    if (withScore && d.verdict) out.push(...verdictLines(d.verdict));   // 1.2.0
    return out;
  };
  // 1.2.0: 구성 안내 글줄 (텍스트·표·마크다운·이미지 공용)
  //   12/25: '아쉬운 점'·'참고'가 2개 이상이면 한 항목에 한 줄 ('· 항목'), 같은 문구가 겹치면(램 2종 등) '× 2'로 합침
  const verdictItems = a => { const m = new Map(); a.forEach(t => m.set(t, (m.get(t) || 0) + 1)); return [...m].map(([t, n]) => t + (n > 1 ? ` × ${n}` : '')); };
  const verdictGroup = (label, a) => { const l = verdictItems(a); return !l.length ? [] : l.length === 1 ? [`${label}: ${l[0]}`] : [`${label}:`, ...l.map(t => '· ' + t)]; };
  const verdictLines = v => [`구성 안내: ${v.title} · ${v.text}`, ...(v.zero.length ? [`⚠ 0점 부품: ${v.zero.join(', ')} — 교체 권장`] : []),
    ...verdictGroup('아쉬운 점', v.weak), ...verdictGroup('참고', v.notes)];
  const issueLines = (d, withEval, multi) => {   // multi: 이미지용 — 설명이 2줄 이상이면 '· 설명'을 따로 한 줄씩
    const line = x => {
      const mk = x.level === 'bad' ? '✗' : x.level === 'note' ? 'ℹ' : '⚠';
      // 12/24: 제목 끝 괄호의 위치가 설명 앞에 또 나오면 합침 ('360mm 수랭: … 확인 필요 (상단)' + '상단: 두께 1mm 초과…' → '360mm 수랭 (상단): 두께 1mm 초과…')
      const m = String(x.title).match(/^(.+?):\s.*\(([^()]+)\)$/);
      if (m && x.detail && x.detail.startsWith(m[2] + ': ') && !/[·,]/.test(m[2])) return `${mk} ${m[1]} (${m[2]}): ${x.detail.slice(m[2].length + 2)}`;
      if (multi && x.dl && x.dl.length > 1) return [`${mk} ${x.title}`, ...x.dl.map(t => '· ' + t)];
      return `${mk} ${x.title}` + (x.detail ? ` - ${x.detail}` : '');
    };
    // 12/24: 가감점을 같이 내보내면 C타입 속도 안내는 케이스 가점 꼬리말로만 (가감점을 끄면 참고에 남김 → 어느 쪽이든 한 번)
    const list = d.issues.filter(x => !(withEval && /^케이스 전면 C타입 \d+Gbps → /.test(x.title)));
    const bad = list.filter(x => x.level !== 'note'), notes = list.filter(x => x.level === 'note');
    return [...(bad.length ? ['호환성 확인 필요:', ...bad.flatMap(line)] : []), ...(notes.length ? ['참고:', ...notes.flatMap(line)] : [])];
  };
  const footer = d => `다나와 최저가 기준 (${d.date || '날짜 정보 없음'}, ${d.version}) · ` + (d.asm ? '조립비는 컴퓨존 기준' : '조립비 미포함') + (d.ex.some(x => x.m) ? ' · 직접 적은 가격 포함' : '');

  // 평가 내용(시트의 성능·추천 점수, 가점·감점 요소, 이슈): 판매 페이지 사진과 함께 올릴 때 덧붙이는 정보
  const EVAL = [['plus', '가점', '+', '#1a7f37'], ['minus', '감점', '−', '#cf222e'], ['issue', '이슈', '!', '#9a6700']];
  const hasScore = r => r.cat !== '케이스' && (r.perf || r.rec);

  function toPlain(d, withEval) {
    const blocks = d.rows.map(r => {
      const out = [`[${r.cat}] ${r.name} - ${rowPT(r)}`];
      if (r.alt && altShow(r.alt)) out.push('  ' + altLine(r.alt));
      if (altCalm(r.alt)) out.push('  ※ ' + altCalm(r.alt));
      if (r.ramFrom) out.push('  ※ ' + r.ramFrom);
      if (withEval) {
        if (hasScore(r)) out.push(`  점수: 성능 ${r.perf || '-'} / 추천 ${r.rec || '-'}`);
        EVAL.forEach(([k, label, mark]) => { if (r[k]) out.push(`  ${mark} ${label}: ${r[k]}`); });
      }
      return out.join('\n');
    });
    const iss = issueLines(d, withEval);
    return [blocks.join(withEval ? '\n\n' : '\n'), '', ...summaryLines(d, withEval), ...(iss.length ? ['', ...iss] : []), footer(d)].join('\n');
  }
  function toMarkdown(d, withEval) {
    const esc = s => String(s || '').replace(/\|/g, '\\|');
    const head = withEval ? '| 부품 | 제품명 | 가격 | 성능/추천 | 가점 요소 | 감점 요소 | 이슈 |\n|---|---|---:|:---:|---|---|---|' : '| 부품 | 제품명 | 가격 |\n|---|---|---:|';
    const body = d.rows.map(r => `| ${r.cat} | ${esc(r.name)} | ${rowPT(r)} |` +
      (withEval ? ` ${hasScore(r) ? scoreText(r) : '-'} | ${esc(r.plus) || '-'} | ${esc(r.minus) || '-'} | ${esc(r.issue) || '-'} |` : '')).join('\n');
    const iss = issueLines(d, withEval);
    return [head, body, '', ...summaryLines(d, withEval).map(l => /^· /.test(l) ? '- ' + l.slice(2) : /:$/.test(l) ? '**' + l + '**' : '**' + l.replace(/: /, ':** ')), ...d.rows.filter(r => r.alt && altShow(r.alt)).map(r => `> **${r.cat}** ${altLine(r.alt)}`), ...d.rows.filter(r => r.ramFrom).map(r => `> **RAM** ※ ${r.ramFrom}`), ...d.rows.filter(r => altCalm(r.alt)).map(r => `> **SSD** ※ ${altCalm(r.alt)}`), ...(iss.length ? ['', ...iss.map(l => /:$/.test(l) ? '**' + l + '**' : '- ' + l)] : []), '', '_' + footer(d) + '_'].join('\n');
  }
  function toHtml(d, withEval) {
    const e = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const td = 'style="border:1px solid #999;padding:4px 8px;vertical-align:top"';
    const tdS = c => `style="border:1px solid #999;padding:4px 8px;vertical-align:top;font-size:12px;color:${c}"`;
    const th = 'style="border:1px solid #999;padding:4px 8px;background:' + tc('#e2efda') + '"';
    const heads = withEval ? ['부품', '제품명', '가격', '성능/추천', '가점 요소', '감점 요소', '이슈'] : ['부품', '제품명', '가격'];
    const rows = d.rows.map(r => `<tr><td ${td}>${e(r.cat)}</td><td ${td}>${e(r.name)}${r.ramFrom || altCalm(r.alt) ? `<br><span style="font-size:12px;color:#57606a">${e(r.ramFrom || altCalm(r.alt))}</span>` : ''}${r.alt && altShow(r.alt) ? `<br><span style="background:#fff4d6;color:#8a4b00;font-size:12px"><b>${e(altLine(r.alt))}</b></span>` : ''}</td><td ${td} align="right">${e(rowPT(r))}</td>` +
      (withEval ? `<td ${td} align="center">${e(hasScore(r) ? scoreText(r) : '-')}</td>` + EVAL.map(([k, , , c]) => `<td ${tdS(c)}>${e(r[k]) || '-'}</td>`).join('') : '') + '</tr>').join('');
    const sums = summaryLines(d, withEval).reduce((a, l) => { if (/^· /.test(l) && a.length) a[a.length - 1] += '\n' + l; else a.push(l); return a; }, [])   // '· 항목'은 제목과 한 칸에
      .map(l => `<tr><td ${td} colspan="${heads.length}"><b>${e(l).replace(/\n/g, '<br>')}</b></td></tr>`).join('');
    const iss = issueLines(d, withEval);
    const issHtml = iss.length ? `<p style="font-size:13px;color:#9a6700">${iss.map(l => /:$/.test(l) ? `<b>${e(l)}</b>` : e(l)).join('<br>')}</p>` : '';
    return `<table style="border-collapse:collapse"><tr>${heads.map(h => `<th ${th}>${h}</th>`).join('')}</tr>${rows}${sums}</table>${issHtml}<p style="font-size:12px;color:#666">${e(footer(d))}</p>`;
  }

  // 견적표 이미지 (캔버스에 직접 그림): 부품마다 이름·가격·점수 한 줄, 그 아래 가점·감점·이슈
  function toCanvas(d, withEval) {
    const S = 2, W = 860, pad = 24, priceW = 130, catW = 96;
    const font = (w, s) => `${w} ${s * S}px 'Malgun Gothic','Apple SD Gothic Neo','Pretendard',sans-serif`;
    const tmp = document.createElement('canvas').getContext('2d');
    // 12/24: 단어 단위 줄바꿈(word-break: keep-all처럼). 한 단어가 한 줄보다 길 때만 글자 단위로 끊음
    const wrap = (t, width, size, w = '') => {
      tmp.font = font(w, size); const fits = x => tmp.measureText(x).width / S <= width; const out = []; let line = '';
      for (const word of String(t).split(' ')) {
        const tryL = line ? line + ' ' + word : word;
        if (fits(tryL)) { line = tryL; continue; }
        if (line) out.push(line);
        line = '';
        for (const ch of word) { if (!fits(line + ch) && line) { out.push(line); line = ch; } else line += ch; }
      }
      if (line) out.push(line); return out.length ? out : [''];
    };
    const mdesc = GM_getValue('pcc_export_mdesc', true) !== false;   // 12/24: 기본 켬
    const EV_KEY = { plus: '#4d6b1f', minus: '#9b3324', issue: '#7d5600' };   // 키워드 색: 가점 올리브그린, 감점 적갈색, 이슈 갈색
    // 글 조각(굵기·색이 다른 부분) 여러 개를 단어 단위로 줄바꿈 → [[{t,w,col,x}]]. widthAt(줄 기준선 y)로 줄마다 너비를 다르게
    const layoutSegs = (segs, widthAt, y0, lh) => {
      const lines = [[]]; let x = 0, ly = y0;
      const put = (t, sg) => { lines[lines.length - 1].push({ t, w: sg.w || '', col: sg.col, x }); tmp.font = font(sg.w || '', 12.5); x += tmp.measureText(t).width / S; };
      for (const sg of segs) for (const tok of sg.t.split(/(\s+)/)) {
        if (!tok) continue;
        tmp.font = font(sg.w || '', 12.5); const tw = tmp.measureText(tok).width / S;
        if (/^\s+$/.test(tok)) { if (x > 0) put(' ', sg); continue; }
        if (x + tw > widthAt(ly) && x > 0) { const L = lines[lines.length - 1]; if (L.length && L[L.length - 1].t === ' ') L.pop(); lines.push([]); x = 0; ly += lh; }
        if (tw > widthAt(ly)) { let buf = ''; for (const ch of tok) { tmp.font = font(sg.w || '', 12.5); if (tmp.measureText(buf + ch).width / S > widthAt(ly) - x && buf) { put(buf, sg); lines.push([]); x = 0; ly += lh; buf = ch; } else buf += ch; } if (buf) put(buf, sg); }
        else put(tok, sg);
      }
      return lines;
    };
    const nameX = pad + catW, nameW = W - pad - priceW - nameX - 12, evalX = nameX, evalW = W - pad - evalX - (withEval ? 150 : 0), evalFull = W - pad - evalX;   // 1.2.0: 오른쪽 점수 알약과 겹치지 않게 (12/24: 알약 아래 줄은 evalFull)
    const items = d.rows.map(r => {
      const name = wrap(r.name, nameW, 14, 'bold');
      // 12/24: 가감점 줄 — 꺼짐: '가점: a, b' 한 줄 압축 / 켜짐(설명 포함): 항목마다 '굵은 키워드: 회색 설명'(설명 없으면 키워드만)
      //   점수 알약 아래부터는 오른쪽 끝까지 넓게 씀 (알약과 겹치는 위쪽 줄만 좁게)
      const entries = [];
      { const f = r.ramFrom || altCalm(r.alt); if (f) { const k = f.indexOf(':'); entries.push({ mark: '※', c: '#57606a', segs: [{ t: f.slice(0, k + 1), w: 'bold', col: '#57606a' }, { t: f.slice(k + 1), col: '#57606a' }] }); } }
      if (withEval) for (const [k, label, mark, c] of EVAL) {
        if (!r[k]) continue;
        const kc = EV_KEY[k];
        if (mdesc && r.it && k !== 'issue') (k === 'plus' ? withCTail(r.it, PCC.explainItems(db, r.it, label)) : PCC.explainItems(db, r.it, label)).forEach(x => entries.push({ mark, c: kc, segs: [{ t: x.t, w: 'bold', col: kc }, ...(x.d ? [{ t: ': ' + x.d, col: '#6e7781' }] : [])] }));
        else if (mdesc) String(r[k]).split(',').map(t => t.trim()).filter(Boolean).forEach(t => entries.push({ mark, c: kc, segs: [{ t, w: 'bold', col: kc }] }));
        else entries.push({ mark, c, segs: [{ t: `${label}: ${r[k]}`, col: k === 'issue' ? '#7d5600' : '#3d444d' }] });
      }
      if (withEval && r.it) { const w = lowRecWarn(r.it); if (w) entries.push({ mark: '⚠', c: parseFloat(r.it.rec) === 0 ? '#cf222e' : '#9a6700', segs: [{ t: w.textContent.replace(/^[⚠!]\s*/, ''), col: '#3d444d' }] }); }   // 1.2.0: 2·0점 경고
      const top = 22 + name.length * 20 + 4, narrowTo = withEval && hasScore(r) ? 72 : 0;   // 알약(위 34~56)과 겹치는 기준선까지만 좁게
      const ev = []; let ry = top;
      // 12/24: 알약 옆 줄 너비는 이 부품의 실제 알약 폭만큼만 비움 (고정 150px → 한 단어만 넘어가던 줄 줄이기)
      tmp.font = font('bold', 13); const pillW = withEval && hasScore(r) ? tmp.measureText(`성능 ${r.perf || '-'}`).width / S + tmp.measureText(`추천 ${r.rec || '-'}`).width / S + 32 + 6 : 0, narrowW = evalFull - pillW - 16 - 8;   // 글 시작(+16)·알약과 8px 띄움
      for (const e of entries) { const ls = layoutSegs(e.segs, ly => ly < narrowTo ? narrowW : evalFull - 18, ry, 18); ev.push({ mark: e.mark, c: e.c, y: ry, lines: ls }); ry += ls.length * 18; }
      const h = Math.max(ev.length ? ry + 4 : top - 2, withEval && hasScore(r) ? 66 : 40);
      const nt = r.alt && altShow(r.alt) ? altNote(r.alt) : null, al = nt ? { h: nt.h, L: wrap(nt.t, evalFull - 30, 12.5) } : null;   // 12/26: 동급 최저가 안내 상자 (가감점을 꺼도 나옴)
      return { r, name, ev, al, y0: h, h: h + (al ? 34 + al.L.length * 18 + 8 : 0) };
    });
    const showAvg = withEval && d.avg && (d.avg.perf !== null || d.avg.rec !== null);
    const vset = new Set(withEval && d.verdict ? verdictLines(d.verdict) : []);
    const sums = summaryLines(d, withEval).filter(l => !/^평균 점수/.test(l) && !vset.has(l)).flatMap(l => l.split(' / '));   // 12/24: '판매가 / 할인 / 체감가'는 줄을 나눠 라벨 왼쪽·금액 오른쪽   // 평균 점수는 아래에 큰 숫자 두 칸으로, 구성 안내는 그 아래 따로
    // 1.2.0: 구성 안내 상자 + (선택) 추천 점수 기준표 2열×3행
    const wrapW = (t, width, size) => {   // 단어 단위 줄바꿈 (구성 안내용)
      tmp.font = font('', size); const out = []; let line = '';
      for (const w of String(t).split(' ')) { const tryL = line ? line + ' ' + w : w; if (tmp.measureText(tryL).width / S > width && line) { out.push(line); line = w; } else line = tryL; }
      if (line) out.push(line); return out;
    };
    const vbox = showAvg && d.verdict ? [{ t: `${d.verdict.title}`, sub: d.verdict.text, head: true }, ...verdictLines(d.verdict).slice(1).flatMap(l => { const it = /^· /.test(l); return wrapW(it ? l.slice(2) : l, W - pad * 2 - 28 - (it ? 10 : 0), 12.5).map((t, i) => ({ t, z: /^⚠/.test(l), it, dot: it && !i })); })] : [];
    const vH = vbox.length ? 14 + 26 + (vbox.length - 1) * 18 + 12 : 0;
    const guideOn = withEval && GM_getValue('pcc_export_guide', false);
    // 기준표는 2열×3행(왼쪽 10·8·6 / 오른쪽 4·2·0), 긴 문구는 그 칸 안에서 줄바꿈
    const gcw = (W - pad * 2) / 2, G = PCC.REC_GUIDE;
    const gRows = [0, 1, 2].map(r => { const L = wrapW(G[r][1], gcw - 52, 12.5), R = wrapW(G[r + 3][1], gcw - 52, 12.5); return { L, R, h: Math.max(L.length, R.length) * 18 + 4 }; });
    const gH = guideOn ? 30 + gRows.reduce((a, r) => a + r.h, 0) + 10 : 0;
    const iss = issueLines(d, withEval, true).flatMap(l => /:$/.test(l) ? [{ t: l.slice(0, -1), head: true }] : /^· /.test(l) ? wrap(l.slice(2), W - pad * 2 - 34, 12.5).map((t, i) => ({ t, sub: true, dot: i === 0 })) : wrap(l, W - pad * 2 - 24, 12.5).map((t, i) => ({ t, first: i === 0 })));   // 1.1.30: '호환성 확인 필요'·'참고' 제목을 그대로 (참고만 있을 때 제목이 틀리던 것)
    const H = pad + 44 + 18 + items.reduce((s, x) => s + x.h, 0) + 16 + (showAvg ? 92 : 0) + vH + gH + sums.length * 26 + 16 + (iss.length ? iss.reduce((s, x) => s + (x.head ? 30 : 18), 0) + 10 : 0) + 30 + pad;
    const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
    const g = c.getContext('2d');
    const T = (txt, x, y, opt = {}) => { g.font = font(opt.w || '', opt.s || 14); g.fillStyle = opt.c || '#1f2328'; g.textAlign = opt.a || 'left'; g.fillText(txt, x * S, y * S); };
    const line = (y, col) => { g.fillStyle = col; g.fillRect(pad * S, y * S, (W - pad * 2) * S, 1 * S); };
    // 점수 알약 (스크립트 화면과 같은 색: 7 이상 초록, 5 이상 노랑, 그 아래 빨강) → 오른쪽 끝 x에서 왼쪽으로 그리고 너비를 돌려줌
    const PC = { hi: ['#dafbe1', '#1a7f37'], mid: ['#fff8c5', '#7d5600'], lo: ['#ffebe9', '#cf222e'], '': ['#eef0f2', '#57606a'] };
    const lvl = v => { const n = parseFloat(v); return isNaN(n) ? '' : n < 5 ? 'lo' : n < 7 ? 'mid' : 'hi'; };
    const pill = (txt, v, xr, yt) => {
      g.font = font('bold', 13); const tw2 = g.measureText(txt).width / S, w = tw2 + 16, h = 22, x = xr - w, [bg, fg] = PC[lvl(v)];
      g.fillStyle = bg; g.beginPath(); if (g.roundRect) g.roundRect(x * S, yt * S, w * S, h * S, 11 * S); else g.rect(x * S, yt * S, w * S, h * S); g.fill();
      T(txt, x + w / 2, yt + 15.5, { s: 13, w: 'bold', c: fg, a: 'center' }); return w;
    };
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = tc('#375623'); g.fillRect(0, 0, c.width, 56 * S);
    T('완본체 견적', pad, 36, { w: 'bold', s: 20, c: '#fff' });
    if (withEval) T('점수·평가: 완본체 부품리스트&계산기', W - pad, 35, { s: 12, c: tc('#dfe9d6'), a: 'right' });
    let y = 56 + 18;
    const noteBox = (x, yt, w, nt, sz) => {   // 노란 상자 + 왼쪽 진한 띠 + 굵은 제목
      const bh = 30 + nt.L.length * 18 + 4;
      g.fillStyle = '#e0a100'; g.fillRect(x * S, yt * S, w * S, bh * S); g.fillStyle = '#fff4d6'; g.fillRect((x + 5) * S, (yt + 1) * S, (w - 6) * S, (bh - 2) * S);
      T('⚠ ' + nt.h, x + 15, yt + 20, { s: sz + 1, w: 'bold', c: '#8a4b00' }); nt.L.forEach((l, i) => T(l, x + 15, yt + 39 + i * 18, { s: sz, c: '#4a3500' }));
    };
    for (const { r, name, ev, al, y0, h } of items) {
      T(r.cat, pad, y + 22, { s: 13, c: tc('#375623'), w: 'bold' });
      name.forEach((l, i) => T(l, nameX, y + 22 + i * 20, { s: 14, w: 'bold' }));
      if (al) noteBox(evalX, y + y0, evalFull, al, 12.5);
      T(rowPT0(r), W - pad, y + 22, { s: 14, w: 'bold', a: 'right', c: r.price == null ? '#cf222e' : '#1f2328' });
      if (withEval && hasScore(r)) { const w2 = pill(`추천 ${r.rec || '-'}`, r.rec, W - pad, y + 34); pill(`성능 ${r.perf || '-'}`, r.perf, W - pad - w2 - 6, y + 34); }
      for (const x of ev) {
        T(x.mark, evalX, y + x.y, { s: 12.5, w: 'bold', c: x.c });
        x.lines.forEach((L, i) => L.forEach(p => T(p.t, evalX + 16 + p.x, y + x.y + i * 18, { s: 12.5, w: p.w, c: p.col })));
      }
      y += h; line(y, '#eef0f2');
    }
    y += 16;
    if (showAvg) {   // 평균 성능·추천: 스크립트 화면처럼 큰 숫자 두 칸
      const gap = 12, tw3 = (W - pad * 2 - gap) / 2;
      [[d.avg.label, d.avg.perf], ['평균 추천', d.avg.rec]].forEach(([lb, v], i) => {
        const x = pad + i * (tw3 + gap);
        g.fillStyle = '#e5e7eb'; g.beginPath(); if (g.roundRect) g.roundRect(x * S, y * S, tw3 * S, 76 * S, 10 * S); else g.rect(x * S, y * S, tw3 * S, 76 * S); g.fill();
        g.fillStyle = '#fff'; g.beginPath(); if (g.roundRect) g.roundRect((x + 1) * S, (y + 1) * S, (tw3 - 2) * S, 74 * S, 9 * S); else g.rect((x + 1) * S, (y + 1) * S, (tw3 - 2) * S, 74 * S); g.fill();
        T(lb, x + tw3 / 2, y + 24, { s: 13, c: '#57606a', a: 'center' });
        const num = v ?? '-'; g.font = font('bold', 30); const nw = g.measureText(String(num)).width / S; g.font = font('', 14); const sw2 = g.measureText(' / 10').width / S;
        const sx = x + tw3 / 2 - (nw + sw2) / 2;
        T(String(num), sx, y + 60, { s: 30, w: 'bold', c: tc('#375623') }); T(' / 10', sx + nw, y + 60, { s: 14, c: '#8b949e' });
      });
      y += 76 + 16;
    }
    if (vbox.length) {   // 1.2.0: 구성 안내
      const col = { go: ['#f0faf3', '#a7d8b4', '#1a7f37'], ok: ['#fffbea', '#ead9a0', '#7d5600'], change: ['#fff5f4', '#f2b8b5', '#cf222e'], hold: ['#f6f8fa', '#d0d7de', '#57606a'] }[d.verdict.tier] || ['#f6f8fa', '#d0d7de', '#57606a'];
      const bh = vH - 12;
      g.fillStyle = col[1]; g.beginPath(); if (g.roundRect) g.roundRect(pad * S, y * S, (W - pad * 2) * S, bh * S, 8 * S); else g.rect(pad * S, y * S, (W - pad * 2) * S, bh * S); g.fill();
      g.fillStyle = col[0]; g.beginPath(); if (g.roundRect) g.roundRect((pad + 1) * S, (y + 1) * S, (W - pad * 2 - 2) * S, (bh - 2) * S, 7 * S); else g.rect((pad + 1) * S, (y + 1) * S, (W - pad * 2 - 2) * S, (bh - 2) * S); g.fill();
      T(vbox[0].t, pad + 14, y + 26, { s: 15, w: 'bold', c: col[2] });
      g.font = font('bold', 15); const tw0 = g.measureText(vbox[0].t).width / S;
      T(vbox[0].sub, pad + 14 + tw0 + 10, y + 26, { s: 13, c: '#3d444d' });
      vbox.slice(1).forEach((x, i) => { if (x.dot) T('·', pad + 14, y + 26 + 20 + i * 18, { s: 12.5, c: '#3d444d' }); T(x.t, pad + 14 + (x.it ? 10 : 0), y + 26 + 20 + i * 18, { s: 12.5, c: x.z ? '#cf222e' : '#3d444d', w: x.z ? 'bold' : '' }); });
      y += vH;
    }
    if (guideOn) {   // 1.2.0: 추천 점수 기준표
      T('추천 점수 기준', pad, y + 18, { s: 13, w: 'bold', c: '#57606a' });
      let gy = y + 30;
      gRows.forEach((r, i) => {
        [[G[i], r.L, pad], [G[i + 3], r.R, pad + gcw]].forEach(([[k], lines, cx]) => {
          const col = k === 0 ? '#cf222e' : '#3d444d';
          T(k + '점', cx + 34, gy + 14, { s: 12.5, w: 'bold', a: 'right', c: k === 0 ? '#cf222e' : '#1f2328' });
          lines.forEach((l, j) => T(l, cx + 44, gy + 14 + j * 18, { s: 12.5, c: col }));
        });
        gy += r.h;
      });
      y += gH;
    }
    g.fillStyle = '#f6f8fa'; g.fillRect(pad * S, (y - 4) * S, (W - pad * 2) * S, (sums.length * 26 + 12) * S);
    sums.forEach((l, i) => {
      // 12/24: '총합'만 굵고 1px 크게, 그 위에 얇은 구분선 (총합이 없으면 부품 합계를 강조)
      const isTot = /^총합:/.test(l) || (!sums.some(x => /^총합:/.test(x)) && /^부품 합계/.test(l)), isDiff = /보다 (저렴|비쌈):/.test(l), strong = isDiff || isTot;
      if (/^총합:/.test(l)) { g.fillStyle = '#d0d7de'; g.fillRect((pad + 14) * S, (y + 18 + i * 26 - 19) * S, (W - pad * 2 - 28) * S, 1 * S); }
      const o = { s: isTot ? 16 : strong ? 15 : 14, w: strong ? 'bold' : '', c: isDiff ? (d.diff >= 0 ? '#1a7f37' : '#cf222e') : '#1f2328' }, m = l.match(/^([^:]+):\s*(.+)$/);
      if (m) { T(m[1], pad + 14, y + 18 + i * 26, o); T(m[2], W - pad - 14, y + 18 + i * 26, { ...o, a: 'right' }); } else T(l, pad + 14, y + 18 + i * 26, o);
    });
    y += sums.length * 26 + 16;
    if (iss.length) {
      iss.forEach(x => {
        if (x.head) { T(x.t, pad, y + 18, { s: 14, w: 'bold', c: x.t === '참고' ? '#57606a' : '#9a6700' }); y += 30; return; }
        if (x.dot) T('·', pad + 16, y + 14, { s: 12.5, c: '#3d444d' });
        T(x.t, pad + (x.sub ? 26 : x.first ? 0 : 16), y + 14, { s: 12.5, c: x.t.startsWith('✗') ? '#cf222e' : '#3d444d' }); y += 18;
      });
      y += 10;
    }
    T(footer(d), pad, y + 20, { s: 12, c: '#8b949e' });
    return c;
  }

  function copyText(text, html) {
    try { if (html) GM_setClipboard(html, { type: 'html', mimetype: 'text/html', text }); else GM_setClipboard(text, { type: 'text', mimetype: 'text/plain' }); return true; }
    catch (e) { try { Promise.resolve(navigator.clipboard.writeText(text)).catch(() => {}); return true; } catch (e2) { return false; } }
  }
  async function exportAction(kind, withScore) {
    if (!build.rows.length) { showToast('견적에 부품이 없습니다.', 1800); return; }
    const d = exportData();
    if (kind === 'html') { copyText(toPlain(d, withScore), toHtml(d, withScore)); showToast('표로 복사했습니다. 글쓰기 화면에 붙여넣으세요.', 2200); }
    else if (kind === 'htmlspec') { copyText(specText(specRows(), true), specHtml(specRows(), true)); showToast('상세 스펙(전체 항목)을 표로 복사했습니다.', 1800); }
    else if (kind === 'htmlboth') { const sr = specRows(); copyText(toPlain(d, withScore) + '\n\n' + specText(sr, true), toHtml(d, withScore) + '<br>' + specHtml(sr, true)); showToast('견적 표와 상세 스펙 표를 함께 복사했습니다.', 2200); }   // 12/24: '표 ▾'에서 둘 다
    else if (kind === 'plain') { copyText(toPlain(d, withScore)); showToast('텍스트로 복사했습니다.', 1800); }
    else if (kind === 'md') { copyText(toMarkdown(d, withScore)); showToast('마크다운으로 복사했습니다.', 1800); }
    else {
      const c = toCanvas(d, withScore);
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      if (kind === 'imgcopy') {
        try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); showToast('이미지를 복사했습니다. 글쓰기 화면에 붙여넣으세요.', 2200); return; }
        catch (e) { showToast('이 사이트에서는 이미지 복사가 막혀 있어 파일로 저장합니다.', 2500); }
      }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      const nd = new Date(), z = n => String(n).padStart(2, '0');   // 로컬 시각까지 넣어 파일 이름 중복 방지
      a.download = `완본체견적_${nd.getFullYear()}-${z(nd.getMonth() + 1)}-${z(nd.getDate())}_${z(nd.getHours())}${z(nd.getMinutes())}${z(nd.getSeconds())}.png`; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      if (kind === 'imgsave') showToast('이미지를 저장했습니다.', 1800);
    }
  }


  // ----- 이미지 내보내기 (버튼 하나 → 견적 / 상세 스펙 / 둘 다 + 저장·복사) -----
  const stamp = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`; };
  const toBlob = c => new Promise(r => c.toBlob(r, 'image/png'));
  const stack = cs => {   // 여러 이미지를 세로로 이어 붙여 한 장으로 (복사·공유는 한 장만 되므로)
    const w = Math.max(...cs.map(c => c.width)), h = cs.reduce((a, c) => a + c.height, 0) + (cs.length - 1) * 24;
    const o = document.createElement('canvas'); o.width = w; o.height = h; const g = o.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    let y = 0; cs.forEach(c => { g.drawImage(c, 0, y); y += c.height + 24; }); return o;
  };
  const download = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  // what: 'est' | 'spec' | 'both', how: 'save' | 'copy'
  async function imageOut(what, how, withScore, specFull) {
    if (!build.rows.length) { showToast('견적에 부품이 없습니다.', 1800); return; }
    const cs = [];
    if (what !== 'spec') cs.push(['견적', toCanvas(exportData(), withScore)]);
    if (what !== 'est') cs.push(['상세스펙', specCanvas(specRows(), specFull)]);
    const label = what === 'both' ? '견적·상세 스펙 이미지' : what === 'est' ? '견적 이미지' : '상세 스펙 이미지';
    if (how === 'save') { const t = stamp(); for (const [n, c] of cs) download(await toBlob(c), `완본체${n}_${t}.png`); showToast(`${label}를 저장했습니다.`, 1800); return; }
    const one = cs.length > 1 ? stack(cs.map(x => x[1])) : cs[0][1], blob = await toBlob(one);
    if (how === 'copy') {
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); showToast(`${label}를 복사했습니다${cs.length > 1 ? ' (한 장으로 이어 붙임)' : ''}. 글쓰기 화면에 붙여넣으세요.`, 2500); }
      catch (e) { download(blob, `완본체견적_${stamp()}.png`); showToast('이 사이트에서는 이미지 복사가 막혀 있어 파일로 저장했습니다.', 2500); }
      return;
    }
  }
  // 이미지 버튼 → 선택 창 (1.1.24: '이미지 복사/저장'과 '링크로 공유' 버튼을 따로, mode 'link'면 링크 만들기 창)
  function openImageMenu(defWhat, withScore, specFull, mode) {
    const link = mode === 'link';
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    let what = defWhat || 'est';
    const close = () => m.remove();
    const opt = (v, t) => { const b = el('button', { class: what === v ? 'on' : '', text: t, onclick: () => { what = v; seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); } }); return b; };
    const seg = el('div', { class: 'seg' }, opt('est', '견적'), opt('spec', '상세 스펙'), opt('both', '둘 다'));
    const go = how => { close(); imageOut(what, how, withScore, specFull); };
    const canCopy = !!(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) && !isTouch;
    const m = el('div', { class: 'notes-modal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box' },
        el('div', { class: 'notes-hd' }, el('b', { text: link ? '링크로 공유' : '이미지 복사/저장' }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        el('div', { class: 'notes-list' },
          el('div', { class: 'hint', text: link ? '링크를 열면 무엇을 보여줄까요?' : '어떤 이미지를 만들까요?' }), seg,
          el('div', { class: 'hint mt8', text: link ? '만료 없는 견적 링크를 만들어 복사합니다. 이미지 댓글이 안 되는 곳에서 쓰세요.' : `'둘 다'는 저장하면 두 장, 복사는 한 장으로 이어 붙입니다.` })),
        link ? el('div', { class: 'btnrow jend' },
          el('button', { class: 'btn sm', text: '링크 만들기', onclick: () => { close(); shareLink(false, what, specFull); } }))
        : el('div', { class: 'btnrow jend' },
          canCopy ? el('button', { class: 'btn ghost sm', text: '복사', onclick: () => go('copy') }) : '',
          el('button', { class: 'btn sm', text: '저장', onclick: () => go('save') }))));
    panel.append(m); pinModal(m);
  }

  // ----- 오류 제보: 구글 폼(로그인 불필요, 읽은 글자·버전·사이트 자동 입력) / GitHub 이슈(이미지 첨부 쉬움) -----
  let shareCfg = null;
  async function loadShareCfg() {
    if (!shareCfg) { try { shareCfg = JSON.parse(await fetchText(DATA_BASE + 'share/config.json?t=' + Date.now())) || null; } catch (e) { shareCfg = null; } }
    return shareCfg || {};
  }
  function openReport() {
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    const ver = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '';
    const close = () => m.remove();
    const imgChk = el('input', { type: 'checkbox' }); imgChk.checked = ocrShots.length > 0;
    // OCR 이미지가 없으면(새로고침 뒤·글자 붙여넣기 등) 직접 고른 이미지를 보냄 (최대 3장, 긴 변 1600px로 줄여 JPEG)
    let picked = [];
    const pickInfo = el('span', { class: 'hint' });
    const pickIn = el('input', { type: 'file', accept: 'image/*', multiple: true, style: 'display:none' });
    pickIn.addEventListener('change', async () => {
      picked = [];
      for (const f of [...pickIn.files].slice(0, 3)) {
        try {
          const bm = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(bm.width, bm.height));
          const c = document.createElement('canvas'); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
          const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bm, 0, 0, c.width, c.height); if (bm.close) bm.close();
          picked.push(c.toDataURL('image/jpeg', 0.85));
        } catch (e) {}
      }
      pickInfo.textContent = picked.length ? ` ${picked.length}장 선택됨` : ' 이미지를 읽지 못했습니다';
      imgChk.checked = picked.length > 0;
    });
    const shotsToSend = () => (ocrShots.length ? ocrShots.slice(-3) : picked);
    const viaForm = async () => {
      const win = window.open('about:blank', '_blank');   // 팝업 차단 방지: 기다리기 전에(누른 바로 그때) 창부터 열기
      const c = await loadShareCfg();
      if (!c.form) { if (win) win.close(); showToast('제보 폼 주소를 불러오지 못했습니다. GitHub 이슈로 보내 주세요.', 3000); return; }
      const f = c.formFields || {}, q = new URLSearchParams({ usp: 'pp_url' });
      // OCR에 넣은 이미지(최근 3장)를 제보 폴더에 올리고 링크를 이미지 칸에 채움
      const send = shotsToSend();
      if (imgChk.checked && send.length && c.api && f.img) {
        const links = [];
        for (const [n, img] of send.entries()) {
          showToast(`이미지 올리는 중… (${n + 1}/${send.length})`, 8000);
          try { const r = await apiPost(c.api, { action: 'report_img', img }); if (r && r.ok) links.push(r.url); else showToast('이미지를 올리지 못했습니다: ' + ((r && r.error) || ''), 2500); }
          catch (e) { showToast('이미지를 올리지 못했습니다: ' + (e && e.message || e), 2500); }
        }
        if (links.length) q.set(f.img, links.join(' '));
      }
      if (f.version) q.set(f.version, ver);
      if (f.site) q.set(f.site, location.href.slice(0, 300));
      if (f.ocr && build.text) q.set(f.ocr, build.text.slice(0, 1200));
      const url = c.form + (c.form.includes('?') ? '&' : '?') + q.toString();
      close(); if (win) win.location.href = url; else window.open(url, '_blank');
    };
    const viaGit = () => {
      copyText(build.text || ''); showToast('읽은 글자를 복사했습니다. 이슈의 "인식한 결과" 칸에 붙여넣고, 원본 이미지도 붙여 주세요.', 4000);
      close(); window.open('https://github.com/PC-CAL/PC-PARTS-DATA/issues/new?template=' + encodeURIComponent('ocr-오류.yml') + '&version=' + encodeURIComponent(ver), '_blank', 'noopener');
    };
    const m = el('div', { class: 'notes-modal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box' },
        el('div', { class: 'notes-hd' }, el('b', { text: '오류 제보' }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        el('div', { class: 'notes-list' },
          el('div', { class: 'hint', text: '구글 폼: 로그인 없이 보낼 수 있고, 읽은 글자·스크립트 버전·사이트 주소가 자동으로 채워집니다.' }),
          ocrShots.length
            ? el('label', { class: 'hint', style: 'display:block;margin-top:6px' }, imgChk, ` OCR에 넣은 이미지 같이 보내기 (최근 ${Math.min(3, ocrShots.length)}장, 개발자만 볼 수 있게 비공개 저장)`)
            : el('div', { class: 'hint mt6' }, el('label', {}, imgChk, ' 이미지 같이 보내기 '),
                el('button', { class: 'btn ghost sm', text: '이미지 파일 고르기', onclick: () => pickIn.click() }), pickInfo, pickIn,
                el('div', { text: '캡처 등 최대 3장, 개발자만 볼 수 있게 비공개 저장' })),
          el('div', { class: 'hint mt6', text: 'GitHub 이슈: 이미지를 바로 붙여넣을 수 있지만 GitHub 계정이 필요합니다.' })),
        el('div', { class: 'btnrow jend' },
          el('button', { class: 'btn ghost sm', text: 'GitHub 이슈', onclick: viaGit }),
          el('button', { class: 'btn sm', text: '구글 폼으로 제보', onclick: viaForm }))));
    panel.append(m); pinModal(m);
  }

  // ----- 견적 링크 공유 결과 창·서버 호출 (견적 링크는 1.1.0부터 서버 없이 링크에 담음, 서버는 오류 제보 이미지에만 사용) -----
  const SHARE_PAGE = DATA_BASE + 'share/v.html', SHARE_LAST_KEY = 'pcc_share_last_v1', SHARE_HOURS = 12;
  let shareApi = null, shareLinkUi = {};
  const gmPost = (url, body) => new Promise((resolve, reject) => {
    GM_xmlhttpRequest({ method: 'POST', url, data: body, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, timeout: 30000,
      onload: r => (r.status >= 200 && r.status < 300) ? resolve(r.responseText) : reject(new Error('HTTP ' + r.status)),
      onerror: () => reject(new Error('네트워크 오류')), ontimeout: () => reject(new Error('시간 초과')) });
  });
  // 공유 링크 결과 창: 자동 복사 + 링크 칸(눌러서 전체 선택) + 복사·공유·열기 버튼 (휴대폰에서 안내 문구만으론 복사가 어려움)
  function shareResult(url, copied, reusedTs, opts = {}) {
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    const close = () => m.remove();
    const inp = el('input', { type: 'text', readonly: true, value: url, style: 'width:100%;height:32px;box-sizing:border-box;font-size:13px', onclick: e => e.target.select(), onfocus: e => e.target.select() });
    const leftMin = reusedTs ? Math.max(0, Math.round((reusedTs + SHARE_HOURS * 3600000 - Date.now()) / 60000)) : 0;
    const reused = reusedTs ? el('div', { class: 'hint mb6', text: `견적이 바뀌지 않아 이전에 만든 링크를 다시 보여 줍니다 (남은 시간 ${Math.floor(leftMin / 60)}시간 ${leftMin % 60}분).` }) : null;
    const msg = el('div', { class: 'hint', text: copied ? '링크를 클립보드에 복사했습니다. 댓글에 붙여넣으세요.' : '아래 링크를 길게 눌러 복사하거나 "복사" 버튼을 누르세요.' });
    const extra = opts.note ? el('div', { class: 'hint mb6', text: opts.note }) : null;
    const doCopy = async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(url); ok = true; } catch (e) {}
      if (!ok) ok = copyText(url);
      if (!ok) { try { inp.select(); ok = document.execCommand('copy'); } catch (e) {} }
      msg.textContent = ok ? '복사했습니다. 댓글에 붙여넣으세요.' : '자동 복사가 막혀 있습니다. 링크를 길게 눌러 복사해 주세요.';
    };
    const m = el('div', { class: 'notes-modal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box' },
        el('div', { class: 'notes-hd' }, el('b', { text: opts.title || `견적 링크 (${SHARE_HOURS}시간 동안 열림)` }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        el('div', { class: 'notes-list' }, reused, extra, msg, el('div', { class: 'mt8' }, inp)),
        el('div', { class: 'btnrow jend' },
          reusedTs ? el('button', { class: 'btn ghost sm', text: '새 링크 만들기', onclick: () => { close(); shareLink(true, shareLinkUi.what, shareLinkUi.specFull); } }) : null,
          navigator.share ? el('button', { class: 'btn ghost sm', text: '공유', onclick: () => navigator.share({ title: '완본체 견적', url }).catch(() => {}) }) : null,
          el('button', { class: 'btn ghost sm', text: '열어 보기', onclick: () => window.open(url, '_blank', 'noopener') }),
          el('button', { class: 'btn sm', text: '복사', onclick: doCopy }))));
    panel.append(m); pinModal(m);
    setTimeout(() => { try { inp.focus(); inp.select(); } catch (e) {} }, 50);
  }
  // 공유 서버 호출: 확장 프로그램 요청(GM)으로 보내고, 빈 응답·JSON 아님이면 페이지 fetch로 한 번 더
  //   (일부 환경(AdGuard 등)은 앱스크립트의 POST→302 이동을 따라가지 않아 빈 응답을 돌려줌)
  async function apiPost(url, obj) {
    const body = JSON.stringify(obj);
    let raw = '';
    try { raw = await gmPost(url, body); const j = JSON.parse(raw); if (j && typeof j === 'object') return j; } catch (e) {}
    try {
      const r = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' });
      const t = await r.text(); return JSON.parse(t);
    } catch (e) {
      throw new Error(raw ? '서버 응답을 읽지 못했습니다 (' + raw.replace(/\s+/g, ' ').slice(0, 60) + ')' : '서버에서 빈 응답이 왔습니다. 잠시 후 다시 시도해 주세요');
    }
  }
  // 견적 링크 (1.1.0~): 서버 없이 링크 안에 견적(부품 ID·개수·당시 가격·옵션)을 담음 → 만료 없음, 상세 스펙은 열 때 최신 데이터로 그림
  const b64url = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  async function shareLink(force, what, specFull) {
    if (!build.rows.length) { showToast('견적에 부품이 없습니다.', 1800); return; }
    const asm = asmCalc(build);
    const r = build.rows.filter(x => byKey.get(x.key)).slice(0, 30).map(x => {
      const o = [PCC.partId(x.key), x.count || 1, rowPrice(x)];
      if (x.opt || x.ramMode || x.custom != null) o.push(x.opt || '');
      if (x.ramMode || x.custom != null) o.push(x.ramMode || '');
      if (x.custom != null) o.push(1);
      { const a = rowAlt(x); if (a && a.on) { while (o.length < 5) o.push(''); o[5] = 1; o[6] = byKey.get(x.key).name; o[7] = `동급 최저가 기준: 가격만 ${a.name}에서 불러옴, 담은 제품 실제 최저가 ${won(a.own)}`; } }
      return o;
    });
    const D = { v: 2, r, t: (db.rules.priceDate || '').replace(/^.*?:\s*/, ''), s: Date.now() };
    if (asm) D.a = [asm.fee, asm.label];
    { const ex = exOf(build); if (ex.length) D.x = ex.map(x => (x.c > 1 ? [x.n, x.p, x.c] : [x.n, x.p])); }   // 12/26: 액세서리 (직접 적은 이름·1개 가격·개수)
    if (build.psu) D.u = build.psu;
    { const q = {}; build.rows.filter(x => byKey.get(x.key)).slice(0, 30).forEach((x, i) => { if (x.pos) q[i] = x.pos; }); if (Object.keys(q).length) D.q = q; }   // 1.1.26: 장착 위치
    { const w = PCC.radSwapOf(checkRows()), i = build.rows.filter(x => byKey.get(x.key)).slice(0, 30).findIndex(x => x.cat === 'CPU쿨러'); if (w && i >= 0) D.w = [i, w]; }   // 1.8.0.1: 라디 팬 교체
    { const m = build.rows.filter(x => byKey.get(x.key)).slice(0, 30).findIndex(x => x.main && x.cat === 'SSD'); if (m >= 0) D.m = m; }   // 12/28: 사용자가 고른 주 SSD
    { const sl = numOf(build.sale), dc = numOf(build.discount); if (sl) D.k = dc ? [sl, dc] : [sl]; }   // 직접 입력한 완본체 판매가·할인 (1.1.8)
    // 이미지 메뉴에서 '상세 스펙'·'둘 다'를 골랐으면 공유 페이지에서도 상세 스펙 표를 같이 그림 (스펙은 링크를 열 때 최신 데이터로)
    if (what === 'spec' || what === 'both') D.p = [what === 'spec' ? 1 : 0, specFull ? 1 : 0];
    // 링크 압축: JSON을 deflate로 줄여 ?z= (압축 못 하는 브라우저는 예전처럼 ?d=)
    let url = SHARE_PAGE + '?d=' + b64url(D);
    try {
      if (typeof CompressionStream === 'function') {
        const z = new Uint8Array(await new Response(new Blob([new TextEncoder().encode(JSON.stringify(D))]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
        let s = ''; z.forEach(b => { s += String.fromCharCode(b); });
        url = SHARE_PAGE + '?z=' + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }
    } catch (e) { /* 압축 실패 시 ?d= 그대로 */ }
    shareLinkUi = { what, specFull };
    shareResult(withTheme(url), copyText(withTheme(url)), 0, { title: '견적 링크 (만료 없음)', note: '링크 안에 견적이 담겨 있어 만료되지 않습니다. 열면 공유 당시 가격과 지금 가격을 함께 보여 줍니다.' });
  }

  // ----- 부품·비교표 링크 (서버 없이 링크에 부품 ID만, 만료 없음, 열 때마다 최신 데이터) -----
  function partLink(it) {
    const url = SHARE_PAGE + '?p=' + PCC.partId(keyOf(it));
    shareResult(withTheme(url), copyText(withTheme(url)), 0, { title: '부품 상세 스펙 링크', note: '이 링크는 만료되지 않고, 열 때마다 최신 가격·스펙을 보여 줍니다.' });
  }
  function compareLink(items, opts = items.opts) {
    // 옵션(램·SSD 용량)이 있으면 'ID~옵션'으로 담아서 공유 페이지도 그 용량 가격으로 비교
    const url = SHARE_PAGE + '?c=' + items.map((it, i) => PCC.partId(keyOf(it)) + ((opts || [])[i] ? '~' + encodeURIComponent(opts[i]) : '')).join(',');
    shareResult(withTheme(url), copyText(withTheme(url)), 0, { title: '부품 비교표 링크', note: '이 링크는 만료되지 않고, 열 때마다 최신 가격·스펙으로 비교표를 그립니다.' });
  }
  // 부품 비교표 이미지: 분류별 표 (첫 열 항목 이름, 나머지 열 제품), 가장 좋은 값 초록, 다른 항목 굵게
  function compareCanvas(items, onlyDiff, opts = items.opts) {
    const S = 2, pad = 24, keyW = 150, n = Math.max(...CAT_ORDER.map(c => items.filter(it => it.cat === c).length)), colW = n >= 5 ? 190 : n >= 3 ? 230 : 300;
    const W = pad * 2 + keyW + colW * n;
    const font = (w, sz) => `${w} ${sz * S}px 'Malgun Gothic','Apple SD Gothic Neo','Pretendard',sans-serif`;
    const tmp = document.createElement('canvas').getContext('2d');
    // 12/24: 단어 단위 줄바꿈(word-break: keep-all처럼). 한 단어가 한 줄보다 길 때만 글자 단위로 끊음
    const wrap = (t, width, size, w = '') => {
      tmp.font = font(w, size); const fits = x => tmp.measureText(x).width / S <= width; const out = []; let line = '';
      for (const word of String(t).split(' ')) {
        const tryL = line ? line + ' ' + word : word;
        if (fits(tryL)) { line = tryL; continue; }
        if (line) out.push(line);
        line = '';
        for (const ch of word) { if (!fits(line + ch) && line) { out.push(line); line = ch; } else line += ch; }
      }
      if (line) out.push(line); return out.length ? out : [''];
    };
    const groups = CAT_ORDER.map(cat => items.map((it, i) => ({ it, o: (opts || [])[i] || '' })).filter(x => x.it.cat === cat)).filter(g => g.length).map(gx => {
      const g = gx.map(x => x.it), go = gx.map(x => x.o);
      const head = gx.map(x => wrap(x.it.name + (x.o && !x.it.name.includes(x.o) ? ' ' + x.o : ''), colW - 12, 13, 'bold'));
      const rows = PCC.compareRows(g, onlyDiff && g.length > 1, go).map(r => ({ r, k: wrap(r.label, keyW - 10, 12, 'bold'), v: r.txt.map(t => wrap(t, colW - 12, 12)) }));
      rows.forEach(x => { x.h = Math.max(x.k.length, ...x.v.map(v => v.length)) * 17 + 10; });
      const hh = Math.max(...head.map(h => h.length)) * 19 + 16;
      return { g, head, rows, hh, h: hh + rows.reduce((a, x) => a + x.h, 0) };
    });
    const H = 56 + 14 + groups.reduce((a, gr) => a + gr.h + 16, 0) + 30;
    const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
    const g = c.getContext('2d');
    const T = (txt, x, y, o = {}) => { g.font = font(o.w || '', o.s || 12); g.fillStyle = o.c || '#1f2328'; g.textAlign = o.a || 'left'; g.fillText(txt, x * S, y * S); };
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = tc('#375623'); g.fillRect(0, 0, c.width, 56 * S);
    T('부품 비교', pad, 36, { w: 'bold', s: 20, c: '#fff' }); T('완본체 부품리스트&계산기', W - pad, 35, { s: 12, c: tc('#dfe9d6'), a: 'right' });
    let y = 56 + 14;
    for (const gr of groups) {
      g.fillStyle = tc('#e7efe1'); g.fillRect(pad * S, y * S, (W - pad * 2) * S, gr.hh * S);
      T(gr.g[0].cat, pad + 8, y + 22, { w: 'bold', s: 13, c: tc('#375623') });
      gr.head.forEach((ls, i) => ls.forEach((l, k) => T(l, pad + keyW + i * colW + 6, y + 22 + k * 19, { w: 'bold', s: 13 })));
      let yy = y + gr.hh;
      gr.rows.forEach((x, ri) => {
        if (ri % 2) { g.fillStyle = '#f6f8fa'; g.fillRect(pad * S, yy * S, (W - pad * 2) * S, x.h * S); }
        x.r.best.forEach(i => { g.fillStyle = '#dafbe1'; g.fillRect((pad + keyW + i * colW) * S, yy * S, colW * S, x.h * S); });
        x.k.forEach((l, k) => T(l, pad + 8, yy + 17 + k * 17, { w: 'bold', s: 12, c: '#57606a' }));
        x.v.forEach((ls, i) => ls.forEach((l, k) => T(l, pad + keyW + i * colW + 6, yy + 17 + k * 17, { s: 12, w: x.r.differ ? 'bold' : '', c: x.r.best.has(i) ? '#1a7f37' : '#1f2328' })));
        (x.r.seg || []).forEach((sg, i) => { let p = 0; if (sg.length) x.v[i].forEach((l, k) => {   // 나은 글자 부분만 초록 (줄이 나뉘어도 원래 글자 위치로 찾음)
          const st = x.r.txt[i].indexOf(l, p); if (st < 0) return; p = st + l.length;
          for (const [a, b] of sg) { const u = Math.max(a, st) - st, w = Math.min(b, p) - st; if (w <= u) continue;
            g.font = font('bold', 12); const x0 = (pad + keyW + i * colW + 6) * S + g.measureText(l.slice(0, u)).width, ww = g.measureText(l.slice(u, w)).width;
            g.fillStyle = '#dafbe1'; g.fillRect(x0 - (u ? 0 : 2) * S, (yy + 4 + k * 17) * S, ww + (u ? 2 : 4) * S, 17 * S); g.fillStyle = '#1a7f37'; g.textAlign = 'left'; g.fillText(l.slice(u, w), x0, (yy + 17 + k * 17) * S); }
        }); });
        yy += x.h;
      });
      g.strokeStyle = '#d0d7de'; g.lineWidth = S; g.strokeRect(pad * S, y * S, (W - pad * 2) * S, gr.h * S);
      y += gr.h + 16;
    }
    T(`초록: 가장 좋은 값 · 굵게: 제품마다 다른 항목 · 다나와 가격 갱신 ${(db.rules.priceDate || '').replace(/^.*?:\s*/, '')}`, pad, y + 12, { s: 11, c: '#8b949e' });
    return c;
  }
  async function compareImage(items, how) {
    const blob = await toBlob(compareCanvas(items, !!state.pcmpDiff));
    const save = () => download(blob, `부품비교_${stamp()}.png`);
    if (how === 'copy') {
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); showToast('비교표 이미지를 복사했습니다. 글쓰기 화면에 붙여넣으세요.', 2200); }
      catch (e) { save(); showToast('이 사이트에서는 이미지 복사가 막혀 있어 파일로 저장했습니다.', 2500); }
      return;
    }
    save(); showToast('비교표 이미지를 저장했습니다.', 1800);
  }

  // ----- 견적 상세 스펙 (한눈에 보기) -----
  // 부품 종류별로 보여줄 시트 열 [열 이름, 표시 이름]
  // 상세 스펙 표 만들기는 core.js(PCC.specPairsFor)로 옮김 — 공유 페이지(v.html)도 같은 코드 사용
  const { SPEC_KEYS, BIOS_MARK } = PCC; const BIOS_NOTE = '', hasBios = () => false;
  const specPairs = (r, full) => PCC.specPairsFor(byKey.get(r.key), r, full);
  // 1.1.27: 화면에서는 PCIe 슬롯을 한 줄에 슬롯 하나씩 (좁은 화면에서 '(…간섭) (2번 칸)'이 중간에 잘리지 않게). 복사 글·이미지는 그대로
  // 12/27: 항목 이름 옆 'i' — 시트 2행 메모. 누르면 값 아래에 글이 펼쳐짐. 바이오스 괄호는 화면에서만 'i'로 바꾸고 복사·이미지·공유 링크에는 그대로 둠 (거기서는 누를 수 없음)
  const NOTE_KEYS = { '전력·권장 전원부': ['소비 전력', '권장 전원부'], '낸드': ['낸드 정보'] };   // '주요 항목'에서 이름이 다른 칸
  function specInfo(it, k, v) {
    const o = ((db.rules || {}).specNotes || {})[it.cat], t = o && v && v !== '-' ? (NOTE_KEYS[k] || [k]).map(x => o[x]).filter(Boolean).join(' ') : '';
    if (!t) return { k: [k], v: slotLines(k, v) || '-', more: null };
    const more = el('div', { class: 'spnote', text: t }), b = el('button', { type: 'button', class: 'ginfo spi', text: 'i', title: t, 'aria-label': k + ' 안내', 'aria-expanded': 'false' }); more.hidden = true;
    b.addEventListener('click', e => { e.stopPropagation(); more.hidden = !more.hidden; b.classList.toggle('on', !more.hidden); b.setAttribute('aria-expanded', String(!more.hidden)); });
    return { k: [k + ' ', b], v: (slotLines(k, v) || '-').replace(BIOS_MARK, ''), more };
  }
  const slotLines = (k, v) => /^PCIe 슬롯$/i.test(k) && v ? String(v).split(/,\s*(?![^()]*\))/).join('\n') : v;
  const slotStyle = k => /^PCIe 슬롯$/i.test(k) ? 'white-space:pre-line' : null;
  const specRows = () => build.rows.filter(r => byKey.get(r.key)).sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat));
  const rowTitle = r => { const it = byKey.get(r.key); return it.name + (r.opt && r.cat !== 'SSD' && r.cat !== 'RAM' && !it.name.includes(r.opt) ? ' ' + r.opt : ''); };

  // 1.2.2: 계산기 탭 화면 전환 — 부품 목록 | 상세 스펙
  function viewSeg(spec) {
    return el('div', { class: 'seg vseg' },
      el('button', { class: spec ? '' : 'on', text: '부품 목록', onclick: () => { if (state.specView) { state.specView = false; render(); } } }),
      el('button', { class: spec ? 'on' : '', text: '상세 스펙', title: '견적 부품의 주요 스펙을 한눈에 (표·이미지로 복사 가능)', onclick: () => { if (!state.specView) { state.specView = true; render(); } } }));
  }
  function renderBuildSpecs() {
    if (state.specFull === undefined) state.specFull = GM_getValue('pcc_spec_full', true) !== false;   // 1.2.2: 전체 항목 기본, 마지막 선택 기억
    const rows = specRows(), full = !!state.specFull;
    controls.replaceChildren(el('div', { class: 'btnrow aic' },
      viewSeg(true),
      el('button', { class: 'btn sm', text: '표로 복사', onclick: () => { copyText(specText(rows, full), specHtml(rows, full)); showToast('상세 스펙을 표로 복사했습니다.', 1800); } }),
      el('button', { class: 'btn ghost sm', text: '이미지 복사/저장', onclick: () => openImageMenu('spec', GM_getValue('pcc_export_eval', true) !== false, full) }),
      el('button', { class: 'btn ghost sm', text: '링크로 공유', onclick: () => openImageMenu('spec', GM_getValue('pcc_export_eval', true) !== false, full, 'link') })),
      el('div', { class: 'seg mt6' },
        el('button', { class: full ? '' : 'on', text: '주요 항목', onclick: () => { state.specFull = false; GM_setValue('pcc_spec_full', false); render(); } }),
        el('button', { class: full ? 'on' : '', text: '전체 항목', onclick: () => { state.specFull = true; GM_setValue('pcc_spec_full', true); render(); } })));
    if (!rows.length) { body.append(el('div', { class: 'msg', text: '견적에 부품이 없습니다.' })); return; }
    rows.forEach(r => {
      const it = byKey.get(r.key);
      const grid = el('div', { class: 'sgrid' }, specPairs(r, full).flatMap(([k, v]) => { const x = specInfo(it, k, v); return [el('div', { class: 'sk' }, x.k), el('div', { class: 'sv' + (v === '-' ? ' empty' : ''), style: slotStyle(k) }, x.v, x.more)]; }));
      body.append(el('div', { class: 'scard' },
        el('div', { class: 'shead' }, el('span', { class: 'cat', text: it.cat }), el('span', { class: 'snm', text: rowTitle(r) }),
          el('button', { class: 'info', text: '전체 스펙', onclick: () => { state.selected = it; render(); } })),
        grid, hasBios(specPairs(r, full)) ? el('div', { class: 'hint mt4', text: BIOS_NOTE }) : null));
    });
    body.append(el('div', { class: 'hint', style: 'padding:8px 12px 16px', text: full ? '시트의 모든 스펙 항목입니다. 복사·이미지도 전체 항목으로 만들어집니다.' : '주요 항목만 골라 보여줍니다. 위에서 "전체 항목"을 고르면 시트의 모든 항목을 보여주고, 복사·이미지도 전체 항목으로 만듭니다.' }));
  }
  function specText(rows, full) {
    const t = rows.map(r => [`[${r.cat}] ${rowTitle(r)}`, ...specPairs(r, full).map(([k, v]) => `  ${k}: ${v}`)].join('\n')).join('\n\n');
    return t + (rows.some(r => hasBios(specPairs(r, full))) ? '\n\n' + BIOS_NOTE : '');
  }
  function specHtml(rows, full) {
    const e = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const td = 'style="border:1px solid #999;padding:4px 8px;vertical-align:top;font-size:13px"';
    const th = 'style="border:1px solid #999;padding:4px 8px;background:' + tc('#e2efda') + ';vertical-align:top"';
    return `<table style="border-collapse:collapse"><tr><th ${th}>부품</th><th ${th}>제품명</th><th ${th}>주요 스펙</th></tr>` +
      rows.map(r => `<tr><th ${th}>${e(r.cat)}</th><td ${td}><b>${e(rowTitle(r))}</b></td><td ${td}>${specPairs(r, full).map(([k, v]) => `<span style="color:#57606a">${e(k)}</span> ${e(v)}`).join('<br>')}</td></tr>`).join('') + '</table>' +
      (rows.some(r => hasBios(specPairs(r, full))) ? `<div style="font-size:12px;color:#57606a">${e(BIOS_NOTE)}</div>` : '');
  }
  function specCanvas(rows, full, title) {
    const S = 2, W = 900, pad = 24, colW = (W - pad * 2 - 24) / 2, keyW = 110;
    const font = (w, s) => `${w} ${s * S}px 'Malgun Gothic','Apple SD Gothic Neo','Pretendard',sans-serif`;
    const tmp = document.createElement('canvas').getContext('2d');
    // 12/24: 단어 단위 줄바꿈(word-break: keep-all처럼). 한 단어가 한 줄보다 길 때만 글자 단위로 끊음
    const wrap = (t, width, size, w = '') => {
      tmp.font = font(w, size); const fits = x => tmp.measureText(x).width / S <= width; const out = []; let line = '';
      for (const word of String(t).split(' ')) {
        const tryL = line ? line + ' ' + word : word;
        if (fits(tryL)) { line = tryL; continue; }
        if (line) out.push(line);
        line = '';
        for (const ch of word) { if (!fits(line + ch) && line) { out.push(line); line = ch; } else line += ch; }
      }
      if (line) out.push(line); return out.length ? out : [''];
    };
    // 부품마다: 제목 + 2단 칸(항목: 값)
    const cards = rows.map(r => {
      const title = wrap(rowTitle(r), W - pad * 2 - 110, 15, 'bold');
      const cells = specPairs(r, full).map(([k, v]) => ({ k: wrap(k, keyW - 6, 12, 'bold'), v: wrap(v, colW - keyW - 8, 12.5), empty: v === '-' }));
      // 시트 순서대로 읽히게: 왼쪽 칸을 위→아래로 먼저 채우고, 나머지를 오른쪽 칸에
      const hh = c => Math.max(c.v.length, c.k.length) * 18 + 6, half = Math.ceil(cells.length / 2);
      const cols = [cells.slice(0, half), cells.slice(half)];
      const colH = Math.max(...cols.map(cl => cl.reduce((a, c) => a + hh(c), 0)));
      return { r, title, cols, hh, h: 16 + title.length * 22 + 6 + colH + 14 };
    });
    const H = 56 + 16 + cards.reduce((s, c) => s + c.h + 10, 0) + 34;
    const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
    const g = c.getContext('2d');
    const T = (txt, x, y, o = {}) => { g.font = font(o.w || '', o.s || 13); g.fillStyle = o.c || '#1f2328'; g.textAlign = o.a || 'left'; g.fillText(txt, x * S, y * S); };
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = tc('#375623'); g.fillRect(0, 0, c.width, 56 * S);
    T(title || (full ? '견적 상세 스펙 (전체 항목)' : '견적 상세 스펙'), pad, 36, { w: 'bold', s: 20, c: '#fff' });
    T('완본체 부품리스트&계산기', W - pad, 35, { s: 12, c: tc('#dfe9d6'), a: 'right' });
    let y = 56 + 16;
    for (const cd of cards) {
      g.fillStyle = '#f6f8fa'; g.fillRect(pad * S, y * S, (W - pad * 2) * S, cd.h * S);
      g.fillStyle = tc('#375623'); g.fillRect(pad * S, y * S, 4 * S, cd.h * S);
      T(cd.r.cat, pad + 14, y + 26, { w: 'bold', s: 13, c: tc('#375623') });
      cd.title.forEach((l, i) => T(l, pad + 110, y + 26 + i * 22, { w: 'bold', s: 15 }));
      let yy = y + 16 + cd.title.length * 22 + 10;
      cd.cols.forEach((cl, j) => {
        const x = pad + 14 + j * (colW + 12); let cy = yy;
        for (const cell of cl) {
          cell.k.forEach((l, k) => T(l, x, cy + 12 + k * 18, { s: 12, c: '#57606a', w: 'bold' }));
          cell.v.forEach((l, k) => T(l, x + keyW, cy + 12 + k * 18, cell.empty ? { s: 12.5, c: '#b0b7bf' } : { s: 12.5 }));   // 빈 값은 흐리게
          cy += cd.hh(cell);
        }
      });
      y += cd.h + 10;
    }
    T(`다나와 가격 갱신 ${(db.rules.priceDate || '').replace(/^.*?:\s*/, '')} · 데이터 ${(db.rules.version || '').replace(/^.*?:\s*/, '')}` + (rows.some(r => hasBios(specPairs(r, full))) ? ' · ' + BIOS_NOTE : ''), pad, y + 18, { s: 11.5, c: '#8b949e' });
    return c;
  }

  // ----- 품절(판매 정보 없음) 부품의 대체 후보 -----
  const spec = (it, h) => ((it.specs.find(([k]) => k === h) || [])[1] || '');
  const isWhite = s => /화이트|white/i.test(s);
  const priced = it => it.prices.filter(p => p.price != null);
  const cheapest = it => { const ps = priced(it); return ps.length ? ps.reduce((a, b) => (a.price <= b.price ? a : b)) : null; };
  function alternatives(row) {
    const it = byKey.get(row.key); if (!it) return [];
    const out = [];
    const add = (label, apply, price) => { if (out.length < 4 && price != null) out.push({ label, apply, price }); };
    // 같은 제품의 판매 중인 다른 옵션
    if (it.cat !== 'SSD') priced(it).filter(p => p.opt !== row.opt).sort((a, b) => a.price - b.price).slice(0, 2)
      .forEach(p => add(`같은 제품 ${optText(it, p.opt) || '기본'}`, r => { r.opt = p.opt; }, it.cat === 'RAM' ? p.price * (row.count || 1) : p.price));
    if (it.cat === 'RAM') {
      const p = it.prices.find(x => x.opt === row.opt);
      if (p && p.sameSpec != null && row.ramMode !== 'same') add('동일스펙 최저가로 계산', r => { r.ramMode = 'same'; }, p.sameSpec * (row.count || 1));
    }
    if (it.cat === 'SSD') {
      it.base && db.items.filter(x => x.cat === 'SSD' && x.base === it.base && x !== it && cheapest(x))
        .forEach(x => add(`같은 제품 ${spec(x, '용량')}`, r => { r.key = keyOf(x); r.opt = defaultOpt(x); }, cheapest(x).price));
      const cls = spec(it, '분류'), cap = spec(it, '용량'), ctl = spec(it, '컨트롤러');
      db.items.filter(x => x.cat === 'SSD' && x !== it && x.base !== it.base && spec(x, '분류') === cls && spec(x, '용량') === cap && cheapest(x))
        .map(x => ({ x, s: (spec(x, '컨트롤러') === ctl ? 0 : 1e9) + cheapest(x).price }))
        .sort((a, b) => a.s - b.s).slice(0, 2)
        .forEach(({ x }) => add(`비슷한 스펙: ${x.name}` + (spec(x, '컨트롤러') === ctl ? ' (같은 컨트롤러)' : ''), r => { r.key = keyOf(x); r.opt = defaultOpt(x); if (!r.cands.includes(keyOf(x))) r.cands.push(keyOf(x)); }, cheapest(x).price));
    }
    if (it.cat === '그래픽카드') {
      const chip = spec(it, '칩셋'), tier = spec(it, '상·중·하급기 여부'), white = isWhite(it.name);
      const model = (it.name.match(/(RTX|GTX|RX|ARC)\s?[A-Z]?\d{3,4}\s?(XTX|XT|Ti|SUPER|GRE)?/i) || [])[0] || '';
      db.items.filter(x => x.cat === '그래픽카드' && x !== it && cheapest(x) && isWhite(x.name) === white &&
          ((chip && spec(x, '칩셋') === chip) || (model && x.name.toUpperCase().includes(model.toUpperCase()))))
        .map(x => ({ x, s: (tier && spec(x, '상·중·하급기 여부') === tier ? 0 : 1e9) + cheapest(x).price }))
        .sort((a, b) => a.s - b.s).slice(0, 3)
        .forEach(({ x }) => add(`같은 칩셋${tier && spec(x, '상·중·하급기 여부') === tier ? '·같은 급' : ''}: ${x.name}`, r => { r.key = keyOf(x); r.opt = defaultOpt(x); if (!r.cands.includes(keyOf(x))) r.cands.push(keyOf(x)); }, cheapest(x).price));
    }
    return out;
  }

  // ----- 패널 열기/닫기, 단축키 -----
  // 화면 버튼은 기본으로 켬 (설정은 패널의 '설정'에서. Tampermonkey 메뉴는 있으면 덤으로)
  const HAS_MENU = typeof GM_registerMenuCommand === 'function';
  const fabDefault = () => true;
  // 화면 버튼을 숨겨도 되는 환경: 메뉴가 있고 휴대폰이 아님 (숨기면 단축키·메뉴로만 열 수 있음)
  const canHideFab = () => HAS_MENU && !(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  let fabTemp = false, fabTempT = 0;   // 캡처할 때 잠깐 숨기기 (저장 안 함)
  // 화면 버튼 꾸미기 (설정): 문구·색상·크기·투명도. 저장값 { text, color, size: 's'|'m'|'l', alpha: 40~100 }
  const FAB_SIZES = { s: [34, 11, 11], m: [44, 13, 16], l: [52, 15, 20] };   // 높이, 글자, 좌우 여백(px)
  function fabStyle() { const v = GM_getValue(FABSTYLE_KEY, null); return v && typeof v === 'object' ? v : {}; }
  function styleFab() {
    const st = fabStyle(), z = FAB_SIZES[st.size] || null;
    fab.textContent = String(st.text || '').trim() || '완본체 계산기';
    fab.style.background = /^#[0-9a-f]{6}$/i.test(st.color || '') ? st.color : '';
    if (fab.style.background) { const c = st.color.slice(1), y = (parseInt(c.slice(0, 2), 16) * 299 + parseInt(c.slice(2, 4), 16) * 587 + parseInt(c.slice(4, 6), 16) * 114) / 1000; fab.style.color = y > 160 ? '#1f2328' : '#fff'; }
    else fab.style.color = '';
    fab.style.height = z ? z[0] + 'px' : ''; fab.style.fontSize = z ? z[1] + 'px' : ''; fab.style.padding = z ? `0 ${z[2]}px` : '';
    fab.style.opacity = st.alpha && st.alpha < 100 ? String(Math.max(40, st.alpha) / 100) : '';
  }
  const applyFab = () => { styleFab(); fab.hidden = !panel.hidden || fabTemp || !GM_getValue(FAB_KEY, fabDefault()) || pageOff(); if (!fab.hidden && typeof placeFab === 'function') placeFab(); };
  function openPanel() { panel.hidden = false; applyFab(); if (!state.loading) loadData(false); else render(); }
  // 1.1.31: ESC로 '담기' 메뉴·창(설정·패치노트·공유·오류 제보 등) 닫기
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || panel.hidden) return;
    const qm = root.querySelector('.qmenu');
    if (qm) { qm.remove(); e.preventDefault(); return; }
    const ms = root.querySelectorAll('.notes-modal'), m = ms[ms.length - 1];
    if (m) { const x = m.querySelector('.notes-hd .x'); if (x) x.click(); else m.remove(); e.preventDefault(); e.stopPropagation(); }
  }, true);
  function closePanel() { if (__pccSiteRun) return; panel.hidden = true; applyFab(); }   // 1.1.31: 웹 버전은 닫으면 빈 페이지만 남으므로 닫지 않음 (단축키 포함)
  const togglePanel = () => (panel.hidden ? openPanel() : closePanel());
  // 버튼 드래그로 위치 옮기기 (위치 기억)
  const FABPOS_KEY = 'pcc_fab_pos';
  // 위치는 가까운 모서리 기준 px로 기억하고, 세로로 긴 화면(폰·폴더블 커버)과 넓은 화면(폴더블 내부·태블릿·PC)을 따로 저장
  // 저장 형식: { tall: 위치, wide: 위치 }, 위치 = { h: 'l'|'r', dx, v: 't'|'b', dy }. 예전 형식 { x, y }(비율)은 처음 읽을 때 옮김
  const fabShape = () => (window.innerHeight > window.innerWidth * 1.2 ? 'tall' : 'wide');
  const toAnchor = (left, top) => {
    const W = window.innerWidth, H = window.innerHeight, w = fab.offsetWidth, h = fab.offsetHeight;
    const r = W - left - w, b = H - top - h;
    return { h: left <= r ? 'l' : 'r', dx: Math.max(0, Math.round(Math.min(left, r))), v: top <= b ? 't' : 'b', dy: Math.max(0, Math.round(Math.min(top, b))) };
  };
  const readFabPos = () => {
    let pos = GM_getValue(FABPOS_KEY, null);
    if (pos && typeof pos.x === 'number') {   // 예전 형식 → 지금 화면 모양의 위치로 옮김
      pos = { [fabShape()]: toAnchor(pos.x * window.innerWidth, pos.y * window.innerHeight) };
      GM_setValue(FABPOS_KEY, pos);
    }
    return pos;
  };
  const placeFab = () => {
    const pos = readFabPos();
    const a = pos && (pos[fabShape()] || pos.tall || pos.wide);   // 이 화면 모양 위치가 없으면 다른 쪽 위치를 모서리 기준으로 그대로 씀
    if (!a) { Object.assign(fab.style, { left: '', top: '', right: '20px', bottom: '20px' }); return; }
    const W = window.innerWidth, H = window.innerHeight, w = fab.offsetWidth, h = fab.offsetHeight;
    const x = Math.min(Math.max(0, a.h === 'l' ? a.dx : W - w - a.dx), W - w - 4);
    const y = Math.min(Math.max(0, a.v === 't' ? a.dy : H - h - a.dy), H - h - 4);
    Object.assign(fab.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
  };
  let drag = null;
  // 잠깐 숨기기: on=true면 숨김(sec초 뒤 자동으로 다시 보임, 0이면 다시 누를 때까지)
  const tempHideFab = (on, sec) => {
    clearTimeout(fabTempT); fabTemp = on; applyFab();
    if (on && sec) fabTempT = setTimeout(() => { fabTemp = false; applyFab(); }, sec * 1000);
  };
  let pressT = 0;
  fab.addEventListener('pointerdown', e => {
    const b = fab.getBoundingClientRect(); drag = { dx: e.clientX - b.left, dy: e.clientY - b.top, sx: e.clientX, sy: e.clientY, moved: false }; fab.setPointerCapture(e.pointerId);
    clearTimeout(pressT);
    pressT = setTimeout(() => { if (drag && !drag.moved) { drag = null; fab.style.cursor = ''; tempHideFab(true, 15); showToast('화면 버튼을 15초 동안 숨깁니다. 지금 캡처하세요.', 2500); } }, 700);   // 길게 누르면 15초 숨김
  });
  fab.addEventListener('contextmenu', e => e.preventDefault());
  fab.addEventListener('pointermove', e => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 5) return;
    drag.moved = true; clearTimeout(pressT);
    const x = Math.min(Math.max(0, e.clientX - drag.dx), window.innerWidth - fab.offsetWidth);
    const y = Math.min(Math.max(0, e.clientY - drag.dy), window.innerHeight - fab.offsetHeight);
    Object.assign(fab.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto', cursor: 'grabbing' });
  });
  fab.addEventListener('pointerup', e => {
    clearTimeout(pressT);
    if (!drag) return;
    const moved = drag.moved; drag = null; fab.style.cursor = '';
    if (moved) { const b = fab.getBoundingClientRect(); GM_setValue(FABPOS_KEY, { ...(readFabPos() || {}), [fabShape()]: toAnchor(b.left, b.top) }); }
    else openPanel();
  });
  window.addEventListener('resize', placeFab);

  const DEFAULT_SHORTCUT = { ctrl: false, alt: true, shift: true, meta: false, code: 'KeyP' };
  const getShortcut = () => GM_getValue(KEY_KEY, DEFAULT_SHORTCUT);
  const comboText = s => [s.ctrl && 'Ctrl', s.alt && 'Alt', s.shift && 'Shift', s.meta && 'Meta', s.code.replace(/^Key/, '').replace(/^Digit/, '')].filter(Boolean).join(' + ');
  const isTouch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const toast = root.appendChild(document.createElement('div'));
  toast.style.cssText = 'position:fixed;left:50%;top:24px;transform:translateX(-50%);z-index:2147483647;background:#1f2328;color:#fff;padding:12px 16px;border-radius:8px;font-size:14px;box-shadow:0 4px 14px rgba(0,0,0,.3);display:none;font-family:sans-serif';
  const showToast = (msg, ms) => { toast.textContent = msg; toast.style.display = 'block'; toast.style.border = isDark() ? '1px solid #57606a' : ''; clearTimeout(showToast.t); if (ms) showToast.t = setTimeout(() => { toast.style.display = 'none'; }, ms); };
  let capturing = false;
  window.addEventListener('keydown', e => {
    if (capturing) {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.code === 'Escape') { capturing = false; showToast('단축키 변경을 취소했습니다.', 1500); return; }
      if (!e.ctrlKey && !e.altKey && !e.metaKey) { showToast('Ctrl 또는 Alt를 함께 눌러 주세요. (취소: Esc)'); return; }
      const s = { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, code: e.code };
      GM_setValue(KEY_KEY, s); capturing = false; showToast('단축키를 ' + comboText(s) + ' 로 바꿨습니다.', 2500);
      return;
    }
    const s = getShortcut();
    if (e.code === s.code && e.ctrlKey === s.ctrl && e.altKey === s.alt && e.shiftKey === s.shift && e.metaKey === s.meta) {
      e.preventDefault(); e.stopPropagation(); togglePanel();
    }
    if (e.code === 'KeyH' && e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey) {   // Alt+Shift+H: 화면 버튼 잠깐 숨기기/다시 보이기
      e.preventDefault(); e.stopPropagation();
      tempHideFab(!fabTemp, 0); showToast(fabTemp ? '화면 버튼을 숨겼습니다. 다시 보이려면 Alt+Shift+H' : '화면 버튼을 다시 보입니다.', 1800);
    }
  }, true);
  ['keydown', 'keyup', 'keypress'].forEach(ev => panel.addEventListener(ev, e => e.stopPropagation()));
  // 사이트의 단축키(예: T·X 키로 새로고침·이동)가 패널 입력칸 글자를 가로채지 않게:
  //   창(window) 단계에서 먼저 받아, 패널 안 입력칸에서 친 키는 사이트로 넘기지 않음 (Shadow DOM이라 사이트는 입력 중인 줄 모름)
  const editable = n => n && (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT' || n.isContentEditable);
  ['keydown', 'keyup', 'keypress'].forEach(ev => {
    const guard = e => {
      if (capturing) return;
      const path = e.composedPath ? e.composedPath() : [];
      if (!path.includes(host)) return;
      // 글자·숫자 키만 막음 (Enter·Esc·방향키·스페이스는 패널 기능이 쓰므로 그대로, 글자 입력 자체는 막지 않음)
      if (editable(path[0]) && e.key && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) e.stopImmediatePropagation();
    };
    window.addEventListener(ev, guard, true); document.addEventListener(ev, guard, true);
  });

  root.addEventListener('click', e => {
    const t = e.target.closest('[data-act],[data-mode],[data-cat],[data-idx]');
    if (!t) return;
    if (t.dataset.act === 'close') closePanel();
    else if (t.dataset.act === 'refresh') { if (!state.loading) loadData(true); }
    else if (t.dataset.act === 'notes') showNotes(false);
    else if (t.dataset.act === 'settings') openSettings();
    else if (t.dataset.act === 'sheet') window.open('https://docs.google.com/spreadsheets/d/' + PCC.SHEET_ID + '/copy', '_blank', 'noopener');   // 사본 만들기 화면으로 (편집 권한 요청 방지)
    else if (t.dataset.act === 'back') { state.selected = null; render(); }
    else if (t.dataset.mode) { if (state.cmpMode && t.dataset.mode !== 'search') exitCmpMode(); if (state.pwMode && t.dataset.mode !== 'search') exitPwMode(); if (t.dataset.mode !== state.mode) panel.scrollTop = 0; state.mode = t.dataset.mode; state.selected = null; state.specView = false; state.buildSide = null; render(); }
    else if (t.dataset.cat) {
      const moved = state.cat !== t.dataset.cat, from = state.cat;
      if (moved) { qGone = null; state.filters = []; state.fEdit = null; state.fPop = false; }
      state.cat = t.dataset.cat; state.selected = null; render();
      // 12/27: 바꾼 분류에 결과가 없으면(CPU에서 9800x3d → 메인보드) 검색어를 비워 그 분류 목록을 바로 보여 줌. 결과가 있으면(asus) 그대로
      if (moved && noHit && state.cat !== '전체') { qGone = { q: state.query.trim(), from, cat: state.cat, m: qMode() }; state.query = ''; render(); }
    }
    else if (t.dataset.idx !== undefined) {
      const it = currentResults[Number(t.dataset.idx)];
      if (isWide() && state.mode === 'search') { state.side = it; renderSide(); }   // 1.1.31: 웹 넓은 화면은 오른쪽 칸에 상세
      else { state.selected = it; render(); }
    }
  });

  // ----- 그리기 -----
  let currentResults = [];
  // 공지 띠: ① 시트 '데이터 패치노트'의 분류 '공지' 줄 ② 다나와 가격이 24시간 넘게 갱신 안 됨(자동). 각자 ×로 닫으면 내용이 바뀔 때까지 숨김
  const NOTICE_HIDE_KEY = 'pcc_notice_hidden_v1';
  function renderNotice() {
    const items = [];
    if (db) {
      (db.notice || []).forEach(n => items.push({ id: 'n:' + n.text, kind: 'info', text: n.text, date: n.date }));
      const m = String(db.rules.priceDate || '').match(/(\d{4})년\s*(\d+)월\s*(\d+)일\s*(?:(\d{1,2}):(\d{2}))?/);
      // 새 데이터를 받는 중이면(저장된 옛 데이터로 먼저 띄운 상태) 판단 보류 → 받기가 끝난 뒤 최신 갱신 시각으로 판단
      // 다시 받기를 기다리는 동안(retrying)도 보류 → 받기에 성공하면 새 데이터 기준, 끝내 실패하면 그때 표시
      if (m && !state.fetching && !state.retrying) {
        const t = new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)), h = Math.floor((Date.now() - t) / 3600000);
        if (h >= 24) items.push({ id: 'p:' + m[0], kind: 'warn', text: `다나와 가격이 ${h >= 48 ? Math.floor(h / 24) + '일' : h + '시간'}째 갱신되지 않았습니다 (마지막: ${+m[2]}/${+m[3]}${m[4] ? ' ' + m[4] + ':' + m[5] : ''}). 지금 가격과 다를 수 있습니다.` });
      }
    }
    const cur = curScriptVer();
    if (state.latestScript && cur && verCmp(state.latestScript, cur) > 0)
      items.unshift(__pccSiteRun ? { id: 'w:' + state.latestScript, kind: 'info', ic: '안내', text: `새 버전(${state.latestScript})이 나왔습니다. 새로고침하면 바로 적용되고, 담아 둔 견적은 그대로 남습니다.`, act: [() => location.reload(), '새로고침'] } : { id: 'u:' + state.latestScript, kind: 'warn', text: `새 스크립트 버전 ${state.latestScript}이(가) 있습니다 (지금 ${cur}). 고친 문제가 계속 보이면 업데이트해 주세요.`, link: [UPDATE_URL, '업데이트'] });
    const hidden = GM_getValue(NOTICE_HIDE_KEY, []) || [];
    const show = items.filter(x => !hidden.includes(x.id));
    noticeBox.replaceChildren(...show.map(x => el('div', { class: 'nt nt-' + x.kind },
      el('span', { class: 'nt-ic', text: x.ic || (x.kind === 'warn' ? '!' : '공지') }),
      el('span', { class: 'nt-tx', text: x.text + (x.date ? ` (${x.date})` : '') }),
      x.link ? el('button', { class: 'btn sm', text: x.link[1], style: 'margin-left:6px;flex:none', onclick: () => window.open(x.link[0], '_blank', 'noopener') }) : null,
      x.act ? el('button', { class: 'btn sm', text: x.act[1], style: 'margin-left:6px;flex:none', onclick: x.act[0] }) : null,
      el('button', { class: 'nt-x', text: '×', title: '닫기 (내용이 바뀌면 다시 표시)', onclick: () => { GM_setValue(NOTICE_HIDE_KEY, [...hidden.filter(id => items.some(y => y.id === id)), x.id].slice(-20)); renderNotice(); } }))));
  }

  // 쿨러 동봉 메인보드: 보드를 담으면 동봉 쿨러를 자동으로 같이 담고, 보드를 빼면 같이 뺌
  function syncBundles() {
    if (!db) return;
    const boards = new Set(build.rows.flatMap(r => (byKey.get(r.key) || {}).bundleKeys || []));   // 담은 본 부품(메인보드·케이스)의 동봉 부품
    let ch = false;
    build.rows = build.rows.filter(r => { const it = byKey.get(r.key); const keep = !(it && it.bundleOf && r.auto && !boards.has(r.key)); if (!keep) ch = true; return keep; });
    for (const k of boards) if (!build.rows.some(r => r.key === k) && byKey.get(k)) { const row = makeRow(byKey.get(k)); row.auto = true; build.rows.push(row); ch = true; }
    if (ch) { build.rows.sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat)); saveBuild(); }
  }
  // 12/24: 좁은 폰에서 머리말이 탭 줄만 남기고 올라가도록, 탭 줄 위까지의 높이를 CSS 변수로
  const setHdTabs = () => { const hd = root.querySelector('header'), tb = hd && hd.querySelector('.tabs'); if (tb) panel.style.setProperty('--hdtabs', Math.max(0, Math.round(tb.getBoundingClientRect().top - hd.getBoundingClientRect().top)) + 'px'), panel.style.setProperty('--tabh', Math.round(hd.getBoundingClientRect().bottom - tb.getBoundingClientRect().top) + 'px');
    const bd = panel.querySelector('.body'); if (bd && bd.clientHeight) panel.style.setProperty('--bodyh', bd.clientHeight + 'px'); };   // 12/24: 2단 오른쪽 칸 높이용
  // 12/25: 비교표가 가로로 다 들어가면 표 안쪽 스크롤을 없애고 본문 스크롤 하나로 (머리줄은 본문 위쪽에 고정)
  const fitCmp = () => { const own = /auto|scroll/.test(getComputedStyle(body).overflowY) || (panel.classList.contains('web') && window.innerHeight <= 520 && /auto|scroll/.test(getComputedStyle(panel).overflowY));   // 12/26: 휴대폰 가로는 패널 전체가 스크롤
    root.querySelectorAll('.cmpwrap').forEach(w => { w.classList.remove('fit'); if (own && w.scrollWidth <= w.clientWidth + 1) w.classList.add('fit'); });
    // 견적 이름 옆 ◀ ▶: 가장 긴 이름도 한 줄에 버튼과 같이 들어가면 한 줄, 하나라도 안 들어가면 모두 이름 아랫줄로 (이름은 최대 60자)
    root.querySelectorAll('table.estcmp').forEach(t => {
      t.classList.add('one');
      if (![...t.querySelectorAll('.enm')].every(n => { const c = n.parentNode, b = c.querySelector('.mvb'); return n.scrollWidth <= n.clientWidth + 1 && (!b || n.offsetLeft + n.offsetWidth + 6 <= c.clientWidth - 8 - b.offsetWidth); })) t.classList.remove('one');
    }); };
  window.addEventListener('resize', () => { setHdTabs(); fitCmp(); });
  // 12/25: 상세 화면(좁은 화면)은 맨 위부터 보이고, 돌아오면 목록에서 보던 자리로
  let detSel = null, detFrom = null;
  function render() {
    const sel = db && state.selected ? keyOf(state.selected) : null, was = detSel;
    if (sel && !was) detFrom = { mode: state.mode, y: [panel.scrollTop, body.scrollTop] };
    detSel = sel;
    render0(); fitCmp();
    if (sel && sel !== was) panel.scrollTop = body.scrollTop = 0;
    else if (!sel && was && detFrom) { if (detFrom.mode === state.mode) [panel.scrollTop, body.scrollTop] = detFrom.y; detFrom = null; }
  }
  function render0() {
    if (db && build.rows) build.rows = gpuFirst(build.rows);
    setTimeout(setHdTabs, 0);
    syncBundles();
    if (state.cmpMode && state.mode !== 'search') { const sel = state.selected; exitCmpMode(); state.selected = sel; }
    if (state.pwMode && state.mode !== 'search') { const sel = state.selected; exitPwMode(); state.selected = sel; }   // 다른 길로 탭을 떠나도 추가 모드는 풀림
    root.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === state.mode));
    const scriptVer = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) ? `스크립트 v${GM_info.script.version}` : '';
    // 위쪽 정보: 항목마다 줄바꿈 없이, 줄은 항목 사이에서만 넘어감 (1줄: 스크립트·데이터 버전, 2줄: 다나와 갱신·불러온 시각)
    const mi = t => el('span', { class: 'mi', text: t });
    if (db) {
      const when = new Date(db.loadedAt), pad = n => String(n).padStart(2, '0');
      const pd = String(db.rules.priceDate || '').replace(/^.*?:\s*/, ''), m = pd.match(/(\d{4})년\s*(\d+)월\s*(\d+)일\s*(\d{1,2}:\d{2})?/);
      const price = m ? `다나와 갱신 ${m[2]}/${m[3]}${m[4] ? ' ' + m[4] : ''}` : (pd ? '다나와 갱신 ' + pd : '');
      const loaded = `불러온 시각 ${when.getMonth() + 1}/${when.getDate()} ${pad(when.getHours())}:${pad(when.getMinutes())}`;
      // 1.1.30: 한 줄로 (불러온 시각은 마우스를 올리면)
      meta.replaceChildren(el('div', { class: 'mrow', title: loaded }, [scriptVer.replace('스크립트 ', ''), `데이터 ${(db.rules.version || '버전 정보 없음').replace(/^.*?:\s*/, '')}`, price, state.progress].filter(Boolean).map(mi)));
    } else meta.replaceChildren(scriptVer ? el('div', { class: 'mrow' }, mi(scriptVer)) : '');
    renderNotice();
    if (controls.parentNode !== panel) panel.insertBefore(controls, body);   // 1.1.31: 웹 2단 화면에서 왼쪽 칸으로 옮겼던 입력 영역을 제자리로
    body.classList.remove('splitbody');
    panel.dataset.view = state.selected ? 'detail' : state.mode;   // 1.1.33: data-mode로 두면 패널 안 아무 곳이나 눌러도 탭 버튼으로 잡혀 다시 그려짐(입력칸 포커스 사라짐) → data-view
    body.replaceChildren();
    renderSide();
    panel.classList.toggle('wide', ((state.mode === 'saved' && !!state.compare) || (state.mode === 'parts' && loadPartCmp().length > 1)) && !state.selected);
    if (state.error) body.append(el('div', { class: 'msg err', text: state.error }));
    if (state.loading) { controls.replaceChildren(); body.append(el('div', { class: 'msg', text: state.progress || '데이터를 불러오는 중입니다…' })); return; }
    if (!db) { controls.replaceChildren(); return; }
    if (state.mode !== 'search' || state.selected) searchShown = false;   // 1.2.0: 검색 탭을 떠나면 다음에 들어올 때 다시 커서
    if (state.selected) { controls.replaceChildren(); const det = renderDetail(state.selected); body.append(state.mode === 'build' && build.rows.some(r => r.key === keyOf(state.selected)) ? noAddBtn(det) : det); return; }
    if (state.mode === 'build') { if (state.specView) renderBuildSpecs(); else { renderBuild(); splitBuild(); } }
    else if (state.mode === 'power') { renderPowerTab(); splitPower(); }
    else if (state.mode === 'saved') renderSaved(); else if (state.mode === 'parts') renderParts(); else renderSearch();
  }

  // 1.1.31: 웹 버전 넓은 화면(1080px~) — 계산기 탭을 좌우 2단으로
  //   왼쪽: 입력 영역 + 담은 부품(찾지 못함 포함) / 오른쪽(고정): 점수·파워·호환성·합계·내보내기
  const WIDE_MQ = (__pccSiteRun || panel.classList.contains('split2')) && window.matchMedia ? window.matchMedia('(min-width: 850px)') : null;   // 1.3.0.4: 스크립트 터치 전체화면(split2)도
  if (WIDE_MQ) { const f = () => { if (!panel.hidden) render(); }; WIDE_MQ.addEventListener ? WIDE_MQ.addEventListener('change', f) : WIDE_MQ.addListener(f); }
  const isWide = () => !!(WIDE_MQ && WIDE_MQ.matches);
  { const t = el('div', { style: 'position:absolute;visibility:hidden;width:60px;height:40px;overflow-y:scroll;scrollbar-width:thin' }); root.append(t); setTimeout(() => { panel.style.setProperty('--sbw', (t.offsetWidth - t.clientWidth) + 'px'); t.remove(); }, 0); }
  // 부품 검색 탭: 오른쪽 고정 칸에 고른 부품 상세 (목록은 그대로 두고 오른쪽만 바꿈)
  let side = null;
  // 오른쪽 칸의 위쪽 위치: 보통은 머리말 아래 16px, 낮은 창(휴대폰 가로)은 지금 보이는 머리말(내리면 탭 줄만 남음) 바로 아래
  function placeSide() {
    if (!side || side.hidden) return;
    const hd = root.querySelector('header'), low = window.innerHeight <= 520;
    side.style.top = (low && hd ? Math.max(0, Math.round(hd.getBoundingClientRect().bottom)) + 8 : (hd ? hd.offsetHeight : 60) + 16) + 'px';
  }
  panel.addEventListener('scroll', placeSide, { passive: true });
  window.addEventListener('resize', placeSide);
  function renderSide() {
    const on = isWide() && state.mode === 'search' && !state.selected && !!db && !state.loading;
    panel.classList.toggle('sideon', on);
    if (!on) { if (side) side.hidden = true; return; }
    if (!side) { side = el('aside', { class: 'side' }); panel.append(side); }
    side.hidden = false; placeSide();
    const it = state.side && byKey.get(keyOf(state.side));
    // 1.2.2: 오른쪽 상세 맨 위 '× 닫기' (계산기 탭의 '× 닫고 점수 보기'와 같은 자리)
    const sideDet = it ? renderDetail(it) : null;
    if (sideDet) sideDet.querySelectorAll('[data-act="back"]').forEach(b => { b.removeAttribute('data-act'); b.className = 'btn ghost xs sclose'; b.textContent = '× 닫기'; b.onclick = e => { e.stopPropagation(); state.side = null; renderSide(); }; });
    side.replaceChildren(sideDet ? sideDet : el('div', { class: 'msg', text: '왼쪽 목록에서 부품을 누르면 상세 스펙·가감점·이슈가 여기에 나옵니다. 목록의 "담기 ▾"로 바로 담을 수도 있습니다.' }));
    side.scrollTop = 0;
    markSideCur();
  }
  function markSideCur() {
    const k = state.side ? keyOf(state.side) : '';
    root.querySelectorAll('.item[data-idx]').forEach(n => { const x = currentResults[Number(n.dataset.idx)]; n.classList.toggle('cur', !!k && !!x && keyOf(x) === k); });
  }
  // 파워 계산 탭: 왼쪽 부품 바로 담기·추가 옵션 / 오른쪽(고정) 예상 소비 전력·용량 카드
  function splitPower() {
    if (!isWide()) return;
    const box = body.querySelector('.sum.power'), po = box && box.querySelector(':scope > .popts');
    if (!po) return;
    const kids = [...box.children], i = kids.indexOf(po);
    const optBox = el('div', { class: 'sum power' }, el('div', { class: 'sec', text: '추가 팬·HDD·전력 옵션' }), ...kids.slice(i));
    body.classList.add('splitbody');
    body.replaceChildren(el('div', { class: 'layout-split' }, el('div', { class: 'lcol' }, controls, optBox), el('div', { class: 'rcol' }, box)));
  }
  // 1.2.2: 계산기에 이미 담긴 부품의 상세에서는 '견적에 담기' 버튼을 뺌
  function noAddBtn(det) { det.querySelectorAll('.dmain button').forEach(b => { if (b.textContent === '견적에 담기') b.remove(); }); return det; }
  // 빈 견적의 오른쪽 칸: 카드 자리는 그대로 두고 값만 '–'·'대기 중'
  function waitCards() {
    const tile = l => el('div', { class: 'stile' }, el('div', { class: 'sl', text: l }), el('div', { class: 'sv' }, el('b', { class: 'wv', text: '–' }), el('span', { text: ' / 10' })));
    const ln = (k, big) => el('div', { class: 'line' + (big ? ' big' : '') }, el('span', { text: k }), el('span', { class: 'wv', text: '–' }));
    return [
      el('div', { class: 'sum scores waitc' }, el('div', { class: 'sgrid2' }, tile(avgMode() ? '게임 성능' : '평균 성능'), tile('평균 추천')), el('div', { class: 'verdict hold' }, el('div', { class: 'vt' }, el('b', { text: '대기 중' })), el('div', { class: 'vtx', text: '부품을 담으면 판정합니다.' }))),
      el('div', { class: 'sum pline1 waitc' }, el('span', { class: 'pl' }, el('b', { class: 'plt', text: '파워 계산' }), el('span', { class: 'plv hint' }, '대기 중'))),
      el('div', { class: 'sum compat waitc' }, el('div', { class: 'sec', text: '호환성 검사' }), el('div', { class: 'hint', text: '대기 중' })),
      el('div', { class: 'sum totals waitc' }, ln('부품 합계'), ln('조립비'), ln('총합', true)),
      el('div', { class: 'sum waitc' }, el('div', { class: 'sec mt4', text: '내보내기' }), el('div', { class: 'hint', text: '대기 중' }))];
  }
  function splitBuild() {
    if (!isWide()) return;
    const kids = [...body.children], left = kids.filter(n => n.classList.contains('part') || n.classList.contains('miss') || n.classList.contains('lackcats') || n.classList.contains('err') || (!build.rows.length && !n.classList.contains('waitc')));
    let right = kids.filter(n => !left.includes(n));
    // 1.2.2: 상세를 누른 부품이 있으면 오른쪽 칸을 그 부품 상세로 바꿈 (× 닫으면 점수·합계로 돌아감)
    const sideIt = state.buildSide && build.rows.some(r => r.key === state.buildSide) && byKey.get(state.buildSide);
    if (state.buildSide && !sideIt) state.buildSide = null;
    if (sideIt) {
      const close = () => { state.buildSide = null; render(); };
      const det = noAddBtn(renderDetail(sideIt));
      det.querySelectorAll('[data-act="back"]').forEach(b => { b.removeAttribute('data-act'); b.classList.add('sclose'); b.textContent = '× 닫고 점수 보기'; b.onclick = e => { e.stopPropagation(); close(); }; });
      right = [el('div', { class: 'bside' }, det)];
    }
    if (!right.length) return;
    body.classList.add('splitbody');
    body.replaceChildren(el('div', { class: 'layout-split' }, el('div', { class: 'lcol' }, controls, ...left), el('div', { class: 'rcol cards' }, ...right)));   // 1.2.2: 오른쪽 칸은 항목마다 카드로 나눔
  }

  // 검색 화면
  let searchInput, searchShown = false;
  function renderSearch() {
    if (!searchInput) {
      searchInput = el('input', { type: 'search', placeholder: '부품 이름 또는 질문 (예: 7500f)' });
      let timer;
      searchInput.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { qGone = null; state.query = searchInput.value; renderSearchResults(); }, 150); });
    }
    searchInput.value = state.query;
    // 1.1.31: 돋보기 + 입력했을 때만 보이는 지우기(×)
    const clr = el('button', { class: 'sclear', title: '지우기', text: '×', onclick: () => { searchInput.value = ''; state.query = ''; clr.hidden = true; renderSearchResults(); searchInput.focus(); } });
    clr.hidden = !searchInput.value;
    if (!searchInput._clr) { searchInput._clr = true; searchInput.addEventListener('input', () => { const b = root.querySelector('.sclear'); if (b) b.hidden = !searchInput.value; }); }
    const sbox = el('div', { class: 'sbox' }, el('span', { class: 'sicon', text: '⌕' }), searchInput, clr);
    const lockCat = (state.pwMode ? state.pwMode.lock : state.cmpMode && !state.cmpMode.free) && state.cat !== '전체' ? state.cat : null;   // 12/24 비교 추가 모드: 고정된 분류 말고는 잠금
    const chips = el('div', { class: 'chips catgrid' + (lockCat ? ' locked' : '') }, CATS.map(c => lockCat && c !== lockCat
      ? el('button', { class: 'chip lock', disabled: true, title: `${state.pwMode ? '파워 계산' : '비교표'}에 ${lockCat} 담는 중이라 다른 분류는 잠겨 있습니다`, text: c })
      : el('button', { class: 'chip' + (c === state.cat ? ' on' : ''), 'data-cat': c, text: c })));
    // 정렬·가격 조건 (추천 목록)
    //   12/25: 검색어가 없으면 기본이 곧 추천 점수순이라 한 줄로 합침, 검색어가 있으면 '관련순'이 맨 위에 더 있음
    const sortSel = el('select', { class: 'sortsel' }); fillSort(sortSel);
    sortSel.addEventListener('change', () => { state.sort = sortSel.value; renderSearchResults(); });
    // 1.2.2: 가격은 '최소 ~ 최대' 범위 (조건 목록의 '가격'은 뺌)
    //   '150만'·'1500만'처럼 한글 단위도 (Enter·칸 벗어나면 적용, 입력 중 '= …원' 미리 보기)
    //   12/25: 적은 칸만 새로 만들고 목록만 다시 그림 — 필터 줄 전체를 다시 그리면 바로 이어서 누른 다른 가격 칸이 사라져 커서가 풀림
    const priceIn = (key, ph) => {
      const again = () => box.replaceWith(priceIn(key, ph));
      const box = wonInput({ cls: 'maxprice', placeholder: ph, value: state[key] ? Number(state[key]).toLocaleString('ko-KR') : '',
        onCommit: (raw, v) => { state[key] = String(raw).trim() && v ? String(v) : ''; if (box.isConnected) { again(); renderSearchResults(); } else render(); }, onCancel: again });   // 적다가 분류를 바로 누르면 이미 새 칸이 그려진 뒤라 전체를 다시 그림
      return box;
    };
    const midW = isWide() && window.innerWidth < 1080;   // 펼친 폴드처럼 2단인데 폭이 좁은 화면
    const maxIn = el('span', { class: 'prange' }, priceIn('minPrice', midW ? '최소 (원)' : '최소 가격 (원)'), el('span', { class: 'hint', text: '~' }), priceIn('maxPrice', midW ? '최대 (원)' : '최대 가격 (원)'));
    const onlyChk = el('input', { type: 'checkbox' }); onlyChk.checked = state.onlyPriced !== false;
    onlyChk.addEventListener('change', () => { state.onlyPriced = onlyChk.checked; renderSearchResults(); });
    // 1.1.31: 필터는 왼쪽, 정렬은 오른쪽 끝
    const opts = el('div', { class: 'sopts' }, el('div', { class: 'sleft' }, maxIn, el('label', { class: 'hint' }, onlyChk, '판매 중인 제품만')), sortSel);
    controls.replaceChildren(state.pwMode ? pwBar() : state.cmpMode ? cmpBar() : '', sbox, chips, opts, state.cat !== '전체' ? renderFilters() : '');
    renderSearchResults();
    // 1.2.0: 검색창 커서는 탭에 처음 들어올 때만 (분류·필터·정렬을 바꿀 때마다 커서를 주면 휴대폰 키보드가 매번 올라옴), 터치 화면은 처음에도 안 줌
    if (!searchShown) { searchShown = true; let touch = false; try { touch = matchMedia('(pointer: coarse)').matches; } catch (e) { } if (!touch) setTimeout(() => searchInput.focus(), 0); }
  }
  function fillSort(sel) {
    if (!sel) return;
    const q = !!String(state.query || '').trim() && !(DRAM_Q.test(state.query) && ['전체', 'SSD'].includes(state.cat)), cur = state.sort || 'auto', want = q ? 'q' : 'e';
    if (sel.dataset.k !== want) {
      sel.dataset.k = want;
      sel.replaceChildren(...[...(q ? [['auto', '관련순'], ['rec', '추천 점수순']] : [['auto', '추천 점수순']]), ['perf', '성능 점수순'], ['price', '낮은 가격순']].map(([v, t]) => el('option', { value: v, text: t })));
    }
    sel.value = !q && cur === 'rec' ? 'auto' : cur;
  }
  function renderSearchResults() { fillSort(root.querySelector('.sortsel')); renderSearchResults0(); markSideCur(); }
  // 분류를 바꾸면서 검색어를 비웠을 때의 안내: 새로 검색하거나 다른 분류로 가면 사라짐
  let qGone = null;   // { q, from, cat, m }
  const qMode = () => !!state.cmpMode + '/' + !!state.pwMode;
  function goneNote() {
    const g = qGone; if (!g || state.query || state.cat !== g.cat || g.m !== qMode()) return null;
    return el('div', { class: 'msg qgone' }, `${g.cat}에는 '${g.q.length > 30 ? g.q.slice(0, 30) + '…' : g.q}' 검색 결과가 없어 검색어를 지웠습니다. `,
      el('button', { class: 'btn ghost sm', text: `${g.from}에서 다시 보기`, onclick: () => { qGone = null; state.filters = []; state.fEdit = null; state.fPop = false; state.cat = g.from; state.query = g.q; state.selected = null; render(); } }));
  }
  let noHit = false;   // 검색어가 있는데 그 분류에서 하나도 못 찾았는지 (가격 조건으로 숨은 것은 찾은 것으로 봄)
  function renderSearchResults0() {
    noHit = false;
    [...body.children].forEach(n => { if (!n.classList.contains('err')) n.remove(); });
    const cat = state.cat === '전체' ? '' : state.cat, gn = goneNote(); if (gn) body.append(gn);
    let q = state.query.trim().toLowerCase();
    if (!q && cat) { renderRanking(db.items.filter(it => it.cat === cat), cat); return; }
    if (cat && activeFilters().length && !PCC.askSpec(db, state.query, cat)) { renderRanking(PCC.search(db, q, cat), cat); return; }
    if (!q) {
      body.append(el('div', { class: 'msg', text: '위에서 부품 종류를 고르면 추천 점수 순으로 추천 목록을 보여줍니다.\n(정렬·최대 가격은 아래 칸에서)' }));
      body.append(el('div', { class: 'msg pt0', text: `부품 이름을 입력하세요.\n띄어쓰기로 나눈 단어가 모두 들어간 제품을 찾습니다. (총 ${db.items.length.toLocaleString()}개 제품)` }),
        el('div', { class: 'msg pt0', text: '제품 이름 뒤에 궁금한 항목을 붙이면 바로 답합니다.\n예) B850M MAX GAMING 레인 공유 · 7800X3D 소비전력 · PC801 단점 · 5070 Ti 게이밍 트리오 길이' }),
        el('div', { class: 'msg pt0', text: '두 제품을 "랑/와/,"로 이어 "호환"을 붙이면 호환성을 검사합니다.\n예) 9800X3D랑 B850M 박격포 호환 · RTX 5080 NOCTUA, 1stPlayer SP5 들어가?' }));
      return;
    }
    if (renderDramSearch(cat)) return;
    if (renderPlusSearch(cat)) return;
    const ans = PCC.askSpec(db, state.query, cat);
    if (ans) {
      body.append(renderAnswer(ans));
      if (ans.kind === 'compat') return;
      q = (ans.rest || '').toLowerCase();
      if (!q) return;
    }
    if (state.sort && state.sort !== 'auto') { const rs = PCC.search(db, q, cat); noHit = !rs.length && !(ans && ans.part); renderRanking(rs, cat); return; }
    // 12/25: 관련순에서도 가격 범위·'판매 중인 제품만'을 적용하고, 그 때문에 숨은 제품 수를 아래에 알려 줌
    const maxP = Number(String(state.maxPrice || '').replace(/[^\d]/g, '')) || 0, minP = Number(String(state.minPrice || '').replace(/[^\d]/g, '')) || 0;
    const found = PCC.search(db, q, cat), shown = found.filter(it => { const p = minPrice(it); return !(state.onlyPriced !== false && p === null) && !(maxP && (p === null || p > maxP)) && !(minP && (p === null || p < minP)); });
    noHit = !found.length && !(ans && ans.part);
    const hidden = found.length - shown.length, more = hidden ? el('div', { class: 'msg hidmore' }, `가격 조건에 맞지 않거나 판매 중이 아닌 제품 ${hidden.toLocaleString()}개를 숨겼습니다. `,
      el('button', { class: 'btn ghost sm', text: '모두 보기', onclick: () => { state.onlyPriced = false; state.minPrice = ''; state.maxPrice = ''; render(); } })) : '';
    currentResults = shown
      .map(it => ({ it, s: (it.alias.toLowerCase().includes(q) || it.name.toLowerCase().includes(q) ? 0 : 1) + (minPrice(it) === null ? 2 : 0) }))
      .sort((a, b) => a.s - b.s).map(x => x.it).slice(0, 100);
    if (!currentResults.length) { body.append(more || el('div', { class: 'msg', text: '검색 결과가 없습니다. 단어를 줄이거나 다르게 입력해 보세요.' })); return; }
    currentResults.forEach((it, i) => {
      const p = minPrice(it);
      if (picsOn()) { body.append(picItem(it, i, '', el('span', { class: 'cat', text: it.cat }), scoreBadges(it))); return; }
      body.append(el('div', { class: 'item withsc', 'data-idx': String(i) },
        el('span', { class: 'cat', text: it.cat }), el('span', { class: 'nm', text: it.name }), scoreBadges(it),
        el('span', { class: 'pr' + (p === null ? ' muted' : ''), text: p === null ? '가격 없음' : (it.prices.length > 1 ? won(p) + '~' : won(p)) }), quickAdd(it)));
    });
    if (more) body.append(more);
  }

  // 1.1.26: '검색어+항목' 검색 — 'SSD+캐싱'(분류 전체), 'SN850X+캐싱'(찾은 제품) → 제품마다 그 항목 값을 같이 표시
  const PLUS_CAT = { 'ssd': 'SSD', 'cpu': 'CPU', '램': 'RAM', 'ram': 'RAM', '메모리': 'RAM', '메인보드': '메인보드', '보드': '메인보드', '그래픽카드': '그래픽카드', '글카': '그래픽카드', 'vga': '그래픽카드',
    '파워': '파워서플라이', '파워서플라이': '파워서플라이', '케이스': '케이스', '쿨러': 'CPU쿨러', 'cpu쿨러': 'CPU쿨러', '시스템팬': '시스템팬', '팬': '시스템팬' };
  const PLUS_ALIAS = {   // SSD에서만 (CPU+캐시는 L3 캐시)
    '캐싱': 'SLC 캐싱', '캐시': 'SLC 캐싱', 'slc': 'SLC 캐싱' };
  // 12/25: '디램리스'·'디램 미탑재'·'디램 없는 SSD' / '디램 탑재'·'디램 있는 SSD' → 그 SSD 목록 (다른 단어가 있으면 그 이름 안에서)
  const DRAM_Q = /(?:디램|dram)[\s-]*(리스|less|미탑재|없는|없음|탑재|있는|있음)/i;
  function renderDramSearch(cat) {
    if (cat && cat !== 'SSD') return false;
    const m = state.query.match(DRAM_Q); if (!m) return false;
    const want = /^(탑재|있)/.test(m[1]) ? '탑재' : '미탑재', rest = state.query.replace(m[0], ' ').replace(/(?<![a-z])ssd(?![a-z])|에스에스디|제품|추천/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    const items = (rest ? PCC.search(db, rest, 'SSD') : db.items.filter(it => it.cat === 'SSD')).filter(it => String(specAll(it, '디램') || '') === want);
    if (!items.length) return false;
    body.append(el('div', { class: 'msg', style: 'padding-bottom:0', text: `${rest ? `'${rest}' 중 ` : ''}디램 ${want} SSD` }));
    renderRanking(items, 'SSD'); return true;
  }
  function renderPlusSearch(cat) {
    const m = state.query.match(/^(.+?)\s*\+\s*([^+]+?)\s*$/); if (!m) return false;
    const left = m[1].trim().toLowerCase(), term = m[2].trim().toLowerCase().replace(/\s+/g, ' ');
    const whole = PLUS_CAT[left.replace(/\s+/g, '')];
    const maxP = Number(String(state.maxPrice || '').replace(/[^\d]/g, '')) || 0, minP = Number(String(state.minPrice || '').replace(/[^\d]/g, '')) || 0;
    const items = (whole ? db.items.filter(it => it.cat === whole && (!cat || it.cat === cat)) : PCC.search(db, left, cat))
      .filter(it => (state.onlyPriced === false || minPrice(it) !== null) && (!maxP || minPrice(it) == null || minPrice(it) <= maxP) && (!minP || minPrice(it) == null || minPrice(it) >= minP));   // '판매 중인 제품만'·가격 범위 반영
    if (!items.length) return false;
    // 항목 찾기: 줄임말 → 이름이 같은 항목 → 이름에 그 말이 들어간 항목 (가장 많은 제품이 가진 것)
    const want = ((items.some(it => it.cat === 'SSD') && PLUS_ALIAS[term]) || term).toLowerCase(), cnt = new Map();
    items.forEach(it => (it.allSpecs || it.specs).forEach(([h, v]) => { if (h && String(v || '').trim() && h.toLowerCase().includes(want)) cnt.set(h, (cnt.get(h) || 0) + 1); }));
    const heads = [...cnt.keys()];
    const col = heads.find(h => h.toLowerCase() === want) || heads.sort((a, b) => cnt.get(b) - cnt.get(a))[0];
    if (!col) return false;
    currentResults = items.slice().sort((a, b) => (minPrice(a) === null) - (minPrice(b) === null)).slice(0, 300);
    body.append(el('div', { class: 'msg', style: 'padding-bottom:4px', text: `${whole ? whole + ' 전체' : `'${m[1].trim()}' 검색 결과`} ${items.length.toLocaleString()}개 · '${col}' 같이 표시${items.length > 300 ? ' (앞 300개)' : ''}` }));
    currentResults.forEach((it, i) => {
      const p = minPrice(it), v = specAll(it, col);
      if (picsOn()) { body.append(picItem(it, i, '', el('span', { class: 'cat', text: it.cat }), el('span', { class: 'xv', text: `${col} ${String(v || '').trim() || '-'}` }))); return; }
      body.append(el('div', { class: 'item', 'data-idx': String(i) },
        el('span', { class: 'cat', text: it.cat }), el('span', { class: 'nm', text: it.name }),
        el('span', { class: 'pr muted nowrap', text: `${col} ${String(v || '').trim() || '-'}` }),
        el('span', { class: 'pr' + (p === null ? ' muted' : ''), text: p === null ? '가격 없음' : (it.prices.length > 1 ? won(p) + '~' : won(p)) }), quickAdd(it)));
    });
    return true;
  }

  // ----- 스펙 조건 검색 (예: 칩셋 = X870E, 레인 공유 여부 = 없음, M.2 ≥ 4) -----
  const FOPS = [['has', '포함'], ['all', '모두 포함'], ['eq', '같음'], ['not', '제외'], ['ge', '이상 ≥'], ['le', '이하 ≤']];
  // 분류별 검색 항목 정리: hide = 검색 목록에서 뺄 원본(통합 항목이 대신함, 상세 화면엔 그대로), ops = 항목별로 쓸 비교
  // 적지 않은 항목은 모든 비교를 씀
  const GL = 'ge,le', EGL = 'eq,ge,le', EN = 'eq,not', EG = 'eq,ge', HAN = 'has,all,not', HN = 'has,not';
  const SEARCH_CFG = {
    'CPU': { hide: ['코어/스레드', '소비 전력 / 권장 전원부', 'L3 캐시'],
      ops: { '제조사': EN, '소켓': EN, '코어 수': EGL, '스레드 수': EGL, '소비 전력': GL, '권장 전원부': GL, '최대 클럭': GL, 'CCD당 L3 캐시': EGL } },
    '메인보드': { hide: ['전원부 성능', '방열판', 'M.2 방열판 여부', 'M.2 이지 클립', 'PCIe 슬롯', '팬/RGB 헤더', '전면 USB 헤더', '후면 USB 포트', '레인 공유 여부', '유선랜 속도', 'WIFI, 블루투스', '부가기능', 'M.2'],
      ops: { '색상': 'has,all,not', '슬롯 위치': 'has,eq,not', '소켓': EN, '제조사': EN, '칩셋': 'eq,not,ge,le', '규격': 'eq,not,ge,le', 'BTF': 'eq,not', '전원부 총 전류': GL, '모스펫 종류': EGL, '전원부 방열판 등급': EGL, 'PCB': GL, '보조전원': EGL,
        '램 슬롯': 'eq', '램 용량': GL, '램 속도': GL, 'SATA': GL, '메인 슬롯': EGL, '레거시 PCI': 'eq', 'PCIE 슬롯 이지 래치': 'eq,has',
        '전면 C타입 헤더 속도': GL, '후면 C타입 최고 속도': GL, '랜 속도': GL, '썬더볼트': EG, '레인 공유 분류': HAN, 'x8/x8 지원': 'eq', '무선랜·블루투스': 'eq',
        '랜 포트 수': EG, 'WIFI 규격': EG, '블루투스 버전': EG, '사운드칩셋': 'has', '사운드 등급': EG, '디버그 표시': EG, '부가기능 태그': HAN },
      opsRe: [[/(슬롯|헤더|커넥터) 수$|^후면 (A타입 3\.x|2\.0|A타입|C타입) 수$/, GL]] },
    'RAM': { hide: ['클럭-CL', '다이', '방열판과 RGB 유무', '다이 근거'],
      ops: { '방열판 색상': 'has,eq,not', '세대': 'eq', '클럭': EGL, 'CL': EGL, '클럭÷CL': GL, '유통 용량': HAN, '다이 제조사': EN, '다이 종류': HN, '수율': EGL, '방열판': 'eq', 'RGB': 'eq', '램 높이': GL, '이슈 태그': HN, '보증 기간': EG } },
    '그래픽카드': { hide: ['전원 포트', '전원부', '소비 전력(최대 제한 전력)', '쿨링팬', '히트파이프', '베이퍼챔버', '상·중·하급기 여부', '슬롯 수'],
      ops: { '색상': 'has,all,not', '출력 포트': 'has,eq,not', '부가기능': 'has,all,not', '칩셋 제조사': 'eq', '칩셋': 'eq,not,ge,le', 'VRAM 용량': EGL, '제조사': EN, '가로 길이': GL, '세로 길이': GL, '두께': GL, '커넥터 종류': 'eq', '8핀 개수': EGL, '전원부 총 전류': GL,
        '기본 전력': GL, '최대 제한 전력': GL, '파워 리밋': GL, '부스트 클럭': GL, '팩토리 오버': GL, '팬 개수': EGL, '후면 팬': 'eq', '팬 크기': GL, '쿨링 방식': 'eq', '히트파이프 개수': GL, '베이퍼챔버 여부': EG, '쿨링 등급': EGL } },
    'SSD': { hide: ['분류', '용량', '디램 스펙', '낸드 안내', '컨트롤러', '낸드 정보'],
      ops: { '인터페이스': EGL, '낸드 종류': 'eq', '디램': 'eq', '용량 급': EGL, '컨트롤러 제조사': HN, '낸드 제조사': HN, '낸드 혼용': 'eq', '양면/단면': 'eq', '디램 종류': EN, 'TB당 디램': GL,
        '순차 읽기': GL, '순차 쓰기': GL, '랜덤 4K 읽기': GL, '랜덤 4K 쓰기': GL, 'SLC 캐싱': GL, 'TBW': GL, 'TB당 TBW': GL, '보증 기간': EG } },
    '파워서플라이': { hide: ['80PLUS', '용량', '80PLUS 인증', '모듈러 여부', 'AS 기간', '콘덴서', 'CPU 보조전원', 'PCIe 8핀 케이블', '12V-2x6 케이블', 'SATA 전원 커넥터', 'MOLEX 커넥터', 'Cybenetics 인증', 'Cybenetics 리포트', '자체제작'],
      ops: { '깊이': GL, '규격': EN, '정격 출력': EGL, '80PLUS 등급': EGL, '유통사': EN, 'OEM 제조사': EN, '모듈러 방식': EG, '무상 AS': GL, '1차 콘덴서 원산지': EN, '1차 콘덴서 온도': EN, '2차 콘덴서 원산지': HN,
        'CPU 보조전원 구성': EG, '보조전원 케이블': 'eq', 'PCIe 8핀 커넥터 수': GL, 'PCIe 케이블 가닥 수': GL, '12V-2x6 개수': EG, '12V-2x6 최대 W': 'ge', 'SATA 커넥터 수': GL, 'MOLEX 커넥터 수': GL,
        'Cybenetics 효율': EG, 'Cybenetics 소음': EG } },
    '케이스': { hide: ['사이즈', '최대 지원 보드 규격', '기본 제공 팬', '전면팬', '상단팬', '후면팬', '하단팬', '측면팬', '전면 라디', '상단 라디', '하단 라디', '측면 라디', '그래픽카드', '그래픽카드 길이 조건', '파워서플라이', '전면 USB', '확장', '부가기능'],
      hideRe: [/^(전면|상단|후면|하단|측면) 1[24]0mm 팬$/],
      ops: { '색상': 'has,all,not', '기본 팬 위치': 'has,all,not', 'PCIe 슬롯': 'has,eq,not', '제조사': EN, '타입': EN, '가로': GL, '깊이': GL, '높이': GL, '부피': GL, '보드 규격 등급': EGL, 'BTF 지원': HN, '기본 팬 개수': EGL, '리버스팬 개수': EGL, '기본 팬 크기': 'eq', '팬 MOLEX 연결': 'eq',
        '120mm 팬 장착 수': GL, '140mm 팬 장착 수': GL, '기타 크기 팬': 'has', '공랭 쿨러 최대 높이': GL, '그래픽카드 최대 길이': GL, '그래픽카드 최대두께': GL, '파워 규격': HN, '파워 최대 길이': GL,
        '전면 C타입 속도': GL, '전면 C타입 수': GL, '전면 A타입 수': GL, '전면 2.0 수': GL, '2.5" 최대': GL, '3.5" 최대': GL, '부가기능 태그': HAN, '주의사항': 'has' },
      opsRe: [[/라디 1[24]0계열$/, EGL], [/라디 최대(두께|길이)$/, GL]] },
    '시스템팬': { ops: { '크기': GL, '팬 두께': GL, '최대 RPM': GL, '최대 풍량': GL, '풍압': GL, '최대 소음': GL, '베어링': 'has,eq,not', '커넥터': 'has,eq,not', 'LED': 'has,eq,not', '부가기능': 'has,all,not' } },
    'CPU쿨러': { hide: ['분류', '펌프 RPM', '히트파이프', '팬 사양', '수치', '램 높이', '부가기능', '라디 계열'],
      ops: { '색상': 'has,all,not', '쿨러 종류': 'eq', '타워': 'eq', '라디 크기': EGL, '히트파이프 개수': GL, '펌프 최대 RPM': GL, '팬 개수': EGL, '팬 크기': EGL, '리버스팬 개수': EG, '쿨러 높이': GL, '수랭 호스': GL,
        '램 최대 높이': 'ge', '라디 길이': GL, '라디 두께': GL, '팬 두께': GL, '라디+팬 두께': GL, '부가기능 태그': HAN, '주의사항': 'has' } }
  };
  const FILTER_EX = {
    'CPU': '코어 수 이상 8 · 소비 전력 이하 120', '메인보드': '칩셋 이상 B650 · M.2 전체 슬롯 수 이상 4', 'RAM': '클럭 이상 6000 · CL 이하 30', '그래픽카드': 'VRAM 용량 이상 16 · 가로 길이 이하 300',
    'SSD': '디램 같음 탑재 · 순차 읽기 이상 7000', '파워서플라이': '정격 출력 이상 850 · 80PLUS 등급 이상 골드', '케이스': '그래픽카드 최대 길이 이상 350 · 공랭 쿨러 최대 높이 이상 165',
    'CPU쿨러': '라디 크기 이상 360 · 쿨러 높이 이하 160', '시스템팬': '최대 풍량 이상 70 · 최대 소음 이하 30'
  };
  function opsFor(cat, h) {
    if (/^@/.test(h)) return ['ge', 'le'];
    const c = SEARCH_CFG[cat]; let o = c && c.ops && c.ops[h];
    if (!o && c && c.opsRe) { const r = c.opsRe.find(([re]) => re.test(h)); if (r) o = r[1]; }
    return o ? o.split(',') : ['has', 'eq', 'not', 'ge', 'le'];
  }
  function filterCols(cat) {
    // 그 분류의 모든 제품에서 항목 이름을 모음 (일부 제품에만 있는 통합 항목도 빠지지 않게), 원본 항목은 뺌
    const c = SEARCH_CFG[cat] || {}, hide = new Set(c.hide || []);
    const hidden = h => !h || /^[AC]$/.test(h) || hide.has(h) || (c.hideRe || []).some(re => re.test(h));
    const cols = [];
    db.items.forEach(it => { if (it.cat !== cat) return; let at = 0; (it.allSpecs || it.specs).forEach(([h]) => { if (hidden(h)) return; const k = cols.indexOf(h); if (k < 0) cols.splice(at++, 0, h); else at = k + 1; }); });
    const extra = ['@성능 점수', '@추천 점수'];   // 1.2.2: 가격은 위쪽 범위 칸으로
    return [...extra, ...cols];
  }
  const MULTI_OPS = ['has', 'all', 'eq', 'not'];
  const splitVals = v => String(v || '').split(/\s*,\s+/).map(x => x.trim()).filter(Boolean);
  // 조건 비교용 값: 숫자 비교는 "1개, 2개" 같은 개수는 더하고, 전원부는 A 값, 나머지는 첫 숫자
  // 램 용량 조건(유통 용량 = 48GB 등)이 걸려 있으면 그 용량 기준 값(M다이, 용량별 이슈)으로 비교
  const capFilter = () => { const f = (state.filters || []).find(x => x.h === '유통 용량' && (x.op === 'eq' || x.op === 'has') && /\d+\s*GB/i.test(x.v)); return f ? (String(f.v).match(/\d+\s*GB/i)[0].replace(/\s/g, '').toUpperCase()) : ''; };
  function fieldValue(it, h) {
    if (h === '@가격') { const p = minPrice(it); return p == null ? '' : String(p); }
    if (h === '@성능 점수') return it.perf || '';
    if (h === '@추천 점수') return it.rec || '';
    if (h === '@규격') return PCC.mbForm(it);
    if (it.cat === 'RAM') { const cap = capFilter(); if (cap) { const o = PCC.ramCapView(it, cap); if (h in o) return o[h]; } }
    return specAll(it, h);
  }
  const specAll = (it, h) => { const s = (it.allSpecs || it.specs).find(([k]) => k === h); return s ? s[1] : ''; };
  const META = h => (PCC.FIELD_META || {})[h] || null;
  // 한 칸에 여러 값이 쉼표로 들어 있는 항목: 값 목록에 하나씩 나오고, 하나씩 비교 (괄호 안의 쉼표는 나누지 않음)
  const LIST_COLS = ['색상', '부가기능', '타입', '기본 팬 위치', '주의사항', '유통사'];
  const isMulti = h => LIST_COLS.includes(h) || (META(h) && META(h).type === 'tags');
  const listOf = v => String(v || '').split(/\s*,\s*(?![^()]*\))/).map(x => x.trim()).filter(Boolean);
  const oneVal = v => String(v || '').trim().replace(/,\s+/g, ',');   // 하나의 값인데 쉼표가 든 것: 고른 값이 '여러 값'으로 나뉘지 않게 붙여 씀
  function fieldNumber(h, v) {
    const s = String(v || '');
    if (/전원부/.test(h)) { const m = s.match(/(\d+)\s*A\b/); if (m) return Number(m[1]); }
    if (h === '보조전원') { const n = s.match(/\d+/g); return n ? n.reduce((a, x) => a + Number(x), 0) : null; }   // 8+4 → 12핀
    const cnt = [...s.matchAll(/(\d+)\s*개/g)];
    if (cnt.length) return cnt.reduce((a, m) => a + Number(m[1]), 0);
    const m = s.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : null;
  }
  // 값 여러 개(쉼표): 포함·같음 = 하나라도 맞으면, 모두 포함 = 전부 맞아야, 제외 = 하나도 안 맞아야
  function passFilters(it) {
    return (state.filters || []).every(f => {
      if (f.op === 'range') {   // 1.2.2: 최소 ~ 최대
        if (!f.h) return true;
        const lo = String(f.min || '').trim(), hi = String(f.max || '').trim();
        return (!lo || testOne(it, f.h, 'ge', lo)) && (!hi || testOne(it, f.h, 'le', hi));
      }
      if (!f.h || String(f.v).trim() === '') return true;
      const vals = MULTI_OPS.includes(f.op) ? splitVals(f.v) : [String(f.v).trim()];
      if (!vals.length) return true;
      if (f.op === 'all') return vals.every(v => testOne(it, f.h, 'has', v));
      if (f.op === 'not') return vals.every(v => testOne(it, f.h, 'not', v));
      if (f.op === 'has' || f.op === 'eq') return vals.some(v => testOne(it, f.h, f.op, v));
      return testOne(it, f.h, f.op, vals[0]);
    });
  }
  function testOne(it, h, op, v0) {
    const f = { h, op, v: v0 };
    {
      const list = isMulti(f.h), raw = fieldValue(it, f.h), low = (list ? String(raw) : oneVal(raw)).toLowerCase();
      let v = list ? String(f.v).trim() : oneVal(f.v);
      if (f.h === '보조전원') v = v.replace(/\s*핀\s*/g, '').replace(/\s*\+\s*/g, '+');   // "8핀", "8 + 4핀"도 같은 값으로
      const vl = v.toLowerCase();
      if (f.h === '보조전원' && (f.op === 'ge' || f.op === 'le')) {   // 핀 수 합계로 비교: 12 이상 = 8+4, 8+8
        const a = fieldNumber(f.h, raw), b = fieldNumber(f.h, v);
        if (a == null || b == null) return false;
        return f.op === 'ge' ? a >= b : a <= b;
      }
      // CCD당 L3 캐시 "96+32MB": CCD 중 하나라도 맞으면 (같음 96·같음 32·이상 32 모두 걸림)
      if (f.h === 'CCD당 L3 캐시' && ['eq', 'ge', 'le'].includes(f.op)) {
        const ns = (String(raw).match(/\d+(?:\.\d+)?/g) || []).map(Number), t = Number(v.replace(/[^\d.]/g, ''));
        if (!ns.length || isNaN(t)) return false;
        return ns.some(n => f.op === 'eq' ? n === t : f.op === 'ge' ? n >= t : n <= t);
      }
      // 그래픽카드 칩셋: 제조사별 순서 (5070 이상 → NVIDIA 5070·5070 Ti·5080·5090만)
      if (it.cat === '그래픽카드' && f.h === '칩셋' && (f.op === 'ge' || f.op === 'le')) {
        const a = PCC.gpuChipRank(raw), b = PCC.gpuChipRank(v);
        if (!a || !b || a.fam !== b.fam) return false;
        return f.op === 'ge' ? a.lo >= b.lo : a.hi <= b.hi;
      }
      if (f.h === '램 최대 높이' && /제한\s*없음/.test(raw) && (f.op === 'ge' || f.op === 'le')) return f.op === 'ge';   // 제한 없음 = 어떤 높이든
      if (/라디 1[24]0계열$/.test(f.h) && /^없음$/.test(String(raw).trim()) && (f.op === 'ge' || f.op === 'le')) return f.op === 'le';   // 없음 = 0
      if (f.h === '양면/단면' && f.op === 'eq') return low.replace(/\?$/, '').trim() === vl;   // '양면?'(추정)은 양면으로
      const meta = META(f.h);
      if (list) {   // 쉼표로 나뉜 값 하나하나와 비교
        const tags = listOf(low);
        if (f.op === 'has') return tags.some(t => t.includes(vl));
        if (f.op === 'not') return !tags.some(t => t.includes(vl));
        if (f.op === 'eq') return tags.some(t => t === vl || t.replace(/\s*\(.*\)$/, '') === vl);
      }
      if (meta && meta.type === 'rank' && f.op !== 'has' && f.op !== 'not') {   // 등급 순서로 비교 (예: 모스펫 종류 Dr.MOS 이상 → Dr.MOS, SPS)
        const a = PCC.rankOf(f.h, raw), b = PCC.rankOf(f.h, v);
        if (b < 0) return f.op === 'eq' ? low.trim() === vl : false;
        if (a < 0) return false;
        return f.op === 'eq' ? a === b : f.op === 'ge' ? a >= b : a <= b;
      }
      if (meta && meta.unknownPass && meta.unknownPass.test(raw) && (f.op === 'ge' || f.op === 'le')) return true;   // 최대두께 미확인 → 조건에 걸리게 두고 화면에 미확인 표시
      if (meta && meta.type === 'max' && (f.op === 'ge' || f.op === 'le')) {   // "20+10Gbps" → 가장 빠른 값으로
        const ns = (String(raw).match(/\d+(?:\.\d+)?/g) || []).map(Number), t = Number(v.replace(/[^\d.]/g, ''));
        if (!ns.length || isNaN(t)) return false;
        return f.op === 'ge' ? Math.max(...ns) >= t : Math.max(...ns) <= t;
      }
      if (f.op === 'has') return low.includes(vl);
      if (f.op === 'not') return !low.includes(vl);
      if (f.op === 'eq') return low.trim() === vl || low.split(/\s*[,/]\s*/).includes(vl) || (/^[가-힣]+$/.test(vl) && new RegExp('(^|\\s)' + vl + '$').test(low.trim()));   // "레인 공유 없음" = 없음
      if (f.h === '칩셋') {   // 칩셋은 등급으로 비교 (같은 소켓 계열 안에서만: X870 이상 → X870·X670E·X870E)
        const a = PCC.chipRank(raw), b = PCC.chipRank(v);
        if (!a || !b || a.fam !== b.fam) return false;
        return f.op === 'ge' ? a.rank >= b.rank : a.rank <= b.rank;
      }
      if (f.h === 'WIFI 규격') {   // 6E는 6과 7 사이로 비교
        const w = x => { const m = String(x).match(/(\d+)\s*(E?)/i); return m ? Number(m[1]) + (m[2] ? 0.5 : 0) : null; };
        const a = w(raw), b = w(v); if (a == null || b == null) return false;
        return f.op === 'ge' ? a >= b : a <= b;
      }
      const n = fieldNumber(f.h, raw), t = Number(v.replace(/[^\d.-]/g, ''));
      if (n == null || isNaN(t)) return false;
      return f.op === 'ge' ? n >= t : n <= t;
    }
  }
  // 항목별 짧은 비교 규칙 (조건 줄 아래에 표시)
  function fieldHint(cat, h) {
    if (!h) return '';
    const meta = META(h);
    if (h === '칩셋' && cat === '메인보드') return '같은 소켓 안에서 등급으로 비교 (B650E = B850)';
    if (h === '칩셋' && cat === '그래픽카드') return 'NVIDIA·AMD를 따로 성능 순서로 비교 (이상·이하는 같은 제조사끼리만)';
    if (h === 'CCD당 L3 캐시') return 'CCD 중 하나라도 맞으면 표시 (96+32MB는 96·32 둘 다 걸림)';
    if (h === '유통 용량') return '용량을 고르면 다이·이슈도 그 용량 기준으로 봅니다';
    if (h === '보조전원') return '이상·이하는 핀 수 합계로 비교 (8+4 = 12핀)';
    if (h === '램 최대 높이') return "'제한 없음'은 이상 조건에서 항상 통과";
    if (/라디 1[24]0계열$/.test(h)) return "'없음'은 0으로 계산";
    if (h === '양면/단면') return "'양면?'(추정)도 양면으로 찾음";
    if (h === 'WIFI 규격') return '6E는 6과 7 사이로 비교';
    if (/전원부/.test(h)) return '이상·이하는 총 전류(A)로 비교';
    if (meta && meta.type === 'rank') return '등급 순서로 비교 (값 목록이 낮은 순 → 높은 순)';
    if (meta && meta.type === 'max') return "'20+10Gbps'처럼 여러 값이면 가장 빠른 값으로 비교";
    if (isMulti(h)) return '여러 개 체크 시: 포함 = 하나라도, 모두 포함 = 전부, 제외 = 하나도 없음';
    if (/수$|개수/.test(h.replace(/^@/, ''))) return '숫자로 비교 (여러 개면 합산)';
    return '';
  }
  // ⓘ 스펙 조건 도움말 팝업 (패치노트 모달 모양 재사용)
  // SSD '동급 최저가' 기준 설명 — 조건마다 이 제품과 기준 제품의 값을 나란히 (기준은 PCC.gradeAlt와 같아야 함)
  function openAltHelp(it, ra) {
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    const sp = x => Object.fromEntries(PCC.specPairsFor(x, {}, true)), A = sp(it), B = ra ? sp(ra.it) : null, perf = x => (x.perf ? x.perf + '점' : '불명'), minus = x => x.minus || '없음';
    const v = (a, b) => B ? [a || '불명', b || '불명'] : null, k = n => v(A[n], B && B[n]);
    const rows = [
      ['용량', '같은 용량끼리 비교 (1TB는 1TB끼리, 500GB와 512GB는 같은 용량으로 봄)', k('용량')],
      ['PCIe 세대', '같거나 더 높은 세대. 디램이 있는 3.0 제품은 4.0 이상과 비교', k('인터페이스')],
      ['낸드', 'TLC 제품은 TLC끼리만. QLC 제품은 더 좋은 TLC와도 비교', k('낸드 종류')],
      ['디램', '디램이 있는 제품은 디램이 있는 제품끼리만', k('디램')],
      ['쓰기 속도', '순차 쓰기가 담은 제품의 절반 이상 (속도를 모르면 따지지 않음)', k('순차 쓰기')],
      ['성능 점수', '시트의 성능 점수가 비슷하거나 더 높음 (0.3점 차이까지)', v(perf(it), B && perf(ra.it))],
      ['단점', '담은 제품에 없는 단점(감점 요소)이 있으면 제외. 급사 이슈, AS 대신 환불, 재생낸드, 스펙이 불명인 제품은 항상 제외', v(minus(it), B && minus(ra.it))],
      ['제품 종류', '벌크·병행수입은 정품의 기준이 되지 않음. 2230·2242 길이는 그 길이끼리만', null]];
    const close = () => m.remove();
    const m = el('div', { class: 'notes-modal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box fhelp althelp' },
        el('div', { class: 'notes-hd' }, el('b', { text: 'SSD 동급 최저가란?' }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        el('div', { class: 'notes-list' },
          el('p', { text: '이 SSD와 같은 급이거나 더 좋은 제품을 지금 가장 싸게 살 수 있는 가격입니다. 견적의 제품은 그대로 두고 가격만 바꿔 계산합니다.' }),
          ra ? el('div', { class: 'ahpair' }, el('div', {}, el('span', { text: '담은 제품' }), el('b', { text: it.name }), el('em', { text: won(ra.own / ra.n) })), el('div', {}, el('span', { text: '기준 제품' }), el('b', { text: ra.it.name }), el('em', { text: won(ra.price) }))) : null,
          el('p', { class: 'ahh', text: '아래 조건에 모두 맞는 제품 중 가장 싼 것이 기준입니다' }),
          rows.map(([h, t, p]) => el('div', { class: 'notes-row' }, el('span', { class: 'notes-kind', text: h }), el('span', {}, t, p ? el('span', { class: 'ahv' }, el('span', { text: '담은 제품: ' + p[0] }), el('span', { text: '기준 제품: ' + p[1] })) : null))),
          el('p', { class: 'ahh', text: '알아두면 좋은 점' }),
          el('p', { text: "담은 제품의 실제 가격으로 계산하려면 '제품 최저가'를 고르면 됩니다." })),
        el('div', { class: 'btnrow jend' }, el('button', { class: 'btn sm', text: '확인', onclick: close }))));
    panel.append(m); pinModal(m);
  }
  function pinModal(m) { const y = panel.scrollTop; if (y > 0) Object.assign(m.style, { top: y + 'px', bottom: 'auto', height: panel.clientHeight + 'px' }); }
  function openFilterHelp() {
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    const items = [
      ['값 칸', '누르면 시트에 있는 실제 값 목록이 나옴'],
      ['비교', '포함 = 글자가 들어 있으면 / 같음 = 값이 같으면 / 제외 = 들어 있지 않으면 / 이상·이하 = 숫자·등급으로 비교'],
      ['여러 값', '값 목록에서 여러 개를 체크하면 포함·같음은 하나라도 맞는 제품, 모두 포함은 전부 맞는 제품, 제외는 하나도 안 맞는 제품'],
      ['개수', 'M.2 "5.0 2개, 4.0 2개"처럼 개수가 여러 개면 더해서 비교'],
      ['등급', '모스펫 종류·사운드 등급·80PLUS 등급 등은 정해진 순서로 비교'],
      ['속도', '"20+10Gbps"처럼 값이 여러 개면 가장 빠른 값으로 비교'],
      ['칩셋', '메인보드는 같은 소켓 안의 등급(B650E = B850), 그래픽카드는 NVIDIA·AMD를 따로 성능 순서로 비교'],
      ['램', '유통 용량을 고르면 그 용량 기준(M다이·용량별 이슈)으로 봄'],
      ['조건 여러 개', '모든 조건을 동시에 만족하는 제품만 표시']];
    const close = () => m.remove();
    const m = el('div', { class: 'notes-modal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box fhelp' },
        el('div', { class: 'notes-hd' }, el('b', { text: '스펙 조건 도움말' }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        el('div', { class: 'notes-list' }, items.map(([k, t]) => el('div', { class: 'notes-row' }, el('span', { class: 'notes-kind', text: k }), el('span', { text: t })))),
        el('div', { class: 'btnrow jend' }, el('button', { class: 'btn sm', text: '확인', onclick: close }))));
    panel.append(m); pinModal(m);
  }
  // 1.2.2: 조건 편집 줄 (선택형·등급형: 비교 방식 + 값 목록) — 항목 이름은 고정 표시, 바꾸려면 지우고 다시 추가
  function editRow(box, f, i) {
      const colSel = el('span', { class: 'fname', text: f.h.replace(/^@/, '') });
      const allowed = f.h ? opsFor(state.cat, f.h) : FOPS.map(x => x[0]);
      if (f.h && !allowed.includes(f.op)) f.op = allowed[0];
      const opSel = el('select', {}, FOPS.filter(([v]) => allowed.includes(v)).map(([v, t]) => el('option', { value: v, text: t, selected: f.op === v ? '' : null })));
      const valIn = el('input', { value: f.v || '', placeholder: '값', autocomplete: 'off' });
      // 값 목록: 입력한 값과 상관없이 항상 전체 목록을 보여줌 (브라우저 자동완성은 입력값으로 걸러져서 직접 만듦)
      const pop = el('div', { class: 'vpop' });
      let vals = [], hi = -1;
      const fillList = () => {
        const seen = new Map();
        const multi = isMulti(f.h);   // 여러 값이 쉼표로 붙어 있어서 하나씩 제안
        const meta = META(f.h);
        if (meta && meta.type === 'rank') { vals = meta.order.slice(); return; }   // 등급은 순서대로
        if (state.cat === '그래픽카드' && f.h === '칩셋') {   // 칩셋은 제조사별 순서대로 (시트에 있는 것만)
          const have = new Set(db.items.filter(it => it.cat === '그래픽카드').map(it => String(fieldValue(it, '칩셋')).trim()));
          vals = [...PCC.GPU_CHIP_ORDER.NVIDIA, ...PCC.GPU_CHIP_ORDER.AMD].filter(x => have.has(x)); return;
        }
        if (f.h) db.items.forEach(it => { if (it.cat !== state.cat) return; const vs = multi ? listOf(fieldValue(it, f.h)).map(x => x.replace(/\s*\(.*\)$/, '')) : [oneVal(fieldValue(it, f.h))]; vs.forEach(v => { if (v && v.length < 40) seen.set(v, (seen.get(v) || 0) + 1); }); });
        vals = [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([v]) => v);
      };
      // 포함·모두 포함·같음·제외는 값을 여러 개 고를 수 있음 (체크), 이상·이하는 하나만
      const multiOk = () => MULTI_OPS.includes(f.op);
      const pick = v => {
        if (multiOk()) {
          const cur = splitVals(valIn.value), k = cur.indexOf(v);
          if (k >= 0) cur.splice(k, 1); else cur.push(v);
          valIn.value = f.v = cur.join(', '); openPop(); renderSearchResults(); return;
        }
        valIn.value = v; f.v = v; closePop(); renderSearchResults();
      };
      const closePop = () => { pop.classList.remove('on'); hi = -1; };
      const openPop = () => {
        if (!vals.length) { closePop(); return; }
        const multi = multiOk(), chosen = new Set(multi ? splitVals(valIn.value) : [valIn.value.trim()]);
        pop.replaceChildren(...vals.map((v, j) => el('div', { class: 'vopt' + (chosen.has(v) ? ' cur' : '') + (j === hi ? ' hi' : ''),
          onmousedown: e => { e.preventDefault(); pick(v); } }, multi ? el('span', { class: 'ck', text: chosen.has(v) ? '☑' : '☐' }) : null, el('span', { text: v }))));
        pop.classList.add('on');
        const c = pop.querySelector('.hi') || pop.querySelector('.cur'); if (c) c.scrollIntoView({ block: 'nearest' });
      };
      fillList();
      opSel.addEventListener('change', () => {
        f.op = opSel.value;
        if (!multiOk()) { const one = splitVals(f.v)[0] || ''; if (one !== String(f.v).trim()) valIn.value = f.v = one; }   // 이상·이하는 값 하나만
        renderSearchResults();
      });
      valIn.addEventListener('input', () => { f.v = valIn.value; clearTimeout(valIn._t); valIn._t = setTimeout(renderSearchResults, 250); if (pop.classList.contains('on')) openPop(); });
      valIn.addEventListener('focus', openPop);
      valIn.addEventListener('click', () => { if (!pop.classList.contains('on')) openPop(); });
      valIn.addEventListener('blur', () => setTimeout(closePop, 120));
      valIn.addEventListener('keydown', e => {
        if (e.key === 'Escape') { closePop(); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (hi < 0) hi = Math.max(-1, vals.indexOf(valIn.value.trim()));
          hi = e.key === 'ArrowDown' ? Math.min(vals.length - 1, hi + 1) : Math.max(0, hi - 1);
          openPop();
        } else if ((e.key === 'Enter' || (e.key === ' ' && multiOk())) && pop.classList.contains('on') && hi >= 0) { e.preventDefault(); pick(vals[hi]); }
      });
      valIn.addEventListener('keydown', e => { if (e.key === 'Enter' && !pop.classList.contains('on') && String(f.v).trim()) { e.preventDefault(); state.fEdit = null; render(); } });
      box.append(el('div', { class: 'frow' }, colSel, opSel, el('div', { class: 'vwrap' }, valIn, pop),
        el('button', { class: 'btn sm fdone', text: '완료', onclick: () => { state.fEdit = null; render(); } }),
        el('button', { class: 'x', text: '×', title: '조건 지우기', onclick: () => { state.filters.splice(i, 1); state.fEdit = null; render(); } })));
      if (state.fFocus) { state.fFocus = false; setTimeout(() => valIn.focus(), 0); }
      const fh = fieldHint(state.cat, f.h);   // 고른 항목에 해당하는 규칙만 그 조건 아래에 짧게
      if (fh) box.append(el('div', { class: 'fhint frowhint', text: fh }));
  }
  // 1.2.2: 숫자 항목(이상·이하만, 또는 같음·이상·이하이고 등급이 아닌 것)은 '최소 ~ 최대' 한 줄로
  function isRangeCol(cat, h) {
    const o = opsFor(cat, h);
    if (META(h) && META(h).type === 'rank') return false;
    return o.includes('ge') && o.includes('le') && o.every(x => ['eq', 'ge', 'le'].includes(x));
  }
  // 1.2.2: 값이 2~3개뿐인 항목은 값 버튼(토글)으로 바로 고름 (여러 개 누르면 '같음' 여러 값 = 하나라도 맞으면)
  const FTOGGLE = { 'SSD': ['디램', '낸드 종류', '낸드 혼용'], '케이스': ['팬 MOLEX 연결', 'BTF 지원'],
    '메인보드': ['램 슬롯', 'x8/x8 지원', '무선랜·블루투스', '레거시 PCI', 'BTF'], 'RAM': ['방열판', 'RGB', '세대'],
    '그래픽카드': ['칩셋 제조사', '커넥터 종류', '후면 팬', '베이퍼챔버 여부'], 'CPU쿨러': ['쿨러 종류', '타워'] };
  const isToggleCol = (cat, h) => (FTOGGLE[cat] || []).includes(h);
  function toggleVals(cat, h) {
    const c = new Map();
    db.items.forEach(it => { if (it.cat !== cat) return; const v = String(fieldValue(it, h) || '').trim(); if (v && v !== '-') c.set(v, (c.get(v) || 0) + 1); });
    return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([v]) => v);
  }
  const fDone = f => !!f.h && (f.op === 'range' ? String(f.min || '').trim() !== '' || String(f.max || '').trim() !== '' : String(f.v || '').trim() !== '');
  // 조건 항목 묶음 (카테고리별 소제목) — 여기에 없는 항목은 '기타'
  const FGROUPS = {
    'CPU': [['점수', ['성능 점수', '추천 점수']], ['기본 · 규격', ['제조사', '소켓']], ['코어 · 성능', ['코어 수', '스레드 수', '최대 클럭', 'CCD당 L3 캐시']], ['전력 · 전원부', ['소비 전력', '권장 전원부']]],
    'RAM': [['점수', ['성능 점수', '추천 점수']], ['기본 · 성능', ['세대', '유통 용량', '클럭', 'CL', '클럭÷CL']], ['다이 · 수율', ['다이 제조사', '다이 종류', '수율']], ['외형 · 크기', ['방열판', 'RGB', '방열판 색상', '램 높이']], ['이슈 · 보증', ['이슈 태그', '보증 기간']]],
    '시스템팬': [['점수', ['성능 점수', '추천 점수']], ['크기', ['크기', '팬 두께']], ['성능 · 소음', ['최대 RPM', '최대 풍량', '풍압', '최대 소음']], ['구조 · 외형 · 부가', ['베어링', '커넥터', 'LED', '부가기능']]],
    '그래픽카드': [['점수', ['성능 점수', '추천 점수']], ['기본 · 칩셋', ['칩셋 제조사', '칩셋', 'VRAM 용량', '제조사', '색상']], ['크기', ['가로 길이', '세로 길이', '두께']], ['전원 · 전력', ['커넥터 종류', '8핀 개수', '전원부 총 전류', '기본 전력', '최대 제한 전력', '파워 리밋']], ['클럭', ['부스트 클럭', '팩토리 오버']], ['쿨링', ['쿨링 등급', '쿨링 방식', '팬 개수', '후면 팬', '팬 크기', '히트파이프 개수', '베이퍼챔버 여부']], ['출력 · 부가', ['출력 포트', '부가기능']]],
    'SSD': [['점수', ['성능 점수', '추천 점수']], ['기본 · 규격', ['인터페이스', '용량 급', '양면/단면']], ['구성', ['낸드 종류', '낸드 제조사', '낸드 혼용', '컨트롤러 제조사', '디램', '디램 종류', 'TB당 디램']], ['속도 · 캐싱', ['순차 읽기', '순차 쓰기', '랜덤 4K 읽기', '랜덤 4K 쓰기', 'SLC 캐싱']], ['수명 · 보증', ['TBW', 'TB당 TBW', '보증 기간']]],
    '파워서플라이': [['점수', ['성능 점수', '추천 점수']], ['기본 · 규격', ['정격 출력', '규격', '깊이', '모듈러 방식', '유통사', 'OEM 제조사', '무상 AS']], ['인증 · 소음', ['80PLUS 등급', 'Cybenetics 효율', 'Cybenetics 소음']], ['콘덴서', ['1차 콘덴서 원산지', '1차 콘덴서 온도', '2차 콘덴서 원산지']], ['케이블 · 커넥터', ['CPU 보조전원 구성', '보조전원 케이블', 'PCIe 8핀 커넥터 수', 'PCIe 케이블 가닥 수', '12V-2x6 개수', '12V-2x6 최대 W', 'SATA 커넥터 수', 'MOLEX 커넥터 수']]],
    'CPU쿨러': [['점수', ['성능 점수', '추천 점수']], ['기본 · 종류', ['쿨러 종류', '타워', '라디 크기', '색상']], ['쿨링 구조 · 팬', ['펌프 최대 RPM', '히트파이프 개수', '팬 개수', '팬 크기', '리버스팬 개수']], ['크기 · 호환', ['라디 길이', '라디 두께', '팬 두께', '라디+팬 두께', '수랭 호스', '쿨러 높이', '램 최대 높이']], ['부가 · 주의', ['부가기능 태그', '주의사항']]],
    '메인보드': [['점수', ['성능 점수', '추천 점수']], ['기본 · 규격', ['소켓', '칩셋', '규격', 'BTF', '제조사', '색상']], ['전원부 · PCB', ['전원부 총 전류', '모스펫 종류', 'PCB', '전원부 방열판 등급', '보조전원']], ['메모리', ['램 슬롯', '램 용량', '램 속도']],
      ['저장장치', ['M.2 전체 슬롯 수', 'M.2 5.0 슬롯 수', 'M.2 SATA 지원 슬롯 수', 'SATA', 'M.2 방열판 슬롯 수', '양면 방열판 슬롯 수', '무나사 방열판 슬롯 수', '이지 클립 슬롯 수']],
      ['확장 슬롯 · 레인', ['메인 슬롯', 'x16 형태 슬롯 수', '전체 슬롯 수', '슬롯 위치', '레거시 PCI', '우측 뚫림 슬롯 수', 'PCIE 슬롯 이지 래치', '레인 공유 분류', 'x8/x8 지원']],
      ['내부 헤더', ['팬헤더 수', 'ARGB 헤더 수', '12V RGB 헤더 수', '전용 커넥터 수', '전면 C타입 헤더 속도', '전면 C타입 헤더 수', '전면 A타입 헤더 수', '전면 2.0 헤더 수']],
      ['후면 포트', ['썬더볼트', '후면 C타입 최고 속도', '후면 C타입 수', '후면 A타입 3.x 수', '후면 A타입 수', '후면 2.0 수']], ['네트워크', ['랜 속도', '랜 포트 수', '무선랜·블루투스', 'WIFI 규격', '블루투스 버전']], ['사운드 · 부가', ['사운드칩셋', '사운드 등급', '부가기능 태그', '디버그 표시']]],
    '케이스': [['점수', ['성능 점수', '추천 점수']], ['기본 · 규격', ['제조사', '타입', '색상', '보드 규격 등급', 'BTF 지원']], ['크기', ['가로', '깊이', '높이', '부피']], ['호환', ['공랭 쿨러 최대 높이', '그래픽카드 최대 길이', '그래픽카드 최대두께', 'PCIe 슬롯', '파워 규격', '파워 최대 길이']],
      ['팬', ['기본 팬 개수', '리버스팬 개수', '기본 팬 크기', '팬 MOLEX 연결', '기본 팬 위치', '120mm 팬 장착 수', '140mm 팬 장착 수', '기타 크기 팬']], ['라디에이터', '@RAD'], ['전면 포트 · 저장장치', ['전면 C타입 속도', '전면 C타입 수', '전면 A타입 수', '전면 2.0 수', '2.5" 최대', '3.5" 최대']], ['부가 · 주의', ['부가기능 태그', '주의사항']]]
  };
  const RAD_ROWS = ['전면', '상단', '하단', '측면'], RAD_COLS = ['120계열', '140계열', '최대두께', '최대길이'];
  // 항목 고르기 → 새 조건(또는 이미 있으면 그 조건 편집)
  function pickFilterCol(h) {
    const k = state.filters.findIndex(x => x.h === h);
    if (k >= 0) state.fEdit = k;
    else if (isToggleCol(state.cat, h)) { state.filters.push({ h, op: 'eq', v: '', tog: true }); state.fEdit = state.filters.length - 1; }
    else { const al = opsFor(state.cat, h); state.filters.push(isRangeCol(state.cat, h) ? { h, op: 'range', min: '', max: '' } : { h, op: al[0], v: '' }); state.fEdit = state.filters.length - 1; }
    state.fPop = false; state.fQ = ''; state.fFocus = true; render();
  }
  // 조건 검색에서 같은 뜻으로 쓰는 말 (조건 이름에 없는 말만). 앞부분만 쳐도 찾음
  const COND_SYN = {
    '메인보드': { '성능 점수': '벤치',
      '추천 점수': '가성비',
      '소켓': 'CPU 소켓, 플랫폼, 호환 CPU, LGA1700, LGA1851, 1700, 1851',
      '칩셋': '보드 등급',
      '규격': '크기, 사이즈, 폼팩터, 보드 크기, ATX, M-ATX, 엠에이티엑스, ITX, E-ATX',
      'BTF': '후면 커넥터, 백커넥트, 뒷면 커넥터, 선정리, 스텔스, 프로젝트 제로, 히든',
      '제조사': '브랜드, 회사, 메이커, 업체, 만든 곳',
      '색상': '컬러, 색깔, 기판, 기판 색, PCB 색, 방열판, 방열판 색, 은색, 회색, 그레이, 흰색, 검정, 하얀색, 검은색, 핑크, 실버, 회색',
      '전원부 총 전류': 'VRM, 페이즈, 암페어, A',
      '모스펫 종류': '전원부, MOSFET, DrMOS, 닥터모스, SPS, VRM',
      'PCB': '기판, 레이어, 층수, 몇 층, 8층, 6층',
      '전원부 방열판 등급': '히트싱크, 발열, VRM 방열판',
      '보조전원': 'CPU 전원, CPU 보조전원, EPS, 8핀, 4핀, 8+8',
      '램 슬롯': '메모리 슬롯, 딤, DIMM, 램 개수, 2슬롯, 4슬롯',
      '램 용량': '메모리 용량, 최대 램, 최대 메모리, 256GB, 128GB',
      '램 속도': '메모리 속도, 램 클럭, 램 오버, 메모리 클럭, 오버클럭, MT/s, XMP, EXPO',
      'M.2 전체 슬롯 수': 'SSD 슬롯, SSD 개수, 엠닷투, NVMe, 저장장치, 스토리지',
      'M.2 5.0 슬롯 수': 'SSD 슬롯, PCIe 5.0, 젠5, Gen5, NVMe, 엠닷투',
      'M.2 SATA 지원 슬롯 수': 'M.2 사타, 사타 SSD, 엠닷투',
      'SATA': '사타, 하드, HDD, 하드디스크, 저장장치, 스토리지',
      'M.2 방열판 슬롯 수': 'SSD 방열판, 엠닷투 방열판, 히트싱크',
      '양면 방열판 슬롯 수': 'M.2 양면 방열판, SSD 방열판, 하단 방열판, 써멀패드',
      '무나사 방열판 슬롯 수': 'M.2 방열판, 나사 없는, 툴리스, 원터치, 공구 없는',
      '이지 클립 슬롯 수': 'M.2 클립, 나사 없는, 툴리스, 원터치, EZ, 래치',
      '메인 슬롯': '그래픽카드 슬롯, 글카 슬롯, PCIe, x16, PCIe 5.0, PCIe 4.0',
      'x16 형태 슬롯 수': '그래픽카드 슬롯, PCIe 슬롯, 확장 슬롯, 듀얼 그래픽카드',
      '전체 슬롯 수': 'PCIe 슬롯, 확장 슬롯, PCI 슬롯',
      '슬롯 위치': 'PCIe 위치, 그래픽카드 위치, 간섭, 첫 번째 슬롯',
      '레거시 PCI': '구형 PCI, 옛날 PCI, 일반 PCI, 사운드카드',
      '우측 뚫림 슬롯 수': '오픈 슬롯, 뚫린 슬롯, 뒤 트임, PCIe x1',
      'PCIE 슬롯 이지 래치': '그래픽카드 분리, 퀵 릴리즈, EZ, 원터치, 버튼',
      '레인 공유 분류': '대역폭, 속도 저하, 레인 분할, 슬롯 공유',
      'x8/x8 지원': '레인 분할, 바이퍼케이션, 듀얼 그래픽카드, SLI, 8배속',
      '팬헤더 수': '팬 커넥터, 시스템팬, 쿨링팬, SYS_FAN',
      'ARGB 헤더 수': 'LED, 5V, 3핀, 조명',
      '12V RGB 헤더 수': 'LED, 4핀, 조명',
      '전용 커넥터 수': '전용 헤더, 독자 규격, EZ, 자체 커넥터',
      '전면 C타입 헤더 속도': 'USB, USB-C, 케이스 C타입, 타입C, Type-C, 전면 USB, 20Gbps, Type-E, 타입E, 키-A, Key-A',
      '전면 C타입 헤더 수': 'USB, USB-C, 케이스 C타입, 타입C, Type-C, 전면 USB, Type-E, 타입E, 키-A, Key-A',
      '전면 A타입 헤더 수': 'USB 3.0, USB, 전면 USB, 19핀, 타입A',
      '전면 2.0 헤더 수': 'USB 2.0, USB, 전면 USB, 9핀, 수랭 LCD, AIO 컨트롤러, 수랭 USB',
      '썬더볼트': 'Thunderbolt, USB4, 40Gbps, 80Gbps, 선더볼트',
      '후면 C타입 최고 속도': 'USB, USB-C, 백패널, 타입C, Type-C, 포트, 20Gbps',
      '후면 C타입 수': 'USB, USB-C, 백패널, 타입C, Type-C, 포트',
      '후면 A타입 3.x 수': 'USB 3.0, USB 3.2, USB, 백패널, 포트, 타입A',
      '후면 A타입 수': 'USB, USB 개수, 백패널, 포트, 타입A',
      '후면 2.0 수': 'USB 2.0, USB, 백패널, 포트, 키보드, 마우스',
      '랜 속도': '유선랜, 이더넷, LAN, 인터넷, 네트워크, 2.5G, 5G, 10G, 기가',
      '랜 포트 수': '유선랜, 듀얼랜, 이더넷, LAN, 네트워크',
      '무선랜·블루투스': '와이파이, WIFI, 블투, Bluetooth',
      'WIFI 규격': '와이파이, 무선랜, 와이파이7, 와이파이6, 와이파이6E',
      '블루투스 버전': '블투, Bluetooth, 무선',
      '사운드칩셋': '오디오, 소리, Realtek',
      '사운드 등급': '오디오, 소리, 앰프, DAC, 음질',
      '부가기능 태그': '특징, 옵션, Q-LED',
      '디버그 표시': 'Q-LED, 디버그 LED, POST 코드, 에러 표시, 진단' },
    '그래픽카드': { '성능 점수': '벤치',
      '추천 점수': '가성비',
      '칩셋 제조사': '엔비디아, 지포스, 라데온, 인텔, 아크',
      '칩셋': 'GPU, 모델, 등급, RTX, 9070 XT',
      'VRAM 용량': '브이램, 비램, 메모리, 그래픽 메모리, GB, 8GB, 12GB, 16GB',
      '제조사': '브랜드, 회사, 메이커, 업체, 만든 곳',
      '색상': '컬러, 색깔, 흰색, 검정, 하얀색, 검은색, 핑크, 실버, 회색',
      '가로 길이': '크기, 사이즈, 장착 길이, mm',
      '세로 길이': '높이, 폭, 크기, 사이즈, mm',
      '두께': '슬롯, 몇 슬롯, 크기, 사이즈, 2슬롯, 3슬롯, mm',
      '커넥터 종류': '보조전원, 전원, 전원 포트, 케이블, 12V-2x6, 12VHPWR, 16핀, 8핀',
      '8핀 개수': '보조전원, 전원, 전원 포트, 케이블, PCIe 8핀',
      '전원부 총 전류': 'VRM, 페이즈, 암페어, A',
      '기본 전력': '소비 전력, 전기, TDP, TGP, 와트, W, 전력 제한',
      '최대 제한 전력': '소비 전력, 전기, TGP, 와트, W, 전력 제한, 전력 해제',
      '파워 리밋': '전력 제한, PL, 전력 해제, 오버',
      '부스트 클럭': '속도, MHz, 오버클럭, OC',
      '팩토리 오버': '오버클럭, OC, 팩토리 OC, 공장 오버, 공오버',
      '쿨링 등급': '티어, 체급, 쿨러, 발열, 온도',
      '쿨링 방식': '쿨러, 수랭, 공랭, 수냉, 공냉, 블로워, 발열',
      '팬 개수': '쿨링팬, 팬 수, 몇 팬, 2팬, 3팬, 듀얼팬, 트리플팬, 쿨링, 1팬',
      '후면 팬': '뒷면 팬, 4팬, 백플레이트 팬',
      '팬 크기': '쿨링팬, 팬 사이즈, 팬 지름, 구경, 92mm, 120mm, 140mm',
      '히트파이프 개수': '구리관, 쿨링, 쿨러',
      '베이퍼챔버 여부': '베챔, 쿨링, 쿨러',
      '출력 포트': 'HDMI, DP, 디스플레이포트, 모니터, 단자, 영상 출력',
      '부가기능': '특징, RGB, ARGB, 제로팬' },
    'SSD': { '성능 점수': '벤치',
      '추천 점수': '가성비',
      '인터페이스': '규격, 세대, 속도, PCIe, NVMe, SATA, 사타, M.2, 젠4, 젠5, Gen4, Gen5, 4.0, 5.0, 3.0',
      '용량 급': '테라, TB, GB, 250GB, 256GB, 500GB, 512GB, 1TB, 2TB, 4TB, 8TB, 1테라, 2테라, 4테라, 8테라',
      '양면/단면': '두께, 칩 배치, 노트북',
      '낸드 종류': 'NAND, 플래시, 셀, MLC, SLC',
      '낸드 제조사': 'NAND, 플래시, 하이닉스, Hynix, Samsung, Micron, Kioxia, 솔리다임, Solidigm, 양쯔',
      '낸드 혼용': '섞임, 낸드 변경, 뒤바뀜, 돌려막기',
      '컨트롤러 제조사': '맥시오, Phison, SMI, Maxio, InnoGrit, Realtek',
      '디램': 'DRAM, 디램리스, DRAM리스, 디램 있음, 디램 없음, HMB, 캐시 메모리',
      '디램 종류': 'DRAM, DDR4, LPDDR4',
      'TB당 디램': 'DRAM, 디램 용량, 캐시 메모리',
      '순차 읽기': '읽기 속도, 속도, 리드, MB/s',
      '순차 쓰기': '쓰기 속도, 속도, 라이트, MB/s',
      '랜덤 4K 읽기': '속도, IOPS, 랜덤 읽기',
      '랜덤 4K 쓰기': '속도, IOPS, 랜덤 쓰기',
      'SLC 캐싱': '캐시, 쓰기 캐시, 속도 저하, 지속 쓰기',
      'TBW': '수명, 내구성, 쓰기 수명, 내구',
      'TB당 TBW': '수명, 내구성, 쓰기 수명, 내구, DWPD',
      '보증 기간': 'AS, A/S, 에이에스, 워런티, 무상 AS, 품질보증, 몇 년' },
    '파워서플라이': { '성능 점수': '벤치',
      '추천 점수': '가성비',
      '정격 출력': '용량, 파워 용량, 와트, W, 전력, 650W, 750W, 850W, 1000W, 1200W',
      '규격': '크기, 사이즈, 폼팩터, 파워 크기, ATX, SFX, SFX-L, ATX 3.0, ATX 3.1',
      '깊이': '길이, 파워 길이, 크기, 사이즈, mm',
      '모듈러 방식': '케이블 분리, 선 분리, 선정리, 비모듈러, 일체형',
      '유통사': '수입사, AS, 브랜드, 판매사',
      'OEM 제조사': '실제 제조사, 플랫폼, 만든 곳',
      '무상 AS': 'A/S, 에이에스, 보증, 보증 기간, 워런티, 품질보증, 몇 년',
      '80PLUS 등급': '효율, 인증, 80플러스, 에이티플러스',
      'Cybenetics 효율': '인증, 사이베네틱스, 사이버네틱스, 등급, ETA',
      'Cybenetics 소음': '조용한, 저소음, 사이베네틱스, 사이버네틱스, 람다, LAMBDA, dB, 데시벨',
      '1차 콘덴서 원산지': '캐패시터, 커패시터, 일제, 일본산, 일본제, 대만산, 대만제, 중국산, 중국제',
      '1차 콘덴서 온도': '캐패시터, 커패시터, 105도, 85도, 내열',
      '2차 콘덴서 원산지': '캐패시터, 커패시터, 일제, 일본산, 일본제, 대만산, 대만제, 중국산, 중국제',
      'CPU 보조전원 구성': 'CPU 케이블, EPS, 8핀, 4+4, 8+8, 8+4, 듀얼 8핀',
      '보조전원 케이블': '그래픽카드 케이블, 글카 케이블, PCIe 케이블, 8핀, 12V-2x6',
      'PCIe 8핀 커넥터 수': '그래픽카드 케이블, 글카 케이블, 6+2핀, 보조전원',
      'PCIe 케이블 가닥 수': '그래픽카드 케이블, 글카 케이블, 8핀, 독립 케이블, Y자, 보조전원',
      '12V-2x6 개수': '네이티브, 12VHPWR, 16핀, 그래픽카드 케이블, 글카 케이블, 보조전원, 신형 케이블',
      '12V-2x6 최대 W': '12VHPWR, 16핀, 600W, 450W, 그래픽카드 케이블, 보조전원, 신형 케이블',
      'SATA 커넥터 수': '사타, 하드 케이블, SSD 케이블, 케이블',
      'MOLEX 커넥터 수': '몰렉스, IDE, 4핀, 케이블' },
    '케이스': { '성능 점수': '벤치',
      '추천 점수': '가성비',
      '제조사': '브랜드, 회사, 메이커, 업체, 만든 곳',
      '타입': '종류, 디자인, 파노라마, 메쉬, 강화유리',
      '색상': '컬러, 색깔, 흰색, 검정, 하얀색, 검은색, 회색',
      '보드 규격 등급': '보드 크기, 메인보드 크기, 메인보드 규격, 폼팩터, 크기, 사이즈, 타워, ATX, M-ATX, ITX, E-ATX, 미들타워, 미니타워, 빅타워',
      'BTF 지원': '후면 커넥터, 백커넥트, 뒷면 커넥터, 스텔스, 프로젝트 제로',
      '가로': '폭, 너비, 크기, 사이즈, mm',
      '깊이': '길이, 크기, 사이즈, 앞뒤, 앞뒤 길이, mm',
      '높이': '키, 세로, 크기, 사이즈, mm',
      '부피': '용량, 리터, L, 크기, 사이즈',
      '공랭 쿨러 최대 높이': 'CPU 쿨러 높이, 쿨러 장착, 쿨러 크기, 타워 쿨러, 호환',
      '그래픽카드 최대 길이': '글카 길이, VGA 길이, 그래픽카드 크기, 글카 크기, 호환',
      '그래픽카드 최대두께': '글카 두께, VGA 두께, 그래픽카드 슬롯, 그래픽카드 크기, 글카 크기, 호환',
      'PCIe 슬롯': '확장 슬롯, 그래픽카드 슬롯, 수직 장착, 라이저',
      '파워 규격': '파워서플라이, PSU, 파워 크기, SFX, ATX 파워',
      '파워 최대 길이': '파워 깊이, 파워서플라이 길이, PSU, 파워 크기',
      '기본 팬 개수': '기본 제공 팬, 팬 포함, 번들 팬, 쿨링팬, 팬 수',
      '리버스팬 개수': '역방향 팬, 역날개',
      '기본 팬 크기': '기본 제공 팬, 쿨링팬, 팬 사이즈, 120mm, 140mm',
      '팬 MOLEX 연결': '몰렉스, IDE, 팬 전원, PWM, 팬 연결',
      '기본 팬 위치': '기본 제공 팬, 전면 팬, 후면 팬, 상단 팬, 하단 팬, 측면 팬',
      '120mm 팬 장착 수': '팬 자리, 팬 추가, 팬 슬롯, 시스템팬',
      '140mm 팬 장착 수': '팬 자리, 팬 추가, 팬 슬롯, 시스템팬',
      '기타 크기 팬': '팬 자리, 160mm, 180mm, 200mm, 92mm, 80mm, 대형 팬',
      '전면 C타입 속도': 'USB, 전면 USB, USB-C, 타입C, Type-C, 포트, 20Gbps',
      '전면 C타입 수': 'USB, 전면 USB, USB-C, 타입C, Type-C, 포트',
      '전면 A타입 수': 'USB, USB 3.0, 타입A, 포트, 전면 USB',
      '전면 2.0 수': 'USB, USB 2.0, 포트, 전면 USB',
      '2.5" 최대': '2.5인치, SSD, 저장장치, 스토리지, 베이, 사타 SSD, SATA',
      '3.5" 최대': '3.5인치, 하드, HDD, 하드디스크, 저장장치, 스토리지, 베이, NAS',
      '부가기능 태그': '특징, 옵션, 방음, 저소음',
      '주의사항': '단점, 유의사항, 간섭, 참고',
      '라디 120계열': '라디에이터, 수랭, 수냉, 일체형 수랭, AIO, 라디 크기, 1열, 2열, 3열, 4열, 120mm, 240mm, 360mm, 480mm',
      '라디 140계열': '라디에이터, 수랭, 수냉, 일체형 수랭, AIO, 라디 크기, 140mm, 280mm, 420mm',
      '라디 최대두께': '라디에이터, 수랭, 수냉, 일체형 수랭, AIO, 두께, 호환',
      '라디 최대길이': '라디에이터, 수랭, 수냉, 일체형 수랭, AIO, 길이, 호환' },
    'CPU쿨러': { '성능 점수': '벤치',
      '추천 점수': '가성비',
      '쿨러 종류': '분류, 수냉, 공냉, 일체형 수랭, AIO',
      '타워': '트윈타워, 타워형',
      '라디 크기': '라디에이터, 수랭, 수냉, 열, 1열, 2열, 3열, 4열, 240mm, 280mm, 360mm, 420mm, 480mm',
      '색상': '컬러, 색깔, 흰색, 검정, 하얀색, 검은색, 회색',
      '펌프 최대 RPM': '펌프 속도, 펌프 회전수, 수랭, 펌프 소음',
      '히트파이프 개수': '구리관, 6파이프, 7파이프',
      '팬 개수': '쿨링팬, 팬 수, 몇 팬, 2팬, 3팬, 듀얼팬, 트리플팬',
      '팬 크기': '쿨링팬, 팬 사이즈, 팬 지름, 구경, 92mm, 120mm, 140mm',
      '리버스팬 개수': '역방향 팬, 역날개',
      '라디 길이': '라디에이터 길이, 수랭 크기, 수냉 크기, 크기, 사이즈, 장착 길이, 호환',
      '라디 두께': '라디에이터 두께, 수랭 두께, 수냉 두께, 호환',
      '팬 두께': '슬림 팬, T, 25T, 15T',
      '라디+팬 두께': '라디에이터 두께, 총 두께, 수랭 두께, 수냉 두께, 호환',
      '수랭 호스': '호스 길이, 튜브, 수냉 호스, 라인 길이',
      '쿨러 높이': '공랭 높이, 크기, 사이즈, 장착 높이, 케이스 호환, 호환, LP, LP쿨러, 로우 프로파일, 하향식',
      '램 최대 높이': '램 간섭, 메모리 높이, 램 높이, 호환',
      '부가기능 태그': '특징, 옵션, 온도 표시',
      '주의사항': '단점, 유의사항, 간섭, 참고' }
  };
  // 시트에 있는 값(제조사·칩셋·태그 이름 등)으로도 찾는 조건 — 시트에 새 값이 생기면 저절로 통함
  const COND_AUTO = ["소켓", "칩셋", "칩셋 제조사", "제조사", "타입", "색상", "유통사", "OEM 제조사", "낸드 종류", "낸드 제조사", "컨트롤러 제조사", "사운드칩셋", "모듈러 방식", "80PLUS 등급", "쿨링 등급", "쿨러 종류", "타워", "부가기능 태그", "부가기능"];
  const condKey = t => String(t).toLowerCase().replace(/[\s·.\-\/"]/g, '');
  const COND_UNIT = /^\d+(?:\.\d+)?(w|a|mm|gb|tb|rpm|mhz|ghz|db|gbps|cfm)$/;
  let condVals = { db: null, m: {} };
  function condValues(cat, h) {
    if (!COND_AUTO.includes(h)) return [];
    if (condVals.db !== db) condVals = { db, m: {} };
    const id = cat + '|' + h; if (condVals.m[id]) return condVals.m[id];
    const set = new Set();
    db.items.forEach(it => { if (it.cat === cat) String(fieldValue(it, h) || '').split(/\s*,\s*/).forEach(v => {
      v = v.replace(/\(.*$/, '').trim(); if (!v || /^(없음|불명|특수|-|\?)$/.test(v)) return;
      set.add(condKey(v)); v.split(/[\s·\/]+/).forEach(w => { if (!/^\d/.test(w) && condKey(w).length > 1) set.add(condKey(w)); }); }); });
    return condVals.m[id] = [...set];
  }
  // 조건 h가 검색어 q에 맞는지: 이름에 들어 있거나, 같은 뜻으로 쓰는 말이 q로 시작. 여러 낱말이면 모두 맞아야 함
  function condMatch(cat, h, q) {
    const words = ((COND_SYN[cat] || {})[h] || (COND_SYN[cat] || {})[h.replace(/^.+(?= 라디 )/, '').trim()] || '').split(',').map(condKey).filter(Boolean), name = condKey(h), vals = condValues(cat, h);
    const one = k => !k || name.includes(k) || words.some(w => (k.length < 2 ? w === k : w.startsWith(k))) || (k.length > 1 && vals.some(v => v.startsWith(k)));
    if (one(condKey(q))) return true;
    const parts = q.split(/\s+/).map(condKey).filter(Boolean);
    return parts.length > 1 && parts.every(one);
  }
  function condFinder(cat, names, q) {
    if (!q) return () => true;
    let hit = new Set(names.filter(h => condMatch(cat, h, q)));
    const u = !hit.size && condKey(q).match(COND_UNIT);   // '900W'처럼 숫자+단위만 쳤으면 그 단위를 쓰는 조건
    if (u) hit = new Set(names.filter(h => condMatch(cat, h, u[1])));
    return h => hit.has(h);
  }
  function filterPopover(cols) {
    const have = new Set(cols), used = new Set(state.filters.filter(fDone).map(f => f.h));
    const nm = h => h.replace(/^@/, '');
    const q = String(state.fQ || '').trim().toLowerCase();
    const chip = (h, label) => el('button', { type: 'button', class: 'fchipbtn' + (used.has(h) ? ' used' : ''), title: nm(h), onclick: () => pickFilterCol(h) }, used.has(h) ? '✓ ' : '', label || nm(h));
    const pop = el('div', { class: 'fpop' });
    const big = cols.length >= 20, found = condFinder(state.cat, cols.map(nm), q);
    let search = null;
    if (big) {
      search = el('input', { type: 'search', class: 'fpq', placeholder: '조건 검색 (예: ' + ({ CPU: '코어, 클럭, 내장 그래픽', 메인보드: '전원부, M.2, 팬 헤더', RAM: '클럭, CL, 높이', 그래픽카드: '길이, 두께, 보조전원', SSD: '디램, 낸드, 읽기', 파워서플라이: '용량, 모듈러, 12V-2x6', 케이스: '그래픽카드 길이, 라디, 팬', CPU쿨러: '높이, 라디, 팬', 시스템팬: '크기, 풍량, 소음' }[state.cat] || '이름, 크기, 개수').split(',')[0] + ')', value: state.fQ || '' });   // 12/24: 분류별 예시 (한 단어만 — 좁은 폰에서 잘리지 않게)
      // 1.5.6: 입력칸을 새로 만들면 한글 조합이 끊겨 자모가 분리됨 → 입력칸은 두고 아래 조건 목록만 바꿈
      search.addEventListener('input', () => { state.fQ = search.value; const head = search.parentNode, fresh = filterPopover(cols).firstChild; while (pop.lastChild !== head) pop.lastChild.remove(); pop.append(...[...fresh.children].slice(1)); });
      pop.append(el('div', { class: 'fpqw' }, search));
    }
    const groups = (FGROUPS[state.cat] || []).map(([g, list]) => [g, list]);
    const placed = new Set();
    groups.forEach(([g, list]) => {
      if (list === '@RAD') {
        const rad = RAD_ROWS.flatMap(r => RAD_COLS.map(c => `${r} 라디 ${c}`)).filter(h => have.has(h));
        rad.forEach(h => placed.add(h));
        const hits = rad.filter(h => found(nm(h)));
        if (!hits.length) return;
        const t = el('table', { class: 'fradt' }, el('tr', {}, el('th', {}), ...RAD_COLS.map(c => el('th', { text: c }))),
          ...RAD_ROWS.map(r => el('tr', {}, el('th', { text: r }), ...RAD_COLS.map(c => { const h = `${r} 라디 ${c}`; return el('td', {}, have.has(h) && hits.includes(h) ? chip(h, used.has(h) ? '' : '선택') : ''); }))));
        pop.append(el('div', { class: 'fgrp' }, el('div', { class: 'fgh', text: g }), t));
        return;
      }
      const hs = list.map(x => cols.find(h => nm(h) === x)).filter(Boolean);
      hs.forEach(h => placed.add(h));
      const hits = hs.filter(h => found(nm(h)));
      if (hits.length) pop.append(el('div', { class: 'fgrp' }, el('div', { class: 'fgh', text: g }), el('div', { class: 'fgrid' }, hits.map(h => chip(h)))));
    });
    const rest = cols.filter(h => !placed.has(h) && found(nm(h)));
    if (rest.length) pop.append(el('div', { class: 'fgrp' }, el('div', { class: 'fgh', text: groups.length ? '기타' : '항목' }), el('div', { class: 'fgrid' }, rest.map(h => chip(h)))));
    if (q && pop.querySelectorAll('.fchipbtn').length === 0) pop.append(el('div', { class: 'hint', text: '맞는 조건이 없습니다.' }));
    if (big) setTimeout(() => { const n = root.querySelector('.fpq'); if (n && !state.fQ) n.focus(); }, 0);
    // 1.2.2: 내부 스크롤 없이 처음부터 전부 펼침 (내부 스크롤·페이드는 스크롤바가 생겼다 사라지며 흔들려서 뺌)
    return el('div', { class: 'fpopw' }, pop);
  }
  let fPopWired = false;
  function renderFilters() {
    const cols = filterCols(state.cat);
    state.filters = state.filters || [];
    // 다 채우지 않고 편집도 끝난 조건은 정리
    const keep = state.filters.map((f, i) => fDone(f) || i === state.fEdit);
    const editF = state.fEdit != null ? state.filters[state.fEdit] : null;
    state.filters = state.filters.filter((f, i) => keep[i]);
    state.fEdit = editF ? state.filters.indexOf(editF) : null; if (state.fEdit < 0) state.fEdit = null;
    if (!fPopWired) {
      fPopWired = true;
      document.addEventListener('keydown', e => { if (e.key === 'Escape' && state.fPop) { state.fPop = false; state.fQ = ''; render(); } }, true);
      document.addEventListener('pointerdown', e => { if (!state.fPop) return; const p = e.composedPath(); if (p.some(n => n.classList && (n.classList.contains('fpop') || n.classList.contains('fadd')))) return; state.fPop = false; state.fQ = ''; render(); }, true);
    }
    const box = el('div', { class: 'filters' });
    // 적용된 조건: 얇은 칩 (누르면 고치기, ×로 지우기)
    const done = state.filters.map((f, i) => [f, i]).filter(([f, i]) => fDone(f) && i !== state.fEdit);
    const chipRow = done.length ? el('div', { class: 'fchips' }) : null;
    if (done.length) box.append(chipRow.appendChild(el('span', { style: 'display:contents' }, ...done.map(([f, i]) => el('span', { class: 'fchip' },
      el('button', { type: 'button', class: 'fct', title: '눌러서 고치기', text: filterText(f), onclick: () => { state.fEdit = i; state.fFocus = true; render(); } }),
      el('button', { type: 'button', class: 'x', title: '조건 지우기', text: '×', onclick: () => { state.filters.splice(i, 1); if (state.fEdit != null && state.fEdit > i) state.fEdit--; render(); } }))))).parentNode);
    // 편집 중인 조건
    if (state.fEdit != null) {
      const f = state.filters[state.fEdit], i = state.fEdit;
      if (f.op === 'range') {
        const mk = (k, ph) => { const x = el('input', { class: 'frin', inputmode: 'decimal', placeholder: ph, value: f[k] || '', autocomplete: 'off' });
          x.addEventListener('input', () => { f[k] = x.value; clearTimeout(x._t); x._t = setTimeout(renderSearchResults, 250); });
          x.addEventListener('keydown', e => { if (e.key === 'Enter' && fDone(f)) { e.preventDefault(); state.fEdit = null; render(); } }); return x; };
        const lo = mk('min', '최소'), hiIn = mk('max', '최대');
        box.append(el('div', { class: 'frow frange' }, el('span', { class: 'fname', text: f.h.replace(/^@/, '') }), lo, el('span', { class: 'hint', text: '~' }), hiIn,
          el('button', { class: 'btn sm fdone', text: '완료', onclick: () => { state.fEdit = null; render(); } }),
          el('button', { class: 'x', text: '×', title: '조건 지우기', onclick: () => { state.filters.splice(i, 1); state.fEdit = null; render(); } })));
        const fh = fieldHint(state.cat, f.h); if (fh) box.append(el('div', { class: 'fhint frowhint', text: fh }));
        if (state.fFocus) { state.fFocus = false; setTimeout(() => lo.focus(), 0); }
      } else if (f.tog) {
        const cur = new Set(splitVals(f.v));
        const tg = el('span', { class: 'ftog' }, toggleVals(state.cat, f.h).map(v => el('button', { type: 'button', class: cur.has(v) ? 'on' : '', text: v, onclick: () => {
          if (cur.has(v)) cur.delete(v); else cur.add(v);
          f.v = [...cur].join(', '); render(); } })));
        box.append(el('div', { class: 'frow ftrow' }, el('span', { class: 'fname', text: f.h }), tg,
          el('button', { class: 'btn sm fdone', text: '완료', onclick: () => { state.fEdit = null; render(); } }),
          el('button', { class: 'x', text: '×', title: '조건 지우기', onclick: () => { state.filters.splice(i, 1); state.fEdit = null; render(); } })));
      } else editRow(box, f, i);
    }
    // 1.2.2: 조건 칩이 있으면 '+ 조건 추가'를 칩 줄 끝에 (PC는 같은 줄, 휴대폰은 아래 전체 폭)
    (chipRow && state.fEdit == null ? chipRow : box).append(el('div', { class: 'faddrow' + (chipRow && state.fEdit == null ? ' inl' : '') },
      el('button', { class: 'fadd' + (state.fPop ? ' on' : ''), onclick: () => { state.fPop = !state.fPop; state.fQ = ''; render(); } }, state.fPop ? '조건 고르기 닫기' : '+ 조건 추가'),
      el('button', { class: 'finfo ginfo', text: 'i', title: '스펙 조건 도움말', onclick: openFilterHelp })));
    if (state.fPop) box.append(filterPopover(cols));
    if (!state.filters.length && !state.fPop) box.append(el('div', { class: 'fhint', text: '예) ' + (FILTER_EX[state.cat] || FILTER_EX['메인보드']) }));
    return box;
  }
  // 조건 문구: "M.2: 4개 이상", "칩셋: X870E", "레인 공유 분류: M.2와 메인 슬롯 공유 제외"
  function filterText(f) {
    if (f.op === 'range') {
      const lo = String(f.min || '').trim(), hi = String(f.max || '').trim(), u = x => filterText({ h: f.h, op: 'eq', v: x }).replace(/^[^:]+:\s*/, '');
      const h = f.h.replace(/^@/, '');
      return lo && hi ? `${h}: ${u(lo)} ~ ${u(hi)}` : lo ? `${h} ≥ ${u(lo)}` : `${h} ≤ ${u(hi)}`;
    }
    const h = f.h.replace(/^@/, ''), v = String(f.v).trim();
    let val = v;
    if (h === '보조전원' && /^\d+(\s*\+\s*\d+)*\s*핀?$/.test(v)) val = v.replace(/\s*핀$/, '').replace(/\s*\+\s*/g, '+') + '핀';
    else if (/^\d+(\.\d+)?$/.test(v)) {   // 숫자만 적었으면 그 항목 값에 맞는 단위를 붙임 (개, GB, 원 …)
      if (h === '가격') val = Number(v).toLocaleString() + '원';
      else {
        const sample = db.items.filter(it => it.cat === state.cat).map(it => String(fieldValue(it, f.h))).find(x => /\d/.test(x)) || '';
        const unit = (sample.match(/\d\s*(개|GB|TB|MB|mm|W|A|MHz|M\/T|Gbps|페이즈)/) || [])[1];
        if (unit) val = v + unit;
        else if (/슬롯|개수|헤더/.test(h)) val = v + '개';
      }
    }
    const word = { has: '포함', all: '모두 포함', not: '제외', ge: '이상', le: '이하' }[f.op];
    return `${h}: ${val}${word ? ' ' + word : ''}`;
  }
  const activeFilters = () => (state.filters || []).filter(f => fDone(f));

  // 추천 목록: 점수·가격으로 정렬해서 순위로 보여줌
  function renderRanking(items, cat) {
    const sc = v => { const n = parseFloat(v); return isNaN(n) ? -1 : n; };
    const maxP = Number(String(state.maxPrice || '').replace(/[^\d]/g, '')) || 0, minP = Number(String(state.minPrice || '').replace(/[^\d]/g, '')) || 0;
    let sort = ['rec', 'perf', 'price'].includes(state.sort) ? state.sort : 'rec';
    const noScore = cat === '케이스';
    if (noScore && sort !== 'price') sort = 'price';   // 케이스는 시트에 점수가 없음
    let list = items.filter(passFilters).map(it => ({ it, p: minPrice(it) }))
      .filter(x => !(state.onlyPriced !== false && x.p === null) && !(maxP && (x.p === null || x.p > maxP)) && !(minP && (x.p === null || x.p < minP)));
    const byPrice = (a, b) => (a.p ?? 1e12) - (b.p ?? 1e12);
    const cmp = {
      rec: (a, b) => sc(b.it.rec) - sc(a.it.rec) || sc(b.it.perf) - sc(a.it.perf) || byPrice(a, b),
      perf: (a, b) => sc(b.it.perf) - sc(a.it.perf) || sc(b.it.rec) - sc(a.it.rec) || byPrice(a, b),
      price: byPrice
    }[sort];
    list.sort(cmp);
    currentResults = list.slice(0, 100).map(x => x.it);
    const label = { rec: '추천 점수순', perf: '성능 점수순', price: '낮은 가격순' }[sort];
    const fdesc = activeFilters().map(filterText).join(', ');
    body.append(el('div', { class: 'hint', style: 'padding:8px 12px 0' , text: `${cat || '전체'} ${label}${fdesc ? ` · 조건: ${fdesc}` : ''}${minP || maxP ? ` · ${minP ? won(minP) : ''}~${maxP ? won(maxP) : ''}` : ''} · ${list.length.toLocaleString()}개 중 ${currentResults.length}개` + (noScore ? ' (케이스는 점수가 없어 가격순)' : '') }));
    if (!currentResults.length) { body.append(el('div', { class: 'msg', text: '조건에 맞는 제품이 없습니다. 최대 가격이나 "판매 중인 제품만"을 바꿔 보세요.' })); return; }
    const lv = v => { const n = parseFloat(v); return isNaN(n) ? '' : n < 5 ? 'lo' : n < 7 ? 'mid' : 'hi'; };
    currentResults.forEach((it, i) => {
      const p = minPrice(it);
      if (picsOn()) { body.append(picItem(it, i, String(i + 1), cat ? null : el('span', { class: 'cat', text: it.cat }), scoreBadges(it))); return; }
      body.append(el('div', { class: 'item rank', 'data-idx': String(i) },
        el('span', { class: 'rk', text: String(i + 1) }),
        cat ? null : el('span', { class: 'cat', text: it.cat }),
        el('span', { class: 'nm', text: it.name }),
        it.cat !== '케이스' && (it.perf || it.rec) ? el('span', { class: 'scorebox' },
          el('span', { class: 'sc ' + lv(it.perf), text: '성능 ' + (it.perf || '-') }), el('span', { class: 'sc ' + lv(it.rec), text: '추천 ' + (it.rec || '-') })) : null,
        el('span', { class: 'pr' + (p === null ? ' muted' : ''), text: p === null ? '가격 없음' : (it.prices.length > 1 ? won(p) + '~' : won(p)) }), quickAdd(it)));
    });
  }

  // ----- 견적 저장·비교 -----
  // ----- 부품 비교: 부품 2개 이상을 나란히 놓고 스펙 비교 -----
  const PCMP_KEY = 'pcc_partcmp_v1', PCMP_MAX = 6;
  const loadPartCmp = () => (GM_getValue(PCMP_KEY, []) || []).filter(k => !db || byKey.has(k));
  const inPartCmp = it => loadPartCmp().includes(keyOf(it));
  function togglePartCmp(it) {
    const k = keyOf(it); let l = loadPartCmp();
    l = l.includes(k) ? l.filter(x => x !== k) : [...l, k].slice(-PCMP_MAX);
    GM_setValue(PCMP_KEY, l);
  }
  // 1.2.2: 비교표 칸 내용 — 리포트 주소는 '리포트 보기 ↗', 콘덴서는 1차·2차 줄을 나누고 '1차:'·'2차:'는 회색
  function cmpCell(label, v, seg) {
    const t = String(v == null ? '' : v);
    if (seg && seg.length) { let at = 0; const out = []; for (const [a, b] of seg) { out.push(slotLines(label, t.slice(at, a)), el('span', { class: 'bs', text: t.slice(a, b) })); at = b; } return [...out, slotLines(label, t.slice(at))]; }
    if (/리포트$/.test(label) && /^https?:\/\//.test(t)) return [el('a', { class: 'replink', href: t, target: '_blank', rel: 'noopener noreferrer', title: t, text: '리포트 보기 ↗' })];
    if (label === '콘덴서' && /\d차\s*:/.test(t)) return t.split(/,\s*(?=\d차\s*:)/).map(part => { const m = part.match(/^(\d차\s*:)\s*(.*)$/); return el('div', {}, m ? el('span', { class: 'clab', text: m[1] + ' ' }) : '', m ? m[2] : part); });
    return [slotLines(label, t)];
  }
  // 12/25: 비교표 좌우 순서 바꾸기 (이름 아래 ◀ ▶) — 복사·이미지·링크도 이 순서대로
  const moveBtns = (i, n, go) => n < 2 ? null : el('span', { class: 'mvb' },
    el('button', { class: 'btn ghost sm', title: '왼쪽으로 옮기기', 'aria-label': '왼쪽으로 옮기기', disabled: i === 0 ? '' : null, text: '◀', onclick: () => go(i - 1) }),
    el('button', { class: 'btn ghost sm', title: '오른쪽으로 옮기기', 'aria-label': '오른쪽으로 옮기기', disabled: i === n - 1 ? '' : null, text: '▶', onclick: () => go(i + 1) }));
  function swapPartCmp(a, b) {
    const l = loadPartCmp(), x = l.indexOf(keyOf(a)), y = l.indexOf(keyOf(b)); if (x < 0 || y < 0) return;
    [l[x], l[y]] = [l[y], l[x]]; GM_setValue(PCMP_KEY, l); render();
  }
  function partCmpTable(items, onlyDiff) {
    const t = el('table', { class: 'cmp' });
    t.append(el('tr', {}, el('th', { text: items[0].cat }), ...items.map((it, i) => el('th', {},
      el('a', { href: '#', text: it.name, onclick: e => { e.preventDefault(); state.selected = it; render(); } }), ' ',
      el('button', { class: 'x', text: '×', title: '비교에서 빼기', onclick: () => { togglePartCmp(it); render(); } }),
      el('div', { class: 'mvrow' }, el('button', { class: 'btn ghost sm', text: '견적에 담기', onclick: () => addQuiet(it) }), moveBtns(i, items.length, to => swapPartCmp(it, items[to])))))));
    if (picsOn()) {   // 사진 줄: 제목 줄에 넣으면 스크롤할 때 계속 따라오므로 따로 한 줄. 모두 없으면 줄을 숨김
      const tr = el('tr', { class: 'picr' }, el('th', { text: '사진' })), chk = () => { tr.hidden = !tr.querySelector('.pic:not(.no)'); };
      const boxes = items.map(it => picBox(it, () => chk())); tr.append(...boxes.map(b => el('td', {}, b))); chk(); t.append(tr);
    }
    for (const r of PCC.compareRows(items, onlyDiff))   // 비교표 내용은 core.js 공용 (공유 페이지와 같음)
      t.append(el('tr', { class: r.differ ? 'drow' : '' }, r.label === '추천 점수' ? el('th', {}, r.label + ' ', recInfoBtn(new Set(items.map(it => PCC.recGuideOf(it.rec))))) : r.label === '성능 점수' && perfGuideOf(items[0].cat) ? el('th', {}, r.label + ' ', infoBtn('성능 점수 기준 보기', b => { const tr = b.closest('tr'), nx = tr.nextElementSibling; if (nx && nx.classList.contains('pgr')) { nx.remove(); b.classList.remove('on'); } else { b.classList.add('on'); tr.after(el('tr', { class: 'pgr' }, el('td', { colspan: items.length + 1 }, perfGuideBox(items)))); } })) : el('th', { text: r.label }), ...r.txt.map((v, i) => r.parts ? el('td', { class: ['plist', r.label === '가점 요소' ? 'pl-plus' : 'pl-minus', r.parts[i].length ? '' : 'iss-none'].filter(Boolean).join(' ') }, ...(r.parts[i].length ? r.parts[i].flatMap((x, j) => [j ? ', ' : '', el('span', { class: x.u ? 'uq' : 'cm', text: x.t })]) : [r.txt[i]])) : el('td', { class: [r.best.has(i) ? 'best' : ''].filter(Boolean).join(' '), style: slotStyle(r.label) }, ...cmpCell(r.label, v, r.seg && r.seg[i])))));   // 1.1.31: 이슈 '없음'은 옅게, 있으면 빨강
    return t;
  }
  // 1.2.0: 파워 계산 '부품 바로 담기'·부품 비교 검색창을 부품 검색 탭과 같은 모양으로 (돋보기·지우기 × + 5×2 분류 칸)
  //   분류 칸은 data-cat을 쓰지 않음(루트 클릭 처리가 data-cat을 부품 검색 탭 분류 변경으로 잡음) → 자체 클릭 처리
  function miniSearch({ cats, cur, q, placeholder, onCat, onInput }) {
    const inp = el('input', { type: 'search', placeholder, value: q || '' });
    const clr = el('button', { class: 'sclear', title: '지우기', text: '×' });
    clr.hidden = !inp.value;
    clr.addEventListener('click', () => { inp.value = ''; clr.hidden = true; onInput(''); inp.focus(); });
    let t; inp.addEventListener('input', () => { clr.hidden = !inp.value; clearTimeout(t); t = setTimeout(() => onInput(inp.value), 200); });
    const grid = el('div', { class: 'chips catgrid' }, cats.map(c => {
      const b = el('button', { class: 'chip' + (c === cur ? ' on' : ''), text: c });
      b.addEventListener('click', e => { e.stopPropagation(); grid.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); onCat(c); });
      return b;
    }));
    return { inp, node: el('div', {}, el('div', { class: 'sbox' }, el('span', { class: 'sicon', text: '⌕' }), inp, clr), grid) };
  }
  function renderParts() {
    const items = loadPartCmp().map(k => byKey.get(k)).filter(Boolean);
    state.pcmpDiff = state.pcmpDiff || false;
    const chk = el('input', { type: 'checkbox', style: 'accent-color:var(--tc);width:15px;height:15px;margin:0' }); chk.checked = state.pcmpDiff;
    chk.addEventListener('change', () => { state.pcmpDiff = chk.checked; render(); });
    controls.replaceChildren(el('div', { class: 'btnrow aic' }, el('button', { class: 'btn cmpfind', text: '+ 비교할 부품 찾기', title: '부품 검색 탭에서 비교표에 담을 부품 고르기', onclick: enterCmpMode })),   // 12/24: 검색 줄 대신 부품 검색 탭의 비교 추가 모드로
      el('div', { class: 'btnrow aic' },
      items.length ? el('button', { class: 'btn ghost sm', text: '모두 빼기', onclick: () => { GM_setValue(PCMP_KEY, []); render(); } }) : null,
      items.length > 1 ? el('button', { class: 'btn sm', text: '비교표 복사', onclick: () => { const ts = [...body.querySelectorAll('table.cmp')]; const cl = ts.map(t => { const c = t.cloneNode(true); c.querySelectorAll('button, tr.picr').forEach(b => b.remove()); return c; });   // 1.1.30: '견적에 담기' 버튼 글자 빼기
        copyText(cl.map(t => [...t.rows].map(r => [...r.cells].map(c => c.textContent.trim()).join('\t')).join('\n')).join('\n\n'), cl.map(t => t.outerHTML).join('<br>')); showToast('비교표를 복사했습니다.', 1800); } }) : null,
      items.length > 1 ? el('button', { class: 'btn ghost sm', text: '이미지 저장', onclick: () => compareImage(items, 'save') }) : null,
      items.length > 1 && window.ClipboardItem && navigator.clipboard && navigator.clipboard.write && !isTouch ? el('button', { class: 'btn ghost sm', text: '이미지 복사', onclick: () => compareImage(items, 'copy') }) : null,
      items.length > 1 ? el('button', { class: 'btn ghost sm', text: '링크로 공유', title: '만료 없는 비교표 링크', onclick: () => compareLink(items) }) : null,
      items.length > 1 ? el('label', { class: 'difflbl' }, chk, '다른 항목만') : null,   // 1.1.31: 일반 글자색
      // 12/24: 범례를 두 줄 + 표와 같은 색 견본으로 (괄호 설명은 노란 줄에 붙여 한 덩어리로 줄바꿈)
      el('div', { class: 'cmplegend' },
        el('span', { class: 'sw best' }), el('span', {}, '가장 좋은 값 ', el('span', { class: 'nowrap' }, '(가격·점수·스펙)')),
        el('span', { class: 'sw diff' }), el('span', {}, '제품마다 다른 항목 ', el('span', { class: 'nowrap' }, '(가점·감점·이슈는 다른 항목만)')))));
    if (items.length < 2) {
      body.append(el('div', { class: 'msg', text: (items.length ? `지금 ${items.length}개를 담았습니다. ` : '') + '"+ 비교할 부품 찾기"를 눌러 부품을 고르세요. 부품 검색 탭 목록의 "담기 ▾"나 부품 상세에서도 담을 수 있습니다.\n2개 이상 담으면 스펙을 나란히 비교합니다. (최대 ' + PCMP_MAX + '개)' }));
      if (items.length) body.append(el('div', { class: 'cmpwrap' }, partCmpTable(items, false)));
      return;
    }
    // 분류가 섞여 있으면 분류별로 표를 나눔
    for (const cat of CAT_ORDER) {
      const g = items.filter(it => it.cat === cat);
      if (!g.length) continue;
      if (g.length === 1) body.append(el('div', { class: 'hint', style: 'padding:8px 0 4px', text: `${cat}는 1개만 담겨 있어요. 같은 분류를 하나 더 담으면 나란히 비교합니다.` }));
      body.append(el('div', { class: 'cmpwrap' }, partCmpTable(g, state.pcmpDiff && g.length > 1)));
    }
  }

  const SAVED_KEY = 'pcc_saved_v1', SAVED_MAX = 50;
  const loadSaved = () => GM_getValue(SAVED_KEY, []) || [];
  const storeSaved = list => GM_setValue(SAVED_KEY, list.slice(0, SAVED_MAX));
  const savedById = id => (id ? loadSaved().find(s => s.id === id) : null);
  const numOf = v => { const d = String(v || '').replace(/[^\d]/g, ''); return d ? Number(d) : 0; };
  const shortName = it => it.name.replace(/^(AMD|인텔)\s*/, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/^(라이젠\d-\d세대|코어\s*울트라\d?\s*시리즈\d|코어i\d-\d+세대)\s*/, '');
  // 12/26: 액세서리 직접 추가 — 목록에 없는 제품(스트리머 케이블, 유니버설 스크린 등)을 이름·1개 가격·개수로 적음
  //   총합에만 더하고 점수·판정·호환성·전력에는 넣지 않음. 저장 모양 { n: 이름, p: 1개 가격(안 적었으면 null), c: 개수 }
  //   나중에 시트에 액세서리 탭이 생기면 여기에 제품 열쇠(k)를 더해 같은 칸을 그대로 쓰면 됨
  const EX_MAX = 20;
  function exOf(b) { return (Array.isArray(b.extras) ? b.extras : []).filter(x => x && (String(x.n || '').trim() || x.p != null)).slice(0, EX_MAX)
    .map(x => { const a = accOf(x), q = a && accPrice(a, x.o), l = a && a.prices.length > 1 ? accOpt(a, x.o) : '';   // 01/01: 시트 제품이면 가격은 지금 데이터로
      return { n: a ? a.name + (l ? ` (${l})` : '') : String(x.n || '').trim() || '이름 없는 액세서리', p: typeof x.p === 'number' ? x.p : a ? q : null, c: x.c > 1 ? x.c : 1, a: a || null, m: typeof x.p === 'number' }; }); }
  // 시트 제품: x.k = 이름, x.o = 옵션(색상·컨트롤러 포함 여부), x.p = 직접 고친 가격(없으면 다나와 최저가), x.l = 이 줄을 만든 사양 글
  const accOf = x => (x && x.k && accMap.get(x.k)) || null;
  const accPrice = (a, o) => { const q = a.prices.find(z => z.opt === o) || a.prices[0]; return q && q.price != null ? q.price : null; };
  const accOpt = (a, o) => { const z = a.prices.find(y => y.opt === o) || a.prices[0], ctl = (a.ctrl.match(/^(\S+?)만 포함/) || [])[1]; return !z ? '' : ctl ? (z.opt.includes(ctl) ? '컨트롤러 포함' : '컨트롤러 미포함') : z.opt; };
  const accRows = b => exOf(b).filter(x => x.a).map(x => ({ a: x.a, c: x.c }));   // 단자 확인용
  const accNew = (a, o, c, l) => ({ n: a.name, p: null, c: c || 1, k: a.name, o: o || (a.prices[0] || {}).opt || '', ...(l ? { l } : {}) });
  // 사양 글에서 찾은 액세서리를 담음. 같은 글을 다시 찾으면 그 줄에서 나온 것은 고친 내용(개수·가격·제품)을 살려 그대로 두고, 직접 추가한 것은 건드리지 않음
  function addAccHits(hits, again) {
    const cur = (Array.isArray(build.extras) ? build.extras : []).filter(x => String(x.n || '').trim() || x.p != null), lines = new Set(hits.map(h => h.line));
    const keep = again ? cur.filter(x => !x.l || lines.has(x.l)) : cur, have = new Set(keep.map(x => x.l).filter(Boolean));
    const mine = new Set(keep.filter(x => !x.l).flatMap(x => x.k || [x.n, ...PCC.accFromText(db, x.n).hits.filter(h => h.a).map(h => h.a.name)]));   // 직접 담아 둔 것과 겹치면 다시 안 담음
    const add = hits.filter(h => !have.has(h.line) && !mine.has(h.a ? h.a.name : h.n)).map(h => (h.a ? accNew(h.a, h.opt, h.c, h.line) : { n: h.n, p: null, c: h.c, l: h.line }));
    if (add.length || keep.length !== cur.length) build.extras = [...keep, ...add].slice(0, EX_MAX);
    return add.length;
  }
  const accGpu = ms => { const m = ms.find(x => x.cands.length && x.cands[0].it.cat === '그래픽카드'); return m ? m.cands[0].it : null; };
  // 이름 칸 아래 제품 목록
  function accDrop(name, pick) {
    const box = el('div', { class: 'exdrop', hidden: true }); let L = [], at = -1;
    const mark = () => [...box.children].forEach((b, i) => { b.classList.toggle('on', i === at); if (i === at) b.scrollIntoView({ block: 'nearest' }); });
    const show = () => {
      L = PCC.accSearch(db, name.value); at = -1;
      box.replaceChildren(...L.map(a => { const q = a.prices.map(z => z.price).filter(z => z != null);
        return el('button', { type: 'button', tabindex: '-1', onclick: () => pick(a) }, el('span', { class: 'an' }, el('b', { text: a.name }), el('span', { class: 'hint', text: a.conn + ' · ' + a.color })), el('span', { class: 'ap', text: q.length ? won(Math.min(...q)) : '판매 정보 없음' })); }));
      box.hidden = !L.length;
    };
    box.addEventListener('mousedown', e => e.preventDefault());   // 목록을 눌러도 이름 칸의 초점이 남게
    return { box, show, hide: () => { box.hidden = true; at = -1; }, key: e => {
      if (box.hidden) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { at = (at + (e.key === 'ArrowDown' ? 1 : L.length) + (at < 0 && e.key === 'ArrowUp' ? 0 : 0)) % L.length; if (at < 0) at = L.length - 1; mark(); return true; }
      if (e.key === 'Enter' && at >= 0) { pick(L[at]); return true; }
      if (e.key === 'Escape') { box.hidden = true; at = -1; return true; }
      return false; } };
  }
  const exSum = l => l.reduce((a, x) => a + (x.p || 0) * x.c, 0);
  const exName = x => x.n + (x.c > 1 ? ` × ${x.c}` : '');
  const exPrice = x => (x.p == null ? (x.a ? '판매 정보 없음' : '가격 미입력') : won(x.p * x.c));
  function renderExtras() {
    const box = el('div', { class: 'part exbox' }), L = Array.isArray(build.extras) ? build.extras : [];
    const add = el('button', { class: 'btn ghost sm', text: '+ 액세서리 추가', onclick: () => {
      const cur = Array.isArray(build.extras) ? build.extras : [];
      if (cur.length >= EX_MAX) { showToast(`액세서리는 ${EX_MAX}개까지 적을 수 있습니다.`, 1800); return; }
      build.extras = [...cur, { n: '', p: null, c: 1 }]; saveBuild(); render();
      const a = root.querySelectorAll('.exrow .exname'); if (a.length) a[a.length - 1].focus();
    } });
    box.append(el('div', { class: 'exh' }, el('span', { class: 'cat', text: '액세서리' }),
      el('span', { class: 'hint', text: !accMap.size ? (L.length ? '적은 가격은 총합에만 더합니다' : '목록에 없는 제품을 직접 적습니다') : L.length ? '총합에만 더합니다. 목록에 없으면 이름과 가격을 직접 적으세요' : 'ARGB 케이블, 보조 화면 등을 찾아 담거나 직접 적습니다' }), add));
    // 가격·개수를 바꿔도 이 칸은 다시 그리지 않고 합계만 새로 그림 (가격을 적고 바로 누른 버튼이 씹히지 않게)
    const refresh = () => { saveBuild(); const t = root.querySelector('.sum.totals'); if (t) t.replaceWith(renderSum()); };
    L.forEach(x => {
      const name = el('input', { class: 'exname', placeholder: accMap.size ? '제품 검색 (예: 스트리머 24핀)' : '이름 (예: 리안리 스트리머 24핀)', value: (accOf(x) || x).n || x.n || '', maxlength: '60', enterkeyhint: 'next', autocomplete: 'off' });
      let acc = accOf(x);
      const drop = accMap.size ? accDrop(name, a => { name.value = a.name; name.blur(); Object.assign(x, accNew(a, '', x.c, x.l)); saveBuild(); render(); }) : null;
      if (drop) { name.addEventListener('focus', () => { if (!acc) drop.show(); }); name.addEventListener('click', () => { if (drop.box.hidden) drop.show(); }); name.addEventListener('blur', () => setTimeout(drop.hide, 150)); }
      // 담은 제품의 이름을 고치면 직접 적는 줄로 바뀜 (가격은 비움)
      const free = () => { if (!acc) return; acc = null; delete x.k; delete x.o; x.p = null; info.replaceChildren(); opt.replaceChildren(); opt.hidden = true; pb.replaceWith(pb = price()); showSub(); refresh(); };
      let composing = false;
      name.addEventListener('compositionstart', () => { composing = true; }); name.addEventListener('compositionend', () => { composing = false; });
      name.addEventListener('input', () => { x.n = name.value; free(); if (drop) drop.show(); }); name.addEventListener('change', () => { x.n = name.value.trim(); saveBuild(); });
      name.addEventListener('keydown', e => { if (drop && !composing && !e.isComposing && drop.key(e)) { e.preventDefault(); e.stopPropagation(); return; } if (e.key === 'Enter' && !composing && !e.isComposing) { if (drop) drop.hide(); e.preventDefault(); const i = row.querySelector('.wonbox input'); if (i) { i.focus(); i.select(); } } });
      const cnt = el('select', { title: '액세서리 개수' }, Array.from({ length: Math.max(10, x.c || 1) }, (_, i) => i + 1).map(n => el('option', { value: n, selected: n === (x.c || 1), text: n + '개' })));
      const sub = el('span', { class: 'hint exsub' }), showSub = () => { const v = typeof x.p === 'number' ? x.p : acc ? accPrice(acc, x.o) : null; sub.textContent = (acc && typeof x.p === 'number' ? '가격 직접 입력 ' : '') + (x.c > 1 && v ? `합계 ${won(v * x.c)}` : ''); };
      cnt.addEventListener('change', () => { x.c = Number(cnt.value); showSub(); if (acc) { saveBuild(); render(); } else refresh(); });   // 시트 제품은 단자 확인도 다시
      // 적는 동안에도 값을 바로 담아 둠 — 가격을 적자마자 다른 버튼을 눌러 다시 그려져도 칸이 비지 않게
      const price = () => { const was = x.p, auto = acc ? accPrice(acc, x.o) : null, take = raw => { x.p = /\d/.test(raw) ? parseWon(raw) : null; if (acc && x.p === auto) x.p = null; };   // 시트 제품은 비우면 다나와 최저가로 돌아감
        const b = wonInput({ placeholder: acc && auto == null ? '판매 정보 없음' : '예: 4만', title: acc ? '1개 가격 (다나와 최저가, 직접 고칠 수 있음)' : '1개 가격', value: typeof x.p === 'number' ? x.p.toLocaleString('ko-KR') : auto != null ? auto.toLocaleString('ko-KR') : '',
          onCommit: raw => { take(raw); b.replaceWith(pb = price()); showSub(); refresh(); }, onCancel: () => { x.p = was; b.replaceWith(pb = price()); showSub(); } });
        b.input.addEventListener('input', () => take(b.input.value)); return b; };
      const opt = el('select', { title: '옵션', hidden: !(acc && acc.prices.length > 1) }, acc && acc.prices.length > 1 ? acc.prices.map(z => el('option', { value: z.opt, selected: z.opt === (x.o || acc.prices[0].opt), text: accOpt(acc, z.opt) })) : []);
      opt.addEventListener('change', () => { x.o = opt.value; x.p = null; saveBuild(); render(); });
      const info = el('div', { class: 'exinfo hint' });
      if (acc) info.append(el('span', { text: [acc.conn, acc.size, acc.ctrl && /미포함|별매/.test(acc.ctrl) && /별매/.test(acc.ctrl) && acc.prices.length < 2 ? '컨트롤러 별매' : ''].filter(Boolean).join(' · ') }), acc.link ? el('a', { href: acc.link, target: '_blank', rel: 'noopener', text: '다나와' }) : '');
      else if (x.l && accMap.size) info.append(el('span', { text: '사양 글에서 찾았지만 목록의 어떤 제품인지 정하지 못했습니다. 이름을 눌러 고르거나 가격을 직접 적어 주세요.' }));
      let pb = price();
      const row = el('div', { class: 'exrow' }, name, el('span', { class: 'exr' }, sub, opt, cnt, pb,
        el('button', { class: 'x', title: '액세서리 빼기', text: '×', onclick: () => { build.extras = (build.extras || []).filter(y => y !== x); saveBuild(); render(); } })), info, drop ? drop.box : null);
      showSub(); box.append(row);
    });
    return box;
  }
  // 견적 하나의 합계·점수·호환성 (가격은 지금 데이터 기준으로 다시 계산)
  function buildStats(b) {
    const rows = (b.rows || []).filter(r => byKey.get(r.key));
    const parts = rows.reduce((s, r) => s + (rowPrice(r) || 0), 0);
    const ex = exOf(b), exS = exSum(ex), asm = asmCalc(b), total = parts + exS + (asm ? asm.fee : 0);
    const missing = rows.filter(r => rowPrice(r) == null).length;
    const sale = numOf(b.sale), disc = numOf(b.discount), real = Math.max(0, sale - disc);
    const cr = rows.map(r => ({ it: byKey.get(r.key), count: r.count || 1, opt: r.opt, pos: r.pos || '', rfan: r.rfan || '', main: !!r.main }));
    const checks = PCC.checkBuild(cr, { psu: b.psu, acc: accRows(b) });
    return { rows, parts, ex, exS, asm, total, missing, sale, disc, real, diff: sale ? total - real : null, avg: PCC.averageScores(cr, avgMode()),
      bad: checks.filter(x => x.level === 'bad').length, warn: checks.filter(x => x.level === 'warn').length, checks };
  }
  function autoName(b) {
    const one = cat => { const r = b.rows.find(x => x.cat === cat); const it = r && byKey.get(r.key); return it ? shortName(it) : ''; };
    const gpu = b.rows.filter(x => x.cat === '그래픽카드').map(x => byKey.get(x.key)).filter(Boolean)
      .map(git => (git.name.match(/(RTX|GTX|RX|ARC)\s*[A-Z]?\d{3,4}(\s*(Ti|XTX|XT|SUPER|GRE))*/i) || [''])[0] || shortName(git)).join(' + ');   // 12/25: 2종이면 'RTX 5080 + RTX 5060 Ti'
    return [one('CPU'), gpu, numOf(b.sale) ? won(numOf(b.sale)) : ''].filter(Boolean).join(' · ') || '견적';
  }
  // 1.2.2: 새로 저장할 때 견적 이름 입력 (비우면 지금처럼 자동 이름)
  function askSaveName(btn, asNew) {
    const grp = btn.closest('.savegrp'); const old = grp.querySelector('.savepop'); if (old) { old.remove(); return; }
    const inp = el('input', { class: 'savename', placeholder: autoName(build), title: '비워 두면 흐린 글씨의 이름으로 저장', maxlength: '60', enterkeyhint: 'done' });
    let composing = false;
    const done = () => { pop.remove(); saveCurrent(asNew, inp.value); };
    inp.addEventListener('compositionstart', () => { composing = true; }); inp.addEventListener('compositionend', () => { composing = false; });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !composing && !e.isComposing) { e.preventDefault(); done(); } else if (e.key === 'Escape') pop.remove(); });
    const pop = el('div', { class: 'savepop' }, inp, el('div', { class: 'btnrow jend mt6' },
      el('button', { class: 'btn ghost sm', text: '취소', onclick: () => pop.remove() }), el('button', { class: 'btn sm', text: '저장', onclick: done })));
    grp.append(pop); setTimeout(() => inp.focus(), 0);
  }
  function saveCurrent(asNew, nameIn) {
    const list = loadSaved();
    const snap = JSON.parse(JSON.stringify({ rows: build.rows, misses: build.misses, text: build.text, sale: build.sale, discount: build.discount, extras: (build.extras || []).filter(x => String(x.n || '').trim() || x.p != null), asm: asmOn(build), asmOs: !!build.asmOs, asmCustom: build.asmCustom ?? null, psu: build.psu || null }));
    const total = buildStats(build).total;
    const old = !asNew && build.savedId && list.find(s => s.id === build.savedId);
    if (old) {
      Object.assign(old, { build: snap, savedAt: Date.now(), totalAtSave: total, dataVersion: db.rules.version });
      list.splice(list.indexOf(old), 1); list.unshift(old);
      storeSaved(list); showToast('저장한 견적을 덮어썼습니다: ' + old.name, 2000);
    } else {
      const item = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: String(nameIn || '').trim().slice(0, 60) || autoName(build), savedAt: Date.now(),
        url: location.href, pageTitle: document.title.slice(0, 120), build: snap, totalAtSave: total, dataVersion: db.rules.version };
      list.unshift(item); storeSaved(list); build.savedId = item.id; saveBuild();
      showToast(`견적을 저장했습니다 (${list.length}/${SAVED_MAX}). "저장한 견적" 탭에서 비교할 수 있습니다.`, 2400);
    }
    render();
  }
  // 1.2.2: 예전에 찾아 둔 견적 다시 판단 — 데이터를 불러올 때·저장한 견적을 열 때
  //   부품은 바꾸지 않음. '확인 필요'만 지금 엔진으로 다시 정하고, 지금 엔진이 다른 부품을 찾으면 '바꾸기' 안내(row.suggest)만 띄움
  //   후보 목록에서 직접 고른 줄(row.picked)·읽은 글자 없이 직접 담은 줄은 건드리지 않음
  function recheckBuild(b) {
    if (!db || !b || !Array.isArray(b.rows)) return false;
    let changed = false;
    for (const r of b.rows) {
      if (!r.line || r.picked) continue;
      let m = null;
      try { m = PCC.matchText(db, r.line).find(x => x.cands && x.cands.length && x.cands[0].it.cat === r.cat); } catch (e) {}
      if (!m) continue;
      const top = keyOf(m.cands[0].it);
      if (top === r.key) {
        const ck = !!m.check; if (!!r.check !== ck || r.suggest) { r.check = ck; r.suggest = null; changed = true; }
      } else if (top !== r.suggestNo && r.suggest !== top) { r.suggest = top; changed = true; }
    }
    return changed;
  }
  function loadIntoBuild(s) {
    build = Object.assign({ text: '', rows: [], misses: [], sale: '', discount: '' }, JSON.parse(JSON.stringify(s.build)), { savedId: s.id });
    recheckBuild(build);
    saveBuild(); state.mode = 'build'; state.compare = null; render();
  }
  const fmtDate = t => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  function renderSaved() {
    const list = loadSaved();
    if (state.compare) { renderCompare(state.compare.map(id => list.find(s => s.id === id)).filter(Boolean)); return; }
    state.pick = (state.pick || []).filter(id => list.some(s => s.id === id));
    const cmpBtn = el('button', { class: 'btn sm',
      onclick: () => { if (state.pick.length >= 2) { state.compare = state.pick.slice(0, 4); render(); } } });
    // 1.2.2: 삭제는 견적마다 두 번 누르기 대신 — 고른 견적을 '선택한 견적 삭제'로 한꺼번에, 가운데 확인창
    const delBtn = el('button', { class: 'btn ghost sm delsel', onclick: () => {
      const ids = state.pick.slice(), names = list.filter(s => ids.includes(s.id)).map(s => '· ' + s.name);
      confirmBox('견적 삭제', `고른 견적 ${ids.length}개를 지울까요? 지운 견적은 되돌릴 수 없습니다.\n` + names.join('\n'), '삭제', () => {
        storeSaved(loadSaved().filter(x => !ids.includes(x.id))); state.pick = []; render(); showToast(`견적 ${ids.length}개를 지웠습니다.`, 1500);
      });
    } });
    const pickHint = el('span', { class: 'hint' });
    // 12/25: 체크할 때마다 견적을 전부 다시 계산하지 않고 버튼 숫자와 안내만 바꿈
    const syncPick = () => {
      const k = state.pick.length;
      cmpBtn.textContent = `선택한 견적 비교 (${k})`; cmpBtn.disabled = k < 2 || k > 4;
      delBtn.textContent = `선택한 견적 삭제 (${k})`; delBtn.disabled = !k;
      pickHint.textContent = k > 4 ? '비교는 4개까지입니다. 삭제는 고른 만큼 한 번에 지울 수 있습니다.' : '2~4개를 골라 비교합니다. 먼저 체크한 견적이 왼쪽에 나옵니다. 가격은 지금 데이터로 다시 계산합니다.';
    };
    syncPick();
    controls.replaceChildren(el('div', { class: 'btnrow aic' }, cmpBtn, delBtn, pickHint));
    if (!list.length) { body.append(el('div', { class: 'msg', text: '저장한 견적이 없습니다.\n계산기 탭에서 부품을 찾은 뒤 "견적 저장"을 누르면 여기에 모입니다.' + (__pccSiteRun ? '\n저장한 견적은 이 브라우저에만 저장됩니다.' : '') })); return; }
    list.forEach(s => {
      const st = buildStats(s.build);
      const chk = el('input', { type: 'checkbox' }); chk.checked = state.pick.includes(s.id);
      chk.addEventListener('change', () => {
        if (chk.checked) state.pick.push(s.id);   // 1.2.2: 삭제도 고른 견적으로 하므로 고르는 개수 제한은 없앰 (비교 버튼은 2~4개일 때만)
        else state.pick = state.pick.filter(x => x !== s.id);
        syncPick();
      });
      const name = editableText(s.name, v => { const L = loadSaved(); const t = L.find(x => x.id === s.id); if (t && v.trim()) { t.name = v.trim(); storeSaved(L); } render(); }, 'grow');
      const priceTxt = [`부품 합계 ${won(st.parts)}` + (st.missing ? ` (가격 없음 ${st.missing})` : '') + (st.ex.length ? ` + 액세서리 ${won(st.exS)}` : '') + (st.asm ? ` + 조립비 ${won(st.asm.fee)}` : ''),
        st.sale ? `판매가 ${won(st.sale)}` + (st.disc ? ` → 체감가 ${won(st.real)}` : '') : '',
        st.diff != null ? (st.diff >= 0 ? `부품보다 ${won(st.diff)} 저렴` : `부품보다 ${won(-st.diff)} 비쌈`) : ''].filter(Boolean).join(' · ');
      const changed = s.totalAtSave != null && s.totalAtSave !== st.total ? ` (저장 당시 ${won(s.totalAtSave)})` : '';
      body.append(el('div', { class: 'saved' },
        el('div', { class: 'srow' }, chk, name),
        el('div', { class: 'sub2', text: priceTxt + changed }),
        el('div', { class: 'sub2' }, `평균 ${avgText(st.avg)} · `,
          el('span', { class: st.bad ? 'bad' : st.warn ? 'warnc' : 'good', text: st.bad ? `호환성 문제 ${st.bad}` + (st.warn ? `, 주의 ${st.warn}` : '') : st.warn ? `호환성 주의 ${st.warn}` : '호환성 이상 없음' }),
          ` · ${fmtDate(s.savedAt)} 저장`),
        el('div', { class: 'btnrow mt4' },
          el('button', { class: 'btn ghost sm', text: '불러오기', onclick: () => loadIntoBuild(s) }),
          /^https?:/.test(s.url) ? el('a', { class: 'info', href: s.url, target: '_blank', rel: 'noopener noreferrer', title: s.pageTitle || s.url, text: '판매 페이지' }) : null)));
    });
  }
  // 1.2.2: 삭제 확인은 두 번 누르기(오른쪽 아래 안내) 대신 화면 가운데 확인창
  function confirmBox(title, msg, okText, onOk) {
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    const close = () => { m.remove(); document.removeEventListener('keydown', key, true); };
    const ok = () => { close(); onOk(); };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === 'Enter') { e.preventDefault(); ok(); } };
    const okBtn = el('button', { class: 'btn sm danger', text: okText, onclick: ok });
    const m = el('div', { class: 'notes-modal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box', style: 'max-width:360px' },
        el('div', { class: 'notes-hd' }, el('b', { text: title }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        el('div', { style: 'padding:4px 0 12px;line-height:1.5;white-space:pre-line;max-height:50vh;overflow-y:auto', text: msg }),
        el('div', { class: 'btnrow jend' }, el('button', { class: 'btn ghost sm', text: '취소', onclick: close }), okBtn)));
    panel.append(m); pinModal(m); document.addEventListener('keydown', key, true); setTimeout(() => okBtn.focus(), 0);
  }

  // 12/25: 견적 비교 배경색 — 같은 부품(제품·옵션·개수)끼리 같은 색, 다르면 왼쪽부터 노랑·파랑·보라·주황. 모두 같은 줄과 '없음'은 흰색 (화면·이미지·표 복사 공용)
  const EST_TONES = ['#fff8e1', '#e6f1fc', '#f1e9fb', '#fdeadf'];
  const estKeys = cells => cells.map(c => c.map(r => r.key + '|' + (r.opt || '') + '|' + (r.count || 1)).sort().join(','));
  const estTones = keys => { const u = [...new Set(keys.filter(Boolean))]; return new Set(keys).size < 2 ? keys.map(() => '') : keys.map(k => (k ? EST_TONES[u.indexOf(k)] || '' : '')); };
  function renderCompare(items0) {
    const items = items0.map(s => ({ ...s, build: { ...s.build, rows: gpuFirst(s.build.rows || []) } }));
    const stats = items.map(s => buildStats(s.build));
    controls.replaceChildren(el('div', { class: 'btnrow aic' },
      el('button', { class: 'btn ghost sm', text: '← 목록으로', onclick: () => { state.compare = null; render(); } }),
      el('button', { class: 'btn sm', text: '비교표 복사', title: '커뮤니티 글쓰기 편집기에 표로 붙여넣기', onclick: () => { copyText(compareText(items, stats), compareHtml(items, stats)); showToast('비교표를 복사했습니다.', 1800); } }),
      el('button', { class: 'btn ghost sm', text: '이미지 복사/저장', title: '견적 비교표·상세 스펙 비교를 이미지로 저장/복사', onclick: () => estShareMenu(items, stats) }),
      el('button', { class: 'btn ghost sm', text: '링크로 공유', title: '견적 비교표·상세 스펙 비교를 만료 없는 링크로', onclick: () => estShareMenu(items, stats, 'link') }),
      el('span', { class: 'hint', text: '배경색이 같으면 같은 부품 (모두 같으면 흰색) · 초록색: 가장 좋은 값' })));
    const t = el('table', { class: 'cmp estcmp' });
    t.append(el('tr', {}, el('th', { text: '' }), ...items.map((s, i) => el('th', {}, el('span', { class: 'enm', text: s.name }), el('div', { class: 'mvrow' }, moveBtns(i, items.length, to => { const ids = items.map(x => x.id); [ids[i], ids[to]] = [ids[to], ids[i]]; state.compare = ids; render(); }))))));
    // 부품 줄
    for (const cat of CAT_ORDER) {
      const cells = stats.map(st => st.rows.filter(r => r.cat === cat));
      if (cells.every(c => !c.length)) continue;
      const tone = estTones(estKeys(cells));
      t.append(el('tr', {}, el('th', { text: cat }), ...cells.map((rs, ci) => el('td', { class: tone[ci] ? 'diff tn' + EST_TONES.indexOf(tone[ci]) : '' }, ...(rs.length ? rs.map(r => {
        const it = byKey.get(r.key), p = rowPrice(r);
        const nm = it.name + (r.opt && r.cat !== 'SSD' && !it.name.includes(r.opt) ? ' ' + optText(it, r.opt) : '') + rowQty(r);
        const gn = cat === '그래픽카드' && rs.length > 1 ? el('span', { class: 'gtag' + (r === rs[0] ? '' : ' sub2'), text: r === rs[0] ? '주' : '보조' }) : cat === 'SSD' && rs.length > 1 ? (m => el('span', { class: 'gtag' + (m ? '' : ' sub2'), text: m ? '주' : '보조' }))(PCC.mainSsd(rs.map(x => ({ it: byKey.get(x.key), main: !!x.main, x }))).x === r) : null;   // 12/25, 12/28 SSD
        return el('div', { class: 'cp' }, el('div', { class: 'cn' }, gn, gn ? ' ' : null, nm),
          el('div', { class: 'cs', text: [p == null ? '가격 없음' : won(p) + altTag(r), it.cat !== '케이스' && (it.perf || it.rec) ? `성능 ${estPerf(r, rs) || '-'} · 추천 ${it.rec || '-'}` : ''].filter(Boolean).join(' · ') }));
      }) : [el('span', { text: '없음' })])))));
    }
    if (stats.some(s => s.ex.length)) t.append(el('tr', {}, el('th', { text: '액세서리' }), ...stats.map(s => el('td', {}, ...(s.ex.length ? s.ex.map(x => el('div', { class: 'cp' }, el('div', { class: 'cn', text: exName(x) }), el('div', { class: 'cs', text: exPrice(x) }))) : [el('span', { text: '없음' })])))));
    // 요약 줄: best = 'min' | 'max'
    const sumRow = (label, vals, fmt, best) => {
      const nums = vals.filter(v => v != null && !isNaN(v));
      const target = best && nums.length > 1 ? (best === 'min' ? Math.min(...nums) : Math.max(...nums)) : null;
      t.append(el('tr', { class: 'sumr' }, el('th', { text: label }), ...vals.map(v => el('td', { class: target != null && v === target ? 'best' : '', text: v == null ? '-' : fmt(v) }))));
    };
    sumRow('부품 합계', stats.map(s => s.parts), won, null);   // 부품 구성이 달라서 합계가 낮다고 더 좋은 건 아님
    if (stats.some(s => s.ex.length)) sumRow('액세서리 합계', stats.map(s => (s.ex.length ? s.exS : null)), won, null);
    if (stats.some(s => s.asm)) sumRow('조립비', stats.map(s => (s.asm ? s.asm.fee : null)), won, null);
    if (stats.some(s => s.asm || s.ex.length)) sumRow('총합', stats.map(s => s.total), won, null);
    if (stats.some(s => s.sale)) {
      sumRow('판매가', stats.map(s => s.sale || null), won, 'min');
      if (stats.some(s => s.disc)) sumRow('체감가', stats.map(s => s.sale ? s.real : null), won, 'min');
      sumRow('총합 대비', stats.map(s => (s.diff == null ? null : s.diff)), v => (v >= 0 ? `${won(v)} 저렴` : `${won(-v)} 비쌈`), 'max');
    }
    sumRow(avgMode() ? '게임 성능' : '평균 성능', stats.map(s => s.avg.perf), v => String(v), 'max');
    sumRow('평균 추천', stats.map(s => s.avg.rec), v => String(v), 'max');
    t.append(el('tr', { class: 'sumr' }, el('th', { text: '호환성' }), ...stats.map(s => el('td', {},
      ...(s.bad || s.warn ? s.checks.filter(x => x.level === 'bad' || x.level === 'warn').map(x => el('div', { class: x.level === 'bad' ? 'bad' : 'warnc', text: (x.level === 'bad' ? '✗ ' : '! ') + x.title })) : [el('span', { class: 'good', text: '이상 없음' })])))));
    body.append(el('div', { class: 'cmpwrap' }, t));
  }
  function compareText(items, stats) {
    const out = [];
    items.forEach((s, i) => {
      const st = stats[i];
      out.push(`■ ${s.name}`);
      st.rows.forEach(r => { const it = byKey.get(r.key); out.push(`  ${r.cat}: ${it.name}${rowQty(r)} - ${priceText(rowPrice(r))}${altTag(r)}`); });
      st.ex.forEach(x => out.push(`  액세서리: ${exName(x)} - ${exPrice(x)}`));
      out.push(`  부품 합계: ${won(st.parts)}` + (st.ex.length ? ` / 액세서리: ${won(st.exS)}` : '') + (st.asm ? ` / 조립비: ${won(st.asm.fee)}` : '') + (st.asm || st.ex.length ? ` / 합계: ${won(st.total)}` : '') + (st.sale ? ` / 판매가: ${won(st.sale)}` + (st.disc ? ` / 체감가: ${won(st.real)}` : '') : ''));
      out.push(`  평균 점수: ${avgText(st.avg)} / 호환성: ${st.bad || st.warn ? `문제 ${st.bad}, 주의 ${st.warn}` : '이상 없음'}`, '');
    });
    out.push(`다나와 최저가 기준 (${(db.rules.priceDate || '').replace(/^.*?:\s*/, '')}) · 조립비는 컴퓨존 기준`);
    return out.join('\n');
  }
  function compareHtml(items, stats) {
    const e = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const td = 'style="border:1px solid #999;padding:4px 8px;vertical-align:top;font-size:13px"';
    const th = 'style="border:1px solid #999;padding:4px 8px;background:' + tc('#e2efda') + '"';
    let h = `<table style="border-collapse:collapse"><tr><th ${th}></th>${items.map(s => `<th ${th}>${e(s.name)}</th>`).join('')}</tr>`;
    for (const cat of CAT_ORDER) {
      const cells = stats.map(st => st.rows.filter(r => r.cat === cat));
      if (cells.every(c => !c.length)) continue;
      const tone = estTones(estKeys(cells));
      h += `<tr><th ${th}>${cat}</th>${cells.map((rs, ci) => `<td ${tone[ci] ? td.replace(/"$/, `;background:${tone[ci]}"`) : td}>${rs.map(r => { const it = byKey.get(r.key); return `${e(it.name)}${rowQty(r)}<br><small>${e(priceText(rowPrice(r)) + altTag(r))}${it.cat !== '케이스' && (it.perf || it.rec) ? ` · 성능 ${e(estPerf(r, rs) || '-')} · 추천 ${e(it.rec || '-')}` : ''}</small>`; }).join('<br>') || '-'}</td>`).join('')}</tr>`;
    }
    const row = (label, vals) => { h += `<tr><th ${th}>${label}</th>${vals.map(v => `<td ${td}><b>${e(v)}</b></td>`).join('')}</tr>`; };
    if (stats.some(s => s.ex.length)) h += `<tr><th ${th}>액세서리</th>${stats.map(s => `<td ${td}>${s.ex.map(x => `${e(exName(x))}<br><small>${e(exPrice(x))}</small>`).join('<br>') || '-'}</td>`).join('')}</tr>`;
    row('부품 합계', stats.map(s => won(s.parts)));
    if (stats.some(s => s.ex.length)) row('액세서리 합계', stats.map(s => (s.ex.length ? won(s.exS) : '-')));
    if (stats.some(s => s.asm)) row('조립비', stats.map(s => (s.asm ? won(s.asm.fee) : '-')));
    if (stats.some(s => s.asm || s.ex.length)) row('총합', stats.map(s => won(s.total)));
    if (stats.some(s => s.sale)) { row('판매가', stats.map(s => (s.sale ? won(s.sale) : '-'))); row('체감가', stats.map(s => (s.sale ? won(s.real) : '-'))); }
    row('평균 점수', stats.map(s => avgText(s.avg)));
    row('호환성', stats.map(s => (s.bad || s.warn ? `문제 ${s.bad}, 주의 ${s.warn}` : '이상 없음')));
    return h + `</table><p style="font-size:12px;color:#666">${e(`다나와 최저가 기준 (${(db.rules.priceDate || '').replace(/^.*?:\s*/, '')}) · 조립비는 컴퓨존 기준`)}</p>`;
  }

  // ----- 저장한 견적 비교: 이미지(저장/복사)·링크 공유 (1.0.9) -----
  const estRowName = r => { const it = byKey.get(r.key); return it.name + (r.opt && r.cat !== 'SSD' && !it.name.includes(r.opt) ? ' ' + optText(it, r.opt) : '') + rowQty(r); };
  // 견적 비교표 이미지: 첫 열 분류, 나머지 열 견적 (부품·가격·점수, 합계·판매가·평균·호환성)
  function estCmpCanvas(items, stats) {
    const S = 2, pad = 24, keyW = 110, n = items.length, colW = n >= 4 ? 230 : n === 3 ? 270 : 330, W = pad * 2 + keyW + colW * n;
    const font = (w, sz) => `${w} ${sz * S}px 'Malgun Gothic','Apple SD Gothic Neo','Pretendard',sans-serif`;
    const tmp = document.createElement('canvas').getContext('2d');
    // 12/24: 단어 단위 줄바꿈(word-break: keep-all처럼). 한 단어가 한 줄보다 길 때만 글자 단위로 끊음
    const wrap = (t, width, size, w = '') => {
      tmp.font = font(w, size); const fits = x => tmp.measureText(x).width / S <= width; const out = []; let line = '';
      for (const word of String(t).split(' ')) {
        const tryL = line ? line + ' ' + word : word;
        if (fits(tryL)) { line = tryL; continue; }
        if (line) out.push(line);
        line = '';
        for (const ch of word) { if (!fits(line + ch) && line) { out.push(line); line = ch; } else line += ch; }
      }
      if (line) out.push(line); return out.length ? out : [''];
    };
    const rows = [];
    for (const cat of CAT_ORDER) {
      const cells = stats.map(st => st.rows.filter(r => r.cat === cat));
      if (cells.every(c => !c.length)) continue;
      const keys = estKeys(cells);
      rows.push({ k: cat, differ: new Set(keys).size > 1, tone: estTones(keys), v: cells.map(rs => rs.length ? rs.flatMap(r => { const it = byKey.get(r.key), p = rowPrice(r);
        return [...wrap(estRowName(r), colW - 12, 12, 'bold').map(t => ({ t, w: 'bold' })), ...wrap([p == null ? '가격 없음' : won(p) + altTag(r), it.cat !== '케이스' && (it.perf || it.rec) ? `성능 ${estPerf(r, rs) || '-'} · 추천 ${it.rec || '-'}` : ''].filter(Boolean).join(' · '), colW - 12, 11).map(t => ({ t, s: 11, c: '#57606a' }))]; }) : [{ t: '없음', c: '#8b949e' }]) });
    }
    const sum = (k, vals, best) => { const nums = vals.filter(v => typeof v === 'number'); const tg = best && nums.length > 1 ? (best === 'min' ? Math.min(...nums) : Math.max(...nums)) : null;
      rows.push({ k, sum: true, best: vals.map(v => tg != null && v === tg), v: vals.map(v => [{ t: v == null ? '-' : typeof v === 'number' ? won(v) : String(v), w: 'bold' }]) }); };
    if (stats.some(s => s.ex.length)) rows.push({ k: '액세서리', differ: false, tone: stats.map(() => ''), v: stats.map(s => s.ex.length ? s.ex.flatMap(x => [...wrap(exName(x), colW - 12, 12, 'bold').map(t => ({ t, w: 'bold' })), { t: exPrice(x), s: 11, c: '#57606a' }]) : [{ t: '없음', c: '#8b949e' }]) });
    sum('부품 합계', stats.map(s => s.parts));
    if (stats.some(s => s.ex.length)) sum('액세서리 합계', stats.map(s => (s.ex.length ? s.exS : null)));
    if (stats.some(s => s.asm)) sum('조립비', stats.map(s => (s.asm ? s.asm.fee : null)));
    if (stats.some(s => s.asm || s.ex.length)) sum('합계', stats.map(s => s.total));
    if (stats.some(s => s.sale)) { sum('판매가', stats.map(s => s.sale || null), 'min'); if (stats.some(s => s.disc)) sum('체감가', stats.map(s => (s.sale ? s.real : null)), 'min');
      rows.push({ k: '부품 대비', sum: true, best: [], v: stats.map(s => [{ t: s.diff == null ? '-' : s.diff >= 0 ? `${won(s.diff)} 저렴` : `${won(-s.diff)} 비쌈`, w: 'bold', c: s.diff == null ? '#1f2328' : s.diff >= 0 ? '#1a7f37' : '#cf222e' }]) }); }
    const avgN = (k, f) => { const vals = stats.map(f); const nums = vals.map(Number).filter(v => !isNaN(v)); const mx = nums.length > 1 ? Math.max(...nums) : null; rows.push({ k, sum: true, best: vals.map(v => mx != null && Number(v) === mx), v: vals.map(v => [{ t: v == null ? '-' : String(v), w: 'bold' }]) }); };
    avgN(avgMode() ? '게임 성능' : '평균 성능', s => s.avg.perf); avgN('평균 추천', s => s.avg.rec);
    rows.push({ k: '호환성', sum: true, best: [], v: stats.map(s => s.bad || s.warn ? s.checks.filter(x => x.level === 'bad' || x.level === 'warn').flatMap(x => wrap((x.level === 'bad' ? '✗ ' : '! ') + x.title, colW - 12, 11).map(t => ({ t, s: 11, c: x.level === 'bad' ? '#cf222e' : '#9a6700' }))) : [{ t: '이상 없음', c: '#1a7f37', w: 'bold' }]) });
    rows.forEach(x => { x.h = Math.max(1, ...x.v.map(v => v.length)) * 17 + 10; });
    const head = items.map(s => wrap(s.name, colW - 12, 13, 'bold')), hh = Math.max(...head.map(h => h.length)) * 19 + 16;
    const H = 56 + 14 + hh + rows.reduce((a, x) => a + x.h, 0) + 40;
    const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
    const g = c.getContext('2d');
    const T = (txt, x, y, o = {}) => { g.font = font(o.w || '', o.s || 12); g.fillStyle = o.c || '#1f2328'; g.textAlign = o.a || 'left'; g.fillText(txt, x * S, y * S); };
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = tc('#375623'); g.fillRect(0, 0, c.width, 56 * S);
    T('견적 비교', pad, 36, { w: 'bold', s: 20, c: '#fff' }); T('완본체 부품리스트&계산기', W - pad, 35, { s: 12, c: tc('#dfe9d6'), a: 'right' });
    let y = 56 + 14;
    g.fillStyle = tc('#e7efe1'); g.fillRect(pad * S, y * S, (W - pad * 2) * S, hh * S);
    head.forEach((ls, i) => ls.forEach((l, k) => T(l, pad + keyW + i * colW + 6, y + 22 + k * 19, { w: 'bold', s: 13 })));
    let yy = y + hh;
    rows.forEach((x, ri) => {
      if (x.sum) { g.fillStyle = tc('#f3f6f1'); g.fillRect(pad * S, yy * S, (W - pad * 2) * S, x.h * S); }
      (x.tone || []).forEach((t, i) => { if (t) { g.fillStyle = t; g.fillRect((pad + keyW + i * colW) * S, yy * S, colW * S, x.h * S); } });
      (x.best || []).forEach((b, i) => { if (b) { g.fillStyle = '#dafbe1'; g.fillRect((pad + keyW + i * colW) * S, yy * S, colW * S, x.h * S); } });
      T(x.k, pad + 8, yy + 17, { w: 'bold', s: 12, c: x.differ ? '#1f2328' : '#57606a' });
      x.v.forEach((ls, i) => ls.forEach((l, k) => T(l.t, pad + keyW + i * colW + 6, yy + 17 + k * 17, { s: l.s || 12, w: l.w || '', c: (x.best || [])[i] ? '#1a7f37' : l.c || '#1f2328' })));
      g.strokeStyle = '#eaeef2'; g.lineWidth = S; g.beginPath(); g.moveTo(pad * S, yy * S); g.lineTo((W - pad) * S, yy * S); g.stroke();
      yy += x.h;
    });
    g.strokeStyle = '#d0d7de'; g.lineWidth = S; g.strokeRect(pad * S, y * S, (W - pad * 2) * S, (yy - y) * S);
    T(`같은 배경색: 같은 부품 · 초록: 가장 좋은 값 · 다나와 최저가 기준 (${(db.rules.priceDate || '').replace(/^.*?:\s*/, '')}) · 조립비는 컴퓨존 기준`, pad, yy + 24, { s: 11, c: '#8b949e' });
    return c;
  }
  // 상세 스펙 비교에 쓸 부품: 견적들에 들어 있는 부품 (같은 부품은 한 번만)
  // 램·SSD는 견적에 담았던 용량(옵션)도 함께 기억 → 최저가를 그 용량 기준으로 비교 (같은 제품이라도 용량이 다르면 따로)
  const capCat = cat => cat === 'RAM' || cat === 'SSD';
  const estSpecItems = stats => { const seen = new Set(), out = [], opts = []; for (const cat of CAT_ORDER) stats.forEach(st => st.rows.filter(r => r.cat === cat).forEach(r => { const o = capCat(cat) ? (r.opt || '') : '', k = r.key + '|' + o; if (!seen.has(k) && byKey.get(r.key)) { seen.add(k); out.push(byKey.get(r.key)); opts.push(o); } })); out.opts = opts; return out; };
  async function canvasOut(c, how, name, label) {
    const blob = await toBlob(c), save = () => download(blob, `${name}_${stamp()}.png`);
    if (how === 'copy') {
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); showToast(`${label} 이미지를 복사했습니다. 글쓰기 화면에 붙여넣으세요.`, 2200); }
      catch (e) { save(); showToast('이 사이트에서는 이미지 복사가 막혀 있어 파일로 저장했습니다.', 2500); }
      return;
    }
    save(); showToast(`${label} 이미지를 저장했습니다.`, 1800);
  }
  // 견적 비교 링크: 서버 없이 링크에 견적 이름·부품 ID·개수·옵션만 담음 (만료 없음, 열 때마다 지금 가격)
  // 1.1.5~: 짧은 형식 — '이름|조립비|판매가|할인;ID*개수:옵션!,…~다음 견적' 을 deflate 압축 → ?f= (압축 못 하는 브라우저는 ?g=)
  //   액세서리가 있으면 할인 뒤에 '|이름:1개 가격*개수,…' (12/26)
  //   ID 뒤 ^는 사용자가 고른 주 SSD (12/28), *개수는 2개 이상일 때만, !는 램 '제품 최저가' 모드일 때만 (기본은 동일스펙 최저가)
  const cEsc = t => String(t).replace(/[%|;,~:*!]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
  const b64u = bytes => { let s = ''; bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  async function estCmpLink(items) {
    const txt = items.map(s => { const st = buildStats(s.build);
      return [cEsc(String(s.name).slice(0, 40)), st.asm ? st.asm.fee : '', st.sale || '', st.disc || '', ...(st.ex.length ? [st.ex.map(x => cEsc(x.n.slice(0, 40)) + ':' + (x.p ?? '') + '*' + x.c).join(',')] : [])].join('|') + ';' +
        st.rows.map(r => PCC.partId(r.key) + (r.main && r.cat === 'SSD' ? '^' : '') + ((r.count || 1) > 1 ? '*' + r.count : '') + (r.opt ? ':' + cEsc(r.opt) : '') + ((r.cat === 'RAM' && r.ramMode !== 'same') || (r.cat === 'SSD' && rowAlt(r) && !rowAlt(r).on) ? '!' : '')).join(','); }).join('~');
    const raw = new TextEncoder().encode(txt);
    let url = SHARE_PAGE + '?g=' + b64u(raw);
    try {
      if (typeof CompressionStream === 'function') {
        const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
        url = SHARE_PAGE + '?f=' + b64u(z);
      }
    } catch (e) { /* 압축 실패 시 ?g= 그대로 */ }
    shareResult(withTheme(url), copyText(withTheme(url)), 0, { title: '견적 비교 링크', note: '이 링크는 만료되지 않고, 열 때마다 최신 가격으로 비교표를 그립니다. 직접 입력한 부품 가격은 담기지 않고, 액세서리는 적은 가격 그대로 담깁니다.' });
  }
  // 저장한 견적 비교 공유 창 (1.1.24: '이미지 복사/저장'과 '링크로 공유'를 따로, mode 'link'면 링크만)
  function estShareMenu(items, stats, mode) {
    const link = mode === 'link', canCopy = !!(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) && !isTouch;
    const old = root.querySelector('.notes-modal'); if (old) old.remove();
    const close = () => m.remove();
    const specItems = estSpecItems(stats);
    const act = (txt, fn, ghost) => el('button', { class: ghost ? 'btn ghost sm' : 'btn sm', text: txt, onclick: () => { close(); fn(); } });
    const sec = (title, desc, ...btns) => el('div', { class: 'mb12' }, el('b', { text: title }), el('div', { class: 'hint', style: 'margin:2px 0 6px', text: desc }), el('div', { class: 'btnrow' }, ...btns));
    const m = el('div', { class: 'notes-modal', onclick: e => { if (e.target === m) close(); } },
      el('div', { class: 'notes-box' },
        el('div', { class: 'notes-hd' }, el('b', { text: link ? '견적 비교 링크로 공유' : '견적 비교 이미지 복사/저장' }), el('button', { class: 'x', text: '×', title: '닫기', onclick: close })),
        link ? el('div', { class: 'notes-list' },
          sec('견적 비교표', '견적별 부품·가격·평균 점수·호환성 (만료 없음, 열 때마다 지금 가격)',
            act('링크 만들기', () => estCmpLink(items))),
          sec('상세 스펙 비교', `견적에 들어 있는 부품 ${specItems.length}개를 분류별로 비교 (만료 없음)`,
            act('링크 만들기', () => compareLink(specItems))))
        : el('div', { class: 'notes-list' },
          sec('견적 비교표', '견적별 부품·가격·평균 점수·호환성',
            canCopy ? act('복사', () => canvasOut(estCmpCanvas(items, stats), 'copy', '견적비교', '견적 비교표'), true) : '',
            act('저장', () => canvasOut(estCmpCanvas(items, stats), 'save', '견적비교', '견적 비교표'))),
          sec('상세 스펙 비교', `견적에 들어 있는 부품 ${specItems.length}개를 분류별로 비교` + (state.pcmpDiff ? ' (다른 항목만)' : ''),
            canCopy ? act('복사', () => canvasOut(compareCanvas(specItems, !!state.pcmpDiff), 'copy', '견적스펙비교', '상세 스펙 비교'), true) : '',
            act('저장', () => canvasOut(compareCanvas(specItems, !!state.pcmpDiff), 'save', '견적스펙비교', '상세 스펙 비교'))),
          el('label', { class: 'hint', style: 'display:flex;gap:6px;align-items:center' },
            (() => { const cb = el('input', { type: 'checkbox' }); cb.checked = !!state.pcmpDiff; cb.addEventListener('change', () => { state.pcmpDiff = cb.checked; close(); estShareMenu(items, stats); }); return cb; })(),
            '상세 스펙 비교는 견적마다 다른 항목만')))) ;
    panel.append(m); pinModal(m);
  }

  // 검색창 질문에 대한 답 카드
  function renderAnswer(ans) {
    const box = el('div', { class: 'answer compat' });
    const link = it => el('button', { class: 'info', text: it.name, title: '상세 보기', onclick: () => { state.selected = it; render(); } });
    if (ans.kind === 'compat') {
      box.append(el('div', { class: 'sec', text: '호환성 검사' }));
      ans.parts.forEach(p => box.append(el('div', { class: 'ans-part' }, el('span', { class: 'cat', text: p.it.cat }), link(p.it))));
      const checks = ans.checks;
      if (!checks.length) box.append(el('div', { class: 'hint', text: '이 두 부품 사이에는 검사할 항목이 없습니다. (예: CPU-메인보드, 메인보드-램, 케이스-그래픽카드, 파워-그래픽카드)' }));
      checks.forEach(x => box.append(el('div', { class: 'ci ' + x.level },
        el('span', { class: 'ic', text: x.level === 'bad' ? '✗' : x.level === 'warn' ? '!' : x.level === 'note' ? 'i' : '✓' }),
        el('div', {}, el('div', { class: 'ct', text: x.title }), x.detail ? el('div', { class: 'cd', text: x.detail }) : null))));
      box.append(el('div', { class: 'hint mt6', text: '다른 제품을 뜻했다면 제품 이름을 더 자세히 적어 주세요.' }));
      return box;
    }
    if (!ans.part) { box.append(el('div', { class: 'hint', text: `"${ans.rest || '(제품 이름 없음)'}"에 해당하는 제품을 찾지 못했습니다. 제품 이름을 함께 적어 주세요.` })); return box; }
    const it = ans.part.it;
    box.append(el('div', { class: 'ans-part' }, el('span', { class: 'cat', text: it.cat }), link(it), ans.part.guess ? el('span', { class: 'tag', text: '추정' }) : null));
    if (!ans.fields.length) box.append(el('div', { class: 'hint', text: '이 제품에는 물어본 항목이 없습니다. "상세"에서 전체 스펙을 확인하세요.' }));
    else box.append(el('table', {}, ans.fields.map(([h, v]) => el('tr', {}, el('th', { text: h }), el('td', { text: v })))));
    if (ans.part.others && ans.part.others.length) box.append(el('div', { class: 'hint mt6' }, '다른 후보: ',
      ...ans.part.others.flatMap((o, i) => [i ? ' · ' : '', link(o)])));
    return box;
  }

  // 견적 화면
  function renderBuild() {
    const ta = el('textarea', { placeholder: '판매 페이지의 사양을 복사해서 붙여넣으세요. 한 줄에 부품 하나씩 찾습니다.\n예) CPU : AMD 라이젠5 7500F\n     메모리 : 삼성 DDR5-5600 16GB x2' });
    ta.value = build.text;
    // 1.2.2: 입력창 높이를 글 줄 수에 맞춤 (몇 줄 안 넘칠 때 스크롤바가 뜨지 않게). 아주 길면 화면 절반까지만 늘리고 그 뒤는 스크롤
    const fitTa = () => { if (!ta.isConnected) return; ta.style.height = 'auto'; const max = Math.max(160, Math.round(window.innerHeight * 0.5)); const h = ta.scrollHeight + 2; ta.style.height = Math.min(h, max) + 'px'; ta.style.overflowY = h > max ? 'auto' : 'hidden'; };
    ta.addEventListener('input', () => { build.text = ta.value; saveBuild(); fitTa(); });
    requestAnimationFrame(fitTa);
    const fileIn = el('input', { type: 'file', accept: 'image/*', style: 'display:none' });
    fileIn.addEventListener('change', () => { if (fileIn.files[0]) openCrop(fileIn.files[0]); fileIn.value = ''; });
    const ocrBar = el('div', { class: 'ocrbar' },
      el('span', { class: 'hint', text: '이미지로 읽기:' }),
      __pccSiteRun ? '' : el('button', { class: 'btn ghost sm', text: '페이지 이미지 고르기', onclick: pickPageImage }),   // 웹 버전엔 고를 판매 페이지 이미지가 없음
      el('button', { class: 'btn ghost sm', text: '이미지 파일', onclick: () => fileIn.click() }),
      ocrShots.length ? el('button', { class: 'btn ghost sm', text: `선택한 이미지${ocrShots.length > 1 ? ' (' + ocrShots.length + ')' : ''}`, title: '이 페이지에서 OCR에 넣은 이미지 (다른 페이지로 가거나 새로고침하면 사라짐)', onclick: () => openShots() }) : '',
      // 1.1.30: 안내 문구는 부품이 없을 때만 보이고, 담은 뒤에는 (i)로 접음
      build.rows.length ? el('button', { class: 'tipbtn ginfo', title: '도움말 보기', text: 'i', onclick: () => { state.showTips = !state.showTips; render(); } }) : '',
      !build.rows.length || state.showTips ? el('span', { class: 'hint onlymouse', text: '또는 캡처(Win+Shift+S) 후 여기서 Ctrl+V' }) : '',
      !build.rows.length || state.showTips ? el('span', { class: 'hint onlytouch', text: '휴대폰: 판매 페이지를 캡처한 뒤 "이미지 파일"로 고르세요' }) : '', fileIn);
    const taLabel = el('div', { class: 'hint', text: build.rows.length && !state.showTips && build.text.trim() ? '' : build.text.trim() ? '읽은 글자 (틀린 글자를 고치고 "부품 찾기"를 다시 누르거나, 아래 부품의 "읽은 글자"를 눌러 한 줄씩 고칠 수 있습니다)' : build.rows.length ? '더할 부품을 붙여넣고 "추가로 찾기"를 누르세요. ("부품 찾기"는 입력한 글 전체로 견적을 새로 만듭니다)' : '' });
    const findBtn = el('button', { class: 'btn', text: '부품 찾기', onclick: () => { build.text = ta.value; runMatch(); } });
    const addBtn = build.rows.length ? el('button', { class: 'btn ghost', text: '추가로 찾기', title: '입력한 글의 부품을 지금 견적에 더합니다 (기존 부품 유지, 입력창은 비움)', onclick: () => { build.text = ta.value; runMatchAdd(); } }) : null;
    // 1.2.2: 버튼 성격별 모양 — 화면 전환(부품 목록|상세 스펙), 표시 켜기(체크박스), 도움말(ⓘ 글자), 저장(진한 버튼)
    const evalChk = el('input', { type: 'checkbox' }); evalChk.checked = !!GM_getValue('pcc_show_eval', false);
    evalChk.addEventListener('change', () => { GM_setValue('pcc_show_eval', evalChk.checked); render(); });
    const actRow = build.rows.length ? el('div', { class: 'btnrow actrow actline' },
      viewSeg(false),
      el('label', { class: 'chk', title: '부품마다 가점·감점·이슈 보이기/숨기기' }, evalChk, '가감점 표시'),
      el('button', { class: 'linkbtn' + (state.showRecGuide ? ' on' : ''), title: '부품 하나하나의 추천 점수(10~0점) 기준 보기', onclick: () => { state.showRecGuide = !state.showRecGuide; render(); } }, el('span', { class: 'ginfo', text: 'i' }), el('span', { class: 'lt', text: '추천 점수 기준' })),
      // 1.2.2: 저장 뒤에도 줄이 바뀌지 않게 — 견적 이름은 버튼에 마우스를 올리면, 버튼 글자는 짧게
      (() => { const sv = savedById(build.savedId); return el('span', { class: 'savegrp', title: sv ? '저장한 견적: ' + sv.name : '' },
        sv ? el('button', { class: 'btn ghost sm', text: '새로 저장', title: '지금 견적을 새 견적으로 하나 더 저장', onclick: e => askSaveName(e.currentTarget, true) }) : null,
        el('button', { class: 'btn ghost sm', text: sv ? '덮어쓰기' : '견적 저장', title: sv ? '저장한 견적 "' + sv.name + '"에 덮어쓰기' : '지금 견적 저장 ("저장한 견적" 탭에서 비교)', onclick: e => sv ? saveCurrent(false) : askSaveName(e.currentTarget, false) })); })(),
      state.showRecGuide ? el('div', { class: 'fb100' }, recGuideBox(new Set(checkRows().filter(r => r.it && r.it.cat !== '케이스').map(r => PCC.recGuideOf(r.it.rec))), '추천 점수 기준 — 부품 하나의 점수 (10점 만점, 2점 단위, 진한 줄은 지금 견적에 있는 점수)')) : null) : '';
    if (state.inFold && build.rows.length) {
      // 1.1.30: 접힌 입력 영역 — 한 줄 요약 + 사진 추가·다시 입력·추가로 찾기
      const lines = build.text.split('\n').filter(l => l.trim() && !/^-{3,}$/.test(l.trim())).length;
      controls.replaceChildren(el('div', { class: 'foldbar' },
        el('span', { class: 'hint', text: (lines ? `읽은 글자 ${lines}줄 · ` : '') + `부품 ${build.rows.length}개` + (build.misses.length ? ` · 찾지 못함 ${build.misses.length}` : '') }),
        el('button', { class: 'btn ghost sm', text: '사진 추가', title: '사진을 더 읽어 지금 글에 이어 붙이고 다시 찾습니다', onclick: () => fileIn.click() }),
        el('button', { class: 'btn ghost sm', text: '다시 입력', title: '읽은 글자를 펼쳐 고치거나 새로 붙여넣기', onclick: () => { state.inFold = false; render(); const t = root.querySelector('.controls textarea'); if (t) t.focus(); } }),
        el('button', { class: 'btn ghost sm', text: '추가로 찾기', title: '빈 입력창에 더할 부품을 붙여넣고 견적에 더합니다', onclick: () => { build.text = ''; state.inFold = false; saveBuild(); render(); const t = root.querySelector('.controls textarea'); if (t) t.focus(); } }),
        el('button', { class: 'btn ghost sm', text: '비우기', title: '견적과 입력한 글을 모두 지웁니다', onclick: clearBuild }),   // 1.1.31: 접혀 있어도 바로 비울 수 있게
        fileIn), el('div', { class: 'ocrstat', text: ocrStatus }), actRow);
    } else {
      controls.replaceChildren(taLabel, ta, ocrBar, el('div', { class: 'ocrstat', text: ocrStatus }), el('div', { class: 'btnrow' },
        findBtn, addBtn,
        el('button', { class: 'btn ghost', text: '부품 직접 추가', onclick: () => { state.mode = 'search'; render(); } }),
        el('button', { class: 'btn ghost', text: '비우기', onclick: clearBuild }),
        build.rows.length ? el('button', { class: 'btn ghost sm mla', text: '접기', onclick: () => { state.inFold = true; render(); } }) : null),
        actRow);
    }

    if (!build.rows.length && !build.misses.length) {
      if (exOf(build).length) body.append(renderExtras());
      // 안내는 한 칸에 모음 (웹 버전은 사진·스크립트 안내까지)
      const intro = el('div', { class: 'msg' }, el('div', { text: '사양을 붙여넣고 "부품 찾기"를 누르면 견적표가 만들어집니다. 잘못 찾은 부품은 줄마다 다른 후보로 바꿀 수 있습니다.' }));
      if (__pccSiteRun) intro.append(
        el('div', { class: 'mt6', text: '사양표 이미지는 붙여넣거나(Ctrl+V) "이미지 파일"로 올리고, 글자로 된 사양은 그대로 붙여넣으면 됩니다.' }),
        el('div', {}, '완본체 판매 페이지에서 바로 읽으려면 ', el('a', { href: UPDATE_URL, target: '_blank', rel: 'noopener', class: 'tclink', text: '스크립트 설치' }), '를 이용하세요.'));
      body.append(intro);
      // 넓은 화면: 비운 뒤에도 2단 그대로 — 부품 자리와 오른쪽 카드를 '대기 중'으로 채워 둠
      if (isWide()) body.append(...CAT_ORDER.filter(c => c !== '시스템팬').map(c => el('button', { class: 'waitrow', title: c + ' 부품 검색에서 골라 담기', onclick: () => goFind(c) }, el('span', { class: 'cat', text: c }), el('span', { class: 'hint', text: '대기 중' }), el('span', { class: 'plink', text: '찾기 →' }))), ...waitCards());
      return;
    }
    build.rows.forEach((row, idx) => body.append(renderPart(row, idx)));
    build.misses.forEach((line, idx) => {
      const mi = (build.missInfo || {})[line], picks = mi ? mi.picks.map(k => byKey.get(k)).filter(Boolean) : [];
      const drop = () => { build.misses.splice(idx, 1); if (build.missInfo) delete build.missInfo[line]; };
      // 1.1.30: 후보 버튼 — 누르면 그 부품을 담고 '찾지 못함'에서 뺌
      const pick = it => {
        const p = PCC.parseLine(line), rp = packOf(it, p.cap, PCC.fanLineCount(it, p), p.kitAll);
        const n = makeRow(it, { cap: rp.cap, color: p.color, count: rp.count, line, cands: picks.map(keyOf) }); n.key = keyOf(it);
        drop();
        const same = ['RAM', 'SSD'].includes(n.cat) ? -1 : build.rows.findIndex(x => x.key === n.key);
        if (same >= 0) build.rows[same] = n; else build.rows.push(n);
        build.rows.sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat));
        saveBuild(); render();
      };
      body.append(el('div', { class: 'miss', style: picks.length || (mi && mi.why) ? 'flex-wrap:wrap' : '' },
        el('span', { text: '찾지 못함:', class: 'fnone' }),
        editableText(line, v => editMissText(idx, v), 'grow'),
        el('button', { class: 'btn ghost sm', text: '검색', onclick: () => { state.mode = 'search'; state.query = PCC.parseLine(line).text; render(); if (searchInput) { searchInput.value = state.query; renderSearchResults(); } } }),
        el('button', { class: 'x', title: '지우기', text: '×', onclick: () => { drop(); saveBuild(); render(); } }),
        mi && mi.why || picks.length ? el('div', { class: 'misspicks' },
          mi && mi.why ? el('b', { text: mi.why + (picks.length ? ' · 후보:' : '') }) : el('b', { text: '후보:' }),
          picks.map(it => el('button', { class: 'btn ghost sm', title: '이 부품으로 담기', text: it.name, onclick: () => pick(it) }))) : null));
    });
    // 1.2.2: 완본체 기본 8개 분류 중 견적에 없는 분류를 '없음'으로 — 빠진 부품을 한눈에 (시스템팬은 선택 부품이라 뺌). 누르면 그 분류로 부품 검색
    { const lack = lackCats();
      if (build.rows.length && lack.length) body.append(el('div', { class: 'lackcats' },
        el('b', { text: '없음:' }),
        lack.map(c => el('button', { class: 'lackchip', title: c + ' 부품 검색에서 골라 담기', text: c, onclick: () => goFind(c) })),
        el('span', { class: 'hint', text: build.misses.length ? '위 "찾지 못함" 줄에 있을 수 있습니다' : '판매 페이지에 적혀 있지 않거나 읽지 못한 부품' }))); }
    body.append(renderExtras());
    if (!build.rows.length && isWide()) { body.append(...waitCards()); return; }   // 찾지 못한 줄만 있을 때
    const checks = PCC.checkBuild(checkRows(), { psu: build.psu, acc: accRows(build) });   // 점수 칸의 건수와 호환성 검사 칸이 같은 결과를 씀
    const sc = renderScore(checks); if (sc) body.append(sc);   // 평균 점수를 호환성 검사 위에 크게
    const pq = renderPowerLine(); if (pq) body.append(pq);   // 파워 계산 한 줄 요약 (자세한 건 '파워 계산' 탭)
    body.append(renderCompat(checks));
    body.append(renderSum());
    const scoreChk = el('input', { type: 'checkbox' }); scoreChk.checked = GM_getValue('pcc_export_eval', true) !== false;
    scoreChk.addEventListener('change', () => GM_setValue('pcc_export_eval', scoreChk.checked));
    const act = k => () => exportAction(k, scoreChk.checked);
    body.append(el('div', { class: 'sum', style: 'border-top:none;padding-top:0' },
      // 1.2.2: 버튼 글자를 줄이고('~로 복사' 뺌) 크게, 3칸 격자로
      el('div', { class: 'sec mt4', text: '내보내기' }),
      el('div', { class: 'hint', style: 'margin:-2px 0 6px', text: '텍스트·마크다운은 누르면 바로 복사되고, 표·이미지·링크는 견적·상세 스펙 중 골라 만듭니다.' }),
      // 12/24: 표·이미지·링크 공유를 같은 방식으로 — 누르면 그 줄 바로 아래 [견적 | 상세 스펙 | 둘 다] (창을 띄우지 않음, 다시 누르면 접힘)
      (() => {
        const em = state.expMenu || null;
        const tog = k => () => { state.expMenu = em === k ? null : k; render(); };
        const mbtn = (k, label, title, cls) => el('button', { class: 'btn ghost' + (cls ? ' ' + cls : '') + (em === k ? ' on' : ''), title, onclick: tog(k) }, label, el('span', { class: 'caret', text: em === k ? '▴' : '▾' }));
        const three = (f, labels) => ['est', 'spec', 'both'].map((w, n) => el('button', { class: 'btn ghost sm', text: labels[n], onclick: () => f(w) }));
        const canCopy = !!(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) && !isTouch;
        let menu = null;
        if (em === 'tbl') menu = el('div', { class: 'tblmenu' }, three(w => exportAction(w === 'est' ? 'html' : w === 'spec' ? 'htmlspec' : 'htmlboth', scoreChk.checked), ['견적 표', '상세 스펙 표', '둘 다']));
        if (em === 'img') {
          const how = canCopy && GM_getValue('pcc_img_how', 'save') === 'copy' ? 'copy' : 'save';
          const hs = (v, t) => el('button', { class: how === v ? 'on' : '', text: t, onclick: () => { GM_setValue('pcc_img_how', v); render(); } });
          menu = el('div', { class: 'tblmenu' },
            canCopy ? el('div', { class: 'tmhd' }, el('span', { class: 'hint', text: '이미지를' }), el('div', { class: 'seg sm' }, hs('save', '저장'), hs('copy', '복사'))) : null,
            three(w => imageOut(w, how, scoreChk.checked, true), ['견적', '상세 스펙', '둘 다']),
            el('div', { class: 'hint tmft', text: how === 'copy' ? "'둘 다'는 한 장으로 이어 붙여 복사합니다." : "'둘 다'는 두 장으로 저장합니다." }));
        }
        if (em === 'link') menu = el('div', { class: 'tblmenu' },
          three(w => shareLink(false, w, true), ['견적', '상세 스펙', '둘 다']),
          el('div', { class: 'hint tmft', text: '링크를 열면 보여줄 내용을 고르세요. 만료 없는 링크를 만들어 복사합니다.' }));
        return el('div', { class: 'expgrid' },
          mbtn('tbl', '표', '표로 복사 — 견적 표 / 상세 스펙 표 / 둘 다'),
          el('button', { class: 'btn ghost', text: '텍스트', title: '텍스트로 복사', onclick: act('plain') }),
          el('button', { class: 'btn ghost', text: '마크다운', title: '마크다운으로 복사', onclick: act('md') }),
          em === 'tbl' ? menu : null,
          el('div', { class: 'expkey' }, mbtn('img', '이미지', canCopy ? '견적·상세 스펙 이미지 저장/복사' : '견적·상세 스펙 이미지 저장', 'key'), mbtn('link', '링크 공유', '만료 없는 견적 링크', 'key')),
          em === 'img' || em === 'link' ? menu : null);
      })(),
      // 12/24: 내보내기 옵션을 줄마다 — '점수·가감점·이슈 포함' 아래에 하위 옵션 두 개를 └ 들여쓰기로. 상위를 끄면 하위는 흐리게·비활성(체크 상태는 기억)
      (() => {
        const sub = (key, def, text, title) => { const g = el('input', { type: 'checkbox' }); const v = GM_getValue(key, def); g.checked = def ? v !== false : !!v; g.addEventListener('change', () => GM_setValue(key, g.checked));
          return el('label', { class: 'hint expsub', title }, el('span', { class: 'expel', text: '└' }), g, text); };
        const subs = [sub('pcc_export_mdesc', true, '이미지에 가감점 설명 포함', '견적 이미지의 가점·감점을 항목마다 쉬운 설명과 함께 표시 (설명이 없는 항목은 이름만)'),
          sub('pcc_export_guide', false, '이미지에 추천 점수 기준표 포함', '견적 이미지에 추천 점수 기준표(10~0점)를 넣음')];
        const sync = () => subs.forEach(l => { const on = scoreChk.checked; l.classList.toggle('off', !on); l.querySelector('input').disabled = !on; l.title = on ? l.dataset.t : "'점수·가감점·이슈 포함'을 켜면 쓸 수 있습니다"; });
        subs.forEach(l => { l.dataset.t = l.title; });
        scoreChk.addEventListener('change', sync); sync();
        return el('div', { class: 'expopts' }, el('label', { class: 'hint expmain' }, scoreChk, '점수·가감점·이슈 포함'), ...subs);
      })(),
      ),
      // 1.2.2: 오류 제보는 내보내기 카드 밖 (오른쪽 아래 작은 글자)
      el('div', { class: 'reportln' }, el('button', { class: 'linkbtn', text: '오류 제보', title: '잘못 읽은 결과·가격·호환성 등 이상한 점 알리기', onclick: () => openReport() })));
  }

  function suggestBox(row, idx) {
    const n = row.suggest && byKey.get(row.suggest);
    if (!n) return null;
    return el('div', { class: 'suggest' }, el('span', { text: `지금 기준으로는 '${n.name}'(으)로 찾습니다.` }),
      el('button', { class: 'btn sm', text: '바꾸기', onclick: () => {
        const p = PCC.parseLine(row.line || ''), rp = n.cat === 'RAM' ? PCC.ramPack(n, p.cap, p.count || 1, p.kitAll) : { cap: p.cap, count: row.count };
        if (!row.cands.includes(row.suggest)) row.cands.unshift(row.suggest);
        Object.assign(row, { key: row.suggest, cat: n.cat, opt: defaultOpt(n, rp.cap, p.color), count: rp.count, custom: null, check: false, suggest: null });
        recheckBuild({ rows: [row] }); saveBuild(); render(); } }),
      el('button', { class: 'btn ghost sm', text: '그대로 두기', onclick: () => { row.suggestNo = row.suggest; row.suggest = null; saveBuild(); render(); } }));
  }
  // 선택 칸 폭을 '나올 수 있는 글자'(wide) 중 가장 긴 것에 맞춤: 안 보이는 선택 칸을 겹쳐 둠
  function fixW(sel, wide) {
    const ghost = el('select', { tabindex: '-1', 'aria-hidden': 'true', style: 'grid-area:1/1;visibility:hidden;pointer-events:none' }, wide.map(t => el('option', { text: t })));
    sel.style.gridArea = '1/1'; return el('span', { style: 'display:inline-grid;max-width:100%' }, ghost, sel);
  }
  function renderPart(row, idx) {
    const it = byKey.get(row.key);
    if (!it) return el('div', { class: 'miss' }, el('span', { text: '데이터에서 사라진 부품: ' + row.key.split('|')[1] }),
      el('button', { class: 'x', text: '×', onclick: () => { build.rows.splice(idx, 1); saveBuild(); render(); } }));
    const cand = el('select', { class: 'cand', title: (byKey.get(row.key) || {}).name || '다른 후보로 바꾸기' },
      row.cands.map(k => byKey.get(k)).filter(Boolean).map(c => el('option', { value: keyOf(c), selected: keyOf(c) === row.key, text: c.name })));
    cand.addEventListener('change', () => {
      const n = byKey.get(cand.value); const p = PCC.parseLine(row.line || '');
      const rp = n.cat === 'RAM' ? PCC.ramPack(n, p.cap, p.count || 1, p.kitAll) : { cap: p.cap, count: row.count };
      Object.assign(row, { key: cand.value, cat: n.cat, opt: defaultOpt(n, rp.cap, p.color), count: rp.count, custom: null, check: false, picked: true, suggest: null }); saveBuild(); render();
    });
    const sub = el('div', { class: 'sub' }), below = [];   // below: 부품 줄 아래 따로 놓을 안내(램 동일스펙 기준 제품 등)
    if (it.cat === 'SSD' && it.base) {
      // SSD: 같은 제품의 다른 용량(=다른 행)으로 바꾸기
      const sibs = db.items.filter(x => x.cat === 'SSD' && x.base === it.base);
      const capOf = x => (x.prices[0] && x.prices[0].opt) || x.name;
      const os = el('select', { title: '용량' }, sibs.map(x => el('option', { value: keyOf(x), selected: keyOf(x) === row.key,
        text: (() => { const q = x.prices[0], b = altOf(x, q), a = b && altSame(row, b) ? b : null; return capOf(x) + (q && q.price != null ? ' · ' + won(a ? a.price : q.price) + (a ? ' (동급)' : '') : ' (판매 정보 없음)'); })() })));
      os.addEventListener('change', () => { const n = byKey.get(os.value); row.key = os.value; row.opt = defaultOpt(n); row.custom = null; row.picked = true; row.suggest = null; if (!row.cands.includes(os.value)) row.cands.push(os.value); saveBuild(); render(); });
      // '(동급)' 글자 유무로 폭이 달라져 옆 칸이 움직이지 않게: 램과 같은 방식(fixW)
      sub.append(fixW(os, sibs.flatMap(x => { const q = x.prices[0], b = altOf(x, q); return !q || q.price == null ? [capOf(x) + ' (판매 정보 없음)'] : [capOf(x) + ' · ' + won(q.price), ...(b ? [capOf(x) + ' · ' + won(b.price) + ' (동급)'] : [])]; })));
    } else if (it.prices.length > 1 || (it.prices.length === 1 && it.prices[0].opt) || (row.opt && it.cat !== 'SSD')) {
      // 12/24: 램을 '동일스펙 최저가'로 계산 중이면 옵션 단가도 그 값으로 (단가 × 개수 = 오른쪽 금액이 맞게)
      const unit = p => (it.cat === 'RAM' && row.ramMode === 'same' && p.sameSpec != null ? p.sameSpec : p.price);
      if (it.cat === 'RAM') needRamLast(it);
      const none = p => { const l = ramLast(it, p.opt); return l ? ` · 품절, ${lastText(l)}` : ' (판매 정보 없음)'; };
      const opts = it.prices.map(p => ({ v: p.opt, t: (optText(it, p.opt) || '기본') + (unit(p) == null ? none(p) : ' · ' + won(unit(p)) + (unit(p) !== p.price ? ' (동일스펙)' : '')) }));
      if (row.opt && !it.prices.some(p => p.opt === row.opt)) opts.unshift({ v: row.opt, t: optText(it, row.opt) + ' (판매 정보 없음)' });
      const os = el('select', { title: optLabel(it.cat) }, opts.map(o => el('option', { value: o.v, selected: o.v === row.opt, text: o.t })));
      os.addEventListener('change', () => { row.opt = os.value; row.custom = null; saveBuild(); render(); });
      if (it.cat === 'RAM') {   // 12/26: '(동일스펙)' 글자 유무로 폭이 달라져 옆 드롭다운이 움직이던 것 — 두 경우의 글자를 모두 넣은 안 보이는 드롭다운을 겹쳐 폭을 맞춤
        const wide = it.prices.flatMap(p => [p.price, p.sameSpec].map(v => (optText(it, p.opt) || '기본') + (v == null ? none(p) : ' · ' + won(v) + (v !== p.price ? ' (동일스펙)' : ''))));
        sub.append(fixW(os, wide));
      } else sub.append(os);
    }
    if (it.cat === '그래픽카드') {
      // 그래픽카드 개수: 담은 메인보드의 x16 모양 슬롯 수까지 (보드가 없거나 슬롯 정보가 없으면 2개까지)
      const gs = gpuRowsOf(), max = Math.max(row.count || 1, gpuMax() - gs.filter(r => r !== row).reduce((a, r) => a + (r.count || 1), 0));   // 12/25: 다른 그래픽카드 줄까지 합쳐 한도 안에서
      if (gs.length > 1) { const mg = PCC.mainGpu(gs.map(r => ({ it: byKey.get(r.key), r }))); const main = mg && mg.r === row; sub.append(el('span', { class: 'gtag' + (main ? '' : ' sub2'), title: main ? '평균 점수·견적 판정에 쓰는 그래픽카드' : '평균 점수·견적 판정에서는 빠지고, 가격·전력·호환 검사에는 들어갑니다', text: main ? '주' : '보조' })); }
      if (max > 1) {
        const cs = el('select', { title: '그래픽카드 개수 (듀얼 그래픽카드)' }, Array.from({ length: max }, (_, i) => i + 1).map(n => el('option', { value: n, selected: n === (row.count || 1), text: n + '개' })));
        cs.addEventListener('change', () => { row.count = Number(cs.value); saveBuild(); render(); });
        sub.append(cs);
      }
    }
    if (it.cat === 'SSD') {   // 1.1.31: SSD 개수 (같은 SSD 여러 개)
      const ds = build.rows.filter(r => r.cat === 'SSD' && byKey.get(r.key));   // 12/28: 주·보조 (주 SSD만 평균 점수·판정에 씀, 사용자가 고를 수 있음)
      if (ds.length > 1) {
        const pick = L => { const m = PCC.mainSsd(L.map(r => ({ it: byKey.get(r.key), main: !!r.main, r }))); return m && m.r; }, main = pick(ds) === row;
        // 12/29: 표시와 버튼이 생겼다 없어지면 옆 칸이 밀려서, 두 칸짜리 선택을 늘 같은 폭으로 둠
        const toMain = () => {
          ds.forEach(r => { delete r.main; });
          if (pick(ds) !== row) row.main = true;   // 자동으로 고르는 SSD와 같으면 자동으로 되돌림
          saveBuild(); render(); showToast(`평균 점수와 판정에 이 SSD를 씁니다: ${it.name}`, 2200);
        };
        sub.append(el('span', { class: 'seg ssdm', role: 'group', 'aria-label': '주 SSD 고르기' },
          el('button', { type: 'button', class: main ? 'on' : '', 'aria-pressed': String(main), text: '주', title: main ? '평균 점수·견적 판정에 쓰는 SSD' : '이 SSD를 평균 점수·견적 판정에 쓰기', onclick: () => { if (!main) toMain(); } }),
          el('button', { type: 'button', class: main ? '' : 'on aux', disabled: main, 'aria-pressed': String(!main), text: '보조', title: main ? "다른 SSD에서 '주'를 누르면 이 SSD가 보조가 됩니다" : '평균 점수·견적 판정에서는 빠지고, 가격·전력·호환 검사에는 들어갑니다' })));
      }
      const cs = el('select', { title: 'SSD 개수 (같은 제품)' }, Array.from({ length: Math.max(8, (row.count || 1) + 4) }, (_, i) => i + 1).map(n => el('option', { value: n, selected: n === (row.count || 1), text: n + '개' })));
      cs.addEventListener('change', () => { row.count = Number(cs.value); saveBuild(); render(); });
      sub.append(cs);
    }
    if (it.cat === '시스템팬') {   // 시스템팬 개수 (옵션이 3팩이면 3팩 × 개수)
      const cs = el('select', { title: '시스템팬 개수 (고른 옵션 단위)' }, Array.from({ length: Math.max(10, row.count || 1) }, (_, i) => i + 1).map(n => el('option', { value: n, selected: n === (row.count || 1), text: n + '개' })));
      cs.addEventListener('change', () => { row.count = Number(cs.value); saveBuild(); render(); });
      sub.append(cs);
    }
    if (it.cat === '시스템팬' || (it.cat === 'CPU쿨러' && it.aio === undefined && PCC.radInfo(it))) sub.append(posSelect(row, it));
    if (it.cat === 'CPU쿨러' && PCC.radSwapOk(checkRows())) sub.append(radFanSelect(row));
    if (it.cat === 'RAM') {
      const pk = PCC.isPkg(it);
      const cs = el('select', { title: pk ? '세트 수 (패키지 한 세트 = 램 ' + PCC.PKG_STICKS + '개)' : '개수' }, (pk ? [1, 2] : [1, 2, 4]).map(n => el('option', { value: n, selected: n === row.count, text: n + (pk ? '세트' : '개') })));
      cs.addEventListener('change', () => { row.count = Number(cs.value); saveBuild(); render(); });
      const ms = el('select', { title: '가격 기준' }, [['same', '동일스펙 최저가'], ['product', '제품 최저가']].map(([v, t]) => el('option', { value: v, selected: v === row.ramMode, text: t })));
      ms.addEventListener('change', () => { row.ramMode = ms.value; saveBuild(); render(); });
      sub.append(cs, ms);
      if (pk) below.push(pkgNote());
      const po = row.opt ? it.prices.find(x => x.opt === row.opt) : it.prices[0];
      if (row.ramMode === 'same' && row.custom == null) { const n = sameFromEl(po, it); if (n) below.push(el('div', { class: 'sfline' }, n)); }
      if (po && po.price == null && po.sameSpec != null && row.ramMode === 'same') { const l = ramLast(it, po.opt); if (l) below.push(el('div', { class: 'sfline' }, el('span', { class: 'hint', text: `담은 제품 ${optText(it, po.opt)}: 품절, ${lastText(l)}` }))); }
    }
    const ra = rowAlt(row);
    if (it.cat === 'SSD') {
      const ms = el('select', { title: '가격 기준 (제품은 그대로, 가격만 바뀜)' }, [['same', '동급 최저가'], ['product', '제품 최저가']].map(([v, t]) => el('option', { value: v, selected: (v === 'product') === !(ra ? ra.on : row.altMode === 'same'), text: t })));
      ms.addEventListener('change', () => { row.altMode = ms.value; saveBuild(); render(); });
      sub.append(ms, el('button', { class: 'ginfo', text: 'i', title: '동급 최저가 기준 보기', onclick: e => { e.stopPropagation(); openAltHelp(it, ra); } }));
    }
    if (it.cat === 'SSD' && !ra && row.altMode !== 'product' && row.custom == null && (it.prices[0] || {}).price) below.push(el('div', { class: 'sfline' }, el('span', { class: 'samefrom', text: '동급 최저가: 담은 제품' })));
    if (it.cat === 'SSD' && ra && ra.on) below.push(el('div', { class: 'sfline' }, el(/^https:/.test(ra.it.link || '') ? 'a' : 'span', { class: 'samefrom', ...(/^https:/.test(ra.it.link || '') ? { href: ra.it.link, target: '_blank', rel: 'noopener noreferrer' } : {}), text: altCalm(ra) })));
    if (ra && altShow(ra)) { const nt = altNote(ra); below.push(altWarn(nt.h, nt.t)); }
    const p = rowPrice(row);
    const priceEl = el('span', { class: 'pr editable' + (p == null ? ' bad' : ''), title: '눌러서 가격 직접 입력', text: p == null ? '판매 정보 없음' : won(p) });
    if (row.custom != null) priceEl.append(el('span', { class: 'tag', text: '직접 입력' }));
    priceEl.addEventListener('click', () => {
      // 1.2.0: 부품 가격 직접 입력도 '45만'처럼 한글 단위 + 조합 중 Enter 처리 (Esc는 취소)
      const box = wonInput({ cls: 'priceinput', placeholder: '가격 (예: 45만)', value: p != null ? String(Math.round(p)) : '', focus: true,
        onCommit: (raw, v) => { row.custom = String(raw).trim() ? v : null; saveBuild(); render(); }, onCancel: () => box.replaceWith(priceEl) });
      priceEl.replaceWith(box);
    });
    // 1.2.2: 웹 넓은 화면은 상세를 오른쪽 칸(점수·합계 자리)에 띄우고, 그 밖에서는 상세 화면으로 이동
    // 12/24: '상세 · 다나와'를 줄 맨 앞에 — 옵션 드롭다운 길이와 상관없이 같은 자리에
    sub.prepend(el('button', { class: 'info', text: '상세', onclick: () => { if (isWide()) { state.buildSide = keyOf(it) === state.buildSide ? null : keyOf(it); render(); } else { state.selected = it; render(); } } }),
      ...(/^https:\/\//.test(it.link) ? [el('a', { class: 'info', href: it.link, target: '_blank', rel: 'noopener noreferrer', title: '다나와 상품 페이지 (새 탭)', text: '다나와' })] : []));
    // 성능·추천 점수 (10점 만점): 낮은 부품이 바로 보이게 색으로 구분
    // 12/24: 점수·가격(·원래 가격)은 한 묶음 — 좁은 화면에서 줄이 넘치면 묶음째 다음 줄 오른쪽으로 (가격만 왼쪽으로 떨어지지 않게)
    const ptail = el('span', { class: 'ptail' });
    if (it.cat !== '케이스' && (it.perf || it.rec)) {
      const lv = v => { const n = parseFloat(v); return isNaN(n) ? '' : n < 5 ? 'lo' : n < 7 ? 'mid' : 'hi'; };
      const pv = PCC.perfOf({ it }, checkRows()), ra = it.cat === 'RAM' && pv !== it.perf ? PCC.ramAdj(checkRows()) : null;   // 1.8.4: 램 총 용량에 따른 가감
      ptail.append(el('span', { class: 'scorebox', title: ra ? `클럭·CL 기준 ${it.perf}점, 담은 램 ${ra.gb}GB라 ${ra.d > 0 ? '+' : '-'}${Math.abs(ra.d)}점` : '시트의 성능 / 추천 점수 (10점 만점)' },
        el('span', { class: 'sc ' + lv(pv), text: '성능 ' + (pv || '-') + (ra ? ` (${ra.gb}GB ${ra.d > 0 ? '+' : '-'}${Math.abs(ra.d)})` : '') }),
        el('span', { class: 'sc ' + lv(it.rec), text: '추천 ' + (it.rec || '-') })));
    }
    ptail.append(priceEl);
    sub.append(ptail);
    if (row.custom != null) ptail.append(el('button', { class: 'info', text: '원래 가격', title: '직접 입력한 가격 지우기', onclick: () => { row.custom = null; saveBuild(); render(); } }));
    // 판매 정보가 없으면 대체 후보 제안
    let altBox = null;
    if (p == null) {
      const alts = alternatives(row);
      altBox = el('div', { class: 'alts' },
        el('div', { class: 'hint', text: alts.length ? '판매 정보가 없습니다. 대체 후보:' : '판매 정보가 없습니다. 다른 후보를 고르거나 가격을 눌러 직접 입력하세요.' }),
        alts.map(a => el('button', { class: 'alt', onclick: () => { a.apply(row); row.custom = null; saveBuild(); render(); } },
          el('span', { text: a.label }), el('b', { text: won(a.price) }))));
    }
    return el('div', { class: 'part' + (state.buildSide && state.buildSide === row.key && isWide() ? ' cur' : '') },
      el('div', { class: 'top' }, el('span', { class: 'cat', text: it.cat }), cand,
        row.check ? el('button', { class: 'tag', style: 'border:none;cursor:pointer;flex:none', title: '이름이 비슷한 제품이 있어 확실하지 않습니다. 후보 목록에서 맞는지 확인하세요. (누르면 표시를 지움)', text: '확인 필요', onclick: () => { row.check = false; saveBuild(); render(); } }) : null,
        el('button', { class: 'x', title: '견적에서 빼기', text: '×', onclick: () => { build.rows.splice(idx, 1); saveBuild(); render(); } })),
      sub, ...below, suggestBox(row, idx), lowRecWarn(it), GM_getValue('pcc_show_eval', false) ? partEvalLines(it) : null, altBox, row.line ? el('div', { class: 'src' }, el('span', { text: '읽은 글자: ', class: 'fnone' }), editableText(row.line, v => editRowText(idx, v), 'grow'),
        el('span', { class: 'edhint', text: '✎' })) : null);
  }

  // 평균 성능·추천 점수 (케이스 제외, 시트 계산기와 같은 방식) → 큰 숫자 두 칸
  // 1.2.2: 완본체 기본 8개 분류 중 견적에 없는 분류 (시스템팬은 선택 부품이라 뺌)
  function lackCats() {
    const have = new Set(build.rows.map(r => (byKey.get(r.key) || {}).cat || r.cat));
    return ['CPU', '메인보드', 'RAM', '그래픽카드', 'SSD', '파워서플라이', '케이스', 'CPU쿨러'].filter(c => !have.has(c));
  }
  // 빠진 부품 분류를 고른 채로 부품 검색 열기 ('없음' 칩·판정 보류의 '찾기' 버튼)
  function goFind(c) { qGone = null; if (state.cat !== c) { state.filters = []; state.fEdit = null; state.fPop = false; } state.cat = c; state.selected = null; state.query = ''; state.mode = 'search'; render(); }
  function renderScore(checks) {
    const avg = PCC.averageScores(checkRows(), avgMode());
    if (avg.perf === null && avg.rec === null) return null;
    const tile = (label, v) => el('div', { class: 'stile', title: avg.game && label === avg.label ? (v === null ? '그래픽카드와 CPU를 모두 담아야 계산합니다' : '비중: ' + Object.entries(PCC.GAME_W).map(([c, w]) => c + ' ' + w).join(', ')) : null }, el('div', { class: 'sl', text: label }),
      el('div', { class: 'sv' }, el('b', { text: v ?? '-' }), el('span', { text: ' / 10' })));
    // 1.2.0: 평균 추천 아래 구성 안내 (바로 이륙 / 가격 보고 판단 / 구성 변경 권장) + 추천 점수 기준표(ⓘ)
    const v = PCC.buildVerdict(checkRows());
    const used = new Set(checkRows().filter(r => r.it && r.it.cat !== '케이스').map(r => PCC.recGuideOf(r.it.rec)));
    // 1.2.2: 기본 부품이 빠졌으면 판정 대신 '판정 보류' + 빠진 부품 안내 (담은 부품만으로 '바로 이륙'이 나오지 않게). 지금 기준 판정은 참고로만
    const lack = lackCats(), hold = v && lack.length;
    const vbox = v ? el('div', { class: 'verdict ' + (hold ? 'hold' : v.tier) },
      // 12/24: ⓘ는 제목 바로 옆, 설명은 다음 줄 (판정 보류도 같은 모양)
      el('div', { class: 'vt' }, el('b', { text: hold ? '판정 보류' : v.title }), verdictInfoBtn(hold ? '' : v.tier)),
      el('div', { class: 'vtx', text: hold ? `빠진 부품: ${lack.join(', ')}` : v.text }),
      hold ? el('div', { class: 'vl' }, el('div', { text: '기본 부품을 모두 담으면 판정합니다.' }), el('div', { text: `지금 담은 부품만 보면 '${v.title}'입니다.` }),
        lack.includes('그래픽카드') ? el('div', { class: 'vi' }, el('span', {}, '반본체(그래픽카드 따로 구매)면 ', el('span', { class: 'vb', text: '그래픽카드를 담아 확인해 보세요.' }))) : null,
        lack.includes('CPU쿨러') ? el('div', { class: 'vi' }, el('span', {}, 'CPU 기본 쿨러를 쓰는 구성이면 ', el('span', { class: 'vb', text: '쿨러는 없어도 됩니다.' }))) : null) : null,
      hold ? el('div', { class: 'vgo' }, lack.map(c => el('button', { class: 'btn ghost sm', title: c + ' 부품 검색에서 골라 담기', text: c + ' 찾기 →', onclick: () => goFind(c) }))) : null,
      v.zero.length ? el('div', { class: 'vl vz' }, el('i', { class: 'wi' }, '!'), `0점 부품: ${v.zero.join(', ')} — 교체 권장`) : null,
      ...(hold ? [] : [['아쉬운 점', v.weak], ['참고', v.notes]].map(([k, a]) => { const l = verdictItems(a);
        return !l.length ? null : l.length === 1 ? el('div', { class: 'vl', text: `${k}: ${l[0]}` }) : el('div', { class: 'vl' }, el('div', { text: k + ':' }), ...l.map(t => { const k = t.indexOf(' — '); return el('div', { class: 'vi' }, k < 0 ? el('span', { text: t }) : el('span', {}, t.slice(0, k + 3), el('span', { class: 'vb', text: t.slice(k + 3) }))); })); })),
      // 1.2.2: 호환성 문제·주의가 있으면 판정 아래에 같이 알림 (판정은 추천 점수 기준이라 따로 봐야 함)
      (() => { const st = { bad: checks.filter(x => x.level === 'bad').length, warn: checks.filter(x => x.level === 'warn').length }; return st.bad || st.warn ? el('div', { class: 'vl ' + (st.bad ? 'vz' : 'vw') }, el('i', { class: 'wi' }, '!'), `호환성 ${st.bad ? `문제 ${st.bad}건` : ''}${st.bad && st.warn ? ', ' : ''}${st.warn ? `주의 ${st.warn}건` : ''} — 아래 호환성 검사를 꼭 확인` ) : null; })()) : null;
    return el('div', { class: 'sum scores', title: (avg.game ? '게임 성능은 그래픽카드와 CPU에 비중을 크게 둔 점수, 평균 추천은 부품 평균' : '부품 점수의 평균') + ' (케이스·시스템팬 제외, 10점 만점)' },
      el('div', { class: 'sgrid2' }, tile(avg.label, avg.perf), tile('평균 추천', avg.rec)), vbox);   // 1.2.2: '케이스를 뺀 부품의 평균 점수' 안내 줄은 뺌 (다 아는 내용)
  }
  // 1.2.0: 추천 점수 기준표 — ⓘ를 누르면 바로 아래에 펼침(터치 화면 포함), 견적에 쓰인 점수 단계는 진하게
  // 12/27: 성능 점수 기준표 — 추천과 달리 분류마다 기준이 달라 그 부품의 표만 보여 주고, 이 제품이 해당하는 줄을 진하게
  const perfGuideOf = cat => ((db.rules || {}).perfGuide || {})[cat] || null;
  function perfRowIdx(it, rows) {
    const v = parseFloat(it.perf); if (isNaN(v)) return -1;
    const at = f => rows.findIndex(f);
    if (it.cat === '파워서플라이') {   // 80PLUS 가산이 붙어 점수만으로는 줄을 고를 수 없음 → 용량으로
      const w = PCC.psuWatt(it);
      if (w) return at(r => r.s === (v === 0 ? '0' : v >= 10 ? '10' : w >= 1000 ? '9' : w >= 850 ? '8' : w >= 800 ? '7' : w >= 700 ? '6' : w >= 600 ? '4' : '2~3'));
    }
    if (it.cat === 'CPU쿨러') {   // 종류끼리 점수가 겹쳐서 종류·크기로
      const k = spec(it, '쿨러 종류') + ' ' + spec(it, '타워') + ' ' + spec(it, '분류'), rd = PCC.radInfo(it), z = rd && rd.size;
      const i = z ? at(r => r.t.includes('수랭') && r.t.includes(z + 'mm')) : at(r => /듀얼/.test(k) ? r.t.includes('듀얼타워') : /싱글/.test(k) ? r.t.includes('싱글타워') : false);
      if (i >= 0) return i;
    }
    let best = -1, bd = 9;
    rows.forEach((r, i) => {
      const n = (r.s.match(/[\d.]+/g) || []).map(Number); if (!n.length) return;
      const lo = /미만/.test(r.s) ? 0 : n[0], hi = /이상/.test(r.s) ? 10 : n.length > 1 ? n[1] : /미만/.test(r.s) ? n[0] - 0.01 : n[0], d = v < lo ? lo - v : v > hi ? v - hi : 0;
      if (d < bd - 1e-9) { bd = d; best = i; }
    });
    return best;
  }
  function perfGuideBox(items) {
    const g = perfGuideOf(items[0].cat) || [], rows = g.filter(r => /^[\d.]/.test(r.s)), intro = g.find(r => r.s === '기준'), adj = g.find(r => r.s === '가감'), cur = new Set(items.map(it => perfRowIdx(it, rows)));
    return el('div', { class: 'recguide pg' }, el('div', { class: 'pgh' }, el('b', { text: items[0].cat + ' 성능 점수 기준' }), intro ? el('span', { text: intro.t }) : null),
      ...rows.map((r, i) => el('div', { class: cur.has(i) ? 'cur' : '' }, el('b', { text: r.s }), el('span', {}, r.t, r.x ? el('i', { text: ' ' + r.x }) : null))),
      adj ? el('div', { class: 'pga' }, el('b', { text: '가감' }), el('span', { text: adj.t })) : null);
  }
  const infoBtn = (title, onclick) => el('button', { type: 'button', class: 'ginfo', text: 'i', title, 'aria-label': title, onclick: e => { e.stopPropagation(); onclick(e.currentTarget); } });
  function recInfoBtn(used) {
    const b = el('button', { class: 'ginfo', text: 'i', title: '추천 점수 기준 보기' });
    b.addEventListener('click', e => {
      e.stopPropagation();
      const holder = b.closest('.verdict, .dhead, .cmpwrap, td, th, .sum') || b.parentElement;
      const old = holder.querySelector(':scope > .recguide'); if (old) { old.remove(); return; }
      holder.append(recGuideBox(used));
    });
    return b;
  }
  // 1.2.2: 판정 옆 ⓘ — 판정(바로 이륙·가격 보고 판단·구성 변경 권장) 기준
  function verdictInfoBtn(tier) {
    const b = el('button', { class: 'ginfo', text: 'i', title: '판정 기준 보기' });
    b.addEventListener('click', e => {
      e.stopPropagation();
      const holder = b.closest('.verdict');
      const old = holder.querySelector(':scope > .recguide'); if (old) { old.remove(); return; }
      // 12/24: 라벨 열 고정 폭(설명 시작선 맞춤), 조건 덩어리는 줄바꿈 안 되게(\u00a0), 지금 판정은 판정 색 옅은 바탕 + 왼쪽 선 + 라벨만 굵게
      const nb = t => t.replace(/ /g, '\u00a0');
      const rows = [['go', '구성 변경 필요 없음', `평균 추천 6.0 이상 + ${nb('0·2점 부품 없음')} + ${nb('4점 부품 2개까지')}, 또는 ${nb('평균 7.0 이상')} + ${nb('0점 부품 없음')}`],
        ['ok', '가격 보고 판단', `평균 추천 5.0 이상 + ${nb('0점 부품 없음')} + ${nb('2점 부품 1개까지')}`],
        ['change', '구성 변경 권장', '그 밖의 경우']];
      holder.append(el('div', { class: 'recguide vguide' }, el('div', { class: 'hint', style: 'display:block', text: '판정 기준' }),
        ...rows.map(([k, t, d]) => el('div', { class: 'vrow ' + k + (k === tier ? ' cur' : '') }, el('b', { text: t }), el('span', { text: d }))),
        el('div', { class: 'hint', style: 'display:block;margin-top:4px', text: 'RTX 5070·RX 9070 GRE 이상 그래픽카드에 디램리스 SSD면 구성 변경 필요 없음에서 제외 · 보조 그래픽카드와 보조 SSD는 평균과 판정에서 뺌 · 시스템팬은 0점일 때만 판정에 넣음' })));
    });
    return b;
  }
  function recGuideBox(used, head) {
    return el('div', { class: 'recguide' }, el('div', { class: 'hint', style: 'display:block', text: head || '추천 점수 기준 (10점 만점, 2점 단위)' }),
      ...PCC.REC_GUIDE.map(([k, t]) => el('div', { class: (used && used.has(t) ? 'cur' : '') + (k === 0 ? ' z' : '') }, el('b', { text: k + '점' }), el('span', { text: t }))));
  }

  // '파워 계산' 탭: 계산기 탭의 견적으로 계산
  // 파워 계산 탭에서 부품 바로 담기: 검색 → 결과 누르면 견적에 담음 (계산기 견적과 같은 견적)
  function powerPicker() {
    const PCATS = ['전체', 'CPU', '그래픽카드', '메인보드', 'CPU쿨러', '케이스', '파워서플라이', 'RAM', 'SSD', '시스템팬'];
    state.pwCat = state.pwCat || '전체';
    const sel = { get value() { return state.pwCat || '전체'; } };
    const ms = miniSearch({ cats: PCATS, cur: state.pwCat, q: state.pwQ, placeholder: '부품 이름 (예: 9800X3D)',
      onCat: c => { state.pwCat = c; draw(); }, onInput: v => { state.pwQ = v; draw(); } });
    const inp = ms.inp;
    { const sb = ms.node.querySelector('.sbox'), row = el('div', { class: 'pwsrow' }); sb.replaceWith(row);   // 12/25: 검색창 옆 '자세히 찾기'
      row.append(sb, el('button', { class: 'btn ghost sm pwfind', title: '부품 검색 탭에서 점수·가격·조건을 보고 골라 담기', text: '자세히 찾기', onclick: () => enterPwMode(state.pwCat, false) })); }
    const list = el('div', { class: 'pwlist' });
    const draw = () => {
      list.replaceChildren();
      const q = inp.value.trim(); if (!q) return;
      const rs = PCC.search(db, q, sel.value === '전체' ? null : sel.value).sort((a, b) => (minPrice(a) === null) - (minPrice(b) === null)).slice(0, 8);
      if (!rs.length) { list.append(el('div', { class: 'hint', text: '검색 결과가 없습니다.' })); return; }
      rs.forEach(it => list.append(el('div', { class: 'btnrow aic jsb my2' },
        el('span', { class: 'f1' }, el('span', { class: 'cat', text: it.cat }), ' ' + it.name), el('button', { class: 'btn sm', text: '담기', onclick: () => { state.pwQ = ''; addQuiet(it); } }))));
    };
    setTimeout(draw, 0);
    return el('details', { class: 'pwpick', open: !checkRows().length || !!state.pwQ },
      el('summary', { text: '부품 바로 담기' }),
      el('div', { class: 'mt6' }, ms.node), list,
      el('div', { class: 'hint', text: '여기서 담은 부품은 계산기 탭 견적에도 들어갑니다.\nCPU·메인보드·파워서플라이처럼 하나만 담는 부품은 같은 종류가 있으면 바뀌고, 다른 그래픽카드가 있으면 바꿀지 추가할지 물어봅니다.' }));
  }
  // 12/25: 빠진 CPU·그래픽카드 — 누르면 그 분류로 고정된 추가 모드
  function powerLack() {
    const have = new Set(checkRows().map(r => r.it.cat)), lack = ['CPU', '그래픽카드'].filter(c => !have.has(c));
    if (!lack.length) return '';
    return el('div', { class: 'lackcats pwlack' }, el('b', { text: '없음:' }),
      lack.map(c => el('button', { class: 'lackchip', title: c + ' 골라 담고 돌아오기', text: c, onclick: () => enterPwMode(c, true) })),
      el('span', { class: 'hint', text: lack.includes('그래픽카드') ? '눌러서 담기 · 내장 그래픽 구성이면 그래픽카드 비워 두기' : '눌러서 담기' }));
  }
  function renderPowerTab() {
    controls.replaceChildren(el('div', { class: 'hint', text: '계산기 탭에 담은 견적으로 예상 소비 전력과 파워 용량을 계산합니다.\n팬·HDD를 더 달 계획이면 아래 옵션에 넣어 주세요.' }), powerPicker(), powerLack());
    const p = renderPower();
    if (p) { body.append(p); return; }
    body.append(el('div', { class: 'msg', text: '견적에 CPU나 그래픽카드가 없습니다. 위 "부품 바로 담기"로 담거나 계산기 탭에서 견적을 만들어 주세요.' }),
      el('div', { class: 'btnrow jc mt8' }, el('button', { class: 'btn sm', text: '계산기로 가기', onclick: () => { state.mode = 'build'; render(); } })));
  }
  // 계산기 탭의 한 줄 요약: 예상 소비 전력 · 권장 용량 · 담은 파워 판정 → 누르면 파워 계산 탭
  function renderPowerLine() {
    const rows = checkRows(), pc = PCC.psuCalc(rows, build.psu || {});
    if (!pc.ready) return null;
    const psuR = rows.find(r => r.it.cat === '파워서플라이');
    const pw = psuR ? PCC.psuWatt(psuR.it) : null;
    const t = PCC.psuTier(pc, pw), rc = pc.tiers[1];
    const judge = t ? { low: ['bad', '부족'], min: ['warnc', '여유 적음'], rec: ['good', '권장 이상'], sweet: ['good', '스윗스팟'] }[t] : null;
    return el('div', { class: 'sum pline1', title: '눌러서 파워 계산 탭 열기', onclick: () => { state.mode = 'power'; render(); } },
      // 1.2.2: 줄이 어색하게 넘어가지 않게 — 제목 한 줄 + 수치 한 줄 (수치 조각은 중간에서 안 끊김)
      el('span', { class: 'pl' }, el('b', { class: 'plt', text: '파워 계산' }),
        el('span', { class: 'plv' }, el('span', {}, '예상 ', el('b', { text: pc.load + 'W' })), el('span', {}, '권장 ', el('b', { text: rc.w + 'W' })),
          judge ? el('span', {}, '담은 ', el('b', { class: judge[0], text: `${pw}W` }), ` (${judge[1]})`) : '')),
      el('span', { class: 'plink', text: '자세히 →' }));
  }
  // 파워 계산기: 예상 최대 소비 전력 + 세 단계 용량(사용 가능·권장·스윗스팟) + 담은 파워 판정
  function renderPower() {
    const po = build.psu = build.psu || { fans: 0, hdd: 0, gpuMax: false };
    const rows = checkRows(), pc = PCC.psuCalc(rows, po);
    if (!pc.ready) return null;
    const psuR = rows.find(r => r.it.cat === '파워서플라이');
    const pw = psuR ? PCC.psuWatt(psuR.it) : null;
    const t = PCC.psuTier(pc, pw);
    const [mn, rc, sw] = pc.tiers;
    const box = el('div', { class: 'sum power' }, el('div', { class: 'sec', text: '파워 계산' }));
    const det = el('details', isWide() ? { open: '' } : {}, el('summary', {}, '예상 최대 소비 전력 ', el('b', { class: 'pload', text: pc.load + 'W' }), el('span', { class: 'muted', text: ' (부품별 내역)' })));
    pc.parts.forEach(([n, w, d]) => det.append(el('div', { class: 'pline' }, el('span', { text: n }), el('span', { class: 'muted', text: d }), el('b', { text: w + 'W' }))));
    box.append(det);
    const tile = (label, tr, extra) => el('div', { class: 'ptile' + (tr.key === 'rec' ? ' main' : '') },
      el('div', { class: 'pl', text: label }), el('div', { class: 'pv', text: tr.w + 'W' }), el('div', { class: 'pd', text: extra }));
    const v = rc.vendor;   // 그래픽카드 칩셋 제조사 공식 권장
    const recDesc = v && v.more ? `${v.chip.replace(/^(?=\d)/, 'RTX ')} 권장 + ${v.n > 1 ? '나머지' : '보조'} 카드${rc.raised ? ' (부하가 커서 올림)' : ''}` : v ? (rc.raised ? `${v.maker} 권장 ${v.w}W보다 부하가 커서 올림` : `${v.maker} 공식 권장${v.est ? ' (추정)' : ''}`) : `+${rc.pct}% · 순간 피크까지`;
    const tiles = [tile('사용 가능', mn, `+${mn.pct}% · 여유 적음`)];
    if (pc.merged) tiles.push(tile('권장 · 스윗스팟', rc, `${v ? recDesc : '+' + rc.pct + '% 이상'} · 효율 좋은 구간`));
    else tiles.push(tile('권장', rc, recDesc), tile('스윗스팟', sw, '부하율 70% 이하 · 효율 좋은 구간'));
    // 1.1.31: 담은 파워가 들어가는 카드에 '현재 견적' 표시
    const curIdx = !t || t === 'low' ? -1 : t === 'min' ? 0 : pc.merged ? 1 : t === 'rec' ? 1 : 2;
    if (curIdx >= 0 && tiles[curIdx]) { tiles[curIdx].classList.add('cur'); tiles[curIdx].prepend(el('span', { class: 'pcur', text: `현재 견적 ${pw}W` })); }
    box.append(el('div', { class: 'ptiles', style: `grid-template-columns:repeat(${tiles.length},1fr)` }, tiles));
    if (v && v.more) box.append(el('div', { class: 'hint', text: `그래픽카드가 ${v.n + 1}장이라 권장 용량을 ${v.maker}가 발표한 ${v.tag} 권장 파워(${v.w}W${v.est ? ', 추정' : ''})에 나머지 ${v.n}장의 소비 전력(${v.more}W)과 여유 20%를 더해 정합니다. → ${v.sum}W${rc.raised ? `\n부품 전체의 예상 소비 전력이 더 커서 ${rc.w}W로 올렸습니다.` : ''}` }));
    else if (v) box.append(el('div', { class: 'hint', text: `권장 용량은 ${v.maker}가 발표한 ${v.maker === 'NVIDIA' ? 'RTX ' + v.chip : v.chip} 권장 파워(${v.w}W)를 기준으로 합니다${v.est ? ' (공식 값을 찾지 못해 같은 전력대 기준으로 추정)' : ''}.\n그래픽카드 제품마다(오버클럭 모델 등) 더 높게 권장하기도 하니 제품 페이지도 확인해 주세요.` }));
    if (pw) {
      const rate = Math.round(pc.load / pw * 100);
      const msg = { low: ['bad', `담은 파워 ${pw}W → 용량 부족 (사용 가능 ${mn.w}W 이상 필요)`], min: ['warnc', `담은 파워 ${pw}W → 사용 가능 (부하율 약 ${rate}%, 권장 ${rc.w}W보다 작음)`],
        rec: ['good', `담은 파워 ${pw}W → 권장 이상 (부하율 약 ${rate}%)`], sweet: ['good', `담은 파워 ${pw}W → 스윗스팟 (부하율 약 ${rate}%, 효율이 좋은 구간)`] }[t];
      box.append(el('div', { class: 'pnow ' + msg[0], text: msg[1] }));
    }
    // 12/25: 권장 용량 이상 파워 찾기 → 일반 부품 검색 (추가 모드 아님)
    box.append(el('button', { class: 'btn ghost sm pwpsu', text: `권장 ${rc.w}W 이상 파워 찾기 →`, onclick: () => {
      Object.assign(state, { query: '', cat: '파워서플라이', filters: [{ h: '정격 출력', op: 'range', min: String(rc.w), max: '' }], fEdit: null, fPop: false, fQ: '', sort: 'auto', minPrice: '', maxPrice: '', side: null, selected: null, mode: 'search' });
      if (searchInput) searchInput.value = '';
      panel.scrollTop = 0; render();
    } }));
    // 옵션: 추가 팬, HDD, 그래픽카드 최대 제한 전력
    const num = (key, min) => {
      const i = el('input', { type: 'number', step: '1', min: String(min), max: '20', value: String(po[key] || 0) });
      i.addEventListener('change', () => { po[key] = Math.max(min, Math.min(20, Math.round(Number(i.value) || 0))); saveBuild(); render(); });
      return i;
    };
    const caseR = rows.find(r => r.it.cat === '케이스');
    const caseFans = caseR ? PCC.fanCount(spec(caseR.it, '기본 제공 팬')) : 0;   // 1.1.29: 전력 계산(psuCalc)과 같은 식 ('*3(일체형)*2' = 6개)
    const gChk = el('input', { type: 'checkbox' }); gChk.checked = !!po.gpuMax;
    gChk.addEventListener('change', () => { po.gpuMax = gChk.checked; saveBuild(); render(); });
    // 1.1.25: 견적에 담은 시스템팬은 자동으로 셈 → 칸은 '그 외 추가 팬'(견적에 없는 팬, 0 이상), 팬갈이는 '케이스 기본 팬 N개 중 몇 개 사용'
    const sysN = rows.filter(r => r.it.cat === '시스템팬').reduce((a, r) => a + PCC.fanUnits(r), 0);   // 1.1.26: N개 일체형 포함
    // 예전 방식(추가 팬 음수 = 기본 팬 일부 뗌, '뗌' 체크)으로 저장된 값은 남길 개수로 옮김
    if (caseR && (po.fans < 0 || po.noCaseFans)) {
      po.caseKeep = po.noCaseFans ? 0 : Math.max(0, caseFans + po.fans); po.caseKeepFor = caseR.it.name;
      if (po.fans < 0) po.fans = 0; delete po.noCaseFans; saveBuild();
    }
    const keep = PCC.caseKeepOf(caseR && caseR.it, caseFans, po);
    const kIn = el('input', { type: 'number', step: '1', min: '0', max: String(caseFans), value: String(keep) });
    kIn.addEventListener('change', () => { po.caseKeep = Math.max(0, Math.min(caseFans, Math.round(Number(kIn.value) || 0))); po.caseKeepFor = caseR.it.name; saveBuild(); render(); });
    box.append(el('div', { class: 'popts' },
      caseFans ? el('label', {}, '케이스 기본 팬 ', kIn, ` / ${caseFans}개 사용`) : '',
      el('label', {}, sysN ? '그 외 추가 팬 ' : '추가 팬 ', num('fans', 0), '개'),
      el('label', {}, 'HDD ', num('hdd', 0), '개'),
      el('label', {}, gChk, ' 그래픽카드 최대 제한 전력 기준')));
    box.append(el('div', { class: 'hint', text: (caseFans ? `팬갈이로 케이스 기본 팬을 떼면 남겨 쓸 개수만 넣어 주세요(0이면 전부 뗌).\n` : '') + (sysN ? `견적에 담은 시스템팬 ${sysN}개는 자동으로 들어가니, '그 외 추가 팬'에는 견적에 없는 팬만 넣어 주세요.` : `시스템팬을 견적에 담으면 자동으로 셉니다. 견적에 없는 팬은 '추가 팬'에 넣어 주세요.`) }),
      el('div', { class: 'hint', text: '팬 미포함 수랭 쿨러는 견적에 담은 시스템팬을 라디에이터에 먼저 다는 것으로 셉니다. 모자라면 라디에이터 크기만큼(360 → 3개) 단 기준입니다.' }));
    return box;
  }

  function renderCompat(res) {
    const box = el('div', { class: 'sum compat' }, el('div', { class: 'sec', text: '호환성 검사' }));
    if (!res.length) { box.append(el('div', { class: 'hint', text: '검사할 수 있는 부품 조합이 아직 없습니다. (CPU·메인보드·케이스·파워 등을 담으면 검사합니다)' })); return box; }
    // 12/24: 제목 끝 '(상단)'과 설명 앞 '상단: '이 겹치면 '360mm 수랭 (상단): …'으로 합쳐 표시 (내보내기와 같은 정리)
    const tidy = x => { const m = String(x.title).match(/^(.+?):\s(.*)\s\(([^()·,]+)\)$/); return m && x.detail && x.detail.startsWith(m[3] + ': ') ? { ...x, title: `${m[1]} (${m[3]}): ${m[2]}`, detail: x.detail.slice(m[3].length + 2) } : x; };
    const item = x0 => { const x = tidy(x0); return el('div', { class: 'ci ' + x.level },
      el('span', { class: 'ic', text: x.level === 'bad' ? '✗' : x.level === 'warn' ? '!' : x.level === 'note' ? 'i' : '✓' }),
      el('div', {}, el('div', { class: 'ct', text: x.title }), x.detail ? el('div', { class: 'cd', text: x.detail }) : null)); };
    const bad = res.filter(x => x.level === 'bad' || x.level === 'warn'), notes = res.filter(x => x.level === 'note'), ok = res.filter(x => x.level === 'ok');
    bad.forEach(x => box.append(item(x)));
    if (!bad.length) box.append(el('div', { class: 'ci ok' }, el('span', { class: 'ic', text: '✓' }), el('div', { class: 'ct', text: notes.length ? `문제를 찾지 못했습니다 · 참고 ${notes.length}개` : '문제를 찾지 못했습니다.' })));
    notes.forEach(x => box.append(item(x)));   // 문제는 아니지만 알아 둘 것 (예: Y자 케이블 사용)
    if (ok.length) {
      const det = el('details', {}, el('summary', { text: `통과한 항목 ${ok.length}개` }));
      ok.forEach(x => det.append(item(x)));
      box.append(det);
    }
    box.append(el('div', { class: 'hint mt6', text: '시트의 스펙으로 확인한 결과입니다.' }));
    return box;
  }

  // 1.1.31: 금액 입력 — '493만', '49.3만', '1억 2천만', '4,930,000원' 모두 원 단위 숫자로
  function parseWon(v) {
    const t = String(v || '').replace(/[,\s원₩]/g, '');
    if (!/[억만천백]/.test(t)) { const d = t.replace(/[^\d]/g, ''); return d ? Number(d) : 0; }
    const small = x => { let r = 0; String(x || '').replace(/(\d+(?:\.\d+)?)(천|백|십)?/g, (m, a, u) => { r += parseFloat(a) * (u === '천' ? 1000 : u === '백' ? 100 : u === '십' ? 10 : 1); return m; }); return r; };
    const m = t.match(/^(?:(.*?)억)?(?:(.*?)만)?(.*)$/);
    return Math.round(small(m[1]) * 1e8 + small(m[2]) * 1e4 + small(m[3]));
  }
  // 1.2.0: 금액 입력칸 — 한글 입력 중(조합 중) Enter를 눌러도 '만'이 빠지지 않게 조합이 끝난 뒤 값으로 저장
  //   (예전: 조합 중 Enter → change가 먼저 일어나 '50'만 저장되어 50원이 됨). 입력하는 동안 '= 500,000원' 미리 보기,
  //   터치 화면은 숫자 키패드로 '만'을 칠 수 없어 [억][만][천] 단위 버튼을 붙임
  function wonInput({ value = '', placeholder = '', cls = '', title = '', onCommit, onCancel, focus = false }) {
    const touch = (() => { try { return matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } })();
    const i = el('input', { class: cls, placeholder, title, value, inputmode: touch ? 'decimal' : 'text', enterkeyhint: 'done' });
    const prev = el('span', { class: 'wonprev' });
    const box = el('span', { class: 'wonbox' }, i);
    let composing = false, enterWait = false, closed = false;
    const showPrev = () => { const v = i.value; prev.textContent = /[억만천]/.test(v) && parseWon(v) ? '= ' + parseWon(v).toLocaleString('ko-KR') + '원' : ''; };
    const commit = () => {
      if (closed) return;
      if (i.value.trim() === String(value).trim()) {   // 12/25: 값이 그대로면 저장·다시 그리기를 하지 않음 (누르던 다른 버튼이 씹히지 않게)
        if (focus) { closed = true; if (onCancel) onCancel(); } else i.blur();
        return;
      }
      closed = true; setTimeout(() => onCommit && onCommit(i.value, parseWon(i.value)), 0);
    };
    i.addEventListener('compositionstart', () => { composing = true; });
    i.addEventListener('compositionend', () => { composing = false; showPrev(); if (enterWait) { enterWait = false; commit(); } });
    i.addEventListener('input', showPrev);
    i.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.keyCode === 229 && enterWait) {
        e.preventDefault();
        if (composing || e.isComposing || e.keyCode === 229) { enterWait = true; return; }   // 조합이 끝나면(compositionend) 저장
        commit();
      } else if (e.key === 'Escape') { closed = true; if (onCancel) onCancel(); }
    });
    i.addEventListener('blur', () => { if (!closed) setTimeout(() => { if (!closed && !box.contains(document.activeElement) && !(box.getRootNode().activeElement && box.contains(box.getRootNode().activeElement))) commit(); }, 0); });
    // 1.2.2: 터치 화면 [억][만][천] 단위 버튼은 너무 작아 누르기 힘들어서 뺌 (숫자 키패드로 숫자만 입력)
    box.append(prev);
    if (focus) setTimeout(() => { i.focus(); i.select(); }, 0);
    box.input = i;
    return box;
  }
  function renderSum() {
    const parts = build.rows.reduce((s, r) => s + (rowPrice(r) || 0), 0);
    const asm = asmCalc(build), ex = exOf(build), exS = exSum(ex);
    const total = parts + exS + (asm ? asm.fee : 0);
    const missing = build.rows.filter(r => rowPrice(r) == null).length;
    const n = parseWon;
    const sale = n(build.sale), disc = n(build.discount), real = Math.max(0, sale - disc);
    const box = el('div', { class: 'sum totals' });
    const money = (key) => wonInput({ placeholder: key === 'discount' ? '예: 10만' : (total ? `예: ${Math.max(1, Math.round(total / 10000))}만` : '예: 150만'),   // 12/24: 판매가 예시는 지금 견적 총합 근처로
      value: n(build[key]) ? n(build[key]).toLocaleString('ko-KR') : '',   // 1.1.31: '493만'처럼 한글 단위도
      onCommit: (raw, v) => { build[key] = v ? String(v) : ''; saveBuild(); render(); }, onCancel: () => render() });
    // 1.2.2: 조립비를 켜고 꺼도 줄 수·굵기가 바뀌지 않게 — 부품 합계 / 조립비 / OS 설치 / 총합 네 줄 고정, 끈 항목은 흐리게
    box.append(el('div', { class: 'line' }, el('span', { text: '부품 합계' }), el('span', { text: won(parts) })));
    if (ex.length) box.append(el('div', { class: 'line' }, el('span', { text: '액세서리' }), el('span', { text: won(exS) })));
    // 조립비: 쿨러 종류로 자동 (싱글공랭·듀얼공랭·수랭), 금액은 눌러서 직접 바꿀 수 있음
    const asmV = asm || asmCalc({ ...build, asm: true });   // 꺼져 있어도 어떤 조립비인지 보여 줌
    const asmChk = el('input', { type: 'checkbox' }); asmChk.checked = !!asm;
    asmChk.addEventListener('change', () => { build.asm = asmChk.checked; GM_setValue('pcc_asm_default', asmChk.checked); saveBuild(); render(); });
    const feeIn = wonInput({ value: asmV.fee.toLocaleString('ko-KR'), title: '눌러서 금액 바꾸기 (비우면 기본 금액)',
      onCommit: (raw, v) => { build.asmCustom = !/\d/.test(raw) || v === asmV.base ? null : v; saveBuild(); render(); }, onCancel: () => render() });
    if (!asm) { feeIn.input.disabled = true; feeIn.classList.add('off'); }
    box.append(el('div', { class: 'line' + (asm ? '' : ' off') }, el('label', { class: 'asm' }, asmChk, ' ' + asmV.label), feeIn));
    const osChk = el('input', { type: 'checkbox' }); osChk.checked = !!build.asmOs; osChk.disabled = !asm;
    osChk.addEventListener('change', () => { build.asmOs = osChk.checked; saveBuild(); render(); });
    box.append(el('div', { class: 'line sub' + (asm ? '' : ' off') }, el('label', { class: 'asm hint' }, osChk, ` OS 설치 포함 (+${won(ASM_DEF.os)})`), el('span', { class: 'hint' }, '컴퓨존 기준 ', (() => { const ib = el('button', { class: 'ginfo', text: 'i', title: '부품 합계는 다나와 최저가 기준이고, 액세서리는 직접 적은 가격입니다. 조립비는 시트 계산기와 같은 컴퓨존 기준(싱글공랭 3.5만, 듀얼공랭 4만, 수랭 4.5만, OS 설치 +1만)이며 쿨러 종류로 자동으로 정합니다.' }); ib.addEventListener('click', e => { e.stopPropagation(); const bx = ib.closest('.sum'), o = bx.querySelector(':scope > .asmnote'); if (o) { o.remove(); return; } bx.append(el('div', { class: 'hint asmnote', style: 'display:block;margin-top:6px', text: ib.title })); }); return ib; })())),
      el('div', { class: 'line big' }, el('span', { text: '총합' }), el('span', { text: won(total) })));
    if (missing) box.append(el('div', { class: 'hint bad', text: `판매 정보가 없는 부품 ${missing}개는 합계에서 빠졌습니다. 일시 품절이거나 단종된 제품일 수 있으니, 용량·색상 목록에서 판매 중인 옵션을 골라 비교해 보세요.` }));
    box.append(el('div', { class: 'line' }, el('span', { text: '완본체 판매가' }), money('sale')),
      el('div', { class: 'line' }, el('span', { text: '할인·적립 (상품권, 포인트 등)' }), money('discount')));
    if (sale) {
      const diff = total - real, rate = total ? diff / total * 100 : 0;
      box.append(el('div', { class: 'line' }, el('span', { text: '체감가' }), el('span', { text: won(real) })),
        el('div', { class: 'line big' }, el('span', { text: '총합보다 ' + (diff >= 0 ? '저렴' : '비쌈') }),
          el('span', { class: diff >= 0 ? 'good' : 'bad', text: won(Math.abs(diff)) + ` (${Math.abs(rate).toFixed(1)}%)` })));
    }
    // 1.2.2: 기준 안내 3줄은 '컴퓨존 기준' 옆 ⓘ로 접음
    return box;
  }

  // 부품 검색 → 상세 화면: 그 부품 하나의 상세 스펙(전체 항목) 이미지 저장
  async function partSpecImage(it, how) {
    const r = { key: keyOf(it), cat: it.cat, opt: defaultOpt(it), count: 1 };
    const blob = await toBlob(specCanvas([r], true, '부품 상세 스펙'));
    const save = () => download(blob, `부품상세스펙_${it.name.replace(/[\\/:*?"<>|]/g, '').slice(0, 40)}_${stamp()}.png`);
    if (how === 'copy') {
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); showToast('부품 상세 스펙 이미지를 복사했습니다. 글쓰기 화면에 붙여넣으세요.', 2200); }
      catch (e) { save(); showToast('이 사이트에서는 이미지 복사가 막혀 있어 파일로 저장했습니다.', 2500); }
      return;
    }
    save(); showToast('부품 상세 스펙 이미지를 저장했습니다.', 1800);
  }
  // ===== 가격 추이 (부품 상세) =====
  // 저장소의 history/trend/<분류>.json(가격이 바뀔 때마다 자동 기록)을 그 분류의 상세를 처음 열 때 한 번 받음
  //   파일: { dates: ['2026-11-22 00:00', …], items: { '제품명|옵션': [[회차 번호, 가격], …] } }, 가격 0 = 그때 판매 가격 없음
  const TREND_FILE = { 'CPU': 'cpu', '메인보드': 'mainboard', 'RAM': 'ram', '그래픽카드': 'vga', 'SSD': 'ssd', '파워서플라이': 'psu', '케이스': 'case', 'CPU쿨러': 'cooler', '시스템팬': 'fan' };
  const trends = {}, DAY = 864e5, trendTime = x => new Date(x.replace(' ', 'T') + ':00+09:00').getTime(), kst = t => new Date(t + 324e5), mdOf = t => `${kst(t).getUTCMonth() + 1}/${kst(t).getUTCDate()}`;
  const loadTrend = cat => { const c = trends[cat]; if (c && (c.job || c.d && Date.now() - c.ts < 36e5 || c.fail && Date.now() - c.fail < 6e4)) return c.job || Promise.resolve();
    const n = trends[cat] = { d: c && c.d }; return n.job = fetchText(DATA_BASE + 'history/trend/' + TREND_FILE[cat] + '.json?t=' + Math.floor(Date.now() / 18e5)).then(t => { const j = JSON.parse(t); j.time = j.dates.map(trendTime); n.d = j; n.ts = Date.now(); }).catch(() => { n.fail = Date.now(); }).then(() => { n.job = null; }); };
  // 한 옵션의 추이 → 구간 [시작, 끝, 가격]. 하루 안팎만 튀었다가 돌아온 값과 보통 가격의 40%가 안 되는 값(다른 용량이 잘못 잡힌 것 등)은 뺌, 끝은 화면에 보이는 지금 가격
  function trendSeries(d, name, opt, now) {
    const h = d && d.items[name + '|' + (opt || '')]; if (!h || !h.length) return null;
    const T = d.time, end = Math.max(T[T.length - 1], Math.min(Date.now(), T[T.length - 1] + 2 * DAY));
    let g = h.map(([i, p], k) => ({ i, n: (k + 1 < h.length ? h[k + 1][0] : T.length) - i, p, a: T[i], b: k + 1 < h.length ? T[h[k + 1][0]] : end, z: k + 1 < h.length ? T[h[k + 1][0] - 1] : end }));   // z = 그 가격을 마지막으로 본 때
    if (now && g[g.length - 1].p !== now) { const l = g[g.length - 1]; l.b = T[T.length - 1]; l.z = Math.min(l.z, l.b); g.push({ n: 1, p: now, a: l.b, b: end, z: end }); }
    const w = g.filter(x => x.p).flatMap(x => Array(x.n).fill(x.p)).sort((a, b) => a - b), mid = w[w.length >> 1], all = w.length;
    const low = x => x.p && x.p <= mid * 0.4; g.forEach((x, k) => { x.w = low(x) ? (k && g[k - 1].w || 0) + x.b - x.a : 0; }); for (let k = g.length - 2; k >= 0; k--) if (g[k].w && g[k + 1].w) g[k].w = g[k + 1].w;   // 싼 값이 2주 넘게 이어졌으면 잘못 잡힌 값이 아니라 실제 가격
    g = g.filter((x, k) => !x.p || k === g.length - 1 || !low(x) || x.n > all / 2 || x.w >= 14 * DAY);
    const far = (a, b) => Math.abs(a / b - 1) > 0.12;
    for (let more = true; more;) { more = false;
      for (let k = 1; k < g.length - 1; k++) { const x = g[k], a = g[k - 1], b = g[k + 1];
        if (x.p && a.p && b.p && x.n <= 2 && x.b - x.a < 1.6 * DAY && a.n + b.n > x.n && far(x.p, a.p) && far(x.p, b.p) && (x.p > a.p) === (x.p > b.p)) { a.b = x.b; a.n += x.n; g.splice(k, 1); more = true; break; } } }
    g.forEach((x, k) => { if (k + 1 < g.length) x.b = g[k + 1].a; });
    const o = []; g.forEach(x => { const l = o[o.length - 1]; if (l && l.p === x.p) { l.b = x.b; l.n += x.n; l.z = x.z; } else o.push({ ...x }); });
    while (o.length && !o[0].p) o.shift();
    return o.length ? o : null;
  }
  // 최근 30일 최저: { lo, t(그 가격이었던 마지막 날), days(기록 기간), flat }
  function trendLow(g) {
    const end = g[g.length - 1].b, from = Math.max(g[0].a, end - 30 * DAY), r = g.filter(x => x.p && x.b > from), lo = Math.min(...r.map(x => x.p)), l = r.filter(x => x.p === lo).pop();
    return { lo, t: l.z, days: Math.round((end - from) / DAY), flat: r.every(x => x.p === lo) };
  }
  const manWon = v => v >= 1e7 ? Math.round(v / 1e4).toLocaleString('ko-KR') + '만' : v >= 1e5 ? (v / 1e4).toFixed(1) + '만' : Math.round(v).toLocaleString('ko-KR');
  function trendChart(g, W, H, low, big) {
    const S = (t, a, x) => { const n = document.createElementNS('http://www.w3.org/2000/svg', t); Object.entries(a).forEach(([k, v]) => n.setAttribute(k, v)); if (x != null) n.textContent = x; return n; };
    const v = g.filter(x => x.p).map(x => x.p), t0 = g[0].a, t1 = g[g.length - 1].b; let lo = Math.min(...v), hi = Math.max(...v);
    if (hi - lo < lo * 0.1) { const m = (lo + hi) / 2; lo = m * 0.95; hi = m * 1.05; }   // 1% 변동이 폭락처럼 보이지 않게 눈금 폭은 최소 10%
    const L = 52, Rr = 8, top = big ? 26 : 10, bot = H - (big ? 40 : 22), X = t => L + (t - t0) / ((t1 - t0) || 1) * (W - L - Rr), Y = p => top + (hi - p) / ((hi - lo) || 1) * (bot - top), f = x => x.toFixed(1);
    const svg = S('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'tdsvg', role: 'img', 'aria-label': '가격 추이 그래프' });
    [hi, (hi + lo) / 2, lo].forEach(p => svg.append(S('line', { x1: L, x2: W - Rr, y1: f(Y(p)), y2: f(Y(p)), class: 'tdg' }), S('text', { x: L - 6, y: f(Y(p) + 4), class: 'tdt', 'text-anchor': 'end' }, manWon(p))));
    const nT = W > 420 ? 4 : 3; for (let k = 0, was = ''; k < nT; k++) { const t = t0 + (t1 - t0) * k / (nT - 1); if (mdOf(t) === was) continue; was = mdOf(t); svg.append(S('text', { x: f(X(t)), y: H - 5, class: 'tdt', 'text-anchor': k === 0 ? 'start' : k === nT - 1 ? 'end' : 'middle' }, mdOf(t))); }
    let path = '', prev = 0; g.forEach(x => { if (x.p) path += (prev ? `V${f(Y(x.p))}` : `M${f(X(x.a))} ${f(Y(x.p))}`) + `H${f(X(x.b))}`; prev = x.p; });
    svg.append(S('path', { d: path, class: 'tdl' }));
    const last = g[g.length - 1];
    // 보이는 기간의 최고·최저: 그 가격을 마지막으로 본 때에 점. 가격과 날짜까지 적음 (폰에도: 사용자 결정 12/27)
    const ends = (Math.max(...v) === Math.min(...v) ? [['변동 없음', v[0]]] : [['최고', Math.max(...v)], ['최저', Math.min(...v)]]).map(([n, p]) => { const x = g.filter(q => q.p === p).pop(); return { n, p, t: x === last ? t1 : Math.min(Math.max(x.z, x.a), x.b) }; });
    if (big) ends.forEach(m => { const x = X(m.t), hiM = m.n !== '최저', flat = m.n === '변동 없음', at = x < L + 66 ? 'start' : x > W - Rr - 66 ? 'end' : 'middle';
      if (m.t < t1) svg.append(S('circle', { cx: f(x), cy: f(Y(m.p)), r: 4, class: hiM ? 'tdhigh' : 'tdlow' }));
      svg.append(S('text', { x: f(at === 'start' ? Math.max(L, x - 4) : at === 'end' ? Math.min(W - 2, x + 4) : x), y: f(Y(m.p) + (hiM ? -9 : 17)), class: 'tdm ' + (flat ? 'tdt' : hiM ? 'hi' : 'lo'), 'text-anchor': at }, flat ? `${m.n} ${won(m.p)}` : `${m.n} ${won(m.p)} (${m.t === t1 && !low.sold ? '지금' : mdOf(m.t)})`)); });
    else if (low.t < last.a) svg.append(S('circle', { cx: f(X(low.t)), cy: f(Y(low.lo)), r: 4, class: 'tdlow' }));
    svg.append(S('circle', { cx: f(X(t1)), cy: f(Y(last.p)), r: 4, class: 'tdnow' }));
    const vl = S('line', { y1: top, y2: bot, class: 'tdv' }), dot = S('circle', { r: 4, class: 'tdnow' }), hv = S('g', { style: 'display:none' }); hv.append(vl, dot); svg.append(hv);
    const read = el('div', { class: 'tdread', hidden: true });
    const at = e => { const b = svg.getBoundingClientRect(), px = (e.clientX - b.left) * W / b.width, near = ends.map(m => ({ m, d: Math.abs(X(m.t) - px) })).sort((a, c) => a.d - c.d)[0], snap = near.d <= 9 && ends.length > 1 ? near.m : null;   // 최고·최저 근처(9px)면 그 지점에 붙음
      const t = snap ? snap.t : Math.min(t1, Math.max(t0, t0 + (px - L) / (W - L - Rr) * (t1 - t0))), x = snap ? g.filter(q => q.p === snap.p).pop() : g.find(q => t <= q.b) || last;
      vl.setAttribute('x1', X(t)); vl.setAttribute('x2', X(t)); dot.setAttribute('cx', X(t)); dot.setAttribute('cy', Y(x.p || lo)); dot.style.display = x.p ? '' : 'none'; hv.style.display = '';
      svg.classList.add('hov'); read.hidden = false; read.textContent = `${snap ? snap.n + ' · ' : ''}${mdOf(t)} · ${x.p ? won(x.p) : '판매 가격 없음'}`; read.style.left = Math.min(Math.max(X(t) / W * 100, 24), 82) + '%'; };
    svg.addEventListener('pointermove', at); svg.addEventListener('pointerdown', at); svg.addEventListener('pointerleave', () => { svg.classList.remove('hov'); hv.style.display = 'none'; read.hidden = true; });
    return el('div', { class: 'tdwrap' }, svg, read);
  }
  // 상세의 가격 아래에 넣는 칸. rows: 옵션이 여러 개인 제품의 가격표 줄 [{ opt, price, tr }] — 줄을 누르면 그 옵션의 추이로 바뀜
  // 품절: 지금 가격이 없는 제품이 마지막으로 팔리던 때까지의 추이 (뒤의 '가격 없음' 구간은 뗌)
  const soldSeries = (d, name, opt) => { const g = trendSeries(d, name, opt, 0); if (!g) return null; while (g.length && !g[g.length - 1].p) g.pop(); if (!g.length) return null; const l = g[g.length - 1]; if (l.z > l.a) l.b = l.z; return g; };
  const soldDay = t => (kst(t).getUTCFullYear() === kst(Date.now()).getUTCFullYear() ? '' : String(kst(t).getUTCFullYear()).slice(2) + '년 ') + mdOf(t);
  // 1.8.0.2: 품절된 램 용량의 마지막 가격 { price, z } — 보여 주기만 하고 합계에는 넣지 않음 (사용자 결정 12/29)
  function ramLast(it, opt) {
    const d = (trends.RAM || {}).d, g = d && it.cat === 'RAM' ? soldSeries(d, it.name, opt) : null, l = g && g[g.length - 1];
    return l && l.p ? { price: l.p, z: l.z } : null;
  }
  const lastText = l => `마지막 ${won(l.price)} (${soldDay(l.z)})`;
  // 품절된 용량이 있는 램이 화면에 있을 때 기록을 한 번 받고, 받으면 다시 그림 (글을 쓰거나 목록을 펼친 중이면 끝날 때까지 기다림)
  let ramLastJob = false;
  function needRamLast(it) {
    if (ramLastJob || (trends.RAM || {}).d || !it.prices.some(p => p.price == null)) return;
    ramLastJob = true;
    const show = () => { if (backTyping() || (root.activeElement || {}).tagName === 'SELECT') setTimeout(show, 700); else render(); };
    Promise.resolve(loadTrend('RAM')).then(() => { ramLastJob = false; if ((trends.RAM || {}).d) show(); });
  }
  function soldBox(it, msg) {
    if (!TREND_FILE[it.cat] || it.bundleOf) return null;
    const box = el('div', { class: 'soldbox' }), job = loadTrend(it.cat); let done = false;
    const draw = () => {
      const d = (trends[it.cat] || {}).d; if (!d || done) return;
      let rows = Object.keys(d.items).filter(k => k.startsWith(it.name + '|')).map(k => { const opt = k.slice(it.name.length + 1), g = soldSeries(d, it.name, opt); return g && { opt, price: g[g.length - 1].p, z: g[g.length - 1].z, sold: true }; }).filter(Boolean);
      if (it.cat === 'SSD') { const cap = spec(it, '용량').replace(/\s*\(.*/, ''); if (rows.some(x => x.opt === cap)) rows = rows.filter(x => x.opt === cap); }
      else if (rows.some(x => x.opt)) rows = rows.filter(x => x.opt);
      if (!rows.length) return; done = true;
      if (msg) msg.textContent = '지금은 판매 가격이 없습니다.';
      if (rows.length === 1) box.append(el('div', { class: 'bigprice' }, el('span', { class: 'hint', text: '마지막 가격' }), el('b', { text: won(rows[0].price) }), el('span', { class: 'hint', text: `${rows[0].opt && rows[0].opt !== '기본' && it.cat !== 'SSD' ? rows[0].opt + ' · ' : ''}${soldDay(rows[0].z)}까지 판매` })));
      else { const t = el('table', { class: 'prices' }, el('tr', {}, el('th', { text: optLabel(it.cat) }), el('th', { class: 'num', text: '마지막 가격' }), el('th', { class: 'num', text: '마지막 판매' })));
        rows.forEach(x => { x.tr = el('tr', {}, el('td', { text: optText(it, x.opt) }), el('td', { class: 'num', text: won(x.price) }), el('td', { style: 'text-align:right;white-space:nowrap', class: 'hint', text: soldDay(x.z) })); t.append(x.tr); }); box.append(t); }
      const tb = trendBox(it, rows); if (tb) box.append(tb);
    };
    draw(); if (!done && job) job.then(draw);
    return box;
  }
  function trendBox(it, rows) {
    const live = rows.filter(r => r.price > 0); if (!live.length || !TREND_FILE[it.cat]) return null;
    const want = it.cat === 'RAM' ? capFilter() : '', id = it.cat + '|' + it.name;
    let cur = (state.trendSel && state.trendSel.id === id && live.find(r => r.opt === state.trendSel.opt)) || live.find(r => want && String(r.opt).replace(/\s/g, '').toUpperCase() === want) || live.reduce((a, b) => b.price < a.price ? b : a);
    const opened = () => state.trendOpen == null ? isWide() || !isTouch : state.trendOpen;
    const box = el('div', { class: 'trend' });
    const draw = () => {
      const c = trends[it.cat] || {}, g = c.d && (cur.sold ? soldSeries(c.d, it.name, cur.opt) : trendSeries(c.d, it.name, cur.opt, cur.price));
      if (live.length > 1) live.forEach(r => r.tr && r.tr.classList.toggle('tdsel', r === cur));
      box.hidden = !g && !c.job; box.style.minHeight = '';
      if (!g) { if (c.job) { box.replaceChildren(el('div', { class: 'tdh' }, el('span', { class: 'hint', text: '가격 추이 불러오는 중…' }))); if (opened()) box.style.minHeight = isWide() || !isTouch ? '262px' : '242px'; } return; }
      const low = trendLow(g), up = cur.price / low.lo - 1, whole = g.every(x => x.p === g[0].p), name = low.days >= 25 ? '한 달' : `최근 ${Math.max(1, low.days)}일`;
      const line = el('span', { class: 'tdx' }, live.length > 1 ? el('b', { class: 'tdo', text: optText(it, cur.opt) }) : '');
      if (cur.sold) { low.sold = true; line.append(el('b', { text: '가격 추이' }), ` ${soldDay(g[0].a)}${mdOf(g[0].a) === mdOf(g[g.length - 1].z) ? '' : ' ~ ' + soldDay(g[g.length - 1].z)}${whole ? ' · 가격 변동 없음' : ''}`); }
      else if (low.flat) line.append(`${name} 동안 가격 변동 없음`);
      else line.append(el('b', { text: name + ' 최저' }), ` ${won(low.lo)} `, up <= 0 ? '· ' : '', up <= 0 ? el('b', { class: 'tdok', text: '지금이 최저' }) : el('span', { class: 'hint', text: `(${mdOf(low.t)})` }), up > 0 ? ' · 지금 ' : '', up > 0 ? el('b', { class: up >= 0.1 ? 'tdup' : '', text: up < 0.01 ? '+1% 미만' : `+${Math.round(up * 100)}%` }) : '');
      const op = opened(), head = el('button', { type: 'button', class: 'tdh', 'aria-expanded': String(op), title: op ? '그래프 접기' : '가격 추이 그래프 보기', onclick: () => { state.trendOpen = !op; draw(); } }, line, el('span', { class: 'caret', text: op ? '▴' : '▾' }));
      box.replaceChildren(head); if (!op) return;
      const t1 = g[g.length - 1].b, per = [[30, '1개월'], [90, '3개월'], [0, '전체']];
      const days = state.trendDays == null ? 90 : state.trendDays, from = days ? t1 - days * DAY : 0;
      const part = g.filter(x => x.b > from).map(x => ({ ...x, a: Math.max(x.a, from) })), hold = el('div', { class: 'tdc' });
      box.append(el('div', { class: 'seg tdseg' }, per.map(([n, t]) => el('button', { type: 'button', class: days === n ? 'on' : '', text: t, onclick: () => { state.trendDays = n; draw(); } }))));
      box.append(hold, el('div', { class: 'hint tdnote', text: '날마다 기록한 다나와 최저가 · 잠깐 튄 값은 뺌' }));
      const big = true, H = isWide() || !isTouch ? 196 : 176, paint = () => { const w = Math.floor(hold.clientWidth); if (w > 80 && w !== hold._w) { hold._w = w; hold.replaceChildren(trendChart(part, w, H, low, big)); } };
      hold.style.minHeight = H + 'px'; paint(); if (!hold._w) requestAnimationFrame(paint);
      if (window.ResizeObserver) { if (box._ro) box._ro.disconnect(); (box._ro = new ResizeObserver(paint)).observe(hold); }
    };
    if (live.length > 1) live.forEach(r => { if (!r.tr) return; r.tr.classList.add('tdrow'); r.tr.title = '누르면 이 가격의 추이 보기'; r.tr.addEventListener('click', e => { if (e.target.closest('a,button')) return; cur = r; state.trendSel = { id, opt: r.opt }; draw(); }); });
    const job = loadTrend(it.cat); draw(); if (job && (trends[it.cat] || {}).job) job.then(draw);
    return box;
  }
  function renderDetail(it) {
    // 1.1.31: 순서 — 분류·제품명 → 가격 → 점수 → 핵심 버튼(견적에 담기·비교에 담기). 이미지·복사·공유는 오른쪽 위 작은 버튼
    const d = el('div', { class: 'detail' },
      el('div', { class: 'btnrow dtop jsb aic' },
        el('button', { class: 'back', 'data-act': 'back', text: '← 돌아가기' }),
        // 1.2.2: 이미지 저장·복사·링크 공유를 '내보내기 ▾' 하나로 (누르면 바로 아래 펼침)
        el('span', { class: 'dsub expmenu' }, (() => {
          const menu = el('div', { class: 'expdrop', hidden: true });
          const item = (t, title, fn) => el('button', { type: 'button', text: t, title, onclick: e => { e.stopPropagation(); menu.hidden = true; fn(); } });
          menu.append(item('이미지 저장', '이 부품의 전체 스펙을 이미지 파일로 저장', () => partSpecImage(it, 'save')),
            (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write && !isTouch) ? item('이미지 복사', '이 부품의 전체 스펙 이미지를 클립보드에 복사', () => partSpecImage(it, 'copy')) : '',
            item('링크 공유', '만료 없는 부품 상세 스펙 링크', () => partLink(it)));
          const btn = el('button', { class: 'btn ghost xs', title: '이미지 저장·복사, 링크 공유' }, '내보내기', el('span', { class: 'caret', text: '▾' }));
          const away = e => { if (!e.composedPath().includes(wrap)) { menu.hidden = true; document.removeEventListener('pointerdown', away, true); } };
          btn.addEventListener('click', e => { e.stopPropagation(); menu.hidden = !menu.hidden; if (!menu.hidden) document.addEventListener('pointerdown', away, true); });
          const wrap = el('span', { style: 'position:relative;display:inline-block' }, btn, menu);
          return wrap; })())),
      picsOn() ? picBox(it) : null, el('div', {}, el('span', { class: 'cat', text: it.cat })), el('h2', { text: it.name }));
    const mainBtns = state.pwMode ? el('div', { class: 'btnrow dmain' }, pwBtn(it, true)) : el('div', { class: 'btnrow dmain' },
      el('button', { class: 'btn', text: '견적에 담기', onclick: () => addToBuild(it) }),
      state.cmpMode ? cmpBtn(it, true) : el('button', { class: 'btn ghost', text: inPartCmp(it) ? '비교에서 빼기' : '비교에 담기', onclick: e => { togglePartCmp(it); e.target.textContent = inPartCmp(it) ? '비교에서 빼기' : '비교에 담기'; showToast(inPartCmp(it) ? `부품 비교에 담았습니다 (${loadPartCmp().length}개)` : '부품 비교에서 뺐습니다.', 1500); } }));
    const onePrice = it.cat !== 'RAM' && it.prices.length === 1 && it.prices[0].price > 0, trRows = []; let soldMsg = null;
    // 1.1.31: '다나와 최저가'를 누르면 다나와로 (링크가 없으면 다나와 검색)
    const dnUrl = /^https:\/\//.test(it.link) ? it.link : 'https://search.danawa.com/dsearch.php?query=' + encodeURIComponent(it.name);
    const dnA = t => el('a', { class: 'dnlink', href: dnUrl, target: '_blank', rel: 'noopener noreferrer', title: '다나와에서 보기', text: t + ' ↗' });
    if (onePrice) d.append(el('div', { class: 'bigprice' }, el('b', { text: won(it.prices[0].price) }), el('span', { class: 'hint' }, it.prices[0].opt ? it.prices[0].opt + ' · ' : '', dnA('다나와 최저가'))));
    else d.append(el('div', { class: 'sec' }, '다나와 최저가 ', dnA('다나와에서 보기')));
    if (onePrice) {}
    else if (!it.prices.length) d.append(soldMsg = el('div', { class: 'msg', text: '현재 판매 가격 정보가 없습니다.' }));
    else if (it.cat === 'RAM' && it.prices.every(p => p.price == null && p.sameSpec == null)) d.append(soldMsg = el('div', { class: 'msg', text: '현재 판매 가격 정보가 없습니다.' }), el('div', { class: 'hint py6', text: '나온 용량: ' + it.prices.map(p => optText(it, p.opt)).join(', ') }));
    else if (it.cat === 'RAM') {
      const t = el('table', { class: 'prices' }, el('tr', {}, el('th', { text: '용량' }), el('th', { class: 'num', text: '제품 최저가' }), el('th', { class: 'num', text: '동일스펙 최저가' })));
      const want = capFilter(); needRamLast(it);
      it.prices.forEach(p => {
        const last = p.price == null ? ramLast(it, p.opt) : null;
        const pc = last ? el('td', { class: 'num' }, el('span', { class: 'hint', text: '품절' }), el('div', { class: 'hint', text: lastText(last) })) : p.price == null ? el('td', { class: 'num' }, el('span', { class: 'hint', text: '판매 정보 없음' })) : el('td', { class: 'num', text: won(p.price) });
        const sc = el('td', { class: 'num', text: won(p.sameSpec) });
        const n = sameFromEl(p); if (n) sc.append(el('div', {}, n));
        // 용량 칸: 패키지는 구성(16GB×2), 용량별 M다이·이슈, 그 용량 다나와 검색 링크
        const gb = Number((String(p.opt).match(/(\d+)\s*GB/i) || [])[1] || 0);
        const oc = el('td', {}, el('div', { text: p.opt.replace(/\(.*/, '') + (PCC.isPkg(it) && gb ? ` (${gb / PCC.sticksFor(it, p.opt)}GB×${PCC.sticksFor(it, p.opt)})` : '') }));
        const cv = PCC.ramCapView(it, p.opt);
        if (cv['다이 종류'] === 'M다이') oc.append(el('div', { class: 'hint', text: 'M다이' }));
        for (const m of spec(it, '이슈 태그').matchAll(/([^,]+?)\s*\((\d+)GB 모델만\)/g)) if (Number(m[2]) === gb) oc.append(el('div', { class: 'hint', text: m[1].trim() }));
        oc.append(el('a', { class: 'samefrom', href: 'https://search.danawa.com/dsearch.php?query=' + encodeURIComponent(it.name + ' ' + p.opt), target: '_blank', rel: 'noopener noreferrer', text: '다나와 검색' }));
        const tr = el('tr', { style: want && want === String(p.opt).replace(/\s/g, '').toUpperCase() ? 'background:rgba(255,200,0,.12)' : null }, oc, pc, sc);
        t.append(tr); trRows.push({ opt: p.opt, price: p.price, tr });
      });
      d.append(t, el('div', { class: 'hint py6', text: PCC.isPkg(it) ? '1세트 기준 가격입니다. (용량 옆 괄호가 세트 구성)' : '1개 기준 가격입니다.' }));   // 패키지 고르는 법 안내는 계산기 줄에만 (사용자 결정 12/27)
    } else {
      const t = el('table', { class: 'prices' });
      it.prices.forEach(p => { const tr = el('tr', {}, el('th', { text: p.opt || (it.prices.length === 1 ? '가격' : optLabel(it.cat)) }), el('td', { class: 'num', text: won(p.price) })); t.append(tr); trRows.push({ opt: p.opt, price: p.price, tr }); });
      d.append(t);
    }
    if (onePrice) trRows.push({ opt: it.prices[0].opt, price: it.prices[0].price });
    { const tb = it.prices.some(p => p.price > 0) ? trendBox(it, trRows) : soldBox(it, soldMsg); if (tb) d.append(tb); }
    if (it.perf || it.rec) {
      const sbox = el('div', { class: 'scores' },
        el('div', { class: 'score' }, el('span', { class: 'scl' }, '성능', it.perf && perfGuideOf(it.cat) ? infoBtn('성능 점수 기준 보기', b => showG('perf', b)) : null), el('b', { text: it.perf || '-' })),
        el('div', { class: 'score' }, el('span', { class: 'scl' }, '추천', it.cat !== '케이스' && it.rec ? infoBtn('추천 점수 기준 보기', b => showG('rec', b)) : null), el('b', { text: it.rec || '-' })));
      // 12/27: 기준표는 점수 칸 아래 전체 폭에 하나씩 (성능·추천 어느 쪽 i든 같은 자리)
      const gw = el('div'); let gOn = '';
      const showG = (k, b) => { gOn = gOn === k ? '' : k; sbox.querySelectorAll('.ginfo').forEach(x => x.classList.toggle('on', x === b && !!gOn)); gw.replaceChildren(...(gOn ? [gOn === 'perf' ? perfGuideBox([it]) : recGuideBox(new Set([PCC.recGuideOf(it.rec)]))] : [])); };
      const sec = el('div', { class: 'sec dhead', style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap' }, el('span', { text: '점수 (10점 만점)' }));
      d.append(sec, sbox, gw);
      const w = lowRecWarn(it); if (w) d.append(w);
    }
    d.append(mainBtns);
    // 평가·스펙은 비어 있거나 '없음'이어도 항목을 모두 보여줌 (어떤 항목이 빠졌는지 보이게)
    const evals = [['이슈', it.issue], ['가점 요소', it.plus], ['감점 요소', it.minus]];
    // 1.2.0: 가점·감점은 항목마다 쉬운 설명을 작은 글씨로 ('감점 설명' 탭)
    // 1.2.2: 평가는 표에서 빼서 폭 전체 사용 — 소제목 아래 항목마다 블록(가점 초록·감점 빨강·이슈 주황 왼쪽 선),
    //   설명은 기본 접힘(항목을 누르면 그 항목만, 오른쪽 위 '설명 모두 보기'로 한꺼번에), '없음'은 옅은 회색
    { const groups = evals.map(([k, v]) => {
        const kind = k === '가점 요소' ? '가점' : k === '감점 요소' ? '감점' : '';
        let items = PCC.explainItems(db, it, kind || '이슈');
        if (!items.length) items = String(v || '').split(',').map(t => t.trim()).filter(t => t && !/^(없음|-)$/.test(t)).map(t => ({ t, d: '' }));
        return { k, cls: kind === '가점' ? 'plus' : kind === '감점' ? 'minus' : 'issue', mark: kind === '가점' ? '+' : kind === '감점' ? '−' : '!', items };
      });
      const hasDesc = groups.some(g => g.items.some(x => x.d));
      const blocks = [];
      const allBtn = hasDesc ? el('button', { class: 'linkbtn', text: state.evalOpen ? '설명 모두 접기' : '설명 모두 보기', onclick: () => {
        state.evalOpen = !state.evalOpen; allBtn.textContent = state.evalOpen ? '설명 모두 접기' : '설명 모두 보기';
        blocks.forEach(b => b.classList.toggle('open', !!state.evalOpen)); } }) : null;
      d.append(el('div', { class: 'sec evsec' }, el('span', { text: '평가' }), allBtn));
      const wrap = el('div', { class: 'evwrap' });
      groups.forEach(g => {
        const box = el('div', { class: 'evg' }, el('div', { class: 'evh', text: g.k }));
        if (!g.items.length) box.append(el('div', { class: 'evnone', text: '없음' }));
        g.items.forEach(x => {
          const b = el('div', { class: 'evb ' + g.cls + (x.d ? ' hasd' : '') + (x.d && state.evalOpen ? ' open' : '') },
            el('div', { class: 'evt' }, el('span', { class: 'evm', text: g.mark }), x.t, x.d ? el('span', { class: 'evc' }, el('span', { class: 'evo', text: '설명' }), el('span', { class: 'evx', text: '접기' }), (() => { const i = el('i'); setHTML(i, '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>'); return i; })()) : null),   // 12/24: 펼침 표시를 '설명 ▾' 알약 버튼으로(잘 안 보이던 작은 ▾ 대체)
            x.d ? el('div', { class: 'evd', text: x.d }) : null);
          if (x.d) { b.title = '눌러서 설명 보기/접기'; b.addEventListener('click', () => b.classList.toggle('open')); blocks.push(b); }
          box.append(b);
        });
        wrap.append(box);
      });
      d.append(wrap); }
    if (it.note) d.append(el('div', { class: 'sec', text: '주의사항' }), el('div', { class: 'note', text: it.note }));
    // 케이스: 권장 팬 배열 (팬 자리가 없는 케이스는 표시 안 함)
    const fanWrap = it.cat === '케이스' && PCC.caseFanLayout(it) ? el('div') : null;
    const drawFan = () => {
      const fl = PCC.caseFanLayout(it, state.fanMode), box = el('div', { class: 'fanl' });
      const NAME = { in: '측면 흡기', out: '측면 라디 배기', mesh: '상단 메쉬' };
      const seg = fl.modes.length ? el('div', { class: 'seg fanseg' }, fl.modes.map(m => el('button', { type: 'button', class: m === fl.mode ? 'on' : '', text: NAME[m], onclick: () => { state.fanMode = m; drawFan(); } }))) : null;
      fl.list.forEach(x => {
        if (x.aio) { box.append(el('div', { class: 'fanr' }, el('b', { text: x.pos }), el('div', {}, el('div', { text: '기본 제공 수랭 쿨러' }), el('div', { class: 'hint', text: '라디에이터가 달려 있어 팬을 따로 달지 않음' })), el('span'))); return; }
        if (x.rad) { box.append(el('div', { class: 'fanr' }, el('b', { text: x.pos }), el('div', {}, el('div', { text: `수랭 라디에이터 (최대 ${fl.sideRad}mm)` }), el('div', { class: 'hint', text: '수랭 기본 팬을 그대로 사용' + (x.defs.length ? ', 케이스 기본 팬은 떼고 장착' : '') })), el('span', { class: 'fanb out', text: '배기' }))); return; }
        const cap = Object.entries(x.per).sort((a, b) => b[0] - a[0]).map(([z, n]) => `${z}mm ${n}개`).join(' 또는 ') || x.defs.map(d => `${d.size}mm ${d.n}개`).join(', ');
        const st = fl.state === 'unknown' ? '' : fl.state === 'loose' ? '비어 있음 (동봉 팬을 직접 장착)' : !x.have ? '비어 있음' : `기본 제공 ${x.have}개${x.odd ? ` (${x.blade === '역방향' ? '정방향' : '역방향'} 팬)` : ''}${x.left ? `, ${x.left}자리 비어 있음` : ''}`;
        box.append(el('div', { class: 'fanr' }, el('b', { text: x.pos }), el('div', {}, el('div', { text: `${x.blade} ${cap}` }), st ? el('div', { class: 'hint', text: st }) : null), el('span', { class: 'fanb ' + (x.role === '흡기' ? 'in' : 'out'), text: x.role })));
      });
      const need = fl.state === 'unknown' ? '' : ['역방향', '정방향'].flatMap(b => Object.entries(fl.fill[b] || {}).sort((m, n) => n[0] - m[0]).map(([z, n]) => `${b} ${z}mm ${n}개`)).join(' + ');
      if (need) box.append(el('div', { class: 'fanr need' }, el('div', {}, el('div', { class: 'hint', text: '모두 채우려면' }), el('div', { text: need }))));
      const note = fl.mode === 'in' ? `상단${it.fanLay.glass ? '을 유리로 쓸 때' : '에 팬을 달 수 없는 케이스'}의 기본 배열입니다. 측면에 라디를 달면 역방향 팬을 안쪽에 더해 샌드위치로 달거나, 수랭 기본 팬을 떼고 역방향 팬으로 바꿔야 팬이 보입니다.`
        : fl.mode === 'out' ? '측면에 라디를 달면서 수랭 기본 팬을 그대로 쓰는 배열입니다. 흡기는 하단이 맡습니다.'
        : fl.mode === 'mesh' ? '상단 유리 대신 함께 들어 있는 메쉬 패널을 달 때의 배열입니다. 라디에이터를 다는 자리는 라디에이터 팬이 대신합니다.'
        : (fl.own ? '이 케이스의 구조에 맞춘 배열입니다.' : '일반적인 공기 흐름 기준입니다.') + (it.aioPos ? '' : ' 라디에이터를 다는 자리는 라디에이터 팬이 대신합니다.');
      fanWrap.replaceChildren(el('div', { class: 'sec', text: '권장 팬 배열' }), ...(seg ? [seg] : []), box, el('div', { class: 'hint py6', text: note }));
    };
    if (fanWrap) { drawFan(); d.append(fanWrap); }
    // 스펙: 견적 공유 '전체 항목'과 같은 정리본 (시트 원래 칸 + 새 정보를 주는 검색용 항목만, 합친 칸은 나눈 항목으로). 검색 조건은 그대로 모든 항목 사용 (1.1.21~)
    const specRows = PCC.specPairsFor(it, {}, true).slice(3);
    if (specRows.length) {
      d.append(el('div', { class: 'sec', text: '스펙' })); const t = el('table', { class: 'spect' });
      specRows.forEach(([k, v]) => { const x = specInfo(it, k, v); t.append(el('tr', {}, el('th', {}, x.k), el('td', { style: slotStyle(k) }, x.v, x.more))); });
      d.append(t);
    }
    if (it.cat === 'RAM' && spec(it, '다이')) d.append(el('div', { class: 'hint py6', text: '다이 정보는 유통사·제조사 공지나 수율을 보고 판단한 값이라 실제 제품과 다를 수 있습니다.' }));
    const capQ = it.cat === 'RAM' ? capFilter() : '';
    if (capQ) d.append(el('a', { class: 'link', href: 'https://search.danawa.com/dsearch.php?query=' + encodeURIComponent(it.name + ' ' + capQ), target: '_blank', rel: 'noopener noreferrer', text: `다나와에서 ${capQ} 검색` }));
    else if (/^https:\/\//.test(it.link)) d.append(el('a', { class: 'link', href: it.link, target: '_blank', rel: 'noopener noreferrer', text: '다나와에서 보기' }));
    return d;
  }

  (document.body || document.documentElement).append(host);
  // 1.2.0: 다나와처럼 Next.js(React)로 다시 그리는 사이트는 붙인 화면 틀을 지워 버림 → 빠지면 다시 붙임 (같은 shadow root라 열린 패널·위치 그대로)
  //   너무 자주 지워지면(5초에 10번 이상) 잠깐 쉬었다가 한 번만 다시 붙임
  if (!__pccSiteRun) {
    let reN = 0, reT = 0, reWait = null;
    const reattach = () => {
      if (host.isConnected || host._pccOff) return;
      const now = Date.now(); if (now - reT > 5000) { reT = now; reN = 0; }
      if (++reN > 10) { if (!reWait) reWait = setTimeout(() => { reWait = null; reN = 0; reT = Date.now(); if (!host.isConnected) (document.body || document.documentElement).append(host); }, 3000); return; }
      (document.body || document.documentElement).append(host);
    };
    try { new MutationObserver(reattach).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) { }
    window.addEventListener('load', () => setTimeout(reattach, 500));
  }
  if (__pccSiteRun) {
    // 1.1.31: 웹 버전 — '원본 시트'는 위쪽에 다시 두고, '닫기'는 숨김 (닫으면 빈 페이지만 남음)
    panel.classList.add('web');
    Object.assign(toast.style, { left: 'auto', top: 'auto', right: '24px', bottom: '24px', transform: 'none' });   // 1.1.31: 알림은 오른쪽 아래 (탭을 가리지 않게)
    const hb = root.querySelector('header .hbtns'), st = hb && hb.querySelector('[data-act=settings]');
    if (st) { hb.insertBefore(el('button', { 'data-act': 'sheet', title: '원본 구글 시트 열기 (사본 만들기)', text: '원본 시트' }), st); st.title = '테마 색'; }   // 1.4.2.1: 웹 버전 설정은 테마 색만 (화면 버튼·위치·꾸미기·단축키·그리즈포크 업데이트는 해당 없음)   // 웹 버전: 넓은 화면에서는 가운데에 넓게, 열자마자 계산기 화면
    root.append(el('style', { text: '.panel.web, .panel.web.wide { width: 100vw; right: 0; box-shadow: none; }' }));   // 12/24: 웹 버전은 어느 폭에서든 화면을 꽉 채움 (예전 900~1079px의 860px 고정 → 폴드8 펼침 양옆 빈칸)   // 1.1.30: 넓은 화면(비교표)이 창 왼쪽 밖으로 밀리던 것
    openPanel(); watchBack();
  }
  applyFab();
  // 1.2.0: '이 페이지에서만 끄기'는 주소가 바뀔 때마다 다시 판단 (유튜브처럼 페이지를 새로 읽지 않고 주소만 바꾸는 사이트)
  if (!__pccSiteRun) {
    let lastKey = pageKey();
    const onNav = () => { const k = pageKey(); if (k !== lastKey) { lastKey = k; applyFab(); } };
    for (const fn of ['pushState', 'replaceState']) { try { const o = history[fn]; history[fn] = function () { const r = o.apply(this, arguments); setTimeout(onNav, 0); return r; }; } catch (e) { } }
    window.addEventListener('popstate', onNav);
    setInterval(onNav, 1500);   // 위가 막힌 사이트 대비
  }
  if (HAS_MENU) {
    GM_registerMenuCommand('이 사이트에서 끄기', () => { if (!confirm(location.hostname + ' 사이트 전체에서 계산기를 끌까요?')) return; setList(OFF_SITES, l => [...new Set([...l, location.hostname])]); host._pccOff = true; host.remove(); });
    GM_registerMenuCommand('이 페이지에서만 끄기/다시 켜기', () => { const k = pageKey(); const on = pageOff(); setList(OFF_PAGES, l => on ? l.filter(x => x !== k) : [...new Set([...l, k])]); applyFab(); showToast(on ? '이 페이지에서 화면 버튼을 다시 켰습니다.' : '이 페이지에서 화면 버튼을 숨겼습니다.', 2000); });
    GM_registerMenuCommand('부품 계산기 열기/닫기', togglePanel);
    GM_registerMenuCommand('단축키 바꾸기', () => { capturing = true; showToast('원하는 단축키를 누르세요. 지금: ' + comboText(getShortcut()) + ' (취소: Esc)'); });
    GM_registerMenuCommand('데이터 새로고침', () => { openPanel(); loadData(true); });
    GM_registerMenuCommand('화면 버튼 보이기/숨기기', () => { GM_setValue(FAB_KEY, !GM_getValue(FAB_KEY, fabDefault())); applyFab(); });
    GM_registerMenuCommand('화면 버튼 위치 초기화', () => { GM_setValue(FABPOS_KEY, null); placeFab(); });
  }
})();
})();
