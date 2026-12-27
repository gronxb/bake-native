// Binary `.baked` fail-closed decoder.
// Matches `native/rust/crates/bake-core/src/baked.rs` validation and layout.

import { BAKED_PARAM_END, BAKED_PARAM_SEP, BAKED_PARAM_START } from '../screen.js';
import {
  BAKED_FLAG_LIGHT_ONLY,
  BAKED_MAGIC,
  BAKED_VERSION,
  HEADER_SIZE,
  NODE_ROW_SIZE,
  NO_PARENT,
  STYLE_ROW_SIZE,
} from './baked-format.js';
import {
  HANDLER_ANIMATION,
  HANDLER_BLUR,
  HANDLER_BUTTON,
  HANDLER_CHANGE,
  HANDLER_DISMISS,
  HANDLER_FOCUS,
  HANDLER_INPUT,
  HANDLER_KEY,
  HANDLER_LAYOUT,
  HANDLER_LIST_BIND_ONLY,
  HANDLER_LOAD,
  HANDLER_PARENT_LAYOUT,
  HANDLER_POINTER,
  HANDLER_PRESS,
  HANDLER_PRESS_STATE,
  HANDLER_SCROLL,
  HANDLER_KEYBOARD_SCROLL,
  HANDLER_SCROLL_BOX_NONE,
  HANDLER_SUBMIT,
  HANDLER_TOUCH_ACTION_NONE,
  HANDLER_TOUCH_ACTION_PAN_X,
  HANDLER_TOUCH_ACTION_PAN_Y,
  HANDLER_TRANSITION,
  HANDLER_WHEEL,
  KIND_TABLE_VERSION,
  STYLE_KEY_NAMES,
  STYLE_SCHEMA_VERSION,
  TAG_ID,
  TAG_NAMES,
  TEXT_TAG_SET,
  UNIT_AUTO,
  UNIT_DEG,
  UNIT_EM,
  UNIT_FR,
  UNIT_PERCENT,
  UNIT_POINT,
  UNIT_RAD,
  UNIT_REM,
  UNIT_UNSET,
  UNIT_VH,
  UNIT_VW,
} from './style-keys.js';

export const ATTR_ROW_SIZE = 20;
const UNIT_MAX = UNIT_RAD;

export const BAKED_ERROR = Object.freeze({
  Ok: { code: 0, variant: 'Ok', message: 'ok' },
  TooShort: { code: 1, variant: 'TooShort', message: 'baked buffer too short' },
  BadMagic: { code: 2, variant: 'BadMagic', message: 'baked magic mismatch' },
  BadVersion: { code: 3, variant: 'BadVersion', message: 'baked format version mismatch' },
  BadStyleSchema: { code: 4, variant: 'BadStyleSchema', message: 'baked style key schema mismatch' },
  BadKindTable: { code: 5, variant: 'BadKindTable', message: 'baked kind table version mismatch' },
  HbcMismatch: { code: 6, variant: 'HbcMismatch', message: 'baked app.hbc identity mismatch' },
  BadAlignment: { code: 7, variant: 'BadAlignment', message: 'baked section offset not 4-byte aligned' },
  OutOfBounds: { code: 8, variant: 'OutOfBounds', message: 'baked section or range out of bounds' },
  BadKind: { code: 9, variant: 'BadKind', message: 'baked node has unknown tag kind' },
  BadParentOrder: { code: 10, variant: 'BadParentOrder', message: 'baked node parent index >= self' },
  BadStyleKey: { code: 11, variant: 'BadStyleKey', message: 'baked style entry has unknown key' },
  BadStyleUnit: { code: 12, variant: 'BadStyleUnit', message: 'baked style entry has invalid unit' },
  BadUtf8: { code: 13, variant: 'BadUtf8', message: 'baked string slice is not valid UTF-8' },
});

export class BakedDecodeError extends Error {
  constructor(info, detail) {
    super(detail ? `${info.message} (${detail})` : info.message);
    this.name = 'BakedDecodeError';
    this.code = info.code;
    this.variant = info.variant;
  }
}

