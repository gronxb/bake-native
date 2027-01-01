// node chrome-own.mjs <output of rv_own.rs> <out>: Chromium takes the same steps. Gives one line for each step.
import { createRequire } from 'node:module'; import { readFileSync, writeFileSync } from 'node:fs';
const { chromium } = createRequire(process.env.PWREQ)('playwright');
const b = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) }); console.log('Chromium', b.version());
const page = await b.newPage({ viewport: { width: 390, height: 844 } });
await page.setContent('<!doctype html><style>*{scrollbar-width:none}body{margin:0}.b{display:flex;width:100px;height:100px;position:absolute;left:0;top:0}</style><body></body>');
const seqs = new Map(); for (const l of readFileSync(process.argv[2], 'utf8').trim().split('\n')) { const r = JSON.parse(l); (seqs.get(r.s) ?? seqs.set(r.s, []).get(r.s)).push({ dir: r.dir, flow: r.flow, c: r.c, o: r.o, size: r.size, to: r.to }); }
const all = [...seqs], out = []; const N = 400;
for (let at = 0; at < all.length; at += N) {
  const res = await page.evaluate(async jobs => {
    const frame = () => new Promise(r => requestAnimationFrame(() => r())); document.body.textContent = '';
    const els = jobs.map(([, steps]) => { const a = document.createElement('div'); a.className = 'b'; a.style.direction = steps[0].dir; a.style.flexDirection = steps[0].flow; a.style.overflow = 'auto';
      const k = document.createElement('div'); k.style.cssText = 'width:300px;height:250px;flex-shrink:0'; a.append(k); document.body.append(a); const j = { a, k, ev: 0 }; a.addEventListener('scroll', () => j.ev++); return j; });
    const sheet = document.createElement('style'); let css = ''; const W = ['visible', 'clip', 'hidden', 'auto', 'scroll']; for (const x of W) for (const y of W) css += `.${x}-${y}{overflow:${x} ${y}}`; sheet.textContent = css; document.body.append(sheet);
    await frame(); await frame(); const rows = jobs.map(() => []);
    for (let i = 0; i < jobs[0][1].length; i++) {
      for (const j of els) j.ev = 0;
      jobs.forEach(([, steps], n) => { const { a, k } = els[n], s = steps[i]; a.className = `b ${s.c[0]}-${s.c[1]}`; for (const p of ['overflow', 'overflowX', 'overflowY']) a.style[p] = '';
        if (s.o[0]) a.style.overflow = s.o[0]; if (s.o[1]) a.style.overflowX = s.o[1]; if (s.o[2]) a.style.overflowY = s.o[2]; k.style.width = s.size[0] + 'px'; k.style.height = s.size[1] + 'px'; });
      jobs.forEach(([, steps], n) => { const s = steps[i]; if (s.to) els[n].a.scrollTo(s.to[0], s.to[1]); });
      await frame(); await frame(); await frame();
      els.forEach(({ a, k, ev }, n) => { const p = a.getBoundingClientRect(), q = k.getBoundingClientRect(); rows[n].push([getComputedStyle(a).overflow, a.scrollLeft, a.scrollTop, q.x - p.x, q.y - p.y, ev]); });
    }
    return rows;
  }, all.slice(at, at + N));
  res.forEach((rows, n) => rows.forEach((r, i) => out.push(JSON.stringify([all[at + n][0], i, ...r]))));
}
writeFileSync(process.argv[3], out.join('\n') + '\n'); console.log('steps', out.length); await b.close();
