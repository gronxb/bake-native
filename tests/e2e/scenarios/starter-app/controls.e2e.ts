import { expect, type Locator, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isWeb } from '../../support/platform.ts';

// The Controls demo of the starter app (examples/app, src/Controls.tsrx): a control shows the state
// JS holds, not the last tap.
// - Radios of one group (Small / Medium / Large, `name="size"`) tapped in turn: only the last one
//   stays checked, as in the browser. The hosts once kept every tapped radio checked (iOS,
//   Android): the core does not echo a user change back to the control, so its later "unchecked"
//   (when another radio of the group was checked) looked unchanged and was dropped.
// - A controlled checkbox that JS puts back to unchecked after a tap ("Share usage data"): the
//   host must show JS's state again.

const tags = scenarioTags('starter-app');
const ORDER = ['Small', 'Large', 'Medium'];
const SIZES = ['Small', 'Medium', 'Large'];

type Run = Pick<Fixtures, 'app' | 'device' | 'platform' | 'screen'>;

/** The Controls demo, opened from the app bar's switcher. */
async function openControls({ app, device, platform, screen }: Run) {
  await openScenario({ app, device, platform }, 'starter-app');
  await screen.getByRole('button', 'Controls').tap();
}

/**
 * Brings a control of the long demo into the window. A phone and a desktop window read a control
 * below the fold as hidden, which no role query matches, so they scroll until it shows; a page
 * scrolls the control into view.
 */
async function reveal(screen: Screen, platform: string, control: Locator, direction: 'up' | 'down') {
  if (!isWeb(platform)) await screen.scrollUntilVisible(control, { direction });
  else await control.scrollIntoView();
}

test(
  'starter app keeps one radio of a group checked',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openControls({ app, device, platform, screen });
    await reveal(screen, platform, screen.getByRole('radio', 'Large'), 'down');
    for (const tapped of ORDER) {
      await screen.getByRole('radio', tapped).tap();
      for (const size of SIZES) {
        const radio = screen.getByRole('radio', size);
        if (size === tapped) await expect(radio, `${size} after a tap on ${tapped}`).toBeChecked();
        else await expect(radio, `${size} after a tap on ${tapped}`).not.toBeChecked();
      }
      await expect(screen.getByText('Size ' + tapped[0], { exact: true })).toBeVisible();
    }
  },
);

test(
  'starter app shows a checkbox as JS holds it, not as it was tapped',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openControls({ app, device, platform, screen });
    const box = screen.getByRole('checkbox', 'Share usage data');
    await reveal(screen, platform, box, 'down');
    // The checkbox above it follows its taps (JS keeps what the tap set), so a tap does land here.
    const remember = screen.getByRole('checkbox', 'Remember this device');
    await expect(remember).toBeChecked();
    await remember.tap();
    await expect(remember).not.toBeChecked();

    await expect(box).not.toBeChecked();
    for (let i = 0; i < 2; i++) {
      await box.tap();
      await expect(box, `after tap ${i + 1}`).not.toBeChecked();
    }
  },
);
