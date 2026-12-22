import { parseCssInlineString } from '../css-var-validation.js';
import { getStyleOverlay } from '../direct-style.js';
import { encoderOrder, overlapsStyle } from '../style-order.js';
import { refuseStyleSource } from '../style-source.js';
import { CSS_FN_RE, encodeExtraInlineCssWithDeps, styleKey } from './extra-css.js';
import {
  BAKE_CSS_SUPPORTED_PROPS,
  DIRECT_KEY_KIND,
  DIRECT_KIND_COLOR,
  DIRECT_KIND_DIM,
  DIRECT_KIND_ENUM,
  DIRECT_KIND_NONE,
  ENUM_BY_ID,
  ENUM_TABLES,
  LINE_HEIGHT_UNITS,
  STYLE_KEY,
  TRANSFORM_DEPS,
  UNENCODABLE_SCHEMA_KEYS,
  canDirectEncode,
  isDirectFastKey,
  isEncodableTransformValue,
  isExtraCssHandled,
  isInlineStyleChecked,
  isValidShadowOffset,
  parseBoxShorthand,
  parseDim,
  parseFlexShorthand,
  parseFontWeight,
  parseTextDecoration,
  validateInlineStyleEntry,
  validateInlineStyleKey,
} from './inline-style-contract.js';
import { formatDelegatedCssValue, isDelegatedByLogicalMask, logicalFamilyMask } from './logical-props.js';
import { familyTriggerBit, stripFamilyStyleKeys } from './style-families.js';
import { COLOR_KEYS, encodeColorEntry, parseColor, tryParseColor } from './style-color.js';
import { encodeLineHeightEntry } from './style-line-height.js';
import { encodeTransform as encodeTransformEntries, encodeTransformFallbackCss } from './style-transform.js';
import { UNIT_AUTO, UNIT_POINT } from './schema.js';

export * from './schema.js';
export { TAG_ID, CUSTOM_TYPE, TEXT_TAG_SET, resolveTag, resolveSignalTag } from './tags.js';
export {
  BAKE_CSS_SUPPORTED_PROPS,
  ENUM_TABLES,
  STYLE_KEY,
  UNENCODABLE_SCHEMA_KEYS,
  isInlineStyleChecked,
  parseColor,
  parseCssInlineString,
  parseDim,
  tryParseColor,
  validateInlineStyleEntry,
  validateInlineStyleKey,
};

/**
 * Flatten an RN style object or arbitrarily nested style array (skipping falsy entries).
 * Matches `StyleSheet.flatten`.
 */
export function flattenStyle(style, out = {}) {
  if (!style) return out;
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) {
      flattenStyle(style[i], out);
    }
    return out;
  }
  if (typeof style === 'object') {
    const keys = Object.keys(style);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = style[k];
      if (v !== undefined) {
        if (k in out) delete out[k];
        out[k] = v;
      }
    }
  }
  return out;
}

function encodeTransform(transform, map) {
  encodeTransformEntries(transform, map, TRANSFORM_DEPS);
}

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;
const EXTRA_CSS_DEPS = {
  flattenStyle,
  getStyleOverlay,
  tryParseColor,
  parseDim,
  styleKeyMap: STYLE_KEY,
  directKeyKind: DIRECT_KEY_KIND,
  enumById: ENUM_BY_ID,
  isDirectFastKey,
  canDirectEncode,
  encodeTransformFallbackCss: (transform) => encodeTransformFallbackCss(transform, TRANSFORM_DEPS),
};

/**
 * Extract inline CSS declarations that cannot be represented as a single numeric `(value, unit)`
 * style entry (e.g. `env(...)`, `var(...)`, `calc(...)`, `max(...)`, `min(...)`, `clamp(...)`,
 * `anchor(...)`, CSS custom properties `--*`, gradients, transitions, animations, line-clamp,
 * and repeated or non-canonical CSS/RN/`Transform` lists).
 * Returns a semicolon-terminated CSS declaration string suitable for `bn.attr(h, 'style', cssText)`,
 * or `''` when all properties are handled by direct numeric styles.
 */
