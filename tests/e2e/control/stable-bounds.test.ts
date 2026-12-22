import assert from 'node:assert/strict';
import {
  defineEngine,
  EngineError,
  type LocatorAction,
  type LocatorExpression,
  type NodeRef,
  type OperationContext,
  type SemanticNode,
} from '@e2e-dev/core/engine';
import { describe, expect, test, vi } from 'vitest';
import { singleSimulator } from './ios-policy.ts';
import {
  boundsCenter,
  type BoundsRect,
  type BoundsSample,
  DEFAULT_SETTLE_INTERVAL_MS,
  DEFAULT_TOLERANCE_PX,
  formatRect,
  hasValidBounds,
  rectsMatch,
  StableBoundsError,
  waitForStableBounds,
} from './stable-bounds.ts';
import { describeNodeLabel, STABLE_BOUNDS_ACTIONS, withStableTap, withStableTapTarget } from './stable-tap.ts';

function fakeClock(startMs = 1_000) {
  let time = startMs;
  const sleeps: number[] = [];
  return {
    now: () => time,
    advance: (ms: number) => {
      time += ms;
    },
    sleep: async (ms: number, signal?: AbortSignal) => {
      sleeps.push(ms);
      if (signal?.aborted) return;
      time += ms;
    },
    sleeps,
  };
}

const displayNameExpr: LocatorExpression = {
  kind: 'query',
  query: {
    kind: 'role',
    value: { kind: 'string', value: 'textbox', exact: true },
    name: { kind: 'string', value: 'Display name', exact: false },
  },
};

function opContext(overrides: Partial<OperationContext> = {}): OperationContext {
  return {
    signal: new AbortController().signal,
    timeoutMs: 10_000,
    runId: 'run-1',
    attemptId: 'attempt-1',
    origin: 'test',
    ...overrides,
  };
}

function makeNode(id: string, rect?: BoundsRect, extra: Partial<SemanticNode> = {}): SemanticNode {
  return {
    ref: { id, revision: '1' },
    role: 'textbox',
    name: 'Display name',
    ...(rect ? { rect } : {}),
    ...extra,
  };
}

describe('pure bounds helpers', () => {
  test('hasValidBounds accepts positive finite boxes and rejects zero, negative, NaN, or missing boxes', () => {
    expect(hasValidBounds({ x: 0, y: 0, width: 100, height: 40 })).toBe(true);
    expect(hasValidBounds(undefined)).toBe(false);
    expect(hasValidBounds(null)).toBe(false);
    expect(hasValidBounds({ x: 0, y: 0, width: 0, height: 40 })).toBe(false);
    expect(hasValidBounds({ x: 0, y: 0, width: 100, height: -1 })).toBe(false);
    expect(hasValidBounds({ x: Number.NaN, y: 0, width: 100, height: 40 })).toBe(false);
    expect(hasValidBounds({ x: 0, y: Number.POSITIVE_INFINITY, width: 100, height: 40 })).toBe(false);
  });

  test('rectsMatch checks x, y, width, height within tolerancePx (default <= 1 px/dp)', () => {
    const base: BoundsRect = { x: 20, y: 1040, width: 350, height: 44 };
    expect(rectsMatch(base, { ...base })).toBe(true);
    expect(rectsMatch(base, { x: 20.8, y: 1039.1, width: 350.5, height: 43.2 })).toBe(true);
    expect(rectsMatch(base, { x: 21, y: 1041, width: 351, height: 45 }, DEFAULT_TOLERANCE_PX)).toBe(true);
    expect(rectsMatch(base, { ...base, x: 21.1 })).toBe(false);
    expect(rectsMatch(base, { ...base, y: 1041.2 })).toBe(false);
    expect(rectsMatch(base, { ...base, width: 351.5 })).toBe(false);
    expect(rectsMatch(base, { ...base, height: 42.5 })).toBe(false);
    expect(rectsMatch(base, undefined)).toBe(false);
    expect(rectsMatch(base, base, -1)).toBe(false);
  });

  test('boundsCenter and formatRect compute center coordinates and readable diagnostics', () => {
    const rect: BoundsRect = { x: 20, y: 1040, width: 350, height: 44 };
    expect(boundsCenter(rect)).toEqual({ x: 195, y: 1062 });
    expect(formatRect(rect)).toBe('(x=20, y=1040, w=350, h=44)');
    expect(formatRect({ x: 20.25, y: -0, width: 100.66, height: 44 })).toBe('(x=20.3, y=0, w=100.7, h=44)');
  });
});

