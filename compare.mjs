// compare.mjs <file of a commit> [file of its parent]: each text of the 5,184 pages against Chromium (answers.jsonl.gz).
// Exit 1 when a text is right at the parent and wrong at the commit.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
const here = new URL('.', import.meta.url).pathname, lines = (t) => t.split('\n').filter(Boolean).map((l) => JSON.parse(l));
const names = new Map(readFileSync(here + 'pages.txt', 'utf8').split('\n').filter(Boolean).map((l) => [+l.slice(0, 7), l.slice(8)]));
const gz = (f) => lines(gunzipSync(readFileSync(here + f)).toString());
const web = new Map(gz('answers.jsonl.gz').map((r) => [r.seed, r])), input = new Map(gz('pages.jsonl.gz').map((r) => [r.seed, r]));
const judge = (x, all) => { const w = all.find((t) => t.id === x.id); if (!w || w.missing) return 'missing';
  const letters = (x.runs ?? []).flatMap(([t, c, s]) => [...t.replace(/[\s\u200b]/g, '')].map((ch) => `${ch}${c}/${s}`)).join(' ');
  if (!letters !== !w.on && !(x.on === false && !w.on)) return 'shown'; if (!w.on) return ''; if (letters !== w.letters) return 'letters'; return x.lines === w.lines ? '' : 'lines'; };
const load = (f) => { const m = new Map(); for (const { seed, page, panic } of lines(readFileSync(f, 'utf8'))) {
  if (panic) throw new Error(`page ${seed} panicked`); const i = input.get(seed); if (!i || i.html !== page.html || i.css.join() !== page.css.join()) throw new Error(`page ${seed} is not the page that Chromium answered`);
  const all = web.get(seed).texts; for (const x of page.fresh) m.set(`${seed} ${x.id}`, { first: judge(x, all), later: judge(page.live.find((y) => y.id === x.id) ?? { id: x.id, on: false }, all) }); } return m; };
const [head, parent] = process.argv.slice(2).map(load); let bad = 0; const count = new Map(), list = [];
if (new Set([...head.keys()].map((k) => k.slice(0, 7))).size !== input.size) throw new Error('not all pages are in the file');
for (const [k, h] of head) { const seed = +k.slice(0, 7), name = names.get(seed), group = name.startsWith('inline: ') ? 'inline containers (3,520)' : 'cards (1,664)', p = parent?.get(k);
  for (const when of ['first', 'later']) { const was = p ? (p[when] ? 'wrong' : 'right') + ' -> ' : '', c = `${group}, ${when === 'first' ? 'first screen' : 'after the commits'}: ${was}${h[when] ? 'wrong' : 'right'}`, past = when === 'later' && web.get(seed).past ? ' (Chromium keeps the old result here)' : '';
    count.set(c + past, (count.get(c + past) ?? 0) + 1); if (p && h[when] && !p[when]) { bad++; list.push(`${seed} text ${k.slice(8)} ${when} ${h[when]} | ${name}`); } } }
for (const [c, n] of [...count].sort()) console.log(String(n).padStart(6), c); for (const l of list) console.log(l); console.log(`RIGHT -> WRONG ${bad}`); process.exit(bad ? 1 : 0);
