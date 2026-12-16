// Pixels of the viewport: the probe's capture of the window's client area, cut to the viewport.
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fail, NAME } from './errors.ts';
import { type Rect, sameRect, type Size } from './geometry.ts';
import type { Surface } from './surface.ts';

/**
 * The file of an attempt's `count`th screenshot, relative to its artifacts directory. With `/` on
 * every OS: the report takes no other separator.
 */
export function screenshotFile(count: number, label: string | undefined): string {
  const name = (label ?? 'screenshot').replaceAll(/[^A-Za-z0-9._-]/g, '_').slice(0, 64) || 'screenshot';
  return `screenshots/${String(count).padStart(3, '0')}-${name}.png`;
}

/** The probe's `capture` request for the viewport `frame` of a window whose client area is `client`. */
export function captureRequest(hwnd: number, out: string, frame: Rect, client: Size) {
  const whole = sameRect(frame, { x: 0, y: 0, width: client.width, height: client.height });
  return {
    hwnd,
    out,
    ...(whole ? {} : { rect: { x: frame.x, y: frame.y, width: frame.width, height: frame.height } }),
  };
}

export function createCapture(surface: Surface, client: () => Size) {
  /** Writes the viewport as a PNG at `out`. */
  const capture = async (out: string) => {
    const shot = await surface.probe('capture', captureRequest(surface.hwnd(), out, surface.frame(), client()));
    if (shot.nonBlack < 0.01)
      throw fail('ENGINE_FAILURE', `the capture is black (${shot.method}): is the session locked or not interactive?`);
    return shot;
  };

  /** The viewport's pixels, for an observation. */
  const pixels = async (revision: number) => {
    const file = join(tmpdir(), `${NAME}-${process.pid}-${revision}.png`);
    try {
      const shot = await capture(file);
      return {
        data: new Uint8Array(readFileSync(file)),
        mediaType: 'image/png',
        width: shot.width,
        height: shot.height,
        scale: shot.scale,
      };
    } finally {
      rmSync(file, { force: true });
    }
  };

  /** An attempt's screenshots: `screenshot(label)` writes the next one and returns its relative path. */
  const artifacts = () => {
    let dir: string | null = null;
    let shots = 0;
    return {
      start(artifactsDir: string) {
        dir = artifactsDir;
        shots = 0;
      },
      async screenshot(label: string | undefined) {
        if (!dir) throw fail('INVALID_STATE', 'a screenshot belongs to an attempt');
        shots += 1;
        const relative = screenshotFile(shots, label);
        mkdirSync(join(dir, 'screenshots'), { recursive: true });
        await capture(join(dir, relative));
        return relative;
      },
    };
  };

  return { capture, pixels, artifacts };
}
