// The check of one style declaration at run time: in a development bundle and while the build renders the
// first screen. The build checks what it reads in the source with the same tables and the same CSS engine.

import { RN_ONLY_NON_CSS_KEYS, UNITLESS_EXTRA_CSS_PROPS, styleKey, toCssPropName } from './extra-css.js';
import {
  DIRECT_KEY_KIND,
  DIRECT_KIND_DIM,
  INLINE_SHORTHAND_KEYS,
  STYLE_KEY,
  formatValueForDiagnostic,
  validateInlineStyleEntry,
} from './inline-style-contract.js';
import { COLOR_KEYS } from './style-color.js';

/** React Native values that the engine draws and CSS does not have. */
const isReactNativeValue = (k, value) =>
  (k === 'textAlign' && value === 'auto') ||
  (k === 'pointerEvents' && (value === 'box-none' || value === 'box-only')) ||
  (k === 'objectFit' && value === 'stretch') ||
  (k === 'flex' && value === -1);

/** The first side stands for both: the two always have the same value. */
const AXIS_CSS_PROPS = {
  paddingHorizontal: 'padding-left',
  paddingVertical: 'padding-top',
  marginHorizontal: 'margin-left',
  marginVertical: 'margin-top',
};

/** The declaration for the CSS checker, or '' when the encoder tables already decide the value. */
function checkedDeclaration(k, value) {
  if (k.startsWith('--') || RN_ONLY_NON_CSS_KEYS.has(k) || isReactNativeValue(k, value)) return '';
  const prop = AXIS_CSS_PROPS[k] ?? toCssPropName(k);
  if (typeof value === 'string') return `${prop}: ${value.trim()}`;
  // A color as a number (0xAARRGGBB) has no CSS text. Every length and factor takes a whole
  // number from zero up, and those are the numbers of nearly every commit.
  if (typeof value !== 'number' || COLOR_KEYS.has(k) || k === 'background') return '';
  if (value >= 0 && Number.isInteger(value) && (k in STYLE_KEY || INLINE_SHORTHAND_KEYS.has(k))) return '';
  return `${prop}: ${value}${value === 0 || UNITLESS_EXTRA_CSS_PROPS.has(prop) ? '' : 'px'}`;
}

/** A whole number from zero up in a length or factor, which are the numbers of nearly every commit. */
const isPlainLength = (key, value) =>
  typeof value === 'number' &&
  value >= 0 &&
  Number.isInteger(value) &&
  DIRECT_KEY_KIND[STYLE_KEY[key]] === DIRECT_KIND_DIM &&
  !RN_ONLY_NON_CSS_KEYS.has(key);

// The declarations that passed: a style is checked again in every commit.
let passed = new Set();
let passedBy;

/**
 * What is wrong with a declaration on the native targets, or null. The encoder tables decide names and
 * kinds of values, the CSS engine of the host `bn` decides the rest, as the build does.
 */
export function inlineStyleError(bn, rawKey, value) {
  if (value === undefined || value === null) return null;
  if (isPlainLength(rawKey, value)) return null;
  if (passedBy !== bn || passed.size > 1000) {
    passed = new Set();
    passedBy = bn;
  }
  // `'1.5'` and 1.5 are different values.
  const text = typeof value === 'object' ? '' : `${rawKey}${typeof value === 'string' ? ':' : '='}${String(value)}`;
  if (passed.has(text)) return null;
  const err = validateInlineStyleEntry(rawKey, value);
  if (err !== null) return err.message;
  if (typeof bn?.lintInlineStyle !== 'function') return null;
  const css = checkedDeclaration(styleKey(rawKey), value);
  if (css === '') return null;
  const message = bn.lintInlineStyle(css);
  if (message) return `Invalid inline style \`${rawKey}: ${formatValueForDiagnostic(value)}\`: ${message}`;
  if (text !== '') passed.add(text);
  return null;
}

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;

/**
 * Throws for a declaration the native targets do not support. A release bundle has no check of its own:
 * the build renders its first screen with a host that brings one (mock-host.js).
 */
export function checkInlineStyle(rawKey, value) {
  const bn = globalThis.__bn;
  const message = IS_DEV ? inlineStyleError(bn, rawKey, value) : bn?.inlineStyleError?.(rawKey, value);
  if (message) throw new Error(message);
}