export function encodeExtraInlineCss(style, options = null) {
  if (IS_DEV && !options?.host && options?.svg !== true) {
    throw new TypeError('encodeExtraInlineCss requires a host or { svg: true } in checked builds');
  }
  // Cache the encoding only. A frozen object can be reused with a different host.
  const css = encodeExtraInlineCssWithDeps(style, EXTRA_CSS_DEPS, options);
  if (
    IS_DEV &&
    css &&
    css !== options.previousCss &&
    options.checked !== false &&
    typeof options.host?.lintInlineStyle === 'function'
  ) {
    const lintErr = options.host.lintInlineStyle(css);
    if (lintErr) throw new Error(`Invalid inline style \`${css}\` on native targets: ${lintErr}`);
  }
  return css;
}

const frozenStyleMapCache = new WeakMap();
const frozenMayHaveExtra = new WeakSet();
// Bases whose styles map one to one to native entries, so that one entry can be replaced alone.
const frozenOneToOne = new WeakSet();

function getFrozenStyleMap(style, checked) {
  let cached = frozenStyleMapCache.get(style);
  if (!cached) {
    cached = new Map();
    const flags = encodePlainStyleObject(style, cached, checked);
    // An unchecked SVG base can carry CSS even when its numeric map cannot be cached.
    if ((flags & 1) !== 0) frozenMayHaveExtra.add(style);
    // A key without an entry of its own (padding, inset, background) writes the entries of others.
    else if (Object.keys(style).every((key) => STYLE_KEY[styleKey(key)] !== undefined)) frozenOneToOne.add(style);
    if (!IS_DEV || (flags & 2) === 0) {
      frozenStyleMapCache.set(style, cached);
    }
  }
  return cached;
}

function reportUnencodable(rawKey, k, v, checked) {
  if (IS_DEV && checked) {
    if (isExtraCssHandled(k, v)) return true;
    const err = validateInlineStyleEntry(rawKey, v);
    throw new Error(err ? err.message : `Unencodable inline style \`${rawKey}: ${String(v)}\` on native targets.`);
  }
  return false;
}

/**
 * Encode a single non-shorthand style property `(k, v)` into `{ keyId, value, unit }` or null.
 * Used by Signal Engine fast overlay updates (`[sheetStyle, { backgroundColor: color }]`).
 */
function encodeSingleStyleProp(k, v) {
  if (v === undefined || v === null) return null;
  if (
    k === 'transform' ||
    k === 'background' ||
    k === 'shadowOffset' ||
    k === 'textDecorationLine' ||
    k === 'textDecoration'
  ) {
    return null;
  }
  if (k === 'flex' && typeof v === 'string') return null;
  if (k === 'fontWeight') {
    const w = parseFontWeight(v);
    return w !== null ? { keyId: STYLE_KEY.fontWeight, value: w, unit: UNIT_POINT } : null;
  }
  if (k === 'lineHeight') {
    const lh = encodeLineHeightEntry(v, LINE_HEIGHT_UNITS);
    return lh !== null ? { keyId: STYLE_KEY.lineHeight, value: lh.value, unit: lh.unit } : null;
  }
  if (k === 'resizeMode') {
    if (typeof v !== 'string') return null;
    const code = ENUM_TABLES.objectFit[v] ?? ENUM_TABLES.objectFit[v.toLowerCase()];
    return code !== undefined ? { keyId: STYLE_KEY.objectFit, value: code, unit: UNIT_POINT } : null;
  }
  const keyId = STYLE_KEY[k];
  if (keyId === undefined || DIRECT_KEY_KIND[keyId] === DIRECT_KIND_NONE) return null;
  if (COLOR_KEYS.has(k)) {
    const c = encodeColorEntry(v, UNIT_POINT, UNIT_AUTO);
    return c !== null ? { keyId, value: c.value, unit: c.unit } : null;
  }
  const tbl = ENUM_TABLES[k];
  if (tbl !== undefined) {
    if (typeof v !== 'string') return null;
    const code = tbl[v] ?? tbl[v.toLowerCase()];
    return code !== undefined ? { keyId, value: code, unit: UNIT_POINT } : null;
  }
  const d = parseDim(v);
  return d ? { keyId, value: d.value, unit: d.unit } : null;
}

