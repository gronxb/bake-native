import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// <Header subtitle> on the Native header screen (examples/navigation): the subtitle is state, so a
// press on the bar's star item changes it. Where a bar shows a subtitle as a line of its own is
// the platform's choice; the rest of the header is scenarios/navigation/header.e2e.ts.

const subtitleLine =
  'only the Android bar shows the subtitle as a line of text: the web bar draws none, the desktop bar reads it as ' +
  "the title's description, and iOS has a subtitle from iOS 26 on";

for (const id of ['navigation', 'navigation-react'] as const) {
  const renderer = id === 'navigation' ? 'octane' : 'react';
  test(
    `${renderer} header subtitle shows the count the star item changes`,
    { ...only(['android'], subtitleLine), tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await expect(screen.getByText('0 starred', { exact: true })).toBeVisible();
      await screen.getByLabel('star', { exact: true }).tap();
      await expect(screen.getByText('1 starred', { exact: true })).toBeVisible();
    },
  );
}
