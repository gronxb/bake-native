// Prints what widths.html measures, at device scale 1 and 3. One browser per scale, started with
// --force-device-scale-factor. Command: PW=<path of playwright> node widths.cjs [part of a name]
const { chromium } = require(process.env.PW);
const { pathToFileURL } = require('node:url');
const { join } = require('node:path');
const page = pathToFileURL(join(__dirname, 'widths.html')).href;
async function measure(scale) {
  const browser = await chromium.launch({ args: ['--force-device-scale-factor=' + scale] });
  const tab = await (await browser.newContext({ viewport: null })).newPage();
  await tab.goto(page);
  const { dpr, char, results } = JSON.parse(await tab.locator('#out').textContent());
  const rows = results
    .filter((r) => r.name.includes(process.argv[2] ?? ''))
    .map((r) => {
      const lines = Array.isArray(r.lines) ? r.lines.map((l) => `${l.text} @${l.x} +${l.width}`).join(' | ') : '';
      return `${r.name}: box ${r.width}, ${r.height}px high, ${lines ? r.lines.length : r.lines} lines${lines && `: ${lines}`}`;
    });
  const version = browser.version();
  await browser.close();
  return [`Chromium ${version}, devicePixelRatio ${dpr}, one character ${char}px`, ...rows].join('\n');
}
Promise.all([1, 3].map(measure)).then((texts) => console.log(texts.join('\n\n')));