function encodeOneStyleObject(obj, map, checked) {
  if (!obj) return false;
  if (typeof obj === 'string') {
    return encodeOneStyleObject(parseCssInlineString(obj), map, checked);
  }
  if (typeof obj !== 'object') return false;
  if (Array.isArray(obj)) {
    const flat = flattenStyle(obj, {});
    return (encodePlainStyleObject(flat, map, checked) & 1) !== 0;
  }
  const cachedHit = frozenStyleMapCache.get(obj);
  if (cachedHit !== undefined) {
    for (const [k, v] of cachedHit) map.set(k, v);
    return frozenMayHaveExtra.has(obj);
  }
  const overlay = getStyleOverlay(obj);
  if (overlay && logicalFamilyMask(obj) === 0 && logicalFamilyMask(overlay.base) === 0) {
    const cached = getFrozenStyleMap(overlay.base, checked);
    if (frozenOneToOne.has(overlay.base) && !overlapsStyle(overlay.base, overlay.key)) {
      const single = encodeSingleStyleProp(styleKey(overlay.key), overlay.val);
      // Any other value can remove entries of the base, so the whole style is encoded below.
      if (single !== null) {
        for (const [k, v] of cached) map.set(k, v);
        map.set(single.keyId, { value: single.value, unit: single.unit });
        return false;
      }
    }
  }
  if (Object.isFrozen(obj)) {
    const cached = getFrozenStyleMap(obj, checked);
    for (const [k, v] of cached) map.set(k, v);
    return frozenMayHaveExtra.has(obj);
  }
  return (encodePlainStyleObject(obj, map, checked) & 1) !== 0;
}

/**
 * Encode a plain style object into `map`.
 * Returns bit flags: bit 0 (`1`) = mayHaveExtra, bit 1 (`2`) = encountered unencodable entry (dev only).
 */
