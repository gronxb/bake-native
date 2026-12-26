// A word in a box that is 2 units of 1/64 device px wider to 2 units narrower than the word, and two words likewise.
// Command: PW=<path of playwright> node one-unit.cjs. One browser per scale, started with --force-device-scale-factor.
const { chromium } = require(process.env.PW);
async function measure(scale) {
  const browser = await chromium.launch({ args: ['--force-device-scale-factor=' + scale] });
  const tab = await (await browser.newContext({ viewport: null })).newPage();
  await tab.setContent('<!doctype html><style>body{margin:0;font:10px/12px "Courier New",monospace} b,i{font:inherit;display:inline-block}</style><body>');
  const rows = await tab.evaluate(() => {
    const u = devicePixelRatio * 64, out = [];
    for (const text of ['Mina', 'Mina Kim']) {
      const own = document.createElement('b'); own.textContent = text; own.style.whiteSpace = 'nowrap'; document.body.append(own);
      const width = Math.round(own.getBoundingClientRect().width * u); own.remove();
      for (const k of [2, 1, 0, -1, -2]) {
        const box = document.createElement('div'); box.textContent = text; box.style.width = ((width + k) / u) + 'px'; document.body.append(box);
        const range = document.createRange(); range.selectNodeContents(box);
        out.push({ text, word: width, k, box: Math.round(box.getBoundingClientRect().width * u * 100) / 100, high: Math.round(box.getBoundingClientRect().height * 100) / 100, lines: range.getClientRects().length });
        box.remove();
      }
    }
    return out;
  });
  const text = `Chromium ${browser.version()} devicePixelRatio ${await tab.evaluate('devicePixelRatio')} (1/64 device px)\n` + rows.map((r) => `${r.text} ${r.word} | box ${r.k >= 0 ? '+' : ''}${r.k} = ${r.box} | ${r.high} px high, ${r.lines} lines`).join('\n');
  await browser.close(); return text;
}
Promise.all([1, 1.25, 1.5, 2, 2.625, 3].map(measure)).then((t) => console.log(t.join('\n\n')));
