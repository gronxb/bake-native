// compare.mjs <expected.json> <name=log>... : every row of every run, then how the base and the head stand to each other
import { readFileSync as r, existsSync } from 'node:fs';
const want = JSON.parse(r(process.argv[2], 'utf8')), runs = {};
const key = (bits, ...errors) => ({ bits, events: 'keydown', sent: 1, errors });
Object.assign(want, {
  'job: throws, listener returns': { ...key(1, 'Uncaught Error: of the job +stack'), jobs: 2 },
  'job: throws, listener prevents+throws': { ...key(3, 'Uncaught Error: boom +stack', 'Uncaught Error: of the job +stack'), jobs: 2 },
  'value: prevents+throws undefined': key(3, 'Uncaught undefined'),
  'value: prevents+throws an object without a prototype': { ...key(3), count: 1 },
});
for (const arg of process.argv.slice(3)) {
  const [name, file] = arg.split('='); const res = (runs[name] = {}); let cur = null;
  if (!existsSync(file)) { console.log(name, 'NO LOG'); continue; }
  for (const l of r(file, 'utf8').split('\n')) {
    let m;
    if ((m = /^(?:test \w+ \.\.\. )?BEGIN (\d+) bits=(\d+) sent=(\d+) on_time=(\w+)/.exec(l))) cur = { bits: +m[2], sent: +m[3], onTime: m[4] === 'true', seen: [] };
    else if ((m = /^SEEN (\d+) (.*)$/.exec(l))) cur?.seen.push([+m[1], m[2].replaceAll('\u0001', '\n')]);
    else if (/^END/.test(l) && cur) {
      const row = cur.seen.map(([, t]) => t).find((t) => t.startsWith('row {')); const g = row ? JSON.parse(row.slice(4)) : { name: '?' + Object.keys(res).length };
      const errors = cur.seen.filter(([v]) => v === 2).map(([, t]) => t.split('\n')[0] + (t.includes('\n    at ') ? ' +stack' : ''));
      const n = (w) => cur.seen.filter(([, t]) => t === w).length; const w = want[g.name] ?? {}, bad = [];
      const got = { ...g, bits: cur.bits, sent: cur.sent, jobs: n('job') + n('job after it'), count: errors.length };
      for (const k in w) if (k !== 'errors' && got[k] !== w[k]) bad.push(`${k}: ${got[k]}, not ${w[k]}`);
      if (w.count === undefined && JSON.stringify(errors) !== JSON.stringify(w.errors)) bad.push(`errors: ${JSON.stringify(errors)}`);
      if (n('micro') !== n('listener') || !cur.onTime) bad.push(`microtasks ${n('micro')} of ${n('listener')}, in time ${cur.onTime}`);
      res[g.name] = bad; cur = null;
    }
  }
  const all = Object.entries(res), w = all.filter(([, b]) => b.length);
  console.log(`\n== ${name}: rows ${all.length}, wrong ${w.length}, missing ${Object.keys(want).filter((k) => !res[k]).join('; ') || 'none'}`); for (const [k, b] of w) console.log('  ', k, '|', b.join(' | '));
}
const rel = (p, h) => { const P = runs[p], H = runs[h]; if (!P || !H) return; const c = [[], [], [], []]; for (const k in want) if (P[k] && H[k]) c[(P[k].length ? 2 : 0) + (H[k].length ? 1 : 0)].push(k); console.log(`\n${p} -> ${h}: right both ${c[0].length}, right->wrong ${c[1].length} [${c[1].join('; ')}], wrong->right ${c[2].length}, wrong both ${c[3].length} [${c[3].join('; ')}]`); };
rel('parent', 'head'); rel('parent-cpp1732', 'head-cpp1732');
