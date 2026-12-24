#!/usr/bin/env node
// Re-judges saved parity5 cells with the current comparator: the native captures and dump of each
// cell directory are kept, Chromium renders the reference again (with the no-glyph capture the
// text allowance needs), and the verdict is written to <out>/<cell>/report.json. Use it to
// calibrate TEXT_AA (compare.ts) on captures from another run or machine, and to check that the
// captures of a known difference still fail.
//   node tests/e2e/parity5/rejudge.ts --out <dir> <cell dir> [<cell dir> ...]
// The same as an e2e run (expectParity, one test per cell): rejudge.e2e.ts.
// Only the hydrated screen is judged (a cell directory keeps no snapshot dump). Chromium must run
// on the platform the reference is for (Windows cells: Chromium on Windows).
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge } from './cell.ts';
import { scrollCells } from './variants.ts';

/** The judge() input for the saved cell `src`, judged into `<out>/<cell>`; null when it has no dump. */
export function savedCell(src, out) {
  const rep = JSON.parse(readFileSync(join(src, 'report.json'), 'utf8'));
  if (!rep.platform || !existsSync(join(src, `${rep.platform}.json`))) return null;
  const dir = join(out, basename(src));
  const raw = join(dir, 'saved');
  mkdirSync(raw, { recursive: true });
  const dump = JSON.parse(readFileSync(join(src, `${rep.platform}.json`), 'utf8'));
  copyFileSync(join(src, `${rep.platform}-hydrated.png`), join(raw, 'hydrated.png'));
  // The scroll state the cell was captured in: its `-scrolled` / `-scrolledN` suffix
  // (`scrollCells`: a variant's `innerScroll`, or each of its `scrollStates`).
  const suffix = /-(scrolled\d*)$/.exec(rep.cell ?? basename(src))?.[1];
  const innerScroll = suffix ? scrollCells(rep.variant).find((s) => s.suffix === suffix)?.innerScroll : undefined;
  return {
    dir,
    platform: rep.platform,
    variant: rep.variant,
    innerScroll,
    hydrated: { dump, png: join(raw, 'hydrated.png') },
    meta: { cell: rep.cell ?? basename(src), rejudgedFrom: src, source: rep.source, framework: rep.framework },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const outAt = argv.indexOf('--out');
  if (outAt < 0) throw new Error('usage: rejudge.ts --out <dir> <cell dir>...');
  const out = argv[outAt + 1];
  const cells = argv.filter((_, i) => i !== outAt && i !== outAt + 1);
  for (const src of cells) {
    const cell = savedCell(src, out);
    if (!cell) {
      console.log(`skip ${src}: no dump`);
      continue;
    }
    const r = await judge(cell);
    const t = r.pixels.hydrated.text;
    console.log(
      `${r.failures.length ? '✗' : '✓'} ${r.platform} ${basename(src).padEnd(34)} pixels ${(r.pixels.hydrated.diffRatio * 100).toFixed(3)}% ` +
        `text nodes ${t ? t.nodes.length - t.failures.length : '—'}/${t ? t.nodes.length : '—'}  ${r.failures[0]?.slice(0, 140) ?? ''}`,
    );
  }
}
