import { readFileSync } from 'node:fs';
const r = JSON.parse(readFileSync(process.argv[2], 'utf8')); const root = process.cwd() + '/';
for (const f of r.testResults) {
  const file = f.name.replace(root, '');
  if (!f.assertionResults.length) console.log(`T|${f.status}|${file}|(no test) ${String(f.message).split('\n')[0].slice(0, 200)}`);
  for (const t of f.assertionResults) {
    console.log(`T|${t.status}|${file}|${t.fullName.replace(/\s+/g, ' ')}`);
    if (t.status === 'failed') console.log('E|' + String(t.failureMessages?.[0]).replace(/\x1b\[[0-9;]*m/g, '').split('\n').slice(0, 12).join(' ⏎ ').slice(0, 900));
  }
}
console.log(`SUM|files ${r.testResults.length}|passed ${r.numPassedTests}|failed ${r.numFailedTests}|pending ${r.numPendingTests}|total ${r.numTotalTests}`);
