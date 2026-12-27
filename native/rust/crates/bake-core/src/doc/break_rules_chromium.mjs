// Where Chromium breaks each text, for `break_rules_tests.rs`: its lines in a box of 0px with each `word-break`.
// Run in the repository: node native/rust/crates/bake-core/src/doc/break_rules_chromium.mjs > native/rust/crates/bake-core/src/doc/break_rules_chromium.tsv
// It stops when the lines depend on the device scale (1 and 3) or on the language (none, "ko", "ja"), or when min-content is
// not the width of the widest line. In Arabic it is not with `break-all`, where a letter alone has another form.
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../../../../../tests/e2e/package.json', import.meta.url))('playwright');

const texts = [
  '-123456789', '$-1,234.50', '+82-10', '가。', '(abc)', 'a/b', '10%',
  '-1', '-a', '--a', 'a--b', 'a-b', '1-2', '2026-12-28', '010-1234-5678', 'well-known', 'a -1', '-$5', '-₩5', '−5', 'a–b', 'a—b', 'a‐b',
  '$64,231.50', '₩1,000', '1,000원', '+1.25%', '10％', '3℃', 'a,b', 'a.b', '12:30', 'a!b', 'a?b', 'https://a.kr/b-c?d=e&f',
  'a(b', 'a)b', 'a(b)c', '"a"', "it's", '[1]', '가나', '가나.', '가, 나', '(가)', '가(나)', '가(1)', '「가」나', '合同。', '合、同', 'カー', '人々',
  'A가', '가A', '가1', '1가', '가-나', '10시-11시', '가…', '…가', '가!', '가?', '가/나', '가·나', '가~나', 'a\u200Bb', 'a\u00a0b', 'a\u2060b', '😀😀', '가😀', '👨‍👩‍👧a', '🇰🇷🇰🇷',
  'สวัสดีครับ', 'مرحبا', 'e\u0301a',
];

/** Runs in the page: the lines of each text, and its min-content and widest line in px. */
function measure({ texts, lang }) {
  document.body.style.font = "20px/30px Arial, 'Malgun Gothic', sans-serif";
  const box = (text, mode, width) => {
    const div = document.createElement('div');
    div.lang = lang;
    div.style.cssText = `word-break: ${mode}; width: ${width}; ${width === 'max-content' ? 'white-space: nowrap' : ''}`;
    div.textContent = text;
    document.body.append(div);
    return div;
  };
  const linesOf = (div) => {
    const node = div.firstChild;
    const lines = [];
    let [at, top] = [0, 0];
    for (const { segment } of new Intl.Segmenter('en').segment(node.data)) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, (at += segment.length));
      // A space hangs at the end of its line.
      const rect = range.getClientRects()[0];
      if (lines.length && (!rect || Math.abs(rect.top - top) < 15 || !segment.trim())) lines[lines.length - 1] += segment;
      else {
        lines.push(segment);
        top = rect.top;
      }
    }
    return lines;
  };
  const width = (div) => div.getBoundingClientRect().width;
  return ['normal', 'keep-all', 'break-all'].flatMap((mode) =>
    texts.map((text) => {
      const lines = linesOf(box(text, mode, '0'));
      const widest = Math.max(...lines.map((line) => width(box(line.trim(), mode, 'max-content'))));
      const minContent = width(box(text, mode, 'min-content'));
      document.body.replaceChildren();
      return { mode, text, lines, minContent, widest };
    }),
  );
}

const table = (rows) =>
  rows.map(({ mode, text, lines }) => {
    const clean = lines.map((line) => line.replace(/[ \u200b]/g, '')).filter(Boolean);
    return `${mode}\t${text}\t${clean.join(' | ')}`;
  });

let first;
let version;
for (const scale of [1, 3]) {
  const browser = await chromium.launch({ args: [`--force-device-scale-factor=${scale}`] });
  try {
    version = browser.version();
    const page = await (await browser.newContext({ viewport: null })).newPage();
    if ((await page.evaluate(() => devicePixelRatio)) !== scale) throw new Error(`the device scale is not ${scale}`);
    for (const lang of ['', 'ko', 'ja']) {
      const rows = await page.evaluate(measure, { texts, lang });
      const found = table(rows);
      first ??= found;
      const other = found.find((row, i) => row !== first[i]);
      if (other) throw new Error(`scale ${scale}, lang "${lang}": ${other}`);
      const wrong = rows.find((r) => Math.abs(r.minContent - r.widest) > 1 / 64 + 1e-6 && r.text !== 'مرحبا');
      if (wrong) throw new Error(`min-content is not the widest line: ${JSON.stringify(wrong)}`);
    }
  } finally {
    await browser.close();
  }
}
process.stdout.write(
  `# Chromium ${version}, made by break_rules_chromium.mjs: word-break, text, its lines without their spaces.\n${first.join('\n')}\n`,
);
