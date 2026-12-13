import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../scenarios';

for (const id of ['router', 'router-react'] as const) {
  const options = { tags: scenarioTags(id), timeout: 90000 };

  test(
    `${id} tabs keep detail visits and local state across native back`,
    { ...options, timeout: 180000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id, { clearScreen: true });
      const select = (name: string) =>
        screen.getByRole(platform === 'android' ? 'group' : 'tab', { name, exact: true }).tap();
      await screen.getByText('Browse tabs').tap();
      await screen.getByText('Open museum').tap();
      await screen.getByText('Tickets 0').tap();
      await select('Notes');
      await screen.getByText('Read note').tap();
      await expect(screen.getByText('Close note')).toBeVisible();
      await select('Places');
      await expect(screen.getByText('Tickets 1')).toBeVisible();
      if (platform === 'android') await device!.back();
      else if (platform === 'ios') await screen.getByTestId('BackButton').tap();
      else await screen.getByText('Leave museum').tap();
      await expect(screen.getByText('Open museum')).toBeVisible();
      await select('Notes');
      await expect(screen.getByText('Close note')).toBeVisible();
      await select('Notes');
      await expect(screen.getByText('Read note')).toBeVisible();
      await screen.getByText('Exit tabs').tap();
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
    `${id} an unknown launch path shows the fallback`,
    options,
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id, { clearScreen: true, screen: '/missing' });
      await expect(screen.getByText('Trip not found')).toBeVisible();
      await expect(screen.getByText('My trips')).toBeHidden();
    },
  );
}
