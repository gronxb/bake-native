// React Native style & prop normalization for `@bake-native/octane`.
// Shares the same `StyleSheet` engine as `@bake-native/react` while preserving Octane CSS
// properties (e.g. `background`, `'40px'`, signals) and the non-enumerable `NO_DIRECT` mark.

import {
  NO_DIRECT,
  addDeclarations,
  addLonghands,
  createStyleEngine,
  customPropertyText,
  passesThrough,
  transformText,
  validateStyleProperty,
  encoderOrder,
  mergeStyle,
  webSourceOrder,
} from '@bake-native/core/host';
import { bindPart, bindStyle, bindWhole, hasPart, isSignal, refuseText, SIGNALS } from './style-binding.js';

const checked =
  typeof __BAKE_DEV__ === 'undefined' ||
  __BAKE_DEV__ ||
  globalThis.__bakeBaking === true ||
  globalThis.__bakeBakePreview === true;

const engine = createStyleEngine(checked);

export const StyleSheet = engine.StyleSheet;
export { passesThrough, validateStyleProperty };

const WEB = typeof import.meta !== 'undefined' && import.meta.env?.BAKE_TARGET === 'web';
// On native the encoder does this once more, after all merges (core style-keys.js).
export const inOrder = WEB ? webSourceOrder : encoderOrder;
const CONVERTED = new Set(['flex', 'fontSize', 'lineHeight', 'fontFamily', 'textAlign']);
const ROLE_NAMES = { header: 'heading', image: 'img', adjustable: 'slider' };

function isPlainObject(v) {
  if (v == null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Returns true when the style has a whole signal, which cannot be merged before it has a value. */
function flattenLoose(style, out) {
  if (style == null || style === false || style === 0 || style === '') return false;
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) if (flattenLoose(style[i], out)) return true;
    return false;
  }
  if (typeof style === 'object') {
    if (SIGNALS && isSignal(style)) return true;
    if (typeof style.flex === 'number' && Number.isFinite(style.flex)) {
      if (style.flexGrow === undefined) delete out.flexGrow;
      if (style.flexShrink === undefined) delete out.flexShrink;
      if (style.flexBasis === undefined) delete out.flexBasis;
    }
    addDeclarations(out, style);
  }
  return false;
}

/** A signal of `normalize(style)`: with the values in place, so that a shorthand can be split. */
function bind(style, defaults, normalize) {
  if (!defaults && isSignal(style) && normalize === octaneStyle) return bindWhole(style, wholeStyle);
  return bindStyle(
    style,
    (value) => keepMark(normalize(value, defaults) ?? {}, style),
    defaults ? undefined : normalize === octaneStyle ? 'style' : 'loose',
  );
}

const wholeStyle = (value) => octaneStyle(value);

/** Native binds one signal per property itself, unless the property's value is converted here. */
const viewBinds = (name) => WEB || CONVERTED.has(name) || name.startsWith('margin') || name.startsWith('padding');

export function keepMark(copy, source) {
  if (copy !== source && source?.[NO_DIRECT] === true) Object.defineProperty(copy, NO_DIRECT, { value: true });
  return copy;
}

// Match the small set directly so a plain CSS object needs no allocation or Set lookup.
function needsTransform(obj) {
  for (const k in obj) {
    if (SIGNALS) {
      const type = typeof obj[k];
      if (type === 'string') refuseText(obj[k], k);
      else if (type === 'object' && (isSignal(obj[k]) ? viewBinds(k) : hasPart(obj[k]))) return true;
    }
    switch (k) {
      case 'transform':
        if (WEB && Array.isArray(obj[k])) return true;
        break;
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

/** The style of an element that has its own declarations, before those of the app. */
export const withDefaults = (own, ...parts) => inOrder(mergeStyle(own, ...parts));

/**
 * Normalize a style prop for Octane built-in views: supports RN `StyleSheet.create` objects,
 * conditional style arrays (`[a, cond && b]`), RN shorthands (`paddingHorizontal`, `flex`, etc.),
 * as well as existing Octane CSS objects, CSS strings, and direct signal bindings.
 */
export function octaneStyle(style, defaults) {
  const loose = looseStyle(style, defaults, octaneStyle);
  if (loose == null || typeof loose !== 'object' || isSignal(loose) || (!WEB && defaults === undefined)) return loose;
  return keepMark(inOrder(loose), loose);
}

/** As `octaneStyle`, for a caller that adds declarations and then calls `inOrder`. */
export function looseStyle(style, defaults, normalize = looseStyle) {
  if (style == null || style === false || style === 0 || style === '') {
    return defaults ? { ...defaults } : undefined;
  }
  if (typeof style === 'string') return style;
  if (!Array.isArray(style) && !defaults && isPlainObject(style) && !needsTransform(style)) {
    return style;
  }
  const own = {};
  if (flattenLoose(style, own) && SIGNALS) return bind(style, defaults, normalize);
  const flat = defaults ? addDeclarations({ ...defaults }, own) : own;
  const result = {};
  let hasShadow = false;
  for (const k in flat) {
    const v = flat[k];
    if (SIGNALS && isSignal(v)) {
      if (viewBinds(k)) return bind(style, defaults, normalize);
      // Native calls checkRuntimeCssVar before each host write of it.
      if (k.startsWith('--')) {
        result[k] = v;
        continue;
      }
    } else if (SIGNALS && typeof v === 'string') refuseText(v, k);
    else if (SIGNALS && typeof v === 'object' && hasPart(v)) {
      if (viewBinds(k)) return bind(style, defaults, normalize);
      result[k] = bindPart(v);
      continue;
    }
    if (k.startsWith('--')) {
      const text = customPropertyText(k, v, checked);
      if (text !== undefined) result[k] = text;
      continue;
    }
    if (v === undefined || v === null) continue;
    if (k === 'paddingHorizontal' || k === 'paddingVertical' || k === 'marginHorizontal' || k === 'marginVertical') {
      addLonghands(result, k, v);
      continue;
    }
    if (k === 'flex' && typeof v === 'number' && Number.isFinite(v)) {
      addLonghands(result, k, v);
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
    if (WEB && k === 'transform' && Array.isArray(v)) {
      result.transform = transformText(v);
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
    // The place of a name decides what wins.
    if (k in result) delete result[k];
    result[k] = v;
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
