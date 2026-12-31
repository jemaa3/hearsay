import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

export async function extractText(name, bytes) {
  if (/\.(txt|md)$/i.test(name)) return bytes.toString('utf8');
  if (!/\.pdf$/i.test(name)) throw new Error('Use a PDF, TXT or MD file.');
  const text = await new Promise((resolve, reject) => {
    const p = spawn('pdftotext', ['-layout', '-enc', 'UTF-8', '-', '-']);
    const out = [];
    const timer = setTimeout(() => p.kill(), 20_000);
    p.stdout.on('data', (d) => out.push(d));
    p.on('error', () => reject(new Error('PDF reading is not installed on this machine.')));
    p.on('close', (code) => {
      clearTimeout(timer);
      code === 0 ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Error('That PDF could not be read.'));
    });
    p.stdin.on('error', () => {});
    p.stdin.end(bytes);
  });
  if (text.replace(/\s/g, '').length < 40) throw new Error('That PDF has no readable text. It may be a scan.');
  return text;
}

const HEADING = /^\s*(?:(?:section|clause|article)\s+)?\d+(?:\.\d+)*[.)]?\s+\S/i;

// One clause per numbered section, or per paragraph when nothing is numbered.
export function splitClauses(text) {
  const lines = text.replace(/\r/g, '').replace(/\f/g, '\n').split('\n');
  const numbered = lines.filter((l) => HEADING.test(l)).length >= 3;
  const blocks = [];
  let cur = [];
  const flush = () => {
    const t = cur.join(' ').replace(/\s+/g, ' ').trim();
    if (t) blocks.push(t);
    cur = [];
  };
  for (const line of lines) {
    if (numbered ? HEADING.test(line) : !line.trim()) flush();
    cur.push(line);
  }
  flush();
  const out = [];
  for (const b of blocks) {
    let rest = b;
    while (rest.length > 1200) {
      const dot = rest.lastIndexOf('. ', 1200);
      const at = dot > 300 ? dot + 1 : 1200;
      out.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest.length > 15) out.push(rest);
  }
  return out.slice(0, 400).map((t, i) => ({ id: `c${i + 1}`, text: t }));
}

export function makeDocument(name, text) {
  const hash = createHash('sha256').update(`${name}\0${text}`).digest('hex').slice(0, 24);
  return { id: hash, name, clauses: splitClauses(text) };
}
