// Host elements `bake build` cannot read are checked when they are created: props spread onto a
// host, an element type chosen at run time, and cloneElement. The React compiler wraps those
// sites in `host`, `create`, and `clone`. The check is the build's own (native-support.json through
// markup-support.js) on the real tag and props. During the build's first-frame bake (or when
// opt-in strict host mode is enabled via `globalThis.__bakeStrictHost === true` or
// `process.env.BAKE_STRICT_HOST === '1'`), unsupported markup fails with the site and supported
// alternative. Otherwise on device, unsupported attributes from spread props are reported once
// and omitted so the rest of the element can render.
import { checkElement, validateInlineCssVarValue, valueChecked } from '@bake-native/core/host';
import { isComputedLength, isTransition } from './forwarded-style.js';

// Strict, value-validated dynamic inline style allowlist: ONLY CSS properties and values that
// `bake-core` actually implements across all 5 platforms are permitted through spread/cloneElement.
// Any property or value outside this table fails closed immediately.
const CSS_LENGTH = /^(?:0|-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|%|rem|em|vw|vh))$/;
const CSS_NONNEG_LENGTH = /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|%|rem|em|vw|vh))$/;
const CSS_LENGTH_NO_PCT = /^(?:0|-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|vw|vh))$/;
const CSS_NONNEG_LENGTH_NO_PCT = /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|vw|vh))$/;
const CSS_NONNEG_NUMBER = /^(?:\+?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?|-0(?:\.0+)?)$/i;
const CSS_RATIO = /^(?:\d+(?:\.\d+)?)(?:\s*\/\s*\d+(?:\.\d+)?)?$/;
const TRANSFORM_FN = String.raw`(?:(?:translate|scale)(?:[xyz]|3d)?|rotatez?)\([^()]*\)`;
const CSS_TRANSFORM = new RegExp(String.raw`^\s*(?:none|${TRANSFORM_FN}(?:\s*${TRANSFORM_FN})*)\s*$`, 'i');
const CSS_COLOR =
  /^(?:transparent|currentcolor|inherit|#[0-9a-f]{3,8}|(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\([^()]*(?:\([^()]*\)[^()]*)*\)|var\(--[a-zA-Z0-9_-]+(?:\s*,\s*[^)]+)?\)|[a-z]{3,20})$/i;
const CSS_VAR_MAX_LEN = 256;

const isLength = (v) =>
  (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && CSS_LENGTH.test(v)) || isComputedLength(v);
const isNonNegLength = (v) =>
  (typeof v === 'number' && Number.isFinite(v) && v >= 0) ||
  (typeof v === 'string' && CSS_NONNEG_LENGTH.test(v)) ||
  isComputedLength(v, true);
const isLengthNoPct = (v) =>
  (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && CSS_LENGTH_NO_PCT.test(v));
const isNonNegLengthNoPct = (v) =>
  (typeof v === 'number' && Number.isFinite(v) && v >= 0) ||
  (typeof v === 'string' && CSS_NONNEG_LENGTH_NO_PCT.test(v));
const isLengthOrAuto = (v) => v === 'auto' || isLength(v);
const isNonNegLengthOrAuto = (v) => v === 'auto' || isNonNegLength(v);

function splitCssTopLevelSpaces(s) {
  const parts = [];
  let start = -1;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 40) {
      if (start < 0) start = i;
      depth++;
    } else if (c === 41) {
      if (depth === 0) return null;
      depth--;
    } else if (c <= 32 && depth === 0) {
      if (start >= 0) {
        parts.push(s.slice(start, i));
        start = -1;
      }
    } else if (start < 0) {
      start = i;
    }
  }
  if (depth !== 0) return null;
  if (start >= 0) parts.push(s.slice(start));
  return parts;
}