describe('waitForStableBounds', () => {
  test('stationary target stabilizes on the second consecutive matching reading with a single settle pause', async () => {
    const clock = fakeClock();
    const settledRect: BoundsRect = { x: 20, y: 1040, width: 350, height: 44 };
    const samples: BoundsSample<string>[] = [
      { rect: settledRect, value: 'ref-1' },
      { rect: { ...settledRect }, value: 'ref-2' },
    ];
    let index = 0;

    const result = await waitForStableBounds({
      label: 'textbox "Display name"',
      now: clock.now,
      sleep: clock.sleep,
      read: async () => samples[index++],
    });

    expect(result).toEqual({
      value: 'ref-2',
      rect: settledRect,
      center: { x: 195, y: 1062 },
      reads: 2,
      elapsedMs: DEFAULT_SETTLE_INTERVAL_MS,
    });
    expect(clock.sleeps).toEqual([DEFAULT_SETTLE_INTERVAL_MS]);
  });

  test('with an initial sample, stationary target performs only one confirmation read', async () => {
    const clock = fakeClock();
    const settledRect: BoundsRect = { x: 20, y: 1040, width: 350, height: 44 };
    const read = vi.fn(async () => ({ rect: { ...settledRect, y: 1040.5 }, value: 'ref-confirmed' }));

    const result = await waitForStableBounds({
      initial: { rect: settledRect, value: 'ref-initial' },
      read,
      now: clock.now,
      sleep: clock.sleep,
    });

    expect(read).toHaveBeenCalledTimes(1);
    expect(clock.sleeps).toEqual([DEFAULT_SETTLE_INTERVAL_MS]);
    expect(result.value).toBe('ref-confirmed');
    expect(result.reads).toBe(2);
    expect(result.center).toEqual({ x: 195, y: 1062.5 });
  });

  test('moving bottom sheet (y=1165 -> 1090 -> 1040 -> 1040) waits until 1040 repeats and returns settled center', async () => {
    const clock = fakeClock();
    const frames: BoundsSample<string>[] = [
      { rect: { x: 20, y: 1165, width: 350, height: 44 }, value: 'ref-frame-1' },
      { rect: { x: 20, y: 1090, width: 350, height: 44 }, value: 'ref-frame-2' },
      { rect: { x: 20, y: 1040, width: 350, height: 44 }, value: 'ref-frame-3' },
      { rect: { x: 20, y: 1040, width: 350, height: 44 }, value: 'ref-frame-4' },
    ];
    let index = 1;

    const result = await waitForStableBounds({
      initial: frames[0],
      label: 'textbox "Display name"',
      now: clock.now,
      sleep: clock.sleep,
      read: async () => frames[index++],
    });

    expect(result.value).toBe('ref-frame-4');
    expect(result.rect).toEqual({ x: 20, y: 1040, width: 350, height: 44 });
    expect(result.center).toEqual({ x: 195, y: 1062 });
    expect(result.reads).toBe(4);
    expect(clock.sleeps).toEqual([50, 50, 50]);
  });

  test('waits when width or height is still animating even if x and y stay fixed', async () => {
    const clock = fakeClock();
    const frames: BoundsSample<string>[] = [
      { rect: { x: 20, y: 200, width: 160, height: 40 }, value: 'r1' },
      { rect: { x: 20, y: 200, width: 160, height: 100 }, value: 'r2' },
      { rect: { x: 20, y: 200, width: 160, height: 160 }, value: 'r3' },
      { rect: { x: 20, y: 200, width: 160, height: 160 }, value: 'r4' },
    ];
    let index = 0;

    const result = await waitForStableBounds({
      read: async () => frames[index++],
      now: clock.now,
      sleep: clock.sleep,
    });

    expect(result.value).toBe('r4');
    expect(result.rect.height).toBe(160);
    expect(result.center).toEqual({ x: 100, y: 280 });
  });

  test('target that disappears while moving fails cleanly without returning stale coordinates', async () => {
    const clock = fakeClock();
    const frames: Array<BoundsSample<string> | null> = [
      { rect: { x: 20, y: 1165, width: 350, height: 44 }, value: 'r1' },
      { rect: { x: 20, y: 1090, width: 350, height: 44 }, value: 'r2' },
      null,
    ];
    let index = 1;

    await expect(
      waitForStableBounds({
        initial: frames[0]!,
        label: 'textbox "Display name"',
        now: clock.now,
        sleep: clock.sleep,
        read: async () => frames[index++],
      }),
    ).rejects.toSatisfy((error: unknown) => {
      assert.ok(error instanceof StableBoundsError);
      assert.equal(error.reason, 'disappeared');
      assert.equal(error.reads, 3);
      assert.deepEqual(error.previousRect, { x: 20, y: 1090, width: 350, height: 44 });
      assert.match(error.message, /Display name.*disappeared.*\(x=20, y=1090, w=350, h=44\)/);
      return true;
    });
  });

  test('target whose bounds collapse to zero area fails cleanly as disappeared', async () => {
    const clock = fakeClock();
    await expect(
      waitForStableBounds({
        initial: { rect: { x: 20, y: 400, width: 100, height: 40 }, value: 'r1' },
        read: async () => ({ rect: { x: 20, y: 400, width: 0, height: 40 }, value: 'r2' }),
        now: clock.now,
        sleep: clock.sleep,
      }),
    ).rejects.toMatchObject({ name: 'StableBoundsError', reason: 'disappeared' });
  });

  test('oscillating target that never stabilizes hits timeout and names the last two observed rects', async () => {
    const clock = fakeClock();
    const rectA: BoundsRect = { x: 20, y: 100, width: 120, height: 40 };
    const rectB: BoundsRect = { x: 20, y: 180, width: 120, height: 40 };
    let toggle = false;

    await expect(
      waitForStableBounds({
        initial: { rect: rectA, value: 'a' },
        label: 'button "Oscillating"',
        settleIntervalMs: 50,
        timeoutMs: 200,
        now: clock.now,
        sleep: clock.sleep,
        read: async () => {
          toggle = !toggle;
          return toggle ? { rect: rectB, value: 'b' } : { rect: rectA, value: 'a' };
        },
      }),
    ).rejects.toSatisfy((error: unknown) => {
      assert.ok(error instanceof StableBoundsError);
      assert.equal(error.reason, 'unstable');
      assert.equal(error.elapsedMs, 200);
      assert.deepEqual(error.previousRect, rectB);
      assert.deepEqual(error.lastRect, rectA);
      assert.match(error.message, /Oscillating/);
      assert.match(error.message, /did not stabilize within 200ms/);
      assert.match(error.message, /\(x=20, y=180, w=120, h=40\) -> \(x=20, y=100, w=120, h=40\)/);
      return true;
    });
  });

  test('succeeds if stability is confirmed on a slow final reading that crosses timeoutMs', async () => {
    const clock = fakeClock();
    const settledRect: BoundsRect = { x: 10, y: 500, width: 200, height: 44 };

    const result = await waitForStableBounds({
      initial: { rect: settledRect, value: 'r1' },
      settleIntervalMs: 50,
      timeoutMs: 100,
      now: clock.now,
      sleep: clock.sleep,
      read: async () => {
        clock.advance(250);
        return { rect: settledRect, value: 'r2' };
      },
    });

    expect(result.value).toBe('r2');
    expect(result.reads).toBe(2);
  });

  test('cancels immediately when AbortSignal is aborted before or during sleep', async () => {
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    const read = vi.fn(async () => ({ rect: { x: 0, y: 0, width: 10, height: 10 }, value: 'v' }));

    await expect(waitForStableBounds({ read, signal: alreadyAborted.signal })).rejects.toMatchObject({
      name: 'StableBoundsError',
      reason: 'aborted',
    });
    expect(read).not.toHaveBeenCalled();

    const midFlight = new AbortController();
    const clock = fakeClock();
    await expect(
      waitForStableBounds({
        initial: { rect: { x: 0, y: 0, width: 10, height: 10 }, value: 'v1' },
        read,
        signal: midFlight.signal,
        now: clock.now,
        sleep: async () => {
          midFlight.abort();
        },
      }),
    ).rejects.toMatchObject({ name: 'StableBoundsError', reason: 'aborted' });
    expect(read).not.toHaveBeenCalled();
  });

  test('rejects negative or non-finite timing/tolerance options', async () => {
    const read = async () => ({ rect: { x: 0, y: 0, width: 10, height: 10 }, value: 'v' });
    await expect(waitForStableBounds({ read, settleIntervalMs: -1 })).rejects.toThrow(RangeError);
    await expect(waitForStableBounds({ read, tolerancePx: Number.NaN })).rejects.toThrow(RangeError);
    await expect(waitForStableBounds({ read, timeoutMs: -50 })).rejects.toThrow(RangeError);
  });
});

