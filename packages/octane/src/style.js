// React Native style & prop normalization for `@bake-native/octane`.
// Shares the same `StyleSheet` engine as `@bake-native/react` while preserving Octane CSS
// properties (e.g. `background`, `'40px'`, signals) and the non-enumerable `NO_DIRECT` mark.

import { isSignalHandle } from 'octane/signals';
import {
  NO_DIRECT,
  createStyleEngine,
  customPropertyText,
  passesThrough,
  validateStyleProperty,
} from '@bake-native/core/host';

const checked =
  typeof __BAKE_DEV__ === 'undefined' ||
  __BAKE_DEV__ ||
  globalThis.__bakeBaking === true ||
  globalThis.__bakeBakePreview === true;

const engine = createStyleEngine(checked);

export const StyleSheet = engine.StyleSheet;
export { passesThrough, validateStyleProperty };

const WEB = typeof import.meta !== 'undefined' && import.meta.env?.BAKE_TARGET === 'web';
const EDGES = ['Top', 'Right', 'Bottom', 'Left'];
const AXES = ['Vertical', 'Horizontal', 'Vertical', 'Horizontal'];
const ROLE_NAMES = { header: 'heading', image: 'img', adjustable: 'slider' };

function isPlainObject(v) {
  if (v == null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function flattenLoose(style, out) {
  if (style == null || style === false || style === 0 || style === '') return;
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) flattenLoose(style[i], out);
    return;
  }
  if (typeof style === 'object') {
    if (typeof style.flex === 'number' && Number.isFinite(style.flex)) {
      if (style.flexGrow === undefined) delete out.flexGrow;
      if (style.flexShrink === undefined) delete out.flexShrink;
      if (style.flexBasis === undefined) delete out.flexBasis;
    }
    Object.assign(out, style);
  }
}

export function keepMark(copy, source) {
  if (source?.[NO_DIRECT] === true) Object.defineProperty(copy, NO_DIRECT, { value: true });
  return copy;
}

// Match the small set directly so a plain CSS object needs no allocation or Set lookup.
function needsTransform(obj) {
  for (const k in obj) {
    switch (k) {
      case 'padding':
      case 'margin':
      case 'fontSize':
      case 'lineHeight':
        if (typeof obj[k] === 'number') return true;
        break;
      case 'fontFamily':
        if (obj[k] === 'System') return true;
        break;
      case 'textAlign':
        if (obj[k] === 'auto') return true;
        break;
      case 'paddingHorizontal':
      case 'paddingVertical':
      case 'marginHorizontal':
      case 'marginVertical':
      case 'flex':
      case 'textDecorationLine':
      case 'shadowColor':
      case 'shadowOffset':
      case 'shadowRadius':
      case 'shadowOpacity':
      case 'elevation':
        return true;
      default:
        if (k.startsWith('--')) return true;
    }
  }
  return false;
}

/**
 * Normalize a style prop for Octane built-in views: supports RN `StyleSheet.create` objects,
 * conditional style arrays (`[a, cond && b]`), RN shorthands (`paddingHorizontal`, `flex`, etc.),
 * as well as existing Octane CSS objects, CSS strings, and direct signal bindings.
 */