const isMulti = (max, pred) => (v) => {
  if (pred(v)) return true;
  if (typeof v !== 'string') return false;
  const parts = splitCssTopLevelSpaces(v.trim());
  return parts !== null && parts.length >= 1 && parts.length <= max && parts.every(pred);
};
const isOneToTwo = (pred) => isMulti(2, pred);
const isOneToFour = (pred) => isMulti(4, pred);

const UNSUPPORTED_BORDER_STYLES = new Set(['dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset']);
const VERTICAL_ALIGN_KEYWORDS = new Set([
  'baseline',
  'sub',
  'super',
  'text-top',
  'text-bottom',
  'middle',
  'top',
  'bottom',
]);
const NON_COLOR_BORDER_KEYWORDS = new Set([
  'none',
  'hidden',
  'solid',
  'thin',
  'medium',
  'thick',
  ...UNSUPPORTED_BORDER_STYLES,
]);
const isBorderWidth = (v) => isNonNegLengthNoPct(v) || v === 'thin' || v === 'medium' || v === 'thick';
const isBorderStyle = (v) => v === 'none' || v === 'hidden' || v === 'solid';
const isBorderColor = (v) => {
  if (typeof v !== 'string') return false;
  const trimmed = v.trim();
  if (NON_COLOR_BORDER_KEYWORDS.has(trimmed.toLowerCase())) {
    return false;
  }
  return CSS_COLOR.test(trimmed);
};
const isBorderShorthand = (v) => {
  if (v === 0) return true;
  if (typeof v !== 'string') return false;
  const parts = splitCssTopLevelSpaces(v.trim());
  if (!parts || parts.length === 0 || parts.length > 3) return false;
  let hasWidth = false;
  let hasStyle = false;
  let hasColor = false;
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (UNSUPPORTED_BORDER_STYLES.has(lower)) return false;
    if (!hasStyle && isBorderStyle(lower)) {
      hasStyle = true;
    } else if (!hasWidth && isBorderWidth(lower)) {
      hasWidth = true;
    } else if (!hasColor && isBorderColor(part)) {
      hasColor = true;
    } else {
      return false;
    }
  }
  return true;
};

