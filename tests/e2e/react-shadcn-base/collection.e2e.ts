import { expect, test } from 'e2e';
import { openScenario, scenarioTags } from '../scenarios';

const options = { tags: scenarioTags('react-shadcn-base'), platforms: ['web'] as ['web'] };

test('Studio kit saves a brief and announces the draft', options, async ({ app, device, platform, screen }) => {
  await openScenario({ app, device, platform }, 'react-shadcn-base');
  await screen.getByRole('button', 'Studio kit').tap();
  await screen.getByRole('textbox', 'Project name').fill('Orbit refresh');
  await screen.getByRole('switch', 'Notify reviewers').tap();
  await expect(screen.getByRole('switch', 'Notify reviewers')).not.toBeChecked();
  await screen.getByRole('button', 'Save brief').tap();
  await expect(screen.getByText('Saved Orbit refresh')).toBeVisible();
  await expect(screen.getByText('Brief saved')).toBeVisible();
});

test('Studio kit sends a reply and records a palette vote', options, async ({ app, device, platform, screen }) => {
  await openScenario({ app, device, platform }, 'react-shadcn-base');
  await screen.getByRole('button', 'Studio kit').tap();
  await screen.getByRole('tab', 'Inbox').tap();
  await screen.getByRole('textbox', 'Reply').fill('Mint works for Bloom');
  await screen.getByRole('button', 'Send reply').tap();
  await expect(screen.getByText('Mint works for Bloom')).toBeVisible();
  await screen.getByRole('radio', 'Mint').tap();
  await screen.getByRole('button', 'Vote').tap();
  await expect(screen.getByText('You chose Mint')).toBeVisible();
});

test('Studio kit changes weeks and expands the daily totals', options, async ({ app, device, platform, screen }) => {
  await openScenario({ app, device, platform }, 'react-shadcn-base');
  await screen.getByRole('button', 'Studio kit').tap();
  await screen.getByRole('tab', 'Reports').tap();
  await expect(screen.getByText(/26 of 40 hours/)).toBeVisible();
  await screen.getByRole('button', 'Week 2').tap();
  await screen.getByRole('button', 'Daily breakdown').tap();
  await expect(screen.getByText(/29 of 40 hours/)).toBeVisible();
  await expect(screen.getByRole('cell', '9')).toBeVisible();
});

test('Studio kit picks a project in the command dialog', options, async ({ app, device, platform, screen }) => {
  await openScenario({ app, device, platform }, 'react-shadcn-base');
  await screen.getByRole('button', 'Studio kit').tap();
  await screen.getByRole('tab', 'Tools').tap();
  await screen.getByRole('button', 'Find project').tap();
  const dialog = screen.getByRole('dialog', 'Projects');
  await expect(dialog).toBeVisible();
  await screen.getByRole('option', 'Orbit player').tap();
  await screen.getByRole('button', 'Done').tap();
  await expect(dialog).not.toBeVisible();
  await expect(screen.getByText('Orbit player')).toBeVisible();
  await screen.getByRole('button', 'Back to board').tap();
  await expect(screen.getByText('2 of 4 shipped')).toBeVisible();
});
