// Chromium for a probe that measures where things are drawn, as on a real screen of `scale` device px per CSS px.
// `deviceScaleFactor` alone snaps in CSS px, which no Chrome on such a screen does (`chromiumArgs` in web.ts says why),
// so a probe opens its page here and never sets a scale itself.
import { chromium } from 'playwright';
import { chromiumArgs } from './web.ts';

export async function openProbePage(scale: number, viewport: { width: number; height: number }) {
  const args: string[] = chromiumArgs(scale);
  const browser = await chromium.launch({ args });
  const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
  const forced = args.find((arg) => arg.startsWith('--force-device-scale-factor='));
  console.log(`Chromium ${browser.version()}, scale ${scale} set by ${forced ?? 'the default of 1, no argument'}`);
  return { browser, page };
}
