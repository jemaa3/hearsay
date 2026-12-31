const $ = (id) => document.getElementById(id);
const page = location.pathname.slice(1); // signin, signup or forgot
const KEY = `hearsay-${page}`;
// Survives a refresh, because people leave this page to read their email.
let waiting = null;
try { waiting = page === 'signin' ? null : JSON.parse(sessionStorage.getItem(KEY)); } catch { /* start fresh */ }

const COPY = {
  signin: { title: 'Sign in', lead: 'Welcome back.', go: 'Sign in' },
  signup: { title: 'Create your account', lead: 'Check what you were told against your own paperwork.', go: 'Send me a code' },
  forgot: { title: 'Reset your password', lead: "Enter your email and we'll send you a code.", go: 'Send me a code' },
};
const say = (text, bad) => { $('status').textContent = text; $('status').classList.toggle('bad', !!bad); };

function draw() {
  const c = COPY[page];
  $('title').textContent = waiting ? 'Check your email' : c.title;
  document.title = `${$('title').textContent} | Hearsay`;
  $('lead').textContent = !waiting ? c.lead
    : page === 'signup' ? `We sent an email to ${waiting.email}. Enter the code from it to finish. It may be in your spam folder.`
    : `If ${waiting.email} has an account, we've sent it a code. It may be in your spam folder.`;
  $('go').textContent = !waiting ? c.go : page === 'signup' ? 'Finish signing up' : 'Change password';
  const password = page === 'signin' || (page === 'signup' ? !waiting : !!waiting);
  for (const [row, input, on] of [['emailRow', 'email', !waiting], ['codeRow', 'code', !!waiting], ['passwordRow', 'password', password]]) {
    $(row).hidden = !on;
    $(input).required = on;
  }
  $('passwordLabel').textContent = page === 'forgot' ? 'New password' : 'Password';
  $('password').autocomplete = page === 'signin' ? 'current-password' : 'new-password';
  if (page !== 'signin') $('password').minLength = 8;
  $('hint').hidden = page === 'signin';
  $('forgot').hidden = page !== 'signin';
  $('again').hidden = !waiting;
}
function wait(next) {
  waiting = next;
  try { next ? sessionStorage.setItem(KEY, JSON.stringify(next)) : sessionStorage.removeItem(KEY); } catch { /* works without it */ }
  draw();
}

const other = document.createElement('a');
other.href = page === 'signup' ? '/signin' : page === 'signin' ? '/signup' : '/signin';
other.textContent = page === 'signin' ? 'Sign up' : page === 'signup' ? 'Sign in' : 'Back to sign in';
$('swap').append({ signin: 'New here? ', signup: 'Already have an account? ', forgot: '' }[page], other);
$('reveal').onchange = (e) => { $('password').type = e.target.checked ? 'text' : 'password'; };

async function post(path, json) {
  let res;
  try { res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }); }
  catch { throw new Error('Hearsay could not be reached. Check your connection and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Try again.'), { status: res.status });
  return data;
}

$('form').onsubmit = async (e) => {
  e.preventDefault();
  const email = $('email').value.trim(), password = $('password').value, code = $('code').value;
  $('go').disabled = true;
  say('One moment…');
  try {
    if (page === 'signin') await post('/api/signin', { email, password });
    else if (!waiting) {
      const { ticket } = await post(page === 'signup' ? '/api/signup' : '/api/forgot', page === 'signup' ? { email, password } : { email });
      $('password').value = '';
      wait({ ticket, email });
      say('');
      $('code').focus();
      $('go').disabled = false;
      return;
    } else {
      await post(page === 'signup' ? '/api/verify' : '/api/reset', { ticket: waiting.ticket, code, password });
      wait(null);
    }
    return location.replace('/');
  } catch (err) {
    if (err.status === 410 || err.status === 409) wait(null); // the code can no longer be used
    say(err.message, true);
  }
  $('go').disabled = false;
};
$('resend').onclick = async () => {
  $('resend').disabled = true;
  try { await post('/api/resend', { ticket: waiting.ticket }); $('code').value = ''; say(page === 'signup' ? 'A new email is on its way. Older codes no longer work.' : 'If that address has an account, a new code is on its way.'); }
  catch (err) { if (err.status === 410) wait(null); say(err.message, true); }
  $('resend').disabled = false;
};
$('restart').onclick = () => { wait(null); say(''); $('email').focus(); };

draw();
// Someone already signed in has no need of this page.
fetch('/api/status').then((r) => r.json()).then((s) => { if (s.user) location.replace('/'); }).catch(() => {});
