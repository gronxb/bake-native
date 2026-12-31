import { expect, test } from 'e2e';
import type { Screen } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectKeyboardWindow } from '../../support/keyboard/frame.ts';
import { box, settle } from '../../support/norrow/browse.ts';
import { only } from '../../support/platform.ts';

// Norrow's Browse screen (examples/norrow): a tap on the search field brings the soft keyboard up;
// dragging the product list then puts it away. Only a phone has a keyboard that a scroll puts
// away: the tap on the background that blurs the field on every host is the common test,
// scenarios/norrow/search-blur-keeps-scroll.e2e.ts.

async function scrollDismissFlow(screen: Screen, platform: string, device: Fixtures['device']) {
  const keyboardUp = () => device!.isKeyboardShown();
  await screen.getByRole('button', 'Browse').first().tap();
  await settle();
  const field = () => screen.getByLabel('Search products');
  const count = () => screen.getByText('Sorted by popularity');
  const fieldBox = await box(field);
  const countBox = await box(count);
  await field().first().tap();
  await settle();
  expect(await keyboardUp(), 'the keyboard is up after tapping Search products').toBe(true);
  await expectKeyboardWindow(device!, 'Search products tapped');

  if (platform === 'android') {
    // Drag upward inside the visible scrollable region above the software keyboard
    // (a full-screen directional swipe starts inside the IME window on Android).
    const swipeX = Math.round(countBox.x + countBox.width / 2);
    await screen.swipe({
      from: { x: swipeX, y: Math.round(countBox.y + countBox.height) },
      to: { x: swipeX, y: Math.round(fieldBox.y) },
      duration: 450,
    });
  } else {
    await screen.swipe({ direction: 'down' });
  }
  await settle();
  expect(await keyboardUp(), 'scrolling the product list puts the keyboard away').toBe(false);
}

test(
  'scrolling after focusing the search field puts the keyboard away (iOS)',
  {
    tags: scenarioTags('norrow'),
    ...only(['ios'], 'asserts a full-screen swipe puts the iOS software keyboard away (device.isKeyboardShown)'),
  },
  async ({ device, screen }: Fixtures) => {
    await openScenario({ device, platform: 'ios' }, 'norrow');
    await settle();
    await scrollDismissFlow(screen, 'ios', device);
  },
);

test(
  'scrolling after focusing the search field puts the keyboard away (Android)',
  {
    tags: scenarioTags('norrow'),
    ...only(['android'], 'asserts a drag that starts above the IME window puts the Android keyboard away'),
    timeout: 600000,
  },
  async ({ device, screen }: Fixtures) => {
    await openScenario({ device, platform: 'android' }, 'norrow');
    await settle();
    await scrollDismissFlow(screen, 'android', device);
  },
);
