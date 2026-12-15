import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isWeb, only } from '../../support/platform.ts';
import { openComponent } from '../../support/react-shadcn/gallery.ts';

// examples/react-shadcn, the gallery's Slider and Resizable pages under a hardware keyboard: an arrow
// key steps the control that has the focus.
const HARDWARE_KEYBOARD = only(
  ['web', 'macos', 'windows'],
  'steps a slider thumb and a panel separator with the arrow keys of a hardware keyboard',
);

test(
  'an arrow key steps the thumb it is pressed on, of a slider with two',
  { tags: scenarioTags('react-shadcn'), ...HARDWARE_KEYBOARD, timeout: 120000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Slider');
    await expect(screen.getByText('Volume 50 · Range 25–75')).toBeVisible();
    // Radix names a thumb only when the slider has two (Minimum, Maximum).
    await screen.getByRole('slider', 'Maximum').press('ArrowLeft');
    await expect(screen.getByText('Volume 50 · Range 25–70')).toBeVisible();
    await screen.getByRole('slider', 'Minimum').press('ArrowRight');
    await expect(screen.getByText('Volume 50 · Range 30–70')).toBeVisible();
  },
);

// The macOS engine gives an AX splitter (a focusable separator, as AX names it) no reference, so
// it can neither focus one nor send it a key.
const SEPARATOR_KEYBOARD = only(
  ['web', 'windows'],
  'steps a panel separator with an arrow key; the macOS desktop engine cannot focus an AX splitter or send it a key',
);

test(
  'an arrow key on a separator moves the boundary between its resizable panels',
  { tags: scenarioTags('react-shadcn'), ...SEPARATOR_KEYBOARD, timeout: 120000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Resizable');
    const second = screen.getByText('Two', { exact: true }).first();
    const before = await second.boundingBox();
    if (!before) throw new Error('The second panel needs a box');
    // The first separator: between panel One and the group that holds Two and Three.
    const separator = screen.getByRole('separator').first();
    // The DOM carries the first panel's share of the group on the separator.
    if (isWeb(platform)) await expect(separator).toHaveAttribute('aria-valuenow', '50');
    await separator.press('ArrowRight');
    if (isWeb(platform)) await expect(separator).toHaveAttribute('aria-valuenow', '55');
    // Panel One grew: the label centered in the panels after it moved right.
    await expect.poll(async () => (await second.boundingBox())?.x ?? 0).toBeGreaterThan(before.x + 2);
  },
);
