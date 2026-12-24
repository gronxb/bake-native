#!/usr/bin/env node
// The four numbers of a parity5 run, from the cells' report.json.
//   node parity4.mjs <checkout> <cells folder> [expected.json]      the cells folder holds <cell>/report.json
// a  green, all exact            b  pixels equal, the only difference is a distance of at most 0.02 px
// c  pixels equal, a larger distance or anything else differs      d  pixels different, also when a value was not compared
// Apart, never in a to d: self-test cells, cells not captured, cells not compared, cells without a folder.
// Exit 0: every cell is in a or b, every self-test is caught, nothing is missing. The judge's rules come from the checkout
// (geometry-outcome.ts); "pixels equal" is its verdict too, with its allowance for text edges.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const judgeOf = (checkout) => createRequire(import.meta.url)(join(resolve(checkout), 'tests/e2e/parity5/geometry-outcome.ts')).geometryOutcome;
const WHY = { farther: 'more than 0.02 px', controlSize: "more than 0.02 px, explained by a platform control's size", notDistance: 'a clip or a transform differs', otherFailure: 'something else differs' };

/** One cell: { group: 'a' | 'b' | 'c' | 'd' | 'selftest' | 'notCaptured' | 'notCompared', why, largest, failures } */
export function classify(r, outcome) {
  const failures = r.failures ?? [], of = (group, why = '', largest) => ({ group, why, largest, failures, weights: r.structure?.weightsNotCompared ?? [] });
  if ((r.variant ?? r.cell ?? '').includes('+')) return of('selftest', r.selftest?.startsWith('all') ? '' : (r.selftest ?? 'no verdict'));
  if (r.invalid || !r.structure || !r.pixels?.hydrated) return of('notCaptured', failures[0] ?? r.invalid ?? 'no result');
  const o = outcome(r);
  // What was not compared never hides a difference: it is named, also in (d).
  const { notCompared = [], weightsNotCompared = [] } = r.structure, open = [];
  if (o.result === 'noGeometry') open.push('no box was compared');
  if (notCompared.length) open.push(`${notCompared.length} not compared: ${notCompared.join(', ')}`);
  // Completely covered: no pixel was compared. The report says ok: false for it, but that is no different picture.
  if (r.pixels.hydrated.fullyMasked || (r.pixels.hydrated.ok && r.pixels.snapshot?.fullyMasked)) return of('notCompared', ['the platform view covers the whole picture', ...open].join('; '));
  if (!r.pixels.hydrated.ok || r.pixels.snapshot?.ok === false) {
    if (weightsNotCompared.length) open.push(`font weight not compared: ${weightsNotCompared.join(', ')}`);
    return of('d', open.length ? `also ${open.join('; ')}` : '', o.largest);
  }
  if (open.length) { // A real difference decides, also here: judged without what was not compared.
    const rest = failures.filter((f) => !/^(structure: not compared, measure again|no comparable node geometry)/.test(f));
    const known = outcome({ ...r, structure: { ...r.structure, notCompared: [] }, failures: rest }).result;
    const differs = known === 'noGeometry' ? rest.length > 0 : !['exact', 'rounding'].includes(known);
    return differs ? of('c', `${WHY[known] ?? WHY.otherFailure}; also ${open.join('; ')}`, o.largest) : of('notCompared', open.join('; '));
  }
  if (o.result === 'exact') return of(failures.length ? 'c' : 'a', failures.length ? WHY.otherFailure : '', o.largest);
  return o.result === 'rounding' ? of('b', '', o.largest) : of('c', WHY[o.result] ?? o.result, o.largest);
}

/** Every cell of a folder. `names`: the cells that have to be there. */
export function readCells(folder, names, outcome) {
  const have = existsSync(folder) ? readdirSync(folder).filter((c) => existsSync(join(folder, c, 'report.json'))) : [];
  const cells = new Map(), want = new Set(names ?? have);
  for (const c of have) {
    try { cells.set(c, classify({ cell: c, ...JSON.parse(readFileSync(join(folder, c, 'report.json'), 'utf8')) }, outcome)); }
    catch (e) { cells.set(c, { group: 'notCaptured', why: `not readable: ${e.message}`, failures: [] }); }
  }
  return { cells, missing: [...want].filter((c) => !cells.has(c)), extra: have.filter((c) => !want.has(c)), expected: want.size };
}

