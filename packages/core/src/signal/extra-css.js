/**
 * Extraction of inline CSS declarations that bypass direct numeric `(value, unit)` style keys
 * and flow through `bn.attr(h, 'style', cssText)` into `bake-css` (shorthands like `border`,
 * `outline`, `gridTemplate*`, `filter`, `backdropFilter`, `transformOrigin`, CSS functions,
 * multi-value shorthands like `gap: '8px 16px'`, CSS Color 4, custom properties, animations,
 * transitions, logical properties, ordered/repeated transform lists, and sibling declarations
 * within any shorthand/longhand family that shares a cascade slot with an `extraCss` entry).
 */

import { encoderOrder } from '../style-order.js';
import { checkRuntimeCssVar, parseCssInlineString } from '../css-var-validation.js';
import { BAKE_CSS_SUPPORTED_PROPS } from './bake-css-props.js';
import {
  isDelegatedByLogicalMask,
  isLogicalStyleKey,
  logicalFamilyMask,
  serializeDelegatedStyleDecl,
} from './logical-props.js';
import { familyMemberBit, familyTriggerBit, serializeFamilyStyleDecl } from './style-families.js';

export const CSS_FN_RE =
  /(?:^|[\s,/(+\-*])(?:env|var|calc|max|min|clamp|anchor|anchor-size|oklch|oklab|lab|lch|hwb|color|color-mix|light-dark|fit-content|minmax|repeat|linear-gradient|radial-gradient|conic-gradient|repeating-linear-gradient|repeating-radial-gradient|url)\s*\(|!\s*important\s*$/i;

// Legacy extra-CSS keys kept for backwards compatibility alongside every `bake-css`-supported property.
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

// RN / Signal-only keys that are not valid CSS properties in `bake-css` and must never be serialized to `style`.
export const RN_ONLY_NON_CSS_KEYS = /* @__PURE__ */ new Set([
  'shadowColor',
  'shadowOffset',
  'shadowOffsetX',
  'shadowOffsetY',
  'shadowRadius',
  'shadowOpacity',
  'elevation',
  'borderCurve',
  'resizeMode',
  'numberOfLines',
  'lineColor',
  'listItemCount',
  'listItemHeight',
  'listHorizontal',
  'listFlags',
  'filterBlur',
  'backdropBlur',
  'translateX',
  'translateY',
  'scaleX',
  'scaleY',
  'skewX',
  'skewY',
  'transformOriginX',
  'transformOriginY',
  'gridColumns',
  'gridRows',
]);

// SVG presentation properties serialized into SVG XML by `svg.js` unless carrying a CSS function (`var(...)`).
const SVG_PRESENTATION_KEYS = /* @__PURE__ */ new Set([
  'fill',
  'fillOpacity',
  'stroke',
  'strokeOpacity',
  'strokeWidth',
]);

// Mirrors `bake-css/src/inline.rs::UNITLESS` for numeric values routed through inline CSS text.
const UNITLESS_EXTRA_CSS_PROPS = /* @__PURE__ */ new Set([
  'animation-iteration-count',
  'aspect-ratio',
  'flex',
  'flex-grow',
  'flex-shrink',
  'font-weight',
  'grid-area',
  'grid-column',
  'grid-column-end',
  'grid-column-start',
  'grid-row',
  'grid-row-end',
  'grid-row-start',
  'line-clamp',
  '-webkit-line-clamp',
  'line-height',
  'opacity',
  'order',
  'scale',
  'tab-size',
  'z-index',
  'fill-opacity',
  'stroke-opacity',
  'stroke-width',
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
  return lower === '-webkit-box' || lower === '-webkit-inline-box' || lower === 'inline-grid';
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

export function isExtraCssTargetProp(k) {
  return EXTRA_CSS_KEYS.has(k) || BAKE_CSS_SUPPORTED_PROPS.has(toCssPropName(k));
}

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;

export function hasExtraInlineCssProp(k, v) {
  if (v === undefined || v === null || v === '') return false;
  if (k === 'background') return typeof v === 'string';
  if (k === 'display') return isExtraDisplayValue(v);
  if (k === 'transform') return true;
  if (k.startsWith('--') || EXTRA_CSS_KEYS.has(k) || isLogicalStyleKey(k)) return true;
  if (RN_ONLY_NON_CSS_KEYS.has(k)) return false;
  if (typeof v === 'string' && CSS_FN_RE.test(v)) return IS_DEV ? isCssFunctionTarget(k) : true;
  return false;
}

function formatExtraDecl(cssProp, v) {
  if (typeof v === 'string') {
    const trimmed = v.trim();
    return trimmed ? `${cssProp}:${trimmed};` : '';
  }
  if (typeof v === 'number' && Number.isFinite(v)) {
    return `${cssProp}:${v === 0 || UNITLESS_EXTRA_CSS_PROPS.has(cssProp) ? v : `${v}px`};`;
  }
  return '';
}

function hasBgLonghand(obj) {
  return (
    obj.backgroundImage != null ||
    obj.backgroundPosition != null ||
    obj.backgroundSize != null ||
    obj.backgroundRepeat != null ||
    obj.backgroundClip != null ||
    obj['background-image'] != null ||
    obj['background-position'] != null ||
    obj['background-size'] != null ||
    obj['background-repeat'] != null ||
    obj['background-clip'] != null
  );
}

function isDirectStyleKeyHit(k, v, deps) {
  const keyId = deps.styleKeyMap[k];
  if (keyId !== undefined) {
    const kind = deps.directKeyKind[keyId];
    if (kind !== 0) {
      if (typeof v !== 'string') return true;
      if (kind === 3) {
        const tbl = deps.enumById[keyId];
        return (tbl[v] ?? tbl[v.toLowerCase()]) !== undefined;
      }
      if (kind === 2) {
        return v.toLowerCase() === 'currentcolor' || deps.tryParseColor(v) !== null;
      }
      return deps.parseDim(v) !== null;
    }
  }
  return false;
}

function computeExtraFamilyMask(flat, keys, deps) {
  let mask = 0;
  for (let i = 0; i < keys.length; i++) {
    const k = styleKey(keys[i]);
    const v = flat[keys[i]];
    if (v === undefined || v === null || v === '') continue;
    if (k.startsWith('--')) continue;
    const bit = familyTriggerBit(k);
    if (bit === 0 || (mask & bit) !== 0) continue;
    if (k === 'background') {
      if (typeof v === 'string') {
        const lower = v.trim().toLowerCase();
        if (
          hasBgLonghand(flat) ||
          lower.includes('gradient') ||
          lower.includes('url(') ||
          CSS_FN_RE.test(lower) ||
          (lower !== 'currentcolor' && deps.tryParseColor(v) === null)
        ) {
          mask |= bit;
        }
      }
      continue;
    }
    if (k === 'transform') {
      if (
        (typeof v === 'string' && CSS_FN_RE.test(v)) ||
        (deps.encodeTransformFallbackCss && deps.encodeTransformFallbackCss(v) !== '')
      ) {
        mask |= bit;
      }
      continue;
    }
    if (isDirectStyleKeyHit(k, v, deps)) continue;
    if (RN_ONLY_NON_CSS_KEYS.has(k)) continue;
    if (k === 'paddingHorizontal' || k === 'paddingVertical' || k === 'marginHorizontal' || k === 'marginVertical') {
      if (typeof v === 'string' && v.trim() !== '' && deps.parseDim(v) === null) mask |= bit;
      continue;
    }
    if (deps.isDirectFastKey(k)) {
      if (typeof v === 'string' && v.trim() !== '' && !deps.canDirectEncode(k, v)) mask |= bit;
      continue;
    }
    if (IS_DEV && !isExtraCssTargetProp(k)) continue;
    if (typeof v === 'string' ? v.trim() !== '' : typeof v === 'number' && Number.isFinite(v)) {
      mask |= bit;
    }
  }
  return mask;
}

function formatDeclArray(items, deps) {
  // Flatten while keeping exact declaration order for all items (handles duplicate keys across style arrays)
  let flat = {};
  for (let i = 0; i < items.length; i++) {
    deps.flattenStyle(items[i], flat);
  }
  return flat;
}

const frozenExtraCssCache = new WeakMap();

/**
 * Extract inline CSS declarations that cannot be represented as a single numeric `(value, unit)`
 * style entry. Returns a semicolon-terminated CSS declaration string suitable for
 * `bn.attr(h, 'style', cssText)`, or `''` when all properties are handled by direct numeric styles.
 */
export function encodeExtraInlineCssWithDeps(style, deps, options = null) {
  if (!style) return '';
  const isSvg = options !== null && options.svg === true;
  if (!isSvg && typeof style === 'object' && !Array.isArray(style)) {
    const cached = frozenExtraCssCache.get(style);
    if (cached !== undefined) return cached;
    const overlay = deps.getStyleOverlay(style);
    if (overlay) {
      const baseExtra = IS_DEV
        ? encodeExtraInlineCssWithDeps(overlay.base, deps, options)
        : encodeExtraInlineCssWithDeps(overlay.base, deps);
      const ovKey = styleKey(overlay.key);
      if (
        !baseExtra &&
        !hasExtraInlineCssProp(ovKey, overlay.val) &&
        deps.isDirectFastKey(ovKey) &&
        deps.canDirectEncode(ovKey, overlay.val)
      ) {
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
    flat = formatDeclArray(style, deps);
  } else if (typeof style === 'object') {
    flat = style;
  } else {
    return '';
  }

  flat = encoderOrder(flat);
  const keys = Object.keys(flat);
  const logicalMask = logicalFamilyMask(flat);
  let familyMask = 0;
  let extraCss = '';
  for (let i = 0; i < keys.length; i++) {
    const k = styleKey(keys[i]);
    const v = flat[keys[i]];
    if (v === undefined || v === null || v === '') continue;
    if (logicalMask !== 0 && isDelegatedByLogicalMask(k, logicalMask)) {
      extraCss += serializeDelegatedStyleDecl(k, v, toCssPropName);
      continue;
    }
    if (familyMask !== 0 && (familyMemberBit(k) & familyMask) !== 0) {
      extraCss += serializeFamilyStyleDecl(k, v, toCssPropName, deps.encodeTransformFallbackCss);
      continue;
    }
    if (k === 'background') {
      if (typeof v === 'string') {
        const lower = v.trim().toLowerCase();
        if (
          !hasBgLonghand(flat) &&
          !lower.includes('gradient') &&
          !lower.includes('url(') &&
          !CSS_FN_RE.test(lower) &&
          (lower === 'currentcolor' || deps.tryParseColor(v) !== null)
        ) {
          continue; // Solid color or currentColor already encoded into STYLE_KEY.backgroundColor
        }
        if (familyMask === 0) {
          familyMask = computeExtraFamilyMask(flat, keys, deps);
          if (familyMask !== 0) {
            extraCss = '';
            i = -1;
            continue;
          }
        }
        extraCss += `background:${v.trim()};`;
      }
      continue;
    }
    if (k === 'transform') {
      const fallback =
        typeof v === 'string' && CSS_FN_RE.test(v)
          ? v.trim()
          : deps.encodeTransformFallbackCss
            ? deps.encodeTransformFallbackCss(v)
            : '';
      if (fallback) {
        if (familyMask === 0) {
          familyMask = computeExtraFamilyMask(flat, keys, deps);
          if (familyMask !== 0) {
            extraCss = '';
            i = -1;
            continue;
          }
        }
        extraCss += `transform:${fallback};`;
      }
      continue;
    }
    if (k.startsWith('--')) {
      if (checkRuntimeCssVar(k, v)) extraCss += `${k}:${v};`;
      continue;
    }

    // Ultra-fast O(1) skip for direct STYLE_KEY numeric/enum/color properties (zero Set lookups)
    const keyId = deps.styleKeyMap[k];
    if (keyId !== undefined) {
      const kind = deps.directKeyKind[keyId];
      if (kind !== 0) {
        if (typeof v !== 'string') continue;
        if (kind === 3) {
          const tbl = deps.enumById[keyId];
          if ((tbl[v] ?? tbl[v.toLowerCase()]) !== undefined) continue;
        } else if (kind === 2) {
          if (v.toLowerCase() === 'currentcolor' || deps.tryParseColor(v) !== null) continue;
        } else if (deps.parseDim(v) !== null) {
          continue;
        }
        if (RN_ONLY_NON_CSS_KEYS.has(k)) continue;
        if (isSvg && k === 'opacity' && !CSS_FN_RE.test(v)) continue;
        const trimmed = v.trim();
        if (trimmed) {
          if (familyMask === 0 && familyTriggerBit(k) !== 0) {
            familyMask = computeExtraFamilyMask(flat, keys, deps);
            if (familyMask !== 0) {
              extraCss = '';
              i = -1;
              continue;
            }
          }
          extraCss += `${toCssPropName(k)}:${trimmed};`;
        }
        continue;
      }
    }

    if (RN_ONLY_NON_CSS_KEYS.has(k)) continue;
    if (SVG_PRESENTATION_KEYS.has(k)) {
      if (typeof v === 'string' && CSS_FN_RE.test(v)) extraCss += `${toCssPropName(k)}:${v.trim()};`;
      continue;
    }

    if (k === 'paddingHorizontal' || k === 'paddingVertical' || k === 'marginHorizontal' || k === 'marginVertical') {
      if (typeof v === 'string' && deps.parseDim(v) === null) {
        const trimmed = v.trim();
        if (trimmed) {
          if (familyMask === 0) {
            familyMask = computeExtraFamilyMask(flat, keys, deps);
            if (familyMask !== 0) {
              extraCss = '';
              i = -1;
              continue;
            }
          }
          if (k === 'paddingHorizontal') extraCss += `padding-left:${trimmed};padding-right:${trimmed};`;
          else if (k === 'paddingVertical') extraCss += `padding-top:${trimmed};padding-bottom:${trimmed};`;
          else if (k === 'marginHorizontal') extraCss += `margin-left:${trimmed};margin-right:${trimmed};`;
          else extraCss += `margin-top:${trimmed};margin-bottom:${trimmed};`;
        }
      }
      continue;
    }

    if (deps.isDirectFastKey(k)) {
      if (typeof v !== 'string') continue;
      if (deps.canDirectEncode(k, v)) continue;
      const trimmed = v.trim();
      if (trimmed) {
        if (familyMask === 0 && familyTriggerBit(k) !== 0) {
          familyMask = computeExtraFamilyMask(flat, keys, deps);
          if (familyMask !== 0) {
            extraCss = '';
            i = -1;
            continue;
          }
        }
        extraCss += `${toCssPropName(k)}:${trimmed};`;
      }
      continue;
    }

    if (IS_DEV && !isExtraCssTargetProp(k)) continue;
    const decl = formatExtraDecl(toCssPropName(k), v);
    if (decl) {
      if (familyMask === 0 && familyTriggerBit(k) !== 0) {
        familyMask = computeExtraFamilyMask(flat, keys, deps);
        if (familyMask !== 0) {
          extraCss = '';
          i = -1;
          continue;
        }
      }
      extraCss += decl;
    }
  }
  if (isFrozenObj && !isSvg) frozenExtraCssCache.set(style, extraCss);
  return extraCss;
}
