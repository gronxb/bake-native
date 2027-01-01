// node compare.mjs <output of the test> <expected.json>: what the real bridge gave against the 34 rows and the rules.
import { readFileSync as r } from 'node:fs';
const want = JSON.parse(r(process.argv[3], 'utf8'));
const rows = r(process.argv[2], 'utf8').split('\n').filter((l) => l.includes('ROW {')).map((l) => JSON.parse(l.slice(l.indexOf('{'))));
let bad = 0;
for (const row of rows) {
  const { name, bits, sent, listeners, microtasks, onTime, errors, checked, shown, events, calls } = row;
  const w = want[name], wrong = [];
  const got = { bits, checked, shown, events, sent, calls };
  for (const k in w) if (k !== 'errors' && got[k] !== w[k]) wrong.push(`${k}: ${got[k]}, not ${w[k]}`);
  if (JSON.stringify(errors) !== JSON.stringify(w?.errors)) wrong.push(`errors: ${JSON.stringify(errors)}, not ${JSON.stringify(w?.errors)}`);
  if (microtasks !== listeners || !onTime) wrong.push(`microtasks: ${microtasks} for ${listeners} listeners, in time: ${onTime}`);
  if (wrong.length) bad++;
  console.log(wrong.length ? 'DIFFERS' : 'ok     ', name, wrong.length ? '\n          ' + wrong.join('\n          ') : `(answer ${bits}, ${sent} events, ${listeners} listeners, ${microtasks} microtasks, ${errors.length} errors)`);
}
console.log(`rows: ${rows.length}, different: ${bad}`);
process.exit(rows.length !== 37 ? 2 : bad ? 1 : 0);
