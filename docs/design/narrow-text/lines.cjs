// Where Chromium ends the lines of a text whose first line is as wide as its box, and in a box a little narrower (#514).
// Command: PW=<path of playwright> node docs/design/narrow-text/lines.cjs. One browser per scale, started with --force-device-scale-factor.
const { chromium } = require(process.env.PW);
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const root = join(__dirname, '..', '..', '..');
const font = (path) => readFileSync(join(root, path)).toString('base64');
const FONTS = {
  Latin: font('tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf'),
  Hebrew: font('tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf'),
  Korean: font('native/rust/crates/bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf'),
};
const word = 'extraordinary', hebrew = '\u05e2\u05d5\u05dc\u05de\u05d5\u05ea\u05e9\u05dc\u05d5\u05dd', shalom = '\u05e9\u05dc\u05d5\u05dd';
const korean = '\uad6d\uaddc'.repeat(7);
// [name, font, the first line, the whole text]
const CASES = [
  ['a word, short second line', 'Latin', word, `${word} text`],
  ['a word, full second line', 'Latin', word, `${word} text${'i'.repeat(15)}`],
  ['a Hebrew word, full second line', 'Hebrew', hebrew, `${hebrew} ${shalom}${'\u05d5'.repeat(9)}`],
  ['7 of 14 Korean syllables', 'Korean', korean.slice(0, 7), korean],
  ['two words', 'Latin', 'some words', 'some words text'],
  ['two Hebrew words', 'Hebrew', `${shalom} ${shalom}`, `${shalom} ${shalom} \u05e9\u05dc`],
];
// Device px of the first line. Chromium cuts a font size to 0.01 device px, so the box is the width it really has.
const WIDTHS = [84, 85, 88, 90, 90.4, 90.5, 90.6, 92.4, 95, 97, 98.5, 102, 105];
const NARROWER = [0, 1, 2, 6.4]; // units of 1/64 device px; 6.4 is 0.1 px

async function measure(scale) {
  const browser = await chromium.launch({ args: ['--force-device-scale-factor=' + scale] });
  const tab = await (await browser.newContext({ viewport: null })).newPage();
  const faces = Object.entries(FONTS).map(([name, data]) => `@font-face{font-family:${name};src:url(data:font/ttf;base64,${data})}`);
  await tab.setContent(`<!doctype html><style>${faces.join('')}body{margin:0}</style><body>`);
  const rows = await tab.evaluate(async ([CASES, WIDTHS, NARROWER]) => {
    for (const [, name, , text] of CASES) await document.fonts.load(`16px ${name}`, text);
    const s = devicePixelRatio, out = [];
    const make = (css, text, rtl) => {
      const e = document.createElement('div');
      if (rtl) e.dir = 'rtl';
      e.style.cssText = `position:absolute;left:200px;${css}`; e.textContent = text; document.body.append(e); return e;
    };
    for (const [name, family, first, text] of CASES) for (const wanted of WIDTHS) {
      const css = (px) => `font:${px / s}px/${24 / s}px ${family};`;
      const own = (px) => { const e = make(css(px) + 'white-space:nowrap', first); const w = e.getBoundingClientRect().width * s; e.remove(); return w; };
      const size = wanted / own(1000) * 1000, units = Math.round(own(size) * 64);
      for (const less of NARROWER) {
        const e = make(css(size) + `width:${(units - less) / 64 / s}px`, text, family === 'Hebrew');
        const lines = [], range = document.createRange(); let top;
        [...text].forEach((c, i) => {
          range.setStart(e.firstChild, i); range.setEnd(e.firstChild, i + 1);
          const y = Math.round(range.getBoundingClientRect().top * s);
          if (y !== top && c !== ' ') { lines.push(''); top = y; }
          lines[lines.length - 1] += c;
        });
        const widest = Math.max(...[...(range.selectNodeContents(e), range.getClientRects())].map((r) => r.width * s));
        out.push([name, wanted, units / 64, less, Math.round(e.getBoundingClientRect().height * s / 24), lines.map((l) => l.trim()), widest.toFixed(3)]);
        e.remove();
      }
    }
    return out;
  }, [CASES, WIDTHS, NARROWER]);
  const version = browser.version(); await browser.close();
  return [`Chromium ${version} at ${scale}`, ...rows.map(([name, wanted, width, less, count, lines, widest]) =>
    `${name} | first line ${width} px | box ${less} units narrower | ${count} lines: ${lines.map((l) => [...l].length).join(' + ')} letters | widest ${widest}`)];
}
Promise.all([1, 2, 2.625, 3].map(measure)).then((all) => console.log(all.map((rows) => rows.join('\n')).join('\n\n')));
