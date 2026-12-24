import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// examples/streaming-chat, the composer: a text area whose Enter sends the message. Only sending
// empties it, and no line break stays behind. Whether a server answers does not matter here.
// The space ends the word: in a word that is still open, an Android keyboard's Enter is a line
// break, as in Chrome.
for (const [id, renderer] of [
  ['streaming-chat-octane', 'Octane'],
  ['streaming-chat', 'React'],
] as const) {
  test(
    renderer + ' chat composer sends its message on Enter',
    { tags: [...scenarioTags(id), 'input'], timeout: 120000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const field = screen.getByRole('textbox', 'Message composer');
      await field.tap();
      await field.pressSequentially('hello ');
      await expect(field).toHaveValue('hello ');
      await field.press('Enter');
      await expect(field).toHaveValue('');
    },
  );
}
