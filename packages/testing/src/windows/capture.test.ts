// pnpm exec vitest run packages/testing/src/windows/capture.test.ts
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { captureRequest, createCapture, screenshotFile } from './capture.ts';
import { CLIENT, CONTENT, fakeSurface } from './fake-surface.test.helper.ts';

const client = { width: 402, height: 908 };
const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-windows-capture-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A probe whose capture writes `bytes` at `out` and reports a 402 wide image. */
const shooting = (frame = CLIENT, nonBlack = 1) =>
  fakeSurface([], {
    frame,
    on: {
      capture: ({ out }) => {
        writeFileSync(out, Buffer.from([1, 2, 3]));
        return { width: frame.width, height: frame.height, scale: 1, nonBlack, method: 'window' };
      },
    },
  });

describe('the capture request', () => {
  test('a viewport that is the whole client area is captured whole', () => {
    expect(captureRequest(77, 'out.png', CLIENT, client)).toEqual({ hwnd: 77, out: 'out.png' });
  });

  test('a viewport inside the client area is the rect the probe cuts the capture to', () => {
    expect(captureRequest(77, 'out.png', CONTENT, client)).toEqual({
      hwnd: 77,
      out: 'out.png',
      rect: { x: 0, y: 34, width: 402, height: 874 },
    });
  });
});

describe("an attempt's screenshots", () => {
  test('are numbered, named by their label, and relative with forward slashes', () => {
    expect(screenshotFile(1, undefined)).toBe('screenshots/001-screenshot.png');
    expect(screenshotFile(12, 'after tap')).toBe('screenshots/012-after_tap.png');
    expect(screenshotFile(3, '../../etc/passwd')).toBe('screenshots/003-.._.._etc_passwd.png');
    expect(screenshotFile(4, '')).toBe('screenshots/004-screenshot.png');
    expect(screenshotFile(5, 'x'.repeat(100))).toBe(`screenshots/005-${'x'.repeat(64)}.png`);
  });

  test('belong to an attempt, and count from one in each', async () => {
    const { surface, sent } = shooting(CONTENT);
    const screenshots = createCapture(surface, () => client).artifacts();
    await expect(screenshots.screenshot('early')).rejects.toMatchObject({
      code: 'INVALID_STATE',
      message: 'bake-windows-engine: a screenshot belongs to an attempt',
    });
    const first = tempDir();
    screenshots.start(first);
    expect(await screenshots.screenshot('home')).toBe('screenshots/001-home.png');
    expect(await screenshots.screenshot(undefined)).toBe('screenshots/002-screenshot.png');
    expect(readdirSync(join(first, 'screenshots')).sort()).toEqual(['001-home.png', '002-screenshot.png']);
    const second = tempDir();
    screenshots.start(second);
    expect(await screenshots.screenshot('home')).toBe('screenshots/001-home.png');
    // Each is the viewport: the probe is asked for that part of the client area.
    expect(sent).toHaveLength(3);
    for (const call of sent)
      expect(call).toMatchObject({ cmd: 'capture', hwnd: 77, rect: { x: 0, y: 34, width: 402, height: 874 } });
    expect(sent[2].out).toBe(join(second, 'screenshots/001-home.png'));
  });

  test('a black capture is a failure that asks about the session, not a screenshot', async () => {
    const { surface } = shooting(CLIENT, 0);
    const screenshots = createCapture(surface, () => client).artifacts();
    screenshots.start(tempDir());
    await expect(screenshots.screenshot('black')).rejects.toMatchObject({
      code: 'ENGINE_FAILURE',
      message: 'bake-windows-engine: the capture is black (window): is the session locked or not interactive?',
    });
  });
});

describe("an observation's pixels", () => {
  test('are the PNG the probe wrote with its size and scale, and the file is removed', async () => {
    const { surface, sent } = shooting(CONTENT);
    const pixels = await createCapture(surface, () => client).pixels(41);
    expect(pixels).toEqual({
      data: new Uint8Array([1, 2, 3]),
      mediaType: 'image/png',
      width: 402,
      height: 874,
      scale: 1,
    });
    expect(sent[0].out).toMatch(/bake-windows-engine-\d+-41\.png$/);
    expect(existsSync(sent[0].out)).toBe(false);
  });
});
