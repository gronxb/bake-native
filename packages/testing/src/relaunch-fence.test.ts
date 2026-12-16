import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  type CliOutcome,
  RELAUNCH_FENCE_ATTEMPTS,
  isForegroundFenceTimeout,
  withRelaunchFenceRetry,
} from './relaunch-fence.ts';

// agent-device 0.22.4's error for a close whose foreground probe ran out of its 2 s budget.
const fence: CliOutcome = {
  ok: false,
  error: {
    code: 'COMMAND_FAILED',
    message: 'Android app com.example remained foreground after close',
    details: { reason: 'android-app-close-timeout', phase: 'foreground', timeoutMs: 2000 },
  },
};
const exitFence: CliOutcome = {
  ok: false,
  error: {
    code: 'COMMAND_FAILED',
    message: 'Android app com.example process that ran before close did not exit',
    details: { reason: 'android-app-close-timeout', phase: 'exit' },
  },
};
const opened: CliOutcome = { ok: true, data: { appBundleId: 'com.example' } };
const relaunch = { platform: 'android', command: 'open', flags: { relaunch: true } };

function scripted(outcomes: CliOutcome[]) {
  const calls = { count: 0 };
  return { calls, run: async () => outcomes[Math.min(calls.count++, outcomes.length - 1)] };
}

test('the foreground fence timeout is recognised by its reason or, without details, its message', () => {
  assert.equal(isForegroundFenceTimeout(fence), true);
  assert.equal(isForegroundFenceTimeout({ ok: false, error: { message: fence.error.message } }), true);
  // The raw CLI failure the bridge falls back to when no JSON was printed.
  assert.equal(
    isForegroundFenceTimeout({
      ok: false,
      error: { code: 'COMMAND_FAILED', message: `Command failed: agent-device open\n${fence.error.message}` },
    }),
    true,
  );
  assert.equal(isForegroundFenceTimeout(exitFence), false);
  assert.equal(isForegroundFenceTimeout({ ok: false, error: { message: 'Could not read process state' } }), false);
  assert.equal(isForegroundFenceTimeout(opened), false);
});

test('an Android relaunch that hits the foreground fence is opened again', async () => {
  const { calls, run } = scripted([fence, opened]);
  const lines: string[] = [];
  assert.deepEqual(await withRelaunchFenceRetry(relaunch, run, { pauseMs: 0, log: (l) => lines.push(l) }), opened);
  assert.equal(calls.count, 2);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /remained foreground after close; retrying \(2\/3\)/);
});

test('the retry stops after its attempts and answers the last failure', async () => {
  const { calls, run } = scripted([fence]);
  assert.deepEqual(await withRelaunchFenceRetry(relaunch, run, { pauseMs: 0 }), fence);
  assert.equal(calls.count, RELAUNCH_FENCE_ATTEMPTS);
});

test('other failures, other commands and other platforms are answered at once', async () => {
  for (const [request, outcome] of [
    [relaunch, exitFence],
    [relaunch, { ok: false, error: { code: 'COMMAND_FAILED', message: 'App not installed' } }],
    [{ platform: 'android', command: 'open', flags: {} }, fence],
    [{ platform: 'android', command: 'close', flags: { relaunch: true } }, fence],
    [{ platform: 'ios', command: 'open', flags: { relaunch: true } }, fence],
  ] as const) {
    const { calls, run } = scripted([outcome as CliOutcome, opened]);
    assert.deepEqual(await withRelaunchFenceRetry(request, run, { pauseMs: 0 }), outcome);
    assert.equal(calls.count, 1, JSON.stringify(request));
  }
});

test('a relaunch that succeeds the first time runs once', async () => {
  const { calls, run } = scripted([opened]);
  assert.deepEqual(await withRelaunchFenceRetry(relaunch, run, { pauseMs: 0 }), opened);
  assert.equal(calls.count, 1);
});
