import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, test } from 'vitest';
import { buildSimctlLaunchEnv, consumeLogTail } from './ios-runner.ts';

describe('buildSimctlLaunchEnv', () => {
  test('sets SIMCTL_CHILD_BAKE_BUNDLE and conditionally includes control server vars', () => {
    const withoutServer = buildSimctlLaunchEnv({ PATH: '/usr/bin' }, 'out/1/ios', undefined, 1);
    assert.deepEqual(withoutServer, {
      PATH: '/usr/bin',
      SIMCTL_CHILD_BAKE_BUNDLE: resolve('out/1/ios'),
    });

    const withServer = buildSimctlLaunchEnv({ PATH: '/usr/bin' }, 'out/2/ios', '127.0.0.1:4321', 2);
    assert.deepEqual(withServer, {
      PATH: '/usr/bin',
      SIMCTL_CHILD_BAKE_BUNDLE: resolve('out/2/ios'),
      SIMCTL_CHILD_BAKE_DEV_SERVER: '127.0.0.1:4321',
      SIMCTL_CHILD_BAKE_DEV_BUILD: '2',
    });
  });
});

describe('consumeLogTail', () => {
  test('incrementally consumes newly appended log lines and preserves partial trailing text', () => {
    const s0 = consumeLogTail('', 0, '');
    assert.deepEqual(s0, { lines: [], offset: 0, rest: '' });

    const s1 = consumeLogTail('line1\npart', 0, '');
    assert.deepEqual(s1, { lines: ['line1'], offset: 10, rest: 'part' });

    const s2 = consumeLogTail('line1\npart', s1.offset, s1.rest);
    assert.deepEqual(s2, { lines: [], offset: 10, rest: 'part' });

    const s3 = consumeLogTail('line1\npartial\r\nline3\n', s2.offset, s2.rest);
    assert.deepEqual(s3, { lines: ['partial', 'line3'], offset: 21, rest: '' });
  });
});
