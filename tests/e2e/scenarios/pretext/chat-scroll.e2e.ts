import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// examples/pretext/react, the 10k chat: a virtualized list whose React scroll handler reads
// event.currentTarget.scrollTop and rebinds the rows around it. On native hosts a scroll event once
// had no currentTarget: the handler threw and the chat stopped drawing rows as it scrolled.
test(
  'React pretext chat: scrolling draws the rows further down',
  { tags: scenarioTags('pretext-react'), timeout: 120000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'pretext-react');
    await screen.getByRole('button', '10k chat').tap();
    const chat = screen.getByTestId('chat-scroll');
    await expect(screen.getByTestId('bubble-0')).toBeVisible();
    // The first screen draws at most 96 rows (indexes 0 to 95). A row from index 100 on exists
    // only once the scroll handler has read the offset and the list rebound its rows.
    await chat.scrollUntilVisible(screen.getByTestId(/^bubble-[1-9]\d{2,}$/).first(), {
      direction: 'down',
      timeout: 60_000,
    });
    await expect(screen.getByText('heights match')).toBeVisible();
  },
);
