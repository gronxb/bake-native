// causes.mjs <worse.txt> <answers.jsonl> <head program> <parent program> <dir>: why each letter and height row that was right is wrong now. Each commit
// also draws the page with the answers that Chromium gave to every @container.
//   follows: the commit draws the same with its own answers and with those of Chromium, so no answer of a container is the cause.
//   also main: main draws the same wrong row when it has the answers of Chromium, so the fault is in the layout that both have.
import { readFileSync as R, writeFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const [worse, answers, head, parent, dir] = process.argv.slice(2);
const bad = R(worse, 'utf8').split('\n').filter(Boolean).map((l) => /^(letters|heights|containers) (\d+)\/(\d+) (.*)$/.exec(l)).map(([, what, s, id, v]) => ({ what, s: +s, id: +id, v: JSON.parse(v) }));
const S = new Set(bad.map((b) => b.s)), web = new Map(); for (const l of R(answers, 'utf8').split('\n')) if (l) { const r = JSON.parse(l); if (S.has(r.seed)) web.set(r.seed, r); }
writeFileSync(`${dir}/causes-in.txt`, [...web.values()].map((r) => [r.seed, ...r.answers.filter((x) => x.r.length).map((x) => x.i + ':' + x.r.join(','))].join(' ')).join('\n') + '\n');
const rd = (name, exe) => { const out = `${dir}/causes-${name}.jsonl`; execFileSync(exe, ['--exact', 'rv_seq'], { env: { ...process.env, RV_MODE: 'answers', RV_IN: `${dir}/causes-in.txt`, RV_OUT: out }, stdio: 'ignore' }); return new Map(R(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => { if (r.panic) throw new Error('panic in ' + r.seed); return [r.seed, r.page]; })); };
const now = rd('head', head), main = rd('parent', parent), sum = {};
const V = (x) => (x?.all ?? []).flatMap(([t, c, s]) => [...t.replace(/[\s​￼]/g, '')].map((ch) => `${ch}${/^00/.test(c) ? '00' : c}/${s}`)).join(' ');
const sizes = (b) => b.split(' | ').map((t) => /^(\d+):.*?c(None|Some\(\([-\d.e]+)/.exec(t)).map((m) => m[1] + m[2]).join();
for (const { what, s, id, v } of bad) {
  const a = now.get(s), b = main.get(s), at = (page, k) => page[k].find((t) => t.id === id), same = (x, y) => what === 'letters' ? V(x) === V(y) : Math.abs(x.high - y.high) < 0.05;
  const k = what === 'containers' ? 'container itself' : `follows ${same(at(a, 'fresh'), at(a, 'flat'))}, also main ${same(at(a, 'flat'), at(b, 'flat'))}, a container width differs from main ${sizes(a.boxes) !== sizes(b.boxes)}`;
  ((sum[what] ??= {})[k] ??= []).push(`${s}/${id}`);
}
for (const what in sum) { let n = 0; for (const k in sum[what]) { n += sum[what][k].length; console.log('CAUSE', what, sum[what][k].length, k, sum[what][k].slice(0, 12).join(' ')); } console.log('CAUSE', what, 'sum', n, 'of', bad.filter((b) => b.what === what).length); }
