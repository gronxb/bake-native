#ifndef BAKE_CONSOLE_FORMAT_H
#define BAKE_CONSOLE_FORMAT_H

// Terminal formatting for console.{log,info,warn,error,debug} in every Hermes runtime (the app's
// and each Web Worker's). The native console joins its arguments into one line for the host's log
// sink (the `ios│` / `mac│` lines of `bake dev`). Strings pass through unchanged; every other value
// goes through kConsoleFormatSource, a node util.inspect-like formatter: single line, depth 2,
// 100 items per container, 10000 characters per nested string, about 16 KiB per argument, cycles
// shown as [Circular], accessors shown as [Getter] without running them.
//
// kConsoleFormatSource is the formatter's only copy. tests/native-console/console-format.test.ts
// evaluates it in Node and checks its output; the bake-jsi tests check the native wiring.

#include <memory>
#include <string>

#include <jsi/jsi.h>

namespace bake {

inline constexpr const char *kConsoleInspectGlobal = "__bakeConsoleInspect";

// Kept under 16 KiB: MSVC rejects longer string literals.
inline constexpr const char kConsoleFormatSource[] = R"JS((function (g) {
  if (typeof g.__bakeConsoleInspect === 'function') return;
  var MAX_DEPTH = 2;
  var MAX_ITEMS = 100;
  var MAX_STRING = 10000;
  var MAX_TOTAL = 16384;
  var IDENT = /^[A-Za-z_$][\w$]*$/;
  var toTag = Object.prototype.toString;
  var hasOwn = Object.prototype.hasOwnProperty;
  var BOXED = { Number: Number, String: String, Boolean: Boolean, Symbol: Symbol };
  if (typeof BigInt === 'function') BOXED.BigInt = BigInt;

