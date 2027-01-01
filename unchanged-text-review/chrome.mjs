import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM)('playwright');
const b = await chromium.launch({ headless: true, executablePath: process.env.CHROME || undefined }); console.log('version', b.version());
const page = await b.newPage({ viewport: { width: 320, height: 480 } });
console.log(JSON.stringify(await page.evaluate(() => {
  document.head.innerHTML = '<style>.h{position:absolute;font:20px serif}.m{font-family:monospace}.s{font-synthesis:none;font-weight:700}.pl{white-space:pre-line}.pre{white-space:pre}.f{display:flex}</style>';
  const out = {}; const w = (c, n, t) => { const d = document.createElement('div'); d.className = c; d.append(t); document.body.append(d); const r = document.createRange(); r.selectNodeContents(d); const a = r.getBoundingClientRect().width; d.className = n; const s = getComputedStyle(d); return [a, r.getBoundingClientRect().width, s.fontFamily, s.fontSynthesis, s.whiteSpace, s.display]; };
  out.family = w('h', 'h m', 'words in a box'); out.synthesis = w('h', 'h s', 'words'); out.pre = w('h', 'h pre', '  words in  a box  '); out.flex = w('h pre', 'h pre f', '  words  '); out.flexNormal = w('h', 'h f', '  words  '); out.flexPreLine = w('h pl', 'h pl f', ' words \n ');
  // A text that changes while it is hidden.
  const d = document.createElement('div'); d.textContent = 'old'; document.body.append(d); d.style.display = 'none'; d.textContent = 'new words'; d.style.display = ''; out.hidden = d.innerText; return out; }), null, 1));
await b.close();
