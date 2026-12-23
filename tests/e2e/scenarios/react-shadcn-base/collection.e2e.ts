import { expect, test, type Locator } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { ariaRole, isMobile, isWeb } from '../../support/platform.ts';

const options = { tags: scenarioTags('react-shadcn-base'), timeout: 300000 };
const wait = { timeout: 30000 };

async function reveal(screen: Fixtures['screen'], target: Locator) {
  if (!(await target.isVisible())) {
    await screen.swipe({ direction: 'down' });
    await expect(target).toBeVisible(wait);
  }
}

/** Where the toast of a save is. A device can answer after its 5 seconds are over: then a new save shows it again. */
async function toastBox({ platform, screen }: Pick<Fixtures, 'platform' | 'screen'>) {
  const toast = screen.getByText('Brief saved');
  for (let saves = 3; ; saves--) {
    // The web toast slides in for half a second.
    if (isWeb(platform)) await new Promise((done) => setTimeout(done, 800));
    try {
      await expect(toast).toBeVisible({ timeout: 5000 });
      return (await toast.boundingBox())!;
    } catch (error) {
      if (saves === 0) throw error;
    }
    await screen.getByRole('button', 'Save brief').tap();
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
  await save.tap();
  // The toast closes by itself, so look for it first.
  await toastBox({ platform, screen });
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
    // A full swipe on a phone would take the button that shows the scroll off the screen.
    const from = { x: pageBefore!.x + pageBefore!.width / 2, y: pageBefore!.y + pageBefore!.height / 2 };
    const saved = Date.now();
    await save.tap();
    const toastBefore = await toastBox({ platform, screen });
    if (isMobile(platform))
      await screen.swipe({ from, to: { ...from, y: from.y - pageBefore!.width / 3 }, duration: 350 });
    else await screen.swipe({ direction: 'down' });
    // Only a slow device may find the toast gone here: it stays for 5 seconds.
    const there = await screen.getByText('Brief saved').isVisible();
    expect(there || Date.now() - saved >= 5000, 'the toast is still there after the scroll').toBe(true);
    const toastAfter = await toastBox({ platform, screen });
    await expect(screen.getByText('Brief saved')).not.toBeVisible(wait);
    expect(Date.now() - saved, 'the toast stays for 5 seconds').toBeGreaterThanOrEqual(5000);
    const pageAfter = await save.boundingBox();
    expect(pageBefore!.y - pageAfter!.y, 'the page scrolled').toBeGreaterThan(20);
    expect(Math.abs(toastAfter.y - toastBefore.y), 'the toast moved').toBeLessThanOrEqual(2);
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
