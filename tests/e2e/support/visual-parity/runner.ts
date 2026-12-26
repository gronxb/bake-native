// Orchestrates one visual parity check across Windows, macOS, iOS, and Android using standard
// E2E fixtures (`app`, `device`, `screen`, `openScenario`) and the shared worker Chromium pool.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Screen } from 'e2e';
import { PNG } from 'pngjs';
import { load as loadCatalog } from '../../../../examples/brownfield-catalog.ts';
import { comparePixels, DEFAULTS } from '../../../parity/lib/compare.ts';
import { type Fixtures, openScenario, SCENARIOS, type ScenarioId } from '../../scenarios.ts';
import { isMobile } from '../platform.ts';
import { pointerOf } from '../reference-browser.ts';
import {
  formatParityFailure,
  type ParityReport,
  type ParityThresholds,
  resolveParityArtifactDir,
} from './artifacts.ts';
import { ChromiumParityPool, type CssBox } from './chromium-pool.ts';
import {
  type CssMask,
  inferIosLayoutScale,
  type NativePlatform,
  resolveDesktopGeometry,
  resolveMobileGeometry,
  type ResolvedGeometry,
  snapAndroidDensity,
} from './geometry.ts';
import { buildReferenceCss } from './fonts.ts';
import { cropPng, detectColorScheme, downsamplePng } from './png-ops.ts';
import { evaluateTextAa, textAaBoundsFor, type TextBox } from './text-aa.ts';

const e2eRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fallbackOutputDir = path.join(e2eRoot, '.e2e');

/** Default pixel thresholds — match `packages/cli/internal/verify-compare.ts` `DEFAULTS`. */
export const DEFAULT_PARITY_THRESHOLDS: ParityThresholds = {
  channelThreshold: DEFAULTS.channelThreshold,
  neighborRadius: DEFAULTS.neighborRadius,
  blurRadius: DEFAULTS.blurRadius,
  tileSize: DEFAULTS.tileSize,
  maxDiffRatio: DEFAULTS.maxDiffRatio,
  maxTileDiffRatio: DEFAULTS.maxTileDiffRatio,
  imageThreshold: DEFAULTS.imageThreshold,
};

export interface ScaleProbe {
  /** Locates a fixed-CSS-size element on the native screen to compute Android display density. */
  readonly locate: (screen: Screen) => Locator;
  /** Which box dimension to divide by `expectedCss`. */
  readonly metric: 'width' | 'height' | 'x';
  /** Known CSS px value of `metric` (independent of viewport width). */
  readonly expectedCss: number;
}

export interface VisualParityScreen {
  readonly id: ScenarioId;
  /** Wait for the screen to be visibly rendered and settled before capturing. */
  readonly waitReady: (screen: Screen) => Promise<void>;
  /**
   * Top alignment landmark used on mobile (`ios`, `android`) to dynamically compute the exact
   * status bar + navigation bar / action bar height without hardcoded device offsets.
   */
  readonly topLandmark: {
    readonly locate: (screen: Screen) => Locator;
    /** CSS selector matching the exact same element in Chromium. */
    readonly webSelector: string;
  };
  /**
   * Optional bottom-edge landmark for screens with a `position: fixed; bottom: 0` bar (such as
   * `sticky`), giving the exact layout viewport bottom above the OS home indicator / nav bar.
   */
  readonly bottomAnchor?: {
    readonly locate: (screen: Screen) => Locator;
  };
  /** Known fixed-CSS-size element used on Android to measure exact display density without ADB. */
  readonly scaleProbe: ScaleProbe;
  /**
   * Color scheme policy:
   * - `'light'` (default): forces light mode on mobile and renders Chromium in light mode.
   * - `'auto'`: forces light mode on mobile; on desktop, detects whether the host rendered light
   *   or dark mode from the native capture so OS-themed screens match on dark-mode dev machines.
   */
  readonly colorScheme?: 'light' | 'auto';
  /** Extra settle pause (ms) after `waitReady` before taking the native screenshot. */
  readonly settleMs?: number;
  /** Optional extra CSS masks (CSS px relative to cropped viewport) if a screen contains known OS chrome. */
  readonly masks?: readonly CssMask[];
  /** Optional CSS selectors whose visible boxes are masked (e.g. intentionally animated APNGs). */
  readonly maskSelectors?: readonly string[];
  /** Optional extra CSS injected into Chromium (never widens layout tolerances). */
  readonly extraWebCss?: string;
  /** Optional threshold overrides (keep undefined unless empirically justified). */
  readonly thresholds?: Partial<ParityThresholds>;
}

