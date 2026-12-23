// Shared React Native style engine (`StyleSheet`, names, flattening, and conversion)
// used by both `@bake-native/react` and `@bake-native/octane`. Which values a property takes
// is decided in one place for every style, signal/inline-style-check.js.

import { setStyleOverlay } from './direct-style.js';
import { pixelScale } from './platform.js';
import { checkInlineStyle } from './signal/inline-style-check.js';
import { COLOR_KEYS } from './signal/style-color.js';
import { Transform } from './transform.js';

// How convert() writes a property's value to the host style.
const AS_IS = 0,
  SPACING = 1,
  FLEX = 2,
  REM = 3,
  FONT_FAMILY = 4,
  TEXT_ALIGN = 5,
  SHADOW = 6,
  TEXT_DECORATION = 7;

// A property's rule by its name. No prototype: a name such as `constructor` has no rule.
const rules = Object.create(null);
function register(name, write, text = false) {
  rules[name] = { write, text };
}
for (const name of (
  'width height minWidth maxWidth minHeight maxHeight aspectRatio top right bottom left ' +
  'display position overflow pointerEvents opacity zIndex transform ' +
  'flexGrow flexShrink flexBasis flexDirection flexWrap gap rowGap columnGap ' +
  'alignContent alignItems alignSelf justifyContent backgroundColor borderStyle ' +
  'borderColor borderTopColor borderRightColor borderBottomColor borderLeftColor ' +
  'borderWidth borderTopWidth borderRightWidth borderBottomWidth borderLeftWidth ' +
  'borderRadius borderTopLeftRadius borderTopRightRadius borderBottomRightRadius borderBottomLeftRadius'
).split(' '))
  register(name, AS_IS);
// `text`: a property of Text and TextInput only.
for (const name of ['color', 'fontStyle', 'fontWeight', 'letterSpacing', 'textTransform']) register(name, AS_IS, true);
register('fontSize', REM, true);
register('lineHeight', REM, true);
register('fontFamily', FONT_FAMILY, true);
register('textAlign', TEXT_ALIGN, true);
register('textDecorationLine', TEXT_DECORATION, true);

const edges = ['Top', 'Right', 'Bottom', 'Left'];
const axes = ['Vertical', 'Horizontal', 'Vertical', 'Horizontal'];
// A margin / padding property is expanded to its edges, flex to grow, shrink and basis.
for (const kind of ['margin', 'padding']) {
  for (const suffix of ['', 'Horizontal', 'Vertical', ...edges]) register(kind + suffix, SPACING);
}
register('flex', FLEX);
for (const name of ['shadowColor', 'shadowOffset', 'shadowRadius', 'shadowOpacity', 'elevation'])
  register(name, SHADOW);

export const ABSOLUTE_FILL_OBJECT = Object.freeze({
  position: 'absolute',
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
});

/** Throws for a property or value the adapter does not support, and returns the property's rule. */
function checkStyleProperty(key, value, component) {
  const rule = rules[key];
  if (!rule)
    throw new Error(
      `Unsupported React Native style "${key}". Use a supported style property or move the rule to a className stylesheet.`,
    );
  if (rule.text && component && component !== 'Text' && component !== 'TextInput') {
    throw new Error(`Unsupported ${component} style "${key}". Apply this property to a Text child.`);
  }
  // Values of the signal encoder that a React Native style does not have.
  if (key === 'transform' && Array.isArray(value)) {
    throw new Error(
      `Unsupported value for style "transform". Use transform().translate(x, y).rotate(deg).scale(s), or a CSS transform string such as "translate(4px, 8px) rotate(45deg)".`,
    );
  }
  if (typeof value === 'number' && COLOR_KEYS.has(key)) {
    throw new Error(`Unsupported value for style "${key}". Use a CSS color such as "#2563eb".`);
  }
  checkInlineStyle(key, value);
  return rule;
}

export function validateStyleProperty(key, value, component) {
  checkStyleProperty(key, value, component);
}

/**
 * Whether the host style of a `component` has the property under the same name and with the value
 * as it is written (convert writes nothing else for it). The build reads this for a style written
 * as an object (host-calls.ts).
 */
export function passesThrough(component, name) {
  const rule = rules[name];
  return rule !== undefined && rule.write === AS_IS && (!rule.text || component === 'Text');
}

// A style value the host takes. Anything else is an error where the adapter checks; where it
// does not, the declaration is left out.
const usable = (value) => (typeof value === 'number' || typeof value === 'string' ? value : undefined);

