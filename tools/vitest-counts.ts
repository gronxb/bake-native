// Vitest reporter: appends one JSON line per test file to $BAKE_TEST_COUNTS, so a CI job made of
// several Vitest runs can print what it ran (node tools/ci-tests-cli.ts counts --job <name>).
import { appendFileSync } from 'node:fs';
import { relative } from 'node:path';
import type { FileCounts } from './ci-tests.ts';

interface Module {
  readonly moduleId: string;
  readonly children: { allTests(): Iterable<{ result(): { readonly state: string } }> };
}

export default class CountsReporter {
  onTestRunEnd(modules: readonly Module[]): void {
    const lines = modules.map((m) => {
      const file = relative(process.cwd(), m.moduleId).replaceAll('\\', '/');
      const states = [...m.children.allTests()].map((t) => t.result().state);
      const of = (state: string) => states.filter((s) => s === state).length;
      const counts: FileCounts = { file, passed: of('passed'), failed: of('failed'), skipped: of('skipped') };
      return JSON.stringify(counts) + '\n';
    });
    appendFileSync(process.env.BAKE_TEST_COUNTS!, lines.join(''));
  }
}
