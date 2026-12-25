// Binary `.baked` writer and HBC identity calculator.
// Byte-for-byte identical to `native/rust/crates/bake-core/src/baked.rs`.

import { KIND_TABLE_VERSION, STYLE_SCHEMA_VERSION, TAG_ID, UNIT_UNSET } from './style-keys.js';

export const BAKED_MAGIC = 0x42324e42; // little-endian file magic of binary `.baked`
export const BAKED_VERSION = 2;
/** Header flag: the first render read the color scheme and drew the light one. The core refuses the file in dark. */
export const BAKED_FLAG_LIGHT_ONLY = 1;
export const HEADER_SIZE = 80;
export const NODE_ROW_SIZE = 48;
export const STYLE_ROW_SIZE = 12;
const ATTR_ROW_SIZE = 20;
export const NO_PARENT = 0xffffffff;

const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x00000100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

const encoder = new TextEncoder();

export function computeHbcIdentity(hbcBytes) {
  if (!hbcBytes || hbcBytes.length < 20) return 0n;
  const start = hbcBytes.length - 20;
  let hash = FNV_OFFSET_BASIS;
  for (let i = start; i < hbcBytes.length; i++) {
    hash ^= BigInt(hbcBytes[i]);
    hash = (hash * FNV_PRIME) & MASK_64;
  }
  return hash;
}

function align4(n) {
  return (n + 3) & ~3;
}

/** A row keeps the 24-bit handler mask in three bytes: bits 16 to 23, then the low 16 bits. */
function writeHandlers(dv, off, mask) {
  if (mask >>> 24 !== 0) throw new RangeError('Baked handler mask over 24 bits: ' + mask);
  dv.setUint8(off, mask >>> 16);
  dv.setUint16(off + 1, mask & 0xffff, true);
}

/**
 * Encode a recorded `__bn` mock tree into a `Uint8Array` `.baked` binary buffer.
 */