const px = (n) => `${Number(n.toFixed(4))} px`;
/** The report as lines, and what makes the run red. */
export function parityReport({ cells, missing, extra, expected }) {
  const by = (g) => [...cells].filter(([, c]) => c.group === g), n = (g) => by(g).length;
  const abcd = ['a', 'b', 'c', 'd'].reduce((s, g) => s + n(g), 0), apart = ['selftest', 'notCaptured', 'notCompared'].reduce((s, g) => s + n(g), 0);
  const largest = Math.max(0, ...by('b').map(([, c]) => c.largest)), missed = by('selftest').filter(([, c]) => c.why), problems = [];
  const lines = ['| Group | Cells |', '|---|---:|', `| (a) green, all exact | ${n('a')} |`, `| (b) pixels equal, at most 0.02 px${n('b') ? ` (largest ${px(largest)})` : ''} | ${n('b')} |`,
    `| (c) pixels equal, above 0.02 px or something else differs | ${n('c')} |`, `| (d) pixels different | ${n('d')} |`,
    `| apart: self-test cells (caught ${n('selftest') - missed.length}) | ${n('selftest')} |`, `| apart: not captured | ${n('notCaptured')} |`, `| apart: not compared | ${n('notCompared')} |`,
    `| no result at all | ${missing.length} |`, `| **sum / expected** | **${abcd + apart} / ${expected}** |`];
  if (n('c')) problems.push(`(c): ${n('c')} cells`);
  if (n('d')) problems.push(`(d): ${n('d')} cells`);
  if (n('notCaptured')) problems.push(`not captured: ${by('notCaptured').map(([c]) => c).join(', ')}`);
  if (n('notCompared')) problems.push(`not compared: ${by('notCompared').map(([c]) => c).join(', ')}`);
  for (const [c, x] of missed) problems.push(`self-test ${c}: ${x.why}`);
  for (const c of missing) problems.push(`no result folder: ${c}`);
  for (const c of extra) problems.push(`result folder of no listed test: ${c}`);
  if (!cells.size) problems.push('no cell at all');
  if (abcd + apart !== expected) problems.push(`the groups add up to ${abcd + apart}, expected ${expected}`);
  const red = [...by('d'), ...by('c')];
  if (red.length) lines.push('', '**Red list**');
  for (const [c, x] of red) lines.push(`- (${x.group}) ${c}${x.why ? `: ${x.why}` : ''}`, ...x.failures.map((f) => `  - ${f.replace(/\s+/g, ' ').slice(0, 400)}`));
  for (const [c, x] of [...by('notCaptured'), ...by('notCompared')]) lines.push(`- apart: ${c}: ${x.why.slice(0, 300)}`);
  const weights = ['a', 'b', 'c'].flatMap(by).filter(([, c]) => c.weights?.length);
  if (weights.length) lines.push('', `Font weight not compared (the runner notes it and does not fail the cell): ${weights.length} cells`, ...weights.map(([c, x]) => `- (${x.group}) ${c}: ${x.weights.join(', ')}`));
  return { lines, problems, green: n('a') + n('b'), red: red.length, apart: n('notCaptured') + n('notCompared') + missing.length, selftests: n('selftest'), missed: missed.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [checkout, folder, plan] = process.argv.slice(2);
  if (!checkout || !folder) { console.error('parity4.mjs <checkout> <cells folder> [expected.json]'); process.exit(2); }
  const names = plan && JSON.parse(readFileSync(plan, 'utf8')).stages.find((s) => s.cells)?.cells.names;
  const { lines, problems } = parityReport(readCells(folder, names, judgeOf(checkout)));
  console.log([...lines, '', ...(problems.length ? ['RED', ...problems.map((p) => `- ${p}`)] : ['GREEN'])].join('\n'));
  process.exitCode = problems.length ? 1 : 0;
}
