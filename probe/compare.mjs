import { readFileSync as r } from 'node:fs';
const C = r(new URL('chromium.txt', import.meta.url), 'utf8').split('\n'); const bad = {}; let n = 0, all = 0;
for (const l of r(process.argv[2], 'utf8').split('\n').filter(Boolean)) { const m = /^RND (\d+) (\w+) ?(.*)$/.exec(l); n++;
  const got = [...m[3].matchAll(/LOG2<[^>]*?\b(e\d+)>|\b(t\d+)\b/g)].map((x) => (x[1] ? '!' + x[1] : x[2])).join(' ');
  if (got !== C[m[1]]) { all++; bad[m[2]] = (bad[m[2]] ?? 0) + 1; if (all < 4) console.log(l.slice(0, 300), '\n  chromium', C[m[1]]); } }
console.log(n + ' programs, different from Chromium: ' + all, bad);
