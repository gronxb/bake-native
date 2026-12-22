// Shared React Native style engine (`StyleSheet`, validation, flattening, and conversion)
// used by both `@bake-native/react` and `@bake-native/octane`.

import { setStyleOverlay } from './direct-style.js';
import { pixelScale } from './platform.js';
import { Transform } from './transform.js';
import { customPropertyText } from './css-var-validation.js';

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
function register(names, accepts, guide) {
  // `text`: a Text-only property. `write`: how its value reaches the host style.
  for (const name of names.split(' ')) rules[name] = { accepts, guide, write: AS_IS };
}
function keywords(name, choices) {
  const values = choices.split(' ');
  register(name, (value) => values.includes(value), values.join(', '));
}

const percentage = /^-?(?:\d+(?:\.\d+)?|\.\d+)%$/;
const dimension = (value) =>
  typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && percentage.test(value);
const positiveDimension = (value) =>
  typeof value === 'number'
    ? Number.isFinite(value) && value >= 0
    : typeof value === 'string' && percentage.test(value) && parseFloat(value) >= 0;
const nonnegative = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

register(
  'width height flexBasis',
  (v) => positiveDimension(v) || v === 'auto',
  'a non-negative number, percentage or "auto"',
);
register(
  'minWidth maxWidth minHeight maxHeight padding paddingHorizontal paddingVertical paddingLeft paddingRight paddingTop paddingBottom',
  positiveDimension,
  'a non-negative number or percentage',
);
register(
  'margin marginHorizontal marginVertical marginTop marginRight marginBottom marginLeft',
  (v) => dimension(v) || v === 'auto',
  'a number, percentage or "auto"',
);
register('top right bottom left', dimension, 'a number or percentage');
register(
  'aspectRatio borderWidth borderTopWidth borderRightWidth borderBottomWidth borderLeftWidth borderRadius borderTopLeftRadius borderTopRightRadius borderBottomRightRadius borderBottomLeftRadius gap rowGap columnGap fontSize lineHeight flexGrow flexShrink shadowRadius elevation',
  nonnegative,
  'a non-negative number',
);
register('letterSpacing', (v) => typeof v === 'number' && Number.isFinite(v), 'a number');
register('flex', (v) => nonnegative(v) || v === -1, 'a non-negative number or -1');
// The transform functions the core draws (bake-css motion.rs), as a CSS string.
const transformFunction = String.raw`(?:(?:translate|scale)(?:[xyz]|3d)?|rotatez?)\([^()]*\)`;
const transformList = new RegExp(String.raw`^\s*(?:none|${transformFunction}(?:\s*${transformFunction})*)\s*$`, 'i');
register(
  'transform',
  (value) => value instanceof Transform || (typeof value === 'string' && transformList.test(value)),
  'transform().translate(x, y).rotate(deg).scale(s), or a CSS transform string of translate, translateX, translateY, scale, scaleX, scaleY and rotate functions, such as "translate(4px, 8px) rotate(45deg)"',
);
register('opacity shadowOpacity', (v) => nonnegative(v) && v <= 1, 'a number between 0 and 1');
register('zIndex', Number.isSafeInteger, 'an integer');
register(
  'shadowOffset',
  (v) =>
    v != null &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    typeof v.width === 'number' &&
    Number.isFinite(v.width) &&
    typeof v.height === 'number' &&
    Number.isFinite(v.height),
  'an object { width, height } with finite numbers',
);
keywords('display', 'flex none');
keywords('position', 'relative absolute');
keywords('alignContent', 'flex-start flex-end center stretch space-between space-around space-evenly');
keywords('alignItems', 'flex-start flex-end center stretch baseline');
keywords('alignSelf', 'auto flex-start flex-end center stretch baseline');
keywords('justifyContent', 'flex-start flex-end center space-between space-around space-evenly');
keywords('flexDirection', 'row column row-reverse column-reverse');
keywords('flexWrap', 'wrap nowrap wrap-reverse');
keywords('overflow', 'visible hidden scroll');
keywords('pointerEvents', 'auto none');
keywords('borderStyle', 'solid dashed dotted');
keywords('fontStyle', 'normal italic');
keywords('textAlign', 'auto left center right justify');
register(
  'textDecorationLine',
  (v) => v === 'none' || v === 'underline' || v === 'line-through' || v === 'underline line-through',
  'none, underline, line-through or underline line-through',
);
keywords('textTransform', 'none uppercase lowercase capitalize');
register(
  'fontWeight',
  (v) =>
    v === 'normal' || v === 'bold' || ((typeof v === 'string' || typeof v === 'number') && /^[1-9]00$/.test(String(v))),
  'normal, bold or a weight between 100 and 900 in steps of 100',
);
register(
  'fontFamily',
  (v) => typeof v === 'string' && /^[a-zA-Z0-9\u0080-\uFFFF_ ,'"-]+$/.test(v) && v.trim().length > 0,
  'a font family name, comma-separated font stack, or "System"',
);

const colors = new Set(
  'transparent black silver gray grey white maroon red purple fuchsia green lime olive yellow navy blue teal aqua orange pink'.split(
    ' ',
  ),
);
const hexColor = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const rgbColor = /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i;
const rgbaColor = /^rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:1(?:\.0+)?|0(?:\.\d+)?|\.\d+)\s*\)$/i;
// A hex color starts with "#" and is nothing else, so it skips the name lookup.
register(
  'backgroundColor borderColor borderTopColor borderRightColor borderBottomColor borderLeftColor shadowColor color',
  (v) =>
    typeof v === 'string' &&
    (v.charCodeAt(0) === 35 ? hexColor.test(v) : colors.has(v.toLowerCase()) || rgbColor.test(v) || rgbaColor.test(v)),
  'a hex color, rgb(), rgba() or a basic named color',
);

