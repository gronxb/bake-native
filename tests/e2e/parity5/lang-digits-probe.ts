// Which digits Chromium draws for a bold number at each `lang` (#1018). Bake Parity Sans has a second,
// shorter set of digits that `locl` puts in for its Latin, Cyrillic and Greek scripts; a number has no
// script of its own, so Chromium takes one from the language.
//
//   node tests/e2e/parity5/lang-digits-probe.ts <out dir>
//
// Prints the height of the number in device px next to two references that do not depend on `lang`:
// "normal" switches `locl` off, "latin" stands behind a Latin letter in the same run.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright';
import { PNG } from 'pngjs';
import { chromiumArgs } from './web.ts';

const SCALES = [1, 2, 2.625, 3];
const LANGS = ['', 'en', 'ko', 'ko-KR', 'ja', 'zh-Hans'];
const SIZE = 32;
const ROW = 60;
const WIDTH = 300;

const out = resolve(process.argv[2] ?? 'lang-digits-probe');
mkdirSync(out, { recursive: true });
const font = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'fonts/BakeParitySans-Bold.ttf')).href;

/** `inside`: the language of the element. Else it is the language of the page, as an app sets it. */
const html = (page: string, inside: string) => `<!doctype html><html${page && ` lang="${page}"`}><style>
@font-face { font-family: 'Bake Parity Sans'; font-weight: 700; src: url('${font}'); }
html, body { margin: 0; background: #fff; }
div { font: 700 ${SIZE}px/${ROW}px 'Bake Parity Sans'; height: ${ROW}px; padding-left: 8px; color: #000; white-space: pre; }
.off { font-feature-settings: 'locl' 0; }
.hidden { color: transparent; }
</style><body${inside && ` lang="${inside}"`}><div>11111</div><div class="off">11111</div><div><span class="hidden">H</span>11111</div>`;

/** The inked height of each row in device px. The coverage of the edge rows makes it a fraction. */
function heights(file: Buffer, scale: number) {
  const png = PNG.sync.read(file);
  return [0, 1, 2].map((row) => {
    const lines: number[] = [];
    for (let y = Math.round(row * ROW * scale); y < Math.round((row + 1) * ROW * scale); y++) {
      let sum = 0;
      for (let x = 0; x < png.width; x++) sum += 255 - png.data[(y * png.width + x) * 4]!;
      lines.push(sum);
    }
    // A full line of the stems of "1": the median of the inked lines.
    const inked = lines.filter((sum) => sum > 0).sort((a, b) => a - b);
    if (!inked.length) throw new Error(`row ${row} is empty`);
    const full = inked[inked.length >> 1]!;
    const first = lines.findIndex((sum) => sum > 0);
    const last = lines.findLastIndex((sum) => sum > 0);
    // The foot of the "1" of this font is a plain stem, the flag at its top is wider than one.
    const edge = (sum: number) => Math.min(1, sum / full);
    return {
      top: first + 1 - edge(lines[first]!),
      height: last - first - 1 + edge(lines[first]!) + edge(lines[last]!),
    };
  });
}

async function shoot(page: Page, name: string, source: string) {
  const file = join(out, `${name}.html`);
  writeFileSync(file, source);
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready);
  if (!(await page.evaluate(() => [...document.fonts].every((face) => face.status === 'loaded'))))
    throw new Error('the font is not loaded');
  return page.screenshot({ path: join(out, `${name}.png`) });
}

let undecided = 0;
for (const scale of SCALES) {
  const browser = await chromium.launch({ args: chromiumArgs(scale) });
  console.log(`\n${browser.version()}, scale ${scale}: ink height of "11111" in device px`);
  // `en-US` is what parity5 gives its reference; `ko-KR` is a browser in Korean.
  for (const locale of ['en-US', 'ko-KR']) {
    const page = await browser.newPage({
      viewport: { width: WIDTH, height: 3 * ROW },
      deviceScaleFactor: scale,
      locale,
    });
    for (const lang of LANGS)
      for (const where of lang ? ['page', 'element'] : ['page']) {
        const name = `${scale}-${locale}-${lang || 'none'}-${where}`;
        const source = where === 'page' ? html(lang, '') : html('', lang);
        const [number, normal, latin] = heights(await shoot(page, name, source), scale).map((row) => row.height);
        const [toNormal, toLatin] = [Math.abs(number! - normal!), Math.abs(number! - latin!)];
        // The two references must differ, or the row says nothing.
        const verdict =
          Math.abs(normal! - latin!) < 0.25 ? 'UNDECIDED' : toNormal < toLatin ? 'normal digits' : 'latin digits';
        if (verdict === 'UNDECIDED') undecided++;
        console.log(
          `browser ${locale}  lang=${(lang || '(none)').padEnd(8)} on the ${where.padEnd(8)}` +
            `number ${number!.toFixed(2)}  normal ${normal!.toFixed(2)}  latin ${latin!.toFixed(2)}  ${verdict}`,
        );
      }
    await page.close();
  }
  await browser.close();
}
if (undecided) {
  console.log(`\n${undecided} rows undecided: the two references are equally high there`);
  process.exitCode = 1;
}