function encodePlainStyleObject(style, map, checked) {
  refuseStyleSource(style);
  const obj = encoderOrder(style);
  const logicalMask = logicalFamilyMask(obj);
  let flags = logicalMask !== 0 ? 1 : 0;
  let extraFamilyMask = 0;
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const rawKey = keys[i];
    const k = styleKey(rawKey);
    const v = obj[rawKey];
    if (v === undefined || v === null) continue;
    if (typeof v === 'object' || typeof v === 'function') refuseStyleSource(v, rawKey);
    if (logicalMask !== 0 && isDelegatedByLogicalMask(k, logicalMask)) {
      if (IS_DEV && checked) {
        if (formatDelegatedCssValue(k, v) === null && !reportUnencodable(rawKey, k, v, checked)) {
          flags |= 2;
        }
      }
      continue;
    }

    // Direct numeric/color/enum fast path first via O(1) Uint8Array dispatch
    const keyId = STYLE_KEY[k];
    if (keyId !== undefined) {
      const kind = DIRECT_KEY_KIND[keyId];
      if (kind === DIRECT_KIND_DIM) {
        const d = parseDim(v);
        if (d !== null) {
          map.set(keyId, d);
          continue;
        }
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
        continue;
      }
      if (kind === DIRECT_KIND_ENUM) {
        if (typeof v === 'string') {
          const tbl = ENUM_BY_ID[keyId];
          const code = tbl[v] ?? tbl[v.toLowerCase()];
          if (code !== undefined) {
            map.set(keyId, { value: code, unit: UNIT_POINT });
            continue;
          }
          if (v.trim() !== '') {
            flags |= 1;
            extraFamilyMask |= familyTriggerBit(k);
          }
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
        continue;
      }
      if (kind === DIRECT_KIND_COLOR) {
        const c = encodeColorEntry(v, UNIT_POINT, UNIT_AUTO);
        if (c !== null) {
          map.set(keyId, c);
          continue;
        }
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
        continue;
      }
    }

    // RN / CSS shorthands & special properties
    if (k === 'padding') {
      const box = parseBoxShorthand(v);
      if (box !== null) {
        map.set(STYLE_KEY.paddingTop, box[0]);
        map.set(STYLE_KEY.paddingRight, box[1]);
        map.set(STYLE_KEY.paddingBottom, box[2]);
        map.set(STYLE_KEY.paddingLeft, box[3]);
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }
    if (k === 'paddingHorizontal') {
      const d = parseDim(v);
      if (d !== null) {
        map.set(STYLE_KEY.paddingLeft, d);
        map.set(STYLE_KEY.paddingRight, d);
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }
    if (k === 'paddingVertical') {
      const d = parseDim(v);
      if (d !== null) {
        map.set(STYLE_KEY.paddingTop, d);
        map.set(STYLE_KEY.paddingBottom, d);
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }
    if (k === 'margin') {
      const box = parseBoxShorthand(v);
      if (box !== null) {
        map.set(STYLE_KEY.marginTop, box[0]);
        map.set(STYLE_KEY.marginRight, box[1]);
        map.set(STYLE_KEY.marginBottom, box[2]);
        map.set(STYLE_KEY.marginLeft, box[3]);
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }
    if (k === 'marginHorizontal') {
      const d = parseDim(v);
      if (d !== null) {
        map.set(STYLE_KEY.marginLeft, d);
        map.set(STYLE_KEY.marginRight, d);
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }
    if (k === 'marginVertical') {
      const d = parseDim(v);
      if (d !== null) {
        map.set(STYLE_KEY.marginTop, d);
        map.set(STYLE_KEY.marginBottom, d);
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }
    if (k === 'inset') {
      const box = parseBoxShorthand(v);
      if (box !== null) {
        map.set(STYLE_KEY.top, box[0]);
        map.set(STYLE_KEY.right, box[1]);
        map.set(STYLE_KEY.bottom, box[2]);
        map.set(STYLE_KEY.left, box[3]);
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }
    if (k === 'flex') {
      if (typeof v === 'number' && Number.isFinite(v)) {
        map.set(STYLE_KEY.flex, { value: v, unit: UNIT_POINT });
      } else if (typeof v === 'string' && parseFlexShorthand(v, map)) {
        // encoded
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }
    if (k === 'shadowOffset') {
      if (isValidShadowOffset(v)) {
        if (v.width !== undefined) map.set(STYLE_KEY.shadowOffsetX, { value: v.width, unit: UNIT_POINT });
        if (v.height !== undefined) map.set(STYLE_KEY.shadowOffsetY, { value: v.height, unit: UNIT_POINT });
      } else if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) {
        flags |= 2;
      }
      continue;
    }
    if (k === 'transform') {
      const beforeSize = map.size;
      encodeTransform(v, map);
      if (map.size === beforeSize) {
        if (IS_DEV && !isEncodableTransformValue(v)) {
          if (!reportUnencodable(rawKey, k, v, checked)) flags |= 2;
        }
        if (v && v._pure !== 1 && (typeof v !== 'string' || v.trim() !== '')) {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
      } else if (v && v._pure !== 1) {
        flags |= 1;
      }
      continue;
    }
    if (k === 'resizeMode') {
      if (typeof v === 'string') {
        const code = ENUM_TABLES.objectFit[v] ?? ENUM_TABLES.objectFit[v.toLowerCase()];
        if (code !== undefined) {
          map.set(STYLE_KEY.objectFit, { value: code, unit: UNIT_POINT });
          continue;
        }
      }
      if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      continue;
    }
    if (k === 'textDecorationLine' || k === 'textDecoration') {
      const mask = parseTextDecoration(v);
      if (mask !== null) {
        map.set(STYLE_KEY.textDecoration, { value: mask, unit: UNIT_POINT });
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }
    if (k === 'background') {
      if (typeof v === 'string') {
        const trimmed = v.trim();
        if (!trimmed) {
          if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
          continue;
        }
        const lower = trimmed.toLowerCase();
        const hasSiblingBgLonghand =
          obj.backgroundImage != null ||
          obj.backgroundPosition != null ||
          obj.backgroundSize != null ||
          obj.backgroundRepeat != null ||
          obj.backgroundClip != null ||
          obj['background-image'] != null ||
          obj['background-position'] != null ||
          obj['background-size'] != null ||
          obj['background-repeat'] != null ||
          obj['background-clip'] != null;
        if (!hasSiblingBgLonghand && !lower.includes('gradient') && !lower.includes('url(') && !CSS_FN_RE.test(lower)) {
          const c = encodeColorEntry(v, UNIT_POINT, UNIT_AUTO);
          if (c !== null) {
            map.set(STYLE_KEY.backgroundColor, c);
            continue;
          }
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
          if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
          continue;
        }
        flags |= 1;
        extraFamilyMask |= familyTriggerBit(k);
        if (IS_DEV && checked && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
        continue;
      }
      if (typeof v === 'number' && Number.isFinite(v)) {
        map.set(STYLE_KEY.backgroundColor, { value: v >>> 0, unit: UNIT_POINT });
        continue;
      }
      if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      continue;
    }
    if (k === 'fontWeight') {
      const w = parseFontWeight(v);
      if (w !== null) {
        map.set(STYLE_KEY.fontWeight, { value: w, unit: UNIT_POINT });
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }
    if (k === 'lineHeight') {
      const lh = encodeLineHeightEntry(v, LINE_HEIGHT_UNITS);
      if (lh !== null) {
        map.set(STYLE_KEY.lineHeight, lh);
      } else {
        if (typeof v === 'string' && v.trim() !== '') {
          flags |= 1;
          extraFamilyMask |= familyTriggerBit(k);
        }
        if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
      }
      continue;
    }

    flags |= 1;
    if (typeof v === 'string' ? v.trim() !== '' : typeof v === 'number' && Number.isFinite(v)) {
      extraFamilyMask |= familyTriggerBit(k);
    }
    if (IS_DEV && !reportUnencodable(rawKey, k, v, checked)) flags |= 2;
  }
  if (extraFamilyMask !== 0 && map.size !== 0) stripFamilyStyleKeys(map, extraFamilyMask, STYLE_KEY);
  return flags;
}

/**
 * Encode `props.style` (object OR nested RN style array) plus top-level style-like props
 * (`numberOfLines`, `lineColor`, `listItemCount`, `listItemHeight`, `listHorizontal`, `listFlags`, `resizeMode`).
 * When `outMeta` is provided, sets `outMeta.mayHaveExtra` to `true` only if `props.style` contained
 * a property or value that could emit extra inline CSS declarations via `encodeExtraInlineCss`.
 */
export function encodePropsStyles(props, outMeta = null) {
  if (!props) {
    if (outMeta) outMeta.mayHaveExtra = false;
    return new Map();
  }
  // Zero-alloc fast path for frozen StyleSheet/constant style objects with no extra style props
  const style = props.style;
  if (
    style &&
    typeof style === 'object' &&
    !Array.isArray(style) &&
    props.numberOfLines == null &&
    props.lineColor == null &&
    props.resizeMode == null &&
    props.listItemCount == null &&
    props.listItemHeight == null &&
    props.listHorizontal == null &&
    props.listFlags == null
  ) {
    let cached = frozenStyleMapCache.get(style);
    if (cached !== undefined) {
      if (outMeta) outMeta.mayHaveExtra = frozenMayHaveExtra.has(style);
      return cached;
    }
    if (Object.isFrozen(style) && getStyleOverlay(style) === undefined) {
      const checked = IS_DEV ? (outMeta?.checked ?? isInlineStyleChecked()) : false;
      cached = new Map();
      const flags = encodePlainStyleObject(style, cached, checked);
      const extra = (flags & 1) !== 0;
      if (!IS_DEV || (flags & 2) === 0) {
        if (extra) frozenMayHaveExtra.add(style);
        frozenStyleMapCache.set(style, cached);
      }
      if (outMeta) outMeta.mayHaveExtra = extra;
      return cached;
    }
  }
  const checked = IS_DEV ? (outMeta?.checked ?? isInlineStyleChecked()) : false;
  const map = new Map();
  let mayHaveExtra = false;
  if (props.style) {
    mayHaveExtra = encodeOneStyleObject(props.style, map, checked);
  }
  if (outMeta) outMeta.mayHaveExtra = mayHaveExtra;
  if (props.numberOfLines !== undefined && props.numberOfLines !== null) {
    const n = Number(props.numberOfLines);
    if (Number.isFinite(n)) map.set(STYLE_KEY.numberOfLines, { value: n, unit: UNIT_POINT });
    else if (IS_DEV) reportUnencodable('numberOfLines', 'numberOfLines', props.numberOfLines, checked);
  }
  if (props.lineColor !== undefined && props.lineColor !== null) {
    const c = encodeColorEntry(props.lineColor, UNIT_POINT, UNIT_AUTO);
    if (c !== null) map.set(STYLE_KEY.lineColor, c);
    else if (IS_DEV) reportUnencodable('lineColor', 'lineColor', props.lineColor, checked);
  }
  if (props.resizeMode !== undefined && props.resizeMode !== null) {
    if (typeof props.resizeMode === 'string') {
      const code = ENUM_TABLES.objectFit[props.resizeMode] ?? ENUM_TABLES.objectFit[props.resizeMode.toLowerCase()];
      if (code !== undefined) map.set(STYLE_KEY.objectFit, { value: code, unit: UNIT_POINT });
      else if (IS_DEV) reportUnencodable('resizeMode', 'resizeMode', props.resizeMode, checked);
    } else if (IS_DEV) {
      reportUnencodable('resizeMode', 'resizeMode', props.resizeMode, checked);
    }
  }
  if (props.listItemCount !== undefined && props.listItemCount !== null) {
    const n = Number(props.listItemCount);
    if (Number.isFinite(n)) map.set(STYLE_KEY.listItemCount, { value: n, unit: UNIT_POINT });
    else if (IS_DEV) reportUnencodable('listItemCount', 'listItemCount', props.listItemCount, checked);
  }
  if (props.listItemHeight !== undefined && props.listItemHeight !== null) {
    const n = Number(props.listItemHeight);
    if (Number.isFinite(n)) map.set(STYLE_KEY.listItemHeight, { value: n, unit: UNIT_POINT });
    else if (IS_DEV) reportUnencodable('listItemHeight', 'listItemHeight', props.listItemHeight, checked);
  }
  if (props.listHorizontal !== undefined && props.listHorizontal !== null) {
    map.set(STYLE_KEY.listHorizontal, { value: props.listHorizontal ? 1 : 0, unit: UNIT_POINT });
  }
  if (props.listFlags !== undefined && props.listFlags !== null) {
    const n = Number(props.listFlags);
    if (Number.isFinite(n)) map.set(STYLE_KEY.listFlags, { value: n, unit: UNIT_POINT });
    else if (IS_DEV) reportUnencodable('listFlags', 'listFlags', props.listFlags, checked);
  }
  return map;
}
