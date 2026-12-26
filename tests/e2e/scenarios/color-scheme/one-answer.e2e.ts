import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/color-scheme: `@media (prefers-color-scheme)`, `matchMedia` in plain JavaScript and React's `useColorScheme`
// have one answer, from the first render on. The test takes the scheme that the device, the browser or the computer
// has. A change of it is in platform/color-scheme.
for (const id of ['color-scheme-react', 'color-scheme'] as const) {
  test(
    `CSS, plain JavaScript and the renderer agree (${id})`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await expect(screen.getByText(/^plain: (light|dark)$/)).toBeVisible();
      const scheme = (await screen.getByText('plain: dark').isVisible()) ? 'dark' : 'light';
      await expect(screen.getByText(`css: ${scheme}`)).toBeVisible();
      await expect(screen.getByText(`css: ${scheme === 'dark' ? 'light' : 'dark'}`)).toBeHidden();
      await expect(screen.getByText(`first: ${scheme}`)).toBeVisible();
      if (id === 'color-scheme-react') await expect(screen.getByText(`hook: ${scheme}`)).toBeVisible();
      await expect(screen.getByText('events: none')).toBeVisible();
    },
  );
}