  function hex(c) {
    var h = c.charCodeAt(0).toString(16).toUpperCase();
    return h.length < 2 ? '0' + h : h;
  }
  function escapeChar(c) {
    if (c === '\\') return '\\\\';
    if (c === "'") return "\\'";
    if (c === '\n') return '\\n';
    if (c === '\r') return '\\r';
    if (c === '\t') return '\\t';
    return '\\x' + hex(c);
  }
  function quote(s) {
    var cut = s.length > MAX_STRING;
    var out = "'" + (cut ? s.slice(0, MAX_STRING) : s).replace(/[\\'\x00-\x1f\x7f]/g, escapeChar) + "'";
    return cut ? out + '... ' + (s.length - MAX_STRING) + ' more characters' : out;
  }
  function primitive(v) {
    if (typeof v === 'string') return quote(v);
    if (typeof v === 'number') return v === 0 && 1 / v < 0 ? '-0' : String(v);
    if (typeof v === 'bigint') return String(v) + 'n';
    if (typeof v === 'symbol') return Symbol.prototype.toString.call(v);
    return String(v);
  }
  function dataValue(o, key) {
    var d = Object.getOwnPropertyDescriptor(o, key);
    return d && !d.get && !d.set ? d.value : undefined;
  }
  function protoOf(o) {
    return Object.getPrototypeOf(o);
  }
  // The name of the constructor on the nearest prototype, '' when unknown, null for a null prototype.
  function constructorName(o) {
    var p = protoOf(o);
    if (p === null) return null;
    for (var i = 0; p !== null && i < 32; i++, p = protoOf(p)) {
      var ctor = dataValue(p, 'constructor');
      if (typeof ctor === 'function') {
        var name = dataValue(ctor, 'name');
        if (typeof name === 'string' && name) return name;
      }
    }
    return '';
  }
  function functionName(f) {
    var name = dataValue(f, 'name');
    return typeof name === 'string' && name ? '[Function: ' + name + ']' : '[Function (anonymous)]';
  }
  function keyText(k) {
    if (typeof k === 'symbol') return '[' + Symbol.prototype.toString.call(k) + ']';
    return IDENT.test(k) ? k : quote(k);
  }
  function ownKeys(o, skip) {
    var keys = Object.keys(o);
    var symbols = Object.getOwnPropertySymbols(o);
    for (var i = 0; i < symbols.length; i++) {
      if (Object.prototype.propertyIsEnumerable.call(o, symbols[i])) keys.push(symbols[i]);
    }
    return skip ? keys.filter(skip) : keys;
  }
  function property(o, k, depth, seen, st) {
    var d = Object.getOwnPropertyDescriptor(o, k);
    var text;
    if (!d) text = 'undefined';
    else if (d.get && d.set) text = '[Getter/Setter]';
    else if (d.get) text = '[Getter]';
    else if (d.set) text = '[Setter]';
    else text = child(d.value, depth, seen, st);
    return keyText(k) + ': ' + text;
  }
  function child(v, depth, seen, st) {
    try {
      return format(v, depth, seen, st);
    } catch (_e) {
      return '[Uninspectable]';
    }
  }
  // Appends one part, or '...' once the line has reached MAX_TOTAL. Returns false to stop.
  function push(parts, text, st) {
    if (st.len > MAX_TOTAL) {
      parts.push('...');
      return false;
    }
    st.len += text.length + 2;
    parts.push(text);
    return true;
  }
  function more(parts, n, one, many, st) {
    if (n > 0) push(parts, '... ' + n + ' more ' + (n > 1 ? many : one), st);
  }
  function wrap(prefix, open, parts, close) {
    var body = parts.length ? open + ' ' + parts.join(', ') + ' ' + close : open + close;
    return prefix ? prefix + ' ' + body : body;
  }
  function addProps(parts, o, keys, depth, seen, st) {
    for (var i = 0; i < keys.length; i++) {
      if (i >= MAX_ITEMS) return more(parts, keys.length - i, 'property', 'properties', st);
      if (!push(parts, property(o, keys[i], depth, seen, st), st)) return;
    }
  }
  function isIndex(k) {
    return typeof k === 'string' && /^(0|[1-9]\d*)$/.test(k);
  }
  function listItems(parts, v, length, depth, seen, st, holes) {
    if (!holes) {
      var shown = Math.min(length, MAX_ITEMS);
      for (var i = 0; i < shown; i++) {
        if (!push(parts, child(v[i], depth, seen, st), st)) return;
      }
      more(parts, length - shown, 'item', 'items', st);
      return;
    }
    if (length === 0) return;
    var keys = Object.keys(v);
    var pos = 0;
    var entries = 0;
    for (var ki = 0; ki < keys.length; ki++) {
      var k = keys[ki];
      if (!isIndex(k)) break;
      var idx = Number(k);
      if (idx >= length) break;
      if (idx > pos) {
        if (entries >= MAX_ITEMS) return more(parts, length - pos, 'item', 'items', st);
        var gap = idx - pos;
        if (!push(parts, '<' + gap + ' empty item' + (gap > 1 ? 's' : '') + '>', st)) return;
        entries++;
        pos = idx;
      }
      if (entries >= MAX_ITEMS) return more(parts, length - pos, 'item', 'items', st);
      if (!push(parts, child(v[idx], depth, seen, st), st)) return;
      entries++;
      pos = idx + 1;
    }
    if (pos < length) {
      if (entries >= MAX_ITEMS) return more(parts, length - pos, 'item', 'items', st);
      var tail = length - pos;
      push(parts, '<' + tail + ' empty item' + (tail > 1 ? 's' : '') + '>', st);
    }
  }
  function errorText(e, top) {
    var stack = dataValue(e, 'stack');
    if (stack === undefined) {
      try {
        stack = e.stack;
      } catch (_e) {}
    }
    var name = 'Error';
    var message = '';
    try {
      name = String(e.name);
      message = String(e.message);
    } catch (_e) {}
    var head = message ? name + ': ' + message : name;
    if (top && typeof stack === 'string' && stack) return stack.indexOf(head) === -1 ? head + '\n' + stack : stack;
    return '[' + head + ']';
  }
  function iterate(it, cb) {
    for (var i = 0, step = it.next(); !step.done; step = it.next(), i++) {
      if (cb(step.value, i) === false) return;
    }
  }

  // URL and URLSearchParams keep their state behind a symbol: show what they hold instead.
  function webValue(v, name, depth, seen, st) {
    if (name === 'URL' && typeof v.href === 'string') return "URL { href: " + quote(v.href) + " }";
    if (name !== 'URLSearchParams' || typeof v.forEach !== 'function') return null;
    if (depth > MAX_DEPTH) return '[URLSearchParams]';
    var parts = [];
    var n = 0;
    v.forEach(function (value, key) {
      if (n++ < MAX_ITEMS) push(parts, quote(String(key)) + ' => ' + quote(String(value)), st);
    });
    more(parts, n - MAX_ITEMS, 'item', 'items', st);
    return wrap('URLSearchParams', '{', parts, '}');
  }

  function format(v, depth, seen, st) {
    if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return primitive(v);
    if (seen.indexOf(v) !== -1) return '[Circular]';
    var tag = toTag.call(v).slice(8, -1);
    var name = constructorName(v);
    var prefix = name === null ? '[Object: null prototype]' : name === 'Object' ? '' : name;
    var parts = [];
    var keys;
    if (typeof v === 'function') {
      keys = ownKeys(v);
      if (!keys.length || depth > MAX_DEPTH) return functionName(v);
      prefix = functionName(v);
    } else if (tag === 'Error' || v instanceof Error) {
      keys = ownKeys(v, function (k) {
        return k !== 'stack' && k !== 'message';
      });
      var text = errorText(v, depth === 0);
      if (!keys.length || depth > MAX_DEPTH) return text;
      prefix = text;
    } else if (tag === 'Date') {
      var t = Date.prototype.getTime.call(v);
      return t !== t ? 'Invalid Date' : Date.prototype.toISOString.call(v);
    } else if (tag === 'RegExp') {
      return RegExp.prototype.toString.call(v);
    } else if (hasOwn.call(BOXED, tag)) {
      return '[' + tag + ': ' + primitive(BOXED[tag].prototype.valueOf.call(v)) + ']';
    } else if (tag === 'Promise' || tag === 'WeakMap' || tag === 'WeakSet' || tag === 'WeakRef') {
      return tag + ' { <' + (tag === 'Promise' ? 'unknown' : 'items unknown') + '> }';
    } else if (tag === 'ArrayBuffer' || tag === 'SharedArrayBuffer') {
      return tag + ' { byteLength: ' + v.byteLength + ' }';
    } else if (tag === 'DataView') {
      return 'DataView { byteLength: ' + v.byteLength + ', byteOffset: ' + v.byteOffset + ' }';
    }
    var web = webValue(v, name, depth, seen, st);
    if (web !== null) return web;
    if (depth > MAX_DEPTH) {
      if (Array.isArray(v)) return '[Array]';
      return '[' + (prefix || (name === null ? 'Object: null prototype' : 'Object')) + ']';
    }

    seen.push(v);
    try {
      if (keys) {
        addProps(parts, v, keys, depth + 1, seen, st);
        return wrap(prefix, '{', parts, '}');
      }
      if (Array.isArray(v)) {
        listItems(parts, v, v.length, depth + 1, seen, st, true);
        addProps(parts, v, ownKeys(v, function (k) { return !isIndex(k); }), depth + 1, seen, st);
        return wrap(prefix === 'Array' ? '' : prefix, '[', parts, ']');
      }
      if (ArrayBuffer.isView(v)) {
        listItems(parts, v, v.length, depth + 1, seen, st, false);
        return wrap((prefix || tag) + '(' + v.length + ')', '[', parts, ']');
      }
      if (tag === 'Map' || tag === 'Set') {
        var isMap = tag === 'Map';
        var C = isMap ? Map.prototype : Set.prototype;
        var size = Object.getOwnPropertyDescriptor(C, 'size').get.call(v);
        iterate(C.entries.call(v), function (entry, i) {
          if (i >= MAX_ITEMS) return false;
          var text = isMap
            ? child(entry[0], depth + 1, seen, st) + ' => ' + child(entry[1], depth + 1, seen, st)
            : child(entry[0], depth + 1, seen, st);
          return push(parts, text, st);
        });
        more(parts, size - MAX_ITEMS, 'item', 'items', st);
        return wrap((prefix || tag) + '(' + size + ')', '{', parts, '}');
      }
      addProps(parts, v, ownKeys(v), depth + 1, seen, st);
      return wrap(prefix, '{', parts, '}');
    } finally {
      seen.pop();
    }
  }

  function inspect(v) {
    if (typeof v === 'string') return v;
    var out;
    try {
      out = format(v, 0, [], { len: 0 });
    } catch (_e) {
      try {
        out = String(v);
      } catch (_e2) {
        out = '[Uninspectable]';
      }
    }
    return out.length > MAX_TOTAL ? out.slice(0, MAX_TOTAL) + '... ' + (out.length - MAX_TOTAL) + ' more characters' : out;
  }

  Object.defineProperty(g, '__bakeConsoleInspect', { value: inspect, configurable: true, writable: true });
})(globalThis);
)JS";

