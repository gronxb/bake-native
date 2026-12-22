// Throwaway bench of #564, not for main: runs two builds of RootFontBench in pairs and compares them.
//   node pairs.mjs <out.json> <command that runs main's bench> <command that runs the branch's bench>
// 20 pairs, fixed before the first run. The order changes every pair (AB, BA, ...). No run is left out.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const PAIRS = 20;
const LIMIT = 3; // percent
const METRICS = ['start_first_ms', 'start_ms', 'text_commit_ms', 'text_draw_ms', 'kept_bytes_per_commit'];
const [out, main, branch] = process.argv.slice(2);
if (!branch) throw new Error('usage: node pairs.mjs <out.json> <main command> <branch command>');

const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};

function run(command) {
  const result = spawnSync(command, { shell: true, encoding: 'utf8', maxBuffer: 1 << 28 });
  const text = `${result.stdout}\n${result.stderr}`;
  const values = Object.fromEntries([...text.matchAll(/BENCH (\w+) (\S+)/g)].map((m) => [m[1], Number(m[2])]));
  if (result.status !== 0 || METRICS.some((m) => !Number.isFinite(values[m])))
    throw new Error(`the run failed (${result.status}): ${command}\n${text.slice(-3000)}`);
  return values;
}

const pairs = [];
for (let i = 0; i < PAIRS; i++) {
  const pair = {};
  for (const side of i % 2 ? ['branch', 'main'] : ['main', 'branch'])
    pair[side] = run(side === 'main' ? main : branch);
  pairs.push(pair);
  writeFileSync(out, JSON.stringify(pairs, null, 2));
  console.log(`pair ${i + 1}/${PAIRS}`);
}

for (const metric of METRICS) {
  const a = median(pairs.map((p) => p.main[metric]));
  const b = median(pairs.map((p) => p.branch[metric]));
  if (metric === 'kept_bytes_per_commit') {
    console.log(`${metric}: main ${a.toFixed(1)} B, branch ${b.toFixed(1)} B`);
    continue;
  }
  const change = (median(pairs.map((p) => p.branch[metric] / p.main[metric])) - 1) * 100;
  // How far the median of 20 pairs moves by chance: the 6th and 15th ratio enclose it with 95.9 %.
  const sorted = pairs.map((p) => (p.branch[metric] / p.main[metric] - 1) * 100).sort((x, y) => x - y);
  const verdict = change <= LIMIT ? 'within' : 'OVER';
  console.log(
    `${metric}: main ${a.toFixed(3)}, branch ${b.toFixed(3)}, ${change.toFixed(2)} % ` +
      `(95 %: ${sorted[5].toFixed(2)} to ${sorted[14].toFixed(2)}) ${verdict} ${LIMIT} %`,
  );
}
