import { androidScale, cssBox } from '../support/css-box.ts';
import { expect } from 'e2e';
import { PNG } from 'pngjs';
import { test } from '../android/fixtures.ts';
import { apk, openScreen } from './host.ts';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Read the active Android display, including any size/density overrides. */
async function displayMetrics(adb: any) {
  const sizeOut = await adb.shell('wm size');
  const densityOut = await adb.shell('wm density');
  const sizeMatch = sizeOut.match(/Override size:\s*(\d+)x(\d+)/) ?? sizeOut.match(/Physical size:\s*(\d+)x(\d+)/);
  const widthPx = sizeMatch ? Number(sizeMatch[1]) : 1080;
  const heightPx = sizeMatch ? Number(sizeMatch[2]) : 0;
  const dpi = androidScale(densityOut) * 160;
  return { widthPx, heightPx, dpi, densityScale: dpi / 160 };
}

/** The checked-in PNGs are for the Windows runner's 1080×2400, 420 dpi emulator.
 * Keep the behavior and geometry assertions enabled on physical devices and other hosts. */
async function hasScreenshotBaseline(adb: any, metrics?: Awaited<ReturnType<typeof displayMetrics>>) {
  if (process.platform !== 'win32' || (await adb.shell('getprop ro.kernel.qemu')).trim() !== '1') return false;
  const { widthPx, heightPx, dpi } = metrics ?? (await displayMetrics(adb));
  return widthPx === 1080 && heightPx === 2400 && dpi === 420;
}

/** Verify a coin .pill region contains compact single-line colored pill pixels and bright text pixels. */
function assertPillPixels(
  png: PNG,
  box: { x: number; y: number; width: number; height: number },
  expectedScale: number,
) {
  // Determine whether locator coordinates are already physical px or dp
  const xStart = Math.max(0, Math.floor(box.x));
  const yStart = Math.max(0, Math.floor(box.y));
  const xEnd = Math.min(png.width - 1, Math.ceil(box.x + box.width));
  const yEnd = Math.min(png.height - 1, Math.ceil(box.y + box.height));
  let pillFill = 0;
  let whiteGlyph = 0;
  for (let py = yStart; py <= yEnd; py++) {
    for (let px = xStart; px <= xEnd; px++) {
      const i = (py * png.width + px) * 4;
      const r = png.data[i];
      const g = png.data[i + 1];
      const b = png.data[i + 2];
      const isGreen = g > r + 40 && g > b + 40;
      const isRed = r > g + 60 && r > b + 60;
      if (isGreen || isRed) pillFill++;
      if (r >= 220 && g >= 220 && b >= 220) whiteGlyph++;
    }
  }
  const area = Math.max(1, (xEnd - xStart) * (yEnd - yStart));
  expect(box.height / expectedScale, 'pill badge must stay single-line compact').toBeLessThanOrEqual(34);
  expect(pillFill / area, 'pill badge background must fill inside its bounds').toBeGreaterThan(0.25);
  expect(whiteGlyph, 'pill badge text must render inside its colored box').toBeGreaterThan(8);
}

