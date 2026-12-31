import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { checkCardNavigation } from '../../support/card-navigation.ts';
import { cssBox, cssScale } from '../../support/css-box.ts';
import { expectKeyboardWindow, keyboardTop } from '../../support/keyboard/frame.ts';
import { only } from '../../support/platform.ts';
import { typeFocused } from '../../support/type-focused.ts';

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
    tags: [...scenarioTags('offset-card-react'), 'a11y', 'input'],
    timeout: 120000,
    ...only(
      ['ios', 'android'],
      'hosts a fixed-size BakeNative card with left and top offsets inside a scrollable native parent on iOS and Android',
    ),
  },
  async ({ app, browser, desktop, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'offset-card-react');
    const scale = await cssScale(platform, device);

    // 1. Before scrolling the native parent: target sits inside the 280x360 card at non-zero x (> 24) and y (> 100).
    const target = screen.getByTestId('offset-card-target');
    const reading = screen.getByTestId('offset-card-reading');
    await expect(target).toBeVisible();
    await expect(reading).toBeVisible();
    const beforeBox = cssBox(await target.boundingBox(), scale);
    expect(beforeBox.x, 'offset card target x > 24').toBeGreaterThan(24);
    expect(beforeBox.y, 'offset card target y > 100').toBeGreaterThan(100);

    await app.screenshot('card-start');
    await target.tap();
    const cover = screen.getByTestId('offset-card-cover');
    await expect(cover).toBeVisible();

    await app.screenshot('card-modal');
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
    await app.screenshot('card-scrolled');
    const movedY = beforeBox.y - afterBox.y;
    expect(movedY, 'native parent scroll moved card upward').toBeGreaterThan(40);

    await target.tap();
    await expect(cover).toBeVisible();
    await app.screenshot('card-scrolled-modal');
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
    await app.screenshot('card-modal-closed');
    const input = screen.getByTestId('offset-card-input');
    await input.tap();
    await expectKeyboardWindow(device!, 'the card after the parent scroll');
    await typeFocused(input, 'tea', { browser, desktop, device });
    await expect(input).toHaveValue('tea');
    await app.screenshot('card-keyboard-open');
    if (platform === 'android') await device!.back();
    else await screen.getByRole('button', 'Focus then blur').tap();
    await expect.poll(() => device!.isKeyboardShown()).toBe(false);
    await expect(screen.getByTestId('offset-card-keyboard')).toHaveText('Keyboard 0');
    await expect(input).toHaveValue('tea');
    await app.screenshot('card-keyboard-closed');
    await checkCardNavigation({ app, device, platform, screen });
    await expect(input).toHaveValue('tea');
    await expect.poll(async () => cssBox(await target.boundingBox(), scale).y).toBeCloseTo(afterBox.y, 0);
    await expect(screen.getByRole('button', 'Scroll native host')).toBeVisible();
  },
);

