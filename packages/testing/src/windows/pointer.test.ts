// pnpm exec vitest run packages/testing/src/windows/pointer.test.ts
import { describe, expect, test } from 'vitest';
import { boundIn, createPointer, layoutMoved, SWIPE_SETTLE_MS } from './pointer.ts';
import { CLIENT, CONTENT, fakeSurface, node } from './fake-surface.test.helper.ts';

const save = () => node('n4', { rect: { x: 16, y: 140, width: 64, height: 36 } });

describe('points', () => {
  test("a viewport that is the whole client area: a point is the probe's point", async () => {
    const { surface, sent } = fakeSurface([], { frame: CLIENT });
    await createPointer(surface).click({ x: 10, y: 20 });
    expect(sent).toEqual([{ cmd: 'click', hwnd: 77, x: 10, y: 20 }]);
  });

  test('a viewport below a title bar: every point the probe gets is moved down by the bar', async () => {
    const { surface, sent } = fakeSurface([], { frame: CONTENT });
    const pointer = createPointer(surface);
    await pointer.click({ x: 10, y: 20 }, { button: 'right' });
    await pointer.click({ x: 10, y: 20 }, { count: 2 });
    await pointer.move({ x: 0, y: 0 });
    await pointer.drag({ x: 100, y: 100 }, { x: 100, y: 180 }, 300, 150);
    await pointer.scrollAt({ x: 201, y: 437 }, { x: 0, y: 72 });
    expect(sent).toEqual([
      { cmd: 'click', hwnd: 77, x: 10, y: 54, button: 'right' },
      { cmd: 'click', hwnd: 77, x: 10, y: 54, count: 2 },
      { cmd: 'move', hwnd: 77, x: 0, y: 34 },
      {
        cmd: 'drag',
        hwnd: 77,
        path: [
          { x: 100, y: 134 },
          { x: 100, y: 214 },
        ],
        holdMs: 150,
        stepMs: 30,
      },
      { cmd: 'wheel', hwnd: 77, x: 201, y: 471, dx: 0, dy: -120 },
    ]);
  });
});

describe('the wheel and a drag', () => {
  test('scrolling down turns the wheel toward the user; no distance turns nothing', async () => {
    const { surface, sent } = fakeSurface([]);
    const pointer = createPointer(surface);
    await pointer.scrollAt({ x: 5, y: 5 }, { x: 0, y: 0 });
    expect(sent).toEqual([]);
    await pointer.scrollAt({ x: 5, y: 5 }, { x: 144, y: -72 });
    expect(sent).toEqual([{ cmd: 'wheel', hwnd: 77, x: 5, y: 5, dx: 240, dy: 120 }]);
  });

  test('a drag moves in steps of at most 8 DIPs that together take its duration', async () => {
    const { surface, sent } = fakeSurface([]);
    const pointer = createPointer(surface);
    await pointer.drag({ x: 0, y: 0 }, { x: 0, y: 0 }, 900, 0);
    await pointer.drag({ x: 0, y: 0 }, { x: 30, y: 40 }, 2, 0);
    expect(sent.map(({ stepMs, holdMs }) => ({ stepMs, holdMs }))).toEqual([
      // A press held in place is one step as long as the whole hold.
      { stepMs: 900, holdMs: 0 },
      { stepMs: 1, holdMs: 0 },
    ]);
  });
});

