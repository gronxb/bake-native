// Full WHATWG Console Standard implementation for native targets (Hermes only wires basic
// log/info/warn/error/debug). Provides %s/%d/%i/%f/%o/%O/%c/%% format specifiers, circular-safe
// value inspection, assert, count/countReset, time/timeLog/timeEnd, group/groupCollapsed/groupEnd,
// trace, table, dir, and clear.

const INSTALLED = Symbol('bake.console.installed');
const DEFAULT_DEPTH = 2;
const MAX_ITEMS = 100;
const MAX_STRING = 10000;
const MAX_TOTAL = 16384;
const IDENT = /^[A-Za-z_$][\w$]*$/;
const ANSI_RE = /\u001b\[[0-9;]*m/g;

const toTag = Object.prototype.toString;
const hasOwn = Object.prototype.hasOwnProperty;
const getOwnPropDesc = Object.getOwnPropertyDescriptor;
const propIsEnum = Object.prototype.propertyIsEnumerable;

const mapSizeGetter = getOwnPropDesc(Map.prototype, 'size')?.get ?? null;
const mapEntries = Map.prototype.entries;
const setSizeGetter = getOwnPropDesc(Set.prototype, 'size')?.get ?? null;
const setEntries = Set.prototype.entries;

const BOXED = { Number, String, Boolean, Symbol };
if (typeof BigInt === 'function') BOXED.BigInt = BigInt;

function hexByte(c) {
  const h = c.charCodeAt(0).toString(16).toUpperCase();
  return h.length < 2 ? '0' + h : h;
}

function escapeChar(c) {
  if (c === '\\') return '\\\\';
  if (c === "'") return "\\'";
  if (c === '\n') return '\\n';
  if (c === '\r') return '\\r';
  if (c === '\t') return '\\t';
  return '\\x' + hexByte(c);
}

function quoteString(s) {
  const cut = s.length > MAX_STRING;
  const out = "'" + (cut ? s.slice(0, MAX_STRING) : s).replace(/[\\'\x00-\x1f\x7f]/g, escapeChar) + "'";
  return cut ? out + '... ' + (s.length - MAX_STRING) + ' more characters' : out;
}

function formatPrimitive(v) {
  if (typeof v === 'string') return quoteString(v);
  if (typeof v === 'number') return v === 0 && 1 / v < 0 ? '-0' : String(v);
  if (typeof v === 'bigint') return String(v) + 'n';
  if (typeof v === 'symbol') return Symbol.prototype.toString.call(v);
  return String(v);
}

function dataValue(o, key) {
  try {
    const d = getOwnPropDesc(o, key);
    return d && !d.get && !d.set ? d.value : undefined;
  } catch {
    return undefined;
  }
}

function constructorName(o) {
  let p;
  try {
    p = Object.getPrototypeOf(o);
  } catch {
    return '';
  }
  if (p === null) return null;
  for (let i = 0; p !== null && i < 32; i++) {
    const ctor = dataValue(p, 'constructor');
    if (typeof ctor === 'function') {
      const name = dataValue(ctor, 'name');
      if (typeof name === 'string' && name) return name;
    }
    try {
      p = Object.getPrototypeOf(p);
    } catch {
      break;
    }
  }
  return '';
}

function functionLabel(f) {
  const name = dataValue(f, 'name');
  let src = '';
  try {
    src = Function.prototype.toString.call(f);
  } catch {}
  if (src.startsWith('class ') || src.startsWith('class{')) {
    return typeof name === 'string' && name ? `[class ${name}]` : '[class (anonymous)]';
  }
  return typeof name === 'string' && name ? `[Function: ${name}]` : '[Function (anonymous)]';
}

function keyText(k) {
  if (typeof k === 'symbol') return '[' + Symbol.prototype.toString.call(k) + ']';
  return IDENT.test(k) ? k : quoteString(k);
}

function ownEnumerableKeys(o, filterFn) {
  const keys = Object.keys(o);
  const symbols = Object.getOwnPropertySymbols(o);
  for (let i = 0; i < symbols.length; i++) {
    if (propIsEnum.call(o, symbols[i])) keys.push(symbols[i]);
  }
  return filterFn ? keys.filter(filterFn) : keys;
}

function isArrayIndexKey(k) {
  return typeof k === 'string' && /^(0|[1-9]\d*)$/.test(k);
}

function errorText(e, top) {
  let stack = dataValue(e, 'stack');
  if (stack === undefined) {
    try {
      stack = e.stack;
    } catch {}
  }
  let name = 'Error';
  let message = '';
  try {
    name = String(e.name);
    message = String(e.message);
  } catch {}
  const head = message ? `${name}: ${message}` : name;
  if (top && typeof stack === 'string' && stack) {
    return stack.indexOf(head) === -1 ? `${head}\n${stack}` : stack;
  }
  return `[${head}]`;
}

function normalizeDepth(rawDepth) {
  if (rawDepth === undefined) return DEFAULT_DEPTH;
  if (rawDepth === null) return Infinity;
  const n = Number(rawDepth);
  if (Number.isNaN(n) || n < 0) return 0;
  if (n === Infinity) return Infinity;
  return Math.floor(n);
}

function pushPart(parts, text, st) {
  if (st.len > MAX_TOTAL) {
    parts.push('...');
    return false;
  }
  st.len += text.length + 2;
  parts.push(text);
  return true;
}

function pushMore(parts, n, one, many, st) {
  if (n > 0) pushPart(parts, `... ${n} more ${n > 1 ? many : one}`, st);
}

function wrapContainer(prefix, open, parts, close) {
  const body = parts.length ? `${open} ${parts.join(', ')} ${close}` : `${open}${close}`;
  return prefix ? `${prefix} ${body}` : body;
}

function formatProperty(o, k, depth, seen, st) {
  const d = getOwnPropDesc(o, k);
  let text;
  if (!d) text = 'undefined';
  else if (d.get && d.set) text = '[Getter/Setter]';
  else if (d.get) text = '[Getter]';
  else if (d.set) text = '[Setter]';
  else text = formatChild(d.value, depth, seen, st);
  return `${keyText(k)}: ${text}`;
}

function addProperties(parts, o, keys, depth, seen, st) {
  for (let i = 0; i < keys.length; i++) {
    if (i >= MAX_ITEMS) {
      pushMore(parts, keys.length - i, 'property', 'properties', st);
      return;
    }
    if (!pushPart(parts, formatProperty(o, keys[i], depth, seen, st), st)) return;
  }
}

function listItems(parts, v, length, depth, seen, st, checkHoles) {
  if (length <= 0) return;
  if (!checkHoles) {
    const shown = Math.min(length, MAX_ITEMS);
    for (let i = 0; i < shown; i++) {
      if (!pushPart(parts, formatChild(v[i], depth, seen, st), st)) return;
    }
    pushMore(parts, length - shown, 'item', 'items', st);
    return;
  }

  // Sparse-safe O(present elements) array traversal: avoids O(length) scans on e.g. `new Array(1e9)`
  // and avoids double-counting empty runs with a trailing `... N more items`.
  const ownKeys = Object.keys(v);
  const indices = [];
  let sorted = true;
  let prevIdx = -1;
  for (let k = 0; k < ownKeys.length; k++) {
    const key = ownKeys[k];
    if (!isArrayIndexKey(key)) continue;
    const idx = Number(key);
    if (idx < length) {
      if (idx < prevIdx) sorted = false;
      prevIdx = idx;
      indices.push(idx);
    }
  }
  if (!sorted) indices.sort((a, b) => a - b);

  let cursor = 0;
  let emitted = 0;
  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k];
    if (emitted >= MAX_ITEMS) {
      pushMore(parts, length - cursor, 'item', 'items', st);
      return;
    }
    if (idx > cursor) {
      const gap = idx - cursor;
      if (!pushPart(parts, `<${gap} empty item${gap > 1 ? 's' : ''}>`, st)) return;
      emitted++;
      cursor = idx;
      if (emitted >= MAX_ITEMS) {
        pushMore(parts, length - cursor, 'item', 'items', st);
        return;
      }
    }
    if (!pushPart(parts, formatChild(v[idx], depth, seen, st), st)) return;
    emitted++;
    cursor = idx + 1;
  }

  if (cursor < length) {
    if (emitted >= MAX_ITEMS) {
      pushMore(parts, length - cursor, 'item', 'items', st);
    } else {
      const gap = length - cursor;
      pushPart(parts, `<${gap} empty item${gap > 1 ? 's' : ''}>`, st);
    }
  }
}

function formatWebValue(v, name, depth, seen, st) {
  if (name === 'URL' && typeof v.href === 'string') {
    return `URL { href: ${quoteString(v.href)} }`;
  }
  if (name === 'URLSearchParams' && typeof v.forEach === 'function') {
    if (depth > st.maxDepth) return '[URLSearchParams]';
    const parts = [];
    let n = 0;
    v.forEach((value, key) => {
      if (n++ < MAX_ITEMS) pushPart(parts, `${quoteString(String(key))} => ${quoteString(String(value))}`, st);
    });
    pushMore(parts, n - MAX_ITEMS, 'item', 'items', st);
    return wrapContainer('URLSearchParams', '{', parts, '}');
  }
  if (
    (name === 'PerformanceEntry' || name === 'PerformanceMark' || name === 'PerformanceMeasure') &&
    typeof v.toJSON === 'function'
  ) {
    if (depth > st.maxDepth) return `[${name}]`;
    let json;
    try {
      json = v.toJSON();
    } catch {
      return null;
    }
    if (json && typeof json === 'object') {
      const parts = [];
      seen.push(v);
      try {
        addProperties(parts, json, ownEnumerableKeys(json), depth + 1, seen, st);
      } finally {
        seen.pop();
      }
      return wrapContainer(name, '{', parts, '}');
    }
  }
  return null;
}

function formatChild(v, depth, seen, st) {
  try {
    return formatValue(v, depth, seen, st);
  } catch (e) {
    if (e instanceof TypeError && /revoked/i.test(e.message)) return '<Revoked Proxy>';
    return '[Uninspectable]';
  }
}

function formatValue(v, depth, seen, st) {
  if (v === null || (typeof v !== 'object' && typeof v !== 'function')) {
    return formatPrimitive(v);
  }
  if (seen.indexOf(v) !== -1) return '[Circular]';

  let tag;
  try {
    tag = toTag.call(v).slice(8, -1);
  } catch (e) {
    if (e instanceof TypeError && /revoked/i.test(e.message)) return '<Revoked Proxy>';
    return '[Uninspectable]';
  }

  const name = constructorName(v);
  let prefix = name === null ? '[Object: null prototype]' : name === 'Object' ? '' : name;
  if (!prefix && tag && tag !== 'Object' && tag !== 'Array') {
    prefix = tag;
  }

  let keys = null;
  if (typeof v === 'function') {
    keys = ownEnumerableKeys(v);
    if (!keys.length || depth > st.maxDepth) return functionLabel(v);
    prefix = functionLabel(v);
  } else if (tag === 'Error' || v instanceof Error) {
    keys = ownEnumerableKeys(v, (k) => k !== 'stack' && k !== 'message');
    const text = errorText(v, depth === 0);
    if (!keys.length || depth > st.maxDepth) return text;
    prefix = text;
  } else if (tag === 'Date') {
    try {
      const t = Date.prototype.getTime.call(v);
      return t !== t ? 'Invalid Date' : Date.prototype.toISOString.call(v);
    } catch {}
  } else if (tag === 'RegExp') {
    try {
      return RegExp.prototype.toString.call(v);
    } catch {}
  } else if (hasOwn.call(BOXED, tag)) {
    try {
      return `[${tag}: ${formatPrimitive(BOXED[tag].prototype.valueOf.call(v))}]`;
    } catch {}
  } else if (tag === 'Promise') {
    return 'Promise { <pending> }';
  } else if (tag === 'WeakMap' || tag === 'WeakSet' || tag === 'WeakRef') {
    return `${tag} { <items unknown> }`;
  } else if (tag === 'ArrayBuffer' || tag === 'SharedArrayBuffer') {
    return `${tag} { byteLength: ${v.byteLength} }`;
  } else if (tag === 'DataView') {
    return `DataView { byteLength: ${v.byteLength}, byteOffset: ${v.byteOffset} }`;
  } else if (tag === 'Map Iterator' || tag === 'Set Iterator') {
    return `[${tag}]`;
  }

  const web = formatWebValue(v, name, depth, seen, st);
  if (web !== null) return web;

  if (depth > st.maxDepth) {
    if (Array.isArray(v)) return '[Array]';
    return `[${prefix || (name === null ? 'Object: null prototype' : 'Object')}]`;
  }

  const parts = [];
  seen.push(v);
  try {
    if (keys) {
      addProperties(parts, v, keys, depth + 1, seen, st);
      return wrapContainer(prefix, '{', parts, '}');
    }
    if (Array.isArray(v)) {
      listItems(parts, v, v.length, depth + 1, seen, st, true);
      addProperties(
        parts,
        v,
        ownEnumerableKeys(v, (k) => !isArrayIndexKey(k)),
        depth + 1,
        seen,
        st,
      );
      return wrapContainer(prefix === 'Array' ? '' : prefix, '[', parts, ']');
    }
    if (ArrayBuffer.isView(v)) {
      listItems(parts, v, v.length, depth + 1, seen, st, false);
      return wrapContainer(`${prefix || tag}(${v.length})`, '[', parts, ']');
    }
    // Check genuine Map/Set via intrinsic prototype getters (avoids triggering overridden .size getters!)
    if (mapSizeGetter) {
      let isGenuineMap = false;
      let size = 0;
      try {
        size = mapSizeGetter.call(v);
        isGenuineMap = true;
      } catch {}
      if (isGenuineMap) {
        const it = mapEntries.call(v);
        let i = 0;
        for (let step = it.next(); !step.done; step = it.next(), i++) {
          if (i >= MAX_ITEMS) break;
          const entry = step.value;
          const text = `${formatChild(entry[0], depth + 1, seen, st)} => ${formatChild(entry[1], depth + 1, seen, st)}`;
          if (!pushPart(parts, text, st)) break;
        }
        pushMore(parts, size - MAX_ITEMS, 'item', 'items', st);
        return wrapContainer(`${prefix || 'Map'}(${size})`, '{', parts, '}');
      }
    }
    if (setSizeGetter) {
      let isGenuineSet = false;
      let size = 0;
      try {
        size = setSizeGetter.call(v);
        isGenuineSet = true;
      } catch {}
      if (isGenuineSet) {
        const it = setEntries.call(v);
        let i = 0;
        for (let step = it.next(); !step.done; step = it.next(), i++) {
          if (i >= MAX_ITEMS) break;
          if (!pushPart(parts, formatChild(step.value[0], depth + 1, seen, st), st)) break;
        }
        pushMore(parts, size - MAX_ITEMS, 'item', 'items', st);
        return wrapContainer(`${prefix || 'Set'}(${size})`, '{', parts, '}');
      }
    }

    addProperties(parts, v, ownEnumerableKeys(v), depth + 1, seen, st);
    return wrapContainer(prefix, '{', parts, '}');
  } finally {
    seen.pop();
  }
}

export function inspectValue(v, opts = {}) {
  const maxDepth = normalizeDepth(opts.depth);
  let out;
  try {
    out = formatValue(v, 0, [], { len: 0, maxDepth });
  } catch (e) {
    if (e instanceof TypeError && /revoked/i.test(e.message)) return '<Revoked Proxy>';
    try {
      out = String(v);
    } catch {
      out = '[Uninspectable]';
    }
  }
  return out.length > MAX_TOTAL ? `${out.slice(0, MAX_TOTAL)}... ${out.length - MAX_TOTAL} more characters` : out;
}

function formatTopLevelArg(v, opts) {
  if (typeof v === 'string') return v;
  return inspectValue(v, opts);
}

function formatSpecifier(spec, val, opts) {
  switch (spec) {
    case 's':
      if (typeof val === 'symbol') return Symbol.prototype.toString.call(val);
      try {
        return String(val);
      } catch {
        return inspectValue(val, opts);
      }
    case 'd':
    case 'i':
      if (typeof val === 'symbol') return 'NaN';
      try {
        return String(parseInt(val, 10));
      } catch {
        return 'NaN';
      }
    case 'f':
      if (typeof val === 'symbol') return 'NaN';
      try {
        return String(parseFloat(val));
      } catch {
        return 'NaN';
      }
    case 'o':
    case 'O':
      return inspectValue(val, opts);
    case 'c':
      return '';
    default:
      return null;
  }
}

/**
 * Formats arguments per WHATWG Console Standard §2.2.1 (`Formatter`).
 * Supports %s, %d, %i, %f, %o, %O, %c, and %% escape.
 */
export function formatConsoleArgs(args, opts = {}) {
  if (!args || args.length === 0) return '';
  if (args.length === 1) return formatTopLevelArg(args[0], opts);

  const first = args[0];
  if (typeof first !== 'string') {
    const parts = [];
    for (let i = 0; i < args.length; i++) {
      parts.push(formatTopLevelArg(args[i], opts));
    }
    return parts.join(' ');
  }

  let out = '';
  let argIndex = 1;
  let i = 0;
  while (i < first.length) {
    if (first[i] === '%' && i + 1 < first.length) {
      const next = first[i + 1];
      if (next === '%') {
        out += '%';
        i += 2;
        continue;
      }
      if (
        argIndex < args.length &&
        (next === 's' || next === 'd' || next === 'i' || next === 'f' || next === 'o' || next === 'O' || next === 'c')
      ) {
        out += formatSpecifier(next, args[argIndex++], opts);
        i += 2;
        continue;
      }
    }
    out += first[i++];
  }

  if (argIndex < args.length) {
    const rest = [out];
    for (let j = argIndex; j < args.length; j++) {
      rest.push(formatTopLevelArg(args[j], opts));
    }
    return rest.join(' ');
  }
  return out;
}

// ------------------------------------------------------------------ console.table

function visibleWidth(str) {
  return str.replace(ANSI_RE, '').length;
}

function padCell(str, width) {
  const pad = Math.max(0, width - visibleWidth(str));
  return str + ' '.repeat(pad);
}

function isExpandableTableRow(val) {
  if (val === null || typeof val !== 'object') return false;
  try {
    if (Array.isArray(val)) return true;
    const tag = toTag.call(val).slice(8, -1);
    if (
      tag === 'Date' ||
      tag === 'RegExp' ||
      tag === 'Map' ||
      tag === 'Set' ||
      tag === 'Promise' ||
      tag === 'WeakMap' ||
      tag === 'WeakSet' ||
      tag === 'ArrayBuffer' ||
      tag === 'SharedArrayBuffer' ||
      tag === 'DataView' ||
      tag === 'Error' ||
      val instanceof Error ||
      hasOwn.call(BOXED, tag) ||
      ArrayBuffer.isView(val)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function formatTableCell(val) {
  if (val === undefined) return 'undefined';
  if (val !== null && typeof val === 'object') {
    try {
      const tag = toTag.call(val).slice(8, -1);
      if (tag === 'Error' || val instanceof Error) {
        return errorText(val, false);
      }
    } catch (e) {
      if (e instanceof TypeError && /revoked/i.test(e.message)) return '<Revoked Proxy>';
    }
  }
  return inspectValue(val, { depth: 0 });
}

/**
 * Formats tabular data into an aligned Unicode box-drawing table.
 * Reads every property/getter/iterator at most once.
 * Returns `null` when `tabularData` is a primitive or non-tabular built-in (caller falls back to console.log).
 */
export function formatConsoleTable(tabularData, properties) {
  if (properties !== undefined && !Array.isArray(properties)) {
    throw new TypeError('The "properties" argument must be an instance of Array.');
  }
  if (tabularData === null || typeof tabularData !== 'object') {
    return null;
  }

  let topTag;
  try {
    topTag = toTag.call(tabularData).slice(8, -1);
    if (
      topTag === 'Date' ||
      topTag === 'RegExp' ||
      topTag === 'Error' ||
      topTag === 'Promise' ||
      topTag === 'WeakMap' ||
      topTag === 'WeakSet' ||
      tabularData instanceof Error
    ) {
      return null;
    }
  } catch {
    return null;
  }

  const filterCols = properties !== undefined ? properties.map((p) => String(p)) : null;
  const columns = filterCols ? [...new Set(filterCols)] : [];
  const colSet = new Set(columns);
  const rows = []; // { index: string, cells: Map<string, string> }

  const ensureColumn = (col) => {
    if (!colSet.has(col)) {
      colSet.add(col);
      columns.push(col);
    }
  };

  const addRowFromValue = (indexLabel, rowVal) => {
    const cells = new Map();
    if (isExpandableTableRow(rowVal)) {
      if (filterCols !== null) {
        for (let i = 0; i < columns.length; i++) {
          const col = columns[i];
          if (hasOwn.call(rowVal, col)) {
            cells.set(col, formatTableCell(rowVal[col]));
          }
        }
      } else {
        const keys = Object.keys(rowVal);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          ensureColumn(k);
          cells.set(k, formatTableCell(rowVal[k]));
        }
      }
    } else if (filterCols === null || colSet.has('Values')) {
      ensureColumn('Values');
      cells.set('Values', formatTableCell(rowVal));
    }
    rows.push({ index: String(indexLabel), cells });
  };

  let handled = false;

  // Map
  if (mapSizeGetter) {
    let isGenuineMap = false;
    try {
      mapSizeGetter.call(tabularData);
      isGenuineMap = true;
    } catch {}
    if (isGenuineMap) {
      handled = true;
      if (filterCols === null) {
        ensureColumn('Key');
        ensureColumn('Values');
      }
      let idx = 0;
      const it = mapEntries.call(tabularData);
      for (let step = it.next(); !step.done; step = it.next(), idx++) {
        const [k, v] = step.value;
        const cells = new Map();
        if (filterCols === null || colSet.has('Key')) cells.set('Key', formatTableCell(k));
        if (filterCols === null || colSet.has('Values')) cells.set('Values', formatTableCell(v));
        rows.push({ index: String(idx), cells });
      }
    }
  }

  // Set
  if (!handled && setSizeGetter) {
    let isGenuineSet = false;
    try {
      setSizeGetter.call(tabularData);
      isGenuineSet = true;
    } catch {}
    if (isGenuineSet) {
      handled = true;
      let idx = 0;
      const it = setEntries.call(tabularData);
      for (let step = it.next(); !step.done; step = it.next(), idx++) {
        addRowFromValue(idx, step.value[0]);
      }
    }
  }

  // Array
  if (!handled && Array.isArray(tabularData)) {
    handled = true;
    for (let i = 0; i < tabularData.length; i++) {
      if (!hasOwn.call(tabularData, i)) continue;
      addRowFromValue(i, tabularData[i]);
    }
  }

  // Headers or other iterable (e.g. generator)
  if (!handled && typeof tabularData[Symbol.iterator] === 'function') {
    handled = true;
    const tag = toTag.call(tabularData).slice(8, -1);
    if (tag === 'Headers') {
      for (const [k, v] of tabularData) {
        addRowFromValue(k, v);
      }
    } else {
      let idx = 0;
      for (const item of tabularData) {
        addRowFromValue(idx++, item);
      }
    }
  }

  // Plain object / class instance
  if (!handled) {
    const keys = Object.keys(tabularData);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      addRowFromValue(k, tabularData[k]);
    }
  }

  const headers = ['(index)', ...columns];
  const widths = headers.map((h) => visibleWidth(h));

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    widths[0] = Math.max(widths[0], visibleWidth(row.index));
    for (let c = 0; c < columns.length; c++) {
      const cell = row.cells.get(columns[c]) ?? '';
      widths[c + 1] = Math.max(widths[c + 1], visibleWidth(cell));
    }
  }

  const border = (left, mid, right) => left + widths.map((w) => '─'.repeat(w + 2)).join(mid) + right;

  const formatRow = (values) => '│' + values.map((val, idx) => ` ${padCell(val, widths[idx])} `).join('│') + '│';

  const lines = [border('┌', '┬', '┐'), formatRow(headers), border('├', '┼', '┤')];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const vals = [row.index];
    for (let c = 0; c < columns.length; c++) {
      vals.push(row.cells.get(columns[c]) ?? '');
    }
    lines.push(formatRow(vals));
  }
  lines.push(border('└', '┴', '┘'));
  return lines.join('\n');
}

