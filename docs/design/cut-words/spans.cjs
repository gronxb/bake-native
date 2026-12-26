// Where Chromium cuts a word that goes over several spans, with `overflow-wrap`.
// Command: PW=<path of playwright> node spans.cjs. One browser per scale, started with --force-device-scale-factor.
// A box is 6.2 characters of 10px Courier New wide, if a case says nothing else. [ab] is a span.
const { chromium } = require(process.env.PW);
const ANY = 'overflow-wrap:anywhere', WORD = 'overflow-wrap:break-word';
const CASES = [
  // [name, style of the box, content, width in characters]
  ['anywhere', ANY, 'ab [extra][ordinary] cd'], ['break-word', WORD, 'ab [extra][ordinary] cd'], ['normal', '', 'ab [extra][ordinary] cd'],
  ['anywhere, no width', ANY, '[ab][cd] e', 0], ['break-word, no width', WORD, '[ab][cd] e', 0],
  ['a word that fits moves down', ANY, 'abcd [ef][gh] ij'], ['a word after a short one', ANY, 'a [bcdef][ghijk]'],
  ['a break after a hyphen first', ANY, 'ab-[cdef][gh]'],
  ['padding', ANY, 'ab[1ch:extraordinary]cd'], ['only padding', ANY, '[1ch:]', 0], ['no text', ANY, '[][]', 0],
  ['nowrap', ANY, 'abc[nowrap:defghijkl]mnopqrstu'], ['a short nowrap', ANY, 'abcd[nowrap:efgh]ijklmnop'],
  ['letter-spacing', `${ANY};letter-spacing:0.5ch`, 'ab [extra][ordinary] cd'],
  ['keep-all', `${ANY};word-break:keep-all`, '[한국][사람들이]'],
  ['break-all', `${ANY};word-break:break-all`, 'ab [extra][ordinary] cd'],
  ['marks', ANY, '[e\u0301e\u0301][e\u0301e\u0301e\u0301]', 2.2], ['a mark in the next span', ANY, '[ae][\u0301bc]', 1.2],
  ['an atomic box', ANY, 'abcdefgh # [ijkl]mnopq'], ['an atomic box between letters', ANY, 'abcdefgh#[ijkl]mnopq'], ['a forced break', ANY, '[abcdefgh]<br>[ij]'],
  ['pre-wrap', `${ANY};white-space:pre-wrap`, '[abcdef\n][gh]'], ['nowrap block', `${ANY};white-space:nowrap`, 'ab [extra][ordinary] cd'],
  ['right to left', `${ANY};direction:rtl`, '[שלוםעו][לםטוב]'],
];
const HTML = (text) => text.replace(/\[(?:(1ch|nowrap):)?([^\]]*)\]/g, (_, how, inside) =>
  `<span style="${how === '1ch' ? 'padding:0 1ch' : how ? 'white-space:nowrap' : ''}">${inside}</span>`)
  .replace('#', '<i style="display:inline-block;width:1ch;height:5px"></i>');
async function measure(scale) {
  const browser = await chromium.launch({ args: ['--force-device-scale-factor=' + scale] });
  const tab = await (await browser.newContext({ viewport: null })).newPage();
  await tab.setContent('<!doctype html><style>body{margin:0;font:10px/12px "Courier New",monospace}</style><body>');
  const rows = await tab.evaluate((cases) => {
    const add = (parent, css, html) => {
      const box = document.createElement('div'); box.style.cssText = css; box.innerHTML = html; parent.append(box); return box;
    };
    const own = add(document.body, 'width:max-content', 'a'.repeat(100)); const char = own.getBoundingClientRect().width / 100; own.remove();
    const wide = (box) => (box.getBoundingClientRect().width / char).toFixed(2);
    const rows = cases.map(([name, css, html, chars]) => {
      const box = add(document.body, `${css};width:${chars * char}px`, html);
      const lines = []; let top; const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) for (let i = 0; i < node.length; i++) {
        const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
        const rect = [...range.getClientRects()].pop();
        if (!rect || /[\s\u0301]/.test(node.data[i])) { if (lines.length) lines[lines.length - 1] += node.data[i]; continue; }
        const y = Math.round(rect.bottom); if (y !== top) { lines.push(''); top = y; }
        lines[lines.length - 1] += node.data[i];
      }
      const high = box.getBoundingClientRect().height / 12; box.style.width = 'min-content';
      const row = `${name}: ${lines.map((line) => line.trim()).join(' / ')} (${high} lines high), min-content ${wide(box)}`;
      box.remove(); return row;
    });
    const text = '<span>ab extra</span><span>ordinary cd</span>';
    for (const value of ['normal', 'break-word', 'anywhere']) for (const [name, outer, inner] of [['a flex item', 'display:flex', ''], ['an inline-block', '', 'display:inline-block']]) {
      const box = add(document.body, `${outer};overflow-wrap:${value};width:${6.2 * char}px`, ''); const item = add(box, inner, text);
      rows.push(`${name} in a box of 6.2 characters, ${value}: ${wide(item)} wide, ${item.getBoundingClientRect().height / 12} lines high`); box.remove();
    }
    return rows;
  }, CASES.map(([name, css, text, chars = 6.2]) => [name, css, HTML(text), chars]));
  const head = `Chromium ${browser.version()}, devicePixelRatio ${await tab.evaluate('devicePixelRatio')}`;
  await browser.close(); return [head, ...rows].join('\n');
}
Promise.all([1, 3].map(measure)).then((texts) => console.log(texts.join('\n\n')));
