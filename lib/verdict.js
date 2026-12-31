// The model proposes. This file decides.
export const VERDICTS = ['matches', 'contradicts', 'not_in_writing', 'unclear'];

const SMALL = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SMALLS = Object.keys(SMALL).sort((a, b) => b.length - a.length).join('|');

export function normalise(s) {
  return String(s).toLowerCase().normalize('NFKC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, ' ').trim();
}

export function wordsToDigits(s) {
  return s
    .replace(new RegExp(`\\b(${Object.keys(TENS).join('|')})(?:[- ](${SMALLS}))?\\b`, 'g'), (_, t, o) => String(TENS[t] + (SMALL[o] || 0)))
    .replace(new RegExp(`\\b(${SMALLS})\\b`, 'g'), (_, o) => String(SMALL[o]))
    .replace(/\b(\d+) hundred\b/g, (_, n) => String(n * 100))
    .replace(/\b(\d+) thousand\b/g, (_, n) => String(n * 1000));
}

// Amounts, percentages and lengths of time, in comparable units.
export function facts(text) {
  const s = wordsToDigits(normalise(text)).replace(/(\d),(?=\d{3}\b)/g, '$1');
  const out = [];
  const add = (kind, value) => out.some((f) => f.kind === kind && f.value === value) || out.push({ kind, value });
  for (const m of s.matchAll(/[$£€₦]\s?(\d+(?:\.\d+)?)/g)) add('money', +m[1]);
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s?(?:dollars?|pounds?|euros?|naira|bucks)\b/g)) add('money', +m[1]);
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s?(?:%|percent|per cent)/g)) add('percent', +m[1]);
  // "sixty (60) days" becomes "60 (60) days"
  for (const m of s.matchAll(/(\d+)\)?[\s-]*(?:calendar |business |working )?(day|week|month|year)s?\b/g)) {
    add('days', +m[1] * { day: 1, week: 7, month: 30, year: 360 }[m[2]]);
  }
  return out;
}

export function factConflict(claim, clause) {
  const a = facts(claim);
  const b = facts(clause);
  return a.find((f) => !b.some((g) => g.kind === f.kind && g.value === f.value)) || null;
}

export function contains(haystack, quote) {
  const q = normalise(quote);
  return q.length >= 3 && normalise(haystack).includes(q);
}

export function decide(claim, candidates, proposal) {
  const base = { ...claim, clause: null, clauseQuote: null };
  if (!proposal || !VERDICTS.includes(proposal.verdict)) {
    return { ...base, clause: candidates[0] || null, verdict: 'unclear', why: 'The check did not return a usable answer. Read the closest clause yourself.' };
  }
  if (proposal.verdict === 'not_in_writing') {
    return { ...base, verdict: 'not_in_writing', why: proposal.why || 'Nothing in this document covers it.' };
  }
  const clause = candidates.find((c) => c.id === proposal.clauseId);
  if (!clause || !contains(clause.text, proposal.clauseQuote)) {
    return { ...base, clause: clause || candidates[0] || null, verdict: 'unclear', why: 'The wording used as evidence could not be found in the document, so no verdict is given.' };
  }
  const found = { ...base, clause, clauseQuote: proposal.clauseQuote, verdict: proposal.verdict, why: proposal.why || '' };
  if (proposal.verdict === 'matches' && factConflict(claim.quote, clause.text)) {
    return { ...found, verdict: 'unclear', why: 'The subject matches, but an amount or a length of time you were told is not in this clause. Compare them yourself.' };
  }
  return found;
}

export function summarise(items) {
  if (!items.length) return 'I did not hear any promises to check.';
  const n = (v) => items.filter((i) => i.verdict === v).length;
  const parts = [`I heard ${items.length} ${items.length === 1 ? 'promise' : 'promises'}.`];
  if (n('contradicts')) parts.push(`${n('contradicts')} ${n('contradicts') === 1 ? 'goes' : 'go'} against the paperwork.`);
  if (n('not_in_writing')) parts.push(`${n('not_in_writing')} ${n('not_in_writing') === 1 ? 'is' : 'are'} not in writing.`);
  if (n('matches')) parts.push(`${n('matches')} ${n('matches') === 1 ? 'matches' : 'match'}.`);
  if (n('unclear')) parts.push(`${n('unclear')} ${n('unclear') === 1 ? 'needs' : 'need'} a closer look.`);
  return parts.join(' ');
}

export function spokenReport(items) {
  const label = { contradicts: 'This goes against the paperwork.', not_in_writing: 'This is not in writing.', unclear: 'This needs a closer look.', matches: 'This matches.' };
  const order = ['contradicts', 'not_in_writing', 'unclear', 'matches'];
  const lines = [...items].sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict))
    .map((i) => `You were told: ${i.quote} ${label[i.verdict]} ${i.verdict === 'matches' ? '' : i.why}`.trim());
  return [summarise(items), ...lines].join(' ').slice(0, 1900);
}

export function draftMessage(items, docName) {
  const open = items.filter((i) => i.verdict !== 'matches');
  if (!open.length) return '';
  const lines = open.map((i, k) => {
    const said = `${k + 1}. You told me: "${i.quote}"`;
    if (i.verdict === 'contradicts') return `${said}\n   The document says: "${i.clauseQuote}"\n   Which one is correct?`;
    if (i.verdict === 'not_in_writing') return `${said}\n   I can't find this in the document. Can we add it?`;
    return `${said}\n   I'm not sure the document covers this. Can you point me to the wording?`;
  });
  return `Hello,\n\nBefore I go ahead, I compared our conversation with ${docName}. Please confirm these points in writing:\n\n${lines.join('\n\n')}\n\nIf the document needs to change, please send me the updated version.\n\nThank you`;
}
