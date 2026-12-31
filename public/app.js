const $ = (id) => document.getElementById(id);
const LABEL = { matches: 'Matches', contradicts: 'Contradicts', not_in_writing: 'Not in writing', unclear: 'Look closer' };
const MARK = { matches: '✓', contradicts: '✕', not_in_writing: '?', unclear: '~' };
const player = new Audio();
const voice = new Audio();
let status = { connectors: {} };
let stopAt = null;
let shown = null; // the results on screen
let sound = false; // whether their recording has loaded
let spoken = null; // { segments, url } from a recording
let voiceToken = 0;

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.startsWith('on') ? n.addEventListener(k.slice(2), v) : k in n ? (n[k] = v) : n.setAttribute(k, v);
  n.append(...kids.filter((x) => x !== null && x !== undefined));
  return n;
}
async function api(path, { json, body, type } = {}) {
  let res;
  try {
    res = await fetch(path, json || body ? { method: 'POST', body: body || JSON.stringify(json), headers: { 'content-type': type || 'application/json' } } : {});
  } catch { throw new Error('Hearsay could not be reached. Check your connection and try again.'); }
  if (res.headers.get('content-type')?.includes('audio')) return res.blob();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
}
function say(node, text, bad) { node.textContent = text; node.classList.toggle('bad', !!bad); }
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ---------- audio ----------
let onTick = () => {};
let onState = () => {};
player.addEventListener('timeupdate', () => tick());
for (const e of ['play', 'pause', 'ended']) player.addEventListener(e, () => onState());
function tick() {
  if (stopAt !== null && player.currentTime >= stopAt) { player.pause(); stopAt = null; }
  onTick(player.currentTime);
}
function playClip(item) {
  if (!sound) return;
  stopVoice();
  stopAt = item.end + 0.15;
  player.currentTime = item.start;
  player.play().catch(() => {});
}
let resetRead = () => {};
function stopVoice() { voiceToken++; voice.pause(); window.speechSynthesis?.cancel(); resetRead(); }

async function readAloud(data, button) {
  const wasOn = button.dataset.on;
  player.pause();
  stopVoice();
  if (wasOn) return;
  const token = voiceToken;
  button.dataset.on = '1';
  button.textContent = 'Stop reading';
  resetRead = () => { delete button.dataset.on; button.textContent = 'Read the results aloud'; resetRead = () => {}; };
  const done = () => { if (token === voiceToken) resetRead(); };
  if (data.id && status.connectors.deepgram) {
    try {
      const blob = await api('/api/speak', { json: { id: data.id } });
      if (token !== voiceToken) return;
      voice.src = URL.createObjectURL(blob);
      voice.onended = done;
      return await voice.play();
    } catch { /* use the browser's own voice below */ }
  }
  if (token !== voiceToken) return;
  if (!window.speechSynthesis) return done();
  const u = new SpeechSynthesisUtterance(data.spoken);
  u.onend = u.onerror = done;
  speechSynthesis.speak(u);
}

// ---------- results ----------
function clauseWithMark(item) {
  const text = item.clause.text;
  const at = item.clauseQuote ? text.toLowerCase().indexOf(item.clauseQuote.toLowerCase()) : -1;
  if (at < 0) return [text];
  const end = at + item.clauseQuote.length;
  return [text.slice(0, at), el('mark', {}, text.slice(at, end)), text.slice(end)];
}

