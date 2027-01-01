import { pathToFileURL } from 'node:url';
const { chromium } = await import(pathToFileURL(`${process.argv[2]}/index.mjs`).href);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 320, height: 800 } });
for (const own of ['', 'width: 300px;']) for (const [name, rule] of [['container', '@container (min-width: 150px) { .a { height: 30px } }'], ['container max', '@container (max-width: 149px) { .a { height: 30px } }'], ['plain', '.a { height: 30px }']]) {
  await p.setContent(`<!doctype html><style>dialog{padding:0;border:0;margin:0;inset:0} dialog.full{width:100%;height:100%;max-width:none;max-height:none} .v,.v *{display:flex;flex-direction:column;box-sizing:border-box} .v{container-type:inline-size;display:grid;grid-template-rows:50vh 20px;${own}} .b{height:20px}${rule}</style><dialog><div class="v"><div class="a"></div><div class="b"></div></div></dialog>`);
  for (const full of [false, true]) console.log('CHROMIUM', name, own, full ? 'full Modal' : 'fit Modal', JSON.stringify(await p.evaluate((full) => { const d = document.querySelector('dialog'); d.className = full ? 'full' : ''; if (!d.open) d.showModal(); const v = document.querySelector('.v').getBoundingClientRect(); return { v: [v.width, v.height], parts: [...document.querySelectorAll('.a,.b')].map((e) => { const r = e.getBoundingClientRect(); return [r.y - v.y, r.height]; }) }; }, full)));
}
await b.close();
