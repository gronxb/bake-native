import fs from 'fs'; const [a, b] = ['base', 'new'].map((n) => fs.readFileSync(`${process.argv[2]}/${n}.dump`, 'utf8').trim().split('\n'));
const r = { rows: a.length, sameCount: a.length === b.length, lines: 0, min: 0, moreQ: 0, moreS: 0, maxMoreQ: 0, maxMoreS: 0, qBase: 0, qNew: 0, sBase: 0, sNew: 0, passesMore: 0, reuseWorse: 0, reuseWrongBase: 0, reuseWrongNew: 0, passesBase: 0, passesNew: 0 }; const by = {}; const shown = [];
a.forEach((x, i) => { const y = b[i], X = x.split('|'), Y = y.split('|'); const k = X[0].replace(/\d+ /, ' ').trim(); by[k] ??= { rows: 0, lines: 0, moreQ: 0, moreS: 0, passes: 0, reuseWorse: 0 }; by[k].rows++;
  X.forEach((s, j) => { const t = Y[j], p = s.match(/^(\S+) q(\d+) s(\d+)(.*)/), q = t.match(/^(\S+) q(\d+) s(\d+)(.*)/);
    if (!p) { if (s.startsWith('passes')) { const d = t.slice(6) - s.slice(6); r.passesBase += +s.slice(6); r.passesNew += +t.slice(6); if (d > 0) { r.passesMore++; by[k].passes++; } } else if (s.startsWith('wrong')) { const d = t.slice(5) - s.slice(5); r.reuseWrongBase += +s.slice(5); r.reuseWrongNew += +t.slice(5); if (d > 0) { r.reuseWorse++; by[k].reuseWorse++; } } else if (s !== t) r.min++; return; }
    if (p[4] !== q[4]) { r.lines++; by[k].lines++; if (shown.length < 5) shown.push([X[0], s.slice(0, 300), t.slice(0, 300)]); }
    const d = q[2] - p[2], e = q[3] - p[3]; r.qBase += +p[2]; r.qNew += +q[2]; r.sBase += +p[3]; r.sNew += +q[3]; if (d > 0) { r.moreQ++; by[k].moreQ++; } if (e > 0) { r.moreS++; by[k].moreS++; } r.maxMoreQ = Math.max(r.maxMoreQ, d); r.maxMoreS = Math.max(r.maxMoreS, e); }); });
console.log(r); console.table(by); console.log(shown);
process.exit(r.lines || r.min || r.moreQ && r.maxMoreQ > 1 ? 1 : 0);
