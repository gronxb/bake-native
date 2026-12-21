import { expect, test, vi } from 'vitest';
import { macosTarget } from './macos.ts';

const context = {
  signal: new AbortController().signal,
  timeoutMs: 3000,
  runId: 'run',
  attemptId: 'one',
  origin: 'test',
} as const;

test.each(['', 'down', 'up'])(
  'macOS rejects an incomplete tap even when Swift exits successfully (%j)',
  async (stdout) => {
    const { engine } = macosTarget(vi.fn().mockResolvedValue({ stdout }));
    await expect(engine.performAt!({ x: 51.5, y: 335 }, { kind: 'tap' }, context)).rejects.toMatchObject({
      code: 'ACTION_MAY_HAVE_COMMITTED',
      retryable: false,
    });
  },
);

test('macOS sends taps and the exact swipe path and duration to the test window and holds only for dragTo', async () => {
  const run = vi.fn().mockResolvedValue({ stdout: 'down\nup\n' });
  const { app, engine } = macosTarget(run);
  const from = { x: 10.5, y: 463 };
  const target = { x: 10.5, y: 157 };
  expect(engine.pointerActions).toContain('tap');
  await engine.performAt!(from, { kind: 'tap' }, context);
  expect(engine.pointerActions).toContain('swipeTo');
  await engine.performAt!(from, { kind: 'swipeTo', target, durationMs: 450 }, context);
  await engine.performAt!(target, { kind: 'dragTo', target: from }, context);
  expect(run.mock.calls.map(([, args]) => args.slice(1))).toEqual([
    [app.appPath, '10.5', '463', '10.5', '463', '0', '0'],
    [app.appPath, '10.5', '463', '10.5', '157', '450', '0'],
    [app.appPath, '10.5', '157', '10.5', '463', '300', '500'],
  ]);
});