const catalogRows = loadCatalog().rows;

function catalogFontsFor(screen: string): { geist: boolean; mono: boolean; edgeToEdge: boolean } {
  const row = catalogRows.find((r: { renderer: string; id: string }) => `${r.renderer}/${r.id}` === screen);
  return {
    geist: row?.fonts?.geist !== false,
    mono: row?.fonts?.mono === true,
    edgeToEdge: row?.edgeToEdge === true,
  };
}

function isNativePlatform(platform: string): platform is NativePlatform {
  return platform === 'ios' || platform === 'android' || platform === 'macos' || platform === 'windows';
}

function makeImageAllow(boxes: readonly CssBox[], scale: number): ((x: number, y: number) => boolean) | undefined {
  if (boxes.length === 0) return undefined;
  const scaled = boxes.map((b) => ({
    x0: Math.floor(b.x * scale) - 1,
    y0: Math.floor(b.y * scale) - 1,
    x1: Math.ceil((b.x + b.width) * scale) + 1,
    y1: Math.ceil((b.y + b.height) * scale) + 1,
  }));
  return (x: number, y: number) => {
    for (const r of scaled) {
      if (x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1) return true;
    }
    return false;
  };
}

/**
 * Extended `test` instance with a worker-scoped `parityPool` fixture: ONE static HTTP server and
 * ONE Chromium browser (per device scale factor) shared across every parity test on a worker,
 * torn down cleanly when the worker exits.
 */
export const parityTest = test.extend<{}, { parityPool: ChromiumParityPool }>({
  parityPool: [
    async ({}, use) => {
      const pool = new ChromiumParityPool();
      try {
        await use(pool);
      } finally {
        await pool.close();
      }
    },
    { scope: 'worker' },
  ],
});

