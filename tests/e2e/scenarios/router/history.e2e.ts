import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { cssScale } from '../../support/css-box.ts';
import { isMobile } from '../../support/platform.ts';
import { VIEWPORT } from '../../support/viewport.ts';

/** CSS px. The padding of `.screen` in the example. */
const PADDING = 24;

for (const id of ['router', 'router-react'] as const) {
  const options = { tags: scenarioTags(id), timeout: 90000 };

  test(
    `${id} hides the tab bar on About and restores the same layout on back`,
    // 26 steps, each one round trip to the device and no fixed wait: on a farm-leased Android
    // emulator a tap took 2-6 s and a read 1-2 s, 53-75 s for the steps after a launch of 6-40 s,
    // and the run ended at 93 s against 90 s.
    { ...options, timeout: 180000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id, { clearScreen: true });
      await screen.getByText('Browse tabs').tap();
      const select = async (name: string) => {
        const tab = screen.getByRole(platform === 'android' ? 'group' : 'tab', { name, exact: true });
        if (platform !== 'ios') return tab.tap();
        // UIKit exposes the selected tab's icon over its tap target on iOS 18+.
        const { x, y, width, height } = (await tab.boundingBox())!;
        await screen.tapAt({ x: x + width / 2, y: y + height / 2 });
      };
      const tabs = screen.getByRole(platform === 'android' ? 'group' : 'tab', { name: 'Notes', exact: true });
      const open = screen.getByRole('button', 'Go About');
      await expect(tabs).toBeVisible();
      await expect(open).toBeVisible();
      const before = await open.boundingBox();
      const tabsBefore = await tabs.boundingBox();
      expect(before).not.toBeNull();
      expect(tabsBefore).not.toBeNull();

      // Round-trip away from and back to the initial tab before the first push so Android tab
      // detach/re-attach (`display: none` -> visible) cannot silently disable Fragment transitions.
      await select('Notes');
      await expect(screen.getByText('Read note')).toBeVisible();
      await select('Places');
      await expect(open).toBeVisible();

      // Programmatic back from a hideTabBarOn screen restores both layout and the pinned tab bar.
      await open.tap();
      const back = screen.getByRole('button', 'Back to places');
      await expect(back).toBeVisible();
      await expect(tabs).toBeHidden();
      await back.tap();
      await expect(back).toBeHidden();
      await expect(tabs).toBeVisible();
      await expect(open).toBeVisible();
      await expect.poll(() => open.boundingBox()).toEqual(before);
      await expect.poll(() => tabs.boundingBox()).toEqual(tabsBefore);

      // Native back from the same hideTabBarOn screen re-pins the tab bar and keeps tabs interactive.
      await open.tap();
      await expect(back).toBeVisible();
      await expect(tabs).toBeHidden();
      if (platform === 'android') await device!.back();
      else if (platform === 'ios') await screen.getByRole('navigation').getByRole('button').tap();
      else await back.tap();
      await expect(back).toBeHidden();
      await expect(tabs).toBeVisible();
      await expect(open).toBeVisible();
      await expect.poll(() => open.boundingBox()).toEqual(before);
      await expect.poll(() => tabs.boundingBox()).toEqual(tabsBefore);
      await select('Notes');
      await expect(screen.getByText('Read note')).toBeVisible();
      await select('Places');
      await expect(open).toBeVisible();
    },
  );

  test(
    `${id} tabs keep detail visits and local state across native back`,
    { ...options, timeout: 180000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id, { clearScreen: true });
      const select = async (name: string) => {
        const tab = screen.getByRole(platform === 'android' ? 'group' : 'tab', { name, exact: true });
        if (platform !== 'ios') return tab.tap();
        // UIKit exposes the selected tab's icon over its tap target on iOS 18.
        const { x, y, width, height } = (await tab.boundingBox())!;
        await screen.tapAt({ x: x + width / 2, y: y + height / 2 });
      };
      await screen.getByText('Browse tabs').tap();
      await screen.getByText('Open museum').tap();
      await screen.getByText('Tickets 0').tap();
      await select('Notes');
      await screen.getByText('Read note').tap();
      await expect(screen.getByText('Close note')).toBeVisible();
      await select('Places');
      await expect(screen.getByText('Tickets 1')).toBeVisible();
      if (platform === 'android') await device!.back();
      else if (platform === 'ios') await screen.getByRole('navigation').getByRole('button').tap();
      else await screen.getByText('Leave museum').tap();
      await expect(screen.getByText('Open museum')).toBeVisible();
      await select('Notes');
      await expect(screen.getByText('Close note')).toBeVisible();
      await select('Notes');
      await expect(screen.getByText('Read note')).toBeVisible();
      await screen.getByRole('button', 'Exit tabs').tap();
      await expect(screen.getByText('Open Kyoto')).toBeVisible();
    },
  );

  async function openCity({ app, device, platform, screen }: Fixtures) {
    await openScenario({ app, device, platform }, id, { clearScreen: true });
    await screen.getByText('Open Kyoto').tap();
    await expect(screen.getByText('Kyoto map')).toBeVisible();
    await expect(screen.getByText('Open Kyoto')).toBeHidden();
    await expect(screen.getByText('Previous stop available', { exact: true })).toBeVisible();
  }

  test(
    `${id} header actions belong to the visible visit`,
    options,
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id, { clearScreen: true });
      await expect(screen.getByText('Itinerary', { exact: true })).toBeVisible();
      await screen.getByRole('button', 'Explore').tap();
      await expect(screen.getByText('Kyoto · 0')).toBeVisible();
      await expect(screen.getByRole('button', 'Explore')).toBeHidden();
      await screen.getByRole('button', 'Save').tap();
      await expect(screen.getByText('Kyoto · 1')).toBeVisible();
      await expect(screen.getByRole('button', 'Stars 1')).toBeVisible();
      await screen.getByRole('button', 'Open guide').tap();
      await expect(screen.getByText('Kyoto guide')).toBeVisible();
      await expect(screen.getByText('Kyoto · 0')).toBeVisible();
      await screen.getByRole('button', 'Save').tap();
      await expect(screen.getByRole('button', 'Stars 1')).toBeVisible();
      await screen.getByRole('button', 'Previous stop').tap();
      await expect(screen.getByText('Kyoto map')).toBeVisible();
      await expect(screen.getByText('Kyoto guide')).toBeHidden();
      await screen.getByRole('button', 'Save').tap();
      await expect(screen.getByText('Kyoto · 2')).toBeVisible();
      await expect(screen.getByRole('button', 'Stars 2')).toBeVisible();
    },
  );

  test(`${id} back at the root keeps the same visit`, options, async ({ app, device, platform, screen }: Fixtures) => {
    await openCity({ app, device, platform, screen });
    await screen.getByRole('button', 'Previous stop').tap();
    await expect(screen.getByText('Trips opened 1')).toBeVisible();
    await screen.getByText('Try back').tap();
    await expect(screen.getByText('Already at start')).toBeVisible();
    await expect(screen.getByText('Trips opened 1')).toBeVisible();
  });

  test(
    `${id} replace discards only the top visit and restores default search`,
    options,
    async ({ app, device, platform, screen }: Fixtures) => {
      await openCity({ app, device, platform, screen });
      await screen.getByRole('button', 'Stars 0').tap();
      await expect(screen.getByRole('button', 'Stars 1')).toBeVisible();
      await screen.getByRole('button', 'Replace with Osaka').tap();
      await expect(screen.getByText('Osaka guide')).toBeVisible();
      await expect(screen.getByText('Osaka · 0')).toBeVisible();
      await expect(screen.getByText('Kyoto map')).toBeHidden();
      await expect(screen.getByRole('button', 'Stars 0')).toBeVisible();
      await screen.getByRole('button', 'Previous stop').tap();
      await expect(screen.getByText('Trips opened 1')).toBeVisible();
      await expect(screen.getByText('Kyoto map')).toBeHidden();
    },
  );

  test(
    `${id} pop(2) restores the original visit and popToTop keeps the root`,
    options,
    async ({ app, device, platform, screen }: Fixtures) => {
      await openCity({ app, device, platform, screen });
      await screen.getByRole('button', 'Stars 0').tap();
      await expect(screen.getByRole('button', 'Stars 1')).toBeVisible();
      await screen.getByRole('button', 'Open guide').tap();
      await expect(screen.getByText('Kyoto guide')).toBeVisible();
      await expect(screen.getByText('Kyoto map')).toBeHidden();
      await screen.getByRole('button', 'Stars 0').tap();
      await expect(screen.getByRole('button', 'Stars 1')).toBeVisible();
      await screen.getByRole('button', 'Open guide').tap();
      await expect(screen.getByRole('button', 'Stars 0')).toBeVisible();
      await expect(screen.getByRole('button', 'Stars 1')).toBeHidden();
      await screen.getByRole('button', 'Back two stops').tap();
      await expect(screen.getByText('Kyoto map')).toBeVisible();
      await expect(screen.getByText('Open Kyoto')).toBeHidden();
      await expect(screen.getByRole('button', 'Stars 1')).toBeVisible();
      await expect(screen.getByText('Kyoto · 1')).toBeVisible();
      await screen.getByRole('button', 'Open guide').tap();
      await expect(screen.getByText('Kyoto guide')).toBeVisible();
      await expect(screen.getByText('Kyoto map')).toBeHidden();
      await screen.getByRole('button', 'All trips').tap();
      await expect(screen.getByText('Trips opened 1')).toBeVisible();
      await expect(screen.getByText('Itinerary', { exact: true })).toBeVisible();
    },
  );

  test(
    `${id} reset creates a fresh root and removes the previous history`,
    options,
    async ({ app, device, platform, screen }: Fixtures) => {
      await openCity({ app, device, platform, screen });
      await screen.getByRole('button', 'Open guide').tap();
      await expect(screen.getByText('Kyoto guide')).toBeVisible();
      await expect(screen.getByText('Kyoto map')).toBeHidden();
      await screen.getByRole('button', 'Start over').tap();
      await expect(screen.getByText('Trips opened 0')).toBeVisible();
      await expect(screen.getByText('Itinerary', { exact: true })).toBeVisible();
      await screen.getByText('Try back').tap();
      await expect(screen.getByText('Already at start')).toBeVisible();
      await expect(screen.getByText('Kyoto map')).toBeHidden();
      // The new root has the same title and action ID, but a new handler.
      await screen.getByRole('button', 'Explore').tap();
      await expect(screen.getByText('Kyoto map')).toBeVisible();
      await expect(screen.getByText('Kyoto · 0')).toBeVisible();
    },
  );

  test(`${id} changing groups clears private visits`, options, async ({ app, device, platform, screen }: Fixtures) => {
    await openCity({ app, device, platform, screen });
    await screen.getByRole('button', 'Sign out').tap();
    await expect(screen.getByText('Signed out')).toBeVisible();
    await expect(screen.getByRole('button', 'Save')).toBeHidden();
    await expect(screen.getByRole('button', 'Explore')).toBeHidden();
    await screen.getByText('Sign in').tap();
    await expect(screen.getByText('Trips opened 0')).toBeVisible();
    await expect(screen.getByText('Itinerary', { exact: true })).toBeVisible();
    await screen.getByText('Try back').tap();
    await expect(screen.getByText('Already at start')).toBeVisible();
  });

  // A page with `flex: 1` at its root, whose action has `margin-top: auto`.
  test(
    `${id} a page with flex: 1 is as high as its screen`,
    options,
    async ({ app, device, platform, screen }: Fixtures) => {
      await openCity({ app, device, platform, screen });
      await screen.getByRole('button', 'Sign out').tap();
      const heading = screen.getByText('Signed out');
      await expect(heading).toBeVisible();
      const scale = await cssScale(platform, device);
      const top = await atRest(heading);
      const action = await atRest(screen.getByTestId('sign-in'));
      // The suite fixes the size of the web page and of the desktop window; the device decides its own.
      const end = isMobile(platform) ? (await device!.viewport()).height : top.y + (VIEWPORT.height - PADDING) * scale;
      const gap = (end - action.y - action.height) / scale - PADDING;
      expect(gap, 'CSS px between the page and the end of its screen').toBeGreaterThanOrEqual(-2);
      // A phone may keep a system bar below the page: Android's three buttons take 48.
      expect(gap, 'CSS px between the page and the end of its screen').toBeLessThanOrEqual(isMobile(platform) ? 48 : 2);
    },
  );

  test(
    `${id} a deep link starts a new root and search belongs to that visit`,
    options,
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id, {
        clearScreen: true,
        screen: '/city/Tokyo',
        screenParams: { tab: 'events' },
      });
      await expect(screen.getByText('Tokyo events')).toBeVisible();
      await expect(screen.getByText('Start of trip')).toBeVisible();
      await screen.getByRole('button', 'Open guide').tap();
      await expect(screen.getByText('Tokyo guide')).toBeVisible();
      await expect(screen.getByText('Tokyo events')).toBeHidden();
      await screen.getByRole('button', 'Previous stop').tap();
      await expect(screen.getByText('Tokyo events')).toBeVisible();
    },
  );

  test(
    `${id} transition presets and atomic replace run cleanly across repeated cycles`,
    // 2 cycles of 11 presets, 96 steps that are each one round trip to the device (a tap, or the
    // read that checks it) and no fixed wait. On a farm-leased Android emulator the first 70 took
    // 178.7 s (2.55 s each: a tap 2-5 s, a read 1-2 s): about 245 s for all of them.
    { ...options, timeout: 360000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id, { clearScreen: true });
      await screen.getByRole('button', 'Transitions').tap();
      await expect(screen.getByText('Transition templates')).toBeVisible();

      const presets: ReadonlyArray<readonly [string, string]> = [
        ['default', 'Platform default push'],
        ['none', 'Instant swap without motion'],
        ['fade', 'Cross-fade · 360ms easeInOut'],
        ['fadeFromBottom', '16% rise + fade · 500ms'],
        ['fadeFromTop', '56dp drop + fade · 500ms'],
        ['slideFromRight', 'Conveyor slide right · 450ms'],
        ['slideFromLeft', 'Conveyor slide left · 450ms'],
        ['slideFromBottom', 'Bottom sheet slide · 450ms'],
        ['slideFromTop', 'Top drop slide · 450ms'],
        ['iosFromRight', '30% parallax right · 450ms'],
        ['iosFromLeft', '30% parallax left · 450ms'],
      ];

      for (let cycle = 1; cycle <= 2; cycle++) {
        for (const [preset, detail] of presets) {
          await screen.getByRole('button', { name: preset, exact: true }).tap();
          await expect(screen.getByText(detail, { exact: true })).toBeVisible();
          if (preset === 'slideFromRight') {
            await screen.getByRole('button', 'Replace push').tap();
            await expect(screen.getByText('Replaced with push motion', { exact: true })).toBeVisible();
            const replacePop = screen.getByRole('button', 'Replace pop');
            await atRest(replacePop);
            await replacePop.tap();
            await expect(screen.getByText('Replaced with pop motion', { exact: true })).toBeVisible();
            await atRest(screen.getByRole('button', 'Done'));
          }
          await screen.getByRole('button', 'Done').tap();
          await expect(screen.getByText('Transition templates')).toBeVisible();
        }
        await expect(screen.getByText(`Built-in stack motion · ${cycle * presets.length} played`)).toBeVisible();
      }
    },
  );

  test(
    `${id} an unknown launch path shows the fallback`,
    options,
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id, { clearScreen: true, screen: '/missing' });
      await expect(screen.getByText('Trip not found')).toBeVisible();
      await expect(screen.getByText('My trips')).toBeHidden();
    },
  );
}
