// #1012: does Chromium end a line between a space and a sign, as in "the .tsrx"?
//   node tests/e2e/parity5/sign-break-probe.mjs      a table for each kind of text, then "ok" or what is wrong
//
// "<word> <sign><rest>" stands in a box in which only the word has room. The lines are read from the boxes of the
// letters, not from pixels. The answers for a sign:
//   space    the line ends behind the word: the word is on the first line, the sign on the second
//   word     no break at the space: the end of the word went to the second line with the sign
//   both     broken at the end of the word and again before the sign
//   whole    no break at all: both are on one line, wider than the box
// All ASCII signs and some others are asked, so the repair can follow the whole rule and not one sign.
// The first three tables of each language are Korean sentences; in the second one there is no space before the sign.
// Controls: "<word> x" has to give "space", and a no-break space has to give anything else.
import { chromium } from 'playwright';
import { chromiumArgs } from './web.ts';

const SCALES = [1, 2, 2.625, 3];
const ascii = Array.from({ length: 0x7f - 0x21 }, (_, i) => String.fromCharCode(0x21 + i));
const SIGNS = [...ascii.filter((c) => !/[a-z0-9]/i.test(c)), ...'…–—’”»¿。、）'];
const WORDS = { Latin: 'the', digit: '12', Korean: '한국어' };
const RESTS = { Latin: 'tsrx', digit: '5', Korean: '한국', nothing: '' };
const ASKED = '.,!?:)/';
/** Korean sentences, with the sign at the end, without a space before it, and with a space on both sides. */
const KOREAN = {
  '1 word, space, sign': { gap: ' ', rest: '', end: '' },
  '2 word and sign without a space': { gap: '', rest: '', end: ' 문장' },
  '3 sign between two words, a space on both sides': { gap: ' ', rest: ' 한국어', end: ' 문장' },
};

const cases = [];
for (const lang of ['en', 'ko'])
  for (const [name, row] of Object.entries(KOREAN))
    for (const sign of SIGNS)
      cases.push({ lang, before: 'Korean', after: 'korean row', name, word: WORDS.Korean, sign, ...row });
for (const lang of ['en', 'ko'])
  for (const [before, word] of Object.entries(WORDS)) {
    for (const [after, rest] of Object.entries(RESTS))
      for (const sign of SIGNS) cases.push({ lang, before, after, word, gap: ' ', sign, rest });
    cases.push({ lang, before, after: 'control', word, gap: ' ', sign: 'x', rest: '' });
    cases.push({ lang, before, after: 'control', word, gap: '\u00a0', sign: 'x', rest: '' });
  }

/** In the page: the answer for each case. */
const ask = (all) => {
  document.body.innerHTML =
    '<style>body { margin: 0; font: 24px/40px sans-serif; } div { width: max-content; }</style>';
  const boxes = all.map(({ lang, word, gap, sign, rest, end = ' zz' }) => {
    const box = document.createElement('div');
    box.lang = lang;
    // More text on both sides, as in a sentence. The first line is "aaa <word>".
    box.textContent = `aaa ${word}${gap}${sign}${rest}${end}`;
    document.body.append(box);
    return box;
  });
  const letter = (box, at) => {
    const range = document.createRange();
    range.setStart(box.firstChild, at);
    range.setEnd(box.firstChild, at + 1);
    return range.getBoundingClientRect();
  };
  const ends = all.map(({ word }, i) => letter(boxes[i], 4 + word.length - 1).right);
  // 2 px more than the word needs. The narrowest sign is wider than that with its space.
  boxes.forEach((box, i) => (box.style.width = `${Math.ceil(ends[i]) + 2}px`));
  return all.map(({ word, gap }, i) => {
    const [first, last, sign] = [0, 4 + word.length - 1, 4 + word.length + gap.length].map(
      (at) => letter(boxes[i], at).top,
    );
    if (last === first) return sign > last ? 'space' : 'whole';
    return sign === last ? 'word' : 'both';
  });
};

const runs = await Promise.all(
  SCALES.map(async (scale) => {
    const browser = await chromium.launch({ args: chromiumArgs(scale) });
    try {
      const page = await browser.newPage({ viewport: { width: 800, height: 800 }, deviceScaleFactor: scale });
      return { version: browser.version(), answers: await page.evaluate(ask, cases) };
    } finally {
      await browser.close();
    }
  }),
);

const wrong = [];
const [{ version, answers }] = runs;
console.log(`Chromium ${version}, scales ${SCALES.join(', ')}`);
runs.forEach((run, n) =>
  run.answers.forEach((answer, i) => {
    if (answer !== answers[i])
      wrong.push(`${SCALES[n]}x differs: ${JSON.stringify(cases[i])} ${answer}, not ${answers[i]}`);
  }),
);
const rows = new Map();
cases.forEach((one, i) => {
  if (one.after === 'control') {
    const space = answers[i] === 'space';
    if (space !== (one.gap === ' ')) wrong.push(`control ${JSON.stringify(one)}: ${answers[i]}`);
    return;
  }
  const key = `${one.lang} | ${one.name ? `KOREAN ROW ${one.name}` : `${one.before} before, ${one.after} after`}`;
  const row = rows.get(key) ?? rows.set(key, {}).get(key);
  row[answers[i]] = `${row[answers[i]] ?? ''} ${one.sign}`;
});
for (const [key, row] of rows) {
  console.log(`\n${key}`);
  for (const [answer, signs] of Object.entries(row)) console.log(`  ${answer.padEnd(6)}${signs}`);
}
console.log(`\nThe signs of the question (${ASKED}) after "the", before "tsrx":`);
cases.forEach((one, i) => {
  if (one.lang === 'en' && one.before === 'Latin' && one.after === 'Latin' && ASKED.includes(one.sign))
    console.log(`  the ${one.sign}tsrx  ${answers[i]}`);
});
console.log(
  wrong.length ? `\nnot as expected:\n${wrong.join('\n')}` : '\nok: the controls hold, and every scale gives the same',
);
process.exitCode = wrong.length ? 1 : 0;
