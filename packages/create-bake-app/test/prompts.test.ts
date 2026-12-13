import assert from 'node:assert/strict';
import { CANCEL_SYMBOL, multiselect, select, text } from '@clack/prompts';
import { test, vi } from 'vitest';
import { platforms, projectName, renderer, template, theme } from '../src/prompts.ts';

vi.mock('@clack/prompts', async (load) => ({
  ...(await load<typeof import('@clack/prompts')>()),
  text: vi.fn(),
  select: vi.fn(),
  multiselect: vi.fn(),
}));

test('the wizard validates names, preserves the defaults and orders the selected platforms', async () => {
  vi.mocked(text).mockImplementationOnce(async ({ validate, defaultValue }) => {
    assert.ok(typeof validate === 'function');
    assert.equal(typeof validate('Bad Name'), 'string');
    assert.equal(validate('my-app'), undefined);
    return defaultValue!;
  });
  vi.mocked(select).mockImplementation(async ({ initialValue }) => initialValue);
  vi.mocked(multiselect).mockImplementationOnce(async ({ required, initialValues }) => {
    assert.equal(required, true);
    assert.deepEqual(initialValues, ['web', 'ios', 'android', 'mac', 'windows']);
    return ['android', 'web'];
  });
  assert.equal(await projectName(), 'my-bake-app');
  assert.equal(await template(), 'blank');
  assert.equal(await renderer(), 'react');
  assert.deepEqual(await platforms(), ['web', 'android']);
});

test('canceling a prompt interrupts scaffolding', async () => {
  vi.mocked(multiselect).mockResolvedValueOnce(CANCEL_SYMBOL);
  await assert.rejects(platforms(), /Cancelled/);
});

test('only React offers Base UI and the accent defaults to teal', async () => {
  vi.mocked(select).mockImplementation(async ({ initialValue }) => initialValue);
  for (const renderer of ['react', 'octane'] as const) {
    await template(renderer);
    const labels = vi.mocked(select).mock.lastCall![0].options.map((option) => option.label);
    assert.equal(
      labels.some((label) => label?.includes('Base UI')),
      renderer === 'react',
    );
    assert.equal(
      labels.some((label) => label?.includes('Radix')),
      false,
    );
  }
  assert.equal(await theme(), 'teal');
});
