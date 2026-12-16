import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { ariaRole, isDesktop, isWeb } from '../../support/platform.ts';

for (const renderer of ['octane', 'react']) {
  const react = renderer === 'react';

  const showcase = react ? 'showcase-react' : 'showcase';
  test(
    renderer + ' pauses the market and filters the virtual list',
    { tags: scenarioTags(showcase) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, showcase);
      await screen.getByRole('button', 'Live').tap();
      await expect(screen.getByText(/^Paused · \d+ ticks$/)).toBeVisible();
      await screen.getByRole('button', 'Gainers').tap();
      await expect(screen.getByText(/^[1-4]\d{3} coins$/)).toBeVisible();
      await screen.getByRole('button', 'All').tap();
      await expect(screen.getByText('5000 coins')).toBeVisible();
    },
  );

  const universalUi = react ? 'universal-ui-react' : 'universal-ui';
  test(
    renderer + ' native button variants each deliver one press',
    { tags: scenarioTags(universalUi) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, universalUi);
      for (const [i, label] of ['Save', 'Share', 'Later'].entries()) {
        await screen.getByRole('button', label).tap();
        await expect(screen.getByText('Pressed ' + (i + 1) + ' times')).toBeVisible();
      }
    },
  );

  const images = react ? 'images-react' : 'images';
  test(
    renderer + ' exposes labeled image formats with nonempty frames',
    { tags: [...scenarioTags(images), 'a11y'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, images);
      for (const alt of ['jpeg', 'webp', 'gif', 'svg', 'data url', 'imported']) {
        const image = screen.getByRole('image', alt);
        await expect(image).toBeVisible();
        const box = await image.boundingBox();
        expect(Math.min(box.width, box.height)).toBeGreaterThan(0);
      }
    },
  );

  const systemModules = react ? 'system-modules-react' : 'system-modules';
  test(
    renderer + ' checks URL support without leaving the app',
    { tags: scenarioTags(systemModules) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, systemModules);
      await screen.getByRole('button', 'Can open').tap();
      await expect(
        screen.getByText(platform === 'web' ? 'canopen [true,true]' : /^canopen \[(true|false),false\]$/),
      ).toBeVisible();
    },
  );

  const pretext = react ? 'pretext-react' : 'pretext';
  test(
    renderer + ' switches Pretext to a measured bubble layout',
    { tags: scenarioTags(pretext) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, pretext);
      await screen.getByRole('button', 'Bubbles').tap();
      await expect(screen.getByText('Chat width', { exact: true })).toBeVisible();
      await expect(screen.getByText(/^relayout [\d.]+ ms$/)).toBeVisible();
    },
  );

  const streamingChat = react ? 'streaming-chat' : 'streaming-chat-octane';
  test(
    renderer + ' toggles the welcome message reasoning',
    { tags: scenarioTags(streamingChat) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, streamingChat);
      const toggle = screen.getByRole('button', 'Reasoning');
      const text = screen.getByText(
        /Workspace hydrated with zero layout duplication|Initialized GPUI & mobile streaming workspace/,
      );
      await toggle.tap();
      await expect(text.first()).toBeVisible();
      await toggle.tap();
      await expect(text).toBeHidden();
    },
  );
}

test(
  'React verifier runs all 20 modules and reports the aggregate',
  { tags: scenarioTags('registry-modules-react'), timeout: 60000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'registry-modules-react');
    await screen.getByTestId('run-all').tap();
    await expect(screen.getByTestId('run-all-summary')).toHaveText('all: 20/20 passed', { timeout: 30000 });
  },
);

test(
  'controlled field retains edits when reopened',
  { tags: scenarioTags('field-focus-value') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'field-focus-value');
    const open = screen.getByRole('button', 'Edit name');
    const name = screen.getByRole('textbox', 'Name');
    await open.tap();
    await expect(name).toHaveValue('Pedro Duarte');
    await name.fill('Ada');
    await screen.getByRole('button', 'Done').tap();
    await expect(screen.getByText('Name: Ada')).toBeVisible();
    await open.tap();
    await expect(name).toHaveValue('Ada');
  },
);

