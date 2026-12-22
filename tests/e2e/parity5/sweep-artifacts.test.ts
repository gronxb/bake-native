import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { savedCell } from './rejudge.ts';
import {
  cellArtifactRetention,
  pruneCellArtifacts,
  saveCellArtifacts,
  saveSweepArtifacts,
  type SweepCellReport,
} from './sweep-artifacts.ts';

function populateCell(
  dir: string,
  platform: string,
  report: SweepCellReport,
  opts: { omitDump?: boolean; omitHydratedPng?: boolean } = {},
) {
  mkdirSync(join(dir, 'raw'), { recursive: true });
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
  if (!opts.omitDump) {
    writeFileSync(
      join(dir, `${platform}.json`),
      JSON.stringify({ viewport: [390, 844], scale: 1, colorScheme: 'light', tree: { nodes: [] } }),
    );
  }
  writeFileSync(join(dir, 'chromium.json'), JSON.stringify({ viewport: [390, 844], scroll: [0, 0], nodes: [] }));
  if (!opts.omitHydratedPng) writeFileSync(join(dir, `${platform}-hydrated.png`), 'fake-native-png');
  writeFileSync(join(dir, 'chromium.png'), 'fake-chromium-png');
  writeFileSync(join(dir, 'diff-hydrated.png'), 'fake-diff-png');
  writeFileSync(join(dir, 'raw', 'hydrated.png'), 'raw-png');
}

test('PR B calibration 7: sweep archive saves <platform>.json for every cell and PNGs for every masked or failing cell', () => {
  const root = mkdtempSync(join(tmpdir(), 'parity5-sweep-artifacts-'));
  try {
    const srcRoot = join(root, 'src');
    const dstRoot = join(root, 'archive');
    const rejudgeOut = join(root, 'rejudge-out');

    const passingUnmasked: SweepCellReport = {
      platform: 'windows',
      variant: 'app-starter',
      cell: 'app-starter-light-phone',
      structure: { ok: true },
      masks: [],
      failures: [],
    };
    const passingMasked: SweepCellReport = {
      platform: 'windows',
      variant: 'app-controls',
      cell: 'app-controls-light-phone',
      structure: { ok: true },
      masks: [{ id: 'control 0/1', rect: [10, 20, 48, 24] }],
      failures: [],
    };
    const failingUnmasked: SweepCellReport = {
      platform: 'windows',
      variant: 'app-layout',
      cell: 'app-layout-light-phone',
      structure: { ok: false },
      masks: [],
      failures: ['structure: rect div.card height'],
    };

    populateCell(join(srcRoot, 'windows', passingUnmasked.cell!), 'windows', passingUnmasked);
    populateCell(join(srcRoot, 'windows', passingMasked.cell!), 'windows', passingMasked);
    populateCell(join(srcRoot, 'windows', failingUnmasked.cell!), 'windows', failingUnmasked);

    const stats = saveSweepArtifacts(srcRoot, dstRoot);
    assert.deepEqual(stats, {
      cells: 3,
      dumpsSaved: 3,
      pngCellsSaved: 2,
      maskedPassingSaved: 1,
      failingSaved: 1,
    });

    // 1. Passing unmasked cell keeps layout dumps (<platform>.json, report.json, chromium.json).
    const unmaskedDir = join(dstRoot, 'windows', passingUnmasked.cell!);
    assert.equal(existsSync(join(unmaskedDir, 'report.json')), true);
    assert.equal(existsSync(join(unmaskedDir, 'windows.json')), true);
    assert.equal(existsSync(join(unmaskedDir, 'chromium.json')), true);
    assert.equal(existsSync(join(unmaskedDir, 'windows-hydrated.png')), false);

    // 2. Passing MASKED cell keeps layout dump AND rendered PNGs, and loads cleanly in rejudge.ts.
    const maskedDir = join(dstRoot, 'windows', passingMasked.cell!);
    assert.equal(existsSync(join(maskedDir, 'windows.json')), true);
    assert.equal(existsSync(join(maskedDir, 'windows-hydrated.png')), true);
    assert.equal(existsSync(join(maskedDir, 'chromium.png')), true);
    assert.equal(existsSync(join(maskedDir, 'diff-hydrated.png')), true);
    const rejudgeMasked = savedCell(maskedDir, rejudgeOut);
    assert.ok(rejudgeMasked, 'masked passing cell must be re-judgeable via rejudge.ts');
    assert.equal(rejudgeMasked.platform, 'windows');
    assert.equal(rejudgeMasked.variant, 'app-controls');

    // 3. Failing cell keeps layout dump AND rendered PNGs, and loads cleanly in rejudge.ts.
    const failingDir = join(dstRoot, 'windows', failingUnmasked.cell!);
    assert.equal(existsSync(join(failingDir, 'windows.json')), true);
    assert.equal(existsSync(join(failingDir, 'windows-hydrated.png')), true);
    assert.equal(existsSync(join(failingDir, 'chromium.png')), true);
    const rejudgeFailing = savedCell(failingDir, rejudgeOut);
    assert.ok(rejudgeFailing, 'failing cell must be re-judgeable via rejudge.ts');

    // 4. Prune preserves <platform>.json for unmasked passing cells and PNGs for masked passing cells.
    const pruneUnmasked = pruneCellArtifacts(join(srcRoot, 'windows', passingUnmasked.cell!), passingUnmasked);
    assert.equal(pruneUnmasked.decision.keepDump, true);
    assert.equal(pruneUnmasked.decision.keepPngs, false);
    assert.equal(existsSync(join(srcRoot, 'windows', passingUnmasked.cell!, 'windows.json')), true);
    assert.equal(existsSync(join(srcRoot, 'windows', passingUnmasked.cell!, 'windows-hydrated.png')), false);

    const pruneMasked = pruneCellArtifacts(join(srcRoot, 'windows', passingMasked.cell!), passingMasked);
    assert.equal(pruneMasked.decision.keepDump, true);
    assert.equal(pruneMasked.decision.keepPngs, true);
    assert.equal(existsSync(join(srcRoot, 'windows', passingMasked.cell!, 'windows.json')), true);
    assert.equal(existsSync(join(srcRoot, 'windows', passingMasked.cell!, 'windows-hydrated.png')), true);
    assert.equal(existsSync(join(srcRoot, 'windows', passingMasked.cell!, 'chromium.png')), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('sweep artifact retention fails closed when required dump or masked PNG is missing', () => {
  const root = mkdtempSync(join(tmpdir(), 'parity5-sweep-failclosed-'));
  try {
    const missingDumpDir = join(root, 'missing-dump');
    const report: SweepCellReport = {
      platform: 'ios',
      variant: 'navigation',
      cell: 'navigation-light-phone',
      structure: { ok: true },
      masks: [{ id: 'scroll edge effect', rect: [0, 126, 402, 4] }],
      failures: [],
    };
    populateCell(missingDumpDir, 'ios', report, { omitDump: true });
    assert.throws(
      () => saveCellArtifacts(missingDumpDir, join(root, 'out-1'), report),
      /missing required layout dump ios\.json/,
    );

    const missingPngDir = join(root, 'missing-png');
    populateCell(missingPngDir, 'ios', report, { omitHydratedPng: true });
    assert.throws(
      () => saveCellArtifacts(missingPngDir, join(root, 'out-2'), report),
      /missing required rendered PNG ios-hydrated\.png/,
    );

    assert.equal(cellArtifactRetention({ ...report, masks: [] }).keepPngs, false);
    assert.equal(cellArtifactRetention(report).keepPngs, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
