// The answer of a row of rounds.mjs with and without its marked rounds: the alarm rule of rules-1176.md.
//   marks.mjs <plan.json> <results> <load limit>
// Something of ours without load, or load without something of ours, marks the round. Something of ours with load voids the row: then no number is printed.
// Load is the machine's, read before a round and before the next one. The last round of a lease only has the first of the two.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { alarmed } from './beside.mjs';
import { judge } from './round-math.mjs';
import { besideOf, checkedPlan, finishedRounds, report } from './rounds.mjs';

/** For each finished round of a lease: undefined, 'marked' or 'void'. */
export function marksOf(text, limit) {
  const rounds = text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((line) => line.times);
  return rounds.map((round, i) => {
    const load = Math.max(round.load, rounds[i + 1]?.load ?? 0) > limit;
    const ours = alarmed(round.beside ?? []);
    if (ours && load) return 'void';
    return ours || load ? 'marked' : undefined;
  });
}

/** Both answers have to be "ok". The second one counts the marked rounds as missing, so more than 10 % of them void the row. */
export function answers(plan, texts, limit) {
  const rounds = finishedRounds(plan, texts); // throws while a lease is missing
  const marks = texts.map((text) => marksOf(text, limit));
  const count = marks.flat().filter(Boolean).length;
  if (marks.flat().includes('void')) return { marked: count, answer: 'VOID (something of ours ran with load)' };
  const all = judge(rounds, plan.rounds);
  const clean = judge(
    rounds.map((lease, i) => lease.filter((_, n) => !marks[i][n])),
    plan.rounds,
  );
  const answer = all.answer === clean.answer ? all.answer : 'NO ANSWER (the two differ): the audit decides';
  return { marked: count, answer, all, clean };
}

function main([planFile, folder, given]) {
  const limit = Number(given);
  if (!(limit > 0)) throw new Error('see the first lines of this file');
  const plan = checkedPlan(JSON.parse(readFileSync(planFile, 'utf8')));
  const results = resolve(folder);
  if (readFileSync(join(results, 'plan.json'), 'utf8') !== JSON.stringify(plan, null, 1))
    throw new Error('not the plan of the leases');
  const texts = Array.from({ length: plan.leases }, (_, i) => {
    const file = join(results, `lease-${i + 1}.jsonl`);
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  });
  const found = answers(plan, texts, limit);
  console.log(`${besideOf(texts).line}\n${found.marked} of ${plan.rounds} rounds marked, load limit ${limit}`);
  if (found.all)
    console.log(`with them: ${report(plan, found.all)}\nwithout them: ${report(plan, found.clean)}`);
  console.log(`ANSWER: ${found.answer}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