// Defines globalThis.__bakeConsoleInspect in `rt`. Call once while bootstrapping a runtime.
inline void installConsoleFormat(facebook::jsi::Runtime &rt) {
  rt.evaluateJavaScript(std::make_shared<facebook::jsi::StringBuffer>(kConsoleFormatSource),
                        "bake-console-format.js");
}

// One console argument as terminal text: strings as is, everything else through the formatter, or
// through `fallback` when the formatter is missing.
template <typename Fallback>
std::string consoleArgText(facebook::jsi::Runtime &rt, const facebook::jsi::Value &v, Fallback fallback) {
  namespace jsi = facebook::jsi;
  if (v.isString()) return v.getString(rt).utf8(rt);
  // No catch: the formatter handles its own errors, so what escapes it is Hermes stopping the
  // runtime (Worker.terminate(), a reload), which must reach the interrupted script.
  jsi::Value fn = rt.global().getProperty(rt, kConsoleInspectGlobal);
  if (fn.isObject()) {
    jsi::Object obj = fn.getObject(rt);
    if (obj.isFunction(rt)) {
      jsi::Value out = obj.getFunction(rt).call(rt, v);
      if (out.isString()) return out.getString(rt).utf8(rt);
    }
  }
  return fallback(rt, v);
}

} // namespace bake

#endif // BAKE_CONSOLE_FORMAT_H
