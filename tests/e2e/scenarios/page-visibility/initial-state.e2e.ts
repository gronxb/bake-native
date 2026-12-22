import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/page-visibility: document.visibilityState is "visible" from the first render on every
// host (a browser tab, an app in the foreground, a desktop window on screen), nothing has changed
// yet, and Stop listening removes the visibilitychange listener.
//
// What hides the page is each host's own: no engine hides a headless Chromium tab or minimises a
// desktop window, so the hidden / visible round trip is in platform/page-visibility (the mobile
// app sent to the home screen and reopened).
test(
  'the page is visible from the first render and Stop listening turns the listener off',
  { tags: scenarioTags('page-visibility') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'page-visibility');
    await expect(screen.getByText('first render: visible')).toBeVisible();
    await expect(screen.getByText('now: visible')).toBeVisible();
    await expect(screen.getByText('changes: none')).toBeVisible();
    await expect(screen.getByText('listening: on')).toBeVisible();

    await screen.getByRole('button', 'Stop listening').tap();

    await expect(screen.getByText('listening: off')).toBeVisible();
    await expect(screen.getByText('now: visible')).toBeVisible();
    await expect(screen.getByText('changes: none')).toBeVisible();
  },
);

test(
  'AppState isolates two brownfield roots and rejects global reads',
  { tags: scenarioTags('page-visibility') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'page-visibility');
    await expect(screen.getByText('AppState active')).toBeVisible();
    await screen.getByRole('button', 'Hide embedded root').tap();
    await expect(screen.getByText('active/0 background E_ROOT_CONTEXT calls=1')).toBeVisible();
    await expect(screen.getByText('now: visible')).toBeVisible();
  },
);
