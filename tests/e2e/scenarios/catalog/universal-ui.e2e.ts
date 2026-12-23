import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// Universal UI (examples/ui, both renderers): what a control does on each host. Visual parity of
// the same screen lives in brownfield-parity/universal-ui.e2e.ts.

const SLIDER_STEP = 5;

async function readSliderValue(screen: Screen): Promise<number> {
  const text = await screen.getByTestId('width-slider-value').textContent();
  const match = /^Slider value:\s*(\d+)%$/.exec(text?.trim() ?? '');
  if (!match) throw new Error(`Unexpected slider value readout: ${JSON.stringify(text)}`);
  return Number(match[1]);
}

async function moveSliderToFraction(
  screen: Screen,
  platform: string,
  fraction: number,
  box: { x: number; y: number; width: number; height: number },
) {
  const midY = box.y + box.height / 2;
  const targetX = box.x + box.width * fraction;
  if (platform === 'ios') {
    // UIKit UISlider ignores single track taps away from the thumb; drag from the current thumb
    // center to the target track position so the exact same width-scaled track mapping is exercised.
    const current = await readSliderValue(screen);
    const thumbInset = Math.min(14, box.width / 4);
    const thumbX = box.x + thumbInset + (current / 100) * Math.max(0, box.width - 2 * thumbInset);
    await screen.swipe({ from: { x: thumbX, y: midY }, to: { x: targetX, y: midY }, duration: 250 });
  } else {
    await screen.tapAt({ x: targetX, y: midY });
  }
  const targetPct = Math.round(fraction * 100);
  const withinOneStep = new RegExp(
    `^Slider value: (${targetPct - SLIDER_STEP}|${targetPct}|${targetPct + SLIDER_STEP})%$`,
  );
  await expect(screen.getByTestId('width-slider-value')).toHaveText(withinOneStep);
}

for (const id of ['universal-ui', 'universal-ui-react'] as const) {
  test(
    `${id}: Enter in the Display name field runs onSubmitEditing`,
    { tags: [...scenarioTags(id), 'input'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('button', 'Edit name').tap();
      const field = screen.getByRole('textbox', 'Display name');
      await field.tap();
      // agent-device types through its own keyboard, which commits each letter, so this does not
      // reach Android's composing case (keydown as `Process`); primitives.native.test.ts covers
      // the native submit event it relies on.
      await field.pressSequentially('a');
      await field.press('Enter');
      // onSubmitEditing closes the sheet.
      await expect(field).not.toBeVisible();
    },
  );

  test(
    `${id}: full-width Slider in a padded row maps 25% and 75% track taps before and after container resize`,
    { tags: [...scenarioTags(id), 'input'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);

      const aboutTab =
        platform === 'android' ? screen.getByText('About', { exact: true }) : screen.getByRole('tab', 'About');
      await aboutTab.tap();
      await screen.getByRole('button', 'Slider width test').tap();

      const row = screen.getByTestId('slider-padded-row');
      const slider = screen.getByTestId('width-slider');
      const valueLabel = screen.getByTestId('width-slider-value');
      await expect(slider).toBeVisible();
      await expect(valueLabel).toHaveText('Slider value: 50%');

      // 1) Initial wide padded row (320px with 16px padding -> 288px track, overriding the 160px default).
      const wideRowBox = (await row.boundingBox())!;
      const wideBox = (await slider.boundingBox())!;
      expect(wideBox.width, 'Slider width: 100% fills the padded row').toBeGreaterThan(wideRowBox.width * 0.8);
      await moveSliderToFraction(screen, platform, 0.25, wideBox);
      await moveSliderToFraction(screen, platform, 0.75, wideBox);

      // 2) Shrink the padded row (200px with 16px padding -> 168px track) and verify 25% & 75% still map accurately.
      await screen.getByRole('button', 'Narrow row').tap();
      await expect(screen.getByRole('button', 'Wide row')).toBeVisible();

      const narrowRowBox = (await row.boundingBox())!;
      const narrowBox = (await slider.boundingBox())!;
      expect(narrowBox.width, 'Slider resizes down with its container').toBeLessThan(wideBox.width * 0.7);
      expect(narrowBox.width, 'Resized Slider still fills the narrower padded row').toBeGreaterThan(
        narrowRowBox.width * 0.75,
      );
      await moveSliderToFraction(screen, platform, 0.25, narrowBox);
      await moveSliderToFraction(screen, platform, 0.75, narrowBox);
    },
  );

  test(
    `${id}: hidden Host, Column, Row and Text show when hidden is removed and hide again`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const aboutTab =
        platform === 'android' ? screen.getByText('About', { exact: true }) : screen.getByRole('tab', 'About');
      await aboutTab.tap();
      await screen.getByRole('button', 'Slider width test').tap();

      const parts = ['host', 'column', 'row', 'text'].map((part) =>
        screen.getByText(`Narrow: ${part}`, { exact: true }),
      );
      await expect(screen.getByTestId('width-slider-value')).toBeVisible();
      for (const part of parts) await expect(part).not.toBeVisible();

      await screen.getByRole('button', 'Narrow row').tap();
      for (const part of parts) await expect(part).toBeVisible();

      await screen.getByRole('button', 'Wide row').tap();
      for (const part of parts) await expect(part).not.toBeVisible();
    },
  );

  test(
    `${id}: clicking and dragging the Volume slider updates its value`,
    { tags: [...scenarioTags(id), 'input'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const slider = screen.getByRole('slider');
      await expect(slider).toBeVisible();
      await expect(screen.getByText('40%', { exact: true })).toBeVisible();

      const box = await slider.boundingBox();
      const midY = box.y + box.height / 2;
      const x25 = box.x + box.width * 0.25;
      const x75 = box.x + box.width * 0.75;

      if (platform === 'ios') {
        // UIKit UISlider ignores single track taps away from the thumb; drag from the 40% thumb.
        const thumbInset = Math.min(14, box.width / 4);
        const usable = Math.max(0, box.width - 2 * thumbInset);
        const thumb40 = box.x + thumbInset + 0.4 * usable;
        await screen.swipe({ from: { x: thumb40, y: midY }, to: { x: x25, y: midY }, duration: 250 });
        await expect(screen.getByText(/^(10|20|30)%$/)).toBeVisible();
        await screen.swipe({ from: { x: x25, y: midY }, to: { x: x75, y: midY }, duration: 250 });
        await expect(screen.getByText(/^(70|80|90)%$/)).toBeVisible();
      } else {
        await screen.tapAt({ x: x25, y: midY });
        await expect(screen.getByText(/^(20|30)%$/)).toBeVisible();
        await screen.swipe({ from: { x: x25, y: midY }, to: { x: x75, y: midY }, duration: 200 });
        await expect(screen.getByText(/^(70|80)%$/)).toBeVisible();
      }
    },
  );
}
