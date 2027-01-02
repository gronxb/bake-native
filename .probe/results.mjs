// The apps of a set, and how many of them have no result in each tree.
import { readFileSync } from 'node:fs';
const [d, ...args] = process.argv.slice(2), J = (f) => JSON.parse(readFileSync(`${d}/${f}.json`));
for (const a of args) { const [s, t] = a.split('/'), C = J(s), R = J(`${s}-${t}`), none = C.filter((c) => !R[c.name]?.targets), time = none.filter((c) => R[c.name]?.timeout);
  console.log(`RESULTS ${s} ${t}: apps ${C.length}, without a result ${none.length} (${time.length} did not end), exit codes`, JSON.stringify(Object.values(R).reduce((m, r) => ((m[r.code] = (m[r.code] ?? 0) + 1), m), {})), none.slice(0, 9).map((c) => c.name + ' ' + JSON.stringify(R[c.name] ?? null).slice(0, 200))); }
