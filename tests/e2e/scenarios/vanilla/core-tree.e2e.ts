import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

const id = 'core-tree';
const tags = [...scenarioTags(id), 'a11y'];
test.describe('Plain JavaScript', { tags }, () => {
  test.beforeEach(async ({ app, device, platform }: Fixtures) => {
    await openScenario({ app, device, platform }, id);
  });

  test('creates, edits and removes a card', async ({ screen }: Fixtures) => {
    await screen.getByRole('button', 'Edit nodes').tap();
    await expect(screen.getByText('No card')).toBeVisible();
    await screen.getByRole('button', 'Create').tap();
    await expect(screen.getByText('First draft')).toBeVisible();
    await screen.getByRole('button', 'Update').tap();
    await expect(screen.getByText('Final draft')).toBeVisible();
    await expect(screen.getByText('First draft')).toBeHidden();
    await screen.getByRole('button', 'Remove').tap();
    await expect(screen.getByText('Card removed')).toBeVisible();
    await expect(screen.getByText('Final draft')).toBeHidden();
  });

  test('delivers one click per press', async ({ screen }: Fixtures) => {
    await screen.getByRole('button', 'Press').tap();
    await expect(screen.getByText('Presses 0')).toBeVisible();
    const increment = screen.getByRole('button', 'Increment');
    await increment.tap();
    await expect(screen.getByText('Presses 1')).toBeVisible();
    await increment.tap();
    await expect(screen.getByText('Presses 2')).toBeVisible();
  });

  test('mirrors text while editing', async ({ screen }: Fixtures) => {
    await screen.getByRole('button', 'Text input').tap();
    await expect(screen.getByText('Enter a name')).toBeVisible();
    const field = screen.getByRole('textbox', 'Name');
    await field.fill('Ada');
    await expect(field).toHaveValue('Ada');
    await expect(screen.getByText('Hello Ada')).toBeVisible();
  });

  test('opens and dismisses a modal', async ({ screen }: Fixtures) => {
    await screen.getByRole('button', 'Modal').tap();
    await expect(screen.getByText('Dialog closed')).toBeVisible();
    await screen.getByRole('button', 'Open dialog').tap();
    await expect(screen.getByText('Confirm choice')).toBeVisible();
    await screen.getByRole('button', 'Close dialog').tap();
    await expect(screen.getByText('Dialog closed')).toBeVisible();
    await expect(screen.getByText('Confirm choice')).toBeHidden();
  });

  test('unmounts and mounts a fresh, interactive root', async ({ screen }: Fixtures) => {
    const lifetime = screen.getByRole('button', 'Root lifetime');
    await lifetime.tap();
    await expect(screen.getByText('Mounted 1')).toBeVisible();
    await screen.getByRole('button', 'Mount again').tap();
    await expect(lifetime).toBeVisible();
    await expect(screen.getByText('Mounted 1')).toBeHidden();
    await lifetime.tap();
    await expect(screen.getByText('Mounted 2')).toBeVisible();
  });
});
