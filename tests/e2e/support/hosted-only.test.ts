import assert from 'node:assert/strict';
import { test } from 'vitest';
import { HOSTED_ONLY, hostedOnly } from './hosted-only.ts';
import { PLATFORMS } from './platform.ts';

const keys = Object.keys(HOSTED_ONLY) as (keyof typeof HOSTED_ONLY)[];

test('on a desktop such a test fails, unless the runner is hosted', () => {
  for (const what of keys)
    for (const platform of PLATFORMS) {
      const run = (value?: string) => () => hostedOnly(platform, what, { E2E_HOSTED_DESKTOP: value });
      assert.doesNotThrow(run('1'));
      for (const value of [undefined, '', '0', 'true']) {
        if (platform === 'macos' || platform === 'windows')
          assert.throws(
            run(value),
            new RegExp(`^Error: uses the ${what} of the person at this computer; runs hosted only`),
          );
        else assert.doesNotThrow(run(value));
      }
    }
});
