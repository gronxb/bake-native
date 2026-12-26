// Asks Chromium every media query of tests/conformance/css/media-queries.json and writes its answers there.
// The Rust test `media::chromium_tests` holds bake-css to them.
//
//   node tools/conformance/media-queries/record.ts          fails when Chromium answers something else
//   node tools/conformance/media-queries/record.ts --write  writes what it answers
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Environment {
  name: string;
  width: number;
  height: number;
  scale: number;
  dark: boolean;
  reducedMotion: boolean;
  /** A mouse (hover, a fine pointer) or a finger. */
  mouse: boolean;
}
interface Table {
  comment: string;
  chromium: string;
  environments: Environment[];
  /** The query, the answer in each environment, then the query as `media` gives it back. */
  cases: [query: string, ...answers: boolean[], media: string][];
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const file = resolve(root, 'tests/conformance/css/media-queries.json');
const table = JSON.parse(readFileSync(file, 'utf8')) as Table;
const { chromium } = createRequire(resolve(root, 'tests/e2e/package.json'))('playwright');

const browser = await chromium.launch();
const queries = table.cases.map(([query]) => query);
const answers: boolean[][] = [];
let texts: string[] = [];
for (const env of table.environments) {
  const page = await browser.newPage({
    viewport: { width: env.width, height: env.height },
    deviceScaleFactor: env.scale,
    colorScheme: env.dark ? 'dark' : 'light',
    reducedMotion: env.reducedMotion ? 'reduce' : 'no-preference',
    isMobile: !env.mouse,
    hasTouch: !env.mouse,
  });
  await page.setContent('<meta name="viewport" content="width=device-width">');
  answers.push(await page.evaluate((all: string[]) => all.map((query) => matchMedia(query).matches), queries));
  texts = await page.evaluate((all: string[]) => all.map((query) => matchMedia(query).media), queries);
}
const measured: Table = {
  ...table,
  chromium: browser.version(),
  cases: queries.map((query, i) => [query, ...answers.map((of) => of[i]!), texts[i]!]),
};
await browser.close();

const lines = measured.cases.map((c) => `    ${JSON.stringify(c)}`).join(',\n');
const text = `${JSON.stringify({ ...measured, cases: [] }, null, 2).replace('"cases": []', `"cases": [\n${lines}\n  ]`)}\n`;
if (process.argv.includes('--write')) writeFileSync(file, text);
else {
  const other = measured.cases.filter((c, i) => JSON.stringify(c) !== JSON.stringify(table.cases[i]));
  for (const c of other) console.error(`Chromium ${measured.chromium} answers ${JSON.stringify(c)}`);
  if (other.length) process.exit(1);
  console.log(`${queries.length} queries: as recorded with Chromium ${table.chromium}`);
}
