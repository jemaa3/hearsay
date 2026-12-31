import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAccounts } from '../lib/accounts.js';
import { start, state } from './mock-gateway.js';

const mock = await start();
const dir = mkdtempSync(join(tmpdir(), 'hearsay-'));
Object.assign(process.env, { SPRITES_GATEWAY_ROOT: `http://127.0.0.1:${mock.address().port}`, HEARSAY_DATA: dir, PORT: '0', CHECKS_PER_MEMBER: '6', PUBLIC_CHECKS_PER_DAY: '50', MEMBER_CHECKS_PER_DAY: '50', HEARSAY_HEAD_START: '100' });
const { server } = await import('../server.js');
if (!server.listening) await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const segments = JSON.parse(readFileSync(new URL('../sample/case.json', import.meta.url))).segments;
after(() => { server.closeAllConnections(); server.close(); mock.closeAllConnections(); mock.close(); rmSync(dir, { recursive: true, force: true }); });

const api = async (path, body, opts = {}) => {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', body: raw ? body : body && JSON.stringify(body), headers: { 'content-type': raw ? 'audio/wav' : 'application/json', ...(opts.as ? { cookie: opts.as } : {}), 'x-forwarded-for': opts.ip || '1.1.1.1', ...opts.headers } });
  const type = res.headers.get('content-type');
  return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
};
const PASSWORD = 'correct horse battery';
const enter = async (path, email, password = PASSWORD, opts) => { const r = await api(path, { email, password }, opts); return { ...r, cookie: r.headers.get('set-cookie')?.split(';')[0] }; };
const lease = readFileSync(new URL('../sample/lease.txt', import.meta.url));
const settle = () => new Promise((r) => setTimeout(r, 150)); // reset emails are sent in the background
const lastMail = (to) => state.mail.filter((m) => m.to[0] === to).at(-1);
const codeFor = (to) => /\d{6}/.exec(lastMail(to).text)[0];
const not = (code) => (code === '000000' ? '000001' : '000000');
const join2 = async (email, opts) => {
  const { data } = await enter('/api/signup', email, PASSWORD, opts);
  const r = await api('/api/verify', { ticket: data.ticket, code: codeFor(email.trim().toLowerCase()) }, opts);
  return { ...r, cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const ada = (await join2(' Ada@Example.com ')).cookie;
const sampleId = (await api('/api/status')).data.sampleId;

test('full flow on the sample lease', async () => {
  const t = await api('/api/transcribe', Buffer.from('RIFF'));
  assert.equal(t.data.segments[0].end, 2.1);
  const r = await api('/api/check', { segments, documentId: sampleId });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.items.map((i) => i.verdict), ['matches', 'contradicts', 'not_in_writing']); // the invented quote is gone
  assert.equal(r.data.search, 'pinecone');
  assert.match(r.data.onlyWritten.text, /whole agreement/);
  assert.ok(!JSON.stringify(r.data).includes('TAMPERED'));
  assert.match(r.data.draft, /full deposit back/);
  assert.equal((await api('/api/speak', { id: r.data.id })).data.toString(), 'mp3');
});
test('the example travels inside the home page', async () => {
  const sample = (await api('/api/sample')).data;
  for (const path of ['/', '/index.html']) {
    const html = await (await fetch(base + path)).text();
    assert.deepEqual(JSON.parse(/id="sample">(.*?)<\/script>/s.exec(html)[1]), sample);
  }
});
test('typed text works even when line numbers are off', async () => {
  const typed = segments.flatMap((s) => s.text.split(/(?<=[.?])\s+/)).map((text) => ({ text, speaker: 0 }));
  const r = await api('/api/check', { segments: typed, documentId: sampleId });
  assert.deepEqual(r.data.items.map((i) => i.verdict), ['matches', 'contradicts', 'not_in_writing']);
});
test('search uses both keyword and meaning, on the new API version', () => {
  const s = state.calls.find((c) => c.path.endsWith('/documents/search'));
  const q = JSON.parse(s.body); assert.deepEqual(q.score_by.map((x) => x.type), ['text', 'embed']); assert.equal(q.fusion.type, 'rrf');
  assert.equal(s.headers['x-pinecone-api-version'], '2026-10');
});
test('no request carries a credential', () => {
  for (const c of state.calls) for (const h of ['authorization', 'api-key', 'x-api-key']) assert.equal(c.headers[h], undefined);
});
test('sign up, sign in and sign out', async () => {
  assert.equal((await api('/api/status', undefined, { as: ada })).data.user, 'ada@example.com');
  assert.equal((await api('/api/status')).data.user, null);
  const again = await enter('/api/signin', 'ada@example.com');
  assert.equal(again.status, 200);
  assert.match(again.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  await api('/api/signout', {}, { as: again.cookie });
  assert.equal((await api('/api/status', undefined, { as: again.cookie })).data.user, null, 'the old cookie is dead');
  assert.equal((await api('/api/status', undefined, { as: ada })).data.user, 'ada@example.com', 'other devices stay signed in');
});
test('bad sign-ups and sign-ins are refused', async () => {
  for (const [e, p] of [['', PASSWORD], ['nope', PASSWORD], ['a@b', PASSWORD], ['<b>@x.com', PASSWORD], ['c@example.com', 'short'], ['c@example.com', ''], ['c@example.com', null], ['c@example.com', { a: 1 }], ['c@example.com', 'x'.repeat(201)], ['c@example.com', 'c@example.com'], [{ a: 1 }, PASSWORD]]) {
    assert.equal((await enter('/api/signup', e, p, { ip: String(Math.random()) })).status, 400, JSON.stringify([e, p]));
  }
  const wrong = await enter('/api/signin', 'ada@example.com', 'wrong password');
  const unknown = await enter('/api/signin', 'nobody@example.com', 'wrong password');
  assert.deepEqual([wrong.status, wrong.data], [unknown.status, unknown.data], 'the same answer either way');
  for (const p of ['', null, undefined, ['x'], 'x'.repeat(5000)]) assert.equal((await enter('/api/signin', 'ada@example.com', p ?? null)).status, 401);
  for (const c of ['hearsay=', 'hearsay=' + '0'.repeat(64), 'hearsay=__proto__']) assert.equal((await api('/api/paperwork', undefined, { as: c })).status, 401);
});
test('guessing one password is slowed down, even from many addresses', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await enter('/api/signin', 'target@example.com', 'guess ' + i, { ip: '5.5.5.' + i });
  assert.equal(last.status, 429);
});
test('nothing exists until the email is confirmed', async () => {
  const s = await enter('/api/signup', 'new@example.com', PASSWORD, { ip: '2.2.2.1' });
  assert.equal(s.cookie, undefined);
  assert.deepEqual(Object.keys(s.data), ['ticket'], 'the code is only in the email');
  assert.equal((await enter('/api/signin', 'new@example.com')).status, 401);
  const code = codeFor('new@example.com');
  for (const bad of [not(code), '', null, code.slice(1)]) assert.equal((await api('/api/verify', { ticket: s.data.ticket, code: bad })).status, 400);
  assert.equal((await api('/api/verify', { ticket: s.data.ticket, code: ` ${code.slice(0, 3)} ${code.slice(3)} ` })).status, 200, 'spaces are fine');
  assert.equal((await api('/api/verify', { ticket: s.data.ticket, code })).status, 410, 'a code works once');
  assert.equal((await enter('/api/signin', 'new@example.com')).status, 200);
});
test("signing up with someone else's email gets you nothing", async () => {
  const thief = await enter('/api/signup', 'victim@example.com', 'thief password', { ip: '2.2.2.2' });
  const victim = await enter('/api/signup', 'victim@example.com', PASSWORD, { ip: '2.2.2.3' });
  const code = codeFor('victim@example.com');
  assert.equal((await api('/api/verify', { ticket: thief.data.ticket, code })).status, 400, 'the code is tied to the browser that asked');
  assert.equal((await api('/api/verify', { ticket: victim.data.ticket, code })).status, 200);
  assert.equal((await enter('/api/signin', 'victim@example.com', 'thief password')).status, 401);
});
test('five wrong codes and that code is dead, until a new one is sent', async () => {
  const s = await enter('/api/signup', 'fumble@example.com', PASSWORD, { ip: '2.2.2.4' });
  const old = codeFor('fumble@example.com');
  const tries = await Promise.all(Array.from({ length: 8 }, () => api('/api/verify', { ticket: s.data.ticket, code: not(old) })));
  assert.equal(tries.filter((r) => r.status === 400).length, 5);
  assert.equal((await api('/api/verify', { ticket: s.data.ticket, code: old })).status, 429, 'even the right one');
  assert.equal((await api('/api/resend', { ticket: s.data.ticket })).status, 200);
  await settle();
  const fresh = codeFor('fumble@example.com');
  if (fresh !== old) assert.equal((await api('/api/verify', { ticket: s.data.ticket, code: old })).status, 400, 'the old code stays dead');
  assert.equal((await api('/api/verify', { ticket: s.data.ticket, code: fresh })).status, 200);
});
test('the pages never reveal who has an account', async () => {
  const before = state.mail.length;
  const taken = await enter('/api/signup', 'ADA@example.com', 'another password', { ip: '2.2.2.5' });
  assert.deepEqual([taken.status, Object.keys(taken.data)], [200, ['ticket']]);
  assert.match(lastMail('ada@example.com').subject, /already have/);
  assert.equal((await api('/api/verify', { ticket: taken.data.ticket, code: '000000' })).status, 400);
  const real = await api('/api/forgot', { email: 'ada@example.com' }, { ip: '2.2.2.5' });
  const fake = await api('/api/forgot', { email: 'ghost@example.com' }, { ip: '2.2.2.5' });
  assert.deepEqual([real.status, Object.keys(real.data)], [fake.status, Object.keys(fake.data)]);
  await settle();
  assert.equal(state.mail.length, before + 2);
  assert.equal(lastMail('ghost@example.com'), undefined);
  const guess = (r) => api('/api/reset', { ticket: r.data.ticket, code: 'nope', password: 'a new password' });
  const [a, b] = [await guess(real), await guess(fake)];
  assert.deepEqual([a.status, a.data], [b.status, b.data]);
  assert.equal((await enter('/api/signin', 'ada@example.com')).status, 200, 'the password has not changed');
});
test('a password reset works once and signs out everyone else', async () => {
  const old = await join2('dee@example.com', { ip: '2.2.2.6' });
  const f = await api('/api/forgot', { email: 'Dee@example.com' }, { ip: '2.2.2.6' });
  await settle();
  const code = codeFor('dee@example.com');
  assert.equal((await api('/api/reset', { ticket: f.data.ticket, code, password: 'short' })).status, 400);
  assert.equal((await api('/api/verify', { ticket: f.data.ticket, code })).status, 400, 'a reset code cannot confirm a sign-up');
  const both = await Promise.all(['first new password', 'second new password'].map((password) => api('/api/reset', { ticket: f.data.ticket, code, password })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 410]);
  assert.equal((await api('/api/status', undefined, { as: old.cookie })).data.user, null);
  assert.equal((await enter('/api/signin', 'dee@example.com')).status, 401);
  assert.equal((await enter('/api/signin', 'dee@example.com', both[0].status === 200 ? 'first new password' : 'second new password')).status, 200);
});
test('codes are limited per address, and stop cleanly when email is off or failing', async () => {
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await api('/api/forgot', { email: 'spam@example.com' }, { ip: '3.3.3.' + i })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429]);
  state.down.add('agentmail');
  assert.equal((await enter('/api/signup', 'late@example.com', PASSWORD, { ip: '2.2.2.7' })).status, 502);
  state.down.delete('agentmail');
  const { connectors } = await import('../lib/gateway.js');
  state.down.add('agentmail:gone'); await connectors(true);
  const off = await enter('/api/signup', 'late@example.com', PASSWORD, { ip: '2.2.2.7' });
  state.down.delete('agentmail:gone'); await connectors(true);
  assert.equal(off.status, 503);
  assert.match(off.data.error, /example/);
});
test('a key limited to one inbox sends from that inbox', async () => {
  state.inboxKey = true;
  const { sendMail } = await import('../lib/mail.js?inbox-key');
  await sendMail({ to: 'x@example.com', subject: 's', text: 't' });
  state.inboxKey = false;
  assert.equal(lastMail('x@example.com').subject, 's');
});
test('codes survive a restart, run out, and unconfirmed accounts are not loaded', async () => {
  const d = mkdtempSync(join(tmpdir(), 'hearsay-pending-'));
  const { ticket, letter } = await (await openAccounts(d)).beginSignUp('kay@example.com', PASSWORD);
  const code = letter.subject.slice(0, 6);
  const raw = readFileSync(join(d, 'accounts.json'), 'utf8');
  assert.ok(!raw.includes(ticket) && !raw.includes(`"${code}"`));
  const stale = JSON.parse(raw); stale.pending[0].until = Date.now() - 1; stale.users.push({ id: 'x', email: 'old@example.com', salt: '00', hash: '00' });
  assert.equal((await (await openAccounts(d)).finishSignUp(ticket, code)).user.email, 'kay@example.com');
  writeFileSync(join(d, 'accounts.json'), JSON.stringify(stale));
  const later = await openAccounts(d);
  await assert.rejects(later.finishSignUp(ticket, code), { status: 410 });
  await assert.rejects(later.signIn('old@example.com', ''), { status: 401 });
  rmSync(d, { recursive: true });
});
test('passwords and session tokens are never stored as they are, and accounts survive a restart', async () => {
  const raw = readFileSync(join(dir, 'accounts.json'), 'utf8');
  assert.ok(!raw.includes(PASSWORD) && !raw.includes(ada.split('=')[1]));
  const reopened = await openAccounts(dir);
  assert.equal(reopened.userFor(ada.split('=')[1]).email, 'ada@example.com');
  assert.equal((await reopened.signIn('ada@example.com', PASSWORD)).user.email, 'ada@example.com');
});
test('a damaged accounts file stops the app and is left alone', async () => {
  const d = mkdtempSync(join(tmpdir(), 'hearsay-bad-'));
  writeFileSync(join(d, 'accounts.json'), '{"users":[');
  await assert.rejects(openAccounts(d));
  assert.equal(readFileSync(join(d, 'accounts.json'), 'utf8'), '{"users":[');
  rmSync(d, { recursive: true });
});
test('visitors cannot reach any paperwork', async () => {
  for (const [p, b] of [['/api/paperwork'], ['/api/paperwork/remove', { id: '1' }], ['/api/paperwork?name=a.txt', { a: 1 }], ['/api/check', { segments, documentId: 'a'.repeat(24) }]]) assert.equal((await api(p, b)).status, 401, p);
});
test('each account sees and uses only its own paperwork', async () => {
  const bob = (await join2('bob@example.com', { ip: '8.8.8.8' })).cookie;
  const up = await api('/api/paperwork?name=my%20lease.txt', lease, { as: ada });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const same = await api('/api/paperwork?name=my%20lease.txt', lease, { as: bob });
  assert.notEqual(up.data.id, same.data.id);
  await api('/api/paperwork/remove', { id: same.data.id }, { as: bob });
  assert.deepEqual((await api('/api/paperwork', undefined, { as: ada })).data.files, [{ id: up.data.id, name: 'my lease.txt' }]);
  assert.deepEqual((await api('/api/paperwork', undefined, { as: bob })).data.files, []);
  assert.equal((await api('/api/check', { segments, documentId: up.data.id }, { as: bob })).status, 404);
  assert.equal((await api('/api/paperwork/remove', { id: up.data.id }, { as: bob })).status, 404);
  for (const id of ['../accounts', '..', '', null]) assert.equal((await api('/api/check', { segments, documentId: id }, { as: ada })).status, 404);
  const r = await api('/api/check', { segments, documentId: up.data.id }, { as: ada });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await api('/api/speak', { id: r.data.id }, { as: bob })).status, 404);
  assert.equal((await api('/api/speak', { id: r.data.id }, { as: ada })).status, 200);
  assert.ok(state.docs.has(up.data.id));
  assert.equal((await api('/api/paperwork/remove', { id: up.data.id }, { as: ada })).status, 200);
  assert.ok(!state.docs.has(up.data.id), 'the search copy is gone too');
  assert.deepEqual(readdirSync(join(dir, 'paperwork')).flatMap((u) => readdirSync(join(dir, 'paperwork', u))), []);
});
test('signed-in people have a daily limit too', async () => {
  const cy = (await join2('cy@example.com', { ip: '6.6.6.6' })).cookie;
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await api('/api/transcribe', Buffer.from('x'), { as: cy })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429]);
});
test('falls back to keyword search and says so when Pinecone is down', async () => {
  state.down.add('pinecone');
  const up = await api('/api/paperwork?name=other.txt', Buffer.from('1. RENT. Rent is $1,200 per month.\n2. DEPOSIT. A deposit is due.\n3. TERM. One year term.'), { as: ada });
  const r = await api('/api/check', { segments, documentId: up.data.id }, { as: ada });
  state.down.delete('pinecone');
  assert.equal(r.data.search, 'keywords');
});
test('a busy model hands over to the next one', async () => {
  state.busyModel = 'prime-intellect/intellect-4:free';
  const r = await api('/api/check', { segments, documentId: sampleId }, { as: ada });
  state.busyModel = null;
  assert.equal(r.data.items.length, 3);
});
test('a slow model does not hold up the answer', async () => {
  state.slowModel = 'prime-intellect/intellect-4:free';
  const t0 = Date.now();
  const r = await api('/api/check', { segments, documentId: sampleId }, { as: ada });
  state.slowModel = null;
  assert.equal(r.data.items.length, 3);
  assert.ok(Date.now() - t0 < 2500);
});
test('a short document is shown whole, so a clause search missed can still be used', async () => {
  const r = await api('/api/check', { segments, documentId: sampleId }, { as: ada });
  assert.equal(r.status, 200);
  const sent = JSON.parse(JSON.parse(state.calls.filter((c) => c.provider === 'openrouter').at(-1).body).messages[1].content);
  assert.ok(sent.clauses.some((c) => /No animals/.test(c.text)));
  assert.equal(sent.clauses.length, 10);
});
test('limits, cross-site posts and paths', async () => {
  for (let i = 0; i < 4; i++) await api('/api/transcribe', Buffer.from('x'), { ip: '9.9.9.9' });
  assert.equal((await api('/api/transcribe', Buffer.from('x'), { ip: '9.9.9.9' })).status, 429);
  assert.equal((await api('/api/signin', { email: 'ada@example.com', password: PASSWORD }, { headers: { origin: 'https://evil.example' } })).status, 403);
  for (const p of ['/..%2fserver.js', '/%2e%2e%2fdata/accounts.json', '/data/accounts.json', '/..%5cserver.js']) assert.equal((await api(p)).status, 404, p);
});
