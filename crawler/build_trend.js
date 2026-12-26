// 가격 추이 자료: data.json이 바뀔 때마다 계산기가 보여 주는 가격을 분류별 파일(history/trend/<분류>.json)에 덧붙임
// - 가격은 계산기와 똑같이 읽음 (share/core.js의 buildDb) → 상세 화면의 가격과 그래프 끝이 항상 같음
// - 다나와 가격 갱신 일자가 새로울 때만 한 회차로 기록. 가격이 바뀐 때만 점을 찍음 (0 = 그때 판매 가격 없음)
// - 제품명이 바뀌면 다나와 상품 코드가 같은 옛 이름의 기록을 이어받음 (_links.json)
// 파일 모양: {"v":1,"dates":["2026-11-22 00:00",...],"items":{"제품명|옵션":[[회차 번호, 가격],...]}}
// 쓰는 법: node crawler/build_trend.js [data.json 경로 ...]   (여러 개면 앞에서부터 차례로)
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), OUT = process.env.TREND_OUT || path.join(ROOT, 'history', 'trend');
const FILES = { 'CPU': 'cpu', '메인보드': 'mainboard', 'RAM': 'ram', '그래픽카드': 'vga', 'SSD': 'ssd', '파워서플라이': 'psu', '케이스': 'case', 'CPU쿨러': 'cooler', '시스템팬': 'fan' };
const ctx = { console }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'share', 'core.js'), 'utf8') + '\n;globalThis.P = PCC;', ctx);
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return d; throw e; } };
const stamp = s => { const m = String(s || '').match(/(\d{4})년\s*(\d+)월\s*(\d+)일(?:\s*(\d+):(\d+))?/); if (!m) return ''; const z = x => String(x || 0).padStart(2, '0'); return `${m[1]}-${z(m[2])}-${z(m[3])} ${z(m[4])}:${z(m[5])}`; };
const pcode = l => (String(l || '').match(/pcode=(\d+)/) || [])[1] || '';
fs.mkdirSync(OUT, { recursive: true });
const T = {}; for (const c in FILES) T[c] = read(FILES[c] + '.json', { v: 1, dates: [], items: {} });
const links = read('_links.json', {});
let changed = false;
for (const f of process.argv.length > 2 ? process.argv.slice(2) : [path.join(ROOT, 'data.json')]) {
  let d; try { d = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.log('읽지 못함', f, e.message); continue; }
  const when = stamp(d.priceDate); if (!when) { console.log('가격 갱신 일자 없음', f); continue; }
  let db; try { db = ctx.P.buildDb(d.tabs); } catch (e) { console.log('부품을 읽지 못함', f, e.message); continue; }
  for (const c in FILES) {
    const t = T[c]; if (t.dates.length && t.dates[t.dates.length - 1] >= when) continue;
    const now = new Map(), code = new Map();
    for (const it of db.items) if (it.cat === c && !it.bundleOf) for (const p of it.prices || []) { const k = it.name + '|' + (p.opt || ''); if (p.price > 0) now.set(k, p.price); code.set(k, pcode(it.link)); }
    const had = Object.keys(t.items).filter(k => { const h = t.items[k]; return h[h.length - 1][1] > 0; }).length;
    // 크롤링이 덜 된 날로 보이면 건너뜀. 세 번 이어지면 정말 줄어든 것으로 보고 받아들임
    if (now.size < had * 0.5 && (t.skip || 0) < 2) { t.skip = (t.skip || 0) + 1; changed = true; console.log(`${c}: 가격이 갑자기 절반 넘게 사라져 건너뜀 (${had} → ${now.size})`); continue; }
    delete t.skip;
    const i = t.dates.push(when) - 1; changed = true;
    // 이름이 바뀐 제품: 처음 보는 이름인데 상품 코드·옵션이 같은 옛 이름이 이번에 사라졌으면 기록을 옮김
    const gone = new Map(); for (const k in t.items) if (!code.has(k) && links[c + '|' + k]) gone.set(links[c + '|' + k] + '|' + k.slice(k.lastIndexOf('|') + 1), k);
    for (const [k] of now) if (!t.items[k] && code.get(k)) { const o = gone.get(code.get(k) + '|' + k.slice(k.lastIndexOf('|') + 1)); if (o && t.items[o]) { t.items[k] = t.items[o]; delete t.items[o]; delete links[c + '|' + o]; } }
    for (const [k, p] of now) { const h = t.items[k] || (t.items[k] = []); if (!h.length || h[h.length - 1][1] !== p) h.push([i, p]); }
    for (const k in t.items) { const h = t.items[k]; if (!now.has(k) && h[h.length - 1][1] !== 0) h.push([i, 0]); }
    for (const [k, v] of code) if (v && t.items[k]) links[c + '|' + k] = v;
  }
}
if (!changed) { console.log('새 가격 회차 없음'); process.exit(0); }
for (const c in FILES) fs.writeFileSync(path.join(OUT, FILES[c] + '.json'), JSON.stringify(T[c]));
fs.writeFileSync(path.join(OUT, '_links.json'), JSON.stringify(links));
console.log(Object.keys(FILES).map(c => `${c} ${T[c].dates.length}회차 ${Object.keys(T[c].items).length}항목`).join(' / '));
