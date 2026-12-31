import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { facts, factConflict, decide, summarise, draftMessage } from '../lib/verdict.js';
import { splitClauses } from '../lib/document.js';

const clause = { id: 'c1', text: "3. DEPOSIT. A cleaning fee of $300 is non-refundable. Notice is sixty (60) days." };
const claim = { id: 'p1', quote: 'You get the full deposit back.' };
const has = (t, kind, value) => assert.ok(facts(t).some((f) => f.kind === kind && f.value === value), `${t} -> ${JSON.stringify(facts(t))}`);

test('reads amounts and lengths of time, spoken or written', () => {
  has('twelve hundred dollars', 'money', 1200); has('$1,200.50', 'money', 1200.5); has('₦250,000', 'money', 250000);
  has("thirty days' notice", 'days', 30); has('sixty (60) days', 'days', 60); has('sixty (60) days', 'days', 60);
  has('twenty-five percent', 'percent', 25); has('a twelve-month term', 'days', 360); has('two weeks', 'days', 14);
});
test('equal values in different units do not conflict', () => {
  assert.equal(factConflict('two weeks', 'within 14 days'), null);
  assert.equal(factConflict('one year', 'twelve (12) months'), null);
  assert.equal(factConflict('thirty days', 'one month'), null);
  assert.ok(factConflict('thirty days', 'sixty (60) days'));
});
test('evidence that is not in the clause never becomes a verdict', () => {
  const r = decide(claim, [clause], { verdict: 'contradicts', clauseId: 'c1', clauseQuote: 'Tenant forfeits everything', why: 'x' });
  assert.equal(r.verdict, 'unclear'); assert.equal(r.clauseQuote, null);
});
test('a clause that was not offered is refused', () => {
  assert.equal(decide(claim, [clause], { verdict: 'matches', clauseId: 'c9', clauseQuote: 'x y z' }).verdict, 'unclear');
});
test('a match with a different number is downgraded', () => {
  const r = decide({ id: 'p', quote: "thirty days' notice" }, [clause], { verdict: 'matches', clauseId: 'c1', clauseQuote: 'Notice is sixty (60) days.', why: '' });
  assert.equal(r.verdict, 'unclear');
});
test('missing or odd model answers are unclear, not a pass', () => {
  assert.equal(decide(claim, [clause], undefined).verdict, 'unclear');
  assert.equal(decide(claim, [], { verdict: 'all good!' }).verdict, 'unclear');
});
test('good evidence keeps the verdict, with curly quotes and case ignored', () => {
  const r = decide(claim, [clause], { verdict: 'contradicts', clauseId: 'c1', clauseQuote: 'a Cleaning fee of $300 is non-refundable', why: 'y' });
  assert.equal(r.verdict, 'contradicts');
});
test('empty results read properly', () => { assert.match(summarise([]), /did not hear/); assert.equal(draftMessage([], 'x'), ''); });
test('the prepared example quotes the sample lease and call exactly', () => {
  const clauses = splitClauses(readFileSync(new URL('../sample/lease.txt', import.meta.url), 'utf8'));
  const { items, segments } = JSON.parse(readFileSync(new URL('../sample/case.json', import.meta.url)));
  for (const i of items) {
    assert.ok(segments.some((s) => s.text.includes(i.quote)), i.quote);
    const r = decide({ id: i.id, quote: i.quote }, clauses, i);
    assert.equal(r.verdict, i.verdict, i.quote);
  }
});
test('unnumbered text splits by paragraph and long clauses are cut', () => {
  assert.equal(splitClauses('First paragraph is here.\n\nSecond paragraph is here.').length, 2);
  assert.ok(splitClauses('Word word. '.repeat(500)).every((c) => c.text.length <= 1200));
});
