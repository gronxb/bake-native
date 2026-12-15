import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { exercisePack, openPack } from '../../support/holo-cards/pack-gestures.ts';
import { isMobile, MACOS_NO_POINTER_GESTURE, only } from '../../support/platform.ts';

// examples/holo-cards/react: a sealed foil pack that is torn open and emptied with the pointer the
// platform has (a finger on a phone, a mouse drag in a browser and in a desktop window), then the
// cards it held.

test(
  'tear the seam, pull the card free, then tilt it without moving the page',
  { tags: scenarioTags('holo-cards'), ...only(['ios', 'android', 'web', 'windows'], MACOS_NO_POINTER_GESTURE), timeout: 300000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'holo-cards');
    await exercisePack(screen, platform);
  },
);

/** The mean color of the middle of a screenshot (the card without its corners and edges). */
function meanColor(path: string) {
  const png = PNG.sync.read(readFileSync(path));
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.floor(png.height * 0.2); y < png.height * 0.8; y++) {
    for (let x = Math.floor(png.width * 0.2); x < png.width * 0.8; x++) {
      const i = (y * png.width + x) * 4;
      for (let c = 0; c < 3; c++) sum[c] += png.data[i + c];
      n++;
    }
  }
  return sum.map((v) => v / n);
}

test(
  'the back and the front of a card differ at a glance',
  { tags: scenarioTags('holo-cards'), ...only(['ios', 'android', 'web', 'windows'], MACOS_NO_POINTER_GESTURE), timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'holo-cards');
    await openPack(screen);
    const card = screen.getByTestId('card-print');
    const back = screen.getByRole('image', 'Card back');
    const front = screen.getByRole('image', /card front$/);
    await back.waitFor();
    const backColor = meanColor(await card.screenshot('back'));
    await screen.getByRole('button', 'Flip ↻').tap();
    await front.waitFor();
    const frontColor = meanColor(await card.screenshot('front'));

    // A deep crimson back and light stock on the front: the flip changes both hue and brightness.
    const luminance = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const distance = Math.hypot(...backColor.map((v, c) => v - frontColor[c]));
    expect(backColor[0] - backColor[2]).toBeGreaterThan(40);
    expect(luminance(frontColor) - luminance(backColor)).toBeGreaterThan(15);
    expect(distance).toBeGreaterThan(60);
    await expect(back).not.toBeVisible();
  },
);

/** Brings `text` on screen: the binder row sits below the fold on a short screen. */
async function revealText(screen: Fixtures['screen'], platform: string, text: string | RegExp) {
  const target = screen.getByText(text);
  if (!isMobile(platform)) {
    await screen.scrollUntilVisible(target, { direction: 'down' });
    return target;
  }
  // A finger drag in the page's left margin, beside the thumbnails: one on the card would tilt it.
  for (let i = 0; i < 4 && !(await target.isVisible()); i++) {
    const pick = await screen.getByTestId('card-pick-0').boundingBox();
    if (!pick) break;
    await screen.swipe({ from: { x: 8, y: pick.y }, to: { x: 8, y: pick.y - 220 }, duration: 400 });
  }
  return target;
}

// The caption under the card. The printed face repeats the same serial on each of the tiles the card
// is projected from, and a browser and a desktop window expose that print; the caption comes after it.
const caption = (screen: Fixtures['screen'], serial: string) => screen.getByText(serial).last();

test(
  'the starter pack holds a card of each rarity; a new pack adds five more to the binder',
  // Long: a desktop window reads the whole printed card (some 250 nodes) at every step.
  { tags: scenarioTags('holo-cards'), ...only(['ios', 'android', 'web', 'windows'], MACOS_NO_POINTER_GESTURE), timeout: 360000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'holo-cards');
    await openPack(screen);
    await screen.getByRole('button', 'Flip ↻').tap();
    await expect(screen.getByRole('image', 'Helix card front')).toBeVisible();
    await expect(screen.getByText('Refraction Reef · Rare')).toBeVisible();
    await expect(caption(screen, '01 / 12')).toBeVisible();

    for (const [name, rarity, serial] of [
      ['Kilnmouse', 'Common', '04 / 12'],
      ['Vesper', 'Secret rare', '02 / 12'],
      ['Lichenmoth', 'Common', '06 / 12'],
      ['Tidal', 'Rare', '03 / 12'],
      ['Helix', 'Rare', '01 / 12'],
    ]) {
      await screen.getByRole('button', name).tap();
      await expect(screen.getByRole('image', `${name} card front`)).toBeVisible();
      await expect(screen.getByText(`Refraction Reef · ${rarity}`)).toBeVisible();
      await expect(caption(screen, serial)).toBeVisible();
    }
    await expect(await revealText(screen, platform, '5 / 12 collected')).toBeVisible();

    await screen.getByRole('button', 'New pack ↺').tap();
    await openPack(screen);
    for (let i = 0; i < 5; i++) await expect(screen.getByTestId(`card-pick-${i}`)).toBeVisible();
    const count = await (await revealText(screen, platform, /^\d+ \/ 12 collected$/)).textContent();
    const seen = Number(count?.split(' ')[0]);
    expect(seen).toBeGreaterThanOrEqual(5);
    expect(seen).toBeLessThanOrEqual(10);
  },
);
