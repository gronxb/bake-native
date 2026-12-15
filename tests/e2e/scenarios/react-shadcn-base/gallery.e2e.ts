import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { ariaRole, isMobile } from '../../support/platform.ts';
import { title, type Demo, type Group } from '../../../../examples/react-shadcn-base/src/gallery/catalog';

const options = { tags: scenarioTags('react-shadcn-base'), timeout: 300000 };
const wait = { timeout: 30000 };

async function openDemo({ app, device, platform, screen }: Fixtures, group: Group, id: Demo) {
  await openScenario({ app, device, platform }, 'react-shadcn-base');
  await screen.getByRole('button', 'Components').tap();
  if (group !== 'Actions') await screen.getByRole('button', group).tap();
  await screen.getByRole('button', title(id)).tap();
  await screen.getByRole('button', 'All components').waitFor(wait);
}

test(
  'Gallery approves a design and resets it when reopened',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    await openDemo({ app, device, platform, screen }, 'Actions', 'button');
    await screen.getByRole('button', 'Approve design').tap();
    await screen.getByRole('button', 'Undo approval').waitFor(wait);
    await screen.getByRole('button', 'Next').tap();
    await screen.getByRole('button', 'Add seat').tap();
    await screen.getByRole('button', 'Previous').tap();
    await expect(screen.getByRole('button', 'Approve design')).toBeVisible(wait);
  },
);
test('Gallery steps through a file upload', options, async ({ app, device, platform, screen }: Fixtures) => {
  await openDemo({ app, device, platform, screen }, 'Actions', 'progress');
  await screen.getByRole('button', 'Upload next').tap();
  await expect(screen.getByText('1 of 4 files')).toBeVisible(wait);
});
test('Gallery previews text and clears the draft', options, async ({ app, device, platform, screen }: Fixtures) => {
  await openDemo({ app, device, platform, screen }, 'Fields', 'input');
  await screen.getByRole('textbox', 'Draft').fill('Iris');
  if (platform === 'ios') await screen.getByText('Base UI').tap();
  else if (platform === 'android') await device!.dismissKeyboard();
  await screen.getByText('Preview: Iris').waitFor(wait);
  await screen.getByRole('button', 'Clear draft').tap();
  await expect(screen.getByText('No draft yet')).toBeVisible(wait);
});
test('Gallery changes the active tab', options, async ({ app, device, platform, screen }: Fixtures) => {
  await openDemo({ app, device, platform, screen }, 'Navigation', 'tabs');
  await screen.getByRole(ariaRole(platform, 'tab', 'button'), 'History').tap();
  await expect(screen.getByText('Two completed')).toBeVisible(wait);
  await expect(screen.getByText('Three pending')).not.toBeVisible(wait);
});
test('Gallery opens and dismisses a dialog', options, async ({ app, device, platform, screen }: Fixtures) => {
  await openDemo({ app, device, platform, screen }, 'Overlays', 'dialog');
  await screen.getByRole('button', 'Show details').tap();
  await screen.getByText('File details').waitFor(wait);
  await screen.getByRole('button', 'Got it').tap();
  await expect(screen.getByText('File details')).not.toBeVisible(wait);
  await expect(screen.getByRole('button', 'Show details')).toBeVisible(wait);
});
test(
  'Gallery confirms archiving after cancelling once',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    await openDemo({ app, device, platform, screen }, 'Overlays', 'alert-dialog');
    await screen.getByRole('button', 'Archive file').tap();
    await screen.getByRole('button', 'Cancel').tap();
    await screen.getByRole('button', 'Archive file').tap();
    await screen.getByRole('button', 'Confirm').tap();
    await expect(screen.getByRole('button', 'Archived')).toBeVisible(wait);
  },
);
test(
  'Gallery expands and collapses billing information',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    await openDemo({ app, device, platform, screen }, 'Content', 'accordion');
    const billing = screen.getByRole('button', 'Billing');
    await billing.tap();
    await screen.getByText('Invoices arrive monthly').waitFor(wait);
    await billing.tap();
    await expect(screen.getByText('Invoices arrive monthly')).not.toBeVisible(wait);
  },
);
test('Gallery switches the weekly table data', options, async ({ app, device, platform, screen }: Fixtures) => {
  await openDemo({ app, device, platform, screen }, 'Media', 'table');
  await screen.getByRole('button', 'Change week').tap();
  await expect(screen.getByText('Week 2 total: 29 hours')).toBeVisible(wait);
  await expect(isMobile(platform) ? screen.getByText('9') : screen.getByRole('cell', '9')).toBeVisible(wait);
});
test('Gallery adds a second message to the thread', options, async ({ app, device, platform, screen }: Fixtures) => {
  await openDemo({ app, device, platform, screen }, 'Messages', 'message-scroller');
  await screen.getByRole('button', 'Add reply').tap();
  await expect(screen.getByText('Reply 2')).toBeVisible(wait);
  await expect(screen.getByText('Reply 1')).toBeVisible(wait);
});
