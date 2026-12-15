import { expect, test } from 'e2e';
import type { Screen } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// Norrow's Browse screen (examples/norrow): a tap on the search field brings the keyboard up; a
// tap on the page's background then puts it away and leaves the page where it was, as in
// Chromium (a tap outside a focused field blurs it, nothing scrolls). The page must not jump to
// its end when the keyboard goes down.
//
// The page's position is the search field's and the product count's: both are where they were
// before the field was tapped.

const settle = () => new Promise((r) => setTimeout(r, 900));

type Box = { x: number; y: number; width: number; height: number };

async function box(screen: Screen, find: () => ReturnType<Screen['getByText']>): Promise<Box> {
  const b = await find().first().boundingBox();
  if (!b) throw new Error('no box');
  return b;
}

type KeyboardUp = () => Promise<boolean>;

async function flow(screen: Screen, native: boolean, keyboardUp?: KeyboardUp) {
  // The section tabs: `tab`s on web, buttons in the native accessibility trees.
  await screen
    .getByRole(native ? 'button' : 'tab', 'Browse')
    .first()
    .tap();
  await settle();
  const field = () => screen.getByLabel('Search products');
  const count = () => screen.getByText('Sorted by popularity');
  const fieldBefore = await box(screen, field);
  const countBefore = await box(screen, count);

  await field().first().tap();
  await settle();
  if (keyboardUp) expect(await keyboardUp(), 'the keyboard is up').toBe(true);

  // The background: the product count's line (no listener), away from the field.
  await screen.tapAt({ x: countBefore.x + countBefore.width + 4, y: countBefore.y + countBefore.height / 2 });
  await settle();
  if (keyboardUp) expect(await keyboardUp(), 'the keyboard is down').toBe(false);

  // Still on screen: a page that jumped to its end took the field and the count with it.
  await expect(field(), 'the search field is still on screen (the page did not jump)').toBeVisible({ timeout: 3000 });
  await expect(count(), 'the product count is still on screen').toBeVisible({ timeout: 3000 });
  const fieldAfter = await box(screen, field);
  const countAfter = await box(screen, count);
  expect(
    Math.abs(fieldAfter.y - fieldBefore.y),
    `the search field stays (${fieldBefore.y}, then ${fieldAfter.y})`,
  ).toBeLessThanOrEqual(2);
  expect(
    Math.abs(countAfter.y - countBefore.y),
    `the page did not scroll (${countBefore.y}, then ${countAfter.y})`,
  ).toBeLessThanOrEqual(2);
}

test(
  'a tap on the background after the search field puts the keyboard away and keeps the scroll (web)',
  {
    tags: scenarioTags('norrow'),
    ...only(['web'], 'desktop Chromium has no software keyboard: checks ARIA tabs and that the page keeps its scroll'),
  },
  async ({ app, screen }) => {
    await openScenario({ app, platform: 'web' }, 'norrow');
    await settle();
    await flow(screen, false);
  },
);

test(
  'a tap on the background after the search field puts the keyboard away and keeps the scroll (iOS)',
  {
    tags: scenarioTags('norrow'),
    ...only(['ios'], 'asserts the iOS software keyboard goes up and down (device.isKeyboardShown)'),
  },
  async ({ device, screen }: Fixtures) => {
    await openScenario({ device, platform: 'ios' }, 'norrow');
    await settle();
    await flow(screen, true, () => device.isKeyboardShown());
  },
);

test(
  'a tap on the background after the search field puts the keyboard away and keeps the scroll (Android)',
  {
    tags: scenarioTags('norrow'),
    ...only(['android'], 'asserts the Android IME goes up and down (device.isKeyboardShown)'),
    timeout: 600000,
  },
  async ({ device, screen }: Fixtures) => {
    await openScenario({ device, platform: 'android' }, 'norrow');
    await settle();
    const imeShown = () => device.isKeyboardShown();
    await flow(screen, true, imeShown);
  },
);

async function scrollDismissFlow(screen: Screen, platform: string, keyboardUp: KeyboardUp) {
  await screen.getByRole('button', 'Browse').first().tap();
  await settle();
  const field = () => screen.getByLabel('Search products');
  const count = () => screen.getByText('Sorted by popularity');
  const fieldBox = await box(screen, field);
  const countBox = await box(screen, count);
  await field().first().tap();
  await settle();
  expect(await keyboardUp(), 'the keyboard is up after tapping Search products').toBe(true);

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
    await scrollDismissFlow(screen, 'ios', () => device.isKeyboardShown());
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
    const imeShown = () => device.isKeyboardShown();
    await scrollDismissFlow(screen, 'android', imeShown);
  },
);
