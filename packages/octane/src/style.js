// React Native style & prop normalization for `@bake-native/octane`.
// Shares the same `StyleSheet` engine as `@bake-native/react` while preserving Octane CSS
// properties (e.g. `background`, `'40px'`, signals) and the non-enumerable `NO_DIRECT` mark.

import { NO_DIRECT, createStyleEngine, passesThrough, validateStyleProperty } from '@bake-native/core/host';

const checked =
  typeof __BAKE_DEV__ === 'undefined' ||
  __BAKE_DEV__ ||
  globalThis.__bakeBaking === true ||
  globalThis.__bakeBakePreview === true;

const engine = createStyleEngine(checked);

export const StyleSheet = engine.StyleSheet;
const { boxSide, checkShorthands, flexParts, staysWhole } = engine;
export { passesThrough, validateStyleProperty };

const WEB = typeof import.meta !== 'undefined' && import.meta.env?.BAKE_TARGET === 'web';
const EDGES = ['Top', 'Right', 'Bottom', 'Left'];
const AXES = ['Vertical', 'Horizontal', 'Vertical', 'Horizontal'];
const SPACING_EDGES = new Set(EDGES.flatMap((edge) => [`margin${edge}`, `padding${edge}`]));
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
    if (Number.isFinite(style.flex) || typeof style.flex === 'string') {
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

const RN_TRANSFORM_KEYS = new Set([
  'padding',
  'paddingHorizontal',
  'paddingVertical',
  'margin',
  'marginHorizontal',
  'marginVertical',
  'flex',
  'fontSize',
  'lineHeight',
  'fontFamily',
  'textAlign',
  'textDecorationLine',
  'shadowColor',
  'shadowOffset',
  'shadowRadius',
  'shadowOpacity',
  'elevation',
]);

function needsTransform(obj) {
  for (const k in obj) {
    if (RN_TRANSFORM_KEYS.has(k)) {
      const v = obj[k];
      if (k === 'padding' || k === 'margin') {
        if (typeof v === 'number' || EDGES.some((edge) => obj[k + edge] != null)) return true;
        continue;
      }
      if (k === 'fontSize' || k === 'lineHeight') {
        if (typeof v === 'number') return true;
        continue;
      }
      if (k === 'fontFamily') {
        if (v === 'System') return true;
        continue;
      }
      if (k === 'textAlign') {
        if (v === 'auto') return true;
        continue;
      }
      return true;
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
  if (checked) checkShorthands(own);
  const flat = defaults ? Object.assign({}, defaults, own) : own;
  const result = {};
  // A default edge yields to any padding or margin the style sets.
  let hasSpacing = defaults !== undefined && (own.padding != null || own.margin != null);
  let hasShadow = false;
  for (const k in flat) {
    const v = flat[k];
    if (v === undefined || v === null) continue;
    if (SPACING_EDGES.has(k)) hasSpacing = true;
    if (k === 'paddingHorizontal' || k === 'paddingVertical' || k === 'marginHorizontal' || k === 'marginVertical') {
      hasSpacing = true;
      continue;
    }
    // The encoder refuses a negative size or factor, so it has to see the number as written.
    if (checked && (k === 'flex' ? v < 0 && v !== -1 : (k === 'fontSize' || k === 'lineHeight') && v < 0)) {
      result[k] = v;
      continue;
    }
    if (k === 'flex' && typeof v === 'number' && Number.isFinite(v)) {
      result.flexGrow = flat.flexGrow ?? Math.max(0, v);
      result.flexShrink = flat.flexShrink ?? (v === 0 ? 0 : 1);
      result.flexBasis = flat.flexBasis ?? (v > 0 ? 0 : 'auto');
      continue;
    }
    if (k === 'flex' && typeof v === 'string') {
      const parts = flexParts(v);
      if (parts !== null) {
        result.flexGrow = flat.flexGrow ?? parts[0];
        result.flexShrink = flat.flexShrink ?? parts[1];
        result.flexBasis = flat.flexBasis ?? parts[2];
        continue;
      }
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
    const sides = [undefined, undefined, undefined, undefined];
    // A shorthand next to one of its sides is split: a renderer that updates the shorthand alone
    // would reset the side.
    for (const prefix of ['margin', 'padding']) {
      const all = own[prefix];
      const whole = staysWhole(all);
      let split = false;
      for (let i = 0; i < 4; i++) {
        const edge = prefix + EDGES[i];
        const side = own[edge] ?? own[prefix + AXES[i]];
        split ||= side != null || defaults?.[edge] != null;
        const v = side ?? (whole ? undefined : (boxSide(all, i) ?? defaults?.[edge]));
        sides[i] = v ?? undefined;
      }
      if (!split) continue;
      if (!whole) delete result[prefix];
      for (let i = 0; i < 4; i++) {
        if (sides[i] === undefined) delete result[prefix + EDGES[i]];
        else result[prefix + EDGES[i]] = sides[i];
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
