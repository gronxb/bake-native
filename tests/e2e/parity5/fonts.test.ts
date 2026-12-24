import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import record from '../../../native/rust/crates/bake-text/corpus/font-weights.json' with { type: 'json' };
import { FONT_FAMILY, FONT_FILES, parityFontFaces } from './variants.ts';
import { CHROMIUM_ARGS } from './web.ts';

const CUTS: Record<number, string> = {
  ...FONT_FILES,
  500: join(import.meta.dirname, 'fonts/BakeParitySans-Medium.ttf'),
};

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
/** The face Chromium draws each weight of `record.asked` with, for a family of the faces of `weights`. */
async function facesDrawn(weights: number[]) {
  const face = (weight: number, asked: string | number = weight) =>
    `@font-face { font-family: "${FONT_FAMILY}"; src: url("${dataUrl(CUTS[weight])}"); font-weight: ${asked} }`;
  const alone = new Map<number, number>();
  for (const w of weights) alone.set(await ink(w, face(w, '1 1000')), w);
  expect(alone.size, 'every cut looks different').toBe(weights.length);
  const drawn: number[] = [];
  for (const w of record.asked) drawn.push(alone.get(await ink(w, weights.map((x) => face(x)).join('\n'))) ?? NaN);
  return drawn;
}

// Every host is held to this record: `font_weights_match_chromium` in bake-text runs it against the core's rule.
test.each(record.families)('Chromium draws a family of $faces as the record says', async ({ faces, drawn }) => {
  expect(await facesDrawn(faces)).toEqual(drawn);
});

test('one face for all weights hides the weight', async () => {
  const one = parityFontFaces(dataUrl).split('\n')[0].replace('font-weight: 400', 'font-weight: 1 1000');
  expect(new Set([await ink(400, one), await ink(700, one)]).size).toBe(1);
});
