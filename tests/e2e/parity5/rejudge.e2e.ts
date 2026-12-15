import { readdirSync, existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'e2e';
import { expectParity } from '@bake-native/testing/parity';
import { savedCell } from './rejudge.ts';

// parity5 on saved cells, as an e2e run: each saved cell directory (a native dump and its
// hydrated PNG from an earlier run, any machine) is judged again against Chromium rendered now,
// through expectParity: the same comparator and the same pass / fail rule as the parity5 legs.
// It is rejudge.ts as one test per cell, and needs no device.
//   PARITY5_SAVED=<cell dir>[,<cell dir>...]   cells, or directories of cells (mac/, windows/, ...)
//   PARITY5_SAVED_OUT=<dir>                    where the new verdicts go (default .e2e/parity5/rejudged)
//   pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.parity5-rejudge.config.ts
// The variants' dist/web must be built (parity5/build.ts --targets web --variants ...). Chromium
// must run on the platform the reference is for (Windows cells: Chromium on Windows).
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.env.PARITY5_SAVED_OUT ?? join(here, '../.e2e/parity5/rejudged'));
const isCell = (d: string) => existsSync(join(d, 'report.json'));
const saved = (process.env.PARITY5_SAVED ?? '')
  .split(',')
  .filter(Boolean)
  .map((p) => resolve(p))
  .flatMap((p) =>
    isCell(p)
      ? [p]
      : readdirSync(p)
          .map((n) => join(p, n))
          .filter(isCell),
  );

for (const src of saved) {
  test(`parity5 saved: ${basename(dirname(src))}/${basename(src)}`, { timeout: 120000 }, async () => {
    const cell = savedCell(src, out);
    if (!cell) throw new Error(`${src} has no native dump (report.json names no platform dump)`);
    await expectParity(cell);
  });
}
