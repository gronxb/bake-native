import { describe, expect, test, vi } from 'vitest';
import type { EngineSnapshot, OperationContext, SemanticNode } from '@e2e-dev/core/engine';
import type { MacInputDriver } from './driver.ts';
import { bakeMacosEngine, MACOS_POINTER_ACTIONS } from './engine.ts';

const ctx: OperationContext = {
  signal: new AbortController().signal,
  timeoutMs: 3000,
  runId: 'run-1',
  attemptId: 'attempt-1',
  origin: 'test',
};

const buttonNode: SemanticNode = {
  ref: { id: 'n1', revision: '1' },
  role: 'button',
  name: 'Behind',
  testId: 'behind-btn',
  rect: { x: 24, y: 440, width: 80, height: 36 },
};

const snapshot: EngineSnapshot = {
  root: {
    ref: { id: 'root', revision: '1' },
    role: 'window',
    rect: { x: 0, y: 0, width: 1024, height: 802 },
    children: [buttonNode],
  },
  viewport: { width: 1024, height: 802 },
};

function makeDriver(): MacInputDriver & {
  hitTest: ReturnType<typeof vi.fn>;
  click: ReturnType<typeof vi.fn>;
  wheel: ReturnType<typeof vi.fn>;
  move: ReturnType<typeof vi.fn>;
  drag: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
} {
  const result = {
    pid: 100,
    windowNumber: 77,
    bounds: { x: 100, y: 100, width: 1024, height: 802 },
    cursorBefore: { x: 500, y: 500 },
    cursorAfter: { x: 500, y: 500 },
  };
  return {
    activate: vi.fn().mockResolvedValue({ pid: 100, windowNumber: 77, bounds: result.bounds, isActive: true }),
    hitTest: vi.fn().mockResolvedValue({
      appPid: 100,
      ownerPid: 100,
      ownerAppName: 'BakeNative E2E',
      chain: [
        {
          role: 'AXButton',
          title: 'Behind',
          identifier: 'behind-btn',
          frame: { x: 24, y: 440, width: 80, height: 36 },
        },
        { role: 'AXWindow', title: 'BakeNative Desktop' },
      ],
    }),
    cursorPosition: vi.fn().mockResolvedValue({ x: 500, y: 500 }),
    click: vi.fn().mockResolvedValue(result),
    wheel: vi.fn().mockResolvedValue(result),
    move: vi.fn().mockResolvedValue(result),
    drag: vi.fn().mockResolvedValue(result),
    close: vi.fn(),
  };
}

function makeBase() {
  return {
    name: 'desktop',
    version: '0.1.1',
    spiVersion: 1,
    platform: 'macos',
    workers: 1,
    actions: [
      'tap',
      'secondaryTap',
      'fill',
      'clear',
      'check',
      'uncheck',
      'focus',
      'scrollIntoView',
      'selectOption',
      'swipe',
      'press',
    ],
    observe: vi.fn().mockResolvedValue(snapshot),
    locate: vi.fn().mockResolvedValue([buttonNode]),
    perform: vi.fn().mockResolvedValue(undefined),
    session: { restart: vi.fn().mockResolvedValue(undefined) },
    endAttempt: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn().mockResolvedValue(undefined),
  };
}