test(
  "100vh is the card's height on its page and the window's height in its Modal",
  {
    tags: scenarioTags('offset-card-react'),
    ...only(['ios', 'android'], 'a card that is smaller than the window exists only in the iOS and Android host apps'),
  },
  async ({ device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'offset-card-react');
    const scale = await cssScale(platform, device);
    const height = async (testId: string) => {
      const reading = screen.getByTestId(testId);
      await expect(reading).toHaveText(/^100vh \d+\.\d\d$/);
      return Number(((await reading.textContent()) ?? '').trim().slice('100vh '.length));
    };

    // The dark layer has the exact box of the card.
    await screen.getByRole('button', 'Show dark layer').tap();
    const layer = screen.getByTestId('offset-card-layer');
    const card = cssBox(await layer.boundingBox(), scale);
    await layer.tap();
    await expect(layer).toBeHidden();
    const windowHeight = (await device!.viewport()).height / scale;
    expect(windowHeight - card.height, 'the card is much smaller than the window').toBeGreaterThan(100);

    const onPage = async () => Math.abs((await height('offset-card-vh')) - card.height);
    expect(await onPage(), "100vh on the page is the card's height").toBeLessThanOrEqual(1);

    await screen.getByTestId('offset-card-target').tap();
    await expect(screen.getByTestId('offset-card-cover')).toBeVisible();
    const inModal = await height('offset-card-modal-vh');
    expect(
      Math.abs(inModal - windowHeight),
      `100vh in the Modal, ${inModal}, is the window's ${windowHeight}`,
    ).toBeLessThanOrEqual(1);

    await screen.getByRole('button', 'Close modal').tap();
    await expect(screen.getByTestId('offset-card-vh')).toBeVisible();
    expect(await onPage(), "100vh on the page is the card's height after the Modal").toBeLessThanOrEqual(1);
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

test(
  'a card reads the part of itself that the keyboard covers, and the part of the window while its Modal is open',
  {
    tags: [...scenarioTags('offset-card-react'), 'input'],
    ...only(['ios', 'android'], 'a soft keyboard over a card that is smaller than the window of its native host'),
    timeout: 120000,
  },
  async ({ browser, desktop, device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'offset-card-react');
    const scale = await cssScale(platform, device);

    // The dark layer has the exact box of the card.
    await screen.getByRole('button', 'Show dark layer').tap();
    const layer = screen.getByTestId('offset-card-layer');
    const card = await layer.boundingBox();
    await layer.tap();
    await expect(layer).toBeHidden();

    const read = async (testId: string) => {
      const text = (await screen.getByTestId(testId).textContent()) ?? '';
      return Number(/^Keyboard (\d+)$/.exec(text.trim())?.[1] ?? NaN);
    };
    /**
     * The height that the page reads, once it is at rest and covers what the driver measures above `bottom`.
     * That is a lower bound only. The driver's frame can start below the edge of the keyboard: 17 points on iOS.
     */
    const heightOver = async (testId: string, bottom: number, when: string) => {
      await expectKeyboardWindow(device!, when);
      let height = NaN;
      let reading = '';
      const settled = async () => {
        const last = height;
        height = await read(testId);
        // It throws while the keyboard changes from one field to the other.
        const covered = Math.max(0, bottom - (await keyboardTop(device!).catch(() => NaN))) / scale;
        reading = `Keyboard ${height}, the driver measures at least ${covered.toFixed(1)}`;
        return height === last && covered - height <= 8;
      };
      try {
        await expect.poll(settled, { timeout: 15000 }).toBe(true);
      } catch {
        throw new Error(`${when}: the reported height is less than the covered part. Last reading: ${reading}`);
      }
      return height;
    };

    const input = screen.getByTestId('offset-card-input');
    await input.tap();
    const cardBottom = card.y + card.height;
    const inCard = await heightOver('offset-card-keyboard', cardBottom, 'the card with the keyboard');

    // Real words: iOS marks a misspelled one.
    const keyboards = { browser, desktop, device };
    await typeFocused(input, 'quiz', keyboards);
    const field = screen.getByTestId('offset-card-modal-input');
    await expect(field).toBeFocused();
    // The Modal has the whole window.
    const screenBottom = (await device!.viewport()).height;
    const inModal = await heightOver('offset-card-modal-keyboard', screenBottom, 'the Modal opened');
    // The exact check. The same keyboard covers both, so the driver's frame does not count here. On a tall phone the
    // keyboard can end below the card.
    const below = (screenBottom - cardBottom) / scale;
    expect(below, 'the card ends above the bottom of the screen').toBeGreaterThan(40);
    const rest = Math.max(0, inModal - below);
    expect(Math.abs(inCard - rest), 'the card reads what the Modal reads, less the part below it').toBeLessThanOrEqual(
      1.5,
    );

    await typeFocused(field, 'quiz', keyboards);
    await expect(field).toBeHidden();
    await expect(input).toBeFocused();
    await expectKeyboardWindow(device!, 'the Modal closed');
    await expect
      .poll(() => read('offset-card-keyboard'), {
        timeout: 15000,
        message: 'the Modal closed: the card reads its own part again',
      })
      .toBe(inCard);
  },
);
