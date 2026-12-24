import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { COMPOSING_ENTERS, pressComposingEnter } from '../../support/composing-enter.ts';
import { only } from '../../support/platform.ts';

// examples/streaming-chat, the composer in a browser: the Enter that ends a composed word keeps the
// message, and the next Enter sends it. Enter on all five targets: scenarios/streaming-chat/enter.e2e.ts.
for (const [id, renderer] of [
  ['streaming-chat-octane', 'Octane'],
  ['streaming-chat', 'React'],
] as const) {
  test(
    renderer + ' chat composer keeps its message on the Enter that ends a composed word',
    { tags: [...scenarioTags(id), 'input'], ...only(['web'], "sends a browser's keydown of a composed Enter") },
    async ({ app, platform, screen, browser }: Fixtures) => {
      await openScenario({ app, platform }, id);
      const field = screen.getByRole('textbox', 'Message composer');
      await field.tap();
      await field.fill('안녕');
      // Only sending empties the composer.
      for (const enter of COMPOSING_ENTERS) {
        await pressComposingEnter(browser!, enter.isComposing);
        await expect(field, `${enter.browser}: the message is still in the composer`).toHaveValue('안녕');
      }
      await field.press('Enter');
      await expect(field).toHaveValue('');
    },
  );
}
