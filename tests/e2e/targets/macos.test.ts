import { expect, test, vi } from 'vitest';
import { macosTarget } from './macos.ts';

test('macOS sends taps and the exact swipe path and duration to the test window and holds only for dragTo', async () => {
  const run = vi.fn();
  const { app, engine } = macosTarget(run);
  const context = {
    signal: new AbortController().signal,
    timeoutMs: 3000,
    runId: 'run',
    attemptId: 'one',
    origin: 'test',
  } as const;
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
