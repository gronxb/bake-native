import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectPopoversPlaced } from '../../support/element-api/popovers.ts';

// examples/element-api: what a headless UI library needs from an element. A popover is placed by
// @floating-ui/core from the boxes its anchor and the page report: below a top anchor, above a
// bottom one (flipped), and 8px inside the right edge (shifted).

test(
  'a popover opens below a top anchor, flips above a bottom one and shifts inside the right edge',
  { tags: scenarioTags('element-api') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'element-api');
    await expectPopoversPlaced(screen);
  },
);

const EXPECTED_OFFSET_LOG = 'offset: 24,18 60x24 parent=stage rect=180x72 fixed=16,20,null';

for (const [label, id] of [
  ['Octane', 'element-api'],
  ['React', 'element-api-react'],
] as const) {
  test(
    `offsetLeft, offsetTop, offsetWidth, offsetHeight, and offsetParent match CSSOM View inside transformed containers (${label})`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('button', 'Measure offset').tap();
      await expect(screen.getByText(EXPECTED_OFFSET_LOG, { exact: true })).toBeVisible();
    },
  );

  test(
    `a padding of var() and its top side keep the order of the style when the variable changes (${label})`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      // Left and top of { padding: var(), paddingTop: 4 }, then of { paddingTop: 4, padding: var() }.
      await expect(screen.getByText('gaps: 6,4 6,6', { exact: true })).toBeVisible();
      await screen.getByRole('button', 'Toggle theme').tap();
      await expect(screen.getByText('gaps: 14,4 14,14', { exact: true })).toBeVisible();
      await screen.getByRole('button', 'Toggle theme').tap();
      await expect(screen.getByText('gaps: 6,4 6,6', { exact: true })).toBeVisible();
    },
  );

  test(
    `toggling a theme class on the top View updates inherited CSS custom properties (${label})`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await expect(screen.getByText('theme: light #fafafa #2563eb', { exact: true })).toBeVisible();
      await screen.getByRole('button', 'Toggle theme').tap();
      await expect(screen.getByText('theme: dark #121216 #60a5fa', { exact: true })).toBeVisible();
      await screen.getByRole('button', 'Toggle theme').tap();
      await expect(screen.getByText('theme: light #fafafa #2563eb', { exact: true })).toBeVisible();
    },
  );
}
