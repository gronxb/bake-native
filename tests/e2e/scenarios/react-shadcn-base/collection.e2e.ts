import { expect, test, type Locator } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { ariaRole, isMobile, isWeb } from '../../support/platform.ts';

const options = { tags: scenarioTags('react-shadcn-base'), timeout: 300000 };
const wait = { timeout: 30000 };

async function reveal(screen: Fixtures['screen'], target: Locator) {
  if (!(await target.isVisible())) {
    await screen.swipe({ direction: 'down' });
    await expect(target).toBeVisible(wait);
    await atRest(target);
  }
}

const TOAST_MS = 5000;
const EXTRA_SAVES = 3;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Saves the brief. The toast must be there from `shown` until `TOAST_MS` after `from`, on a slow device too. */
async function saveBrief({ platform, screen }: Pick<Fixtures, 'platform' | 'screen'>) {
  const from = Date.now();
  await screen.getByRole('button', 'Save brief').tap();
  // The web toast slides in for half a second.
  if (isWeb(platform)) await pause(800);
  return { from, shown: Date.now() + 2000 };
}

/**
 * Where the toast of `saved` is, and the save that showed it. No toast while it must be there is a failure.
 * Only a phone that looks after the toast's time is over gets a new save, and each one is printed.
 */
async function toastBox(on: Pick<Fixtures, 'platform' | 'screen'>, saved: { from: number; shown: number }) {
  const toast = on.screen.getByText('Brief saved');
  for (let extra = 1; ; extra++) {
    let began = 0;
    for (let ended = 0; ended < saved.from + TOAST_MS; await pause(100)) {
      began = Date.now();
      if (await toast.isVisible()) {
        const box = await toast.boundingBox().catch(() => null);
        if (box) return { box, saved };
      }
      ended = Date.now();
      const late = ended >= saved.from + TOAST_MS;
      expect(late || began < saved.shown, 'the save shows its toast for 5 seconds').toBe(true);
    }
    const look = `the last look began ${began - saved.from} ms after the save`;
    if (!isMobile(on.platform)) throw new Error(`No toast within 5 seconds: ${look}.`);
    if (extra > EXTRA_SAVES) throw new Error(`No look within 5 seconds of ${EXTRA_SAVES} extra saves: ${look}.`);
    console.log(`Toast: extra save ${extra} of ${EXTRA_SAVES} on ${on.platform}, ${look}.`);
    saved = await saveBrief(on);
  }
}

test('Studio kit saves a brief and announces the draft', options, async ({ app, device, platform, screen }) => {
  await openScenario({ app, device, platform }, 'react-shadcn-base');
  await screen.getByRole('button', 'Studio kit').tap();
  await screen.getByRole('textbox', 'Project name').fill('Orbit refresh');
  if (platform === 'ios') await screen.getByText('Creative brief').tap();
  else if (platform === 'android') await device.dismissKeyboard();
  const notify = screen.getByRole(platform === 'ios' ? 'button' : 'switch', 'Notify reviewers');
  if (!isWeb(platform)) await reveal(screen, notify);
  await notify.tap();
  await expect(screen.getByText('Reviewers muted')).toBeVisible(wait);
  if (!isMobile(platform)) await expect(screen.getByRole('switch', 'Notify reviewers')).not.toBeChecked();
  const save = screen.getByRole('button', 'Save brief');
  if (!isWeb(platform)) await reveal(screen, save);
  const saved = await saveBrief({ platform, screen });
  // The toast closes by itself, so look for it first.
  await toastBox({ platform, screen }, saved);
  if (!isWeb(platform)) await reveal(screen, screen.getByText('Saved Orbit refresh'));
  await expect(screen.getByText('Saved Orbit refresh')).toBeVisible(wait);
});

