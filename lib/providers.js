import { call, find, GatewayError } from './gateway.js';

const INDEX = process.env.PINECONE_INDEX || 'hearsay';
// Free models are often busy, so the next one joins in when a model fails or is slow. The first usable answer wins.
const MODELS = (process.env.HEARSAY_MODELS || 'prime-intellect/intellect-4:free,nvidia/nemotron-3.5-super-vl:free,openrouter/free').split(',');
const TURN_MS = Number(process.env.HEARSAY_MODEL_TIMEOUT || 45_000);
const HEAD_START_MS = Number(process.env.HEARSAY_HEAD_START || 12_000);
const PC = { 'x-pinecone-api-version': '2026-10' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Deepgram ----------
export async function transcribe(bytes, type) {
  const q = new URLSearchParams({ model: 'nova-3', smart_format: 'true', diarize: 'true', utterances: 'true', detect_language: 'true' });
  const res = await call('deepgram', `/v1/listen?${q}`, { method: 'POST', body: bytes, headers: { 'content-type': type }, timeout: 115_000 });
  return toSegments(await res.json());
}

export function toSegments(data) {
  const alt = data.results?.channels?.[0]?.alternatives?.[0] || {};
  let segs = (alt.paragraphs?.paragraphs || []).flatMap((p) =>
    (p.sentences || []).map((s) => ({ text: s.text, start: s.start, end: s.end, speaker: p.speaker ?? 0 })));
  if (!segs.length) segs = (data.results?.utterances || []).map((u) => ({ text: u.transcript, start: u.start, end: u.end, speaker: u.speaker ?? 0 }));
  if (!segs.length && alt.transcript) segs = [{ text: alt.transcript, start: 0, end: data.metadata?.duration || 0, speaker: 0 }];
  return segs.filter((s) => s.text?.trim());
}

export async function speak(text) {
  const res = await call('deepgram', '/v1/speak?model=aura-2-thalia-en&encoding=mp3', { method: 'POST', json: { text }, timeout: 90_000 });
  return Buffer.from(await res.arrayBuffer());
}

// ---------- Pinecone Documents API: one text field, searched by keyword and by meaning ----------
let indexReady;
function ensureIndex() {
  indexReady ??= (async () => {
    const describe = async () => {
      try { return await (await call('pinecone', `/indexes/${INDEX}`, { headers: PC })).json(); }
      catch (e) { if (e.status === 404) return null; throw e; }
    };
    let info = await describe();
    if (!info) {
      await call('pinecone', '/indexes', { method: 'POST', headers: PC, json: { name: INDEX, schema: { fields: { clause: { type: 'string', full_text_search: { language: 'en' }, embed: {} } } } } });
    }
    for (let i = 0; i < 40 && !info?.status?.ready; i++) { await sleep(1500); info = await describe(); }
    if (!info?.status?.ready) throw new GatewayError('pinecone', 504, 'index not ready');
  })().catch((e) => { indexReady = null; throw e; });
  return indexReady;
}

const indexed = new Map();
export function indexDocument(doc) {
  if (!indexed.has(doc.id)) {
    indexed.set(doc.id, (async () => {
      await ensureIndex();
      const ns = `/indexes/${INDEX}/namespaces/${doc.id}`;
      for (let i = 0; i < doc.clauses.length; i += 90) {
        await call('pinecone', `${ns}/documents/upsert`, { method: 'POST', headers: PC, json: { documents: doc.clauses.slice(i, i + 90).map((c) => ({ _id: c.id, clause: c.text })) } });
      }
      // New documents take a moment to become searchable.
      const want = Math.min(doc.clauses.length, 5);
      for (let i = 0; i < 15; i++) {
        if ((await searchClauses(doc, doc.clauses.at(-1).text.slice(0, 200))).length >= want) return;
        await sleep(1000);
      }
      throw new GatewayError('pinecone', 504, 'documents not searchable yet');
    })().catch((e) => { indexed.delete(doc.id); throw e; }));
  }
  return indexed.get(doc.id);
}

export async function forgetDocument(id) {
  try { await call('pinecone', `/indexes/${INDEX}/namespaces/${id}/documents/delete`, { method: 'POST', headers: PC, json: { delete_all: true } }); }
  catch (e) { if (e.status !== 404) throw e; } // never searched, so there is nothing to delete
  indexed.delete(id);
}

export async function searchClauses(doc, query) {
  const res = await call('pinecone', `/indexes/${INDEX}/namespaces/${doc.id}/documents/search`, {
    method: 'POST', headers: PC,
    json: { top_k: 8, score_by: [{ type: 'text', fields: ['clause'], query }, { type: 'embed', fields: ['clause'], query }], fusion: { type: 'rrf' }, include_fields: ['clause'] },
  });
  const data = await res.json();
  // Clause text always comes from our own copy of the document, never from the index.
  return (data.matches || []).map((m) => doc.clauses.find((c) => c.id === m._id)).filter(Boolean);
}

const STOP = new Set('a an and are as at be been but by can do for from get have i if in is it its me my no not of on or our so that the their they this to was we will with you your'.split(' '));
const words = (s) => s.toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, '')) || [];
export function localSearch(doc, query) {
  const q = new Set(words(query));
  return doc.clauses.map((c) => ({ c, n: new Set(words(c.text).filter((w) => q.has(w))).size }))
    .filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 5).map((x) => x.c);
}

// ---------- Language model ----------
export async function hasModel() {
  return Boolean(await find('openrouter'));
}

export async function askJson(system, user) {
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
  const ask = async (model) => {
    try {
      const res = await call('openrouter', '/v1/chat/completions', {
        method: 'POST', timeout: TURN_MS,
        json: { model, messages, temperature: 0, max_tokens: 6000, reasoning: { effort: 'low' }, response_format: { type: 'json_object' } },
      });
      const text = (await res.json()).choices?.[0]?.message?.content || '';
      return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    } catch (err) {
      const e = err instanceof GatewayError ? err : new GatewayError('openrouter', 502, 'no usable JSON: ' + err.message);
      console.error(`${model}: ${e.message}`, e.detail.slice(0, 160));
      throw e;
    }
  };
  return new Promise((resolve, reject) => {
    let next = 0, open = 0, timer;
    const start = () => {
      clearTimeout(timer);
      if (next >= MODELS.length) return;
      open++;
      ask(MODELS[next++]).then((answer) => { clearTimeout(timer); next = MODELS.length; resolve(answer); }, (e) => {
        open--;
        if (next < MODELS.length) start(); else if (!open) reject(e);
      });
      if (next < MODELS.length) timer = setTimeout(start, HEAD_START_MS);
    };
    start();
  });
}
