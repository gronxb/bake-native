import { readFileSync } from 'node:fs';
import { expect } from 'e2e';
import { PNG } from 'pngjs';
import type { Fixtures } from '../scenarios.ts';
import { atRest } from './at-rest.ts';
import { inkSpan } from './ink-span.ts';
import { VIEWPORT } from './viewport.ts';

export async function checkCardNavigation({ app, device, platform, screen }: Fixtures) {
  const sheet = screen.getByRole('button', 'Card sheet');
  const close = screen.getByRole('button', 'Dismiss card sheet');
  const push = screen.getByRole('button', 'Card details');
  await sheet.tap();
  await expect(close).toBeVisible();
  await atRest(close);
  await app.screenshot('card-sheet');
  await close.tap();
  await expect(close).toBeHidden();
  await expect(push).toBeVisible();
  await app.screenshot('card-sheet-closed');
  await push.tap();
  const back = screen.getByRole('button', 'Return to card');
  await expect(back).toBeVisible();
  await atRest(back);
  const sample = screen.getByTestId('card-korean');
  const control = screen.getByTestId('card-mono');
  await expect(sample).toHaveText('한국어iiiiiiii');
  await expect(control).toHaveText('한국어iiiiiiii');
  const korean = await atRest(sample);
  const mono = await atRest(control);
  const width = device ? (await device.viewport()).width : VIEWPORT.width;
  const png = PNG.sync.read(readFileSync(await app.screenshot('card-details')));
  const span = inkSpan(png, korean, width);
  // Bake Corpus Sans: three Hangul advances of 1884 and eight of 563 at 2048 units/em.
  // At 24 px that is 119 px in a 230 px box. Hangul alone also has this advance on Android's
  // system font. The narrow letters distinguish the file from its explicit monospace fallback.
  expect(span, 'the bundled font draws the whole sample').toBeGreaterThan(0.46);
  expect(span, 'the sample fits its measured advances').toBeLessThan(0.55);
  expect(inkSpan(png, mono, width) - span, 'the fallback alone draws a wider sample').toBeGreaterThan(0.16);
  if (platform === 'android') await device!.back();
  else await back.tap();
  await expect(back).toBeHidden();
  await expect(sheet).toBeVisible();
  await app.screenshot('card-returned');
}