const UNIT_NAMES = Object.freeze({
  [UNIT_POINT]: 'pt',
  [UNIT_PERCENT]: '%',
  [UNIT_AUTO]: 'auto',
  [UNIT_UNSET]: 'unset',
  [UNIT_FR]: 'fr',
  [UNIT_VW]: 'vw',
  [UNIT_VH]: 'vh',
  [UNIT_EM]: 'em',
  [UNIT_REM]: 'rem',
  [UNIT_DEG]: 'deg',
  [UNIT_RAD]: 'rad',
});

const HANDLER_FLAGS = [
  [HANDLER_PRESS, 'press'],
  [HANDLER_SCROLL, 'scroll'],
  [HANDLER_INPUT, 'input'],
  [HANDLER_CHANGE, 'change'],
  [HANDLER_FOCUS, 'focus'],
  [HANDLER_BLUR, 'blur'],
  [HANDLER_KEY, 'key'],
  [HANDLER_POINTER, 'pointer'],
  [HANDLER_SUBMIT, 'submit'],
  [HANDLER_LAYOUT, 'layout'],
  [HANDLER_LOAD, 'load'],
  [HANDLER_ANIMATION, 'animation'],
  [HANDLER_TRANSITION, 'transition'],
  [HANDLER_DISMISS, 'dismiss'],
  [HANDLER_TOUCH_ACTION_NONE, 'touch-action:none'],
  [HANDLER_TOUCH_ACTION_PAN_X, 'touch-action:pan-x'],
  [HANDLER_TOUCH_ACTION_PAN_Y, 'touch-action:pan-y'],
  [HANDLER_WHEEL, 'wheel'],
  [HANDLER_LIST_BIND_ONLY, 'list-bind-only'],
  [HANDLER_SCROLL_BOX_NONE, 'scroll-box-none'],
  [HANDLER_PRESS_STATE, 'press-state'],
  [HANDLER_KEYBOARD_SCROLL, 'keyboard-scroll'],
  [HANDLER_PARENT_LAYOUT, 'parent-layout'],
  [HANDLER_BUTTON, 'button'],
];

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function formatHbcHex(id) {
  return '0x' + BigInt(id).toString(16).padStart(16, '0');
}

function decodeHandlers(mask) {
  if (!mask) return [];
  const names = [];
  for (let i = 0; i < HANDLER_FLAGS.length; i++) {
    const [bit, name] = HANDLER_FLAGS[i];
    if ((mask & bit) !== 0) names.push(name);
  }
  return names;
}

function sliceUtf8(u8, poolStart, poolLen, off, len) {
  const end = off + len;
  if (!Number.isSafeInteger(end) || off < 0 || len < 0 || end > poolLen) {
    throw new BakedDecodeError(BAKED_ERROR.OutOfBounds, `string slice [${off}, ${off}+${len}) > ${poolLen}`);
  }
  try {
    return utf8Decoder.decode(u8.subarray(poolStart + off, poolStart + end));
  } catch {
    throw new BakedDecodeError(BAKED_ERROR.BadUtf8);
  }
}

export function extractBakedParams(str) {
  if (!str || !str.includes(BAKED_PARAM_END)) return [];
  const found = [];
  let rest = str;
  while (true) {
    const startIdx = rest.indexOf(BAKED_PARAM_START);
    if (startIdx === -1) break;
    const afterPrefix = rest.slice(startIdx + BAKED_PARAM_START.length);
    const endIdx = afterPrefix.indexOf(BAKED_PARAM_END);
    if (endIdx === -1) break;
    const body = afterPrefix.slice(0, endIdx);
    const sepIdx = body.indexOf(BAKED_PARAM_SEP);
    const key = sepIdx === -1 ? body : body.slice(0, sepIdx);
    const fallback = sepIdx === -1 ? '' : body.slice(sepIdx + BAKED_PARAM_SEP.length);
    found.push({ key, fallback });
    rest = afterPrefix.slice(endIdx + BAKED_PARAM_END.length);
  }
  return found;
}

