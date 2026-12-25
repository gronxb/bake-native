import { pathToFileURL } from 'node:url';
const { chromium } = await import(pathToFileURL(process.argv[2] + '/index.mjs').href);
const b = await chromium.launch({ headless: true });
const p = await (await b.newContext({ viewport: { width: 280, height: 160 }, deviceScaleFactor: 1 })).newPage();
console.log('Chromium', b.version());
// The page shell of packages/cli/src/build.ts, and the three declarations of <View> on a div.
const UA = '.v{display:flex;flex-direction:column;box-sizing:border-box}';
for (const [name, css] of [["root 100%", "html, body, #root { height: 100%; margin: 0 }"], ["root flex", "html, body, #root { height: 100%; margin: 0 } #root { display: flex; flex-direction: column }"], ["body min", "body { min-height: 100% }"], ["root min flex", "#root { min-height: 100vh; display: flex; flex-direction: column }"], ["same, margin 0", "body { margin: 0 } #root { min-height: 100vh; display: flex; flex-direction: column }"]])
  for (const style of ['width: 100%; height: 100%; flex-shrink: 0', 'flex: 1', 'min-height: 100vh', 'width: 280px; height: 160px; flex-shrink: 0']) {
    await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${UA}</style><style>${css}</style></head><body><div id="root"><div class="v" id="t" style="${style}; background-color: #101014"></div></div></body></html>`);
    const r = await p.evaluate(() => { const r = document.querySelector('#t').getBoundingClientRect(); return [r.x, r.y, r.width, r.height, getComputedStyle(document.querySelector('#root')).display]; });
    console.log('CHROMIUM', name.padEnd(14), '|', style.padEnd(45), `| ${r[2]} x ${r[3]} at ${r[0]},${r[1]} | root ${r[4]}`);
  }
await b.close();
