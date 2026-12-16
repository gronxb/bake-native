import { test } from 'e2e';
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
