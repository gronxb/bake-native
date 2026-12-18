import { readFileSync } from 'node:fs';
import { BUNDLES } from '@bake-native/testing/targets';
import { type App, expect, type Screen, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { osMajor } from '../../support/os-version.ts';
import { only } from '../../support/platform.ts';

// The system back swipes over an Octane screen pushed on a UINavigationController
// (examples/ios-brownfield, its "Inner scroll" screen: tests/scroll, a horizontal card strip).
//
// - The app's default (iOS 26 and later): only the edge swipe pops. The content swipe
//   (`interactiveContentPopGestureRecognizer`, a swipe anywhere in the content) is off.
// - Developer settings > "Full-width back swipe" turns the content swipe back on. The framework
//   (BakeBackSwipeGuard, native/uikit/Sources/BakeSupport.swift) still keeps it off horizontal content:
//   a swipe that starts on the strip scrolls the strip, even at the strip's start, and never pops.
//   Elsewhere the content swipe pops, as the system does.
// - The edge swipe pops with the content swipe off.
// - Before iOS 26 there is no content swipe (`interactiveContentPopGestureRecognizer` is an iOS 26
//   API): the setting shows "iOS 26 or later" instead of a switch, and only the edge swipe pops.
//   The tests read the device's iOS version and assert that instead, so the result does not depend
//   on which simulator a farm hands out.
//
// The strip is one accessibility node whatever its offset, so whether it scrolled is read from
// screenshot pixels inside its box. The edge swipe is agent-device's `gesture swipe right-edge`
// (named by its motion: from the left screen edge to 85% of the width, at mid height, as a touch
// the simulator reports as starting on the edge); a coordinate swipe from x = 0 reaches neither
// back swipe, not even on a UIKit screen.

type Device = NonNullable<Fixtures['device']>;
type Box = { x: number; y: number; width: number; height: number };
type Pixels = { data: Buffer };

const options = {
  tags: scenarioTags('scroll'),
  timeout: 120000,
  ...only(
    ['ios'],
    "drives UIKit's interactive back swipes and the Brownfield app's Full-width back swipe developer setting",
  ),
};

/** The first iOS release with the content back swipe and the setting that turns it on. */
const CONTENT_SWIPE_IOS = 26;

/** The catalog's Developer settings > "Full-width back swipe" (a UISwitch, kept in UserDefaults).
 *  Opens Brownfield first so an active session exists before querying the device's OS version.
 *  Before iOS 26 the row offers no switch: it says so, and nothing is set. */
async function setFullWidth(
  device: Device,
  screen: Screen,
  on: boolean,
  knownContentSwipe?: boolean,
): Promise<boolean> {
  await device.openApp(BUNDLES.iosBrownfield, { relaunch: true });
  const contentSwipe = knownContentSwipe ?? (await osMajor(device.unstable_raw)) >= CONTENT_SWIPE_IOS;
  await screen.getByTestId('dev-settings').tap();
  const toggle = screen.getByTestId('full-width-back-swipe');
  if (contentSwipe) {
    await expect(toggle).toBeVisible();
    // Wait for the Developer settings sheet presentation to finish before tapping the switch.
    await atRest(screen.getByRole('button', 'Done'));
    if (on) await toggle.check();
    else await toggle.uncheck();
  } else {
    await expect(screen.getByText(`iOS ${CONTENT_SWIPE_IOS} or later`)).toBeVisible();
    await expect(toggle).toHaveCount(0);
  }
  await screen.getByRole('button', 'Done').tap();
  await expect(toggle).toBeHidden();
  return contentSwipe;
}

/** The Inner scroll screen, pushed over the catalog. */
async function openInnerScroll({ app, device, platform, screen }: Fixtures) {
  await openScenario({ app, device, platform }, 'scroll');
  await expect(screen.getByTestId('strip')).toBeVisible();
}

/** The catalog is back on screen (its gear button), or not: the pushed screen has stopped moving
 *  (a back swipe's transition slides it) and is still the one on screen. */
async function expectCatalog(screen: Screen, shown: boolean) {
  const gear = screen.getByTestId('dev-settings');
  if (shown) return expect(gear).toBeVisible();
  await atRest(screen.getByTestId('strip'));
  await expect(gear).toHaveCount(0);
  await expect(screen.getByTestId('strip')).toBeVisible();
}

/** The leading-edge back swipe. */
const edgeSwipe = (device: Device) =>
  device.unstable_raw.client.interactions.gesture({ kind: 'swipe', preset: 'right-edge' });

/** The y of the page's header row (plain text, nothing on it moves sideways). */
async function headerY(screen: Screen) {
  const box = await screen.getByText('list scrollTop 0').boundingBox();
  return box.y + box.height / 2;
}

/** The strip's pixels from a screenshot. */
async function stripPixels(app: App, device: Device, box: Box): Promise<Pixels> {
  const png = PNG.sync.read(readFileSync(await app.screenshot('strip')));
  const k = png.width / (await device.viewport()).width;
  // Inset a few points: the box edge antialiases.
  const x0 = Math.round((box.x + 4) * k),
    y0 = Math.round((box.y + 4) * k);
  const w = Math.round((box.width - 8) * k),
    h = Math.round((box.height - 8) * k);
  const data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++)
    png.data.copy(data, y * w * 4, ((y0 + y) * png.width + x0) * 4, ((y0 + y) * png.width + x0 + w) * 4);
  return { data };
}