function timeline(data, pick) {
  const total = Math.max(...data.segments.map((s) => s.end || 0)) + 0.35;
  const pos = (s) => `left:${(s.start / total) * 100}%;width:${((s.end - s.start) / total) * 100}%`;
  const bar = el('div', { className: 'timeline', role: 'group', ariaLabel: 'The conversation. Coloured blocks are promises.' });
  for (const s of data.segments) { const t = el('div', { className: 'turn' }); t.style.cssText = pos(s); bar.append(t); }
  const blocks = data.items.map((i) => {
    const b = el('button', { type: 'button', className: i.verdict, title: i.quote, ariaLabel: `${LABEL[i.verdict]}: play "${i.quote}"`, onclick: () => { pick(i); playClip(i); } }, MARK[i.verdict]);
    b.style.cssText = pos(i);
    bar.append(b);
    return b;
  });
  const head = el('div', { className: 'head' });
  bar.append(head);
  const caption = el('p', { className: 'caption' }, `${clock(total)} long. Pick a coloured block to hear that promise.`);
  const play = el('button', { type: 'button', className: 'sound', disabled: !sound, onclick: () => { if (player.paused) { stopVoice(); stopAt = null; player.play().catch(() => {}); } else player.pause(); } }, 'Play the conversation');
  onState = () => { play.textContent = player.paused ? 'Play the conversation' : 'Pause'; };
  onTick = (t) => {
    head.style.left = `${Math.min(100, (t / total) * 100)}%`;
    const s = [...data.segments].reverse().find((x) => t >= x.start);
    if (s && t > 0) caption.replaceChildren(el('b', {}, `${clock(s.start)} `), s.text);
    // While the whole conversation plays, the panel follows along.
    const now = !player.paused && stopAt === null && data.items.find((i) => t >= i.start && t < i.end);
    if (now) pick(now);
  };
  return { bar, caption, play, blocks };
}

const HEADLINE = { matches: 'It\'s in writing', contradicts: 'The paperwork says otherwise', not_in_writing: 'It isn\'t in writing', unclear: 'Look at this one yourself' };

// What actually happened to this promise, in order. Nothing here is decoration.
function steps(item, data) {
  const prepared = data.search === 'prepared';
  const heard = item.start !== null ? `at ${clock(item.start)}` : 'typed in';
  const searched = prepared ? 'prepared by hand' : data.search === 'pinecone' ? 'with Pinecone' : 'simple word search';
  const evidence = item.clauseQuote ? 'exact words found' : item.verdict === 'not_in_writing' ? 'no clause covers it' : 'no exact proof';
  return el('ol', { className: 'steps' }, ...[['Heard', heard], ['Searched', searched], ['Evidence', evidence], ['Answer', LABEL[item.verdict].toLowerCase()]]
    .map(([k, v], n) => el('li', { className: n === 3 ? `last ${item.verdict}` : '' }, el('span', {}, k), el('b', {}, v))));
}

function detail(item, data, timed) {
  return [
    el('div', { className: 'banner' }, el('span', { className: 'seal', ariaHidden: 'true' }, MARK[item.verdict]),
      el('div', {}, el('h2', {}, HEADLINE[item.verdict]), el('p', {}, item.why))),
    steps(item, data),
    el('div', { className: 'sides' },
      el('div', { className: 'said' }, el('h3', {}, 'They said'), el('blockquote', {}, item.quote),
        timed ? el('button', { type: 'button', className: 'sound', disabled: !sound, onclick: () => playClip(item) }, `Hear it (${clock(item.start)})`) : null),
      el('div', { className: 'written' }, el('h3', {}, 'The paperwork says'),
        item.clause ? el('blockquote', {}, ...clauseWithMark(item)) : el('blockquote', { className: 'none' }, 'Nothing found about this.'))),
  ];
}

