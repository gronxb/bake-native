// kinds_judge.mjs <expected.json> <parent> <old> <change>: new pages and steps against Chromium
import fs from 'node:fs';
const want = JSON.parse(fs.readFileSync(process.argv[2])), trees = process.argv.slice(3).map((f) => fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => l.split('\t')));
const ok = (r) => r[2] === want[r[1]], names = ['parent', 'old head', 'repair'];
for (const kind of ['NEW', 'STEP']) for (const child of ['0', '1']) {
  const pick = trees.map((t) => t.filter((r) => r[0] === kind && r[1].split('|')[4] === child));
  const wrong = pick.map((t) => t.filter((r) => !ok(r)).length);
  const regress = (a, b) => pick[a].filter((r, i) => { if (pick[b][i][1] !== r[1] || pick[b][i][3] !== r[3]) throw Error('order'); return ok(r) && !ok(pick[b][i]); });
  console.log(`KINDS ${kind} text ${child === '1' ? 'in a child' : 'on the element'}: ${pick[0].length}; wrong ${names.map((n, i) => `${n} ${wrong[i]}`).join(', ')}; right on the parent and wrong with the repair ${regress(0, 2).length}, right on the old head and wrong with the repair ${regress(1, 2).length}`);
  for (const r of pick[2].filter((r) => !ok(r)).slice(0, 12)) console.log(`   ${r[1]} ${r[3] ?? ''} got ${JSON.stringify(r[2])} want ${JSON.stringify(want[r[1]])}`);
  if (kind === 'STEP') names.forEach((n, i) => { const t = pick[i], c = (f) => t.filter(f).length; console.log(`  calls ${n}: names that change ${c((r) => r[5] === '1')}, with one call ${c((r) => r[5] === '1' && r[4] === '1')}; names that stay ${c((r) => r[5] === '0')}, with a call ${c((r) => r[5] === '0' && r[4] !== '0')}; more than one call ${c((r) => +r[4] > 1)}`); });
}
