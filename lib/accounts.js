// Email and password accounts, kept in one file on the Sprite's own disk.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { randomBytes, randomInt, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { join } from 'node:path';

const COST = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const DAYS_30 = 30 * 86_400_000;
const MAX_ACCOUNTS = 1000;
const CODE_LIFE = 20 * 60_000;
const CODE_TRIES = 5;
const MAX_PENDING = 2000;
const hashPassword = async (password, salt) => (await promisify(scrypt)(password.normalize('NFKC'), Buffer.from(salt, 'hex'), 32, COST)).toString('hex');
const digest = (token) => createHash('sha256').update(token).digest('hex');

export class AccountError extends Error { constructor(status, message) { super(message); this.status = status; } }

export const cleanEmail = (v) => String(v ?? '').trim().toLowerCase();
export function validateEmail(email) {
  if (email.length > 254 || !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(email)) throw new AccountError(400, 'Enter a full email address, like name@example.com.');
}
export function validatePassword(email, password) {
  if (typeof password !== 'string' || password.length < 8) throw new AccountError(400, 'Use a password with at least 8 characters.');
  if (password.length > 200) throw new AccountError(400, 'That password is too long. Use 200 characters or fewer.');
  if (password.toLowerCase() === email) throw new AccountError(400, "Don't use your email address as your password.");
}