const INLINE_STYLE_RULES = {
  flex: (v) => typeof v === 'number' && Number.isFinite(Math.fround(v)) && v >= 0,
  border: (v) => v === 0 || v === '0' || v === 'none',
  appearance: (v, tag) => v === 'auto' || (v === 'none' && tag !== 'select'),
  touchAction: (v) => v === 'none' || v === 'auto',
  transition: isTransition,
  direction: (v) => v === 'ltr' || v === 'rtl',
  pointerEvents: (v) => v === 'auto' || v === 'none',
  position: (v) => v === 'static' || v === 'relative' || v === 'absolute' || v === 'fixed' || v === 'sticky',
  top: isLengthOrAuto,
  right: isLengthOrAuto,
  bottom: isLengthOrAuto,
  left: isLengthOrAuto,
  inset: isOneToFour(isLengthOrAuto),
  insetInline: isOneToTwo(isLengthOrAuto),
  insetInlineStart: isLengthOrAuto,
  insetInlineEnd: isLengthOrAuto,
  insetBlock: isOneToTwo(isLengthOrAuto),
  insetBlockStart: isLengthOrAuto,
  insetBlockEnd: isLengthOrAuto,
  // Radix ScrollArea's content (radix/scroll-area.js): as wide as what it holds, at least the
  // viewport (the published `display: table` shrink-to-fit width).
  width: (v) => v === 'fit-content' || isNonNegLengthOrAuto(v),
  height: isNonNegLengthOrAuto,
  minWidth: isNonNegLengthOrAuto,
  maxWidth: (v) => v === 'none' || isNonNegLength(v),
  minHeight: isNonNegLengthOrAuto,
  maxHeight: (v) => v === 'none' || isNonNegLength(v),
  inlineSize: (v) => v === 'fit-content' || v === 'min-content' || v === 'max-content' || isNonNegLengthOrAuto(v),
  blockSize: (v) => v === 'fit-content' || v === 'min-content' || v === 'max-content' || isNonNegLengthOrAuto(v),
  minInlineSize: (v) => v === 'min-content' || v === 'max-content' || isNonNegLengthOrAuto(v),
  maxInlineSize: (v) => v === 'none' || v === 'min-content' || v === 'max-content' || isNonNegLength(v),
  minBlockSize: isNonNegLengthOrAuto,
  maxBlockSize: (v) => v === 'none' || isNonNegLength(v),
  padding: isOneToFour(isNonNegLength),
  paddingTop: isNonNegLength,
  paddingRight: isNonNegLength,
  paddingBottom: isNonNegLength,
  paddingLeft: isNonNegLength,
  paddingInline: isOneToTwo(isNonNegLength),
  paddingInlineStart: isNonNegLength,
  paddingInlineEnd: isNonNegLength,
  paddingBlock: isOneToTwo(isNonNegLength),
  paddingBlockStart: isNonNegLength,
  paddingBlockEnd: isNonNegLength,
  margin: isOneToFour(isLengthOrAuto),
  marginTop: isLengthOrAuto,
  marginRight: isLengthOrAuto,
  marginBottom: isLengthOrAuto,
  marginLeft: isLengthOrAuto,
  marginInline: isOneToTwo(isLengthOrAuto),
  marginInlineStart: isLengthOrAuto,
  marginInlineEnd: isLengthOrAuto,
  marginBlock: isOneToTwo(isLengthOrAuto),
  marginBlockStart: isLengthOrAuto,
  marginBlockEnd: isLengthOrAuto,
  borderInline: isBorderShorthand,
  borderInlineStart: isBorderShorthand,
  borderInlineEnd: isBorderShorthand,
  borderInlineWidth: isOneToTwo(isBorderWidth),
  borderInlineStyle: isOneToTwo(isBorderStyle),
  borderInlineColor: isOneToTwo(isBorderColor),
  borderInlineStartWidth: isBorderWidth,
  borderInlineStartStyle: isBorderStyle,
  borderInlineStartColor: isBorderColor,
  borderInlineEndWidth: isBorderWidth,
  borderInlineEndStyle: isBorderStyle,
  borderInlineEndColor: isBorderColor,
  borderBlock: isBorderShorthand,
  borderBlockStart: isBorderShorthand,
  borderBlockEnd: isBorderShorthand,
  borderBlockWidth: isOneToTwo(isBorderWidth),
  borderBlockStyle: isOneToTwo(isBorderStyle),
  borderBlockColor: isOneToTwo(isBorderColor),
  borderBlockStartWidth: isBorderWidth,
  borderBlockStartStyle: isBorderStyle,
  borderBlockStartColor: isBorderColor,
  borderBlockEndWidth: isBorderWidth,
  borderBlockEndStyle: isBorderStyle,
  borderBlockEndColor: isBorderColor,
  borderStartStartRadius: isNonNegLength,
  borderStartEndRadius: isNonNegLength,
  borderEndStartRadius: isNonNegLength,
  borderEndEndRadius: isNonNegLength,
  scrollMarginInline: isOneToTwo(isLengthNoPct),
  scrollMarginInlineStart: isLengthNoPct,
  scrollMarginInlineEnd: isLengthNoPct,
  scrollMarginBlock: isOneToTwo(isLengthNoPct),
  scrollMarginBlockStart: isLengthNoPct,
  scrollMarginBlockEnd: isLengthNoPct,
  scrollPaddingInline: isOneToTwo(isNonNegLengthOrAuto),
  scrollPaddingInlineStart: isNonNegLengthOrAuto,
  scrollPaddingInlineEnd: isNonNegLengthOrAuto,
  scrollPaddingBlock: isOneToTwo(isNonNegLengthOrAuto),
  scrollPaddingBlockStart: isNonNegLengthOrAuto,
  scrollPaddingBlockEnd: isNonNegLengthOrAuto,
  gap: isNonNegLength,
  rowGap: isNonNegLength,
  columnGap: isNonNegLength,
  aspectRatio: (v) =>
    (typeof v === 'number' && Number.isFinite(v) && v > 0) || (typeof v === 'string' && CSS_RATIO.test(v.trim())),
  transform: (v) => typeof v === 'string' && CSS_TRANSFORM.test(v),
  opacity: (v) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) && n >= 0 && n <= 1;
  },
  zIndex: (v) => v === 'auto' || Number.isSafeInteger(v) || (typeof v === 'string' && /^-?\d+$/.test(v)),
  lineHeight: (v) => {
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0;
    if (typeof v !== 'string') return false;
    const s = v.trim().toLowerCase();
    return s === 'normal' || (CSS_NONNEG_NUMBER.test(s) && Number.isFinite(Number(s))) || CSS_NONNEG_LENGTH.test(s);
  },
  verticalAlign: (v) => isLength(v) || (typeof v === 'string' && VERTICAL_ALIGN_KEYWORDS.has(v.trim().toLowerCase())),
  color: (v) => typeof v === 'string' && CSS_COLOR.test(v.trim()),
  backgroundColor: (v) => typeof v === 'string' && CSS_COLOR.test(v.trim()),
  borderColor: (v) => typeof v === 'string' && CSS_COLOR.test(v.trim()),
  // Radix Menu's content (radix/menu.js): its focus is shown by its items, not an outline.
  outline: (v) => v === 'none',
  // Radix Select's content, viewport and scroll buttons (radix/select.js): a flex column whose
  // viewport scrolls vertically, and its closed list (mounted, not shown).
  display: (v) => v === 'flex' || v === 'none',
  flexDirection: (v) => v === 'column',
  boxSizing: (v) => v === 'border-box',
  flexGrow: (v) => v === 1,
  flexBasis: (v) => v === '0%',
  flexShrink: (v) => v === 0 || v === 1,
  overflowX: (v) => v === 'hidden' || v === 'scroll',
  overflowY: (v) => v === 'auto' || v === 'hidden' || v === 'scroll',
  // Radix Collapsible's content open at mount (radix/collapsible.js): no animation on mount, as
  // the published content writes on its element.
  animationName: (v) => v === 'none',
  transitionDuration: (v) => v === '0s',
  // CSS anchor positioning: a Popper anchor's name (radix/popper.js).
  anchorName: (v) => typeof v === 'string' && /^--[A-Za-z0-9_-]+$/.test(v),
};

