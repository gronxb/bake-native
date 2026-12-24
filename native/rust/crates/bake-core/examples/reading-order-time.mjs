// node reading-order-time.mjs <program before> <program after>
// Runs both in turns. The program before runs twice in each round: its difference to itself is the noise.
import { execFileSync } from 'node:child_process';

const [before, after] = process.argv.slice(2);
if (!after) throw new Error('usage: node reading-order-time.mjs <program before> <program after>');
const ROUNDS = 15;
const run = (program) => JSON.parse(execFileSync(program, { encoding: 'utf8' }));
const middle = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];

const rounds = [];
for (let i = 0; i < ROUNDS; i++) {
  const order = [
    ['before', before],
    ['after', after],
    ['again', before],
  ];
  // Each program takes each place in the round equally often.
  for (let turn = 0; turn < i % 3; turn++) order.push(order.shift());
  rounds.push(Object.fromEntries(order.map(([name, program]) => [name, run(program)])));
}
const percent = (n) => `${n >= 1 ? '+' : ''}${((n - 1) * 100).toFixed(1)} %`;
for (const name of Object.keys(rounds[0].before)) {
  const time = (side) => middle(rounds.map((round) => round[side][name]));
  const ratio = (side) => middle(rounds.map((round) => round[side][name] / round.before[name]));
  console.log(
    `${name}: ${time('before').toFixed(1)} -> ${time('after').toFixed(1)} us, ${percent(ratio('after'))} (noise ${percent(ratio('again'))})`,
  );
}
