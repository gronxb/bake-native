import { expect, test, vi } from 'vitest';
import type { MacInputDriver } from '@bake-native/testing/macos-engine';
import { macosTarget } from './macos.ts';

const context = {
  signal: new AbortController().signal,
  timeoutMs: 3000,
  runId: 'run',
  attemptId: 'one',
  origin: 'test',
} as const;

function makeDriver(): MacInputDriver & {
  click: ReturnType<typeof vi.fn>;
  wheel: ReturnType<typeof vi.fn>;
  move: ReturnType<typeof vi.fn>;
  drag: ReturnType<typeof vi.fn>;
  hitTest: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
} {
  const ok = {
    pid: 10,
    windowNumber: 123,
    bounds: { x: 0, y: 0, width: 1024, height: 802 },
    cursorBefore: { x: 400, y: 400 },
    cursorAfter: { x: 400, y: 400 },
  };
  return {
    activate: vi.fn().mockResolvedValue({ pid: 10, windowNumber: 123, bounds: ok.bounds, isActive: true }),
    hitTest: vi.fn().mockResolvedValue({ appPid: 10, ownerPid: 10, chain: [] }),
    cursorPosition: vi.fn().mockResolvedValue({ x: 400, y: 400 }),
    click: vi.fn().mockResolvedValue(ok),
    wheel: vi.fn().mockResolvedValue(ok),
    move: vi.fn().mockResolvedValue(ok),
    drag: vi.fn().mockResolvedValue(ok),
    close: vi.fn(),
  };
}

test('macOS target exposes window-addressed pointer actions and dispatches tap, secondaryTap, swipeTo, and dragTo', async () => {
  const driver = makeDriver();
  const { app, engine } = macosTarget({ driver, pause: async () => {} });
  const from = { x: 10.5, y: 463 };
  const target = { x: 10.5, y: 157 };

  expect(engine.pointerActions).toEqual(
    expect.arrayContaining(['tap', 'doubleTap', 'secondaryTap', 'hover', 'swipe', 'swipeTo', 'dragTo']),
  );

  await engine.performAt!(from, { kind: 'tap' }, context);
  await engine.performAt!(from, { kind: 'secondaryTap' }, context);
  await engine.performAt!(from, { kind: 'swipeTo', target, durationMs: 450 }, context);
  await engine.performAt!(target, { kind: 'dragTo', target: from }, context);

  expect(driver.click).toHaveBeenNthCalledWith(
    1,
    { appPath: app.appPath },
    from,
    expect.objectContaining({ button: 'left', clickCount: 1, activate: true }),
  );
  expect(driver.click).toHaveBeenNthCalledWith(
    2,
    { appPath: app.appPath },
    from,
    expect.objectContaining({ button: 'right', clickCount: 1, activate: true }),
  );
  expect(driver.drag).toHaveBeenNthCalledWith(
    1,
    { appPath: app.appPath },
    from,
    target,
    expect.objectContaining({ durationMs: 450, holdMs: 0, activate: true }),
  );
  expect(driver.drag).toHaveBeenNthCalledWith(
    2,
    { appPath: app.appPath },
    target,
    from,
    expect.objectContaining({ durationMs: 300, holdMs: 250, activate: true }),
  );
});

test('macOS target rejects unsupported pointer action kinds', async () => {
  const driver = makeDriver();
  const { engine } = macosTarget({ driver, pause: async () => {} });
  await expect(engine.performAt!({ x: 50, y: 50 }, { kind: 'longPress' } as any, context)).rejects.toMatchObject({
    code: 'UNSUPPORTED_CAPABILITY',
    retryable: false,
  });
});
