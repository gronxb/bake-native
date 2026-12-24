// Vitest sequencer of `node tools/ci-tests-cli.ts run`: the files of SLOW_FILES start first. A fresh checkout
// has no times of an earlier run, and Vitest then goes by file size: a small file of five minutes started
// last and left the other worker idle.
import { relative } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { slowestFirst } from './ci-tests.ts';

export default class SlowestFirstSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { root } = this.ctx.config;
    return slowestFirst(await super.sort(files), (f) => relative(root, f.moduleId).replaceAll('\\', '/'));
  }
}
