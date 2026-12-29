// 답 쓰는 칸과 O, X 그리는 칸. 획 하나는 [x, y, x, y, ...]이고 칸 기준 좌표로 저장한다.
const Ink = (() => {
  // en: 영어 네 줄 칸, ko: 우리말 칸, mark: 번호 위의 채점 칸
  const SIZE = { en: [460, 170], ko: [900, 150], mark: [120, 120] }, ROWS = [24, 66, 108, 150], REACH = 13, RES = 1.5, WAIT = 900;
  const undo = [];
  let tool = 'pen', cur = null, frame = 0, locked = false, penOnly = false, find = () => null, changed = () => {}, marked = () => {};
  const waits = {};   // 채점 칸: 다음 획을 기다리는 시계
  try { penOnly = localStorage.getItem('ev-pen') === '1'; } catch (e) { /* 없어도 된다 */ }

  const html = (key, kind, label, still) => `<canvas class="ink ${kind}${still ? ' still' : ''}" data-ink="${key}" data-kind="${kind}" width="${SIZE[kind][0] * RES}" height="${SIZE[kind][1] * RES}" ${still ? 'role="img"' : ''} aria-label="${label}"></canvas>`;

  function paint(c, kind, strokes, live) {
    const g = c.getContext('2d'), [w, h] = SIZE[kind];
    g.setTransform(RES, 0, 0, RES, 0, 0); g.clearRect(0, 0, w, h);
    if (kind !== 'mark') { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); }
    if (kind === 'en') ROWS.forEach((r, i) => {
      g.beginPath(); g.setLineDash(i === 1 ? [9, 8] : []); g.strokeStyle = i === 2 ? '#e58a86' : '#a9c6e0'; g.lineWidth = i === 2 ? 2.4 : 1.6;
      g.moveTo(0, r); g.lineTo(w, r); g.stroke();
    });
    g.setLineDash([]); g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = kind === 'mark' ? '#d42a25' : '#1b2a41'; g.lineWidth = kind === 'mark' ? 6 : 4.6;
    for (const p of live ? [...strokes, live] : strokes) {
      g.beginPath(); g.moveTo(p[0], p[1]);
      if (p.length === 2) g.lineTo(p[0] + .1, p[1]);
      for (let i = 2; i < p.length - 2; i += 2) g.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
      if (p.length > 2) g.lineTo(p[p.length - 2], p[p.length - 1]);
      g.stroke();
    }
  }
  const draw = c => { const t = find(c.dataset.ink); if (t) paint(c, c.dataset.kind, t.s, cur?.c === c ? cur.p : null); };
  const later = c => { frame ||= requestAnimationFrame(() => { frame = 0; draw(c); }); };
  const mount = () => { document.querySelectorAll('canvas.ink').forEach(draw); tools(); };
  function image(t, kind) {
    const c = document.createElement('canvas');
    c.width = SIZE[kind][0] * RES; c.height = SIZE[kind][1] * RES; paint(c, kind, t.s);
    return c.toDataURL('image/png').split(',')[1];
  }
  function svg(t, kind) {
    const d = t.s.map(p => `M${+p[0]} ${+p[1]}` + (p.length > 2 ? 'L' + p.slice(2).map(Number).join(' ') : 'h.1')).join('');
    return `<svg class="did ${kind}" role="img" aria-label="아이가 쓴 글씨" viewBox="0 0 ${SIZE[kind].join(' ')}"><path d="${d}" fill="none" stroke="#1b2a41" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  // 그린 것이 O인지 X인지 모양으로 알아본다. O는 가운데가 비고 둘레가 이어지며, X는 가운데를 지나 네 귀퉁이로 뻗는다.
  function shape(strokes) {
    const pts = [];
    for (const p of strokes) for (let i = 0; i < p.length; i += 2) {
      const x = p[i], y = p[i + 1], a = i ? p[i - 2] : x, b = i ? p[i - 1] : y, n = Math.max(1, Math.ceil(Math.hypot(x - a, y - b) / 3));
      for (let k = 1; k <= n; k++) pts.push([a + (x - a) * k / n, b + (y - b) * k / n]);
    }
    if (!pts.length) return null;
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
    if (Math.max(w, h) < 22 || Math.min(w, h) / Math.max(w, h) < .35) return null;
    const all = pts.map(([x, y]) => { const a = (x - x0) / w * 2 - 1, b = (y - y0) / h * 2 - 1; return { r: Math.hypot(a, b), a: (Math.atan2(b, a) + Math.PI) / (2 * Math.PI), q: (a > 0 ? 1 : 0) + (b > 0 ? 2 : 0) }; });
    const near = all.filter(p => p.r < .4).length / all.length, around = new Set(all.filter(p => p.r > .5).map(p => Math.min(15, Math.floor(p.a * 16)))).size;
    if (near < .03 && around >= 13) return 'O';
    if (near > .08 && around <= 12 && new Set(all.filter(p => p.r > .85).map(p => p.q)).size === 4) return 'X';
    return null;
  }

  const at = (c, e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height].map(v => Math.round(v / RES * 10) / 10); };
  function gap(x, y, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, k = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
    return Math.hypot(x - ax - k * dx, y - ay - k * dy);
  }
  function touches(p, x, y) {
    if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) < REACH;
    for (let i = 0; i < p.length - 2; i += 2) if (gap(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) < REACH) return true;
    return false;
  }
  function wipe(x, y) {
    const [px, py] = cur.last, n = Math.ceil(Math.hypot(x - px, y - py) / REACH) || 1;
    for (let i = 1; i <= n; i++) cur.t.s = cur.t.s.filter(p => !touches(p, px + (x - px) * i / n, py + (y - py) * i / n));
    later(cur.c);
  }

  function start(e) {
    const c = e.target.closest?.('canvas.ink:not(.still)');
    if (!c || cur || locked || e.button > 0) return;
    if (e.pointerType === 'pen' && !penOnly) { penOnly = true; try { localStorage.setItem('ev-pen', '1'); } catch (err) { /* 없어도 된다 */ } tools(); }
    if (penOnly && e.pointerType === 'touch') return;
    const key = c.dataset.ink, t = find(key), mark = c.dataset.kind === 'mark';
    if (!t) return;
    e.preventDefault();
    // 이미 표시한 번호에 다시 그리면 앞의 것을 지우고 새로 받는다.
    if (mark) { if (waits[key]) { clearTimeout(waits[key]); delete waits[key]; } else { t.s = []; t.v = null; } }
    const p = at(c, e);
    cur = { c, t, key, mark, id: e.pointerId, before: t.s, last: p, p: mark || tool === 'pen' ? [...p] : null };
    try { c.setPointerCapture(e.pointerId); } catch (err) { /* 없어도 된다 */ }
    if (cur.p) later(c); else wipe(...p);
  }
  function move(e) {
    if (!cur || e.pointerId !== cur.id) return;
    const all = e.getCoalescedEvents?.() || [];
    for (const ev of all.length ? all : [e]) {
      const [x, y] = at(cur.c, ev);
      if (!cur.p) wipe(x, y);
      else if (Math.hypot(x - cur.last[0], y - cur.last[1]) < 1.2) continue;
      else cur.p.push(x, y);
      cur.last = [x, y];
    }
    if (cur.p) later(cur.c);
  }
  function settle(key) {
    clearTimeout(waits[key]); delete waits[key];
    const t = find(key); if (!t) return;
    t.v = shape(t.s); if (!t.v) t.s = [];
    changed(t); marked(key, t.v);
  }
  function finish() {
    if (!cur) return;
    const { c, t, key, mark, before, p } = cur;
    cur = null;
    if (p) t.s = [...t.s, p];
    later(c);
    if (mark) { waits[key] = setTimeout(settle, WAIT, key); return; }
    if (t.s.length === before.length) return;
    undo.push([t, before]); if (undo.length > 100) undo.shift();
    tools(); changed(t);
  }
  const end = e => { if (cur && e.pointerId === cur.id) finish(); };

  const bar = () => `<div class="tools" role="toolbar" aria-label="쓰기 도구"><button data-tool="pen">연필</button><button data-tool="erase">지우개</button><button data-tool="undo">되돌리기</button></div>`;
  function tools() {
    document.body.classList.toggle('penonly', penOnly);
    for (const b of document.querySelectorAll('[data-tool]')) if (b.dataset.tool === 'undo') b.disabled = !undo.length; else b.setAttribute('aria-pressed', b.dataset.tool === tool);
  }
  function press(name) {
    finish();
    if (locked) return;
    if (name === 'undo') { const last = undo.pop(); if (last) { last[0].s = last[1]; changed(last[0]); mount(); } } else tool = name;
    tools();
  }
  document.addEventListener('pointerdown', start);
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
  // 펜으로 쓰는 동안에는 화면이 밀리지 않게 한다.
  document.addEventListener('touchstart', e => { if (e.target.closest?.('canvas.ink:not(.still)') && (cur || !penOnly || e.changedTouches[0]?.touchType === 'stylus')) e.preventDefault(); }, { passive: false });
  document.addEventListener('click', e => { const b = e.target.closest('[data-tool]'); if (b) press(b.dataset.tool); });

  return { html, bar, mount, image, svg, shape,
    finish: () => { finish(); Object.keys(waits).forEach(settle); }, forget: () => { undo.length = 0; tool = 'pen'; },
    lock: v => { finish(); locked = v; }, setup: (f, c, m) => { find = f; changed = c; marked = m; } };
})();
