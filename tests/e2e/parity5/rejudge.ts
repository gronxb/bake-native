#!/usr/bin/env node
// Re-judges saved parity5 cells with the current comparator: the native captures and dump of each
// cell directory are kept, Chromium renders the reference again (with the no-glyph capture the
// text allowance needs), and the verdict is written to <out>/<cell>/report.json. Use it to
// calibrate TEXT_AA (compare.ts) on captures from another run or machine, and to check that the
// captures of a known difference still fail.
//   node tests/e2e/parity5/rejudge.ts --out <dir> <cell dir> [<cell dir> ...]
// The same as an e2e run (expectParity, one test per cell): rejudge.e2e.ts.
// The cell is judged as its leg judged it (saved-cell.ts): scrolled or clicked as its name says, with the
// first frame and the second capture. A folder that lost those (pruned, or an old archive) is judged on
// the hydrated screen alone, and `report.notStored` names what is missing. Platform UI baselines and the
// Android WebView's ink are not judged here. A cell the tool cannot judge is NOT JUDGED (exit code 1),
// neither passed nor failed. Chromium must run on the platform the reference is for (Windows cells:
// Chromium on Windows).
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, variantOf } from './cell.ts';
import { captureFindings, savedCapture, savedState } from './saved-cell.ts';

/** The judge() input for the saved cell `src`, judged into `<out>/<cell>`; null when it has no dump. */
export function savedCell(src, out) {
  const rep = JSON.parse(readFileSync(join(src, 'report.json'), 'utf8'));
  if (!rep.platform || !existsSync(join(src, `${rep.platform}.json`))) return null;
  const dir = join(out, basename(src));
  const raw = join(dir, 'saved');
  mkdirSync(raw, { recursive: true });
  const dump = JSON.parse(readFileSync(join(src, `${rep.platform}.json`), 'utf8'));
  copyFileSync(join(src, `${rep.platform}-hydrated.png`), join(raw, 'hydrated.png'));
  const cell = rep.cell ?? basename(src);
  const { innerScroll, actions } = savedState(rep.variant, cell);
  // The first frame is the hydrated screen only while nobody scrolled, clicked or opened anything.
  const firstFrame = !innerScroll && !actions && !variantOf(rep.variant).hydratedOnly;
  const snapshot = firstFrame ? savedCapture(src, 'snapshot') : undefined;
  const again = savedCapture(src, 'hydrated-again');
  const notStored = [firstFrame && !snapshot && 'first frame', !again && 'second capture'].filter(Boolean);
  return {
    dir,
    platform: rep.platform,
    variant: rep.variant,
    innerScroll,
    actions,
    hydrated: { dump, png: join(raw, 'hydrated.png'), dump2: again?.dump, png2: again?.png },
    snapshot,
    failures: captureFindings(rep.failures),
    meta: { cell, rejudgedFrom: src, source: rep.source, framework: rep.framework, notStored },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const outAt = argv.indexOf('--out');
  if (outAt < 0) throw new Error('usage: rejudge.ts --out <dir> <cell dir>...');
  const out = argv[outAt + 1];
  const cells = argv.filter((_, i) => i !== outAt && i !== outAt + 1);
  let notJudged = 0;
  for (const src of cells) {
    try {
      const cell = savedCell(src, out);
      if (!cell) throw new Error('no dump');
      const r = await judge(cell);
      r.failures = [...cell.failures, ...r.failures];
      writeFileSync(join(cell.dir, 'report.json'), JSON.stringify(r, null, 2));
      const t = r.pixels.hydrated.text;
      console.log(
        `${r.failures.length ? '✗' : '✓'} ${r.platform} ${basename(src).padEnd(34)} pixels ${(r.pixels.hydrated.diffRatio * 100).toFixed(3)}% ` +
          `text nodes ${t ? t.nodes.length - t.failures.length : '—'}/${t ? t.nodes.length : '—'}  ${r.failures[0]?.slice(0, 140) ?? ''}` +
          (cell.meta.notStored.length ? `  (not stored: ${cell.meta.notStored.join(', ')})` : ''),
      );
    } catch (e) {
      notJudged++;
      console.log(`NOT JUDGED ${src}: ${String(e?.message ?? e).split('\n')[0]}`);
    }
  }
  if (notJudged) process.exitCode = 1;
}
