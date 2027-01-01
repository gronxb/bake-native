// webrand.mjs <dir> <head.jsonl> <parent.jsonl> <answers.jsonl or ->: with '-' writes pages.jsonl.gz and pages.txt into dir. Else counts first screens
// whose letters are judged differently at the two commits, against Chromium.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const [dir, h, p, ans] = process.argv.slice(2), rows = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.page);
const head = rows(h);
if (ans === '-') { writeFileSync(`${dir}/pages.jsonl.gz`, gzipSync(head.map(({ seed, page }) => JSON.stringify({ seed, ...page, ids: page.ids ?? page.fresh.map((x) => x.id), fresh: undefined, live: undefined })).join('\n') + '\n')); writeFileSync(`${dir}/pages.txt`, ''); console.log(head.length, 'pages', JSON.stringify(head[0]).slice(0, 700)); process.exit(); }
const parent = new Map(rows(p).map((r) => [r.seed, r])), web = new Map(readFileSync(ans, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.seed, r]));
const judge = (x, all) => { const w = all.find((t) => t.id === x.id); if (!w || w.missing) return 'wrong'; const letters = (x.all ?? x.runs ?? []).flatMap(([t, c, s]) => [...t.replace(/[\s\u200b\ufffc]/g, '')].map((ch) => `${ch}${c}/${s}`)).join(' '); return letters === (w.letters ?? '') ? 'right' : 'wrong'; };
const sum = {}, list = [];
for (const { seed, page } of head) { const q = parent.get(seed), all = web.get(seed)?.texts; if (!q || !all) continue;
  for (const x of page.fresh) { const y = q.page.fresh.find((t) => t.id === x.id); if (!y) continue; const k = `first screen: ${judge(y, all)} -> ${judge(x, all)}${JSON.stringify(x) === JSON.stringify(y) ? ', equal' : ', differs'}`; sum[k] = (sum[k] ?? 0) + 1; if (k.startsWith('first screen: right -> wrong')) list.push(`${seed} ${x.id} ${JSON.stringify(x.all ?? x.runs)} | ${JSON.stringify(all.find((t) => t.id === x.id)?.letters)} | ${page.css.join(' ')} | ${page.html}`); } }
console.log(sum); for (const l of list.slice(0, 40)) console.log('RIGHT->WRONG', l.slice(0, 1500));