// audio is an address, or a promise of one: the results show straight away and the sound follows.
function show(data, audio) {
  shown = data;
  sound = false;
  stopVoice();
  player.pause();
  stopAt = null;
  onTick = onState = () => {};
  const timed = audio && data.segments.every((s) => s.end !== null);
  const origin = data.id ? `Checked against ${data.document}`
    : data.recorded ? `Example: an acted call, checked live on a Sprite on ${data.recorded}`
    : 'Example: an acted call, with answers prepared in advance';

  let current = null;
  const side = el('section', { className: 'panel detail', id: 'detail', ariaLive: 'polite', ariaLabel: 'The promise you picked' });
  const rows = data.items.map((i) => el('button', { type: 'button', className: `promise ${i.verdict}`, onclick: () => {
    pick(i);
    if (matchMedia('(max-width: 900px)').matches) side.scrollIntoView();
  } }, el('span', { className: 'quote' }, i.quote), el('span', { className: 'pill' }, LABEL[i.verdict])));
  let line = null;
  function pick(item) {
    if (item === current) return;
    current = item;
    data.items.forEach((i, n) => {
      rows[n].setAttribute('aria-current', String(i === item));
      line?.blocks[n].classList.toggle('on', i === item);
    });
    side.className = `panel detail ${item.verdict}`;
    side.replaceChildren(...detail(item, data, timed));
  }
  if (timed) line = timeline(data, pick);
  const read = el('button', { type: 'button', onclick: () => readAloud(data, read) }, 'Read the results aloud');

  const parts = [
    el('div', { className: 'panel call' },
      el('p', { className: 'origin' }, origin),
      el('p', { className: 'summary' }, data.summary),
      line?.bar, line?.caption,
      data.items.length ? el('div', { className: 'row' }, line?.play, read) : null,
      data.search === 'keywords' ? el('p', { className: 'note' }, 'Pinecone was not available, so this used a simpler word search and may have missed something.') : null),
    data.items.length ? el('div', { className: 'desk' },
      el('section', { className: 'panel list', ariaLabel: 'Promises' }, el('h2', {}, 'Promises'), el('ol', {}, ...rows.map((r) => el('li', {}, r)))), side) : null,
    data.onlyWritten && data.items.some((i) => i.verdict !== 'matches')
      ? el('div', { className: 'warning' }, el('p', {}, el('b', {}, 'This document says spoken promises may not count. '), el('q', {}, data.onlyWritten.text))) : null,
    data.draft ? draft(data) : null,
  ];
  if (data.items.length) pick(data.items.find((i) => i.verdict === 'contradicts') || data.items[0]);
  $('case').replaceChildren(...parts.filter(Boolean));
  if (timed) Promise.resolve(audio).then((url) => {
    if (shown !== data) return;
    player.src = url;
    sound = true;
    for (const b of document.querySelectorAll('.sound')) b.disabled = false;
  }).catch(() => { if (shown === data) line.caption.textContent = 'The recording didn\'t load. Refresh the page to hear it.'; });
}

function draft(data) {
  const box = el('textarea', { value: data.draft, id: 'draft' });
  const note = el('p', { className: 'status', role: 'status' });
  const copy = el('button', { type: 'button', className: 'primary', onclick: async () => {
    try { await navigator.clipboard.writeText(box.value); say(note, 'Copied. Nothing has been sent.'); }
    catch { box.select(); say(note, 'Press Ctrl+C or Cmd+C to copy.'); }
  } }, 'Copy message');
  return el('div', { className: 'panel draft' }, el('h2', {}, 'Ask for it in writing'),
    el('label', { htmlFor: 'draft', className: 'note' }, 'Edit this message, then send it yourself.'), box, el('div', { className: 'row' }, copy), note);
}

// ---------- form ----------
async function useAudio(blob) {
  busy(true, 'Writing down the recording…');
  try {
    const { segments } = await api('/api/transcribe', { body: blob, type: (blob.type || 'audio/webm').split(';')[0] });
    if (spoken) URL.revokeObjectURL(spoken.url);
    spoken = { segments, url: URL.createObjectURL(blob), text: segments.map((s) => s.text).join('\n') };
    $('said').value = spoken.text;
    say($('status'), 'Ready. Read it through, then press Check it.');
  } catch (e) { say($('status'), e.message, true); }
  busy(false);
}
function busy(on, text) {
  for (const id of ['go', 'pick', 'record', 'addDoc', 'removeDoc']) $(id).disabled = on;
  if (text) say($('status'), text);
}

let recorder = null;
$('record').onclick = async () => {
  if (recorder) return recorder.stop();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { return say($('status'), 'The microphone is blocked. Allow it in your browser, or type what you were told.', true); }
  const chunks = [];
  recorder = new MediaRecorder(stream);
  const limit = setTimeout(() => recorder?.stop(), status.user ? 1_200_000 : 60_000);
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = () => {
    clearTimeout(limit);
    stream.getTracks().forEach((t) => t.stop());
    const type = recorder.mimeType;
    recorder = null;
    $('record').textContent = 'Record';
    $('record').classList.remove('recording');
    useAudio(new Blob(chunks, { type }));
  };
  recorder.start();
  $('record').textContent = 'Stop recording';
  $('record').classList.add('recording');
  say($('status'), 'Listening…');
};
$('pick').onclick = () => $('audio').click();
$('audio').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) useAudio(f); };
$('try').onclick = () => { $('maker').scrollIntoView(); $('said').focus({ preventScroll: true }); };

