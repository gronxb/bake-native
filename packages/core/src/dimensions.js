import { recordRead } from './first-screen.js';
import { float32Decimal, hostViewport } from './host-metrics.js';

export function detectOs() {
  const target = typeof __BAKE_TARGET__ !== 'undefined' ? __BAKE_TARGET__ : undefined;
  if (target === 'mac') return 'macos';
  if (target === 'ios' || target === 'android' || target === 'windows' || target === 'web') return target;
  const p = globalThis.__bnPlatform;
  if (p === 'ios' || p === 'android' || p === 'macos' || p === 'windows' || p === 'web') return p;
  if (typeof globalThis.window !== 'undefined' && typeof globalThis.document !== 'undefined') return 'web';
  return 'macos';
}

function getScale() {
  const vp = globalThis.__bnViewport;
  if (vp && typeof vp.scale === 'number' && vp.scale > 0) return float32Decimal(vp.scale);
  if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.devicePixelRatio === 'number') {
    return globalThis.window.devicePixelRatio || 1;
  }
  return 2;
}

const dimListeners = new Set();
let lastNotifiedDims = null;
let dimAttachedHostMap = null;
let dimWebAttached = false;

function getFontScale() {
  const vp = globalThis.__bnViewport;
  if (vp && typeof vp.fontScale === 'number' && Number.isFinite(vp.fontScale) && vp.fontScale > 0) {
    return float32Decimal(vp.fontScale);
  }
  if (typeof __BAKE_TARGET__ === 'undefined' || __BAKE_TARGET__ === 'web') {
    const win = typeof globalThis.window !== 'undefined' ? globalThis.window : null;
    const root = typeof globalThis.document !== 'undefined' ? globalThis.document?.documentElement : null;
    if (win && root && typeof win.getComputedStyle === 'function') {
      const px = Number.parseFloat(win.getComputedStyle(root).fontSize);
      if (Number.isFinite(px) && px > 0) return px / 16;
    }
  }
  return 1;
}

function readScreenMetrics(vp, win, windowMetrics) {
  const rawScreen = globalThis.__bnScreenMetrics;
  if (
    rawScreen &&
    typeof rawScreen === 'object' &&
    typeof rawScreen.width === 'number' &&
    Number.isFinite(rawScreen.width) &&
    rawScreen.width > 0 &&
    typeof rawScreen.height === 'number' &&
    Number.isFinite(rawScreen.height) &&
    rawScreen.height > 0
  ) {
    const rawScale =
      typeof rawScreen.scale === 'number' && Number.isFinite(rawScreen.scale) && rawScreen.scale > 0
        ? rawScreen.scale
        : windowMetrics.scale;
    const cleaned = hostViewport({
      width: rawScreen.width,
      height: rawScreen.height,
      scale: rawScale,
    });
    return {
      width: cleaned.width,
      height: cleaned.height,
      scale: cleaned.scale ?? windowMetrics.scale,
      fontScale: windowMetrics.fontScale,
    };
  }
  if (
    !vp &&
    win?.screen &&
    typeof win.screen.width === 'number' &&
    Number.isFinite(win.screen.width) &&
    win.screen.width > 0 &&
    typeof win.screen.height === 'number' &&
    Number.isFinite(win.screen.height) &&
    win.screen.height > 0
  ) {
    return {
      width: win.screen.width,
      height: win.screen.height,
      scale: windowMetrics.scale,
      fontScale: windowMetrics.fontScale,
    };
  }
  return { ...windowMetrics };
}

export function readDimensions() {
  const vp = globalThis.__bnViewport ? hostViewport(globalThis.__bnViewport) : null;
  const win = typeof globalThis.window !== 'undefined' ? globalThis.window : null;
  const width = vp?.width ?? (win ? win.innerWidth : 390);
  const height = vp?.height ?? (win ? win.innerHeight : 844);
  const scale = vp?.scale ?? (win ? win.devicePixelRatio || 1 : 2);
  const fontScale = vp?.fontScale ?? getFontScale();
  const windowMetrics = { width, height, scale, fontScale };
  const screenMetrics = readScreenMetrics(vp, win, windowMetrics);
  return { window: windowMetrics, screen: screenMetrics };
}

function dimsEqual(a, b) {
  return (
    a != null &&
    b != null &&
    a.width === b.width &&
    a.height === b.height &&
    a.scale === b.scale &&
    a.fontScale === b.fontScale
  );
}

function payloadEqual(a, b) {
  return a != null && b != null && dimsEqual(a.window, b.window) && dimsEqual(a.screen, b.screen);
}

function emitDimensions(payload) {
  lastNotifiedDims = payload;
  for (const fn of [...dimListeners]) {
    try {
      fn(payload);
    } catch (err) {
      globalThis.console?.error?.(err);
    }
  }
}

export function syncDimensions() {
  if (dimListeners.size === 0) return;
  const payload = readDimensions();
  if (payloadEqual(lastNotifiedDims, payload)) return;
  emitDimensions(payload);
}

function ensureDimensionsBridge() {
  const hostMap = (globalThis.__bakeHostListeners ??= new Map());
  if (dimAttachedHostMap !== hostMap) {
    for (const eventName of ['__bakeFontScale', 'resize', 'orientationchange']) {
      let set = hostMap.get(eventName);
      if (!set) hostMap.set(eventName, (set = new Set()));
      set.add(syncDimensions);
    }
    dimAttachedHostMap = hostMap;
  }
  if (
    !dimWebAttached &&
    detectOs() === 'web' &&
    typeof globalThis.window !== 'undefined' &&
    typeof globalThis.window.addEventListener === 'function'
  ) {
    dimWebAttached = true;
    globalThis.window.addEventListener('resize', syncDimensions);
  }
}

// The bake renders the first screen in a made-up window, so a first render that reads the
// window's size or pixel ratio fails the build (first-screen-read) instead of baking that size.
export const Dimensions = {
  get(dim) {
    recordRead(`Dimensions.get('${dim === 'screen' ? 'screen' : 'window'}')`);
    const all = readDimensions();
    return dim === 'screen' ? all.screen : all.window;
  },
  addEventListener(type, handler) {
    if (type === 'change' && typeof handler === 'function') {
      ensureDimensionsBridge();
      if (dimListeners.size === 0 || lastNotifiedDims === null) {
        lastNotifiedDims = readDimensions();
      }
      dimListeners.add(handler);
    }
    return {
      remove() {
        dimListeners.delete(handler);
        if (dimListeners.size === 0) {
          lastNotifiedDims = null;
        }
      },
    };
  },
  _notify() {
    emitDimensions(readDimensions());
  },
};

function readScale(what) {
  recordRead(`PixelRatio.${what}()`);
  return getScale();
}

export const PixelRatio = {
  get: () => readScale('get'),
  getFontScale: () => {
    recordRead('PixelRatio.getFontScale()');
    return getFontScale();
  },
  getPixelSizeForLayoutSize: (size) => Math.round(size * readScale('getPixelSizeForLayoutSize')),
  roundToNearestPixel: (size) => {
    const scale = readScale('roundToNearestPixel');
    return Math.round(size * scale) / scale;
  },
};

/** The pixel ratio without recording a first-screen read (StyleSheet.hairlineWidth). */
export const pixelScale = getScale;
