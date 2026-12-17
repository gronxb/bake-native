// Pure viewport, scale, crop, and mask geometry calculations for native-vs-Chromium visual parity.
import { VIEWPORT } from '../viewport.ts';

export type NativePlatform = 'ios' | 'android' | 'macos' | 'windows';

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface RectPx {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CssMask {
  readonly id: string;
  readonly rect: readonly [number, number, number, number];
}

export interface ResolvedGeometry {
  readonly platform: NativePlatform;
  readonly scale: number;
  readonly viewportCss: Size;
  readonly cropPx: RectPx;
  readonly masks: readonly CssMask[];
}

/** Standard Android display density buckets (DPI / 160). */
export const ANDROID_DENSITY_BUCKETS = [
  120 / 160, // 0.75 ldpi
  160 / 160, // 1.0  mdpi
  213 / 160, // 1.33125 tvdpi
  240 / 160, // 1.5  hdpi
  280 / 160, // 1.75
  320 / 160, // 2.0  xhdpi
  360 / 160, // 2.25
  400 / 160, // 2.5
  420 / 160, // 2.625 (Pixel 7/8/9)
  440 / 160, // 2.75
  450 / 160, // 2.8125
  480 / 160, // 3.0  xxhdpi
  560 / 160, // 3.5
  640 / 160, // 4.0  xxxhdpi
] as const;

/**
 * Snaps a raw measured Android scale (native px / CSS px) to the nearest standard Android
 * density bucket when within `tolerance` (default 2.5%), eliminating ±1px landmark rounding error.
 */
export function snapAndroidDensity(rawScale: number, tolerance = 0.025): number {
  if (!(rawScale > 0) || !Number.isFinite(rawScale)) {
    throw new Error(`Invalid Android scale measurement: ${rawScale}`);
  }
  let best: number = ANDROID_DENSITY_BUCKETS[0];
  let bestErr = Math.abs(rawScale - best) / best;
  for (const bucket of ANDROID_DENSITY_BUCKETS) {
    const err = Math.abs(rawScale - bucket) / bucket;
    if (err < bestErr) {
      best = bucket;
      bestErr = err;
    }
  }
  if (bestErr <= tolerance) return best;
  // Non-standard density: quantize to 1/160 (whole Android DPI).
  return Math.round(rawScale * 160) / 160;
}

/**
 * Computes the exact client-area crop and device scale for desktop targets.
 * - Windows: `app.screenshot()` is already cropped to the exact client area (`402 x 874` DIPs).
 * - macOS: `app.screenshot()` captures the whole NSWindow (titlebar above the `402 x 874` client area).
 */
export function resolveDesktopGeometry(
  platform: 'windows' | 'macos',
  imageSize: Size,
  logicalViewport: Size = VIEWPORT,
): ResolvedGeometry {
  if (imageSize.width <= 0 || imageSize.height <= 0) {
    throw new Error(`Invalid ${platform} screenshot size: ${imageSize.width}x${imageSize.height}`);
  }
  const rawScale = imageSize.width / logicalViewport.width;
  // Windows/macOS scales are clean fractions (1, 1.25, 1.5, 1.75, 2, 2.5, 3). Keep 4 decimal precision.
  const scale = Math.round(rawScale * 10000) / 10000;
  const targetHeightPx = Math.min(imageSize.height, Math.round(logicalViewport.height * scale));
  const topPx = platform === 'macos' ? Math.max(0, imageSize.height - targetHeightPx) : 0;
  const cropPx: RectPx = {
    x: 0,
    y: topPx,
    width: imageSize.width,
    height: Math.min(targetHeightPx, imageSize.height - topPx),
  };
  const viewportCss: Size = {
    width: logicalViewport.width,
    height: Math.round(cropPx.height / scale),
  };
  // macOS NSWindow captures include transparent bottom rounded corners (up to ~24pt radius on
  // Sequoia/Tahoe) outside the app content; mask only those two window-chrome corners.
  const masks: CssMask[] = [];
  if (platform === 'macos') {
    const corner = Math.min(24, Math.floor(viewportCss.width / 4), Math.floor(viewportCss.height / 4));
    if (corner > 0) {
      masks.push(
        { id: 'macos-window-corner-bl', rect: [0, viewportCss.height - corner, corner, corner] },
        {
          id: 'macos-window-corner-br',
          rect: [viewportCss.width - corner, viewportCss.height - corner, corner, corner],
        },
      );
    }
  }
  return { platform, scale, viewportCss, cropPx, masks };
}

export interface MobileGeometryInput {
  readonly platform: 'ios' | 'android';
  readonly imageSize: Size;
  readonly scale: number;
  /** Y coordinate (in screenshot pixels) of the top landmark on the native screen. */
  readonly landmarkNativeTopPx: number;
  /** Y coordinate (in CSS px, relative to the page viewport top) of the same landmark in Chromium. */
  readonly landmarkWebTopCss: number;
  /**
   * Optional bottom edge (in screenshot pixels) of a `position: fixed; bottom: 0` element.
   * When present, defines the exact layout viewport bottom above the OS home indicator / nav bar.
   */
  readonly bottomAnchorNativeBottomPx?: number;
  /**
   * Height (in CSS px) of bottom OS chrome (home indicator on iOS, system nav bar on Android)
   * to exclude when no `bottomAnchorNativeBottomPx` is provided.
   * Defaults: iOS 34 CSS px (home indicator safe area), Android 48 CSS px (gesture / 3-button nav bar).
   */
  readonly bottomChromeCss?: number;
  /** Whether the screen renders edge-to-edge without a Brownfield navigation bar. */
  readonly edgeToEdge?: boolean;
}

const DEFAULT_BOTTOM_CHROME_CSS: Record<'ios' | 'android', number> = {
  ios: 34,
  android: 48,
};

/**
 * Infers the true iOS display scale factor (`2` or `3`) when `agent-device` returns a 1x-points
 * downsampled simulator screenshot (`imageScale === 1`). Chromium lays out `line-height: normal`
 * font metrics rounded to device pixels (`round(ascent * scale) / scale`), so Chromium must lay
 * out at the iOS device's real scale before downsampling to match the 1x screenshot.
 */
export function inferIosLayoutScale(screenSizeCss: Size, imageScale: number): number {
  if (imageScale > 1.25) return imageScale;
  const shortSide = Math.min(screenSizeCss.width, screenSizeCss.height);
  const longSide = Math.max(screenSizeCss.width, screenSizeCss.height);
  // iPads (short side >= 700pt), iPhone SE (320x568 / 375x667), and iPhone XR / 11 (414x896) are 2x.
  if (shortSide >= 700) return 2;
  if ((shortSide === 320 && longSide <= 568) || (shortSide === 375 && longSide <= 667)) return 2;
  if (shortSide === 414 && longSide === 896) return 2;
  return 3;
}

/**
 * Computes the exact BakeNative content viewport crop for iOS and Android Brownfield screens
 * from dynamically measured landmarks (zero hardcoded per-device pixel offsets).
 */
export function resolveMobileGeometry(input: MobileGeometryInput): ResolvedGeometry {
  const { platform, imageSize, scale, landmarkNativeTopPx, landmarkWebTopCss, bottomAnchorNativeBottomPx } = input;
  if (imageSize.width <= 0 || imageSize.height <= 0) {
    throw new Error(`Invalid ${platform} screenshot size: ${imageSize.width}x${imageSize.height}`);
  }
  if (!(scale > 0) || !Number.isFinite(scale)) {
    throw new Error(`Invalid ${platform} scale: ${scale}`);
  }

  const rawTopPx = Math.round(landmarkNativeTopPx - landmarkWebTopCss * scale);
  const topPx = Math.max(0, Math.min(imageSize.height - 1, rawTopPx));

  let bottomPx: number;
  if (bottomAnchorNativeBottomPx !== undefined) {
    bottomPx = Math.max(topPx + 1, Math.min(imageSize.height, Math.round(bottomAnchorNativeBottomPx)));
  } else {
    const bottomChromeCss = input.bottomChromeCss ?? DEFAULT_BOTTOM_CHROME_CSS[platform];
    const chromePx = Math.round(bottomChromeCss * scale);
    bottomPx = Math.max(topPx + 1, imageSize.height - chromePx);
  }

  const contentHeightPx = bottomPx - topPx;
  const viewportCss: Size = {
    width: Math.round(imageSize.width / scale),
    height: Math.round(contentHeightPx / scale),
  };

  // Chromium's viewport takes integer CSS px; align crop height to the exact integer CSS px height
  // Chromium will render so the compared PNGs have matching dimensions.
  const alignedWidthPx = Math.min(imageSize.width, Math.round(viewportCss.width * scale));
  const alignedHeightPx = Math.min(imageSize.height - topPx, Math.round(viewportCss.height * scale));

  const cropPx: RectPx = {
    x: 0,
    y: topPx,
    width: alignedWidthPx,
    height: alignedHeightPx,
  };

  // Android Brownfield's Material ActionBar casts a ~4px (~1.5dp) elevation drop shadow onto the
  // top edge of the content area below it (measured on Pixel 8 API 34: drops under 12/255 after 4px).
  const masks: CssMask[] = [];
  if (platform === 'android' && !input.edgeToEdge && topPx > 0) {
    masks.push({ id: 'android-actionbar-shadow', rect: [0, 0, viewportCss.width, 3] });
  }
  // When an iOS bottomAnchor extends the crop to the physical screen bottom (e.g. a full-height
  // `position: fixed; bottom: 0` bar on `sticky`), mask only the OS Home Indicator pill centered
  // at the very bottom (never covering bar text above it).
  if (platform === 'ios' && cropPx.y + cropPx.height >= imageSize.height - Math.round(16 * scale)) {
    const pillW = Math.min(viewportCss.width, 164);
    const pillH = Math.min(viewportCss.height, 16);
    if (pillW > 0 && pillH > 0) {
      masks.push({
        id: 'ios-home-indicator',
        rect: [Math.floor((viewportCss.width - pillW) / 2), viewportCss.height - pillH, pillW, pillH],
      });
    }
  }

  return {
    platform,
    scale,
    viewportCss,
    cropPx,
    masks,
  };
}
