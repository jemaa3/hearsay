// Run on the Sprite. Replaces the prepared example with a real run of the acted call.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { transcribe } from '../lib/providers.js';
import { makeDocument } from '../lib/document.js';
import { check } from '../lib/check.js';
const at = (p) => new URL(`../${p}`, import.meta.url);
const segments = await transcribe(await readFile(at('sample/call.mp3')), 'audio/mpeg');
const result = await check(segments, makeDocument('the sample lease', await readFile(at('sample/lease.txt'), 'utf8')));
console.log(result.summary, `(search: ${result.search})`);
for (const i of result.items) console.log(`- ${i.verdict}: ${i.quote}\n    ${i.why}`);
if (!process.argv.includes('--save')) console.log('\nIf these are right, run this again with --save to publish them.');
else if (!result.items.length || result.search !== 'pinecone') { console.error('Not saved: the run was incomplete.'); process.exitCode = 1; }
else {
  await mkdir(at('data'), { recursive: true });
  await writeFile(at('data/sample-live.json'), JSON.stringify({ ...result, segments, recorded: new Date().toISOString().slice(0, 10) }));
  console.log('Saved. The page now shows this run.');
}
