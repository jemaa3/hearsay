import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as P from './lib/providers.js';
import { find, GatewayError } from './lib/gateway.js';
import { extractText, makeDocument } from './lib/document.js';
import { check, finish } from './lib/check.js';
import { openAccounts, AccountError, cleanEmail, validateEmail, validatePassword } from './lib/accounts.js';
import { sendMail } from './lib/mail.js';
import { openPaperwork, MAX_FILES } from './lib/paperwork.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DATA = process.env.HEARSAY_DATA || join(HERE, 'data');
const PORT = Number(process.env.PORT || 8080);
// Daily limits protect the provider credits. Signed-in people have their own pool, so visitors can't use it up.
const DAILY = Number(process.env.PUBLIC_CHECKS_PER_DAY || 10);
const PER_VISITOR = 4;
const MEMBERS_DAILY = Number(process.env.MEMBER_CHECKS_PER_DAY || 15);
const PER_MEMBER = Number(process.env.CHECKS_PER_MEMBER || 10);
const MAIL_DAILY = Number(process.env.EMAILS_PER_DAY || 90); // AgentMail's free plan allows 100
const MB = 1024 * 1024;

await mkdir(DATA, { recursive: true });
const accounts = await openAccounts(DATA);
const paperwork = openPaperwork(DATA);

const sampleLease = makeDocument('the sample lease', await readFile(join(HERE, 'sample/lease.txt'), 'utf8'));
const cases = new Map();

const tokenOf = (req) => /(?:^|;\s*)hearsay=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
const userOf = (req) => accounts.userFor(tokenOf(req));
function cookie(req, token, maxAge) {
  const secure = /https/.test(req.headers['x-forwarded-proto'] || '') ? '; Secure' : '';
  return { 'set-cookie': `hearsay=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}` };
}

const counts = new Map();
function take(key, max, windowMs = 86_400_000) {
  const now = Date.now();
  if (counts.size > 5000) for (const [k, v] of counts) if (v.until < now) counts.delete(k);
  let c = counts.get(key);
  if (!c || c.until < now) counts.set(key, (c = { n: 0, until: now + windowMs }));
  return ++c.n <= max;
}
const visitor = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim();

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
function allow(req, kind) {
  const user = userOf(req);
  if (user) {
    if (!take(`${kind}:${user.id}`, PER_MEMBER)) throw new HttpError(429, 'You have used today\'s tries. Come back tomorrow.');
    if (!take(`${kind}:members`, MEMBERS_DAILY)) throw new HttpError(429, 'Everyone\'s tries for today are used up. Come back tomorrow.');
    return;
  }
  if (!take(`${kind}:${visitor(req)}`, PER_VISITOR)) throw new HttpError(429, 'You have used today\'s free tries. Sign in for more.');
  if (!take(`${kind}:all`, DAILY)) throw new HttpError(429, 'Today\'s public tries are used up. Sign in for more.');
}
function member(req) {
  const user = userOf(req);
  if (!user) throw new HttpError(401, 'Sign in first.');
  return user;
}

// Counted the same way whether or not the address has an account.
async function allowMail(req, rawEmail) {
  if (!await find('agentmail')) throw new HttpError(503, 'New accounts and password resets are paused because email is not set up yet. You can still try the example.');
  if (!take(`mail:${visitor(req)}`, 15, 3_600_000) || !take(`mail:${cleanEmail(rawEmail).slice(0, 254)}`, 5, 3_600_000)) throw new HttpError(429, 'Too many codes were asked for. Try again in an hour.');
  if (!take('mail:all', MAIL_DAILY)) throw new HttpError(429, 'Hearsay has sent all the email it can today. Try again tomorrow.');
}

async function read(req, max) {
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > max) throw new HttpError(413, `That file is too big. The limit is ${Math.floor(max / MB)} MB.`);
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}
async function readJson(req) {
  try { return JSON.parse((await read(req, MB)).toString('utf8')); }
  catch (e) { throw e.status ? e : new HttpError(400, 'That request was not valid.'); }
}

function cleanSegments(input) {
  if (!Array.isArray(input) || !input.length) throw new HttpError(400, 'Add what you were told first.');
  const segs = input.slice(0, 300).map((s) => ({
    text: String(s?.text || '').slice(0, 1000),
    start: Number.isFinite(s?.start) ? s.start : null,
    end: Number.isFinite(s?.end) ? s.end : null,
    speaker: Number.isInteger(s?.speaker) ? s.speaker : 0,
  })).filter((s) => s.text.trim());
  if (!segs.length) throw new HttpError(400, 'Add what you were told first.');
  if (segs.reduce((n, s) => n + s.text.length, 0) > 30_000) throw new HttpError(413, 'That conversation is too long to check in one go.');
  return segs;
}

