// webrand.mjs <dir> <head.jsonl> <parent.jsonl> <answers.jsonl or ->: with '-' writes pages.jsonl.gz and pages.txt into dir. Else counts first screens
// whose letters are judged differently at the two commits, against Chromium.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const [dir, h, p, ans] = process.argv.slice(2), rows = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.page).map((r) => { if (process.env.RV_LIVE) r.page.fresh = r.page.live; return r; });
const head = rows(h);
if (ans === '-') { writeFileSync(`${dir}/pages.jsonl.gz`, gzipSync(head.map(({ seed, page }) => JSON.stringify({ seed, ...page, ids: page.ids ?? page.fresh.map((x) => x.id), fresh: undefined, live: undefined })).join('\n') + '\n')); writeFileSync(`${dir}/pages.txt`, ''); console.log(head.length, 'pages', JSON.stringify(head[0]).slice(0, 700)); process.exit(); }
const parent = new Map(rows(p).map((r) => [r.seed, r])), web = new Map(readFileSync(ans, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.seed, r]));
const judge = (x, all) => { const w = all.find((t) => t.id === x.id); if (!w || w.missing) return 'wrong'; const letters = (x.all ?? x.runs ?? []).flatMap(([t, c, s]) => [...t.replace(/[\s\u200b\ufffc]/g, '')].map((ch) => `${ch}${c}/${s}`)).join(' '); return letters === (w.letters ?? '') ? 'right' : 'wrong'; };
const sum = {}, list = [], rowsOfText = {}, lines = {}, worse = [];
const add = (to, k) => { to[k] = (to[k] ?? 0) + 1; };
// A page where a class or a condition makes a text a flex or grid box, and a container can be in it.
// The height of a text box. Both measure 0.6 of the size for a letter and 1.2 for a line, so 1px for each 20px is for rounding.
const sameHeight = (core, web) => Math.abs(core - web) <= Math.max(1, core / 20) + 0.01;
const inFlexText = (page) => { const css = page.css.join(' '); return /<span/.test(page.html) && /container-type/.test(css) && [...css.matchAll(/\.([dl]\d) \{[^}]*display: (?:inline-)?(?:flex|grid)/g)].some(([, c]) => new RegExp(`<span[^>]*class="[^"]*\\b${c}\\b`).test(page.html)); };
for (const { seed, page } of head) { const q = parent.get(seed), all = web.get(seed)?.texts; if (!q || !all) continue;
  for (const x of page.fresh) { const y = q.page.fresh.find((t) => t.id === x.id); if (!y) continue; const k = `first screen: ${judge(y, all)} -> ${judge(x, all)}${JSON.stringify(x) === JSON.stringify(y) ? ', equal' : ', differs'}`; add(sum, k); const web1 = all.find((t) => t.id === x.id); if (inFlexText(page)) add(rowsOfText, k); if (web1 && !web1.missing) { const n = !web1.high || x.high === undefined || y.high === undefined ? 'height: not told by one of the three' : `height: ${sameHeight(y.high, web1.high) ? 'right' : 'wrong'} -> ${sameHeight(x.high, web1.high) ? 'right' : 'wrong'}`; add(lines, n); if (n === 'height: right -> wrong') worse.push(`${seed} ${x.id} web ${web1.high} main ${y.high} head ${x.high}, letters ${judge(y, all)} -> ${judge(x, all)}, flex text ${inFlexText(page)}`); } if (k.startsWith('first screen: right -> wrong')) list.push(`${seed} ${x.id} ${JSON.stringify(x.all ?? x.runs)} | ${JSON.stringify(all.find((t) => t.id === x.id)?.letters)} | ${page.css.join(' ')} | ${page.html}`); } }
console.log(sum); console.log('with a flex or grid text:', rowsOfText); console.log('heights:', lines); for (const l of worse.slice(0, 40)) console.log('HEIGHT', l); for (const l of list.slice(0, 40)) console.log('RIGHT->WRONG', l.slice(0, 1500));
