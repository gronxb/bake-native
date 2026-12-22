// Vitest reporter: appends one JSON line per test file to $BAKE_TEST_COUNTS, so a CI job made of
// several Vitest runs can print what it ran (node tools/ci-tests-cli.ts counts --job <name>).
import { appendFileSync } from 'node:fs';
import { relative } from 'node:path';

interface Module {
  readonly moduleId: string;
  readonly children: { allTests(): Iterable<unknown> };
}

export default class CountsReporter {
  onTestRunEnd(modules: readonly Module[]): void {
    const lines = modules.map((m) => {
      const file = relative(process.cwd(), m.moduleId).replaceAll('\\', '/');
      return JSON.stringify({ file, tests: [...m.children.allTests()].length }) + '\n';
    });
    appendFileSync(process.env.BAKE_TEST_COUNTS!, lines.join(''));
  }
}