async function sampleCase() {
  const live = await readFile(join(DATA, 'sample-live.json'), 'utf8').catch(() => null);
  const s = JSON.parse(live || await readFile(join(HERE, 'sample/case.json'), 'utf8'));
  if (live) return s;
  const items = s.items.map((i) => ({ ...i, clause: sampleLease.clauses.find((c) => c.id === i.clauseId) || null }));
  return { ...finish(items, sampleLease, 'prepared'), segments: s.segments, recorded: null };
}
// The example travels inside the page, so it shows without waiting for another request.
async function withSample(html) {
  const s = await sampleCase().catch((e) => { console.error('sample:', e.message); return null; });
  const json = JSON.stringify(s).replace(/</g, '\\u003c');
  return html.toString('utf8').replace('id="sample">null<', () => `id="sample">${json}<`);
}

const routes = {
  'GET /api/status': async (req) => {
    const [deepgram, pinecone, model, email] = await Promise.all([find('deepgram'), find('pinecone'), P.hasModel(), find('agentmail')]);
    return { user: userOf(req)?.email || null, sampleId: sampleLease.id, connectors: { deepgram: !!deepgram, pinecone: !!pinecone, model, email: !!email } };
  },
  'GET /api/sample': sampleCase,
  'POST /api/signup': async (req) => {
    const { email, password } = await readJson(req);
    validateEmail(cleanEmail(email)); // a typo shouldn't use up someone's codes
    validatePassword(cleanEmail(email), password);
    await allowMail(req, email);
    const { ticket, letter } = await accounts.beginSignUp(email, password);
    await sendMail(letter);
    return { ticket };
  },
  'POST /api/verify': async (req) => {
    const { ticket, code } = await readJson(req);
    const { token, user } = await accounts.finishSignUp(ticket, code);
    return { headers: cookie(req, token, 2_592_000), json: { user: user.email } };
  },
  'POST /api/forgot': async (req) => {
    const { email } = await readJson(req);
    validateEmail(cleanEmail(email));
    await allowMail(req, email);
    const { ticket, letter } = await accounts.beginReset(email);
    // Not waited for: a slower answer would show that the address has an account.
    if (letter) sendMail(letter).catch((e) => console.error('reset email:', e.message, e.detail || ''));
    return { ticket };
  },
  'POST /api/reset': async (req) => {
    const { ticket, code, password } = await readJson(req);
    const { token, user } = await accounts.finishReset(ticket, code, password);
    return { headers: cookie(req, token, 2_592_000), json: { user: user.email } };
  },
  'POST /api/resend': async (req) => {
    const { ticket } = await readJson(req);
    await allowMail(req, accounts.emailFor(ticket));
    const letter = await accounts.newCode(ticket);
    if (letter) sendMail(letter).catch((e) => console.error('resend email:', e.message, e.detail || ''));
    return { sent: true };
  },
  'POST /api/signin': async (req) => {
    const { email, password } = await readJson(req);
    // Counted per email as well, so guessing one person's password is slow from any number of addresses.
    if (!take(`signin:${visitor(req)}`, 30, 600_000) || !take(`signin:${cleanEmail(email).slice(0, 254)}`, 10, 600_000)) throw new HttpError(429, 'Too many tries. Wait ten minutes.');
    const { token, user } = await accounts.signIn(email, password);
    return { headers: cookie(req, token, 2_592_000), json: { user: user.email } };
  },
  'POST /api/signout': async (req) => {
    await accounts.signOut(tokenOf(req));
    return { headers: cookie(req, '', 0), json: { user: null } };
  },
  'POST /api/transcribe': async (req) => {
    allow(req, 'transcribe');
    const type = String(req.headers['content-type'] || '');
    if (!/^(audio|video)\//.test(type)) throw new HttpError(415, 'Use an audio recording.');
    const segments = await P.transcribe(await read(req, userOf(req) ? 30 * MB : 3 * MB), type);
    if (!segments.length) throw new HttpError(422, 'No speech was heard in that recording.');
    return { segments };
  },
  'POST /api/check': async (req) => {
    const body = await readJson(req);
    const segments = cleanSegments(body.segments);
    const doc = body.documentId === sampleLease.id ? sampleLease : await paperwork.get(member(req), String(body.documentId || ''));
    if (!doc) throw new HttpError(404, 'Choose the paperwork again.');
    allow(req, 'check');
    const result = await check(segments, doc);
    const id = randomBytes(9).toString('hex');
    cases.set(id, { result, segments, user: userOf(req)?.id || null });
    if (cases.size > 200) cases.delete(cases.keys().next().value);
    return { id, ...result };
  },
  'POST /api/speak': async (req) => {
    const c = cases.get((await readJson(req)).id);
    if (!c) throw new HttpError(404, 'Run the check again first.');
    if (c.user && userOf(req)?.id !== c.user) throw new HttpError(404, 'Run the check again first.');
    c.audio ??= P.speak(c.result.spoken).catch((e) => { c.audio = null; throw e; }); // only our own report is ever spoken
    return { headers: { 'content-type': 'audio/mpeg' }, raw: await c.audio };
  },
  'GET /api/paperwork': async (req) => ({ files: await paperwork.list(member(req)) }),
  'POST /api/paperwork': async (req, url) => {
    const user = member(req);
    if (!take(`upload:${user.id}`, 40)) throw new HttpError(429, 'You have added a lot today. Come back tomorrow.');
    if ((await paperwork.list(user)).length >= MAX_FILES) throw new HttpError(409, `You can keep ${MAX_FILES} files. Remove one first.`);
    const name = String(url.searchParams.get('name') || '').replace(/[\\/\x00-\x1f]/g, '').slice(-120);
    const bytes = await read(req, 15 * MB);
    let text;
    try { text = await extractText(name, bytes); } catch (e) { throw new HttpError(422, e.message); }
    const doc = makeDocument(name, text);
    if (!doc.clauses.length) throw new HttpError(422, 'That file has no readable text.');
    const { id } = await paperwork.add(user, doc);
    return { id, name };
  },
  'POST /api/paperwork/remove': async (req) => {
    const user = member(req);
    const doc = await paperwork.get(user, String((await readJson(req)).id || ''));
    if (!doc) throw new HttpError(404, 'That file is already gone.');
    if (await find('pinecone')) await P.forgetDocument(doc.id); // the search copy goes first, so a failure can be tried again
    await paperwork.remove(user, doc.id);
    return { files: await paperwork.list(user) };
  },
};

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8' };
const ASSETS = { '/signin': 'public/account.html', '/signup': 'public/account.html', '/forgot': 'public/account.html', '/sample/lease.txt': 'sample/lease.txt', '/sample/call.mp3': 'sample/call.mp3' };
const SECURITY = {
  'content-security-policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; media-src 'self' blob:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'permissions-policy': 'microphone=(self), camera=(), geolocation=()',
};

async function serveFile(path, res) {
  const rel = ASSETS[path] || join('public', normalize(path === '/' ? '/index.html' : path));
  if (!ASSETS[path] && !rel.startsWith('public')) throw new HttpError(404, 'Not found');
  const data = await readFile(join(HERE, rel)).catch(() => { throw new HttpError(404, 'Not found'); });
  res.writeHead(200, { ...SECURITY, 'content-type': TYPES[extname(rel)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  res.end(rel === join('public', 'index.html') ? await withSample(data) : data);
}

const NAMES = { deepgram: 'Deepgram', pinecone: 'Pinecone', openrouter: 'The language model', agentmail: 'The email service' };
export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) {
      if (req.method !== 'GET' || url.pathname.startsWith('/api/')) throw new HttpError(404, 'Not found');
      return await serveFile(decodeURIComponent(url.pathname), res);
    }
    // Browsers send Origin on cross-site posts. Only this page may use the API.
    if (req.method === 'POST' && req.headers.origin && new URL(req.headers.origin).host !== (req.headers['x-forwarded-host'] || req.headers.host)) throw new HttpError(403, 'Not allowed');
    const out = await route(req, url);
    const raw = out?.raw;
    res.writeHead(200, { ...SECURITY, 'content-type': 'application/json', 'cache-control': 'no-store', ...(out?.headers || {}) });
    res.end(raw ?? JSON.stringify(out?.headers ? out.json : out));
  } catch (err) {
    let status = err.status || 500;
    let message = err.message;
    if (err instanceof GatewayError) {
      console.error(err.message, err.detail);
      const who = NAMES[err.provider] || err.provider;
      status = 502;
      message = err.status === 503 && /not available/.test(err.detail) ? `${who} is not connected to this Sprite yet.`
        : err.status === 429 ? `${who} is busy or out of free requests. Try again later.` : `${who} did not answer properly. Try again.`;
    } else if (!(err instanceof HttpError || err instanceof AccountError)) { console.error(err); status = 500; message = 'Something went wrong. Try again.'; }
    if (!res.headersSent) res.writeHead(status, { ...SECURITY, 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: message }));
  }
});
server.listen(PORT, '0.0.0.0', () => console.log(`Hearsay is on port ${PORT}`));
