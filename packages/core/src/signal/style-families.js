// Pure shorthand/longhand CSS property family classification and declaration formatting.
//
// In `bake-core::css_bridge::merge_css_and_inline`, numeric `STYLE_KEY` entries always overlay on
// top of parsed inline CSS text (`bn.attr(h, 'style', extraCss)`). Whenever ANY declaration in a
// shorthand/longhand family routes to `extraCss`, every other declaration in that same family must
// also serialize to `extraCss` in exact author order and must be omitted from `STYLE_KEY` so later
// declarations always win per W3C CSS Cascade Level 4 §6.1.
//
// Zero-cost on the plain numeric fast path: when no family member goes to `extraCss`, the family
// mask stays `0` and all unrelated families remain on the O(1) numeric `STYLE_KEY` fast path.

// Each tuple: [memberKeys, directStyleKeysToStrip, independentLonghands?]
const FAMILY_DEFS = [
  [
    ['padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'paddingHorizontal', 'paddingVertical'],
    ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
  ],
  [
    ['margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'marginHorizontal', 'marginVertical'],
    ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'],
  ],
  [
    ['inset', 'top', 'right', 'bottom', 'left'],
    ['top', 'right', 'bottom', 'left'],
  ],
  [
    [
      'border',
      'borderTop',
      'borderRight',
      'borderBottom',
      'borderLeft',
      'borderWidth',
      'borderTopWidth',
      'borderRightWidth',
      'borderBottomWidth',
      'borderLeftWidth',
      'borderStyle',
      'borderTopStyle',
      'borderRightStyle',
      'borderBottomStyle',
      'borderLeftStyle',
      'borderColor',
      'borderTopColor',
      'borderRightColor',
      'borderBottomColor',
      'borderLeftColor',
    ],
    [
      'borderWidth',
      'borderTopWidth',
      'borderRightWidth',
      'borderBottomWidth',
      'borderLeftWidth',
      'borderColor',
      'borderTopColor',
      'borderRightColor',
      'borderBottomColor',
      'borderLeftColor',
      'borderStyle',
    ],
  ],
  [
    [
      'borderRadius',
      'borderTopLeftRadius',
      'borderTopRightRadius',
      'borderBottomRightRadius',
      'borderBottomLeftRadius',
    ],
    [
      'borderRadius',
      'borderTopLeftRadius',
      'borderTopRightRadius',
      'borderBottomRightRadius',
      'borderBottomLeftRadius',
    ],
  ],
  [
    ['gap', 'rowGap', 'columnGap', 'gridGap', 'gridRowGap', 'gridColumnGap'],
    ['gap', 'rowGap', 'columnGap'],
  ],
  [
    [
      'background',
      'backgroundColor',
      'backgroundImage',
      'backgroundPosition',
      'backgroundSize',
      'backgroundRepeat',
      'backgroundClip',
    ],
    ['backgroundColor'],
    ['backgroundImage', 'backgroundPosition', 'backgroundSize', 'backgroundRepeat', 'backgroundClip'],
  ],
  [
    [
      'flex',
      'flexGrow',
      'flexShrink',
      'flexBasis',
      'WebkitFlex',
      'webkitFlex',
      'WebkitFlexGrow',
      'webkitFlexGrow',
      'WebkitFlexShrink',
      'webkitFlexShrink',
      'WebkitFlexBasis',
      'webkitFlexBasis',
    ],
    ['flex', 'flexGrow', 'flexShrink', 'flexBasis'],
  ],
  [
    [
      'flexFlow',
      'flexDirection',
      'flexWrap',
      'WebkitFlexDirection',
      'webkitFlexDirection',
      'WebkitFlexWrap',
      'webkitFlexWrap',
    ],
    ['flexDirection', 'flexWrap'],
  ],
  [
    ['overflow', 'overflowX', 'overflowY'],
    ['overflow', 'overflowX', 'overflowY'],
  ],
  [['outline', 'outlineWidth', 'outlineStyle', 'outlineColor'], ['outlineWidth', 'outlineColor'], ['outlineStyle']],
  [
    ['font', 'fontStyle', 'fontWeight', 'fontSize', 'lineHeight', 'fontFamily'],
    ['fontStyle', 'fontWeight', 'fontSize', 'lineHeight'],
    ['fontFamily'],
  ],
  [['placeItems', 'alignItems', 'justifyItems', 'WebkitAlignItems', 'webkitAlignItems'], ['alignItems']],
  [
    ['placeContent', 'alignContent', 'justifyContent', 'WebkitJustifyContent', 'webkitJustifyContent'],
    ['alignContent', 'justifyContent'],
  ],
  [
    ['placeSelf', 'alignSelf', 'justifySelf', 'WebkitAlignSelf', 'webkitAlignSelf'],
    ['alignSelf', 'justifySelf'],
  ],
  [
    ['gridArea', 'gridRow', 'gridRowStart', 'gridRowEnd', 'gridColumn', 'gridColumnStart', 'gridColumnEnd'],
    ['gridRowStart', 'gridRowEnd', 'gridColumnStart', 'gridColumnEnd'],
  ],
  [
    [
      'textDecoration',
      'textDecorationLine',
      'WebkitTextDecoration',
      'webkitTextDecoration',
      'WebkitTextDecorationLine',
      'webkitTextDecorationLine',
    ],
    ['textDecoration'],
  ],
  [
    [
      'transform',
      'WebkitTransform',
      'webkitTransform',
      'translate',
      'scale',
      'rotate',
      'translateX',
      'translateY',
      'scaleX',
      'scaleY',
      'skewX',
      'skewY',
    ],
    ['translateX', 'translateY', 'scaleX', 'scaleY', 'rotate', 'skewX', 'skewY'],
  ],
  [
    ['transformOrigin', 'transformOriginX', 'transformOriginY'],
    ['transformOriginX', 'transformOriginY'],
  ],
  [['objectFit', 'resizeMode'], ['objectFit']],
  [['overflowWrap', 'wordWrap'], ['overflowWrap']],
  [['boxSizing', 'WebkitBoxSizing', 'webkitBoxSizing'], ['boxSizing']],
];

let tables = null;

function getTables() {
  if (tables !== null) return tables;
  const member = Object.create(null);
  const trigger = Object.create(null);
  const directStyleKeys = [];
  let bit = 1;
  for (const def of FAMILY_DEFS) {
    const members = def[0];
    const directKeys = def[1];
    const independent = def[2];
    for (const name of members) {
      member[name] = bit;
      trigger[name] = bit;
    }
    if (independent !== undefined) {
      for (const name of independent) {
        trigger[name] = 0;
      }
    }
    directStyleKeys.push([bit, directKeys]);
    bit <<= 1;
  }
  tables = { member, trigger, directStyleKeys };
  return tables;
}

const COLOR_FAMILY_KEYS = /* @__PURE__ */ new Set([
  'backgroundColor',
  'background',
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'outlineColor',
]);

const UNITLESS_FAMILY_KEYS = /* @__PURE__ */ new Set([
  'flex',
  'flexGrow',
  'flexShrink',
  'fontWeight',
  'lineHeight',
  'gridArea',
  'gridRow',
  'gridRowStart',
  'gridRowEnd',
  'gridColumn',
  'gridColumnStart',
  'gridColumnEnd',
  'scale',
]);

const BARE_NUM_STR_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

/** Family bit that `k` belongs to (`0` if standalone). */
export function familyMemberBit(k) {
  return getTables().member[k] || 0;
}

/** Family bit triggered when `(k, v)` is routed to `extraCss` (`0` for independent longhands). */
export function familyTriggerBit(k) {
  return getTables().trigger[k] || 0;
}

/** Delete all direct `STYLE_KEY` entries in `map` that belong to any family bit set in `mask`. */
export function stripFamilyStyleKeys(map, mask, styleKeyMap) {
  const directStyleKeys = getTables().directStyleKeys;
  for (const [bit, names] of directStyleKeys) {
    if ((mask & bit) === 0) continue;
    for (const name of names) {
      map.delete(styleKeyMap[name]);
    }
  }
}

function formatArgb(v) {
  const u = v >>> 0;
  const a = (u >>> 24) & 0xff;
  const r = (u >>> 16) & 0xff;
  const g = (u >>> 8) & 0xff;
  const b = u & 0xff;
  return a === 255 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${+(a / 255).toFixed(4)})`;
}

/**
 * Serialize one declaration `(k, v)` from a delegated shorthand/longhand family into CSS text
 * preserving exact CSS semantics (px on numeric lengths, unitless numbers on unitless props,
 * RN axis shorthand expansion, `resizeMode` -> `object-fit`, packed ARGB colors, transform CSS).
 */
export function serializeFamilyStyleDecl(k, v, toCssPropName, formatTransformCss) {
  if (k === 'transform' || k === 'WebkitTransform' || k === 'webkitTransform') {
    const css = formatTransformCss(v) || (typeof v === 'string' ? v.trim() : '');
    return css ? `transform:${css};` : '';
  }
  if (k === 'resizeMode') {
    if (typeof v !== 'string') return '';
    const t = v.trim();
    return t ? `object-fit:${t.toLowerCase() === 'stretch' ? 'fill' : t};` : '';
  }
  let formatted;
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) return '';
    formatted =
      !UNITLESS_FAMILY_KEYS.has(k) && BARE_NUM_STR_RE.test(trimmed)
        ? trimmed === '0'
          ? '0'
          : `${trimmed}px`
        : trimmed;
  } else if (typeof v === 'number' && Number.isFinite(v)) {
    if (COLOR_FAMILY_KEYS.has(k)) formatted = formatArgb(v);
    else if (UNITLESS_FAMILY_KEYS.has(k)) formatted = String(v);
    else formatted = v === 0 ? '0' : `${v}px`;
  } else {
    return '';
  }
  if (k === 'paddingHorizontal') return `padding-left:${formatted};padding-right:${formatted};`;
  if (k === 'paddingVertical') return `padding-top:${formatted};padding-bottom:${formatted};`;
  if (k === 'marginHorizontal') return `margin-left:${formatted};margin-right:${formatted};`;
  if (k === 'marginVertical') return `margin-top:${formatted};margin-bottom:${formatted};`;
  return `${toCssPropName(k)}:${formatted};`;
}
