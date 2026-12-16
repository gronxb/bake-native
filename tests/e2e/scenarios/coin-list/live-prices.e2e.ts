import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// examples/react-coin-list quotes about a tenth of the rows on screen each second
// (src/quotes.ts; its rules: examples/react-coin-list/quotes.test.ts). A list that stops quoting
// shows the same prices for good.

const PRICE = /^\$\d[\d,]*\.\d+$/;

test(
  'a price on screen changes within three seconds',
  { tags: scenarioTags('coin-list-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'coin-list-react');
    const prices = screen.getByText(PRICE);
    await prices.first().waitFor();
    const first = (await prices.allTextContents()).join(' ');

    await expect
      .poll(async () => (await prices.allTextContents()).join(' '), {
        timeout: 3000,
        message: 'no price on screen changed in 3 s',
      })
      .not.toBe(first);
  },
);