/** The strip's pixels once its scroll or its bounce has ended: two captures in a row that agree. */
async function stripAtRest(app: App, device: Device, box: Box): Promise<Pixels> {
  let last = await stripPixels(app, device, box);
  await expect
    .poll(
      async () => {
        const now = await stripPixels(app, device, box);
        const moved = changed(last, now);
        last = now;
        return moved;
      },
      { timeout: 8000 },
    )
    .toBeLessThan(0.001);
  return last;
}

/** Share of the strip's pixels that differ (any channel by more than 24). */
function changed(a: Pixels, b: Pixels): number {
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (
      Math.abs(a.data[i] - b.data[i]) > 24 ||
      Math.abs(a.data[i + 1] - b.data[i + 1]) > 24 ||
      Math.abs(a.data[i + 2] - b.data[i + 2]) > 24
    )
      n++;
  }
  return n / (a.data.length / 4);
}

test(
  'back swipe: edge only by default, never on the strip',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    // The default, also after an earlier run that stopped with the setting on.
    await setFullWidth(device!, screen, false);
    await openInnerScroll({ app, device, platform, screen });
    const titleY = await headerY(screen);

    // A swipe across the middle of the screen (on the header row): not a back swipe by default.
    await screen.swipe({ from: { x: 120, y: titleY }, to: { x: 390, y: titleY }, duration: 250 });
    await expectCatalog(screen, false);

    // On the strip: it scrolls.
    const box = await screen.getByTestId('strip').boundingBox();
    const y = box.y + box.height / 2;
    const start = await stripPixels(app, device!, box);
    await screen.swipe({ from: { x: 300, y }, to: { x: 60, y }, duration: 300 });
    await expect.poll(async () => changed(start, await stripPixels(app, device!, box))).toBeGreaterThan(0.05);
    await expectCatalog(screen, false);

    // The edge swipe pops.
    await edgeSwipe(device!);
    await expectCatalog(screen, true);
  },
);

test(
  'back swipe: full width on, horizontal content keeps its swipe',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    const contentSwipe = await setFullWidth(device!, screen, true);
    try {
      await openInnerScroll({ app, device, platform, screen });
      if (!contentSwipe) {
        // No content swipe to turn on: a swipe across the header row is not a back swipe, the edge is.
        const hy = await headerY(screen);
        await screen.swipe({ from: { x: 120, y: hy }, to: { x: 390, y: hy }, duration: 250 });
        await expectCatalog(screen, false);
        await edgeSwipe(device!);
        await expectCatalog(screen, true);
        return;
      }
      const box = await screen.getByTestId('strip').boundingBox();
      const y = box.y + box.height / 2;
      const start = await stripPixels(app, device!, box);

      // The strip at its start: a rightward swipe on it pops nothing (the strip bounces back).
      await screen.swipe({ from: { x: 120, y }, to: { x: 390, y }, duration: 250 });
      await expectCatalog(screen, false);
      expect(changed(start, await stripAtRest(app, device!, box))).toBeLessThan(0.01);

      // Scrolled, then back: the strip moves both ways and the screen stays.
      await screen.swipe({ from: { x: 300, y }, to: { x: 60, y }, duration: 300 });
      const scrolled = await stripAtRest(app, device!, box);
      expect(changed(start, scrolled)).toBeGreaterThan(0.05);
      await screen.swipe({ from: { x: 60, y }, to: { x: 300, y }, duration: 300 });
      await expectCatalog(screen, false);
      expect(changed(scrolled, await stripPixels(app, device!, box))).toBeGreaterThan(0.05);

      // Anywhere else the content swipe is the system's: it pops.
      const hy = await headerY(screen);
      await screen.swipe({ from: { x: 120, y: hy }, to: { x: 390, y: hy }, duration: 250 });
      await expectCatalog(screen, true);
    } finally {
      // UserDefaults outlive the run: back to the default.
      await setFullWidth(device!, screen, false, contentSwipe);
    }
  },
);