describe('bakeMacosEngine', () => {
  test('activates, runs pre-tap occlusion check, and posts real click without calling base AX tap', async () => {
    const base = makeBase();
    const driver = makeDriver();
    const engine = bakeMacosEngine({
      appPath: '/tmp/BakeNative E2E.app',
      base,
      driver,
      pause: async () => {},
    });

    await engine.locate(
      { kind: 'query', query: { kind: 'role', value: { kind: 'string', value: 'button', exact: true } } },
      ctx,
    );
    await engine.perform(buttonNode.ref, { kind: 'tap' }, ctx);

    expect(driver.hitTest).toHaveBeenCalledWith(
      { appPath: '/tmp/BakeNative E2E.app', viewportWidth: 1024, viewportHeight: 802 },
      { x: 64, y: 458 },
      expect.objectContaining({ activate: true }),
    );
    expect(driver.click).toHaveBeenCalledWith(
      { appPath: '/tmp/BakeNative E2E.app', viewportWidth: 1024, viewportHeight: 802 },
      { x: 64, y: 458 },
      expect.objectContaining({ button: 'left', clickCount: 1, activate: true }),
    );
    expect(base.perform).not.toHaveBeenCalled();
  });

  test('fails loudly on occluded target and NEVER falls back to AXPress', async () => {
    const base = makeBase();
    const driver = makeDriver();
    driver.hitTest.mockResolvedValue({
      appPid: 100,
      ownerPid: 100,
      ownerAppName: 'BakeNative E2E',
      chain: [
        {
          role: 'AXGroup',
          description: 'Modal backdrop',
          identifier: 'overlay-cover',
          frame: { x: 0, y: 0, width: 1024, height: 802 },
        },
        { role: 'AXWindow', title: 'BakeNative Desktop' },
      ],
    });
    const engine = bakeMacosEngine({
      appPath: '/tmp/BakeNative E2E.app',
      base,
      driver,
      pause: async () => {},
    });

    await engine.locate(
      { kind: 'query', query: { kind: 'testId', value: { kind: 'string', value: 'behind-btn', exact: true } } },
      ctx,
    );
    await expect(engine.perform(buttonNode.ref, { kind: 'tap' }, ctx)).rejects.toMatchObject({
      code: 'NOT_ACTIONABLE',
      retryable: false,
      message: expect.stringContaining('overlay-cover'),
    });
    expect(driver.click).not.toHaveBeenCalled();
    expect(base.perform).not.toHaveBeenCalled();
  });

  test('keeps accessibility actions (fill, selectOption, focus, check) on base.perform', async () => {
    const base = makeBase();
    const driver = makeDriver();
    const engine = bakeMacosEngine({
      appPath: '/tmp/BakeNative E2E.app',
      base,
      driver,
      pause: async () => {},
    });

    await engine.perform(buttonNode.ref, { kind: 'fill', value: 'hello' }, ctx);
    await engine.perform(buttonNode.ref, { kind: 'selectOption', value: { label: 'Dark mode' } }, ctx);
    expect(base.perform).toHaveBeenCalledTimes(2);
    expect(driver.click).not.toHaveBeenCalled();
  });

  test('supports performAt for tap, secondaryTap, doubleTap, hover, swipe (wheel), swipeTo, and dragTo', async () => {
    const base = makeBase();
    const driver = makeDriver();
    const engine = bakeMacosEngine({
      appPath: '/tmp/BakeNative E2E.app',
      base,
      driver,
      pause: async () => {},
    });

    expect(engine.pointerActions).toEqual([...MACOS_POINTER_ACTIONS]);
    await engine.performAt!({ x: 50, y: 441 }, { kind: 'tap' }, ctx);
    await engine.performAt!({ x: 50, y: 441 }, { kind: 'secondaryTap' }, ctx);
    await engine.performAt!({ x: 50, y: 441 }, { kind: 'doubleTap' }, ctx);
    await engine.performAt!({ x: 50, y: 441 }, { kind: 'hover' }, ctx);
    await engine.performAt!({ x: 150, y: 200 }, { kind: 'swipe', direction: 'down', momentum: 'none' }, ctx);
    await engine.performAt!({ x: 10, y: 400 }, { kind: 'swipeTo', target: { x: 10, y: 100 }, durationMs: 450 }, ctx);
    await engine.performAt!({ x: 10, y: 100 }, { kind: 'dragTo', target: { x: 10, y: 400 } }, ctx);

    expect(driver.click).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      { x: 50, y: 441 },
      expect.objectContaining({ button: 'left', clickCount: 1 }),
    );
    expect(driver.click).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      { x: 50, y: 441 },
      expect.objectContaining({ button: 'right', clickCount: 1 }),
    );
    expect(driver.click).toHaveBeenNthCalledWith(
      3,
      expect.anything(),
      { x: 50, y: 441 },
      expect.objectContaining({ button: 'left', clickCount: 2 }),
    );
    expect(driver.move).toHaveBeenCalledWith(expect.anything(), { x: 50, y: 441 }, expect.anything());
    expect(driver.wheel).toHaveBeenCalledWith(
      expect.anything(),
      { x: 150, y: 200 },
      expect.objectContaining({ dx: 0, dy: expect.any(Number) }),
      expect.anything(),
    );
    expect(driver.drag).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      { x: 10, y: 400 },
      { x: 10, y: 100 },
      expect.objectContaining({ durationMs: 450, holdMs: 0 }),
    );
    expect(driver.drag).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      { x: 10, y: 100 },
      { x: 10, y: 400 },
      expect.objectContaining({ durationMs: 300, holdMs: 250 }),
    );
  });

  test('closes helper process cleanly on endAttempt and dispose', async () => {
    const base = makeBase();
    const driver = makeDriver();
    const engine = bakeMacosEngine({
      appPath: '/tmp/BakeNative E2E.app',
      base,
      driver,
      pause: async () => {},
    });
    await engine.endAttempt!(ctx as any);
    await engine.dispose!(ctx as any);
    expect(driver.close).toHaveBeenCalledTimes(2);
  });
});
