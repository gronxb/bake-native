/**
 * Extraction of inline CSS declarations that bypass direct numeric `(value, unit)` style keys
 * and flow through `bn.attr(h, 'style', cssText)` into `bake-css` (CSS functions, custom
 * properties, masks, animations/transitions, fonts, and `-webkit-line-clamp` box idioms).
 */

import { checkRuntimeCssVar, parseCssInlineString } from '../css-var-validation.js';
import { BAKE_CSS_SUPPORTED_PROPS } from './bake-css-props.js';
import {
  isDelegatedByLogicalMask,
  isLogicalStyleKey,
  logicalFamilyMask,
  serializeDelegatedStyleDecl,
} from './logical-props.js';

export const CSS_FN_RE =
  /(?:^|[\s,/(+\-*])(?:env|var|calc|max|min|clamp|anchor|anchor-size|color-mix|light-dark|fit-content|minmax|repeat|linear-gradient|radial-gradient|conic-gradient|repeating-linear-gradient|repeating-radial-gradient|url)\s*\(|!\s*important\s*$/i;

export const EXTRA_CSS_KEYS = /* @__PURE__ */ new Set([
  'accentColor',
  'backgroundImage',
  'backgroundSize',
  'backgroundPosition',
  'backgroundRepeat',
  'boxShadow',
  'isolation',
  'mask',
  'maskImage',
  'maskSize',
  'maskPosition',
  'maskRepeat',
  'maskMode',
  'WebkitMask',
  'WebkitMaskImage',
  'WebkitMaskSize',
  'WebkitMaskPosition',
  'WebkitMaskRepeat',
  'WebkitMaskMode',
  'webkitMask',
  'webkitMaskImage',
  'webkitMaskSize',
  'webkitMaskPosition',
  'webkitMaskRepeat',
  'webkitMaskMode',
  'fontFamily',
  'fontSynthesis',
  'fontVariantNumeric',
  'objectPosition',
  'touchAction',
  'verticalAlign',
  'transition',
  'transitionProperty',
  'transitionDuration',
  'transitionTimingFunction',
  'transitionDelay',
  'animation',
  'animationName',
  'animationDuration',
  'animationTimingFunction',
  'animationDelay',
  'animationIterationCount',
  'animationDirection',
  'animationFillMode',
  'animationPlayState',
  'anchorName',
  'positionAnchor',
  'positionTryFallbacks',
  'positionArea',
  'WebkitLineClamp',
  'WebkitBoxOrient',
  'webkitLineClamp',
  'webkitBoxOrient',
]);

export function styleKey(key) {
  if (!key.includes('-') || key.startsWith('--')) return key;
  return key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

export function toCssPropName(k) {
  if (k.startsWith('--')) return k;
  const hyphenated = k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
  return hyphenated.startsWith('webkit-') ? '-' + hyphenated : hyphenated;
}

export function isExtraDisplayValue(v) {
  if (typeof v !== 'string') return false;
  const lower = v.trim().toLowerCase();
  return lower === '-webkit-box' || lower === '-webkit-inline-box';
}

const RN_AXIS_SHORTHANDS = /* @__PURE__ */ new Set([
  'paddingHorizontal',
  'paddingVertical',
  'marginHorizontal',
  'marginVertical',
]);

export function isCssFunctionTarget(k) {
  return RN_AXIS_SHORTHANDS.has(k) || EXTRA_CSS_KEYS.has(k) || BAKE_CSS_SUPPORTED_PROPS.has(toCssPropName(k));
}

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;

export function hasExtraInlineCssProp(k, v) {
  if (v === undefined || v === null || v === '') return false;
  if (k === 'background') return typeof v === 'string';
  if (k === 'display') return isExtraDisplayValue(v);
  if (k === 'transform') return true;
  if (k.startsWith('--') || EXTRA_CSS_KEYS.has(k) || isLogicalStyleKey(k)) return true;
  return typeof v === 'string' && CSS_FN_RE.test(v) && (IS_DEV ? isCssFunctionTarget(k) : true);
}

const frozenExtraCssCache = new WeakMap();

/**
 * Extract inline CSS declarations that cannot be represented as a single numeric `(value, unit)`
 * style entry. Returns a semicolon-terminated CSS declaration string suitable for
 * `bn.attr(h, 'style', cssText)`, or `''` when all properties are handled by direct numeric styles.
 */
export function encodeExtraInlineCssWithDeps(style, deps) {
  if (!style) return '';
  if (typeof style === 'object' && !Array.isArray(style)) {
    const cached = frozenExtraCssCache.get(style);
    if (cached !== undefined) return cached;
    const overlay = deps.getStyleOverlay(style);
    if (overlay) {
      const baseExtra = encodeExtraInlineCssWithDeps(overlay.base, deps);
      if (!baseExtra && !hasExtraInlineCssProp(styleKey(overlay.key), overlay.val)) {
        if (Object.isFrozen(style)) frozenExtraCssCache.set(style, '');
        return '';
      }
    }
  }
  const isFrozenObj = typeof style === 'object' && !Array.isArray(style) && Object.isFrozen(style);
  let flat;
  if (typeof style === 'string') {
    flat = parseCssInlineString(style);
  } else if (Array.isArray(style)) {
    flat = deps.flattenStyle(style, {});
  } else if (typeof style === 'object') {
    flat = style;
  } else {
    return '';
  }

  let extraCss = '';
  const logicalMask = logicalFamilyMask(flat);
  const keys = Object.keys(flat);
  for (let i = 0; i < keys.length; i++) {
    const k = styleKey(keys[i]);
    const v = flat[keys[i]];
    if (v === undefined || v === null || v === '') continue;
    if (logicalMask !== 0 && isDelegatedByLogicalMask(k, logicalMask)) {
      extraCss += serializeDelegatedStyleDecl(k, v, toCssPropName);
      continue;
    }
    if (k === 'background') {
      if (typeof v === 'string') {
        const lower = v.trim().toLowerCase();
        if (
          !lower.includes('gradient') &&
          !lower.includes('url(') &&
          !CSS_FN_RE.test(lower) &&
          (lower === 'currentcolor' || deps.tryParseColor(v) !== null)
        ) {
          continue; // Solid color or currentColor already encoded into STYLE_KEY.backgroundColor
        }
        extraCss += `background:${v};`;
      }
      continue;
    }
    if (k === 'display' && isExtraDisplayValue(v)) {
      extraCss += `display:${v};`;
      continue;
    }
    if (k === 'transform') {
      if (typeof v === 'string' && CSS_FN_RE.test(v)) {
        extraCss += `transform:${v};`;
      } else if (deps.encodeTransformFallbackCss) {
        const fallback = deps.encodeTransformFallbackCss(v);
        if (fallback) extraCss += `transform:${fallback};`;
      }
      continue;
    }
    if (k.startsWith('--') || EXTRA_CSS_KEYS.has(k)) {
      if (k === 'verticalAlign') {
        if (typeof v === 'number') {
          if (Number.isFinite(v)) extraCss += `vertical-align:${v === 0 ? '0' : `${v}px`};`;
        } else if (typeof v === 'string') {
          const trimmed = v.trim();
          if (trimmed) extraCss += `vertical-align:${trimmed};`;
        }
      } else if (!k.startsWith('--') || checkRuntimeCssVar(k, v)) {
        extraCss += `${toCssPropName(k)}:${v};`;
      }
      continue;
    }
    if (typeof v === 'string' && CSS_FN_RE.test(v) && (IS_DEV ? isCssFunctionTarget(k) : true)) {
      if (k === 'paddingHorizontal') {
        extraCss += `padding-left:${v};padding-right:${v};`;
      } else if (k === 'paddingVertical') {
        extraCss += `padding-top:${v};padding-bottom:${v};`;
      } else if (k === 'marginHorizontal') {
        extraCss += `margin-left:${v};margin-right:${v};`;
      } else if (k === 'marginVertical') {
        extraCss += `margin-top:${v};margin-bottom:${v};`;
      } else {
        extraCss += `${toCssPropName(k)}:${v};`;
      }
    }
  }
  if (isFrozenObj) frozenExtraCssCache.set(style, extraCss);
  return extraCss;
}
