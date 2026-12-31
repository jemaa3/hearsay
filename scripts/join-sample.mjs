// Writes call.wav. The app uses a smaller MP3: ffmpeg -i sample/call.wav -b:a 48k -ar 24000 -ac 1 sample/call.mp3
// Joins the parts into one WAV and writes the prepared example with exact timings.
import { readFileSync as r, writeFileSync as w, rmSync } from 'node:fs';
const dir = new URL('../sample/', import.meta.url);
const lines = JSON.parse(r(new URL('parts/lines.json', dir), 'utf8').replace(/^\uFEFF/, ''));
const RATE = 16000; const chunks = []; let at = 0; const segments = [];
lines.forEach((l, i) => {
  const wav = r(new URL(`parts/${i}.wav`, dir)); const d = wav.indexOf('data') + 8; const pcm = wav.subarray(d, d + wav.readUInt32LE(d - 4));
  const len = pcm.length / 2 / RATE;
  segments.push({ text: l.text, speaker: l.speaker, start: +at.toFixed(2), end: +(at + len).toFixed(2) });
  chunks.push(pcm, Buffer.alloc(RATE * 0.35 * 2)); at += len + 0.35;
});
const pcm = Buffer.concat(chunks); const h = Buffer.alloc(44);
h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
w(new URL('call.wav', dir), Buffer.concat([h, pcm]));
const item = (n, verdict, clauseId, clauseQuote, why, quote = segments[n].text) => ({ id: `p${n}`, quote, start: segments[n].start, end: segments[n].end, verdict, clauseId, clauseQuote, why });
w(new URL('case.json', dir), JSON.stringify({ segments, items: [
  item(1, 'matches', 'c3', 'Rent will not increase during the twelve-month term.', 'The lease sets the same rent and keeps it fixed for the year.', 'The rent is twelve hundred dollars a month, and it stays there for the whole year.'),
  item(3, 'contradicts', 'c4', 'A cleaning fee of $300 is non-refundable and will be deducted from the deposit', '$300 is always taken out, so you would not get the full deposit back.'),
  item(5, 'contradicts', 'c6', 'No animals of any kind may be kept at the property', 'The lease bans every animal, including a small dog.'),
  item(7, 'contradicts', 'c5', "sixty (60) days' written notice and paying a fee equal to one month's rent", 'You need 60 days in writing, and there is a fee.'),
  item(9, 'not_in_writing', null, null, 'The lease does not mention the bedroom window or a date to fix it.'),
] }, null, 1));
rmSync(new URL('parts/', dir), { recursive: true });
console.log('seconds', at.toFixed(1), 'bytes', pcm.length);
