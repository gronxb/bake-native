// pnpm exec vitest run packages/testing/src/windows/fixture.test.ts
import { expect, test } from 'vitest';
import { desktopFixture } from './fixture.ts';

const operation = { timeoutMs: 1 };
const context = { operation: () => operation, fixture: (_name: string, surface: object) => surface } as any;

test('the text goes to the engine as it is, without clearing the field, within the budget of the step', async () => {
  const calls: unknown[][] = [];
  const type = async (...args: unknown[]) => void calls.push(args);
  await desktopFixture(() => ({ type }))(context).keyboard.type('05');
  expect(calls).toEqual([['05', { replace: false }, operation]]);
});

test('the refusal of the engine, such as no field with the focus, reaches the test', async () => {
  const type = () => Promise.reject(new Error('no text field has focus to type into'));
  await expect(desktopFixture(() => ({ type }))(context).keyboard.type('5')).rejects.toThrow('no text field has focus');
});
