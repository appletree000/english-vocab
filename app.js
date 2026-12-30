const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const VERSION = 'english-vocab-2';   // 앱을 새로 올릴 때 sw.js의 이름과 함께 올린다
const NOTE = '노트에 배운 것은 10번, 안 배운 것은 5번 쓰세요.';
const WON = 1500;   // 달러를 원으로 어림할 때 쓰는 값

// 다른 앱과 같은 주소에 올려도 섞이지 않게 저장 이름을 다르게 한다.
const Store = (() => {
  const open = new Promise((ok, no) => {
    const r = indexedDB.open('english-vocab', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const run = async (mode, f) => {
    const db = await open;
    return new Promise((ok, no) => {
      const t = db.transaction('kv', mode), q = f(t.objectStore('kv'));
      t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error);
    });
  };
  return { get: k => run('readonly', s => s.get(k)), set: (k, v) => run('readwrite', s => s.put(v, k)), keys: () => run('readonly', s => s.getAllKeys()),
    swap: (gone, put) => run('readwrite', s => { gone.forEach(k => s.delete(k)); let q; for (const [k, v] of put) q = s.put(v, k); return q; }) };
})();

// start: 이 앱에서 처음 할 유닛. 그 앞은 이미 끝낸 것으로 본다. use: 달마다 채점 요금(달러)과 횟수
const S = { key: '', pin: '', start: 2, use: {}, backup: 0, name: '', sheets: {} };
const bundled = new Set();   // 앱 파일에 함께 담긴 문제지. 기기에 다시 저장하지 않는다.
// 유닛마다의 기록. st: test 시험 보는 중, mark 스스로 채점하는 중, note 노트에 쓰는 중, end 끝남
// ink: 답 칸(문항.칸)마다 글씨, mark: 번호마다 아이의 O/X, res: 번호마다 2차 채점 결과
const works = {};
const view = { page: 'home', unit: null, busy: false, error: '', parent: false, look: null, answers: false };

const units = () => Object.values(S.sheets).sort((a, b) => a.id - b.id);
const sheet = () => S.sheets[view.unit];
const work = (id = view.unit) => works[id];
const newWork = sh => ({ st: 'test', ink: Object.fromEntries(sh.items.flatMap(x => x.b.map((b, i) => [x.no + '.' + i, { s: [] }]))), mark: Object.fromEntries(sh.items.map(x => [x.no, { s: [], v: null }])), res: {} });
const begun = w => w.st !== 'test' || Object.values(w.ink).some(t => t.s.length);
const next = () => units().find(sh => sh.id >= S.start && works[sh.id].st !== 'end');
const wrong = w => Object.values(w.res).filter(r => r.r === 'X').length;
const kindOf = b => b.ko ? 'ko' : 'en';

const failed = e => { console.error('save', e); say('저장하지 못했어요. 패드의 저장 공간을 확인해 주세요.'); };
const saveWork = (id = view.unit) => Store.set('work/' + id, works[id]).catch(failed);
const setOf = () => { const { sheets, ...rest } = S; return rest; };
const saveSet = () => Store.set('set', setOf()).catch(failed);
// 문제지를 저장한다. 저장하지 못하면 화면의 문제지도 바꾸지 않는다.
const keepSheets = async list => { try { await Store.set('sheets', Object.fromEntries(Object.entries({ ...S.sheets, ...Object.fromEntries(list.map(sh => [sh.id, sh])) }).filter(([id]) => !bundled.has(+id) || list.some(sh => String(sh.id) === id)))); } catch (e) { throw Sync.wrong('save', { cause: e }); } };
const loadWorks = () => Promise.all(units().map(async sh => { if (works[sh.id]) return; const w = newWork(sh), old = await Store.get('work/' + sh.id); works[sh.id] = old ? { ...w, ...old, ink: { ...w.ink, ...old.ink }, mark: { ...w.mark, ...old.mark } } : w; }));
const dayKey = at => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
const dayName = at => { const d = new Date(at); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
function say(text) { const el = $('#say'); el.textContent = text; el.classList.add('on'); clearTimeout(say.t); say.t = setTimeout(() => el.classList.remove('on'), 4000); }
Grader.onCost(usd => { const u = S.use[dayKey(Date.now()).slice(0, 7)] ||= { usd: 0, n: 0 }; u.usd += usd; u.n++; saveSet(); });

let timer;
Ink.setup(key => { const w = work(); return key[0] === 'm' ? w?.mark[key.slice(1)] : w?.ink[key]; },
  () => { const id = view.unit; work(id).on = Date.now(); clearTimeout(timer); timer = setTimeout(saveWork, 300, id); },
  (key, v) => { if (!v) say(`${key.slice(1)}번에 O나 X를 번호 위에 크게 다시 그려 주세요.`); Ink.mount(); progress(); });

/* ---------- 처음 화면 ---------- */
function home() {
  const now = next(), state = sh => { const w = works[sh.id]; return w.st === 'end' ? '다 했어요' : w.st === 'note' ? '노트에 쓰기' : w.st === 'mark' ? '스스로 채점하기' : begun(w) ? '시험 보는 중' : sh.id < S.start ? '끝냈어요' : '시작하기'; };
  const button = sh => `<button data-open="${sh.id}"><b>UNIT ${sh.id}</b><span>${sh.items.length}문제<small>능률어원 ${esc(sh.pages)}</small></span><em>${state(sh)}</em></button>`, rest = units().filter(sh => sh !== now);
  return `<div class="home"><h1>영어 단어 시험</h1>
    ${now ? `<section class="units now">${button(now)}</section>` : units().length ? '<p class="end">넣어 둔 유닛을 모두 끝냈어요!</p>' : '<p>부모님 메뉴에서 문제지 파일을 넣어 주세요.</p>'}
    ${rest.length ? `<details class="rest"><summary>다른 유닛 보기</summary><section class="units">${rest.map(button).join('')}</section></details>` : ''}
    ${Sync.line()}<details class="parent" ${view.parent ? 'open' : ''}><summary>부모님 메뉴</summary>${view.parent ? parent() : ''}</details></div>`;
}

function parent() {
  const list = units(), look = S.sheets[view.look] || [...list].sort((a, b) => (works[b.id].on || 0) - (works[a.id].on || 0))[0], won = u => `약 ${Math.round((u?.usd || 0) * WON).toLocaleString('ko-KR')}원, 채점 ${u?.n || 0}번`;
  const key = `<h2>채점 연결 (API 키)</h2><p>${S.key ? '키가 저장되어 있습니다. 새 키를 넣으면 바뀝니다.' : '아직 키가 없습니다. 키가 없으면 글씨를 읽지 못하고, 채점하는 흉내만 냅니다.'} 키는 이 기기에만 저장됩니다.</p>
    <form id="keyform" class="line"><input id="key" type="password" autocomplete="off" placeholder="sk-ant-..." aria-label="API 키"><button class="sub">확인하고 저장</button></form><p id="keymsg" role="status"></p>`;
  return `${S.key ? '' : key}
    <h2>유닛별 기록</h2>${look ? `<label class="line">유닛 <select id="look">${list.map(sh => `<option value="${sh.id}" ${sh === look ? 'selected' : ''}>UNIT ${sh.id}</option>`).join('')}</select></label>${record(look)}` : ''}
    <h2>이번 달 채점 요금</h2><p><b>${won(S.use[dayKey(Date.now()).slice(0, 7)])}</b></p><p>1달러를 ${WON.toLocaleString('ko-KR')}원으로 어림한 값입니다. 실제 청구 금액은 Claude Console에서 확인하세요.</p>
    <h2>기록 백업</h2><p>${S.backup ? `마지막 백업: ${dayName(S.backup)}.` : '아직 백업한 적이 없습니다.'} 글씨와 채점 기록만 담기고 API 키와 비밀번호, 문제지는 담기지 않습니다.</p>
    <div class="line"><button class="sub" data-act="backup">백업 파일 저장</button><button class="sub" data-act="restore">백업에서 되살리기</button></div>
    <h2>문제지</h2><p>${list.length ? `UNIT ${list.map(sh => sh.id).join(', ')}이 들어 있습니다.` : '받은 문제지 파일을 넣어 주세요.'} 새 파일을 넣어도 기록은 그대로입니다.</p><button class="sub" data-act="pick">문제지 파일 넣기</button>
    ${Sync.menu()}
    ${S.key ? key : ''}
    <h2>시작 유닛</h2><form id="startform" class="line"><input name="start" type="number" inputmode="numeric" min="1" max="99" value="${S.start}" aria-label="시작 유닛" required><button class="sub">저장</button></form>
    <h2>비밀번호</h2><button class="sub" data-act="pin">비밀번호 바꾸기</button>
    <p class="ver">앱 버전 ${VERSION.split('-').pop()}</p>`;
}
const bookAnswer = x => x.b.map(b => b.a || b.ko).join(' / ');
function record(sh) {
  const w = works[sh.id], graded = Object.keys(w.res).length > 0, all = Object.values(w.res), slip = sh.items.filter(x => w.res[x.no] && w.res[x.no].r !== '?' && w.mark[x.no].v !== w.res[x.no].r);
  const row = x => { const r = w.res[x.no], v = w.mark[x.no].v;
    return `<li><p><b>${x.no}.</b> ${esc(x.ko || `${x.word} ${x.sign || '뜻'}`)}</p>${view.answers || r.r !== 'O' ? `<p>정답: <b lang="en">${esc(bookAnswer(x))}</b></p>` : ''}
      <div class="line">${x.b.map((b, i) => `<span>${Ink.svg(w.ink[x.no + '.' + i], kindOf(b))}<small>AI가 읽은 글: ${esc(r.b[i].read || (w.ink[x.no + '.' + i].s.length ? '읽지 못함' : '안 씀'))}</small></span>`).join('')}</div>
      <div class="line"><span>아이 ${v}, 결과 <b class="${r.r === 'O' ? 'o' : 'x'}">${r.r}</b></span>${r.claim ? '<mark>아이가 다시 봐도 맞다고 했어요</mark>' : ''}${['O', 'X'].filter(k => k !== r.r).map(k => `<button class="link" data-flip="${sh.id}|${x.no}|${k}">${k}로 바꾸기</button>`).join('')}</div></li>`; };
  const need = x => w.res[x.no].r !== 'O' || w.res[x.no].claim || slip.includes(x), show = sh.items.filter(x => graded && (view.answers || need(x)));
  return `${graded ? `<p><b>${all.filter(r => r.r === 'O').length} / ${sh.items.length}</b> 맞음 (${dayName(w.graded)}). ${all.some(r => r.r === '?') ? `확인이 필요한 문항 ${all.filter(r => r.r === '?').length}개. ` : ''}${slip.length ? `아이가 잘못 채점한 번호: ${slip.map(x => x.no).join(', ')}번. ` : ''}${w.st === 'end' ? '노트에 다 썼다고 했습니다.' : '아직 노트에 쓰는 중입니다.'}</p>` : `<p>${begun(w) ? '아직 2차 채점을 하지 않았습니다.' : '아직 시험을 보지 않았습니다.'}</p>`}
    <div class="line"><button class="sub" data-act="answers">${view.answers ? '틀린 것만 보기' : graded ? '모든 문항 보기' : '정답 보기'}</button>${begun(w) ? `<button class="link" data-wipe="${sh.id}">이 유닛 기록 지우고 다시 보기</button>` : ''}</div>
    ${graded ? `<ol class="rec">${show.map(row).join('')}</ol>` : view.answers ? `<ol class="rec">${sh.items.map(x => `<li>${x.no}. <b lang="en">${esc(bookAnswer(x))}</b></li>`).join('')}</ol>` : ''}`;
}

/* ---------- 시험지 ---------- */
const GUIDE = { test: '빈칸에 답을 쓰세요. 다 쓰면 "시험 끝"을 눌러요.', mark: '능률어원 책을 보고 번호 위에 O나 X를 그려요. 두 칸 가운데 하나라도 틀리면 X예요. 잘못 그렸으면 그 위에 다시 그리면 돼요.' };
const BUTTON = { test: '시험 끝', mark: '채점 확인하기' };
function paper() {
  const sh = sheet(), w = work(), st = w.st, done = st === 'note' || st === 'end';
  const blank = (x, i) => { const b = x.b[i], k = kindOf(b); return `<span class="blank">${b.h ? `<b>${esc(b.h)}</b>` : ''}${Ink.html(x.no + '.' + i, k, `${x.no}번 답 쓰는 칸 ${i + 1}`, st !== 'test')}</span>`; };
  const row = x => {
    const r = w.res[x.no], v = w.mark[x.no].v, big = done && (r.r === '?' || r.r !== v);   // 아이의 표시와 다르면 결과를 큰 글자로 바꾸어 보여 준다
    const tell = !done ? '' : r.claim || r.r === '?' ? '<p class="tell">부모님이 확인할 거예요.</p>' : r.r === v ? '' : r.r === 'X' ? `<p class="tell">다시 보세요. 책과 한 글자씩 견주어 봐요.${st === 'note' ? ` <button class="link" data-claim="${x.no}">다시 봐도 맞아요</button>` : ''}</p>` : '<p class="tell good">맞았어요!</p>';
    const q = x.en ? `<p class="en" lang="en">${esc(x.en).replace(/\{(\d)\}/g, (m, i) => blank(x, +i))}</p><p class="ko">${esc(x.ko)}</p>`
      : `<p class="en word" lang="en"><b>${esc(x.word)}</b><span class="sign" lang="ko">${x.sign ? esc(x.sign) + '<small>영어로</small>' : esc(x.pos) + '<small>우리말로</small>'}</span>${blank(x, 0)}</p>`;
    return `<section class="row${done && r.r === 'X' ? ' bad' : ''}" id="q${x.no}"><div class="no"><span>${x.no}</span>${st === 'test' ? '' : big ? `<i class="${r.r === 'O' ? 'o' : 'x'}">${r.r}</i>` : Ink.html('m' + x.no, 'mark', `${x.no}번 채점 칸${v ? ', ' + v : ''}`, st !== 'mark')}</div><div class="q">${q}${tell}</div></section>`;
  };
  return `<div class="paper st-${st}${view.busy ? ' busy' : ''}">
    <div class="bar"><b class="who">${esc(S.name || 'UNIT ' + sh.id)}</b><button class="back" data-act="home">처음으로</button><div class="right">${st === 'test' ? Ink.bar() : ''}${BUTTON[st] ? `<button class="main" data-act="${st}" ${view.busy ? 'disabled' : ''}>${view.busy ? '확인하고 있어요…' : BUTTON[st]}</button>` : ''}</div></div>
    ${view.error ? `<p class="msg" role="alert"><strong>${esc(view.error)}</strong></p>` : GUIDE[st] ? `<p class="msg">${GUIDE[st]} <b id="left"></b></p>` : result(sh, w)}
    <div class="sheet"><h1>UNIT ${sh.id}</h1><p class="tense">답은 주어와 시제(과거, 현재, 미래)에 따라 형태가 달라질 수 있어요.</p>${sh.items.map(row).join('')}</div></div>`;
}
// 정답, 노트에 쓸 낱말, 어느 칸이 틀렸는지는 보여 주지 않는다. 아이가 책에서 직접 찾는다(부모님 결정).
function result(sh, w) {
  const n = wrong(w), good = Object.values(w.res).filter(r => r.r === 'O').length;
  if (w.st === 'end') return `<div class="note"><h2>UNIT ${sh.id}을 끝냈어요!</h2><p>${sh.items.length}문제 가운데 ${good}문제를 맞혔어요.</p></div>`;
  return `<div class="note" role="status"><p>${sh.items.length}문제 가운데 ${good}문제를 맞혔어요.</p><h2>${n ? NOTE : '틀린 문제가 없어요!'}</h2>${n ? `<p>X가 있는 번호는 <b>${n}개</b>예요. 틀린 단어를 책에서 직접 찾아보세요.</p>` : ''}<button class="main" data-act="note">${n ? '노트에 다 썼어요' : '끝내기'}</button></div>`;
}
function progress() {
  const el = $('#left'), w = work(); if (!el || w.st !== 'mark') return;
  const n = Object.values(w.mark).filter(m => !m.v).length; el.textContent = n ? `남은 번호 ${n}개` : '모두 채점했어요.';
}
function render() {
  const at = scrollY;
  $('#app').innerHTML = view.page === 'home' ? home() : paper();
  Ink.mount(); progress(); scrollTo(0, at);
}

/* ---------- 진행 ---------- */
function ask(html, yes = '확인', no = '취소', more = '') {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog">${html}<button class="main" value="ok">${yes}</button>${more}<button class="link" value="" formnovalidate>${no}</button></form>`;
  d.returnValue = ''; d.showModal();
  return new Promise(ok => d.addEventListener('close', () => ok({ how: d.returnValue, text: d.querySelector('input')?.value.trim() || '' }), { once: true }));
}
async function endTest() {
  Ink.finish();
  const w = work(), empty = sheet().items.filter(x => x.b.some((b, i) => !w.ink[x.no + '.' + i].s.length));
  if (empty.length === sheet().items.length) return say('먼저 답을 써 주세요.');
  if ((await ask(`<h2>시험을 끝낼까요?</h2>${empty.length ? `<p>빈칸이 남은 번호: <b>${empty.map(x => x.no).join(', ')}번</b></p>` : ''}<p>끝내면 답을 고칠 수 없어요. 책은 끝낸 다음에 펴세요.</p>`, '시험 끝', '더 쓰기')).how !== 'ok') return;
  w.st = 'mark'; Ink.forget(); await saveWork(); render(); scrollTo(0, 0);
}
const ERRORS = { offline: '인터넷이 연결되지 않았어요. 표시한 것은 그대로 있으니 나중에 다시 눌러 주세요.', timeout: '시간이 너무 오래 걸려요. 잠시 뒤에 다시 눌러 주세요.', busy: '지금은 채점이 밀려 있어요. 잠시 뒤에 다시 눌러 주세요.', credit: '채점 요금이 모자라요. 부모님께 알려 주세요.', key: 'API 키를 확인해야 해요. 부모님께 알려 주세요.' };
async function check() {
  Ink.finish();
  if (view.busy) return;
  const id = view.unit, sh = sheet(), w = work(), left = sh.items.filter(x => !w.mark[x.no].v);
  if (left.length) { say(`아직 채점하지 않은 번호가 있어요: ${left.map(x => x.no).join(', ')}번`); return $('#q' + left[0].no).scrollIntoView({ block: 'center' }); }
  const cells = sh.items.flatMap(item => item.b.map((b, i) => ({ id: item.no + '.' + i, item, b }))), list = cells.filter(c => w.ink[c.id].s.length);
  let how = null;
  if (!S.key) {
    how = (await ask('<h2>채점 흉내 내기</h2><p>API 키가 없어서 글씨를 읽을 수 없습니다. 화면의 흐름을 볼 수 있게 결과를 골라 주세요.</p>', '맞음과 틀림을 섞어서', '그만두기', '<button class="sub" value="all">모두 맞음</button>')).how;
    if (!how) return;
  }
  view.busy = true; view.error = ''; Ink.lock(true); render();
  try {
    // 흉내: 3, 6, 9…번은 틀림, 10번은 읽지 못함
    const got = how ? Object.fromEntries(list.map(c => [c.id, { r: how === 'all' ? 'O' : c.item.no === 10 ? '?' : c.item.no % 3 ? 'O' : 'X', read: '(흉내)' }])) : await Grader.read(S.key, list.map(c => ({ ...c, image: Ink.image(w.ink[c.id], kindOf(c.b)) })));
    for (const x of sh.items) { const b = x.b.map((_, i) => got[x.no + '.' + i] || { r: 'X', read: '' }); w.res[x.no] = { r: Grader.total(b), b }; }   // 비워 둔 칸은 틀린 것
    w.st = 'note'; w.graded = Date.now(); await saveWork(id);
  } catch (e) { console.error(e.code || e, e.detail || ''); view.error = ERRORS[e.code] || '확인하지 못했어요. 다시 한 번 눌러 주세요.'; }
  finally { view.busy = false; Ink.lock(false); render(); scrollTo(0, 0); }
}
async function endNote() {
  const w = work(), n = wrong(w);
  if (n && (await ask(`<h2>노트에 다 썼나요?</h2><p>${NOTE}</p>`, '다 썼어요', '아직이에요')).how !== 'ok') return;
  w.st = 'end'; w.fin = Date.now(); await saveWork();
  const to = next(); goHome(); say(`UNIT ${sheet().id}을 끝냈어요!${to ? ` 다음은 UNIT ${to.id}이에요.` : ''}`);
}
function goHome() { Ink.finish(); Ink.forget(); view.page = 'home'; view.error = ''; render(); scrollTo(0, 0); }

/* ---------- 부모님 ---------- */
const pinBox = type => `<input type="${type}" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" required autocomplete="off" aria-label="비밀번호 숫자 네 자리">`;
async function newPin() {
  const a = await ask(`<h2>부모님 비밀번호 정하기</h2><p>아이가 정답을 보거나 결과를 바꾸지 못하게 합니다. 숫자 네 자리를 넣어 주세요.</p>${pinBox('text')}`);
  if (a.how !== 'ok') return false;
  S.pin = a.text; await saveSet(); return true;
}
async function enterParent() {
  if (!S.pin) return newPin();
  const a = await ask(`<h2>부모님 비밀번호</h2>${pinBox('password')}`, '확인', '취소', S.key ? '<button class="link" value="forgot" formnovalidate>비밀번호를 잊었어요</button>' : '');
  if (a.how === 'forgot') {
    const b = await ask('<h2>비밀번호 다시 정하기</h2><p>이 앱에 넣어 둔 API 키를 넣으면 비밀번호를 다시 정할 수 있습니다.</p><input type="password" required autocomplete="off" aria-label="API 키">');
    if (b.how !== 'ok') return false;
    if (b.text === S.key) return newPin();
    say('저장된 API 키와 달라요.'); return false;
  }
  if (a.how !== 'ok') return false;
  if (a.text !== S.pin) say('비밀번호가 달라요.');
  return a.text === S.pin;
}
// 부모님 메뉴를 열어 둔 채 5분 넘게 자리를 비우면 닫는다.
let away = 0;
document.addEventListener('visibilitychange', () => { if (document.hidden) { away = Date.now(); if (view.page === 'paper') Ink.finish(); } else if (view.parent && Date.now() - away > 3e5) { view.parent = view.answers = false; render(); } });

async function saveBackup() {
  const data = { kind: 'english-vocab-backup', version: 1, at: Date.now(), start: S.start, use: S.use, works: Object.fromEntries(Object.entries(works).filter(([, w]) => begun(w))) };
  const file = new File([JSON.stringify(data)], `영어단어기록_${dayKey(Date.now())}.json`, { type: 'application/json' });
  let sent = false;
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); sent = true; } catch (e) { if (e.name === 'AbortError') return; } }
  if (!sent) { const a = document.createElement('a'), url = URL.createObjectURL(file); a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
  S.backup = Date.now(); await saveSet(); render();
}
function validBackup(b) {
  const map = v => !!v && typeof v === 'object' && !Array.isArray(v), num = Number.isFinite, ink = t => map(t) && Array.isArray(t.s) && t.s.every(p => Array.isArray(p) && p.length > 1 && p.length % 2 === 0 && p.every(num));
  return b?.kind === 'english-vocab-backup' && b.version === 1 && num(b.at) && Number.isInteger(b.start) && map(b.use) && Object.values(b.use).every(u => map(u) && num(u.usd) && num(u.n)) && map(b.works)
    && Object.entries(b.works).every(([id, w]) => /^\d+$/.test(id) && map(w) && ['test', 'mark', 'note', 'end'].includes(w.st) && map(w.ink) && Object.values(w.ink).every(ink) && map(w.mark) && Object.values(w.mark).every(m => ink(m) && [null, 'O', 'X'].includes(m.v))
      && map(w.res) && Object.values(w.res).every(r => map(r) && ['O', 'X', '?'].includes(r.r) && Array.isArray(r.b) && r.b.every(c => map(c) && typeof c.read === 'string')) && (w.st === 'test' || w.st === 'mark' || Object.keys(w.mark).every(no => w.res[no])));
}
async function restoreBackup(file) {
  let b, ok = false;
  try { b = JSON.parse(await file.text()); ok = validBackup(b); } catch (e) { /* 아래에서 안내 */ }
  if (!ok) return say('백업 파일이 아니거나 내용이 깨져 있습니다. 기록은 그대로입니다.');
  if ((await ask(`<h2>${dayName(b.at)} 백업으로 되살리기</h2><p>지금 이 기기에 있는 기록이 백업한 때의 것으로 모두 바뀝니다. 그 뒤에 쓴 것은 사라집니다.</p>`)).how !== 'ok') return;
  clearTimeout(timer); Object.assign(S, { start: b.start, use: b.use, backup: b.at });
  try { await Store.swap((await Store.keys()).filter(k => String(k).startsWith('work/')), [...Object.entries(b.works).map(([id, w]) => ['work/' + id, w]), ['set', setOf()]]); } catch (e) { return failed(e); }
  location.reload();
}

/* ---------- 누르기 ---------- */
const ACTS = { test: endTest, mark: check, note: endNote, home: goHome, backup: saveBackup, pick: () => $('#file').click(), restore: () => $('#restore').click(),
  pin: async () => { if (await newPin()) say('비밀번호를 바꿨습니다.'); }, answers: () => { view.answers = !view.answers; render(); } };
document.addEventListener('click', async e => {
  const sum = e.target.closest('.parent>summary');
  if (sum) { e.preventDefault(); if (!view.parent && !await enterParent()) return; view.parent = !view.parent; view.answers = false; return render(); }
  const b = e.target.closest('#app button');
  if (!b || view.busy) return;
  const d = b.dataset;
  if (d.act) return ACTS[d.act]();
  if (d.open) { Object.assign(view, { page: 'paper', unit: +d.open, parent: false, answers: false, error: '' }); Ink.forget(); render(); return scrollTo(0, 0); }
  if (d.claim) { work().res[d.claim].claim = true; await saveWork(); return render(); }
  if (d.flip) { const [id, no, r] = d.flip.split('|'); Object.assign(works[id].res[no], { r, claim: false }); await saveWork(id); return render(); }
  if (d.wipe && confirm(`UNIT ${d.wipe}의 글씨와 채점 기록을 모두 지울까요? 되돌릴 수 없습니다.`)) { works[d.wipe] = newWork(S.sheets[d.wipe]); await saveWork(d.wipe); render(); }
});
document.addEventListener('submit', async e => {
  if (e.target.id === 'startform') { e.preventDefault(); S.start = Math.max(1, Math.round(+e.target.elements.start.value) || 1); await saveSet(); render(); return say('저장했습니다.'); }
  if (e.target.id !== 'keyform') return;
  e.preventDefault();
  const key = $('#key').value.trim(), msg = $('#keymsg');
  if (!key) return;
  msg.textContent = '확인하고 있습니다.';
  try { await Grader.checkKey(key); S.key = key; await saveSet(); render(); $('#keymsg').textContent = '연결되었습니다. 저장했습니다.'; }
  catch (err) { msg.textContent = err.code === 'offline' ? '인터넷 연결을 확인해 주세요.' : `이 키로 연결할 수 없습니다. (${err.detail || err.code})`; }
});
document.addEventListener('change', e => { if (e.target.id === 'look') { view.look = +e.target.value; view.answers = false; render(); } });
$('#restore').addEventListener('change', async e => { const f = e.target.files[0]; if (f) await restoreBackup(f); e.target.value = ''; });
const validSheet = sh => sh?.kind === 'english-vocab-sheet' && Number.isInteger(sh.id) && Array.isArray(sh.items) && sh.items.length > 0 && sh.items.every(x => Number.isInteger(x.no) && (typeof x.en === 'string' && typeof x.ko === 'string' || typeof x.word === 'string') && Array.isArray(x.b) && x.b.length > 0 && x.b.every(b => typeof (b.a || b.ko) === 'string'));
function take(set) { for (const sh of set.sheets) S.sheets[sh.id] = sh; if (typeof set.name === 'string') S.name = set.name; }
async function putFile(f) {
  const data = JSON.parse(await f.text());
  if (data.kind !== 'english-vocab-set' || !Array.isArray(data.sheets) || !data.sheets.length || !data.sheets.every(validSheet)) throw new Error('kind');
  await keepSheets(data.sheets);
  take(data); data.sheets.forEach(sh => bundled.delete(sh.id));
  await loadWorks(); await saveSet(); render();
  navigator.storage?.persist?.().catch(() => {});
  return data;
}
$('#file').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const data = await putFile(f); say(`유닛 ${data.sheets.length}개를 넣었습니다.`); }
  catch (err) { if (err.code === 'save') failed(err); else { console.error(err); say('단어 시험 문제지 파일이 아닙니다.'); } }
});

(async () => {
  try {
    Object.assign(S, await Store.get('set')); S.sheets = await Store.get('sheets') || {};
    if (window.VOCAB) { take(window.VOCAB); window.VOCAB.sheets.forEach(sh => bundled.add(sh.id)); }
    await loadWorks();
    if (!window.VOCAB) Sync.start({ name: 'english-vocab', files: ['영어단어_문제지.json'], calm: () => view.page === 'home' && !view.busy, say, put: putFile });
    render();
    if (location.protocol !== 'file:' && isSecureContext) navigator.serviceWorker?.register('sw.js').catch(() => {});
  } catch (e) { console.error(e); $('#app').textContent = '저장된 기록을 열지 못했어요. 브라우저를 닫았다가 다시 열어 주세요.'; }
})();
