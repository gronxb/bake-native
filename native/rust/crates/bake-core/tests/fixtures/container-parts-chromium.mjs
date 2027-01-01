// Writes Chromium's answers into container-parts-chromium.txt, which ../container_parts.rs reads.
//   node container-parts-chromium.mjs <directory of the playwright-core package>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const file = new URL('container-parts-chromium.txt', import.meta.url);
const { chromium } = await import(pathToFileURL(`${process.argv[2]}/index.mjs`).href);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 320, height: 480 }, deviceScaleFactor: 1 });
// <View>, a <Text> in it and a <Text> in a <Text>.
const base =
  'body { margin: 0; display: flex; flex-direction: column } .page { display: flex; flex-direction: column; box-sizing: border-box } .line { display: block } .line, .line * { box-sizing: border-box }';
const lines = readFileSync(file, 'utf8')
  .trim()
  .split('\n')
  .filter((line) => !line.startsWith('//!'));
const conditions = lines.filter((line) => line.startsWith('? ')).map((line) => line.slice(2));
const rules = conditions.map((condition, i) => `@container ${condition} { .p${i} { color: red } }`);
const parts = conditions.map((_, i) => `<span class="p${i}">w</span>`).join('');
const out = [
  `//! Chromium ${browser.version()}, headless, window 320 x 480 at a scale of 1, written by container-parts-chromium.mjs.`,
  '//! ? condition',
  '//! style of the page | of the text in it | of the text in that one, which holds a part per condition | 1 for each part whose rule applies',
];
for (const line of lines) {
  if (line.startsWith('? ')) {
    out.push(line);
    continue;
  }
  const [outer, text, box] = line.split(' | ');
  await page.setContent(
    `<!doctype html><style>${base} .page { ${outer} } .line { ${text} } .box { ${box} } ${rules.join(' ')}</style><div class="page"><span class="line"><span class="box">${parts}</span></span></div>`,
  );
  const answers = await page.evaluate((count) =>
      Array.from({ length: count }, (_, i) =>
        getComputedStyle(document.querySelector(`.p${i}`)).color === 'rgb(255, 0, 0)' ? 1 : 0,
      ).join(''),
    conditions.length,
  );
  out.push([outer, text, box, answers].join(' | '));
}
await browser.close();
writeFileSync(file, `${out.join('\n')}\n`);
