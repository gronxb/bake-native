// node rw.mjs <seeds of the parent> <seeds of the head>: the seeds with a step that was right and is wrong now.
import { readFileSync as r } from 'node:fs';
const load = f => new Map(r(f, 'utf8').trim().split('\n').map(l => { const m = /^(\d+) (\w+) (\[.*?\]) (\[.*?\])$/.exec(l); return m ? [+m[1], [JSON.parse(m[3]), JSON.parse(m[4])]] : [+l.split(' ')[0], null]; }));
const p = load(process.argv[2]), h = load(process.argv[3]); for (const [s, a] of p) { const b = h.get(s); if (!a || !b || a[1].some((x, i) => !x && b[1][i])) console.log(s); }
