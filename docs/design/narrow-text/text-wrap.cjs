// The lines of a text with `text-wrap`, with and without a word that is wider than its box.
// Command: PW=<path of playwright> node text-wrap.cjs. One browser per scale, started with --force-device-scale-factor.
const { chromium } = require(process.env.PW);
const CASES = [
  // [text, width of the box in characters]
  ['aa bb c abcdefghijk dd', 5.7], ['abcdefghijk aa bb c dd', 5.7], ['aa bb cc abcdefghijk dd ee f', 8.6],
  ['abcdefghijk ab cd ef gh', 8.6], ['abcdefgh ab cd efg hi', 7.9], ['abcdefgh ab cd efg hi', 9.3], ['aa bb cc dd', 8.6], ['ab cd ef gh', 8.6],
];
async function measure(scale) {
  const browser = await chromium.launch({ args: ['--force-device-scale-factor=' + scale] });
  const tab = await (await browser.newContext({ viewport: null })).newPage();
  await tab.setContent('<!doctype html><style>body{margin:0;font:10px/20px "Courier New",monospace;letter-spacing:1px}</style><body>');
  const rows = await tab.evaluate((cases) => {
    const own = document.createElement('span'); own.textContent = 'a'.repeat(100); document.body.append(own);
    const char = own.getBoundingClientRect().width / 100; own.remove();
    return cases.flatMap(([text, chars]) => ['wrap', 'balance', 'pretty'].map((wrap) => {
      const box = document.createElement('div'); box.textContent = text; box.style.cssText = `width:${chars * char}px;text-wrap:${wrap}`;
      document.body.append(box);
      const lines = []; let top;
      for (let i = 0; i < text.length; i++) {
        const range = document.createRange(); range.setStart(box.firstChild, i); range.setEnd(box.firstChild, i + 1);
        const rect = range.getBoundingClientRect();
        if (text[i] === ' ') { if (lines.length) lines[lines.length - 1] += ' '; continue; }
        if (rect.top !== top) { lines.push(''); top = rect.top; }
        lines[lines.length - 1] += text[i];
      }
      const row = `${JSON.stringify(text)} in ${chars} characters, ${wrap}: ${lines.map((l) => l.trim()).join(' / ')} (${box.getBoundingClientRect().height / 20} lines high)`;
      box.remove(); return row;
    }));
  }, CASES);
  const head = `Chromium ${browser.version()}, devicePixelRatio ${await tab.evaluate('devicePixelRatio')}`;
  await browser.close(); return [head, ...rows].join('\n');
}
Promise.all([1, 3].map(measure)).then((texts) => console.log(texts.join('\n\n')));