/**
 * Fail-closed decoder for binary `.baked` buffers.
 * Validates header, alignment, bounds, UTF-8, tag kinds, parent order, style keys/units, and attrs.
 */
export function decodeBaked(input, options = {}) {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (u8.byteLength < HEADER_SIZE) {
    throw new BakedDecodeError(BAKED_ERROR.TooShort, `${u8.byteLength} < ${HEADER_SIZE}`);
  }
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  const magic = dv.getUint32(0, true);
  if (magic !== BAKED_MAGIC) {
    throw new BakedDecodeError(BAKED_ERROR.BadMagic, `0x${magic.toString(16)}`);
  }
  const version = dv.getUint16(4, true);
  if (version !== BAKED_VERSION) {
    throw new BakedDecodeError(BAKED_ERROR.BadVersion, `got ${version}, expected ${BAKED_VERSION}`);
  }
  const flags = dv.getUint16(6, true);
  const nodeCount = dv.getUint32(8, true);
  const styleSchema = dv.getUint16(12, true);
  if (styleSchema !== STYLE_SCHEMA_VERSION) {
    throw new BakedDecodeError(BAKED_ERROR.BadStyleSchema, `got ${styleSchema}, expected ${STYLE_SCHEMA_VERSION}`);
  }
  const kindTable = dv.getUint16(14, true);
  if (kindTable !== KIND_TABLE_VERSION) {
    throw new BakedDecodeError(BAKED_ERROR.BadKindTable, `got ${kindTable}, expected ${KIND_TABLE_VERSION}`);
  }
  const hbcIdentity = dv.getBigUint64(16, true);
  if (options.expectedHbcIdentity != null) {
    const expected = BigInt(options.expectedHbcIdentity);
    if (expected !== 0n && hbcIdentity !== expected) {
      throw new BakedDecodeError(
        BAKED_ERROR.HbcMismatch,
        `expected ${formatHbcHex(expected)}, got ${formatHbcHex(hbcIdentity)}`,
      );
    }
  }

  const refWidth = dv.getFloat32(24, true);
  const refHeight = dv.getFloat32(28, true);
  const nodesOffset = dv.getUint32(32, true);
  const stylesOffset = dv.getUint32(36, true);
  const floatsOffset = dv.getUint32(40, true);
  const floatCount = dv.getUint32(44, true);
  const stringsOffset = dv.getUint32(48, true);
  const stringsLen = dv.getUint32(52, true);
  const styleCount = dv.getUint32(56, true);
  const cssOffset = dv.getUint32(60, true);
  const cssLen = dv.getUint32(64, true);
  const attrsOffset = dv.getUint32(68, true);
  const attrCount = dv.getUint32(72, true);

  if (
    (nodesOffset & 3) !== 0 ||
    (stylesOffset & 3) !== 0 ||
    (floatsOffset & 3) !== 0 ||
    (stringsOffset & 3) !== 0 ||
    (cssOffset & 3) !== 0 ||
    (attrCount > 0 && (attrsOffset & 3) !== 0)
  ) {
    throw new BakedDecodeError(BAKED_ERROR.BadAlignment);
  }

  const nodesBytes = nodeCount * NODE_ROW_SIZE;
  const stylesBytes = styleCount * STYLE_ROW_SIZE;
  const floatsBytes = floatCount * 4;
  const attrsBytes = attrCount * ATTR_ROW_SIZE;
  const nodesEnd = nodesOffset + nodesBytes;
  const stylesEnd = stylesOffset + stylesBytes;
  const floatsEnd = floatsOffset + floatsBytes;
  const stringsEnd = stringsOffset + stringsLen;
  const cssEnd = cssOffset + cssLen;
  const attrsEnd = attrsOffset + attrsBytes;

  if (
    !Number.isSafeInteger(nodesEnd) ||
    !Number.isSafeInteger(stylesEnd) ||
    !Number.isSafeInteger(floatsEnd) ||
    !Number.isSafeInteger(stringsEnd) ||
    !Number.isSafeInteger(cssEnd) ||
    !Number.isSafeInteger(attrsEnd) ||
    nodesOffset < HEADER_SIZE ||
    nodesEnd > u8.byteLength ||
    stylesOffset < HEADER_SIZE ||
    stylesEnd > u8.byteLength ||
    floatsOffset < HEADER_SIZE ||
    floatsEnd > u8.byteLength ||
    stringsOffset < HEADER_SIZE ||
    stringsEnd > u8.byteLength ||
    (cssLen > 0 && (cssOffset < HEADER_SIZE || cssEnd > u8.byteLength)) ||
    (attrCount > 0 && (attrsOffset < HEADER_SIZE || attrsEnd > u8.byteLength))
  ) {
    throw new BakedDecodeError(BAKED_ERROR.OutOfBounds);
  }

  let css = '';
  if (cssLen > 0) {
    try {
      css = utf8Decoder.decode(u8.subarray(cssOffset, cssEnd));
    } catch {
      throw new BakedDecodeError(BAKED_ERROR.BadUtf8, 'embedded CSS');
    }
  }

  const nodes = [];
  const params = [];

  function recordParams(str, nodeIndex, field) {
    if (!str) return;
    const found = extractBakedParams(str);
    for (let i = 0; i < found.length; i++) {
      params.push({ key: found[i].key, fallback: found[i].fallback, nodeIndex, field });
    }
  }

  for (let i = 0; i < nodeCount; i++) {
    const off = nodesOffset + i * NODE_ROW_SIZE;
    const kind = u8[off];
    if (kind > TAG_ID.Root) {
      throw new BakedDecodeError(BAKED_ERROR.BadKind, `node #${i} kind=${kind}`);
    }
    const tag = TAG_NAMES[kind];
    const handlers = (u8[off + 1] << 16) | dv.getUint16(off + 2, true);
    const parent = dv.getUint32(off + 4, true);
    if (parent !== NO_PARENT && parent >= i) {
      throw new BakedDecodeError(BAKED_ERROR.BadParentOrder, `node #${i} parent=${parent}`);
    }

    const firstStyle = dv.getUint32(off + 8, true);
    const styleCnt = dv.getUint16(off + 12, true);
    const customTypeId = dv.getUint16(off + 14, true);
    const styleEndIdx = firstStyle + styleCnt;
    if (!Number.isSafeInteger(styleEndIdx) || styleEndIdx > styleCount) {
      throw new BakedDecodeError(BAKED_ERROR.OutOfBounds, `node #${i} styles [${firstStyle}..${styleEndIdx})`);
    }

    const styles = [];
    for (let sIdx = firstStyle; sIdx < styleEndIdx; sIdx++) {
      const soff = stylesOffset + sIdx * STYLE_ROW_SIZE;
      const key = dv.getUint16(soff, true);
      if (key >= STYLE_KEY_NAMES.length) {
        throw new BakedDecodeError(BAKED_ERROR.BadStyleKey, `node #${i} style key=${key}`);
      }
      const unit = u8[soff + 2];
      if (unit > UNIT_MAX) {
        throw new BakedDecodeError(BAKED_ERROR.BadStyleUnit, `node #${i} style unit=${unit}`);
      }
      const value = dv.getFloat64(soff + 4, true);
      styles.push({
        key,
        name: STYLE_KEY_NAMES[key],
        unit,
        unitName: UNIT_NAMES[unit] ?? String(unit),
        value,
      });
    }

    const textOff = dv.getUint32(off + 16, true);
    const textLen = dv.getUint32(off + 20, true);
    const text =
      textLen > 0 || TEXT_TAG_SET.has(tag) ? sliceUtf8(u8, stringsOffset, stringsLen, textOff, textLen) : null;

    const floatFirst = dv.getUint32(off + 24, true);
    const floatCnt = dv.getUint32(off + 28, true);
    const floatEndIdx = floatFirst + floatCnt;
    if (!Number.isSafeInteger(floatEndIdx) || floatEndIdx > floatCount) {
      throw new BakedDecodeError(BAKED_ERROR.OutOfBounds, `node #${i} floats [${floatFirst}..${floatEndIdx})`);
    }
    const floats = [];
    for (let fIdx = floatFirst; fIdx < floatEndIdx; fIdx++) {
      floats.push(dv.getFloat32(floatsOffset + fIdx * 4, true));
    }

    const classOff = dv.getUint32(off + 32, true);
    const classLen = dv.getUint32(off + 36, true);
    const className = classLen > 0 ? sliceUtf8(u8, stringsOffset, stringsLen, classOff, classLen) : '';
    const classList = className ? className.trim().split(/\s+/).filter(Boolean) : [];

    const payloadOff = dv.getUint32(off + 40, true);
    const payloadLen = dv.getUint32(off + 44, true);
    const payload = payloadLen > 0 ? sliceUtf8(u8, stringsOffset, stringsLen, payloadOff, payloadLen) : null;

    recordParams(text, i, 'text');
    recordParams(className, i, 'className');
    recordParams(payload, i, 'payload');

    nodes.push({
      index: i,
      kind,
      tag,
      handlers,
      handlerNames: decodeHandlers(handlers),
      parent: parent === NO_PARENT ? null : parent,
      customTypeId,
      text,
      className,
      classList,
      payload,
      floats,
      styles,
      attrs: {},
      children: [],
    });
  }

  for (let aIdx = 0; aIdx < attrCount; aIdx++) {
    const off = attrsOffset + aIdx * ATTR_ROW_SIZE;
    const nodeIdx = dv.getUint32(off, true);
    if (nodeIdx >= nodes.length) {
      throw new BakedDecodeError(BAKED_ERROR.OutOfBounds, `attr #${aIdx} node=${nodeIdx}`);
    }
    const nameOff = dv.getUint32(off + 4, true);
    const nameLen = dv.getUint32(off + 8, true);
    const valOff = dv.getUint32(off + 12, true);
    const valLen = dv.getUint32(off + 16, true);
    if (nameLen === 0) {
      throw new BakedDecodeError(BAKED_ERROR.OutOfBounds, `attr #${aIdx} empty name`);
    }
    const name = sliceUtf8(u8, stringsOffset, stringsLen, nameOff, nameLen);
    const value = sliceUtf8(u8, stringsOffset, stringsLen, valOff, valLen);
    nodes[nodeIdx].attrs[name] = value;
    recordParams(value, nodeIdx, `attr:${name}`);
  }

  const roots = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.parent === null) {
      roots.push(node);
    } else {
      nodes[node.parent].children.push(node);
    }
  }

  const contentBytes = HEADER_SIZE + nodesBytes + stylesBytes + floatsBytes + stringsLen + cssLen + attrsBytes;
  const paddingBytes = Math.max(0, u8.byteLength - contentBytes);

  return {
    header: {
      magic,
      version,
      flags,
      lightOnly: (flags & BAKED_FLAG_LIGHT_ONLY) !== 0,
      nodeCount,
      styleSchema,
      kindTable,
      hbcIdentity,
      hbcIdentityHex: formatHbcHex(hbcIdentity),
      refWidth,
      refHeight,
      nodesOffset,
      stylesOffset,
      floatsOffset,
      floatCount,
      stringsOffset,
      stringsLen,
      styleCount,
      cssOffset,
      cssLen,
      attrsOffset,
      attrCount,
      totalBytes: u8.byteLength,
    },
    sections: {
      header: { offset: 0, bytes: HEADER_SIZE },
      nodes: { offset: nodesOffset, count: nodeCount, bytes: nodesBytes },
      styles: { offset: stylesOffset, count: styleCount, bytes: stylesBytes },
      floats: { offset: floatsOffset, count: floatCount, bytes: floatsBytes },
      strings: { offset: stringsOffset, bytes: stringsLen },
      css: { offset: cssOffset, bytes: cssLen },
      attrs: { offset: attrsOffset, count: attrCount, bytes: attrsBytes },
      paddingBytes,
    },
    nodes,
    roots,
    css,
    params,
  };
}
