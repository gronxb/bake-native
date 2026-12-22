// Re-judgeable parity5 sweep artifact retention:
//   - Every cell (passing or failing) ALWAYS keeps its layout dump (`<platform>.json`, `report.json`,
//     and `chromium.json` when present).
//   - Every cell with ANY mask (`masks.length > 0`) OR any failure ALWAYS keeps its rendered PNGs
//     (`<platform>-hydrated.png`, `chromium.png`, `diff-*.png`, etc.) so future comparator
//     tightenings can re-judge every masked or failing cell via `rejudge.ts` without a full re-capture.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export interface SweepCellReport {
  platform?: string;
  cell?: string;
  variant?: string;
  failures?: string[];
  masks?: Array<{ id?: string; rect?: number[] }>;
  selftest?: string;
  structure?: unknown;
  mutation?: unknown;
}

export interface CellRetentionDecision {
  passed: boolean;
  hasMasks: boolean;
  keepDump: true;
  keepPngs: boolean;
  dumpFiles: string[];
  pngFiles: string[];
}

export function cellArtifactRetention(report: SweepCellReport): CellRetentionDecision {
  const platform = report?.platform;
  const passed = report?.mutation ? !!report.selftest?.startsWith('all') : (report?.failures?.length ?? 0) === 0;
  const hasMasks = Array.isArray(report?.masks) && report.masks.length > 0;
  const dumpFiles = ['report.json', ...(platform ? [`${platform}.json`] : []), 'chromium.json', 'webview.json'];
  const pngFiles = [
    ...(platform
      ? [
          `${platform}-hydrated.png`,
          `${platform}-hydrated-aligned.png`,
          `${platform}-snapshot.png`,
          `${platform}-snapshot-aligned.png`,
        ]
      : []),
    'chromium.png',
    'chromium-notext.png',
    'webview.png',
    'webview-notext.png',
    'diff-hydrated.png',
    'diff-snapshot.png',
    'diff-snapshot-vs-hydrated.png',
    'diff-platform-ui.png',
    'screen.png',
    'platform-ui.png',
    'noise.png',
  ];
  return {
    passed,
    hasMasks,
    keepDump: true,
    keepPngs: !passed || hasMasks,
    dumpFiles,
    pngFiles,
  };
}

/**
 * Copies re-judgeable artifacts for one cell into `dstCellDir`.
 * Fails closed when a judged cell is missing `<platform>.json` or when a masked/failing cell is
 * missing `<platform>-hydrated.png`.
 */
export function saveCellArtifacts(srcCellDir: string, dstCellDir: string, report: SweepCellReport) {
  const decision = cellArtifactRetention(report);
  const platform = report?.platform;
  if (platform && report.structure && !existsSync(join(srcCellDir, `${platform}.json`))) {
    throw new Error(`missing required layout dump ${platform}.json in ${srcCellDir}`);
  }
  if (decision.keepPngs && platform && report.structure && !existsSync(join(srcCellDir, `${platform}-hydrated.png`))) {
    throw new Error(
      `missing required rendered PNG ${platform}-hydrated.png for ${decision.hasMasks ? 'masked' : 'failing'} cell in ${srcCellDir}`,
    );
  }
  mkdirSync(dstCellDir, { recursive: true });
  const wanted = decision.keepPngs ? [...decision.dumpFiles, ...decision.pngFiles] : decision.dumpFiles;
  const savedFiles: string[] = [];
  for (const name of wanted) {
    const src = join(srcCellDir, name);
    if (!existsSync(src)) continue;
    copyFileSync(src, join(dstCellDir, name));
    savedFiles.push(name);
  }
  return { decision, savedFiles };
}

/**
 * Prunes optional scratch files in a cell directory while strictly enforcing the retention rule:
 *   - NEVER deletes `report.json`, `<platform>.json`, or `chromium.json` (every cell keeps its dump).
 *   - NEVER deletes rendered PNGs for any cell that had ANY mask or ANY failure.
 */
export function pruneCellArtifacts(cellDir: string, report: SweepCellReport) {
  const decision = cellArtifactRetention(report);
  const keep = new Set(decision.keepPngs ? [...decision.dumpFiles, ...decision.pngFiles] : decision.dumpFiles);
  const removedFiles: string[] = [];
  if (!existsSync(cellDir)) return { decision, removedFiles };
  const rawDir = join(cellDir, 'raw');
  const platform = report?.platform;
  const hasTopLevelDump = !platform || !report.structure || existsSync(join(cellDir, `${platform}.json`));
  const hasTopLevelPng =
    !decision.keepPngs || !platform || !report.structure || existsSync(join(cellDir, `${platform}-hydrated.png`));
  if (existsSync(rawDir) && hasTopLevelDump && hasTopLevelPng) {
    rmSync(rawDir, { recursive: true, force: true });
    removedFiles.push('raw');
  }
  for (const name of readdirSync(cellDir)) {
    if (name === 'raw' || keep.has(name)) continue;
    if (!name.endsWith('.png')) continue;
    rmSync(join(cellDir, name), { force: true });
    removedFiles.push(name);
  }
  return { decision, removedFiles };
}

/** Saves an entire parity5 sweep tree (`<srcRoot>/<target>/<cell>/`) into `dstRoot`. */
export function saveSweepArtifacts(srcRoot: string, dstRoot: string) {
  mkdirSync(dstRoot, { recursive: true });
  for (const topFile of ['summary.md', 'summary.json']) {
    const src = join(srcRoot, topFile);
    if (existsSync(src)) copyFileSync(src, join(dstRoot, topFile));
  }
  let cells = 0;
  let dumpsSaved = 0;
  let pngCellsSaved = 0;
  let maskedPassingSaved = 0;
  let failingSaved = 0;
  for (const target of readdirSync(srcRoot)) {
    const targetDir = join(srcRoot, target);
    if (!existsSync(targetDir) || target.includes('.') || target === 'headless') continue;
    for (const cell of readdirSync(targetDir)) {
      const srcCellDir = join(targetDir, cell);
      const reportPath = join(srcCellDir, 'report.json');
      if (!existsSync(reportPath)) continue;
      const report = JSON.parse(readFileSync(reportPath, 'utf8')) as SweepCellReport;
      const { decision, savedFiles } = saveCellArtifacts(srcCellDir, join(dstRoot, target, cell), report);
      cells++;
      if (report.platform && savedFiles.includes(`${report.platform}.json`)) dumpsSaved++;
      if (decision.keepPngs) pngCellsSaved++;
      if (decision.passed && decision.hasMasks) maskedPassingSaved++;
      if (!decision.passed) failingSaved++;
    }
  }
  return { cells, dumpsSaved, pngCellsSaved, maskedPassingSaved, failingSaved };
}