/** Runs a full native-vs-Chromium visual parity check for one catalog screen. */
export async function checkVisualParity(
  fixtures: Fixtures & { parityPool: ChromiumParityPool },
  spec: VisualParityScreen,
): Promise<ParityReport> {
  const { app, device, platform, screen, parityPool } = fixtures;
  if (!isNativePlatform(platform)) {
    throw new Error(`checkVisualParity requires a native platform, got ${JSON.stringify(platform)}`);
  }

  const scenarioSpec = SCENARIOS[spec.id];
  const catalogMeta = catalogFontsFor(scenarioSpec.screen);
  const thresholds: ParityThresholds = { ...DEFAULT_PARITY_THRESHOLDS, ...spec.thresholds };

  await test.step('parity:open', async () => {
    if (isMobile(platform) && device) {
      await device.setAppearance('light');
    }
    await openScenario({ app, device, platform }, spec.id);
    await spec.waitReady(screen);
    if (spec.settleMs && spec.settleMs > 0) {
      await new Promise((r) => setTimeout(r, spec.settleMs));
    }
  });

  let nativeShotPath = '';
  let rawNativePng!: PNG;
  let mobileScale = 1;
  let landmarkNativeTopPx = 0;
  let bottomAnchorNativeBottomPx: number | undefined;

  await test.step('parity:capture-native', async () => {
    nativeShotPath = await app.screenshot(`parity-${spec.id}`);
    rawNativePng = PNG.sync.read(readFileSync(nativeShotPath));

    if (isMobile(platform)) {
      if (platform === 'ios') {
        const vp = await device!.viewport();
        mobileScale = Math.round((rawNativePng.width / vp.width) * 1000) / 1000;
        const landmarkBox = await spec.topLandmark.locate(screen).boundingBox();
        if (!landmarkBox) {
          throw new Error(`Visual parity top landmark has no boundingBox on iOS for ${spec.id}`);
        }
        landmarkNativeTopPx = landmarkBox.y * mobileScale;
        if (spec.bottomAnchor) {
          const bottomBox = await spec.bottomAnchor.locate(screen).boundingBox();
          if (bottomBox) bottomAnchorNativeBottomPx = (bottomBox.y + bottomBox.height) * mobileScale;
        }
      } else {
        // Android: boundingBox() is already in physical screenshot pixels.
        const probeBox = await spec.scaleProbe.locate(screen).boundingBox();
        if (!probeBox) {
          const cached = parityPool.getAndroidScale();
          if (!cached) {
            throw new Error(`Visual parity scale probe has no boundingBox on Android for ${spec.id}`);
          }
          mobileScale = cached;
        } else {
          const measured = probeBox[spec.scaleProbe.metric];
          mobileScale = snapAndroidDensity(measured / spec.scaleProbe.expectedCss);
          parityPool.setAndroidScale(mobileScale);
        }
        const landmarkBox = await spec.topLandmark.locate(screen).boundingBox();
        if (!landmarkBox) {
          throw new Error(`Visual parity top landmark has no boundingBox on Android for ${spec.id}`);
        }
        landmarkNativeTopPx = landmarkBox.y;
        if (spec.bottomAnchor) {
          const bottomBox = await spec.bottomAnchor.locate(screen).boundingBox();
          if (bottomBox) bottomAnchorNativeBottomPx = bottomBox.y + bottomBox.height;
        }
      }
    }
  });

  const artifactDir = resolveParityArtifactDir(nativeShotPath, platform, spec.id, fallbackOutputDir);
  mkdirSync(artifactDir, { recursive: true });
  const nativePngPath = path.join(artifactDir, 'native.png');
  const chromiumPngPath = path.join(artifactDir, 'chromium.png');
  const chromiumNoTextPngPath = path.join(artifactDir, 'chromium-notext.png');
  const diffPngPath = path.join(artifactDir, 'diff.png');
  const reportJsonPath = path.join(artifactDir, 'report.json');

  let geometry!: ResolvedGeometry;
  let colorScheme: 'light' | 'dark' = 'light';
  let imageBoxes: readonly CssBox[] = [];
  let textBoxes: readonly TextBox[] = [];
  let selectorMasks: readonly CssMask[] = [];
  let webBuild: ParityReport['webBuild'];

  await test.step('parity:capture-chromium', async () => {
    const injectCss = buildReferenceCss({
      platform,
      geist: catalogMeta.geist,
      mono: catalogMeta.mono,
      extraCss: spec.extraWebCss,
    });

    if (platform === 'windows' || platform === 'macos') {
      geometry = resolveDesktopGeometry(platform, {
        width: rawNativePng.width,
        height: rawNativePng.height,
      });
      const croppedPreview = cropPng(rawNativePng, geometry.cropPx);
      colorScheme = spec.colorScheme === 'auto' ? detectColorScheme(croppedPreview) : 'light';
      writeFileSync(nativePngPath, PNG.sync.write(croppedPreview));

      const captured = await parityPool.captureReference({
        example: scenarioSpec.example,
        pointer: pointerOf(platform),
        webPath: scenarioSpec.webPath,
        initialViewport: geometry.viewportCss,
        scale: geometry.scale,
        colorScheme,
        injectCss,
        outPng: chromiumPngPath,
        outNoTextPng: chromiumNoTextPngPath,
        systemUiNormalization: platform === 'windows' ? 'windows-segoe' : undefined,
        maskSelectors: spec.maskSelectors,
      });
      imageBoxes = captured.imageBoxes;
      textBoxes = captured.textBoxes;
      selectorMasks = captured.selectorMasks;
      webBuild = captured.webBuild;
    } else {
      const approxViewport = {
        width: Math.round(rawNativePng.width / mobileScale),
        height: Math.round(rawNativePng.height / mobileScale),
      };
      // When iOS screenshots arrive downsampled to 1x points, lay out Chromium at the iOS
      // device's true Retina scale (2x/3x) so `line-height: normal` rounding matches iOS, then
      // box-downsample the Chromium PNGs to the 1x screenshot dimensions before pixel diffing.
      const chromiumScale = platform === 'ios' ? inferIosLayoutScale(approxViewport, mobileScale) : mobileScale;
      colorScheme = 'light';
      const captured = await parityPool.captureReference({
        example: scenarioSpec.example,
        pointer: pointerOf(platform),
        webPath: scenarioSpec.webPath,
        initialViewport: approxViewport,
        scale: chromiumScale,
        colorScheme,
        injectCss,
        outPng: chromiumPngPath,
        outNoTextPng: chromiumNoTextPngPath,
        systemUiNormalization: platform === 'android' ? 'android-roboto' : undefined,
        landmarkSelector: spec.topLandmark.webSelector,
        maskSelectors: spec.maskSelectors,
        resolveFinalViewport: (landmarkWebTopCss) => {
          geometry = resolveMobileGeometry({
            platform,
            imageSize: { width: rawNativePng.width, height: rawNativePng.height },
            scale: mobileScale,
            landmarkNativeTopPx,
            landmarkWebTopCss,
            bottomAnchorNativeBottomPx,
            edgeToEdge: catalogMeta.edgeToEdge,
          });
          return geometry.viewportCss;
        },
      });
      imageBoxes = captured.imageBoxes;
      textBoxes = captured.textBoxes;
      selectorMasks = captured.selectorMasks;
      webBuild = captured.webBuild;
      const croppedNative = cropPng(rawNativePng, geometry.cropPx);
      writeFileSync(nativePngPath, PNG.sync.write(croppedNative));
      if (chromiumScale !== geometry.scale) {
        const downWeb = downsamplePng(
          PNG.sync.read(readFileSync(chromiumPngPath)),
          croppedNative.width,
          croppedNative.height,
        );
        const downNoText = downsamplePng(
          PNG.sync.read(readFileSync(chromiumNoTextPngPath)),
          croppedNative.width,
          croppedNative.height,
        );
        writeFileSync(chromiumPngPath, PNG.sync.write(downWeb));
        writeFileSync(chromiumNoTextPngPath, PNG.sync.write(downNoText));
      }
    }
  });

  let report!: ParityReport;

  await test.step('parity:compare', async () => {
    const masks: CssMask[] = [...geometry.masks, ...selectorMasks, ...(spec.masks ?? [])];
    const nativePngObj = PNG.sync.read(readFileSync(nativePngPath));
    const webPngObj = PNG.sync.read(readFileSync(chromiumPngPath));
    const noTextPngObj = PNG.sync.read(readFileSync(chromiumNoTextPngPath));
    const textAa = evaluateTextAa(
      nativePngObj,
      webPngObj,
      noTextPngObj,
      textBoxes,
      geometry.scale,
      textAaBoundsFor(platform),
    );
    const cmp = comparePixels(
      nativePngPath,
      chromiumPngPath,
      diffPngPath,
      geometry.scale,
      {
        ...DEFAULTS,
        channelThreshold: thresholds.channelThreshold,
        neighborRadius: thresholds.neighborRadius,
        blurRadius: thresholds.blurRadius,
        tileSize: thresholds.tileSize,
        maxDiffRatio: thresholds.maxDiffRatio,
        maxTileDiffRatio: thresholds.maxTileDiffRatio,
        imageThreshold: thresholds.imageThreshold,
        textAllow: textAa.allow,
        imageAllow: makeImageAllow(imageBoxes, geometry.scale),
      },
      masks,
    );

    report = {
      ok: cmp.ok,
      scenarioId: spec.id,
      screen: scenarioSpec.screen,
      platform,
      colorScheme,
      viewportCss: geometry.viewportCss,
      scale: geometry.scale,
      cropPx: geometry.cropPx,
      fonts: {
        geist: isMobile(platform) && catalogMeta.geist,
        mono: isMobile(platform) && catalogMeta.geist && catalogMeta.mono,
      },
      size: cmp.size,
      diffRatio: cmp.diffRatio,
      diffPixels: cmp.diffPixels,
      totalPixels: cmp.pixels,
      exactRatio: cmp.exactRatio,
      aaRatio: cmp.aaRatio,
      imageRatio: cmp.imageRatio,
      maxDelta: cmp.maxDelta,
      maxDiffDelta: cmp.maxDiffDelta,
      worstTile: cmp.worstTile,
      topTiles: cmp.topTiles,
      masks,
      thresholds,
      webBuild,
      artifacts: {
        dir: artifactDir,
        nativePng: nativePngPath,
        chromiumPng: chromiumPngPath,
        diffPng: diffPngPath,
        reportJson: reportJsonPath,
      },
    };
    writeFileSync(reportJsonPath, JSON.stringify(report, null, 2) + '\n');
  });

  expect(report.ok, formatParityFailure(report)).toBe(true);
  return report;
}
