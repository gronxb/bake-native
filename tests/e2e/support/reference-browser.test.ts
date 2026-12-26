import { expect, test } from 'vitest';
import { launchReference, pointerOf } from './reference-browser.ts';

test('a phone is used with a finger, everything else with a mouse', () => {
  expect(['ios', 'android', 'mac', 'macos', 'windows', 'web', undefined].map(pointerOf)).toEqual([
    'finger',
    'finger',
    'mouse',
    'mouse',
    'mouse',
    'mouse',
    'mouse',
  ]);
});

test.each(['finger', 'mouse'] as const)('a page styled in the reference browser sees the %s', async (pointer) => {
  const browser = await launchReference({}, pointer);
  try {
    // A context of its own with a scale and a size, as a comparison opens it.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
    const page = await context.newPage();
    await page.setContent(
      '<style>p { width: 1px; height: 1px } @media (hover: hover) { p { width: 2px } } @media (any-pointer: fine) { p { height: 2px } }</style><p>',
    );
    const size = await page.evaluate(() => {
      const { width, height } = getComputedStyle(document.querySelector('p')!);
      return [width, height];
    });
    expect(size).toEqual(pointer === 'mouse' ? ['2px', '2px'] : ['1px', '1px']);
  } finally {
    await browser.close();
  }
});

test.each([
  ['one wrong number', 'primaryHoverType=1,availableHoverTypes=2,primaryPointerType=2,availablePointerTypes=2'],
  [
    'a name that Blink does not know',
    // The right name says "mouse" beside it. Without it the machine answers, and one without a mouse says "none".
    'primaryHoverType=2,mainHoverType=1,availableHoverTypes=1,primaryPointerType=2,availablePointerTypes=2',
  ],
])('%s stops the run', async (_, settings) => {
  await expect(launchReference({}, 'finger', settings)).rejects.toThrow(/does not say \((any-)?hover: none\)/);
});
