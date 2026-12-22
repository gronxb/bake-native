import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { assess, kind, order, PAIRS, parse, workloads, type Arm, type Phase, type Work } from './measure.ts';

export function selectWork(args: string[]) {
  const works = Object.keys(workloads) as Work[];
  if (!args.length) return works;
  if (args.length === 1 && args[0] === '--start-only') return works.filter((w) => kind(w) === 'start');
  throw Error('expected no arguments or --start-only');
}
export function sha(data: Buffer) {
  if (!data.length) throw Error('empty artifact');
  return createHash('sha256').update(data).digest('hex');
}
export function exec(cmd: string, ...args: string[]) {
  return execFileSync(cmd, args, { timeout: 90000, encoding: 'utf8', maxBuffer: 8 << 20 }).trim();
}
export function env(key: string) {
  const value = process.env[key];
  if (!value) throw Error('set ' + key);
  return value;
}
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Platform = {
  extension: 'app' | 'apk';
  hashes: (artifact: string, subset: Work[]) => Record<string, string>;
  launch: (artifact: string, work: Work, log: string) => Promise<string>;
};

export const revisions = {
  base: 'a008b8323a82e43af9cff16ae1807116a3644868',
  head: '4022d6dcc5e98b8d70421a2c0c41cf600f15d4db',
};

export function rowReport(phase: Phase, pairs: [number, number][]) {
  const report = assess(phase, pairs);
  const range95 =
    report.low === undefined
      ? '95% range unavailable because samples are missing.'
      : `95% range ${report.low}% to ${report.high}%.${report.crossesLimit ? ' The range crosses 3%.' : ''}`;
  return { ...report, range95 };
}

export async function run(platform: Platform) {
  const works = selectWork(process.argv.slice(2));
  const out = resolve(env('OUT'));
  mkdirSync(out); // exclusive: never reuse a run or overwrite a failed sample
  const results = join(out, 'records.jsonl');
  function record(value: object) {
    const line = JSON.stringify(value);
    appendFileSync(results, line + '\n');
    console.log(line);
  }
  function artifact(arm: Arm, name: string) {
    return resolve(env('BUILDS'), revisions[arm], name + '.' + platform.extension);
  }
  for (const arm of ['base', 'head'] as const) {
    for (const name of ['start', 'probe']) {
      const subset = works.filter((w) => kind(w) === name);
      if (!subset.length) continue;
      const file = artifact(arm, name);
      record({
        arm,
        sha: revisions[arm],
        file,
        hashes: platform.hashes(file, subset),
      });
    }
  }
  const eligible = new Set<string>();
  const summary: Record<string, unknown> = {};
  let failed = false;
  for (const phase of ['AA', 'AB'] as Phase[]) {
    for (const work of works) {
      const metrics = workloads[work].filter((m) => phase === 'AA' || eligible.has(work + '/' + m));
      if (!metrics.length) continue;
      const pairs = new Map(metrics.map((m) => [m, [] as [number, number][]]));
      for (let i = 0; i < PAIRS; i++) {
        const sample: Partial<Record<Arm, Record<string, number>>> = {};
        for (const slot of order(i)) {
          const arm = phase === 'AA' ? 'base' : slot;
          const id = [phase, work, i + 1, slot].join('-');
          const file = artifact(arm, kind(work));
          const log = join(out, id + '.log');
          try {
            const raw = await platform.launch(file, work, log);
            writeFileSync(log, raw);
            const values: Record<string, number> = {};
            for (const metric of metrics) {
              try {
                const measured = parse(work, raw, [metric]);
                values[metric] = measured[metric];
                record({ id, arm, metric, ms: measured[metric], resolutionMs: measured.resolution });
              } catch (e) {
                record({ id, arm, metric, error: String(e) });
                failed = true;
              }
            }
            sample[slot] = values;
          } catch (e) {
            record({ id, arm, error: String(e) });
            failed = true;
          }
        }
        const { base, head } = sample;
        if (base && head)
          for (const m of metrics) {
            if (m in base && m in head) pairs.get(m)!.push([base[m], head[m]]);
          }
      }
      for (const [metric, values] of pairs) {
        const row = work + '/' + metric;
        const report = rowReport(phase, values);
        if (report.decision === 'eligible') eligible.add(row);
        else if (report.decision !== 'pass') failed = true;
        record({ phase, row, ...report });
        summary[phase + '/' + row] = report;
        writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
      }
    }
  }
  if (failed) process.exitCode = 1;
}