describe('withStableTap engine wrapper', () => {
  function mockNativeEngine(
    platform: 'ios' | 'android' | 'macos' | 'windows',
    locateFrames: readonly (readonly SemanticNode[])[],
  ) {
    let frameIndex = 0;
    const tappedNodes: SemanticNode[] = [];
    const byId = new Map<string, SemanticNode>();
    const performCalls: Array<{ ref: NodeRef; action: LocatorAction; op: OperationContext }> = [];

    const locate = vi.fn(async (_expr: LocatorExpression, _op: OperationContext) => {
      const frame = locateFrames[Math.min(frameIndex, locateFrames.length - 1)];
      frameIndex += 1;
      for (const node of frame) byId.set(node.ref.id, node);
      return frame;
    });

    const perform = vi.fn(async (ref: NodeRef, action: LocatorAction, op: OperationContext) => {
      performCalls.push({ ref, action, op });
      const resolved = byId.get(ref.id);
      if (resolved) tappedNodes.push(resolved);
    });

    const restart = vi.fn(async () => {});
    const endAttempt = vi.fn(async () => {});
    const base = defineEngine({
      name: `mock-${platform}`,
      version: '0.0.1',
      spiVersion: 1,
      platform,
      workers: 2,
      observe: async () => ({
        root: { ref: { id: 'root', revision: '1' }, rect: { x: 0, y: 0, width: 390, height: 844 } },
        viewport: { width: 390, height: 844 },
      }),
      locate,
      actions: [
        'tap',
        'doubleTap',
        'multiTap',
        'secondaryTap',
        'longPress',
        'hover',
        'focus',
        'check',
        'uncheck',
        'fill',
        'clear',
        'press',
        'scrollIntoView',
        'dragTo',
        'swipe',
      ],
      perform,
      session: { restart },
      endAttempt,
    } as any);

    return { base, locate, perform, restart, endAttempt, tappedNodes, performCalls };
  }

  test.each(['ios', 'android', 'macos', 'windows'] as const)(
    '%s: moving Display name bottom sheet (y=1165 -> 1090 -> 1040 -> 1040) taps at settled y=1040, never stale y=1165',
    async (platform) => {
      const clock = fakeClock();
      const { base, locate, perform, tappedNodes } = mockNativeEngine(platform, [
        [makeNode('n1', { x: 20, y: 1165, width: 350, height: 44 })],
        [makeNode('n2', { x: 20, y: 1090, width: 350, height: 44 })],
        [makeNode('n3', { x: 20, y: 1040, width: 350, height: 44 })],
        [makeNode('n4', { x: 20, y: 1040, width: 350, height: 44 })],
      ]);
      const engine = withStableTap(base, { now: clock.now, sleep: clock.sleep });
      const ctx = opContext();

      const [initial] = await engine.locate!(displayNameExpr, ctx);
      expect(initial.rect?.y).toBe(1165);

      await engine.perform!(initial.ref, { kind: 'tap' }, ctx);

      expect(locate).toHaveBeenCalledTimes(4);
      expect(perform).toHaveBeenCalledTimes(1);
      expect(perform.mock.calls[0][0]).toEqual({ id: 'n4', revision: '1' });
      expect(tappedNodes).toHaveLength(1);
      expect(tappedNodes[0].rect).toEqual({ x: 20, y: 1040, width: 350, height: 44 });
      expect(boundsCenter(tappedNodes[0].rect!)).toEqual({ x: 195, y: 1062 });
      expect(clock.sleeps).toEqual([50, 50, 50]);
    },
  );

  test('stationary target taps after only one settle confirmation read (zero arbitrary 500ms delay)', async () => {
    const clock = fakeClock();
    const rect: BoundsRect = { x: 20, y: 300, width: 200, height: 44 };
    const { base, locate, perform } = mockNativeEngine('android', [
      [makeNode('n1', rect, { role: 'button', name: 'Save' })],
      [makeNode('n2', rect, { role: 'button', name: 'Save' })],
    ]);
    const engine = withStableTap(base, { now: clock.now, sleep: clock.sleep });
    const ctx = opContext();

    const [node] = await engine.locate!(displayNameExpr, ctx);
    await engine.perform!(node.ref, { kind: 'tap' }, ctx);

    expect(locate).toHaveBeenCalledTimes(2);
    expect(clock.sleeps).toEqual([50]);
    expect(perform).toHaveBeenCalledTimes(1);
    expect(perform.mock.calls[0][0]).toEqual({ id: 'n2', revision: '1' });
  });

  test('target that disappears while moving fails cleanly with retryable NODE_STALE and never taps stale coords', async () => {
    const clock = fakeClock();
    const { base, perform } = mockNativeEngine('ios', [
      [makeNode('n1', { x: 20, y: 1165, width: 350, height: 44 })],
      [makeNode('n2', { x: 20, y: 1090, width: 350, height: 44 })],
      [],
    ]);
    const engine = withStableTap(base, { now: clock.now, sleep: clock.sleep });
    const ctx = opContext();

    const [node] = await engine.locate!(displayNameExpr, ctx);
    await expect(engine.perform!(node.ref, { kind: 'tap' }, ctx)).rejects.toSatisfy((error: unknown) => {
      assert.ok(error instanceof EngineError);
      assert.equal(error.code, 'NODE_STALE');
      assert.equal(error.retryable, true);
      assert.match(error.message, /Display name.*disappeared/);
      return true;
    });
    expect(perform).not.toHaveBeenCalled();
  });

  test('target that becomes ambiguous while moving fails cleanly with retryable NODE_STALE and never guesses', async () => {
    const clock = fakeClock();
    const { base, perform } = mockNativeEngine('android', [
      [makeNode('n1', { x: 20, y: 1165, width: 350, height: 44 })],
      [
        makeNode('n2', { x: 20, y: 1090, width: 350, height: 44 }),
        makeNode('n3', { x: 20, y: 200, width: 350, height: 44 }),
      ],
    ]);
    const engine = withStableTap(base, { now: clock.now, sleep: clock.sleep });
    const ctx = opContext();

    const [node] = await engine.locate!(displayNameExpr, ctx);
    await expect(engine.perform!(node.ref, { kind: 'tap' }, ctx)).rejects.toMatchObject({
      code: 'NODE_STALE',
      retryable: true,
      message: expect.stringContaining('became ambiguous (2 matches)'),
    });
    expect(perform).not.toHaveBeenCalled();
  });

  test('oscillating target fails closed with non-retryable NOT_ACTIONABLE naming the last two observed rects', async () => {
    const clock = fakeClock();
    const { base, perform } = mockNativeEngine('macos', [
      [makeNode('n1', { x: 20, y: 100, width: 100, height: 40 })],
      [makeNode('n2', { x: 20, y: 180, width: 100, height: 40 })],
      [makeNode('n3', { x: 20, y: 100, width: 100, height: 40 })],
      [makeNode('n4', { x: 20, y: 180, width: 100, height: 40 })],
      [makeNode('n5', { x: 20, y: 100, width: 100, height: 40 })],
    ]);
    const engine = withStableTap(base, { timeoutMs: 200, settleIntervalMs: 50, now: clock.now, sleep: clock.sleep });
    const ctx = opContext();

    const [node] = await engine.locate!(displayNameExpr, ctx);
    await expect(engine.perform!(node.ref, { kind: 'tap' }, ctx)).rejects.toMatchObject({
      code: 'NOT_ACTIONABLE',
      retryable: false,
      message: expect.stringMatching(
        /did not stabilize within 200ms.*\(x=20, y=180, w=100, h=40\) -> \(x=20, y=100, w=100, h=40\)/,
      ),
    });
    expect(perform).not.toHaveBeenCalled();
  });

  test('aborted signal maps cleanly to non-retryable CANCELLED without dispatching perform', async () => {
    const clock = fakeClock();
    const { base, perform } = mockNativeEngine('ios', [[makeNode('n1', { x: 20, y: 300, width: 100, height: 40 })]]);
    const controller = new AbortController();
    const engine = withStableTap(base, {
      now: clock.now,
      sleep: async () => {
        controller.abort();
      },
    });
    const ctx = opContext({ signal: controller.signal });

    const [node] = await engine.locate!(displayNameExpr, ctx);
    await expect(engine.perform!(node.ref, { kind: 'tap' }, ctx)).rejects.toMatchObject({
      code: 'CANCELLED',
      retryable: false,
    });
    expect(perform).not.toHaveBeenCalled();
  });

  test('dragTo stabilizes both source and destination refs before dispatching', async () => {
    const clock = fakeClock();
    const sourceExpr: LocatorExpression = {
      kind: 'query',
      query: { kind: 'testId', value: { kind: 'string', value: 'card', exact: true } },
    };
    const destExpr: LocatorExpression = {
      kind: 'query',
      query: { kind: 'testId', value: { kind: 'string', value: 'slot', exact: true } },
    };
    const queues = new Map<LocatorExpression, SemanticNode[]>([
      [
        sourceExpr,
        [
          makeNode('src-1', { x: 10, y: 100, width: 80, height: 80 }, { testId: 'card', name: undefined }),
          makeNode('src-2', { x: 10, y: 120, width: 80, height: 80 }, { testId: 'card', name: undefined }),
          makeNode('src-3', { x: 10, y: 120, width: 80, height: 80 }, { testId: 'card', name: undefined }),
        ],
      ],
      [
        destExpr,
        [
          makeNode('dst-1', { x: 10, y: 400, width: 80, height: 80 }, { testId: 'slot', name: undefined }),
          makeNode('dst-2', { x: 10, y: 400, width: 80, height: 80 }, { testId: 'slot', name: undefined }),
        ],
      ],
    ]);
    const perform = vi.fn(async (_ref: NodeRef, _action: LocatorAction) => {});
    const base = defineEngine({
      name: 'mock-drag',
      version: '0.0.1',
      spiVersion: 1,
      platform: 'macos',
      observe: async () => ({
        root: { ref: { id: 'root', revision: '1' } },
        viewport: { width: 400, height: 800 },
      }),
      locate: async (expr: LocatorExpression) => {
        const list = queues.get(expr)!;
        const next = list.length > 1 ? list.shift()! : list[0];
        return [next];
      },
      actions: ['dragTo'],
      perform,
    } as any);
    const engine = withStableTap(base, { now: clock.now, sleep: clock.sleep });
    const ctx = opContext();

    const [src] = await engine.locate!(sourceExpr, ctx);
    const [dst] = await engine.locate!(destExpr, ctx);
    await engine.perform!(src.ref, { kind: 'dragTo', target: dst.ref }, ctx);

    expect(perform).toHaveBeenCalledTimes(1);
    expect(perform.mock.calls[0][0]).toEqual({ id: 'src-3', revision: '1' });
    expect(perform.mock.calls[0][1]).toEqual({ kind: 'dragTo', target: { id: 'dst-2', revision: '1' } });
  });

  test('root actions, non-pointer actions, bounds-less UIA nodes, and untracked refs pass straight through', async () => {
    const clock = fakeClock();
    const { base, locate, perform } = mockNativeEngine('windows', [
      [makeNode('no-box', undefined, { role: 'button', name: 'OK' })],
      [makeNode('with-box', { x: 10, y: 10, width: 80, height: 32 }, { role: 'textbox', name: 'Name' })],
    ]);
    const engine = withStableTap(base, { now: clock.now, sleep: clock.sleep });
    const ctx = opContext();

    // 1. Root swipe skips bounds check.
    await engine.perform!({ id: 'root', revision: '1' }, { kind: 'swipe', direction: 'down' }, ctx);
    // 2. Bounds-less UIA pattern node skips bounds check.
    const [noBox] = await engine.locate!(displayNameExpr, ctx);
    await engine.perform!(noBox.ref, { kind: 'tap' }, ctx);
    // 3. Non-coordinate action (`press`) skips bounds check even when tracked with bounds.
    const [withBox] = await engine.locate!(displayNameExpr, ctx);
    await engine.perform!(withBox.ref, { kind: 'press', key: 'Enter' }, ctx);
    // 4. Untracked ref (e.g. from observe() in agent mode) passes straight through.
    await engine.perform!({ id: 'agent-ref', revision: 'obs:1' }, { kind: 'tap' }, ctx);

    expect(locate).toHaveBeenCalledTimes(2);
    expect(clock.sleeps).toEqual([]);
    expect(perform).toHaveBeenCalledTimes(4);
  });

  test('lifecycle hooks clear tracked locator cache and target wrapper preserves engine brand and workers', async () => {
    const clock = fakeClock();
    const { base, locate, perform, restart, endAttempt } = mockNativeEngine('ios', [
      [makeNode('n1', { x: 20, y: 300, width: 100, height: 40 })],
    ]);
    const target = withStableTapTarget(singleSimulator({ name: 'ios', engine: base, app: { bundleId: 'app' } }), {
      now: clock.now,
      sleep: clock.sleep,
    });

    expect((target.engine as any)[Symbol.for('e2e.engine.v1')]).toBe(true);
    expect(target.engine.workers).toBe(1);
    expect(STABLE_BOUNDS_ACTIONS.has('tap')).toBe(true);
    expect(STABLE_BOUNDS_ACTIONS.has('focus')).toBe(true);
    expect(describeNodeLabel(makeNode('n1', undefined, { testId: 'name-input' }))).toBe(
      'textbox "Display name" #name-input',
    );

    const ctx = opContext();
    const [node] = await target.engine.locate!(displayNameExpr, ctx);
    await target.engine.session!.restart!(ctx);
    expect(restart).toHaveBeenCalledTimes(1);

    // After restart, the old tracked entry was cleared, so perform passes through without re-locating stale expr.
    await target.engine.perform!(node.ref, { kind: 'tap' }, ctx);
    expect(locate).toHaveBeenCalledTimes(1);
    expect(perform).toHaveBeenCalledTimes(1);

    await target.engine.endAttempt!(ctx as any);
    expect(endAttempt).toHaveBeenCalledTimes(1);
  });
});