export function octaneStyle(style, defaults) {
  if (style == null || style === false || style === 0 || style === '') {
    return defaults ? { ...defaults } : undefined;
  }
  if (typeof style === 'string') return style;
  if (!Array.isArray(style) && !defaults && isPlainObject(style) && !needsTransform(style)) {
    return style;
  }
  const own = {};
  flattenLoose(style, own);
  const flat = defaults ? Object.assign({}, defaults, own) : own;
  const result = {};
  // A default edge yields to any padding or margin the style sets.
  let hasSpacing = defaults !== undefined && (own.padding != null || own.margin != null);
  let hasShadow = false;
  for (const k in flat) {
    const v = flat[k];
    if (k.startsWith('--')) {
      // Native resolves bindings before checkRuntimeCssVar validates each host write.
      if (import.meta.env?.BAKE_TARGET !== 'web' && isSignalHandle(v)) {
        result[k] = v;
        continue;
      }
      const text = customPropertyText(k, v, checked);
      if (text !== undefined) result[k] = text;
      continue;
    }
    if (v === undefined || v === null) continue;
    if (k === 'paddingHorizontal' || k === 'paddingVertical' || k === 'marginHorizontal' || k === 'marginVertical') {
      hasSpacing = true;
      continue;
    }
    if (k === 'flex' && typeof v === 'number' && Number.isFinite(v)) {
      result.flexGrow = flat.flexGrow ?? Math.max(0, v);
      result.flexShrink = flat.flexShrink ?? (v === 0 ? 0 : 1);
      result.flexBasis = flat.flexBasis ?? (v > 0 ? 0 : 'auto');
      continue;
    }
    if ((k === 'fontSize' || k === 'lineHeight') && typeof v === 'number' && Number.isFinite(v)) {
      result[k] = v / 16 + 'rem';
      continue;
    }
    if (k === 'fontFamily' && v === 'System') {
      result.fontFamily = 'system-ui';
      continue;
    }
    if (k === 'textAlign' && v === 'auto') {
      result.textAlign = 'start';
      continue;
    }
    if (k === 'textDecorationLine') {
      result.textDecoration = v;
      continue;
    }
    if (
      k === 'shadowColor' ||
      k === 'shadowOffset' ||
      k === 'shadowRadius' ||
      k === 'shadowOpacity' ||
      k === 'elevation'
    ) {
      hasShadow = true;
      if (!WEB) result[k] = v;
      continue;
    }
    result[k] = v;
  }
  if (hasSpacing) {
    for (const prefix of ['margin', 'padding']) {
      for (let i = 0; i < 4; i++) {
        const edge = prefix + EDGES[i];
        const v = own[edge] ?? own[prefix + AXES[i]] ?? own[prefix] ?? defaults?.[edge];
        if (v !== undefined && v !== null) result[edge] = v;
      }
      if (
        own[prefix + 'Horizontal'] != null ||
        own[prefix + 'Vertical'] != null ||
        defaults?.[prefix + 'Top'] != null
      ) {
        delete result[prefix];
      }
    }
  }
  if (hasShadow && WEB) {
    const ox = typeof flat.shadowOffset?.width === 'number' ? flat.shadowOffset.width : 0;
    const oy =
      typeof flat.shadowOffset?.height === 'number'
        ? flat.shadowOffset.height
        : typeof flat.elevation === 'number'
          ? Math.round(flat.elevation * 0.5)
          : 0;
    const blur =
      typeof flat.shadowRadius === 'number'
        ? flat.shadowRadius
        : typeof flat.elevation === 'number'
          ? flat.elevation * 2
          : 0;
    const color = typeof flat.shadowColor === 'string' ? flat.shadowColor : 'rgba(0,0,0,0.2)';
    if (blur > 0 || ox !== 0 || oy !== 0) {
      result.boxShadow = `${ox}px ${oy}px ${blur}px ${color}`;
    }
  }
  return keepMark(result, style);
}

export function mapRole(role) {
  return typeof role === 'string' ? (ROLE_NAMES[role] ?? role) : undefined;
}

export function mapAriaHidden(value) {
  return typeof value === 'boolean' || value === 'true' || value === 'false' ? String(value) : undefined;
}

export function mapAriaFlag(state, key) {
  if (state == null || typeof state !== 'object') return undefined;
  const flag = state[key];
  return typeof flag === 'boolean' || (key === 'checked' && flag === 'mixed') ? String(flag) : undefined;
}

export function wrapPressHandler(onPress, disabled) {
  if (disabled === true || typeof onPress !== 'function') return undefined;
  return (event) => {
    const native = event?.nativeEvent ?? event;
    onPress({
      type: 'press',
      nativeEvent: {
        locationX: native?.offsetX,
        locationY: native?.offsetY,
        pageX: native?.pageX,
        pageY: native?.pageY,
        timestamp: native?.timeStamp,
      },
    });
  };
}

export function wrapNativeLayoutHandler(onLayout) {
  if (typeof onLayout !== 'function') return undefined;
  return (e) => {
    const target = typeof e?.target === 'number' ? e.target : null;
    onLayout({
      type: 'layout',
      nativeEvent: {
        layout: {
          x: Number(e?.x ?? 0),
          y: Number(e?.y ?? 0),
          width: Number(e?.width ?? 0),
          height: Number(e?.height ?? 0),
        },
        target,
      },
    });
  };
}
