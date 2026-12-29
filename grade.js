// 아이가 쓴 글씨를 Claude API로 읽고, 맞았는지는 앱이 정답과 견주어 정한다. 연결 방식은 영어작문앱과 같다.
const Grader = (() => {
  const API = 'https://api.anthropic.com/v1/';
  const MODEL = 'claude-opus-5-6', PRICE = { in: 4, out: 20 };   // 100만 토큰에 몇 달러인지. 모델을 바꾸면 함께 고친다.
  let meter = () => {};

  class GradeError extends Error { constructor(code, detail) { super(code); this.code = code; this.detail = detail || ''; } }
  function codeFor(status, message) {
    if (/credit balance/i.test(message)) return 'credit';
    if (status === 401 || status === 403) return 'key';
    if (status === 429 || status >= 500) return 'busy';
    return 'request';
  }
  async function post(path, key, init) {
    let r;
    try {
      r = await fetch(API + path, { ...init, headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' } });
    } catch (e) { throw new GradeError(e.name === 'AbortError' ? 'timeout' : 'offline'); }
    if (!r.ok) {
      let m = '';
      try { m = (await r.json()).error?.message || ''; } catch (e) { /* 본문 없음 */ }
      throw new GradeError(codeFor(r.status, m), r.status + ' ' + m);
    }
    return r;
  }
  const checkKey = async key => { await post('models/' + MODEL, key, { method: 'GET' }); };

  async function readStream(res) {
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '', text = '', stop = null, used = 0, made = 0;
    try { for (;;) {
      let step;
      try { step = await reader.read(); } catch (e) { throw new GradeError(e.name === 'AbortError' ? 'timeout' : 'offline'); }
      if (step.done) break;
      buf += dec.decode(step.value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const ev = JSON.parse(line.slice(5));
        if (ev.type === 'message_start') used = ev.message?.usage?.input_tokens || 0;
        else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') text += ev.delta.text;
        else if (ev.type === 'message_delta') { stop = ev.delta.stop_reason || stop; made = ev.usage?.output_tokens || made; }
        else if (ev.type === 'error') throw new GradeError('busy', ev.error?.message);
      }
    } } finally { if (used) meter((used * PRICE.in + made * PRICE.out) / 1e6); }
    return { text, stop };
  }

  // 영어 칸은 정답을 알려 주지 않는다. 알려 주면 틀린 철자를 정답에 맞추어 읽을 수 있다.
  const RULES = `너는 아이가 터치펜으로 쓴 낱말 시험 답을 읽는 꼼꼼한 선생님이다. 칸마다 글씨 이미지가 하나씩 있다.

[영어] 칸
- read: 보이는 글자를 그대로 옮긴다. 철자가 틀려 보여도 바른 낱말로 고치지 않는다. 한 글자씩 확인한다.
- "인쇄된 첫 글자"가 있으면 그 글자는 이미지 왼쪽 밖에 인쇄되어 있다. 아이는 나머지 글자만 썼을 수도 있고 첫 글자부터 다시 썼을 수도 있다. 이미지에 보이는 글자만 옮기고 인쇄된 글자를 보태지 않는다.
- 네 줄은 위에서부터 맨 윗줄, 가운데 점선, 빨간 기준선, 맨 아랫줄이다. 대문자와 소문자는 본 대로 적는다.
- alt: a와 o, n과 u, r과 v처럼 어느 글자인지 정말로 분명하지 않을 때만 두 번째로 그럴듯한 읽기를 적는다. 분명하면 빈 문자열이다. 철자가 틀렸다는 까닭만으로 바른 낱말을 alt에 적지 않는다.
- meaning은 none으로 한다.

[뜻] 칸
- 영어 낱말의 뜻을 우리말로 쓴 것이다. read에는 보이는 대로 옮기고 alt는 빈 문자열로 둔다.
- meaning: 책의 뜻과 같은 뜻이면 same. 책의 뜻이 여럿이면 하나만 써도 same이고, 말이 달라도 뜻이 같으면 same이다. 뜻이 다르거나 품사가 달라 뜻이 어긋나면 different. 우리말 맞춤법이 조금 틀린 것은 따지지 않는다.

글씨가 겹치거나 흐려서 읽을 수 없으면 read를 빈 문자열로 둔다. 모든 칸을 하나씩 빠짐없이 results에 넣는다.`;

  // list: [{ id, item, b, image }]
  async function read(key, list) {
    const content = [];
    for (const { id, item, b, image } of list) {
      content.push({ type: 'text', text: b.ko ? `[id: ${id}] [뜻] 낱말: ${item.word} (${item.pos}), 책의 뜻: ${b.ko}` : `[id: ${id}] [영어]${b.h ? ` 인쇄된 첫 글자: ${b.h}` : ''}` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: image } });
    }
    content.push({ type: 'text', text: '위의 칸을 모두 읽는다.' });
    const str = { type: 'string' }, obj = p => ({ type: 'object', additionalProperties: false, required: Object.keys(p), properties: p });
    const schema = obj({ results: { type: 'array', items: obj({ id: { type: 'string', enum: list.map(x => x.id) }, read: str, alt: str, meaning: { type: 'string', enum: ['same', 'different', 'none'] } }) } });
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 300000);
    try {
      const res = await post('messages', key, { method: 'POST', signal: ctl.signal, body: JSON.stringify({
        model: MODEL, max_tokens: 32000, stream: true, system: RULES, output_config: { effort: 'medium', format: { type: 'json_schema', schema } }, messages: [{ role: 'user', content }]
      }) });
      const { text, stop } = await readStream(res);
      if (stop !== 'end_turn') throw new GradeError('answer', 'stop: ' + stop);
      let data; try { data = JSON.parse(text); } catch (e) { throw new GradeError('answer', 'json'); }
      const rows = Array.isArray(data?.results) ? data.results : [];
      return Object.fromEntries(list.map(({ id, b }) => { const mine = rows.filter(r => r?.id === id); return [id, judge(b, mine.length === 1 ? mine[0] : {})]; }));
    } finally { clearTimeout(timer); }
  }

  const tidy = s => String(s || '').replace(/[‘’`´]/g, "'").replace(/[^A-Za-z' -]/g, '').replace(/\s+/g, ' ').trim();
  // 첫 글자가 인쇄된 칸은 나머지만 써도, 처음부터 다시 써도 맞다. 문장 첫머리의 낱말은 대문자로 써야 한다.
  function fits(b, s) {
    const t = tidy(s), low = t.toLowerCase(), a = b.a.toLowerCase();
    if (!low) return false;
    if (b.h) return low === a || b.h.toLowerCase() + low === a;
    return low === a && !(/^[A-Z]/.test(b.a) && /^[a-z]/.test(t));
  }
  // 칸 하나의 결과. O 맞음, X 틀림, ? 확실하지 않아 부모님이 볼 것
  function judge(b, r) {
    const text = String(r.read || '').trim().slice(0, 80);
    if (!text) return { r: '?', read: '' };
    if (b.ko) return { r: r.meaning === 'same' ? 'O' : r.meaning === 'different' ? 'X' : '?', read: text };
    return { r: fits(b, text) ? 'O' : fits(b, r.alt) ? '?' : 'X', read: text };
  }
  // 문항의 결과. 한 칸이라도 틀리면 X
  const total = list => list.some(x => x.r === 'X') ? 'X' : list.some(x => x.r === '?') ? '?' : 'O';

  return { read, judge, total, checkKey, GradeError, onCost: f => { meter = f; } };
})();
