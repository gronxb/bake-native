// Not for main. What Chromium says of the pointer by itself on this machine, and with a setting it does not know.
import { chromium } from 'playwright';

const queries = ['hover', 'any-hover', 'pointer', 'any-pointer'].flatMap((name) =>
  (name.endsWith('hover') ? ['hover', 'none'] : ['fine', 'coarse', 'none']).map((value) => `(${name}: ${value})`),
);
for (const [what, settings] of [
  ['plain', ''],
  ['four unknown names', 'aHoverType=2,bHoverTypes=2,cPointerType=4,dPointerTypes=4'],
  ['the test of CI 51931905002', 'mainHoverType=1,availableHoverTypes=1,primaryPointerType=2,availablePointerTypes=2'],
  ['finger', 'primaryHoverType=1,availableHoverTypes=1,primaryPointerType=2,availablePointerTypes=2'],
  ['mouse', 'primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'],
] as const) {
  const browser = await chromium.launch({ args: settings ? [`--blink-settings=${settings}`] : [] });
  const page = await browser.newPage();
  const yes = await page.evaluate((all) => all.filter((query) => matchMedia(query).matches), queries);
  console.log(
    `${process.platform}, Chromium ${browser.version()}, ${chromium.executablePath().split(/[\\/]/).at(-3)}, ${what}: ${yes.join(' ')}`,
  );
  await browser.close();
}