describe('aiming at a node', () => {
  test('the pointer lands on the centre of the part the viewport shows', async () => {
    const { surface } = fakeSurface([save(), node('n5', { rect: { x: 300, y: 800, width: 200, height: 200 } })]);
    const pointer = createPointer(surface);
    expect((await pointer.aim({ id: 'n4' })).point).toEqual({ x: 48, y: 158 });
    expect((await pointer.aim({ id: 'n5' })).point).toEqual({ x: 351, y: 854 });
  });

  test('a node with no box, or none in the viewport, takes no pointer', async () => {
    const { surface } = fakeSurface([
      node('n1'),
      node('n2', { rect: { x: 0, y: 0, width: 0, height: 0 } }),
      node('n3', { rect: { x: 500, y: 10, width: 20, height: 20 } }),
    ]);
    const pointer = createPointer(surface);
    await expect(pointer.aim({ id: 'n1' })).rejects.toMatchObject({ code: 'NOT_ACTIONABLE' });
    await expect(pointer.aim({ id: 'n2' })).rejects.toThrow(/has no box to point at/);
    await expect(pointer.aim({ id: 'n3' })).rejects.toThrow(/is not in the window to point at/);
  });

  test('a node that is gone is stale, which the runner looks up again', async () => {
    const { surface } = fakeSurface([]);
    expect(() => boundIn({ root: {}, bindings: new Map(), viewport: CLIENT }, { id: 'gone' })).toThrow(
      expect.objectContaining({ code: 'NODE_STALE', retryable: true }),
    );
    await expect(createPointer(surface).aim({ id: 'gone' })).rejects.toMatchObject({ code: 'NODE_STALE' });
  });

  test('a node below the viewport is scrolled to with the wheel, then aimed at where it came to rest', async () => {
    const { surface, sent } = fakeSurface([node('n9', { rect: { x: 16, y: 1400, width: 100, height: 40 } })], {
      // The page scrolls by what the wheel turns: 120 units are three lines of 24 DIPs.
      on: {
        wheel: ({ dy }, nodes) => {
          const row = nodes.get('n9')!;
          row.rect = { ...row.rect!, y: row.rect!.y + (dy / 120) * 72 };
        },
      },
    });
    const { point } = await createPointer(surface).aim({ id: 'n9' });
    const wheels = sent.filter((call) => call.cmd === 'wheel');
    expect(wheels).toHaveLength(1);
    // Over the viewport, at the point nearest the node: 12 DIPs inside its bottom edge.
    expect(wheels[0]).toMatchObject({ x: 66, y: 896 });
    expect(point.x).toBe(66);
    expect(point.y).toBeGreaterThan(0);
    expect(point.y).toBeLessThan(908);
  });

  test('scrolling into view fails when nothing brings the node into the window', async () => {
    const { surface, sent } = fakeSurface([node('n9', { rect: { x: 16, y: 1400, width: 100, height: 40 } })]);
    await expect(createPointer(surface).scrollIntoView({ id: 'n9' })).rejects.toMatchObject({
      code: 'NOT_ACTIONABLE',
      message: expect.stringContaining('did not scroll into the window'),
    });
    // The viewport took the wheel at the point nearest the node, then at its centre, and was given up.
    expect(sent.filter((call) => call.cmd === 'wheel').map(({ x, y }) => ({ x, y }))).toEqual([
      { x: 66, y: 896 },
      { x: 201, y: 454 },
    ]);
  });
});

describe('a swipe', () => {
  const seen = (rects: Record<string, { x: number; y: number; width: number; height: number }>) => ({
    root: {},
    bindings: new Map(Object.entries(rects).map(([id, rect]) => [id, node(id, { rect })])),
    viewport: { width: 402, height: 874 },
  });

  test('the layout moved when a node shows elsewhere, came or went', () => {
    const at = { x: 0, y: 100, width: 50, height: 20 };
    expect(layoutMoved(seen({ n1: at }), seen({ n1: { ...at } }))).toBe(false);
    expect(layoutMoved(seen({ n1: at }), seen({ n1: { ...at, y: 40 } }))).toBe(true);
    expect(layoutMoved(seen({ n1: at }), seen({ n1: at, n2: at }))).toBe(true);
    expect(layoutMoved(seen({ n1: at, n2: at }), seen({ n1: at, n3: at }))).toBe(true);
  });

  test('returns once the window shows what the wheel scrolled, not before', async () => {
    let frames = 0;
    const { surface, nodes } = fakeSurface([save()], {
      on: { wheel: () => void (frames = 3) },
    });
    const read = surface.read;
    // The host shows the scroll three reads after the wheel.
    surface.read = async (whole) => {
      if (frames > 0 && --frames === 0) nodes.set('n4', { ...nodes.get('n4')!, rect: { x: 16, y: -300, width: 64, height: 36 } });
      return read(whole);
    };
    await createPointer(surface).swipeAt({ x: 201, y: 437 }, { x: 0, y: 437 });
    const after = await read();
    expect(after.bindings.get('n4')!.rect!.y).toBe(-300);
  });

  test('a wheel that moves nothing returns after the settle time', async () => {
    const { surface, sent } = fakeSurface([save()]);
    const start = Date.now();
    await createPointer(surface).swipeAt({ x: 201, y: 437 }, { x: 0, y: 437 });
    expect(sent.map((s) => s.cmd)).toEqual(['wheel']);
    expect(Date.now() - start).toBeGreaterThanOrEqual(SWIPE_SETTLE_MS - 20);
    expect(Date.now() - start).toBeLessThan(SWIPE_SETTLE_MS + 500);
  });
});
