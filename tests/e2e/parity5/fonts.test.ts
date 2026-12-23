import { readFileSync } from 'node:fs';
import { type Browser, chromium, type Page } from 'playwright';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { FONT_FAMILY, parityFontFaces } from './variants.ts';
import { CHROMIUM_ARGS } from './web.ts';

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch({ args: CHROMIUM_ARGS });
  page = await browser.newPage({ viewport: { width: 400, height: 60 } });
});
afterAll(() => browser?.close());

const dataUrl = (file: string) => `data:font/ttf;base64,${readFileSync(file).toString('base64')}`;
/** How dark the text is at `weight`: the sum over all pixels. */
async function ink(weight: number, faces: string) {
  await page.setContent(
    `<style>${faces} body { margin: 0; font: ${weight} 32px "${FONT_FAMILY}"; font-synthesis: none }</style>Contacts 0123`,
  );
  await page.evaluate(() => document.fonts.ready);
  const { data } = PNG.sync.read(await page.screenshot());
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += 255 - data[i];
  return sum;
}
const inks = (faces: string) =>
  [400, 500, 501, 700].reduce<Promise<number[]>>(
    async (all, w) => [...(await all), await ink(w, faces)],
    Promise.resolve([]),
  );

// The hosts have the same case: `defaultFamilyTakesTheFaceTheCssRulePicks` (Android),
// `testDefaultFamilyTakesTheFaceTheCSSRulePicks` (iOS), `default_family_takes_the_face_the_css_rule_picks` (desktop).
test('Chromium draws 500 with the regular face and 501 with the bold one', async () => {
  const [regular, medium, above, bold] = await inks(parityFontFaces(dataUrl));
  expect(regular).toBeGreaterThan(0);
  expect(bold).toBeGreaterThan(regular * 1.1);
  expect([medium, above]).toEqual([regular, bold]);
});

test('one face for all weights hides the weight', async () => {
  const one = parityFontFaces(dataUrl).split('\n')[0].replace('font-weight: 400', 'font-weight: 1 1000');
  expect(new Set(await inks(one)).size).toBe(1);
});