test(
  'Studio kit toast stays put while the page scrolls, then closes',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn-base');
    await screen.getByRole('button', 'Studio kit').tap();
    // The open field and the line that a save adds leave the page room to scroll down on every target.
    const access = screen.getByRole('button', 'Access code');
    if (!isWeb(platform)) await reveal(screen, access);
    await access.tap();
    const save = screen.getByRole('button', 'Save brief');
    await expect(save).toBeVisible(wait);
    const pageBefore = await save.boundingBox();
    const saved = await saveBrief({ platform, screen });
    const before = await toastBox({ platform, screen }, saved);
    if (isMobile(platform)) {
      // On the free page: the web library's toast takes a drag that starts on it, and the page stays then.
      const free = await screen.getByText('Quality 80%').boundingBox();
      const from = { x: free!.x + free!.width / 2, y: free!.y + free!.height / 2 };
      expect(from.y, 'the drag starts above the toast').toBeLessThan(before.box.y - 2 * before.box.height);
      // A full swipe would take the button that shows the scroll off the screen.
      await screen.swipe({ from, to: { ...from, y: from.y - pageBefore!.width / 3 }, duration: 350 });
    } else await screen.swipe({ direction: 'down' });
    const after = await toastBox({ platform, screen }, { ...before.saved, shown: 0 });
    await expect(screen.getByText('Brief saved')).not.toBeVisible(wait);
    expect(Date.now() - after.saved.from, 'the toast stays for 5 seconds').toBeGreaterThanOrEqual(TOAST_MS);
    const pageAfter = await save.boundingBox();
    expect(pageBefore!.y - pageAfter!.y, 'the page scrolled').toBeGreaterThan(20);
    expect(Math.abs(after.box.y - before.box.y), 'the toast moved').toBeLessThanOrEqual(2);
  },
);

test('Studio kit sends a reply and records a palette vote', options, async ({ app, device, platform, screen }) => {
  await openScenario({ app, device, platform }, 'react-shadcn-base');
  await screen.getByRole('button', 'Studio kit').tap();
  await screen.getByRole(ariaRole(platform, 'tab', 'button'), 'Inbox').tap();
  await screen.getByRole('textbox', 'Reply').fill('Mint works for Bloom');
  if (platform === 'ios') await screen.getByText('Brand designer').tap();
  else if (platform === 'android') await device.dismissKeyboard();
  await screen.getByRole('button', 'Send reply').last().tap();
  await expect(screen.getByText('Mint works for Bloom')).toBeVisible(wait);
  if (!isWeb(platform)) await reveal(screen, screen.getByRole('button', 'Vote'));
  await screen.getByRole('radio', 'Mint').tap();
  await screen.getByRole('button', 'Vote').tap();
  await expect(screen.getByText('You chose Mint')).toBeVisible(wait);
});

test('Studio kit changes weeks and expands the daily totals', options, async ({ app, device, platform, screen }) => {
  await openScenario({ app, device, platform }, 'react-shadcn-base');
  await screen.getByRole('button', 'Studio kit').tap();
  await screen.getByRole(ariaRole(platform, 'tab', 'button'), 'Reports').tap();
  await expect(screen.getByText(/26 of 40 hours/)).toBeVisible(wait);
  await screen.getByRole('button', 'Week 2').tap();
  await screen.getByRole('button', 'Daily breakdown').tap();
  await expect(screen.getByText(/29 of 40 hours/)).toBeVisible(wait);
  await expect(
    platform === 'ios'
      ? screen.getByRole('text', '9')
      : isMobile(platform)
        ? screen.getByText('9')
        : screen.getByRole('cell', '9'),
  ).toBeVisible(wait);
});

test('Studio kit picks a project in the command dialog', options, async ({ app, device, platform, screen }) => {
  await openScenario({ app, device, platform }, 'react-shadcn-base');
  await screen.getByRole('button', 'Studio kit').tap();
  await screen.getByRole(ariaRole(platform, 'tab', 'button'), 'Tools').tap();
  await screen.getByRole('button', 'Find project').tap();
  const dialog =
    platform === 'ios'
      ? screen.getByRole('text', 'Projects')
      : isMobile(platform)
        ? screen.getByText('Projects')
        : screen.getByRole('dialog', 'Projects');
  await expect(dialog).toBeVisible(wait);
  await screen.getByRole(ariaRole(platform, 'option', 'button', 'text') as 'option', 'Orbit player').tap();
  await screen.getByRole('button', 'Done').tap();
  await expect(dialog).not.toBeVisible(wait);
  await expect(screen.getByText(/^Orbit player/)).toBeVisible(wait);
  await screen.getByRole('button', 'Back to board').tap();
  await expect(screen.getByText('2 of 4 shipped')).toBeVisible(wait);
});

test(
  'Studio navigation opens the hours report and returns to the project table',
  options,
  async ({ app, device, platform, screen }) => {
    await openScenario({ app, device, platform }, 'react-shadcn-base');
    const menu = screen.getByRole('button', 'Open navigation');
    if (await menu.isVisible()) await menu.tap();
    await screen.getByRole('button', 'Reports').tap();
    await expect(screen.getByText(/26 of 40 hours/)).toBeVisible(wait);
    await screen.getByRole('button', 'Back to board').tap();
    await expect(screen.getByRole('button', 'Bloom identity')).toBeVisible(wait);
  },
);
