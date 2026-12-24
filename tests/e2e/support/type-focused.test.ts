import { expect, test } from 'vitest';
import { typeAtFocus } from './type-focused.ts';

type Keyboards = Parameters<typeof typeAtFocus>[1];

test('the text goes once to the keyboard of the target, and nothing else is asked of it', async () => {
  const typed: string[] = [];
  const type = (name: string) => async (text: unknown) => void typed.push(`${name} ${JSON.stringify(text)}`);
  const targets = {
    browser: { keyboard: { type: type('browser') } },
    desktop: { keyboard: { type: type('desktop') } },
    device: { unstable_raw: { client: { interactions: { type: type('device') } } } },
  };
  for (const name of ['browser', 'desktop', 'device'] as const)
    await typeAtFocus('5', { [name]: targets[name] } as unknown as Keyboards);
  expect(typed).toEqual(['browser "5"', 'desktop "5"', 'device {"text":"5"}']);
});

test('a target without a keyboard fails', async () => {
  await expect(typeAtFocus('5', {})).rejects.toThrow('no keyboard to type "5" with');
});