// Sites that passed, by tag, prop names and the values the support table reads.
const passed = new Set();
const reported = new Set();

function isStrictHostMode() {
  return (
    globalThis.__bakeStrictHost === true || (typeof process !== 'undefined' && process?.env?.BAKE_STRICT_HOST === '1')
  );
}

// `bakeHostErrors` is what `bake build` reports when the site is on the first screen: the rule,
// the place and the message, as for an element it reads itself.
function fail(at, message, issues = [{ id: 'react-host-props', message }]) {
  const error = new TypeError(`${at}: ${message}`);
  error.bakeHostErrors = issues.map((issue) => ({ at, id: issue.id, message: issue.message }));
  throw error;
}

function checkStyle(at, tag, style) {
  if (typeof style !== 'object' || Array.isArray(style)) fail(at, `Pass an object for style on <${tag}>.`);
  for (const name of Object.keys(style)) {
    const value = style[name];
    if (value == null) continue;
    if (name.startsWith('--')) {
      const reason = validateInlineCssVarValue(name, value, { allowUrl: false, maxLength: CSS_VAR_MAX_LEN });
      if (reason === null) continue;
      fail(
        at,
        `the inline style \`${name}: ${value}\` reaches <${tag}> through props bake build cannot read, and ${reason}.`,
      );
    }
    const rule = Object.hasOwn(INLINE_STYLE_RULES, name) && INLINE_STYLE_RULES[name];
    if (rule && rule(value, tag)) continue;
    fail(
      at,
      `the inline style \`${name}: ${value}\` reaches <${tag}> through props bake build cannot read, and is not in the supported dynamic inline style allowlist. Instead: a class, or write a supported style on the element itself.`,
    );
  }
}