test(
  'React checkbox change carries the checked target',
  { tags: scenarioTags('event-targets-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'event-targets-react');
    await screen.getByTestId('check').tap();
    await expect(screen.getByTestId('check-change')).toHaveText('change ok');
  },
);

test(
  'React View and div pins have the same position within their stages',
  { tags: scenarioTags('view-defaults-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    // View uses border-box. The div's 2px border sits outside its content.
    for (const [kind, size] of [
      ['view', 20],
      ['div', 24],
    ] as const) {
      const stage = await screen.getByTestId(kind + '-stage').boundingBox();
      const pin = await screen.getByTestId(kind + '-pin').boundingBox();
      // Match the two physical pixels of edge snapping in tests/e2e/scenarios/view-defaults.
      const check = (actual: number, css: number) => {
        const expected = (css * stage.width) / 100;
        if (platform === 'android') expect(Math.abs(actual - expected)).toBeLessThanOrEqual(2);
        else expect(actual).toBeCloseTo(expected, 0);
      };
      check(pin.x - stage.x, 10);
      check(pin.y - stage.y, 10);
      check(pin.width, size);
      check(pin.height, size);
    }
  },
);

test(
  'React panel closes explicitly even when back is guarded',
  { tags: scenarioTags('close-watcher-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'close-watcher-react');
    await screen.getByRole('button', 'Keep the panel: off').tap();
    await screen.getByRole('button', 'Open panel').tap();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await screen.getByRole('button', 'Close panel').tap();
    await expect(screen.getByText('Panel closed', { exact: true })).toBeVisible();
    await expect(screen.getByText('Closed by back: 0')).toBeVisible();
  },
);

test(
  'React close watcher intercepts predictive back, honors cancel preventDefault, and releases back when closed',
  { tags: scenarioTags('close-watcher-react'), platforms: ['web', 'android'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'close-watcher-react');
    const closeRequest = () =>
      platform === 'android' ? device!.back() : screen.getByText('Close watcher').first().press('Escape');

    // 1. Open panel -> back closes the panel while keeping the screen open.
    await screen.getByRole('button', 'Open panel').tap();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await closeRequest();
    await expect(screen.getByText('Panel closed', { exact: true })).toBeVisible();
    await expect(screen.getByText('Closed by back: 1')).toBeVisible();
    await expect(screen.getByText('Close watcher').first()).toBeVisible();

    // 2. With cancel preventDefault() enabled, back keeps the panel open and stays registered.
    await screen.getByRole('button', 'Keep the panel: off').tap();
    await expect(screen.getByRole('button', 'Keep the panel: on')).toBeVisible();
    await screen.getByRole('button', 'Open panel').tap();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await closeRequest();
    await expect(screen.getByText('Kept on back: 1')).toBeVisible();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await expect(screen.getByText('Closed by back: 1')).toBeVisible();

    // 3. Unblocking cancel lets the next back close the panel.
    await screen.getByRole('button', 'Keep the panel: on').tap();
    await expect(screen.getByRole('button', 'Keep the panel: off')).toBeVisible();
    await closeRequest();
    await expect(screen.getByText('Panel closed', { exact: true })).toBeVisible();
    await expect(screen.getByText('Closed by back: 2')).toBeVisible();
    await expect(screen.getByText('Close watcher').first()).toBeVisible();

    // 4. With no watcher remaining, Android back is released back to the host Activity.
    if (platform === 'android') {
      await device!.back();
      await expect(screen.getByText('Close watcher')).toBeHidden();
    }
  },
);

test(
  'React coin list recycles the first row on scroll',
  { tags: scenarioTags('coin-list-react') },
  async ({ app, device, platform, screen, browser }: Fixtures) => {
    await openScenario({ app, device, platform }, 'coin-list-react');
    const first = screen.getByText('Volkin', { exact: true }).first();
    await expect(first).toBeVisible();
    // The web and the desktop host list a row for as long as the list keeps it mounted, past the edge
    // of the viewport too: the wheel turns far enough to leave the rows the list keeps around it.
    if (isWeb(platform)) {
      const box = await first.boundingBox();
      await browser.mouse.move(box.x, box.y);
      await browser.mouse.wheel(0, 1500);
    } else if (isDesktop(platform)) await screen.swipe({ direction: 'down', momentum: 'fast' });
    else await screen.swipe({ direction: 'down' });
    await expect(first).toBeHidden();
  },
);

test(
  'React Norrow filters the Browse list and restores the results',
  { tags: scenarioTags('norrow-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'norrow-react');
    await screen
      .getByRole(ariaRole(platform, 'tab', 'button'), 'Browse')
      .first()
      .tap();
    const search = screen.getByLabel('Search products');
    await expect(screen.getByText('Sorted by popularity').first()).toBeVisible();
    // Typed key by key: each input event's handler reads event.currentTarget (a native input
    // event once had none, and typing filtered nothing). The match stays, the rest goes.
    const stool = screen.getByRole('button', 'Compact stool, $176');
    const bottle = screen.getByRole('button', 'Everyday bottle, $26');
    await expect(bottle).toHaveCount(1);
    await search.pressSequentially('stool');
    await expect(search).toHaveValue('stool');
    await expect(stool).toHaveCount(1);
    await expect(bottle).toHaveCount(0);
    await search.fill('zzzzzzz');
    await expect(screen.getByText(/No products|No matches|No results/).first()).toBeVisible();
    await search.fill('');
    await expect(screen.getByText('Sorted by popularity').first()).toBeVisible();
  },
);

test(
  'Starter counter and Todo tab respond to taps',
  { tags: scenarioTags('starter-app') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'starter-app');
    await screen.getByRole('button', 'Count: 0').tap();
    await expect(screen.getByRole('button', 'Count: 1')).toBeVisible();
    await screen.getByRole('button', 'Todo').tap();
    await expect(screen.getByText('Tasks', { exact: true }).first()).toBeVisible();
  },
);

test(
  'React dialog returns focus to its trigger after exit',
  { tags: [...scenarioTags('element-api-react'), 'a11y'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'element-api-react');
    await screen.getByRole('button', 'Open dialog').tap();
    await expect(screen.getByText(/dialog open, focus: dialog-first/).first()).toBeVisible();
    await screen.getByRole('button', 'Cancel').tap();
    await expect(screen.getByText('dialog unmounted after exit, focus: open-dialog', { exact: true })).toBeVisible();
  },
);

test(
  'Relay threads drawer opens and closes from the unpaired screen',
  { tags: scenarioTags('codex-relay') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'codex-relay');
    const open = screen.getByRole('button', 'Open threads');
    await open.tap();
    const close = screen.getByRole('button', 'Close threads drawer');
    await close.tap();
    await expect(close).toBeHidden();
    await expect(open).toBeVisible();
  },
);
