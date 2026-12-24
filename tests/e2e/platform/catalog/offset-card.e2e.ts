import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssBox, cssScale } from '../../support/css-box.ts';
import { only } from '../../support/platform.ts';

function parseRect(text: string | null): [number, number, number, number] {
  const m = /^CardMeasure (-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)$/.exec((text ?? '').trim());
  expect(m, `CardMeasure reading: ${text}`).not.toBeNull();
  return [Number(m![1]), Number(m![2]), Number(m![3]), Number(m![4])];
}

/** Taps the native button in the middle. On iOS its title is an element of its own, so a tap by name is refused. */
async function scrollNativePage(screen: Fixtures['screen']) {
  const button = screen.getByRole('button', 'Scroll native host');
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  await screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

test(
  'fixed-size offset Brownfield card measures in window coordinates, aligns Modal cover within 0.5px, and tracks native parent scroll',
  {
    tags: scenarioTags('offset-card-react'),
    ...only(
      ['ios', 'android'],
      'hosts a fixed-size BakeNative card with left and top offsets inside a scrollable native parent on iOS and Android',
    ),
  },
  async ({ device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'offset-card-react');
    const scale = await cssScale(platform, device);

    // 1. Before scrolling the native parent: target sits inside the 280x360 card at non-zero x (> 24) and y (> 100).
    const target = screen.getByTestId('offset-card-target');
    const reading = screen.getByTestId('offset-card-reading');
    await expect(target).toBeVisible();
    await expect(reading).toBeVisible();
    const beforeBox = cssBox(await target.boundingBox(), scale);
    expect(beforeBox.x, 'offset card target x > 24').toBeGreaterThan(24);
    expect(beforeBox.y, 'offset card target y > 100').toBeGreaterThan(100);

    await target.tap();
    const cover = screen.getByTestId('offset-card-cover');
    await expect(cover).toBeVisible();

    const beforeCoverBox = cssBox(await cover.boundingBox(), scale);
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(
        Math.abs(beforeCoverBox[key] - beforeBox[key]),
        `Modal cover ${key} aligns with target before native scroll within 0.5px`,
      ).toBeLessThanOrEqual(0.5);
    }
    await screen.getByRole('button', 'Close modal').tap();
    await expect(cover).toBeHidden();

    // Wait for UIKit/Android modal VC dismissal to restore the underlying card in the accessibility tree.
    await expect(reading).toBeVisible();
    const beforeText = ((await reading.textContent()) ?? '').trim();
    const beforeReading = parseRect(beforeText);
    expect(beforeReading[0], 'measured x > 24 before native scroll').toBeGreaterThan(24);
    expect(beforeReading[1], 'measured y > 100 before native scroll').toBeGreaterThan(100);

    // 2. Scroll the native parent so the embedded card moves up, then re-measure:
    //    measureInWindow must update live with the new window y and keep the Modal cover aligned within 0.5px.
    await scrollNativePage(screen);
    await expect(target).toBeVisible();
    const afterBox = cssBox(await target.boundingBox(), scale);
    const movedY = beforeBox.y - afterBox.y;
    expect(movedY, 'native parent scroll moved card upward').toBeGreaterThan(40);

    await target.tap();
    await expect(cover).toBeVisible();
    const afterCoverBox = cssBox(await cover.boundingBox(), scale);
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(
        Math.abs(afterCoverBox[key] - afterBox[key]),
        `Modal cover ${key} aligns with target after native scroll within 0.5px`,
      ).toBeLessThanOrEqual(0.5);
    }
    await screen.getByRole('button', 'Close modal').tap();
    await expect(cover).toBeHidden();

    await expect(reading).toBeVisible();
    await expect(reading).not.toHaveText(beforeText);
    const afterReading = parseRect(await reading.textContent());
    expect(beforeReading[1] - afterReading[1], 'measureInWindow y shifted with native parent scroll').toBeCloseTo(
      movedY,
      0,
    );
  },
);

test(
  "a dark fixed layer stays in an offset Brownfield card and leaves taps on the host's own views alone",
  {
    tags: scenarioTags('offset-card-react'),
    ...only(['ios', 'android'], 'the native views around the card exist only in the iOS and Android host apps'),
  },
  async ({ device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'offset-card-react');
    const scale = await cssScale(platform, device);
    await screen.getByRole('button', 'Show dark layer').tap();
    const layer = screen.getByTestId('offset-card-layer');
    await expect(layer).toBeVisible();
    const before = cssBox(await layer.boundingBox(), scale);
    expect(before.width, 'the layer is as wide as the card').toBeCloseTo(280, 0);
    expect(before.height, 'the layer is as high as the card').toBeCloseTo(360, 0);

    // The host's button is outside the card. Its tap must scroll the host and not close the layer.
    await scrollNativePage(screen);
    await expect
      .poll(async () => before.y - cssBox(await layer.boundingBox(), scale).y, { message: 'the host scrolled' })
      .toBeGreaterThan(40);
    await expect(layer).toBeVisible();

    await layer.tap();
    await expect(layer).toBeHidden();
  },
);

test(
  'a card in a native page answers after focus() and blur() in one handler, and the page around it still scrolls',
  {
    tags: scenarioTags('offset-card-react'),
    ...only(
      ['ios', 'android'],
      'hosts a fixed-size BakeNative card with left and top offsets inside a scrollable native parent on iOS and Android',
    ),
  },
  async ({ device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'offset-card-react');
    await screen.getByRole('button', 'Focus then blur').tap();
    await expect(screen.getByRole('button', 'Answers')).toBeVisible();
    await expect(screen.getByTestId('offset-card-input')).not.toBeFocused();

    const target = screen.getByTestId('offset-card-target');
    const before = (await target.boundingBox()).y;
    await scrollNativePage(screen);
    await expect.poll(async () => (await target.boundingBox()).y).toBeLessThan(before);
  },
);
