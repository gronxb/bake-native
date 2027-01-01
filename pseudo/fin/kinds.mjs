// kinds.mjs <out>: the name in Chromium for each state of the grid
import { createRequire } from 'node:module'; import fs from 'node:fs';
const { chromium } = createRequire('playwright/package.json')('playwright');
const g = JSON.parse(fs.readFileSync(new URL('grid.json', import.meta.url)));
const css = '#o{display:flex;flex-direction:column} .fr{display:flex;flex-direction:row} .in{display:inline} ' + g.looks.map((l, i) => `.b${i} .x::before{${l}} .a${i} .x::after{${l}}`).join(' ');
const b = await chromium.launch(); const page = await b.newPage(); const cdp = await page.context().newCDPSession(page); const out = {};
for (const side of g.sides) for (const [onBox, role] of g.roles) for (const text of g.texts) for (const child of [0, 1]) {
  await page.setContent(`<!doctype html><style>${css}</style><div id=o ${onBox ? `role=${role}` : ''}><span id=t class="${text}" ${onBox ? '' : `role=${role}`}>${child ? '<span>word</span>' : 'word'}</span></div>`);
  for (let i = 0; i < g.looks.length; i++) {
    await page.evaluate((c) => { document.getElementById('o').className = c; }, side + i);
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 }); const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: onBox ? '#o' : '#t' });
    out[[side, onBox, role, text, child, i].join('|')] = (await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })).nodes[0].name?.value ?? '';
  }
}
console.log(b.version(), Object.keys(out).length); fs.writeFileSync(process.argv[2], JSON.stringify(out)); await b.close();
