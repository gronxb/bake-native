import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { osMajor } from '../../support/os-version.ts';
import { only } from '../../support/platform.ts';

// The native back button leads the header bar. iOS 26 names it `BackButton`; earlier releases give it
// no identifier, so it is found by its place.
const iosBack = (screen: Fixtures['screen']) => screen.getByRole('navigation').getByRole('button').first();

async function expectCatalog(screen: Fixtures['screen'], platform: Fixtures['platform']) {
  const catalog = platform === 'ios' ? screen.getByTestId('dev-settings') : screen.getByText('Browse by interest');
  await expect(catalog).toBeVisible();
  await expect(screen.getByText('Open Kyoto')).toBeHidden();
}

for (const id of ['router', 'router-react'] as const) {
  const options = {
    tags: scenarioTags(id),
    timeout: 90000,
    ...only(
      ['ios', 'android'],
      "leaves the example through the Brownfield host's native navigation: header button, system back and edge swipe",
    ),
  };

  test(
    `${id} the native header closes a freshly opened root`,
    options,
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id, { clearScreen: true });
      await expect(screen.getByText('Trips opened 0')).toBeVisible();
      if (platform === 'ios') await iosBack(screen).tap();
      else await screen.getByRole('button', 'Navigate up').tap();
      await expectCatalog(screen, platform);
    },
  );

  for (const input of ['button', 'edge swipe'] as const) {
    test(
      `${id} Brownfield ${input} returns to the first visit, then closes the example`,
      options,
      async ({ app, device, platform, screen }: Fixtures) => {
        // Android has a system back gesture from version 10 on. On Android 9 a swipe from the edge is a touch like
        // any other: it reaches the app, must not navigate, and the system's way back is the Back key.
        const edgeIsTouch =
          input === 'edge swipe' && platform === 'android' && (await osMajor(device!.unstable_raw)) < 10;
        // Start at the physical left edge so UIKit and Android receive a system back gesture.
        const edgeSwipe = () =>
          device!.unstable_raw.client.interactions.gesture({ kind: 'swipe', preset: 'right-edge' });
        async function back() {
          if (input === 'button' || edgeIsTouch) {
            if (platform === 'android') await device!.back();
            else await iosBack(screen).tap();
          } else {
            await edgeSwipe();
          }
        }

        await openScenario({ app, device, platform }, id, { clearScreen: true });
        await screen.getByText('Open Kyoto').tap();
        await expect(screen.getByText('Kyoto map')).toBeVisible();
        await expect(screen.getByText('Open Kyoto')).toBeHidden();
        await expect(screen.getByText('Kyoto · 0')).toBeVisible();
        if (input === 'edge swipe') {
          // Release a slow, short drag below the back threshold, then use the same screen's action.
          await device!.unstable_raw.client.interactions.gesture({
            kind: 'pan',
            origin: { x: 1, y: 360 },
            delta: { x: 48, y: 0 },
            durationMs: 900,
          });
          await screen.getByRole('button', 'Save').tap();
          await expect(screen.getByText('Kyoto · 1')).toBeVisible();
          await expect(screen.getByRole('button', 'Stars 1')).toBeVisible();
          if (edgeIsTouch) {
            await edgeSwipe();
            await screen.getByRole('button', 'Save').tap();
            await expect(screen.getByText('Kyoto · 2')).toBeVisible();
            await expect(screen.getByRole('button', 'Stars 2')).toBeVisible();
          }
        }
        await back();
        await expect(screen.getByText('Trips opened 1')).toBeVisible();
        await expect(screen.getByText('Kyoto map')).toBeHidden();
        await expect(screen.getByText('Itinerary', { exact: true })).toBeVisible();
        await expect(screen.getByRole('button', 'Explore')).toBeVisible();
        await expect(screen.getByRole('button', 'Save')).toBeHidden();
        // The next tap shows that this swipe did not close the example.
        if (edgeIsTouch) await edgeSwipe();
        // A stale entry in the router could survive even though the native view is gone.
        await screen.getByText('Try back').tap();
        await expect(screen.getByText('Already at start')).toBeVisible();
        await back();
        await expectCatalog(screen, platform);
      },
    );
  }
}