export async function openAccounts(dir) {
  const file = join(dir, 'accounts.json');
  // Only a missing file means "no accounts yet". A damaged one stops the app, so it is never overwritten.
  const saved = JSON.parse(await readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return '{"users":[],"sessions":[],"pending":[]}'; throw e; }));
  const known = saved.users.filter((u) => u.verified); // only a confirmed email makes an account
  const users = new Map(known.map((u) => [u.email, u]));
  const byId = new Map(known.map((u) => [u.id, u]));
  // Sign-ups and resets waiting for their emailed code. Kept on disk because the Sprite may sleep while someone checks their inbox.
  const pending = new Map((saved.pending || []).map((p) => [p.ticket, p]));
  const sessions = new Map(saved.sessions.filter((s) => s.until > Date.now()).map((s) => [s.token, s]));

  let queue = Promise.resolve();
  const save = () => (queue = queue.catch(() => {}).then(async () => {
    // Moved into place whole, so a restart can't leave half a file.
    await writeFile(`${file}.new`, JSON.stringify({ users: [...users.values()], sessions: [...sessions.values()], pending: [...pending.values()] }), { mode: 0o600 });
    await rename(`${file}.new`, file);
  }));

  async function startSession(user) {
    const token = randomBytes(32).toString('hex');
    for (const [k, s] of sessions) if (s.until < Date.now()) sessions.delete(k);
    sessions.set(digest(token), { token: digest(token), user: user.id, until: Date.now() + DAYS_30 }); // only a fingerprint is stored
    await save();
    return { token, user };
  }

  // The code only works with the ticket held by the browser that asked for it. So nobody can sign up with
  // someone else's email and wait for them to confirm it.
  async function open(entry) {
    for (const [k, p] of pending) if (p.until < Date.now()) pending.delete(k);
    if (pending.size >= MAX_PENDING) throw new AccountError(503, 'Too many people are signing up right now. Try again soon.');
    const ticket = randomBytes(24).toString('hex');
    const p = { ...entry, ticket: digest(ticket) };
    pending.set(p.ticket, p);
    return { ticket, letter: await letterFor(p) };
  }
  // Which email to send, if any. The page says the same thing in every case, so it never reveals who has an account.
  async function letterFor(p) {
    const exists = users.has(p.email);
    const useful = p.kind === 'signup' ? !exists : exists;
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    Object.assign(p, { code: useful ? digest(p.ticket + code) : null, tries: 0, until: Date.now() + CODE_LIFE });
    await save();
    if (useful) {
      return { to: p.email, subject: `${code} is your Hearsay code`, text: `Your code is ${code}\n\nType it into Hearsay to ${p.kind === 'signup' ? 'finish creating your account' : 'choose a new password'}. It works for 20 minutes.\n\nIf you didn't ask for this, ignore this email. Never share the code with anyone.` };
    }
    return p.kind === 'signup'
      ? { to: p.email, subject: 'You already have a Hearsay account', text: "Someone, probably you, tried to sign up to Hearsay with this email. You already have an account, so sign in instead. If you've forgotten your password, choose \"Forgot password?\" on the sign-in page.\n\nIf this wasn't you, ignore this email. Nothing has changed." }
      : null;
  }
  const lookUp = (ticket) => {
    const p = typeof ticket === 'string' && pending.get(digest(ticket));
    if (!p || p.until < Date.now()) throw new AccountError(410, 'That code has expired. Start again to get a new one.');
    return p;
  };
  // Nothing here waits, so two requests at once can't use one code twice or get extra guesses.
  function redeem(ticket, kind, code) {
    const p = lookUp(ticket);
    if (p.kind !== kind) throw new AccountError(400, 'That request was not valid.');
    if (p.tries >= CODE_TRIES) throw new AccountError(429, 'Too many wrong codes. Ask for a new one.');
    p.tries++;
    const given = digest(p.ticket + String(code ?? '').replace(/\s/g, ''));
    if (!p.code || !timingSafeEqual(Buffer.from(given), Buffer.from(p.code))) {
      save().catch((e) => console.error(e));
      throw new AccountError(400, 'That code is not right. Check the newest email from Hearsay.');
    }
    pending.delete(p.ticket);
    return p;
  }

  return {
    async beginSignUp(rawEmail, password) {
      const email = cleanEmail(rawEmail);
      validateEmail(email);
      validatePassword(email, password);
      if (users.size >= MAX_ACCOUNTS) throw new AccountError(503, 'New accounts are paused for now.');
      const salt = randomBytes(16).toString('hex');
      return open({ kind: 'signup', email, salt, hash: await hashPassword(password, salt) });
    },
    async finishSignUp(ticket, code) {
      const { email, salt, hash } = redeem(ticket, 'signup', code);
      if (users.has(email)) throw new AccountError(409, 'You already have an account. Sign in instead.');
      const now = new Date().toISOString();
      const user = { id: randomBytes(12).toString('hex'), email, salt, hash, created: now, verified: now };
      users.set(email, user);
      byId.set(user.id, user);
      return startSession(user);
    },
    async beginReset(rawEmail) {
      const email = cleanEmail(rawEmail);
      validateEmail(email);
      return open({ kind: 'reset', email });
    },
    async finishReset(ticket, code, password) {
      validatePassword(lookUp(ticket).email, password); // checked first, so a weak password doesn't use up the code
      const user = users.get(redeem(ticket, 'reset', code).email);
      if (!user) throw new AccountError(410, 'That code has expired. Start again to get a new one.');
      const salt = randomBytes(16).toString('hex');
      const hash = await hashPassword(password, salt);
      Object.assign(user, { salt, hash });
      for (const [k, s] of sessions) if (s.user === user.id) sessions.delete(k); // whoever knew the old password is signed out
      for (const [k, p] of pending) if (p.email === user.email) pending.delete(k);
      return startSession(user);
    },
    emailFor: (ticket) => lookUp(ticket).email,
    newCode: (ticket) => letterFor(lookUp(ticket)),
    async signIn(rawEmail, password) {
      const user = users.get(cleanEmail(rawEmail));
      const given = typeof password === 'string' && password.length <= 200 ? password : '';
      // An unknown email does the same work, so timing doesn't reveal who has an account.
      const hash = await hashPassword(given, user?.salt || '00'.repeat(16));
      if (!user || !timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'))) throw new AccountError(401, 'That email or password is not right.');
      return startSession(user);
    },
    userFor(token) {
      const s = token && sessions.get(digest(token));
      return s && s.until > Date.now() ? byId.get(s.user) || null : null;
    },
    async signOut(token) { if (token && sessions.delete(digest(token))) await save(); },
  };
}
