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
    return { items, rules, price, notes, notice, explain };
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
  return { GAME_W, ramAdj, perfOf, gradeAlt, mainGpu, mainSsd, gpuSlots, gpuTag, explainItems, buildVerdict, VERDICT, REC_GUIDE, recGuideOf, fanCount, fanUnits, fanBundles, fanUni, fanSize, caseFanSlots, caseFanPlaces, caseFanLayout, fanModes, fanPosSplit, radInfo, radFanPlan, radSwapOk, radSwapOf, fanLineCount, FAN_POS, compareRows, partId, specPairsFor, ramCapText, ramOptText, SPEC_KEYS, BIOS_MARK, SHEET_ID, SUMMARY_TAB, PARTS, GPU_CHIP_ORDER, gpuChipRank, pkgSticks, sticksFor, FIELD_META, rankOf, ramCapView, coolerSocketOk, m2Heatsinks, laneClass, chipRank, LANE_ORDER, askSpec, averageScores, checkBuild, psuCalc, caseKeepOf, psuTier, psuWatt, gpuPsuRec, PSU_W, mbForm, isPkg, ramPack, PKG_STICKS, cpuSocket, radFits, psuEps, psuPcie, fetchAll, buildDb, search, parseCsv, num, matchText, matchLine, parseLine, looksLikePart, wordsToText };
})();

