import { test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { checkCardNavigation } from '../../support/card-navigation.ts';

test(
  'the card dismisses its sheet, shows the bundled Korean font on a pushed screen and returns',
  { tags: [...scenarioTags('offset-card-react'), 'a11y'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'offset-card-react');
    await checkCardNavigation({ app, device, platform, screen });
  },
);