// ------------------------------------------------------------------ createConsole

function formatDurationMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0';
  return Number(ms.toFixed(3)).toString();
}

function captureStackTrace() {
  const err = new Error();
  const stack = typeof err.stack === 'string' ? err.stack : '';
  if (!stack) return '';
  const lines = stack.split('\n');
  // Drop the leading "Error" header and internal captureStackTrace / trace frames.
  let start = 0;
  if (lines.length > 0 && /^Error\b/.test(lines[0].trim())) start = 1;
  while (
    start < lines.length &&
    (lines[start].includes('captureStackTrace') || lines[start].includes('web-console.js'))
  ) {
    start++;
  }
  return lines.slice(start).join('\n');
}

function validateGroupIndentation(raw) {
  if (raw === undefined) return 2;
  if (typeof raw !== 'number') {
    const err = new TypeError(`The "groupIndentation" property must be of type number. Received type ${typeof raw}`);
    err.code = 'ERR_INVALID_ARG_TYPE';
    throw err;
  }
  if (!Number.isInteger(raw)) {
    const err = new RangeError(
      `The value of "groupIndentation" is out of range. It must be an integer. Received ${raw}`,
    );
    err.code = 'ERR_OUT_OF_RANGE';
    throw err;
  }
  if (raw < 0 || raw > 1000) {
    const err = new RangeError(
      `The value of "groupIndentation" is out of range. It must be >= 0 && <= 1000. Received ${raw}`,
    );
    err.code = 'ERR_OUT_OF_RANGE';
    throw err;
  }
  return raw;
}

