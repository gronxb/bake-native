import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// The Native header screen (examples/navigation): <Header> is the platform's own bar, once.
// - One title: the bar the host draws, with no second copy from the page.
// - A press on the bar's star item calls back into the page: every row shows the new count.
// - The bar follows the style the page asks for: inline keeps the title, transparent lets the
//   page draw under the bar.
// The subtitle is drawn by some bars only: platform/navigation/header-subtitle.e2e.ts.

for (const id of ['navigation', 'navigation-react'] as const) {
  const renderer = id === 'navigation' ? 'octane' : 'react';
  test(
    `${renderer} header has one title and follows the bar style the page asks for`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const contacts = screen.getByText('Contacts', { exact: true });
      await expect(contacts).toBeVisible();
      await expect(contacts).toHaveCount(1);

      await screen.getByRole('button', 'star').tap();
      await expect(screen.getByText('Tap ★ in the bar · 1', { exact: true }).first()).toBeVisible();

      await screen.getByText('Inline', { exact: true }).tap();
      await expect(contacts).toBeVisible();
      await expect(contacts).toHaveCount(1);
      await expect(screen.getByText('Under the bar', { exact: true })).toHaveCount(0);

      await screen.getByText('Transparent', { exact: true }).tap();
      await expect(screen.getByText('Under the bar', { exact: true })).toBeVisible();
      await expect(contacts).toBeVisible();
    },
  );
}
