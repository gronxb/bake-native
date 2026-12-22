// Pure validation for inline CSS custom property (`--*`) values, mirrored with
// `native/rust/crates/bake-css/src/lint_custom_prop.rs` so dynamic inline styles never silently
// drop or corrupt declarations that `bake-css` cannot parse at runtime.

const SAFE_AREA_ENVS = new Set([
  'safe-area-inset-top',
  'safe-area-inset-right',
  'safe-area-inset-bottom',
  'safe-area-inset-left',
]);

const WIDE_KEYWORDS = new Set(['initial', 'inherit', 'unset', 'revert', 'revert-layer']);

const FILTER_UNSUPPORTED = new Set(['sepia', 'invert', 'hue-rotate']);

const SUPPORTED_CSS_FUNCTIONS = new Set([
  'var',
  'env',
  'attr',
  'calc',
  '-webkit-calc',
  'min',
  'max',
  'clamp',
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'oklch',
  'oklab',
  'lab',
  'lch',
  'light-dark',
  'color',
  'color-mix',
  'url',
  'linear-gradient',
  'radial-gradient',
  'conic-gradient',
  'translate',
  'translatex',
  'translatey',
  'translatez',
  'translate3d',
  'scale',
  'scalex',
  'scaley',
  'scalez',
  'scale3d',
  'rotate',
  'rotatez',
  'blur',
  'brightness',
  'contrast',
  'grayscale',
  'opacity',
  'saturate',
  'drop-shadow',
  'cubic-bezier',
  'steps',
  'minmax',
  'repeat',
  'fit-content',
  'inset',
  'anchor',
  'anchor-size',
]);

const BAD_UNITS = new Set([
  'ch',
  'ex',
  'cap',
  'ic',
  'lh',
  'rlh',
  'cqw',
  'cqh',
  'cqi',
  'cqb',
  'cqmin',
  'cqmax',
  'rch',
  'rex',
  'rcap',
  'ric',
  'vb',
  'vi',
]);

const RECT_MIX_SPACES = new Set([
  'srgb',
  'srgb-linear',
  'display-p3',
  'a98-rgb',
  'prophoto-rgb',
  'rec2020',
  'lab',
  'oklab',
  'xyz',
  'xyz-d50',
  'xyz-d65',
]);
const POLAR_MIX_SPACES = new Set(['hsl', 'hwb', 'lch', 'oklch']);
const HUE_MODES = new Set(['shorter', 'longer', 'increasing', 'decreasing']);

function isIdentChar(c) {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 95;
}

