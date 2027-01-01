// Pure formatting helpers for decoded `.baked` styles, colors, params, and sizes.
import {
  BAKED_PARAM_END,
  BAKED_PARAM_SEP,
  BAKED_PARAM_START,
  UNIT_AUTO,
  UNIT_FR,
  UNIT_POINT,
  type BakedStyleEntry,
} from '@bake-native/core/host';

const COLOR_STYLE_KEYS = new Set([
  'backgroundColor',
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'outlineColor',
  'shadowColor',
  'color',
  'lineColor',
]);

const UNITLESS_STYLE_KEYS = new Set([
  'opacity',
  'zIndex',
  'flex',
  'flexGrow',
  'flexShrink',
  'order',
  'aspectRatio',
  'fontWeight',
  'numberOfLines',
  'elevation',
  'shadowOpacity',
  'scaleX',
  'scaleY',
  'gridColumnStart',
  'gridColumnEnd',
  'gridRowStart',
  'gridRowEnd',
  'listItemCount',
  'listHorizontal',
  'listFlags',
]);

const ENUM_VALUE_NAMES: Record<string, readonly string[]> = {
  display: ['flex', 'block', 'grid', 'none', 'inline', 'inline-block', 'inline-flex', 'contents'],
  boxSizing: ['content-box', 'border-box'],
  direction: ['ltr', 'rtl'],
  flexDirection: ['row', 'column', 'row-reverse', 'column-reverse'],
  flexWrap: ['nowrap', 'wrap', 'wrap-reverse'],
  alignItems: ['stretch', 'flex-start', 'flex-end', 'center', 'baseline'],
  alignSelf: ['auto', 'stretch', 'flex-start', 'flex-end', 'center', 'baseline'],
  alignContent: [
    'normal',
    'flex-start',
    'flex-end',
    'center',
    'space-between',
    'space-around',
    'space-evenly',
    'stretch',
  ],
  justifyContent: ['flex-start', 'flex-end', 'center', 'space-between', 'space-around', 'space-evenly'],
  justifySelf: [
    'auto',
    'stretch',
    'start',
    'end',
    'center',
    'baseline',
    'normal',
    'last-baseline',
    'self-start',
    'self-end',
    'left',
    'right',
  ],
  position: ['relative', 'absolute', 'fixed', 'sticky'],
  overflow: ['visible', 'hidden', 'scroll'],
  overflowX: ['visible', 'hidden', 'scroll'],
  overflowY: ['visible', 'hidden', 'scroll'],
  visibility: ['visible', 'hidden'],
  borderCurve: ['circular', 'continuous'],
  borderStyle: ['solid', 'dashed', 'dotted', 'none'],
  outlineStyle: ['solid', 'dashed', 'dotted', 'none'],
  pointerEvents: ['auto', 'none', 'box-none', 'box-only'],
  cursor: ['auto', 'pointer', 'text', 'not-allowed'],
  objectFit: ['cover', 'contain', 'fill', 'none', 'scale-down'],
  fontStyle: ['normal', 'italic'],
  textAlign: ['left or start', 'center', 'right or end', 'justify'],
  textTransform: ['none', 'uppercase', 'lowercase', 'capitalize'],
  whiteSpace: ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line'],
  wordBreak: ['normal', 'break-all', 'keep-all'],
  overflowWrap: ['normal', 'break-word', 'anywhere'],
  textOverflow: ['clip', 'ellipsis'],
  gridAutoFlow: ['row', 'column', 'row dense', 'column dense'],
};

export function formatArgbHex(argb: number): string {
  const u = argb >>> 0;
  const a = (u >>> 24) & 0xff;
  const r = (u >>> 16) & 0xff;
  const g = (u >>> 8) & 0xff;
  const b = u & 0xff;
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  if (a === 0xff) return `#${hex(r)}${hex(g)}${hex(b)}`;
  return `#${hex(r)}${hex(g)}${hex(b)}${hex(a)}`;
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  return Number.isInteger(n) ? String(n) : Number(n.toFixed(4)).toString();
}

/** The words of `text-align` whose numbers are no integers (`ENUM_TABLES.textAlign` of `@bake-native/core`). */
const TEXT_ALIGN_WORDS = new Map([
  [0.25, 'start'],
  [0.5, 'left'],
  [2.25, 'end'],
  [2.5, 'right'],
]);

export function formatStyleValue(entry: Pick<BakedStyleEntry, 'name' | 'unit' | 'unitName' | 'value'>): string {
  if (entry.unit === UNIT_AUTO) {
    if (entry.name === 'lineHeight') return 'normal';
    return COLOR_STYLE_KEYS.has(entry.name) ? 'currentColor' : 'auto';
  }
  if (entry.name === 'lineHeight' && entry.unit === UNIT_FR) {
    return formatNumber(entry.value);
  }
  if (COLOR_STYLE_KEYS.has(entry.name) && entry.unit === UNIT_POINT) {
    return formatArgbHex(entry.value);
  }
  if (entry.name === 'textAlign' && entry.unit === UNIT_POINT) {
    const word = TEXT_ALIGN_WORDS.get(entry.value);
    if (word) return word;
  }
  const enumTable = ENUM_VALUE_NAMES[entry.name];
  if (enumTable && entry.unit === UNIT_POINT && Number.isInteger(entry.value) && enumTable[entry.value]) {
    return enumTable[entry.value];
  }
  if (entry.name === 'listHorizontal' && entry.unit === UNIT_POINT) {
    return entry.value ? 'true' : 'false';
  }
  const num = formatNumber(entry.value);
  if (entry.unit === UNIT_POINT && UNITLESS_STYLE_KEYS.has(entry.name)) return num;
  return `${num}${entry.unitName}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatBakedText(raw: string): string {
  if (!raw.includes(BAKED_PARAM_END)) return raw;
  let out = '';
  let rest = raw;
  while (true) {
    const startIdx = rest.indexOf(BAKED_PARAM_START);
    if (startIdx === -1) {
      out += rest;
      break;
    }
    out += rest.slice(0, startIdx);
    const after = rest.slice(startIdx + BAKED_PARAM_START.length);
    const endIdx = after.indexOf(BAKED_PARAM_END);
    if (endIdx === -1) {
      out += rest.slice(startIdx);
      break;
    }
    const body = after.slice(0, endIdx);
    const sepIdx = body.indexOf(BAKED_PARAM_SEP);
    const key = sepIdx === -1 ? body : body.slice(0, sepIdx);
    const fallback = sepIdx === -1 ? '' : body.slice(sepIdx + BAKED_PARAM_SEP.length);
    out += fallback ? `\${param:${key}|${fallback}}` : `\${param:${key}}`;
    rest = after.slice(endIdx + BAKED_PARAM_END.length);
  }
  return out;
}

export function truncateInline(str: string, maxLen = 48): string {
  const single = str.replace(/\s+/g, ' ').trim();
  if (single.length <= maxLen) return single;
  return single.slice(0, Math.max(1, maxLen - 1)) + '…';
}
