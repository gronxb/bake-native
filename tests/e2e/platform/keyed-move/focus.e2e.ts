import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectRows } from '../../support/keyed-move.ts';
import { only } from '../../support/platform.ts';

// The row of the focused field moves to the end while the user types (#550). As with the DOM's
// moveBefore, the field keeps focus and keyboard, the next keys reach it, and the app hears no blur.

for (const id of ['keyed-move', 'keyed-move-react'] as const) {
  test(
    id + ' keeps the focus in a field whose row moves',
    {
      tags: [...scenarioTags(id), 'a11y'],
      ...only(
        ['ios', 'android', 'macos', 'windows'],
        'react-dom moves a node with insertBefore, which takes the focus away in a browser; the native hosts move it as moveBefore does',
      ),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const field = screen.getByRole('textbox', 'Note A');
      await field.tap();
      await expect(screen.getByTestId('state')).toHaveText('Order ABC focus 1 blur 0');
      await field.pressSequentially('az');
      await expectRows(screen, 'BCA');
      await expect(field).toBeFocused();
      await field.pressSequentially('b');
      await expect(field).toHaveValue('azb');
      await expect(screen.getByTestId('state')).toHaveText('Order BCA focus 1 blur 0');
    },
  );
}
