#!/usr/bin/env node
// Prints what each Gradle test task ran, from its XML reports. `pnpm check` keeps Gradle's output in a log on
// the runner, so a green job would not show that a task ran at all.
//   node tools/ci-gradle-tests.ts <gradle root> <task>...     tasks that must have run, as `:module:task`
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface TaskCounts {
  /** `:module:task` */
  readonly task: string;
  readonly tests: number;
  readonly skipped: number;
  readonly red: number;
  /** `Class.test` of each red test. */
  readonly redTests: readonly string[];
}

const attribute = (tag: string, name: string): string => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? '';

/** Adds up the JUnit XML reports of one task. */
export function taskCounts(task: string, reports: readonly string[]): TaskCounts {
  const redTests: string[] = [];
  let tests = 0;
  let skipped = 0;
  let red = 0;
  for (const xml of reports) {
    const suite = /<testsuite\s[^>]*>/.exec(xml)?.[0];
    if (!suite) throw new Error(`${task}: a report without <testsuite>`);
    tests += Number(attribute(suite, 'tests'));
    skipped += Number(attribute(suite, 'skipped'));
    red += Number(attribute(suite, 'failures')) + Number(attribute(suite, 'errors'));
    for (const [, test] of xml.matchAll(/<testcase(\s[^>]*[^/])>\s*<(?:failure|error)\b/g))
      redTests.push(`${attribute(test!, 'classname').split('.').at(-1)}.${attribute(test!, 'name')}`);
  }
  return { task, tests, skipped, red, redTests };
}

export function lines(all: readonly TaskCounts[]): string[] {
  return all.flatMap(({ task, tests, skipped, red, redTests }) => [
    `${task}: ${tests} tests, ${red} red, ${skipped} skipped`,
    ...redTests.map((name) => `  red: ${name}`),
  ]);
}

/** A task of `expected` that ran nothing, and every red test. */
export function problems(expected: readonly string[], all: readonly TaskCounts[]): string[] {
  const byTask = new Map(all.map((c) => [c.task, c]));
  const missing = expected.flatMap((task) => {
    const counts = byTask.get(task);
    if (!counts) return [`${task}: no report, so it did not run`];
    return counts.tests > counts.skipped ? [] : [`${task}: no test ran`];
  });
  return [...missing, ...all.filter((c) => c.red).map((c) => `${c.task}: ${c.red} red`)];
}

/** Every test task with reports under `root`. The modules are the folders of `root`. */
export function readTasks(root: string): TaskCounts[] {
  return readdirSync(root)
    .sort()
    .flatMap((module) => {
      const results = join(root, module, 'build', 'test-results');
      if (!existsSync(results)) return [];
      return readdirSync(results)
        .sort()
        .flatMap((task) => {
          const dir = join(results, task);
          const files = readdirSync(dir).filter((f) => f.startsWith('TEST-') && f.endsWith('.xml'));
          if (!files.length) return [];
          return taskCounts(
            `:${module}:${task}`,
            files.map((f) => readFileSync(join(dir, f), 'utf8')),
          );
        });
    });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, ...expected] = process.argv.slice(2);
  if (!root || !expected.length)
    throw new Error('usage: node tools/ci-gradle-tests.ts <gradle root> <:module:task>...');
  // PROBE, never merge: the live heap by class, and what the tests print about loops.
  const heap = join(resolve(root), 'bakenative/build/heap-probe.log');
  console.log(existsSync(heap) ? readFileSync(heap, 'utf8') : 'PROBE: no heap-probe.log');
  const reports = join(resolve(root), 'bakenative/build/test-results/testDebugUnitTest');
  for (const f of existsSync(reports) ? readdirSync(reports) : [])
    if (f.endsWith('.xml'))
      for (const [line] of readFileSync(join(reports, f), 'utf8').matchAll(/PROBE .*/g)) console.log(line);
  const all = readTasks(resolve(root));
  console.log(lines(all).join('\n'));
  const wrong = problems(expected, all);
  for (const p of wrong) console.error(`::error::${p}`);
  if (wrong.length) process.exitCode = 1;
}
