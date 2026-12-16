import assert from 'node:assert/strict';
import { test } from 'vitest';
import { isXcrunLaunchTimeout, withIosLaunchRetry } from './ios-launch-retry.ts';
import type { CliOutcome } from './relaunch-fence.ts';

// agent-device 0.22.4's error for a launch whose `xcrun simctl` call ran past 15 s.
const timeout: CliOutcome = {
  ok: false,
  error: { code: 'COMMAND_FAILED', message: 'open com.example failed: xcrun timed out after 15000ms' },
};
const crash: CliOutcome = {
  ok: false,
  error: { code: 'COMMAND_FAILED', message: 'open com.example failed: the app exited during launch' },
};
const opened: CliOutcome = { ok: true, data: { appBundleId: 'com.example' } };
const open = { platform: 'ios', command: 'open' };

function scripted(outcomes: CliOutcome[]) {
  const calls = { count: 0 };
  return { calls, run: async () => outcomes[Math.min(calls.count++, outcomes.length - 1)] };
}

test('the xcrun launch timeout is recognised by its message, and nothing else is', () => {
  assert.equal(isXcrunLaunchTimeout(timeout), true);
  assert.equal(isXcrunLaunchTimeout({ ok: false, error: 'xcrun timed out after 15000ms' }), true);
  assert.equal(isXcrunLaunchTimeout(crash), false);
  assert.equal(isXcrunLaunchTimeout({ ok: false, error: { message: 'adb timed out after 15000ms' } }), false);
  assert.equal(isXcrunLaunchTimeout(opened), false);
});

test('an iOS open that times out in xcrun is launched once more, and that result is returned', async () => {
  const { calls, run } = scripted([timeout, opened]);
  assert.deepEqual(await withIosLaunchRetry(open, run), opened);
  assert.equal(calls.count, 2);
});

test('a second timeout fails the launch: there is no third attempt', async () => {
  const { calls, run } = scripted([timeout, timeout, opened]);
  assert.deepEqual(await withIosLaunchRetry(open, run), timeout);
  assert.equal(calls.count, 2);
});

test('any other failure, or the timeout on another command or platform, is returned at once', async () => {
  for (const [request, outcome] of [
    [open, crash],
    [{ platform: 'ios', command: 'snapshot' }, timeout],
    [{ platform: 'android', command: 'open' }, timeout],
  ] as const) {
    const { calls, run } = scripted([outcome, opened]);
    assert.deepEqual(await withIosLaunchRetry(request, run), outcome);
    assert.equal(calls.count, 1);
  }
});

test('a launch that succeeds runs once', async () => {
  const { calls, run } = scripted([opened]);
  assert.deepEqual(await withIosLaunchRetry(open, run), opened);
  assert.equal(calls.count, 1);
});