/** A style expression whose object is known only when the host is rendered. */
export function style(at, tag, value) {
  if (value != null) checkStyle(at, tag, value);
  return value;
}

function check(at, target, tag, props, dropAttributes = false) {
  const attributes = [],
    handlers = [];
  let signature = `${at}\n${tag}`;
  if (props != null)
    for (const key of Object.keys(props)) {
      const value = props[key];
      if (value === undefined || key === 'children' || key === 'key' || key === 'ref') continue;
      if (key === 'style') {
        if (value !== null) checkStyle(at, tag, value);
      } else if (/^on[A-Z]/.test(key)) {
        if (value === null) continue;
        if (typeof value !== 'function') fail(at, `Pass a function for ${key} on <${tag}>.`);
        handlers.push(key);
        signature += `\n${key}`;
      } else {
        if (key.startsWith('data-bake-'))
          fail(
            at,
            `<${tag}> uses the reserved native view attribute ${key}. Instead: declare the view in native/views, run bake native view gen, and render its generated component.`,
          );
        if (key === 'src' && value !== null)
          fail(
            at,
            `\`src\` reaches <${tag}> through props bake build cannot read. Instead: write src on the element itself.`,
          );
        if (typeof value === 'function' || typeof value === 'symbol')
          fail(at, `Pass a serializable value for ${key} on <${tag}>.`);
        attributes.push([key, value]);
        signature += typeof value === 'string' && valueChecked(tag, key) ? `\n${key}=${value}` : `\n${key}`;
      }
    }
  if (passed.has(signature)) return props;
  const issues = checkElement(tag, attributes, handlers, target);
  if (issues.length) {
    const baking = globalThis.__bakeBaking === true || globalThis.__bakeBakePreview === true;
    const strict = baking || isStrictHostMode();
    const fatal = dropAttributes && !strict ? issues.filter((issue) => !issue.id.startsWith('attribute-')) : issues;
    if (fatal.length) fail(at, fatal.map((issue) => issue.message).join(' '), fatal);
    const filtered = { ...props };
    for (const issue of issues) {
      delete filtered[issue.subject];
      const key = JSON.stringify([at, tag, issue.subject]);
      if (reported.has(key)) continue;
      reported.add(key);
      const message = `${at}: ${issue.message}`;
      if (globalThis.__bakeReportWarning) {
        globalThis.__bakeReportWarning({ kind: 'warning', message, stack: '', code: issue.id });
      } else {
        console.warn(message);
      }
    }
    return filtered;
  }
  passed.add(signature);
  return props;
}

/** `props` on their way to an element of `type`: checked when `type` is a host tag. */
export function host(at, target, type, props) {
  return typeof type === 'string' ? check(at, target, type, props, true) : props;
}

/** createElement / jsx: evaluates `type` once and checks host tags and props. */
export function create(at, target, createElement, type, props, ...rest) {
  if (arguments.length <= 3) return createElement();
  if (arguments.length === 4) {
    if (typeof type === 'string') check(at, target, type, undefined, true);
    return createElement(type);
  }
  return createElement(type, host(at, target, type, props), ...rest);
}

/** cloneElement: the added props are checked against the cloned host. */
export function clone(at, target, cloneElement, element, props, ...children) {
  if (typeof element?.type === 'string') check(at, target, element.type, props);
  return cloneElement(element, props, ...children);
}

/** Optional createElement / jsx: preserves optional-chain short-circuiting. */
export function wrapCreate(at, target, fn) {
  return typeof fn === 'function' ? (...args) => create(at, target, fn, ...args) : fn;
}

/** Optional cloneElement: preserves optional-chain short-circuiting. */
export function wrapClone(at, target, fn) {
  return typeof fn === 'function' ? (...args) => clone(at, target, fn, ...args) : fn;
}
