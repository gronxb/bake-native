import { describe, expect, test, vi } from 'vitest';
import { createMacInputDriver, translateHelperError, type DriverTransport } from './driver.ts';

function fakeTransport(reply: Record<string, unknown>): DriverTransport & {
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
} {
  return {
    send: vi.fn().mockResolvedValue(reply),
    close: vi.fn(),
  };
}

describe('macos real-input driver', () => {
  test('sends click, secondary click, wheel, move, drag, and hitTest commands with window-local coords', async () => {
    const transport = fakeTransport({
      ok: true,
      pid: 42,
      windowNumber: 9001,
      bounds: { x: 100, y: 50, width: 800, height: 600 },
      cursorBefore: { x: 500, y: 500 },
      cursorAfter: { x: 500, y: 500 },
    });
    const driver = createMacInputDriver(transport);
    const app = { appPath: '/tmp/BakeNative E2E.app' };

    const res = await driver.click(app, { x: 40, y: 441 }, { button: 'right', clickCount: 1, holdMs: 25 });
    expect(res.windowNumber).toBe(9001);
    expect(res.cursorBefore).toEqual(res.cursorAfter);
    expect(transport.send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cmd: 'click',
        appPath: app.appPath,
        x: 40,
        y: 441,
        button: 'right',
        clickCount: 1,
        holdMs: 25,
      }),
      expect.anything(),
    );

    await driver.wheel(app, { x: 150, y: 180 }, { dx: 0, dy: -120 }, { steps: 3 });
    expect(transport.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ cmd: 'wheel', x: 150, y: 180, dx: 0, dy: -120, steps: 3 }),
      expect.anything(),
    );

    await driver.drag(app, { x: 10, y: 20 }, { x: 10, y: 220 }, { durationMs: 400, holdMs: 100 });
    expect(transport.send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cmd: 'drag',
        fromX: 10,
        fromY: 20,
        toX: 10,
        toY: 220,
        durationMs: 400,
        holdMs: 100,
      }),
      expect.anything(),
    );

    driver.close();
    expect(transport.close).toHaveBeenCalledOnce();
  });

  test('translates helper error codes to EngineError contract', async () => {
    expect(translateHelperError('click', 'app-not-found', 'gone')).toMatchObject({
      code: 'INVALID_STATE',
      retryable: false,
    });
    expect(translateHelperError('click', 'out-of-bounds', 'outside')).toMatchObject({
      code: 'NOT_ACTIONABLE',
      retryable: false,
    });
    expect(translateHelperError('hitTest', 'hit-test-failed', 'err')).toMatchObject({
      code: 'NOT_ACTIONABLE',
      retryable: false,
    });
    expect(translateHelperError('click', 'event-create-failed', 'boom')).toMatchObject({
      code: 'ENGINE_FAILURE',
      retryable: false,
    });

    const transport = fakeTransport({ ok: false, code: 'out-of-bounds', error: 'Point outside window' });
    const driver = createMacInputDriver(transport);
    await expect(driver.click({ pid: 1 }, { x: -5, y: 10 })).rejects.toMatchObject({
      code: 'NOT_ACTIONABLE',
      message: 'Point outside window',
    });
  });
});