$('form').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('said').value.trim();
  if (!text) { $('said').focus(); return say($('status'), 'Type, record or upload what you were told first.', true); }
  // Edited text no longer lines up with the recording, so it is treated as typed.
  const fromAudio = spoken && spoken.text === $('said').value;
  const segments = fromAudio ? spoken.segments : text.split(/\n+|(?<=[.!?])\s+/).filter(Boolean).map((t) => ({ text: t, speaker: 0 }));
  busy(true, 'Finding the promises and checking each one…');
  try {
    const data = await api('/api/check', { json: { segments, documentId: $('doc').value } });
    show({ ...data, segments }, fromAudio ? spoken.url : null);
    say($('status'), '');
    $('case').scrollIntoView();
    $('case').focus({ preventScroll: true });
  } catch (err) { say($('status'), err.message, true); }
  busy(false);
};

$('addDoc').onclick = () => $('docFile').click();
$('docFile').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  busy(true, 'Reading the paperwork…');
  try {
    const d = await api(`/api/paperwork?name=${encodeURIComponent(f.name)}`, { body: f, type: 'application/octet-stream' });
    await listPaperwork(d.id);
    say($('status'), `${d.name} is ready to check.`);
  } catch (err) { say($('status'), err.message, true); }
  busy(false);
};

$('removeDoc').onclick = async () => {
  const chosen = $('doc').selectedOptions[0];
  if (!confirm(`Remove ${chosen.textContent}? This can't be undone.`)) return;
  busy(true, 'Removing…');
  try { await api('/api/paperwork/remove', { json: { id: chosen.value } }); await listPaperwork(); say($('status'), 'Removed.'); }
  catch (err) { say($('status'), err.message, true); }
  busy(false);
};

// ---------- account ----------
$('signout').onclick = async () => {
  try { await api('/api/signout', { json: {} }); location.reload(); }
  catch (e) { say($('status'), e.message, true); }
};
const showRemove = () => { $('removeDoc').hidden = $('doc').value === status.sampleId; };
$('doc').onchange = showRemove;
async function listPaperwork(pick) {
  const { files } = status.user ? await api('/api/paperwork') : { files: [] };
  $('doc').replaceChildren(el('option', { value: status.sampleId }, 'Sample lease (made up)'), ...files.map((f) => el('option', { value: f.id }, f.name)));
  if (pick) $('doc').value = pick;
  showRemove();
}

async function refresh() {
  status = await api('/api/status');
  $('guest').hidden = !!status.user;
  $('member').hidden = !status.user;
  $('email').textContent = status.user || '';
  $('join').hidden = !!status.user;
  $('own').hidden = !status.user;
  const c = status.connectors;
  $('wired').replaceChildren(...[['deepgram', 'Deepgram', 'hears'], ['pinecone', 'Pinecone', 'searches'], ['model', 'OpenRouter', 'compares'], ['email', 'AgentMail', 'sends codes']]
    .filter(([k]) => c[k]).map(([, name, job]) => el('span', { className: 'wire' }, el('b', {}, name), ` ${job}`)));
  if (!$('wired').children.length) $('wired').append(el('span', { className: 'wire off' }, 'Example only: no services connected'));
  await listPaperwork();
}
// Loaded whole, so jumping to a promise works without byte-range support.
async function loadCall() {
  const r = await fetch('/sample/call.mp3');
  if (!r.ok) throw new Error('No recording');
  return URL.createObjectURL(await r.blob());
}
async function showExample() {
  const example = JSON.parse($('sample').textContent) || await api('/api/sample');
  if (!shown) show(example, loadCall());
}
showExample().catch((e) => say($('status'), e.message, true));
refresh().catch((e) => say($('status'), e.message, true));