test.describe('android brownfield v2 catalog parity', () => {
  test(
    'Starter <a class="link"> cards render non-blank titles and descriptions',
    {
      platforms: ['android'],
      timeout: 600000,
      video: 'off',
    },
    async ({ adb, screen }: any) => {
      await adb.install(apk());
      await openScreen(adb, 'app');

      const quickStart = screen.getByText('Quick start', { exact: true });
      const coreApis = screen.getByText('Core APIs', { exact: true });
      const tsrxVsTsx = screen.getByText('TSRX vs TSX', { exact: true });
      await expect(quickStart).toBeVisible();
      await expect(coreApis).toBeVisible();
      await expect(tsrxVsTsx).toBeVisible();
      await expect(
        screen.getByText('Scaffold an app, mount a component, and the .tsrx essentials.', { exact: true }),
      ).toBeVisible();

      const { densityScale: unit } = await displayMetrics(adb);
      const b1 = cssBox((await quickStart.boundingBox())!, unit);
      const b2 = cssBox((await coreApis.boundingBox())!, unit);
      const b3 = cssBox((await tsrxVsTsx.boundingBox())!, unit);
      expect(b1.width).toBeGreaterThan(50);
      expect(b1.height).toBeGreaterThan(10);
      expect(b1.y).toBeLessThan(b2.y);
      expect(b2.y).toBeLessThan(b3.y);

      if (await hasScreenshotBaseline(adb)) {
        await expect(screen).toHaveScreenshot('brownfield-starter.png', { maxDiffPixelRatio: 0.01 });
      }
    },
  );

  for (const [label, route, hasHeaderSnapshots] of [
    ['Octane', 'navigation', true],
    ['React', 'react/navigation', false],
  ] as const) {
    test(
      `Native header (${label}): single native Header, star callback & modes`,
      {
        platforms: ['android'],
        timeout: 600000,
        video: 'off',
      },
      async ({ adb, screen }: any) => {
        await adb.install(apk());
        await openScreen(adb, route);

        const contacts = screen.getByText('Contacts', { exact: true });
        await expect(contacts).toBeVisible();
        await expect(contacts).toHaveCount(1);
        await expect(screen.getByText('0 starred', { exact: true })).toBeVisible();

        await screen.getByLabel('star', { exact: true }).tap();
        await expect(screen.getByText('1 starred', { exact: true })).toBeVisible();
        await expect(screen.getByText('Tap ★ in the bar · 1', { exact: true }).first()).toBeVisible();

        const captureSnapshots = hasHeaderSnapshots && (await hasScreenshotBaseline(adb));
        if (captureSnapshots) {
          await pause(300);
          await expect(screen).toHaveScreenshot('brownfield-navigation-starred.png', { maxDiffPixelRatio: 0.01 });
        }

        await screen.getByText('Inline', { exact: true }).tap();
        await expect(contacts).toBeVisible();
        if (captureSnapshots) {
          await pause(300);
          await expect(screen).toHaveScreenshot('brownfield-navigation-inline.png', { maxDiffPixelRatio: 0.01 });
        }

        await screen.getByText('Transparent', { exact: true }).tap();
        await expect(screen.getByText('Under the bar', { exact: true })).toBeVisible();
        if (captureSnapshots) {
          await pause(300);
          await expect(screen).toHaveScreenshot('brownfield-navigation-transparent.png', { maxDiffPixelRatio: 0.01 });
        }
      },
    );
  }

  test(
    'Images: object-fit, position, rounded clip and bg-text parity across Octane and React',
    {
      platforms: ['android'],
      timeout: 600000,
      video: 'off',
    },
    async ({ adb, screen }: any) => {
      await adb.install(apk());

      // React images sanity
      await openScreen(adb, 'react/images');
      await expect(screen.getByText('Images', { exact: true }).first()).toBeVisible();
      await expect(screen.getByText('Text over a background image', { exact: true })).toBeVisible();

      // Octane images parity + visual baseline
      await openScreen(adb, 'images');
      await expect(screen.getByText('Images', { exact: true }).first()).toBeVisible();
      await expect(screen.getByText('Text over a background image', { exact: true })).toBeVisible();

      const bothAttrs = (await screen.getByLabel('both attributes', { exact: true }).boundingBox())!;
      expect(Math.abs(bothAttrs.width / bothAttrs.height - 3)).toBeLessThan(0.25);

      const rounded = (await screen.getByLabel('rounded', { exact: true }).boundingBox())!;
      expect(rounded.width).toBeGreaterThan(rounded.height);

      if (await hasScreenshotBaseline(adb)) {
        await pause(300);
        await expect(screen).toHaveScreenshot('brownfield-images.png', { maxDiffPixelRatio: 0.01 });
      }
    },
  );

  test(
    'Coin List & Showcase .pill change badges stay single-line and compact',
    {
      platforms: ['android'],
      timeout: 600000,
      video: 'off',
    },
    async ({ adb, screen }: any) => {
      await adb.install(apk());
      const metrics = await displayMetrics(adb);
      const { densityScale } = metrics;

      // 1. Showcase (Octane): pause live updates, check .pill geometry + pixels, verify screenshot
      await openScreen(adb, 'showcase');
      const liveBtn = screen.getByLabel('Live', { exact: true });
      await expect(liveBtn).toBeVisible();
      await liveBtn.tap();
      await expect(screen.getByText(/^Paused · \d+ ticks$/)).toBeVisible();

      const showcasePill = screen.getByText(/^[+-]\d+\.\d+%$/).first();
      await expect(showcasePill).toBeVisible();
      const showcasePillBox = (await showcasePill.boundingBox())!;
      const showcasePng = PNG.sync.read(await adb.screencap());
      assertPillPixels(showcasePng, showcasePillBox, densityScale);
      if (await hasScreenshotBaseline(adb, metrics)) {
        await expect(showcasePill).toHaveScreenshot('brownfield-showcase-pill.png', { maxDiffPixelRatio: 0.05 });
      }

      // 2. React Coin List: check .pill geometry + pixels
      await openScreen(adb, 'react/coin-list');
      const coinPill = screen.getByText(/^[+-]\d+\.\d+%$/).first();
      await expect(coinPill).toBeVisible();
      const coinPillBox = (await coinPill.boundingBox())!;
      const coinPng = PNG.sync.read(await adb.screencap());
      assertPillPixels(coinPng, coinPillBox, densityScale);
    },
  );
});