export function encodeBaked(rootNode, options = {}) {
  const { cssSource = '', flags = 0, hbcIdentity = 0n, refWidth = 390, refHeight = 844 } = options;

  const rows = [];
  const styles = [];
  const floats = [];
  const stringChunks = [];
  const attrs = [];
  let stringLen = 0;

  function pushStr(str) {
    if (!str) return [0, 0];
    const bytes = encoder.encode(str);
    if (bytes.length === 0) return [0, 0];
    const off = stringLen;
    stringChunks.push(bytes);
    stringLen += bytes.length;
    return [off, bytes.length];
  }

  function visit(node, parentRow) {
    const myRow = rows.length;
    const firstStyle = styles.length;
    // Sort style entries by numeric key ascending (matching Rust StyleSpecified)
    if (node.styles instanceof Map) {
      const entries = Array.from(node.styles.entries()).sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < entries.length; i++) {
        const [key, entry] = entries[i];
        if (entry.unit !== UNIT_UNSET) {
          styles.push([key, entry.unit, entry.value]);
        }
      }
    } else if (Array.isArray(node.styles)) {
      const entries = [...node.styles].sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < entries.length; i++) {
        const [key, value, unit = 0] = entries[i];
        if (unit !== UNIT_UNSET) {
          styles.push([key, unit, value]);
        }
      }
    }
    const styleCount = styles.length - firstStyle;
    if (styleCount > 0xffff) throw new RangeError('baked style count ' + styleCount + ' does not fit in 16 bits');

    const [textOffset, textLen] = pushStr(node.text || '');

    let floatFirst = 0;
    let floatCount = 0;
    if (node.floats && node.floats.length > 0) {
      floatFirst = floats.length;
      floatCount = node.floats.length;
      for (let i = 0; i < node.floats.length; i++) {
        floats.push(node.floats[i]);
      }
    }

    const [classOffset, classLen] = pushStr(node.className || '');
    if (!Number.isInteger(node.kind) || node.kind < 0 || node.kind > TAG_ID.Root) {
      throw new RangeError('Unknown baked kind ' + node.kind);
    }
    const customTypeId = node.customTypeId ?? 0;
    if (!Number.isInteger(customTypeId) || customTypeId < 0 || customTypeId > 0xffff) {
      throw new RangeError('Invalid baked custom type ' + customTypeId);
    }
    const payloadStr = node.imageSrc || node.customPayload || '';
    const [payloadOffset, payloadLen] = pushStr(payloadStr);

    rows.push({
      kind: node.kind,
      handlers: node.handlers || 0,
      parent: parentRow >>> 0,
      firstStyle,
      styleCount,
      customTypeId,
      textOffset,
      textLen,
      floatFirst,
      floatCount,
      classOffset,
      classLen,
      payloadOffset,
      payloadLen,
    });

    if (node.attrs instanceof Map && node.attrs.size > 0) {
      const normalized = new Map();
      for (const [rawKey, rawVal] of node.attrs) {
        if (!rawKey) continue;
        const raw = String(rawKey);
        const lower = raw.toLowerCase();
        if (lower === 'class' || lower === 'classname') continue;
        // Preserve exact attribute case on `<svg>` (e.g. `viewBox`) to match Rust `Node::set_attr`.
        const key = node.kind === TAG_ID.Svg && lower !== 'id' ? raw : lower;
        normalized.set(key, rawVal == null ? '' : String(rawVal));
      }
      const sorted = Array.from(normalized.entries()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      for (let i = 0; i < sorted.length; i++) {
        const [k, v] = sorted[i];
        const [nameOffset, nameLen] = pushStr(k);
        const [valueOffset, valueLen] = pushStr(v);
        attrs.push({
          nodeIndex: myRow,
          nameOffset,
          nameLen,
          valueOffset,
          valueLen,
        });
      }
    }

    if (node.children) {
      for (let i = 0; i < node.children.length; i++) {
        visit(node.children[i], myRow);
      }
    }
  }

  for (let i = 0; i < rootNode.children.length; i++) {
    visit(rootNode.children[i], NO_PARENT);
  }

  const cssBytes = cssSource ? encoder.encode(cssSource) : new Uint8Array(0);
  const nodesOffset = HEADER_SIZE;
  const stylesOffset = align4(nodesOffset + rows.length * NODE_ROW_SIZE);
  const floatsOffset = align4(stylesOffset + styles.length * STYLE_ROW_SIZE);
  const stringsOffset = align4(floatsOffset + floats.length * 4);
  const cssOffset = align4(stringsOffset + stringLen);
  const attrsOffset = attrs.length > 0 ? align4(cssOffset + cssBytes.length) : 0;
  const totalSize =
    attrs.length > 0 ? align4(attrsOffset + attrs.length * ATTR_ROW_SIZE) : align4(cssOffset + cssBytes.length);

  const buf = new ArrayBuffer(totalSize);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);

  // Header (80 B)
  dv.setUint32(0, BAKED_MAGIC, true);
  dv.setUint16(4, BAKED_VERSION, true);
  dv.setUint16(6, flags, true);
  dv.setUint32(8, rows.length, true);
  dv.setUint16(12, STYLE_SCHEMA_VERSION, true);
  dv.setUint16(14, KIND_TABLE_VERSION, true);
  dv.setBigUint64(16, BigInt(hbcIdentity), true);
  dv.setFloat32(24, refWidth, true);
  dv.setFloat32(28, refHeight, true);
  dv.setUint32(32, nodesOffset, true);
  dv.setUint32(36, stylesOffset, true);
  dv.setUint32(40, floatsOffset, true);
  dv.setUint32(44, floats.length, true);
  dv.setUint32(48, stringsOffset, true);
  dv.setUint32(52, stringLen, true);
  dv.setUint32(56, styles.length, true);
  dv.setUint32(60, cssOffset, true);
  dv.setUint32(64, cssBytes.length, true);
  dv.setUint32(68, attrsOffset, true);
  dv.setUint32(72, attrs.length, true);

  // Nodes (48 B each)
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const off = nodesOffset + i * NODE_ROW_SIZE;
    dv.setUint8(off, r.kind);
    writeHandlers(dv, off + 1, r.handlers);
    dv.setUint32(off + 4, r.parent, true);
    dv.setUint32(off + 8, r.firstStyle, true);
    dv.setUint16(off + 12, r.styleCount, true);
    dv.setUint16(off + 14, r.customTypeId, true);
    dv.setUint32(off + 16, r.textOffset, true);
    dv.setUint32(off + 20, r.textLen, true);
    dv.setUint32(off + 24, r.floatFirst, true);
    dv.setUint32(off + 28, r.floatCount, true);
    dv.setUint32(off + 32, r.classOffset, true);
    dv.setUint32(off + 36, r.classLen, true);
    dv.setUint32(off + 40, r.payloadOffset, true);
    dv.setUint32(off + 44, r.payloadLen, true);
  }

  // Styles (12 B each)
  for (let i = 0; i < styles.length; i++) {
    const [key, unit, val] = styles[i];
    const off = stylesOffset + i * STYLE_ROW_SIZE;
    dv.setUint16(off, key, true);
    dv.setUint8(off + 2, unit);
    dv.setUint8(off + 3, 0);
    dv.setFloat64(off + 4, val, true);
  }

  // Floats
  for (let i = 0; i < floats.length; i++) {
    dv.setFloat32(floatsOffset + i * 4, floats[i], true);
  }

  // Strings
  let pos = stringsOffset;
  for (let i = 0; i < stringChunks.length; i++) {
    u8.set(stringChunks[i], pos);
    pos += stringChunks[i].length;
  }

  // Embedded CSS
  if (cssBytes.length > 0) {
    u8.set(cssBytes, cssOffset);
  }

  // Node attributes (20 B each)
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    const off = attrsOffset + i * ATTR_ROW_SIZE;
    dv.setUint32(off, a.nodeIndex, true);
    dv.setUint32(off + 4, a.nameOffset, true);
    dv.setUint32(off + 8, a.nameLen, true);
    dv.setUint32(off + 12, a.valueOffset, true);
    dv.setUint32(off + 16, a.valueLen, true);
  }

  return u8;
}