for (const name of [
  'color',
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontWeight',
  'letterSpacing',
  'lineHeight',
  'textAlign',
  'textDecorationLine',
  'textTransform',
])
  rules[name].text = true;

const edges = ['Top', 'Right', 'Bottom', 'Left'];
const axes = ['Vertical', 'Horizontal', 'Vertical', 'Horizontal'];
// A margin / padding property is expanded to its edges, flex to grow, shrink and basis.
for (const kind of ['margin', 'padding']) {
  for (const suffix of ['', 'Horizontal', 'Vertical', ...edges]) rules[kind + suffix].write = SPACING;
}
rules.flex.write = FLEX;
rules.fontSize.write = rules.lineHeight.write = REM;
rules.fontFamily.write = FONT_FAMILY;
rules.textAlign.write = TEXT_ALIGN;
rules.textDecorationLine.write = TEXT_DECORATION;
for (const name of ['shadowColor', 'shadowOffset', 'shadowRadius', 'shadowOpacity', 'elevation']) {
  rules[name].write = SHADOW;
}

export const ABSOLUTE_FILL_OBJECT = Object.freeze({
  position: 'absolute',
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
});

function checkStyleProperty(rule, key, value, component) {
  if (!rule)
    throw new Error(
      `Unsupported React Native style "${key}". Use a supported style property or move the rule to a className stylesheet.`,
    );
  if (rule.text && component && component !== 'Text' && component !== 'TextInput') {
    throw new Error(`Unsupported ${component} style "${key}". Apply this property to a Text child.`);
  }
  if (value != null && !rule.accepts(value)) {
    throw new Error(`Unsupported value for style "${key}". Use ${rule.guide}.`);
  }
}

export function validateStyleProperty(key, value, component) {
  if (key.startsWith('--')) customPropertyText(key, value, true);
  else checkStyleProperty(rules[key], key, value, component);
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
    if (typeof part.flex === 'number' && Number.isFinite(part.flex)) {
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
      const rule = rules[name];
      if (rule === undefined) {
        if (name.startsWith('--')) {
          const textValue = customPropertyText(name, value, checked);
          if (textValue !== undefined) result[name] = textValue;
        } else if (checked) checkStyleProperty(rule, name, value, kind.name);
        continue;
      }
      if (checked) {
        checkStyleProperty(rule, name, value, kind.name);
        if (value == null) continue;
      } else {
        if (rule.text && !text) continue;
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
          result[name] = value / 16 + 'rem';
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
    if (spacing) {
      for (const prefix of ['margin', 'padding']) {
        for (let i = 0; i < 4; i++) {
          const value = usable(flat[prefix + edges[i]]) ?? usable(flat[prefix + axes[i]]) ?? usable(flat[prefix]);
          if (value !== undefined) result[prefix + edges[i]] = value;
        }
      }
    }
    const flex = flat.flex;
    if (typeof flex === 'number' && Number.isFinite(flex)) {
      result.flexGrow = usable(flat.flexGrow) ?? Math.max(0, flex);
      result.flexShrink = usable(flat.flexShrink) ?? (flex === 0 ? 0 : 1);
      result.flexBasis = usable(flat.flexBasis) ?? (flex > 0 ? 0 : 'auto');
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
                if (rule === undefined) {
                  if (!name.startsWith('--')) continue;
                  fallback = true;
                  break;
                }
                if (rule.text && !text) continue;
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
                      ? value / 16 + 'rem'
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

  return { StyleSheet, styleKind, hostStyle, validateStyleProperty, passesThrough, flatten };
}