export function createConsole(sink = {}, opts = {}) {
  const noop = () => {};
  const emitLog = typeof sink.log === 'function' ? sink.log : noop;
  const emitDebug = typeof sink.debug === 'function' ? sink.debug : emitLog;
  const emitInfo = typeof sink.info === 'function' ? sink.info : emitLog;
  const emitWarn = typeof sink.warn === 'function' ? sink.warn : emitLog;
  const emitError = typeof sink.error === 'function' ? sink.error : emitLog;
  const emitTrace = typeof sink.trace === 'function' ? sink.trace : emitLog;
  const emitClear = typeof sink.clear === 'function' ? sink.clear : noop;

  const groupIndentation = validateGroupIndentation(opts.groupIndentation);
  const indentUnit = ' '.repeat(groupIndentation);

  const now =
    typeof opts.now === 'function'
      ? opts.now
      : () => (typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now());

  let groupDepth = 0;
  const counts = new Map();
  const timers = new Map();

  function prefixLines(text) {
    if (groupDepth <= 0 || groupIndentation === 0) return text;
    const pad = indentUnit.repeat(groupDepth);
    return text
      .split('\n')
      .map((line) => pad + line)
      .join('\n');
  }

  function log(...args) {
    emitLog(prefixLines(formatConsoleArgs(args)));
  }

  function debug(...args) {
    emitDebug(prefixLines(formatConsoleArgs(args)));
  }

  function info(...args) {
    emitInfo(prefixLines(formatConsoleArgs(args)));
  }

  function warn(...args) {
    emitWarn(prefixLines(formatConsoleArgs(args)));
  }

  function error(...args) {
    emitError(prefixLines(formatConsoleArgs(args)));
  }

  function assert(condition = false, ...data) {
    if (condition) return;
    if (data.length === 0) {
      emitError(prefixLines('Assertion failed'));
      return;
    }
    if (typeof data[0] === 'string') {
      const next = [`Assertion failed: ${data[0]}`, ...data.slice(1)];
      emitError(prefixLines(formatConsoleArgs(next)));
    } else {
      emitError(prefixLines(`Assertion failed ${formatConsoleArgs(data)}`));
    }
  }

  function count(label = 'default') {
    const key = String(label);
    const next = (counts.get(key) || 0) + 1;
    counts.set(key, next);
    emitLog(prefixLines(`${key}: ${next}`));
  }

  function countReset(label = 'default') {
    const key = String(label);
    if (counts.has(key)) {
      counts.delete(key);
    } else {
      emitWarn(prefixLines(`Count for '${key}' does not exist`));
    }
  }

  function time(label = 'default') {
    const key = String(label);
    if (timers.has(key)) {
      emitWarn(prefixLines(`Timer '${key}' already exists`));
      return;
    }
    timers.set(key, now());
  }

  function timeLog(label = 'default', ...data) {
    const key = String(label);
    if (!timers.has(key)) {
      emitWarn(prefixLines(`Timer '${key}' does not exist`));
      return;
    }
    const elapsed = Math.max(0, now() - timers.get(key));
    const head = `${key}: ${formatDurationMs(elapsed)}ms`;
    if (data.length === 0) {
      emitLog(prefixLines(head));
      return;
    }
    // Per WHATWG Console §1.1.12, extra args are printed after the duration without %s formatting.
    const formatted = data.map((v) => formatTopLevelArg(v)).join(' ');
    emitLog(prefixLines(`${head} ${formatted}`));
  }

  function timeEnd(label = 'default') {
    const key = String(label);
    if (!timers.has(key)) {
      emitWarn(prefixLines(`Timer '${key}' does not exist`));
      return;
    }
    const elapsed = Math.max(0, now() - timers.get(key));
    timers.delete(key);
    emitLog(prefixLines(`${key}: ${formatDurationMs(elapsed)}ms`));
  }

  function group(...data) {
    if (data.length > 0) {
      emitLog(prefixLines(formatConsoleArgs(data)));
    }
    groupDepth++;
  }

  function groupCollapsed(...data) {
    if (data.length > 0) {
      emitLog(prefixLines(formatConsoleArgs(data)));
    }
    groupDepth++;
  }

  function groupEnd() {
    if (groupDepth > 0) groupDepth--;
  }

  function trace(...data) {
    const header = data.length > 0 ? `Trace: ${formatConsoleArgs(data)}` : 'Trace';
    const frames = captureStackTrace();
    emitTrace(prefixLines(frames ? `${header}\n${frames}` : header));
  }

  function table(tabularData, properties) {
    const rendered = formatConsoleTable(tabularData, properties);
    if (rendered === null) {
      log(tabularData);
    } else {
      emitLog(prefixLines(rendered));
    }
  }

  function dir(item, options) {
    const depth = options && typeof options === 'object' ? normalizeDepth(options.depth) : DEFAULT_DEPTH;
    emitLog(prefixLines(inspectValue(item, { depth })));
  }

  function clear() {
    groupDepth = 0;
    emitClear();
  }

  return {
    log,
    debug,
    info,
    warn,
    error,
    assert,
    count,
    countReset,
    time,
    timeLog,
    timeEnd,
    group,
    groupCollapsed,
    groupEnd,
    trace,
    table,
    dir,
    clear,
  };
}

export function installWebConsole(g) {
  const existing = g.console;
  if (existing && existing[INSTALLED]) {
    return existing;
  }

  const bindIfFn = (obj, key) => (obj && typeof obj[key] === 'function' ? obj[key].bind(obj) : undefined);
  const sink = {
    log: bindIfFn(existing, 'log'),
    debug: bindIfFn(existing, 'debug'),
    info: bindIfFn(existing, 'info'),
    warn: bindIfFn(existing, 'warn'),
    error: bindIfFn(existing, 'error'),
    clear: bindIfFn(existing, 'clear'),
  };

  const enhanced = createConsole(sink, {
    now: () => (typeof g.performance?.now === 'function' ? g.performance.now() : Date.now()),
  });

  if (!existing || typeof existing !== 'object') {
    Object.defineProperty(enhanced, INSTALLED, { value: true });
    Object.defineProperty(g, 'console', {
      value: enhanced,
      writable: true,
      configurable: true,
      enumerable: false,
    });
    return enhanced;
  }

  for (const key of Object.keys(enhanced)) {
    existing[key] = enhanced[key];
  }
  Object.defineProperty(existing, INSTALLED, { value: true });
  return existing;
}
