import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';

// PROBE for #951, not for merge: which first Modal loses the focus of its first control, a field without
// `autoFocus`. Read it with the FOCUS-PROBE lines of the app's log.
const rows = [
  ['layer-focus', 'Open plain', 'Plain note'],
  ['layer-focus-react', 'Open plain', 'Plain note'],
  ['layer-focus', 'Open sheet', 'Sheet note'],
  ['layer-focus-react', 'Open sheet', 'Sheet note'],
  ['universal-ui', 'Edit name', 'Display name'],
  ['universal-ui-react', 'Edit name', 'Display name'],
] as const;

for (const [id, opener, name] of rows) {
  test(
    `focus probe: ${id} ${opener}`,
    { tags: [...scenarioTags(id), 'input'], timeout: 60000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('button', opener).tap();
      const field = screen.getByRole('textbox', name);
      await expect(field).toBeVisible();
      if (isMobile(platform))
        await expect
          .poll(() => device!.isKeyboardShown(), { timeout: 15000, message: 'the keyboard is up without a tap' })
          .toBe(true);
      await expect(field).toBeFocused();
    },
  );
}
