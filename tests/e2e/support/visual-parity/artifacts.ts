// Artifact path resolution and human-readable visual parity report formatting.
// Pure: no filesystem side effects.
import path from 'node:path';
import type { CssMask, NativePlatform, RectPx, Size } from './geometry.ts';
import type { WebBuildRecord } from './web-build.ts';

export interface ParityTile {
  readonly ratio: number;
  readonly x: number;
  readonly y: number;
}

export interface ParityThresholds {
  readonly channelThreshold: number;
  readonly neighborRadius: number;
  readonly blurRadius: number;
  readonly tileSize: number;
  readonly maxDiffRatio: number;
  readonly maxTileDiffRatio: number;
  readonly imageThreshold: number;
}

export interface ParityReport {
  readonly ok: boolean;
  readonly scenarioId: string;
  readonly screen: string;
  readonly platform: NativePlatform;
  readonly colorScheme: 'light' | 'dark';
  readonly viewportCss: Size;
  readonly scale: number;
  readonly cropPx: RectPx;
  readonly fonts: { readonly geist: boolean; readonly mono: boolean };
  readonly size: { readonly native: readonly [number, number]; readonly web: readonly [number, number] };
  readonly diffRatio: number;
  readonly diffPixels: number;
  readonly totalPixels: number;
  readonly exactRatio: number;
  readonly aaRatio: number;
  readonly imageRatio: number;
  readonly maxDelta: number;
  readonly maxDiffDelta: number;
  readonly worstTile: ParityTile;
  readonly topTiles: readonly ParityTile[];
  readonly masks: readonly CssMask[];
  readonly thresholds: ParityThresholds;
  /** What the Chromium page was built from. */
  readonly webBuild?: WebBuildRecord;
  readonly artifacts: {
    readonly dir: string;
    readonly nativePng: string;
    readonly chromiumPng: string;
    readonly diffPng: string;
    readonly reportJson: string;
  };
}

/**
 * Derives `<runOutputDir>/parity/<platform>/<scenarioId>` from the screenshot path `app.screenshot()`
 * returned (which lives under `<runOutputDir>/results/...`). Falls back to
 * `<fallbackOutputDir>/parity/<platform>/<scenarioId>` when the path has no `results` segment.
 */
export function resolveParityArtifactDir(
  nativeShotPath: string,
  platform: NativePlatform,
  scenarioId: string,
  fallbackOutputDir: string,
): string {
  const normalized = nativeShotPath.replaceAll('\\', '/');
  const marker = '/results/';
  const idx = normalized.lastIndexOf(marker);
  const outputDir = idx >= 0 ? nativeShotPath.slice(0, idx) : fallbackOutputDir;
  const safeId = scenarioId.replaceAll(/[^A-Za-z0-9._-]/g, '_');
  return path.join(outputDir, 'parity', platform, safeId);
}

const pct = (ratio: number, digits = 3) => `${(ratio * 100).toFixed(digits)}%`;

/** Concise, actionable failure message with metrics and direct artifact paths. */
export function formatParityFailure(report: ParityReport): string {
  const reasons: string[] = [];
  if (report.diffRatio > report.thresholds.maxDiffRatio) {
    reasons.push(
      `global diff ${pct(report.diffRatio)} > ${pct(report.thresholds.maxDiffRatio)} (${report.diffPixels}/${report.totalPixels} px)`,
    );
  }
  if (report.worstTile.ratio > report.thresholds.maxTileDiffRatio) {
    reasons.push(
      `worst ${report.thresholds.tileSize}px tile ${pct(report.worstTile.ratio, 1)} > ${pct(report.thresholds.maxTileDiffRatio, 1)} at (${Math.round(report.worstTile.x)}, ${Math.round(report.worstTile.y)}) CSS px`,
    );
  }
  if (reasons.length === 0) {
    reasons.push(`global diff ${pct(report.diffRatio)}, worst tile ${pct(report.worstTile.ratio, 1)}`);
  }

  return [
    `Visual parity failed for ${report.scenarioId} (${report.screen}) on ${report.platform}: ${reasons.join('; ')}`,
    `  viewport: ${report.viewportCss.width}x${report.viewportCss.height} CSS px @ ${report.scale}x (${report.colorScheme}), crop: [${report.cropPx.x}, ${report.cropPx.y}, ${report.cropPx.width}, ${report.cropPx.height}] px`,
    `  sizes: native ${report.size.native.join('x')} vs chromium ${report.size.web.join('x')} px (exact ${pct(report.exactRatio, 1)}, aa ${pct(report.aaRatio, 1)}, image ${pct(report.imageRatio, 1)}, maxDiffDelta ${report.maxDiffDelta})`,
    `  native:   ${report.artifacts.nativePng}`,
    `  chromium: ${report.artifacts.chromiumPng}`,
    `  diff:     ${report.artifacts.diffPng}`,
    `  report:   ${report.artifacts.reportJson}`,
  ].join('\n');
}
