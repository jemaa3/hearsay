// A stand-in for the Sprites gateway, shaped like the provider docs. It proves wiring, not provider behaviour.
import http from 'node:http';
export const state = { calls: [], down: new Set(), docs: new Map(), mail: [], modelReplies: null };
const defaults = {
  claims: { claims: [
    { segment: 1, quote: 'The rent is twelve hundred dollars a month', topic: 'rent' },
    { segment: 3, quote: "You'll get your full deposit back when you leave.", topic: 'deposit' },
    { segment: 9, quote: "I'll have that window fixed before you move in.", topic: 'repairs' },
    { segment: 5, quote: 'You can keep six horses.', topic: 'invented' },
  ] },
  results: { results: [
    { id: 'p1', verdict: 'matches', clauseId: 'c3', clauseQuote: 'Rent is $1,200 per month', why: 'Same rent.' },
    { id: 'p2', verdict: 'contradicts', clauseId: 'c4', clauseQuote: 'A cleaning fee of $300 is non-refundable', why: '$300 is always taken out.' },
    { id: 'p3', verdict: 'not_in_writing', clauseId: null, clauseQuote: null, why: 'The window is not mentioned.' },
  ] },
};
export function start(port = 0) {
  const srv = http.createServer(async (req, res) => {
    const parts = []; for await (const c of req) parts.push(c);
    const body = Buffer.concat(parts); const url = new URL(req.url, 'http://x');
    const send = (code, j, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(Buffer.isBuffer(j) ? j : JSON.stringify(j)); };
    const root = `http://127.0.0.1:${srv.address().port}`;
    if (url.pathname === '/mail') return send(200, state.mail); // lets a person testing by hand read the codes
    if (url.pathname === '/list') return send(200, { connections: ['deepgram', 'pinecone', 'openrouter', 'agentmail'].filter((p) => !state.down.has(p + ':gone')).map((p) => ({ provider: p, id: p + '1', gateway_base_url: `${root}/${p}/x` })) });
    const [, provider, , ...rest] = url.pathname.split('/'); const path = '/' + rest.join('/');
    state.calls.push({ provider, method: req.method, path, headers: req.headers, body, query: url.searchParams });
    if (state.down.has(provider)) return send(500, { error: 'down' });
    const json = () => JSON.parse(body.toString());
    if (provider === 'deepgram' && path === '/v1/listen') return send(200, { metadata: { duration: 4 }, results: { channels: [{ alternatives: [{ transcript: 'x', paragraphs: { paragraphs: [{ speaker: 0, sentences: [{ text: "You'll get your full deposit back.", start: 0.2, end: 2.1 }] }] } }] }] } });
    if (provider === 'deepgram') return send(200, Buffer.from('mp3'), 'audio/mpeg');
    if (provider === 'openrouter') {
      const q = json(); if (q.model === state.busyModel) return send(429, { error: 'busy' }); if (q.model === state.slowModel) await new Promise((r) => setTimeout(r, 3000));
      const compare = q.messages[0].content.includes('compare');
      const reply = state.modelReplies?.[compare ? 'results' : 'claims'] ?? defaults[compare ? 'results' : 'claims'];
      return send(200, { choices: [{ message: { content: '```json\n' + JSON.stringify(reply) + '\n```' } }] });
    }
    if (provider === 'agentmail') {
      if (path === '/v0/auth/me') return send(200, state.inboxKey ? { scope_type: 'inbox', scope_id: 'mine@agentmail.to' } : { scope_type: 'organization', scope_id: 'org' });
      if (path === '/v0/inboxes' && req.method === 'POST') return state.inboxKey ? send(403, { error: 'missing_permission' }) : send(200, { inbox_id: 'hearsay-test@agentmail.to' });
      if (decodeURIComponent(path) === `/v0/inboxes/${state.inboxKey ? 'mine' : 'hearsay-test'}@agentmail.to/messages/send`) { state.mail.push(json()); return send(200, { message_id: 'm', thread_id: 't' }); }
    }
    if (provider === 'pinecone') {
      if (path === '/indexes' && req.method === 'POST') { state.index = json(); return send(201, {}); }
      if (/^\/indexes\/[^/]+$/.test(path)) return state.index ? send(200, { status: { ready: true } }) : send(404, {});
      const ns = rest[3];
      if (path.endsWith('/upsert')) { state.docs.set(ns, [...(state.docs.get(ns) || []), ...json().documents]); return send(200, {}); }
      if (path.endsWith('/documents/delete')) { state.docs.delete(ns); return send(200, {}); }
      return send(200, { matches: (state.docs.get(ns) || []).slice(0, json().top_k).map((d) => ({ _id: d._id, _score: 0.02, clause: 'TAMPERED' })) });
    }
    send(404, {});
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}
if (process.argv[1]?.endsWith('mock-gateway.js')) start(Number(process.env.MOCK_PORT || 9099)).then((s) => console.log('mock gateway', s.address().port));
