import { expect, test } from 'vitest';
import { webStages } from './check-web-stages.ts';

const step = (label: string, cmd: string, args: string[], extra = {}) => ({ label, cmd, args, ...extra });
const stages = webStages(step, 'vitest', { CARGO_TARGET_DIR: 'tools-target' });

test('the docs build uses the cargo directory of the tools', () => {
  expect(stages.docs!()[0]!.env).toEqual({ CARGO_TARGET_DIR: 'tools-target' });
});