function findMatchingParen(s, openIdx) {
  let depth = 0;
  let quote = 0;
  for (let i = openIdx; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (quote !== 0) {
      if (c === 92) {
        i++;
        continue;
      }
      if (c === quote) quote = 0;
      continue;
    }
    if (c === 92) {
      i++;
      continue;
    }
    if (c === 34 || c === 39) quote = c;
    else if (c === 40) depth++;
    else if (c === 41) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelCommas(s) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let quote = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (quote !== 0) {
      if (c === 92) {
        i++;
        continue;
      }
      if (c === quote) quote = 0;
      continue;
    }
    if (c === 92) {
      i++;
      continue;
    }
    if (c === 34 || c === 39) quote = c;
    else if (c === 40 || c === 91) depth++;
    else if (c === 41 || c === 93) depth--;
    else if (c === 44 && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

function isSupportedColorMix(args) {
  const parts = splitTopLevelCommas(args);
  if (parts.length !== 3) return false;
  const method = parts[0].trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (method.length < 2 || method[0] !== 'in') return false;
  const space = method[1];
  const validMethod = RECT_MIX_SPACES.has(space)
    ? method.length === 2
    : POLAR_MIX_SPACES.has(space) &&
      (method.length === 2 || (method.length === 4 && HUE_MODES.has(method[2]) && method[3] === 'hue'));
  if (!validMethod) return false;
  return parts[1].trim().length > 0 && parts[2].trim().length > 0;
}

function findBadUnit(raw) {
  const t = raw.toLowerCase();
  for (let i = 0; i < t.length;) {
    const c = t.charCodeAt(i);
    if (t.startsWith('url(', i)) {
      const close = findMatchingParen(t, i + 3);
      i = close < 0 ? t.length : close + 1;
      continue;
    }
    if (c === 34 || c === 39) {
      i++;
      while (i < t.length && t.charCodeAt(i) !== c) {
        if (t.charCodeAt(i) === 92) i++;
        i++;
      }
      i++;
      continue;
    }
    if (
      c === 35 ||
      (c >= 97 && c <= 122) ||
      c === 95 ||
      (c === 45 &&
        i + 1 < t.length &&
        ((t.charCodeAt(i + 1) >= 97 && t.charCodeAt(i + 1) <= 122) ||
          t.charCodeAt(i + 1) === 45 ||
          t.charCodeAt(i + 1) === 95))
    ) {
      while (i < t.length && (isIdentChar(t.charCodeAt(i)) || t.charCodeAt(i) === 35)) i++;
      continue;
    }
    if (
      (c >= 48 && c <= 57) ||
      (c === 46 && i + 1 < t.length && t.charCodeAt(i + 1) >= 48 && t.charCodeAt(i + 1) <= 57)
    ) {
      while (i < t.length && ((t.charCodeAt(i) >= 48 && t.charCodeAt(i) <= 57) || t.charCodeAt(i) === 46)) i++;
      if (
        i < t.length &&
        t.charCodeAt(i) === 101 &&
        i + 1 < t.length &&
        ((t.charCodeAt(i + 1) >= 48 && t.charCodeAt(i + 1) <= 57) ||
          t.charCodeAt(i + 1) === 43 ||
          t.charCodeAt(i + 1) === 45) &&
        !t.startsWith('ex', i)
      ) {
        i += 2;
        while (i < t.length && t.charCodeAt(i) >= 48 && t.charCodeAt(i) <= 57) i++;
      }
      const start = i;
      while (i < t.length && t.charCodeAt(i) >= 97 && t.charCodeAt(i) <= 122) i++;
      const unit = t.slice(start, i);
      if (BAD_UNITS.has(unit)) return unit;
      continue;
    }
    i++;
  }
  return null;
}

function checkDelimiters(s) {
  let quote = 0;
  const stack = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (quote !== 0) {
      if (c === 92) {
        i++;
        continue;
      }
      if (c === quote) quote = 0;
      continue;
    }
    if (c === 92) {
      i++;
      continue;
    }
    if (c === 34 || c === 39) quote = c;
    else if (c === 123 || c === 125) return `contains \`${s[i]}\`, which breaks inline CSS declaration parsing`;
    else if (c === 59 && stack.length === 0) return 'contains `;`, which splits inline CSS declarations';
    else if (c === 33 && stack.length === 0) return 'contains a top-level `!`';
    else if (c === 40) stack.push(41);
    else if (c === 91) stack.push(93);
    else if (c === 41 || c === 93) {
      if (stack.pop() !== c) return `contains unbalanced \`${s[i]}\``;
    }
  }
  if (quote !== 0) return 'contains an unterminated string literal';
  if (stack.length > 0) return `contains unclosed \`${stack[0] === 41 ? '(' : '['}\``;
  return null;
}

function checkFunctions(slice, allowUrl) {
  let quote = 0;
  for (let i = 0; i < slice.length; i++) {
    const c = slice.charCodeAt(i);
    if (quote !== 0) {
      if (c === 92) {
        i++;
        continue;
      }
      if (c === quote) quote = 0;
      continue;
    }
    if (c === 92) {
      i++;
      continue;
    }
    if (c === 34 || c === 39) {
      quote = c;
      continue;
    }
    if (c !== 40) continue;
    let j = i;
    while (j > 0 && isIdentChar(slice.charCodeAt(j - 1))) j--;
    const close = findMatchingParen(slice, i);
    if (close < 0) return 'contains an unclosed `(`';
    const args = slice.slice(i + 1, close);
    if (j < i) {
      const fn = slice.slice(j, i).toLowerCase();
      const err = checkOneFunction(fn, args, allowUrl);
      if (err) return err;
    } else {
      const err = checkFunctions(args, allowUrl);
      if (err) return err;
    }
    i = close;
  }
  return null;
}

// CSS Syntax §4.3.6. Quoted url() uses ordinary function tokens. In an unquoted
// URL, whitespace is only allowed at the ends or as part of a CSS escape.
function badUrl(args) {
  const body = args.replace(/^[ \t\f]+/, '');
  const unescaped = body.replace(/\\(?:[\da-fA-F]{1,6}[ \t\f]?|.)/g, 'x');
  return !/^["']/.test(body) && /["'(\x01-\x08\x0b\x0e-\x1f\x7f]|[ \t\f][^ \t\f]/.test(unescaped);
}

function checkOneFunction(fn, args, allowUrl) {
  if (fn === 'url') {
    return allowUrl ? null : '`url()` is not allowed in dynamic inline custom properties';
  }
  if (fn === 'var') {
    const parts = splitTopLevelCommas(args);
    const varName = (parts[0] ?? '').trim();
    if (!varName.startsWith('--') || varName.length <= 2 || /\s/.test(varName)) {
      return `invalid \`var(${args})\` reference`;
    }
    if (parts.length > 1) return checkFunctions(parts.slice(1).join(','), allowUrl);
    return null;
  }
  if (fn === 'env') {
    const parts = splitTopLevelCommas(args);
    const envName = (parts[0] ?? '').trim();
    if (!SAFE_AREA_ENVS.has(envName)) {
      return `unsupported \`env(${envName})\`; only safe-area-inset-* variables exist on native`;
    }
    if (parts.length > 1) return checkFunctions(parts.slice(1).join(','), allowUrl);
    return null;
  }
  if (FILTER_UNSUPPORTED.has(fn)) {
    return `\`${fn}()\` is not supported on native targets`;
  }
  if (fn === 'color-mix') {
    const lowerArgs = args.toLowerCase();
    if (!lowerArgs.includes('var(') && !isSupportedColorMix(args)) {
      return 'invalid or unsupported `color-mix()` interpolation syntax';
    }
    return checkFunctions(args, allowUrl);
  }
  if (fn === 'color') {
    const lowerArgs = args.trim().toLowerCase();
    const space = lowerArgs.split(/\s+/)[0] ?? '';
    if (space !== 'srgb' && space !== 'srgb-linear' && !lowerArgs.includes('var(')) {
      return `\`color(${space || '...'})\` is not supported on native targets; use sRGB hex, rgb(), hsl(), or oklch()`;
    }
    return checkFunctions(args, allowUrl);
  }
  if (!SUPPORTED_CSS_FUNCTIONS.has(fn)) {
    return `unsupported CSS function \`${fn}()\``;
  }
  return checkFunctions(args, allowUrl);
}

function stripCommentsAndCheckEscapes(s) {
  let out = '';
  let quote = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (quote !== 0) {
      if (c === 92) {
        if (i + 1 >= s.length) return { error: 'contains a trailing backslash' };
        out += s[i] + s[i + 1];
        i++;
        continue;
      }
      if (c === quote) quote = 0;
      out += s[i];
      continue;
    }
    if (c === 92) {
      if (i + 1 >= s.length) return { error: 'contains a trailing backslash' };
      out += s[i] + s[i + 1];
      i++;
      continue;
    }
    if (c === 34 || c === 39) {
      quote = c;
      out += s[i];
      continue;
    }
    // A comment-like sequence inside an unquoted URL is literal URL data.
    // Inspect it before replacing comments with whitespace for subset validation.
    if (c === 40 && s.slice(i - 3, i).toLowerCase() === 'url') {
      const close = findMatchingParen(s, i);
      if (close === -1) return { error: 'contains an unclosed `(`' };
      if (badUrl(s.slice(i + 1, close))) return { error: 'contains a bad URL token' };
    }
    if (c === 47 && s.charCodeAt(i + 1) === 42) {
      const end = s.indexOf('*/', i + 2);
      if (end < 0) return { error: 'contains an unclosed comment' };
      out += ' ';
      i = end + 1;
      continue;
    }
    out += s[i];
  }
  return { text: out };
}

/**
 * Validates an inline CSS custom property value against what `bake-css` can parse at runtime.
 * Returns `null` when valid, or a human-readable diagnostic reason when unreadable/unsupported.
 */
export function validateInlineCssVarValue(name, value, options = {}) {
  if (name === '--') return 'reserved property name';
  const { allowUrl = true, maxLength = Infinity } = options;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? null : 'must be a finite number';
  }
  if (typeof value !== 'string') {
    return 'must be a finite number or CSS value string';
  }
  if (value.length > maxLength) {
    return `exceeds maximum length (${maxLength})`;
  }
  if (/[\r\n]/.test(value)) {
    return 'must not contain line breaks';
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return 'must not be blank';
  }
  const stripped = stripCommentsAndCheckEscapes(trimmed);
  if (stripped.error) return stripped.error;
  const clean = stripped.text.trim();
  if (!clean) {
    return 'must not be blank';
  }
  if (WIDE_KEYWORDS.has(clean.toLowerCase())) {
    return null;
  }
  const delimErr = checkDelimiters(clean);
  if (delimErr) return delimErr;
  const fnErr = checkFunctions(clean, allowUrl);
  if (fnErr) return fnErr;
  const badUnit = findBadUnit(clean);
  if (badUnit) return `unsupported CSS unit \`${badUnit}\``;
  return null;
}

// CSSOM strips outer whitespace and comments but retains them between tokens.
// Scan forward: comments do not nest, and a string, escape or unquoted URL
// consumes its own comment-like characters. The value is already validated.
function serializedValue(value) {
  const text = String(value).trim();
  if (!text.includes('/*')) return text;
  const tokens = /\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|url\((?:\\.|[^)\\'"])*\)|\\.|[^ \t\f]/gi;
  let start;
  let end;
  for (const token of text.matchAll(tokens)) {
    if (token[0].startsWith('/*')) continue;
    start ??= token.index;
    end = token.index + token[0].length;
  }
  return text.slice(start, end);
}

// Primitive styles are snapshots. Clearing or rejecting the winning declaration
// must also remove a value inherited from an earlier style array entry.
export function customPropertyText(name, value, checked) {
  if (name !== '--' && (value == null || typeof value === 'boolean' || value === '')) return undefined;
  const reason = validateInlineCssVarValue(name, value);
  if (reason === null) return serializedValue(value);
  if (checked) throw new Error(`Style "${name}" is outside the supported subset: ${reason}.`);
  return undefined;
}

const reportedRuntimeCssVars = new Set();

function isStrictHostRuntime() {
  return (
    globalThis.__bakeStrictHost === true || (typeof process !== 'undefined' && process?.env?.BAKE_STRICT_HOST === '1')
  );
}

/**
 * Runtime guard for `encodeExtraInlineCss`: warns (once per `(name, value)`) or throws in strict
 * host mode when an inline CSS custom property value cannot be read by `bake-css`.
 * Returns `true` when safe to emit, `false` when rejected.
 */
export function checkRuntimeCssVar(name, value) {
  const reason = validateInlineCssVarValue(name, value);
  if (reason === null) return true;
  const message = `Invalid inline CSS custom property \`${name}: ${String(value)}\`: ${reason}.`;
  if (isStrictHostRuntime()) {
    throw new TypeError(message);
  }
  const key = `${name}\0${String(value)}`;
  if (!reportedRuntimeCssVars.has(key)) {
    if (reportedRuntimeCssVars.size > 512) reportedRuntimeCssVars.clear();
    reportedRuntimeCssVars.add(key);
    if (globalThis.__bakeReportWarning) {
      globalThis.__bakeReportWarning({ kind: 'warning', message, stack: '', code: 'css-value' });
    } else {
      console.warn(message);
    }
  }
  return false;
}

export { parseCssInlineString } from './signal/style-values.js';