/** The value of a side (0 top, 1 right, 2 bottom, 3 left) in a margin or padding of one to four sides. */
function boxSide(value, side) {
  if (typeof value !== 'string' || !/\s/.test(value)) return value;
  const sides = [''];
  let depth = 0;
  for (const c of value.trim()) {
    if (c === '(') depth++;
    else if (c === ')') depth--;
    if (depth > 0 || c.trim() !== '') sides[sides.length - 1] += c;
    else if (sides.at(-1) !== '') sides.push('');
  }
  return sides[side] ?? sides[side - 2] ?? sides[0];
}

/** Text whose sides are not known here: a var() can hold several of them. */
const staysWhole = (value) => typeof value === 'string' && /\bvar\(/i.test(value);

const FLEX_NAMES = ['flexGrow', 'flexShrink', 'flexBasis'];
const FLEX_WORDS = { auto: [1, 1, 'auto'], none: [0, 0, 'auto'], initial: [0, 1, 'auto'] };

/**
 * The grow, shrink and basis a text `flex` stands for (CSS Flexbox 7.1.1), or null when a function holds
 * them. A renderer that updates the shorthand alone would reset the longhands next to it.
 */
function flexParts(text) {
  if (text.includes('(')) return null;
  const words = text.trim().toLowerCase().split(/\s+/);
  const [first] = words;
  if (words.length === 1 && Object.hasOwn(FLEX_WORDS, first)) return FLEX_WORDS[first];
  if (/^(?:inherit|unset|revert|revert-layer)$/.test(first)) return [first, first, first];
  const factors = [];
  let basis;
  for (const word of words) {
    if (word !== '' && factors.length < 2 && Number.isFinite(+word)) factors.push(+word);
    else if (basis === undefined && /^(?:auto|content|0|[+]?[\d.]+(?:%|[a-z]+))$/.test(word)) basis = word;
    else return null;
  }
  return [factors[0] ?? 1, factors[1] ?? 1, basis === '0' ? 0 : (basis ?? '0%')];
}

const SIDES = ['Horizontal', 'Vertical', ...edges];

/** Throws for a longhand next to a shorthand that cannot be split. */
function checkShorthands(style) {
  for (const [name, parts, whole] of [
    ['margin', SIDES.map((side) => `margin${side}`), staysWhole],
    ['padding', SIDES.map((side) => `padding${side}`), staysWhole],
    ['flex', FLEX_NAMES, (value) => typeof value === 'string' && !flexParts(value)],
  ]) {
    if (!whole(style[name])) continue;
    const next = parts.find((part) => style[part] != null);
    if (next)
      throw new Error(
        `Unsupported style \`${name}: ${JSON.stringify(style[name])}\` next to \`${next}\`: what the function holds is not known here. Write each side or part by itself, or move the rule to a className.`,
      );
  }
}

/** A font size or line height: a number is dp, text has a unit of its own. */
const toRem = (value) => (typeof value === 'number' ? value / 16 + 'rem' : value);

const isFlexShorthand = (flex) => (typeof flex === 'number' ? Number.isFinite(flex) : typeof flex === 'string');

function applyWebShadowOpacity(color, opacity) {
  if (typeof opacity !== 'number' || !Number.isFinite(opacity)) return color;
  const clamped = Math.min(1, Math.max(0, opacity));
  if (clamped >= 1) return color;
  if (clamped <= 0) return;
  const trimmed = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (hex) {
    const h = hex[1];
    let r,
      g,
      b,
      a = 1;
    if (h.length === 3 || h.length === 4) {
      r = parseInt(h[0] + h[0], 16);
      g = parseInt(h[1] + h[1], 16);
      b = parseInt(h[2] + h[2], 16);
      if (h.length === 4) a = parseInt(h[3] + h[3], 16) / 255;
    } else {
      r = parseInt(h.slice(0, 2), 16);
      g = parseInt(h.slice(2, 4), 16);
      b = parseInt(h.slice(4, 6), 16);
      if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
    }
    return `rgba(${r}, ${g}, ${b}, ${+(a * clamped).toFixed(4)})`;
  }
  const rgb = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i.exec(trimmed);
  if (rgb) {
    const a = rgb[4] !== undefined ? Number(rgb[4]) : 1;
    return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${+(a * clamped).toFixed(4)})`;
  }
  return `color-mix(in srgb, ${trimmed} ${+(clamped * 100).toFixed(4)}%, transparent)`;
}

/** Shared RN style-sheet and conversion engine parameterized by `checked` mode. */
export function createStyleEngine(checked) {
  const native = typeof __BAKE_TARGET__ !== 'undefined' && __BAKE_TARGET__ !== 'web';
  const sheets = new WeakSet([ABSOLUTE_FILL_OBJECT]);
  const derivedStyleCache = new WeakMap(); // baseFrozenStyle -> Map<propName, Map<propValue, frozenDerivedStyle>>
  const MAX_DERIVED_PER_KEY = 512;

  function styleObject(style) {
    if (style != null && typeof style === 'object') {
      const prototype = Object.getPrototypeOf(style);
      if (prototype === Object.prototype || prototype === null) return style;
    }
    if (checked) throw new Error('Invalid React Native style. Use a plain object with named style properties.');
    return undefined;
  }

  function mergeFlexShorthand(result, part) {
    if (!part) return;
    if (isFlexShorthand(part.flex)) {
      if (part.flexGrow === undefined) delete result.flexGrow;
      if (part.flexShrink === undefined) delete result.flexShrink;
      if (part.flexBasis === undefined) delete result.flexBasis;
    }
    // Keep the declaration visible to validation instead of invoking the prototype setter.
    if (Object.hasOwn(part, '__proto__')) {
      Object.defineProperty(result, '__proto__', { writable: true, enumerable: true, configurable: true });
    }
    Object.assign(result, part);
  }

  function flatten(style) {
    if (style == null || style === false || style === 0 || style === '') return undefined;
    if (Array.isArray(style)) {
      const result = {};
      for (const item of style) mergeFlexShorthand(result, flatten(item));
      return result;
    }
    return styleObject(style);
  }

  function getDerivedStyle(base, key, val) {
    // Map merges signed zeros, but a fresh conversion preserves the sign.
    const cacheKey = val === 0 ? Object.is(val, -0) : val;
    let byKey = derivedStyleCache.get(base);
    let byVal = byKey?.get(key);
    if (byVal !== undefined) {
      const hit = byVal.get(cacheKey);
      if (hit !== undefined) return hit;
    }
    const result = { ...base, [key]: val };
    if (byVal === undefined || byVal.size < MAX_DERIVED_PER_KEY) {
      Object.freeze(result);
      if (byKey === undefined) derivedStyleCache.set(base, (byKey = new Map()));
      if (byVal === undefined) byKey.set(key, (byVal = new Map()));
      byVal.set(cacheKey, result);
    }
    if (native) setStyleOverlay(result, { base, key, val });
    return result;
  }

  function convert(kind, flat) {
    const text = kind.name === 'Text';
    const defaults = kind.defaults;
    const result = defaults === undefined ? {} : { ...defaults };
    const names = Object.keys(flat);
    let spacing = false;
    let hasShadow = false;
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const value = flat[name];
      let rule;
      if (checked) {
        rule = checkStyleProperty(name, value, kind.name);
        if (value == null) continue;
      } else {
        rule = rules[name];
        if (rule === undefined || (rule.text && !text)) continue;
        if (name === 'shadowOffset') {
          if (value == null || typeof value !== 'object' || Array.isArray(value)) continue;
        } else if (name === 'transform' && value instanceof Transform) {
          // Preserve Transform builder instances in release mode.
        } else {
          const type = typeof value;
          if (type !== 'number' && type !== 'string') continue;
        }
      }
      switch (rule.write) {
        case AS_IS:
          result[name] = value;
          break;
        case SPACING:
          spacing = true;
          break;
        case REM:
          result[name] = toRem(value);
          break;
        case FONT_FAMILY:
          result.fontFamily = value === 'System' ? 'system-ui' : value;
          break;
        case TEXT_ALIGN:
          result.textAlign = value === 'auto' ? 'start' : value;
          break;
        case TEXT_DECORATION:
          result.textDecoration = value;
          break;
        case SHADOW:
          hasShadow = true;
          if (native) result[name] = value;
          break;
        // FLEX: written below, with the grow, shrink and basis the style sets itself.
      }
    }
    if (hasShadow && !native) {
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
      const rawColor = typeof flat.shadowColor === 'string' ? flat.shadowColor : 'rgba(0,0,0,0.2)';
      const color =
        typeof flat.shadowColor === 'string'
          ? applyWebShadowOpacity(rawColor, flat.shadowOpacity)
          : typeof flat.shadowOpacity === 'number' && Number.isFinite(flat.shadowOpacity)
            ? applyWebShadowOpacity('#000000', flat.shadowOpacity)
            : rawColor;
      if (color && (blur > 0 || ox !== 0 || oy !== 0)) {
        result.boxShadow = `${ox}px ${oy}px ${blur}px ${color}`;
      }
    }
    // Yoga resolves explicit edges before axis aliases, then the all-edges shorthand.
    if (checked) checkShorthands(flat);
    if (spacing) {
      for (const prefix of ['margin', 'padding']) {
        let all = usable(flat[prefix]);
        if (staysWhole(all)) {
          for (const edge of edges) delete result[prefix + edge];
          result[prefix] = all;
          all = undefined;
        }
        for (let i = 0; i < 4; i++) {
          const value = usable(flat[prefix + edges[i]]) ?? usable(flat[prefix + axes[i]]) ?? boxSide(all, i);
          if (value !== undefined) result[prefix + edges[i]] = value;
        }
      }
    }
    const flex = flat.flex;
    if (typeof flex === 'number' && Number.isFinite(flex)) {
      result.flexGrow = usable(flat.flexGrow) ?? Math.max(0, flex);
      result.flexShrink = usable(flat.flexShrink) ?? (flex === 0 ? 0 : 1);
      result.flexBasis = usable(flat.flexBasis) ?? (flex > 0 ? 0 : 'auto');
    } else if (typeof flex === 'string') {
      const parts = flexParts(flex);
      if (parts === null) result.flex = flex;
      for (let i = 0; i < 3; i++) {
        const name = FLEX_NAMES[i];
        const value = usable(flat[name]) ?? parts?.[i];
        if (value === undefined) delete result[name];
        else result[name] = value;
      }
    }
    return result;
  }

  function sheetHostStyle(kind, style) {
    let host = kind.converted.get(style);
    if (host === undefined && sheets.has(style)) {
      host = Object.freeze(convert(kind, style));
      kind.converted.set(style, host);
    }
    return host;
  }

  function styleKind(name, defaults) {
    return { name, defaults, converted: new WeakMap() };
  }

  function hostStyle(kind, style) {
    if (style == null) return kind.defaults;
    if (typeof style === 'object') {
      const cached = sheetHostStyle(kind, style);
      if (cached !== undefined) return cached;
      if (!checked) {
        if (!Array.isArray(style)) return convert(kind, style);
        if (style.length === 2) {
          const first = style[0];
          const second = style[1];
          if (!second) return hostStyle(kind, first);
          if (!first) return hostStyle(kind, second);
          if (typeof second === 'object' && !Array.isArray(second)) {
            const base = sheetHostStyle(kind, first);
            if (base !== undefined) {
              const text = kind.name === 'Text';
              let result = null;
              let fallback = false;
              let patchCount = 0;
              let patchKey = '';
              let patchVal;
              for (const name in second) {
                const value = second[name];
                const rule = rules[name];
                if (rule === undefined || (rule.text && !text)) continue;
                const type = typeof value;
                const write = rule.write;
                // An omitted value can erase a sheet declaration. Object-valued
                // patches (in particular shadowOffset) also need the full conversion.
                if (
                  (type !== 'number' && type !== 'string') ||
                  write === SPACING ||
                  write === FLEX ||
                  write === SHADOW
                ) {
                  fallback = true;
                  break;
                }
                const outVal =
                  write === AS_IS
                    ? value
                    : write === REM
                      ? toRem(value)
                      : write === FONT_FAMILY
                        ? value === 'System'
                          ? 'system-ui'
                          : value
                        : write === TEXT_DECORATION
                          ? value
                          : value === 'auto'
                            ? 'start'
                            : value;
                const outKey = write === TEXT_DECORATION ? 'textDecoration' : name;
                if (patchCount === 0) {
                  patchKey = outKey;
                  patchVal = outVal;
                  patchCount = 1;
                } else {
                  if (result === null) {
                    result = { ...base };
                    result[patchKey] = patchVal;
                  }
                  result[outKey] = outVal;
                  patchCount++;
                }
              }
              if (!fallback) {
                if (patchCount === 0) return base;
                if (patchCount === 1) return getDerivedStyle(base, patchKey, patchVal);
                return result;
              }
            }
          }
        }
      }
    }
    const flat = flatten(style);
    return flat ? convert(kind, flat) : kind.defaults;
  }

  const StyleSheet = {
    create(styles) {
      for (const style of Object.values(styleObject(styles) ?? {})) {
        if (styleObject(style) === undefined) continue;
        if (checked) for (const [name, value] of Object.entries(style)) validateStyleProperty(name, value);
        sheets.add(Object.freeze(style));
      }
      return styles;
    },
    flatten,
    compose(first, second) {
      return !first ? second : !second ? first : [first, second];
    },
    get hairlineWidth() {
      return 1 / pixelScale();
    },
    absoluteFill: ABSOLUTE_FILL_OBJECT,
    absoluteFillObject: ABSOLUTE_FILL_OBJECT,
  };

  return {
    StyleSheet,
    styleKind,
    hostStyle,
    validateStyleProperty,
    passesThrough,
    flatten,
    boxSide,
    staysWhole,
    flexParts,
    checkShorthands,
  };
}
