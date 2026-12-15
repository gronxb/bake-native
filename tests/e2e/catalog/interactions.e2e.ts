import { expect, test } from 'e2e';
import { exercisePack } from '../holo-cards/pack-gestures';
import { type Fixtures, openScenario, scenarioTags } from '../scenarios';

for (const renderer of ['octane', 'react'] as const) {
  const react = renderer === 'react';

  const scroll = react ? 'scroll-react' : 'scroll';
  test(
    `${renderer} inner swipe moves the list without moving the page`,
    { tags: scenarioTags(scroll) },
    async ({ app, browser, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, scroll);
      await expect(screen.getByText('Inner scroll').first()).toBeVisible();
      await expect(screen.getByText('Row 1').first()).toBeVisible();
      const status = screen.getByTestId('status');
      await expect(status).toHaveText('list scrollTop 0');
      const list = screen.getByTestId('list');
      const box = await list.boundingBox();
      const x = box.x + box.width / 2;
      if (platform === 'web') {
        await browser.mouse.move(x, box.y + box.height / 2);
        await browser.mouse.wheel(0, box.height * 0.7);
      } else
        await screen.swipe({
          from: { x, y: box.y + box.height * 0.85 },
          to: { x, y: box.y + box.height * 0.15 },
          duration: 450,
        });
      await expect(status).toHaveText(/^list scrollTop [1-9]\d*$/);
      expect((await list.boundingBox()).y).toBeCloseTo(box.y, 0);
    },
  );

  const tabs = react ? 'tabs-react' : 'tabs';
  test(
    `${renderer} Inbox updates the unread count across native tabs`,
    { tags: scenarioTags(tabs) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, tabs);
      const tab = (name: string) =>
        platform === 'android' ? screen.getByText(name, { exact: true }) : screen.getByRole('tab', name);
      await tab('Inbox').tap();
      await screen.getByRole('button', 'Mark one read').tap();
      await tab('Profile').tap();
      await expect(screen.getByText('2 unread in your inbox')).toBeVisible();
      await tab('Today').tap();
      await expect(screen.getByText('Morning run · 1', { exact: true })).toBeVisible();
    },
  );

  test(
    `${renderer} a press held past a tap still runs its click`,
    { tags: scenarioTags(tabs) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, tabs);
      const tab = (name: string) =>
        platform === 'android' ? screen.getByText(name, { exact: true }) : screen.getByRole('tab', name);
      await tab('Inbox').tap();
      // The web clicks on release however long the finger was down; iOS once dropped it.
      await screen.getByRole('button', 'Mark one read').longPress({ duration: 1200 });
      await tab('Profile').tap();
      await expect(screen.getByText('2 unread in your inbox')).toBeVisible();
    },
  );

  const navigation = react ? 'navigation-react' : 'navigation';
  test(
    `${renderer} header actions update the contact rows`,
    { tags: scenarioTags(navigation) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, navigation);
      await screen.getByRole('button', 'star').tap();
      await expect(screen.getByText('Tap ★ in the bar · 1', { exact: true }).first()).toBeVisible();
    },
  );

  const textOnchange = react ? 'text-onchange-react' : 'text-onchange';
  test(
    `${renderer} a typed name reaches the controlled field mirror`,
    { tags: scenarioTags(textOnchange) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, textOnchange);
      await screen.getByRole('textbox', 'Name').fill('Ada');
      await expect(screen.getByTestId('field-mirror')).toHaveText('field: Ada');
    },
  );

  const safeArea = react ? 'safe-area-react' : 'safe-area';
  test(
    `${renderer} safe area keeps the first row clear of the header and composer`,
    { tags: scenarioTags(safeArea) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, safeArea);
      const bar = await screen.getByTestId('bar').boundingBox();
      const row = await screen.getByTestId('row-1').boundingBox();
      const composer = await screen.getByTestId('composer').boundingBox();
      expect(row.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      expect(composer.y).toBeGreaterThanOrEqual(row.y + row.height);
      if (react) return;
      await screen.getByTestId('read').tap();
      await expect(screen.getByTestId('insets')).toHaveText(/^js .+ css .+ same$/);
    },
  );

  const bouncingBalls = react ? 'bouncing-balls-react' : 'bouncing-balls';
  test(
    `${renderer} animation controls add and remove ten balls`,
    { tags: scenarioTags(bouncingBalls) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, bouncingBalls);
      const count = screen.getByTestId('ball-count');
      await screen.getByRole('button', '+10').tap();
      await expect(count).toHaveText('110');
      await screen.getByRole('button', '−10').tap();
      await expect(count).toHaveText('100');
    },
  );

  const video = react ? 'video-react' : 'video';
  test(
    `${renderer} video cycles through the object-fit modes`,
    { tags: scenarioTags(video) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, video);
      for (const fit of ['cover', 'fill', 'contain']) {
        await screen.getByTestId('fit').tap();
        await expect(screen.getByRole('button', 'fit: ' + fit)).toBeVisible();
      }
    },
  );
}

test(
  'React mount listener handles each tap exactly once',
  { tags: scenarioTags('mount-listener-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'mount-listener-react');
    const button = screen.getByRole('button', 'Count a tap');
    for (const count of [1, 2]) {
      await button.tap();
      await expect(screen.getByText('Ref listener taps: ' + count)).toBeVisible();
    }
  },
);

test(
  'tear the seam, pull the card free, then tilt it without moving the page',
  { tags: scenarioTags('holo-cards'), platforms: ['ios', 'android'], timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'holo-cards');
    await exercisePack(screen);
  },
);
