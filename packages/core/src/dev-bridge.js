// Native `bake dev` Chrome DevTools (CDP) bridge (never in `bake build` bundles).
// Runs inside Hermes right after `dev-overlay.js`.
//
// Responsibilities:
//   1. Provides `globalThis.__bakeDevBridge` for live CDP `Runtime.evaluate`,
//      `Runtime.getProperties`, `Runtime.callFunctionOn`, `Runtime.releaseObject`,
//      `Runtime.addBinding`, and generic `emitBinding(name, payload)` for BakePlugin extensions.
//   2. Forwards structured console logs & fetch network events over `\u0001bake:dev <json>` so
//      Chrome DevTools Console + Network panels stay live without noisy terminal output.
//   3. Exposes bounded Memory (`HeapProfiler`) and Performance (`Profiler`) helpers that never
//      overflow the native dev control socket frame header limit (`MAX_HEADER_BYTES = 1 MiB`).
//
// Classic ES5-safe script so `hermesc` compiles it cleanly.
(function (global) {
  'use strict';
  if (global.__bakeDevBridge || global.__bakeBaking || global.__bakeBakePreview) return;

  var DEV_PREFIX = '\u0001bake:dev ';
  var MAX_REMOTE_OBJECTS = 512;
  // Native dev control protocol caps JSON header at 1 MiB (dev-protocol.ts MAX_HEADER_BYTES).
  // HostFrame::Console double-escapes quotes inside JSON, so keep raw events well below 512 KiB.
  var MAX_EMIT_CHARS = 380000;

  var rawConsole = global.console || {};
  var rawLog = typeof rawConsole.log === 'function' ? rawConsole.log.bind(rawConsole) : null;
  if (rawLog && !global.__bakeRawConsoleLog) {
    global.__bakeRawConsoleLog = rawLog;
  }

  function safeStr(v) {
    try {
      return String(v);
    } catch (_e) {
      return '[Object]';
    }
  }

  function writeRawEvent(jsonStr) {
    var fn = global.__bakeRawConsoleLog || rawLog;
    if (typeof fn === 'function') fn(DEV_PREFIX + jsonStr);
  }

  function emit(event) {
    try {
      var serialized = JSON.stringify(event);
      if (typeof serialized !== 'string') return;
      if (serialized.length <= MAX_EMIT_CHARS) {
        writeRawEvent(serialized);
        return;
      }
      // Shrink oversized payloads gracefully so a single event can never kill the dev control socket.
      if (event && event.type === 'cdpNetwork' && event.responseBody) {
        var trimmedNet = {};
        var nKeys = Object.keys(event);
        for (var ni = 0; ni < nKeys.length; ni++) {
          if (nKeys[ni] !== 'responseBody') trimmedNet[nKeys[ni]] = event[nKeys[ni]];
        }
        var netStr = JSON.stringify(trimmedNet);
        if (netStr.length <= MAX_EMIT_CHARS) {
          writeRawEvent(netStr);
          return;
        }
      }
      if (event && event.type === 'cdpHeapGraph' && event.id !== undefined) {
        var g = event.graph || {};
        var fallbackNodes = Array.isArray(g.nodes) ? g.nodes.slice(0, 600) : [];
        var slim = JSON.stringify({
          type: 'cdpHeapGraph',
          id: event.id,
          graph: { nodes: fallbackNodes, edges: [], stats: g.stats },
        });
        if (slim.length <= MAX_EMIT_CHARS) {
          writeRawEvent(slim);
          return;
        }
        writeRawEvent(JSON.stringify({ type: 'cdpHeapGraph', id: event.id, graph: { nodes: [], edges: [] } }));
        return;
      }
      if (event && event.type === 'cdpCpuProfile' && event.id !== undefined && event.recording) {
        var rec = event.recording;
        var samples = Array.isArray(rec.samples) ? rec.samples.slice() : [];
        while (samples.length > 1) {
          samples.length = Math.floor(samples.length / 2);
          var cpuStr = JSON.stringify({
            type: 'cdpCpuProfile',
            id: event.id,
            recording: { startTimeUs: rec.startTimeUs, endTimeUs: rec.endTimeUs, samples: samples },
          });
          if (cpuStr.length <= MAX_EMIT_CHARS) {
            writeRawEvent(cpuStr);
            return;
          }
        }
        writeRawEvent(
          JSON.stringify({
            type: 'cdpCpuProfile',
            id: event.id,
            recording: { startTimeUs: rec.startTimeUs, endTimeUs: rec.endTimeUs, samples: [] },
          }),
        );
        return;
      }
      if (event && event.id !== undefined) {
        if (event.type === 'cdpEvalResult') {
          writeRawEvent(
            JSON.stringify({
              type: 'cdpEvalResult',
              id: event.id,
              result: { type: 'string', value: '[Result truncated: exceeded dev bridge limit]' },
            }),
          );
          return;
        }
        if (event.type === 'cdpPropsResult') {
          writeRawEvent(JSON.stringify({ type: 'cdpPropsResult', id: event.id, result: [] }));
          return;
        }
      }
      if (event && event.type === 'cdpConsole') {
        writeRawEvent(
          JSON.stringify({
            type: 'cdpConsole',
            level: event.level || 'log',
            args: [{ type: 'string', value: '[Console payload truncated: exceeded dev bridge limit]' }],
            timestamp: event.timestamp || Date.now(),
          }),
        );
      }
    } catch (_e) {}
  }

  // ---- Remote Object Table (for CDP Runtime.evaluate / getProperties / callFunctionOn) ----
  var nextObjId = 1;
  var objects = new Map();
  var objectOrder = [];

  function storeObject(val) {
    var id = 'bake-obj-' + nextObjId++;
    objects.set(id, val);
    objectOrder.push(id);
    while (objectOrder.length > MAX_REMOTE_OBJECTS) {
      var oldest = objectOrder.shift();
      objects.delete(oldest);
    }
    return id;
  }

  function previewValue(val, depth) {
    try {
      if (val === undefined) return { type: 'undefined' };
      if (val === null) return { type: 'object', subtype: 'null', value: null };
      var t = typeof val;
      if (t === 'boolean' || t === 'string') return { type: t, value: val };
      if (t === 'number') {
        if (Number.isNaN(val)) return { type: 'number', unserializableValue: 'NaN', description: 'NaN' };
        if (val === Infinity) return { type: 'number', unserializableValue: 'Infinity', description: 'Infinity' };
        if (val === -Infinity) return { type: 'number', unserializableValue: '-Infinity', description: '-Infinity' };
        if (Object.is(val, -0)) return { type: 'number', unserializableValue: '-0', description: '-0' };
        return { type: 'number', value: val, description: String(val) };
      }
      if (t === 'bigint') return { type: 'bigint', unserializableValue: String(val) + 'n', description: String(val) + 'n' };
      if (t === 'symbol') return { type: 'symbol', description: String(val) };
      if (t === 'function') {
        return {
          type: 'function',
          className: 'Function',
          description: val.name ? 'function ' + val.name + '() { ... }' : 'function () { ... }',
          objectId: depth === 0 ? storeObject(val) : undefined,
        };
      }
      var isArr = Array.isArray(val);
      var isErr = val instanceof Error;
      var className = 'Object';
      try {
        className = (val.constructor && val.constructor.name) || (isArr ? 'Array' : 'Object');
      } catch (_e) {}
      var description = isArr
        ? 'Array(' + val.length + ')'
        : isErr
          ? safeStr(val.stack || val.message || val)
          : className;
      var out = {
        type: 'object',
        className: className,
        description: description,
      };
      if (isArr) out.subtype = 'array';
      else if (isErr) out.subtype = 'error';
      else if (val instanceof RegExp) out.subtype = 'regexp';
      else if (val instanceof Date) {
        out.subtype = 'date';
        out.description = Number.isNaN(val.getTime()) ? 'Invalid Date' : val.toISOString();
      } else if (val instanceof Map) out.subtype = 'map';
      else if (val instanceof Set) out.subtype = 'set';
      if (depth === 0) {
        out.objectId = storeObject(val);
        out.preview = buildPreview(val, out.subtype);
      }
      return out;
    } catch (_e) {
      return { type: 'string', value: '[Unserializable]' };
    }
  }

  function buildPreview(val, subtype) {
    var props = [];
    var overflow = false;
    try {
      var keys = Object.keys(val);
      var max = 8;
      overflow = keys.length > max;
      for (var i = 0; i < Math.min(keys.length, max); i++) {
        var k = keys[i];
        var desc;
        try {
          desc = Object.getOwnPropertyDescriptor(val, k);
        } catch (_e) {
          desc = null;
        }
        if (desc && (typeof desc.get === 'function' || typeof desc.set === 'function')) {
          props.push({
            name: safeStr(k),
            type: 'accessor',
            value: '',
          });
          continue;
        }
        var v;
        try {
          v = desc ? desc.value : val[k];
        } catch (_e) {
          v = '<error>';
        }
        var tv = typeof v;
        props.push({
          name: safeStr(k),
          type: v === null ? 'object' : tv,
          subtype: v === null ? 'null' : Array.isArray(v) ? 'array' : undefined,
          value: tv === 'object' && v !== null ? (Array.isArray(v) ? 'Array(' + v.length + ')' : 'Object') : safeStr(v),
        });
      }
    } catch (_e) {}
    return {
      type: 'object',
      subtype: subtype,
      description: Array.isArray(val) ? 'Array(' + val.length + ')' : 'Object',
      overflow: overflow,
      properties: props,
    };
  }

  function byValueResult(val) {
    if (val === undefined || val === null || typeof val !== 'object') {
      return previewValue(val, 1);
    }
    try {
      return { type: 'object', value: JSON.parse(JSON.stringify(val)) };
    } catch (_e) {
      return previewValue(val, 1);
    }
  }

  function evalForCdp(reqId, expression, returnByValue) {
    try {
      // Indirect eval runs in global scope (standard CDP Runtime.evaluate semantics).
      // oxlint-disable-next-line no-eval
      var val = (0, eval)(expression);
      var remote = returnByValue ? byValueResult(val) : previewValue(val, 0);
      emit({ type: 'cdpEvalResult', id: reqId, result: remote });
    } catch (e) {
      emit({
        type: 'cdpEvalResult',
        id: reqId,
        exceptionDetails: {
          text: safeStr((e && e.message) || e),
          name: safeStr((e && e.name) || 'Error'),
          stack: safeStr((e && e.stack) || ''),
        },
      });
    }
  }

  function getProperties(reqId, objectId, ownOnly) {
    var target = objects.get(objectId);
    if (!target || (typeof target !== 'object' && typeof target !== 'function')) {
      emit({ type: 'cdpPropsResult', id: reqId, result: [] });
      return;
    }
    var result = [];
    try {
      var seen = Object.create(null);
      var cur = target;
      var hops = 0;
      while (cur && result.length < 64 && hops < 8) {
        var names = Object.getOwnPropertyNames(cur);
        for (var i = 0; i < names.length && result.length < 64; i++) {
          var name = names[i];
          if (seen[name]) continue;
          seen[name] = true;
          var desc = Object.getOwnPropertyDescriptor(cur, name);
          if (desc && (typeof desc.get === 'function' || typeof desc.set === 'function')) {
            // Never eagerly invoke getters during DevTools inspection (matches V8 CDP semantics).
            var accEntry = {
              name: name,
              configurable: Boolean(desc.configurable),
              enumerable: Boolean(desc.enumerable),
              isOwn: cur === target,
            };
            if (typeof desc.get === 'function') accEntry.get = previewValue(desc.get, 0);
            if (typeof desc.set === 'function') accEntry.set = previewValue(desc.set, 0);
            result.push(accEntry);
            continue;
          }
          var val;
          try {
            val = desc ? desc.value : target[name];
          } catch (_e) {
            val = undefined;
          }
          result.push({
            name: name,
            value: previewValue(val, 0),
            writable: desc ? Boolean(desc.writable) : true,
            configurable: desc ? Boolean(desc.configurable) : true,
            enumerable: desc ? Boolean(desc.enumerable) : true,
            isOwn: cur === target,
          });
        }
        if (ownOnly) break;
        cur = Object.getPrototypeOf(cur);
        if (cur === Object.prototype || cur === Function.prototype) break;
        hops++;
      }
    } catch (_e) {}
    emit({ type: 'cdpPropsResult', id: reqId, result: result });
  }

  function callFunctionOn(reqId, objectId, fnDecl, rawArgs, returnByValue) {
    try {
      var target = objectId ? objects.get(objectId) : global;
      // oxlint-disable-next-line no-eval
      var fn = (0, eval)('(' + fnDecl + ')');
      var args = [];
      if (Array.isArray(rawArgs)) {
        for (var i = 0; i < rawArgs.length; i++) {
          var a = rawArgs[i];
          if (a && a.objectId && objects.has(a.objectId)) args.push(objects.get(a.objectId));
          else args.push(a ? a.value : undefined);
        }
      }
      var val = fn.apply(target, args);
      var remote = returnByValue ? byValueResult(val) : previewValue(val, 0);
      emit({ type: 'cdpEvalResult', id: reqId, result: remote });
    } catch (e) {
      emit({
        type: 'cdpEvalResult',
        id: reqId,
        exceptionDetails: {
          text: safeStr((e && e.message) || e),
          name: safeStr((e && e.name) || 'Error'),
          stack: safeStr((e && e.stack) || ''),
        },
      });
    }
  }

  function releaseObject(objectId) {
    objects.delete(objectId);
    var idx = objectOrder.indexOf(objectId);
    if (idx >= 0) objectOrder.splice(idx, 1);
  }

  // ---- Console hook -> CDP Runtime.consoleAPICalled ----
  var consoleLevels = ['log', 'info', 'warn', 'error', 'debug'];
  var inConsoleHook = false;
  if (global.console && !global.console.__bakeCdpWrapped) {
    global.console.__bakeCdpWrapped = true;
    for (var ci = 0; ci < consoleLevels.length; ci++) {
      (function (level) {
        var orig = typeof global.console[level] === 'function' ? global.console[level].bind(global.console) : null;
        if (!orig) return;
        global.console[level] = function () {
          var args = Array.prototype.slice.call(arguments);
          orig.apply(global.console, args);
          if (args.length === 1 && typeof args[0] === 'string' && args[0].indexOf(DEV_PREFIX) === 0) return;
          if (inConsoleHook) return;
          inConsoleHook = true;
          try {
            recordProfilerEvent('console.' + level);
            var remoteArgs = [];
            for (var k = 0; k < args.length; k++) remoteArgs.push(previewValue(args[k], 0));
            emit({
              type: 'cdpConsole',
              level: level,
              args: remoteArgs,
              timestamp: Date.now(),
            });
          } catch (_e) {
          } finally {
            inConsoleHook = false;
          }
        };
      })(consoleLevels[ci]);
    }
  }

  // ---- Fetch hook -> CDP Network domain (headers, timing, response body) ----
  var nextNetId = 1;
  var MAX_REQ_BODY = 32768;
  var MAX_RES_BODY = 98304;

  function serializeHeaders(headersLike) {
    var out = {};
    if (!headersLike) return out;
    try {
      if (typeof headersLike.forEach === 'function') {
        headersLike.forEach(function (value, key) {
          out[String(key)] = String(value);
        });
        return out;
      }
      if (Array.isArray(headersLike)) {
        for (var i = 0; i < headersLike.length; i++) {
          var pair = headersLike[i];
          if (pair && pair.length >= 2) out[String(pair[0])] = String(pair[1]);
        }
        return out;
      }
      if (typeof headersLike === 'object') {
        var keys = Object.keys(headersLike);
        for (var j = 0; j < keys.length; j++) {
          out[keys[j]] = String(headersLike[keys[j]]);
        }
      }
    } catch (_e) {}
    return out;
  }

  function findHeader(headers, name) {
    var lower = name.toLowerCase();
    var keys = Object.keys(headers);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return headers[keys[i]];
    }
    return '';
  }

  function isTextMime(mime) {
    if (!mime) return true;
    var m = mime.toLowerCase();
    // Never clone/buffer streaming SSE or multipart responses to EOF.
    if (m.indexOf('text/event-stream') >= 0 || m.indexOf('multipart/') === 0) return false;
    return (
      m.indexOf('text/') === 0 ||
      m.indexOf('json') >= 0 ||
      m.indexOf('xml') >= 0 ||
      m.indexOf('javascript') >= 0 ||
      m.indexOf('ecmascript') >= 0 ||
      m.indexOf('x-www-form-urlencoded') >= 0 ||
      m.indexOf('graphql') >= 0
    );
  }

  function hookFetch() {
    if (typeof global.fetch !== 'function' || global.fetch.__bakeCdpWrapped) return;
    var origFetch = global.fetch;
    var wrapped = function (input, init) {
      var requestId = 'bake-net-' + nextNetId++;
      var url = typeof input === 'string' ? input : (input && input.url) || String(input);
      var method = (init && init.method) || (input && input.method) || 'GET';
      var reqHeaders = serializeHeaders((init && init.headers) || (input && input.headers));
      var postData;
      try {
        var rawBody = init && init.body;
        if (typeof rawBody === 'string') {
          postData = rawBody.length > MAX_REQ_BODY ? rawBody.slice(0, MAX_REQ_BODY) : rawBody;
        }
      } catch (_e) {}
      var start = Date.now();
      recordProfilerEvent('fetch ' + String(method).toUpperCase() + ' ' + url);
      emit({
        type: 'cdpNetwork',
        phase: 'request',
        requestId: requestId,
        url: url,
        method: String(method).toUpperCase(),
        requestHeaders: reqHeaders,
        postData: postData,
        timestamp: start,
      });
      return origFetch.apply(this || global, arguments).then(
        function (res) {
          var resHeaders = serializeHeaders(res && res.headers);
          var contentType = findHeader(resHeaders, 'content-type');
          var mimeType = contentType ? contentType.split(';')[0].trim() : 'application/octet-stream';
          var status = res && typeof res.status === 'number' ? res.status : 200;
          var statusText = (res && res.statusText) || '';
          var durationMs = Date.now() - start;
          var finishEmit = function (bodyText, byteLen) {
            emit({
              type: 'cdpNetwork',
              phase: 'response',
              requestId: requestId,
              url: url,
              status: status,
              statusText: statusText,
              responseHeaders: resHeaders,
              mimeType: mimeType,
              encodedDataLength: byteLen,
              responseBody: bodyText,
              durationMs: durationMs,
              timestamp: Date.now(),
            });
          };
          try {
            if (res && typeof res.clone === 'function' && isTextMime(mimeType)) {
              var cloned = res.clone();
              if (cloned && typeof cloned.text === 'function') {
                cloned.text().then(
                  function (text) {
                    var str = typeof text === 'string' ? text : '';
                    var clipped = str.length > MAX_RES_BODY ? str.slice(0, MAX_RES_BODY) : str;
                    finishEmit(clipped, str.length);
                  },
                  function () {
                    finishEmit(undefined, 0);
                  },
                );
                return res;
              }
            }
          } catch (_e) {}
          var cl = Number(findHeader(resHeaders, 'content-length')) || 0;
          finishEmit(undefined, cl);
          return res;
        },
        function (err) {
          emit({
            type: 'cdpNetwork',
            phase: 'failed',
            requestId: requestId,
            url: url,
            errorText: safeStr((err && err.message) || err),
            timestamp: Date.now(),
          });
          throw err;
        },
      );
    };
    wrapped.__bakeCdpWrapped = true;
    global.fetch = wrapped;
  }

  // ---- Memory (HeapProfiler & Runtime.getHeapUsage) ----
  function readHeapStats() {
    try {
      if (global.HermesInternal && typeof global.HermesInternal.getInstrumentedStats === 'function') {
        return global.HermesInternal.getInstrumentedStats() || {};
      }
    } catch (_e) {}
    try {
      if (global.performance && global.performance.memory) {
        return {
          js_allocatedBytes: global.performance.memory.usedJSHeapSize || 0,
          js_heapSize: global.performance.memory.totalJSHeapSize || 0,
        };
      }
    } catch (_e) {}
    return {};
  }

  function estimateShallowSize(val) {
    if (val === null || val === undefined) return 8;
    var t = typeof val;
    if (t === 'boolean' || t === 'number') return 8;
    if (t === 'string') return 24 + val.length * 2;
    if (t === 'function') return 64;
    if (typeof ArrayBuffer !== 'undefined') {
      if (val instanceof ArrayBuffer) return 32 + val.byteLength;
      if (typeof ArrayBuffer.isView === 'function' && ArrayBuffer.isView(val)) return 48 + val.byteLength;
    }
    if (Array.isArray(val)) return 32 + val.length * 8;
    if (val instanceof Map) return 48 + val.size * 32;
    if (val instanceof Set) return 48 + val.size * 24;
    try {
      return 32 + Object.keys(val).length * 16;
    } catch (_e) {
      return 32;
    }
  }

  function classifyHeapNode(val) {
    if (typeof val === 'string') return { type: 'string', name: val.length > 48 ? val.slice(0, 48) + '...' : val };
    if (typeof val === 'function') return { type: 'closure', name: val.name || '(anonymous)' };
    if (Array.isArray(val)) return { type: 'array', name: 'Array' };
    if (val instanceof RegExp) return { type: 'regexp', name: String(val) };
    var ctor = 'Object';
    try {
      if (val && val.constructor && val.constructor.name) ctor = String(val.constructor.name);
    } catch (_e) {}
    return { type: 'object', name: ctor };
  }

  function collectHeapGraph(maxNodes, maxEdges) {
    var limit = maxNodes || 1500;
    var edgeLimit = maxEdges || 3000;
    var byteBudget = 240000;
    var approxBytes = 0;
    var visited = new Map();
    var nodes = [];
    var edges = [];
    var queue = [];
    var nextId = 1;

    function pushEdge(from, to, type, nameOrIndex) {
      if (edges.length >= edgeLimit || approxBytes >= byteBudget) return false;
      edges.push({ from: from, to: to, type: type, nameOrIndex: nameOrIndex });
      approxBytes += 48 + (typeof nameOrIndex === 'string' ? nameOrIndex.length : 6);
      return true;
    }

    function addObj(val, forceName, forceType) {
      if (val === null || val === undefined) return 0;
      var t = typeof val;
      if (t !== 'object' && t !== 'function') return 0;
      if (visited.has(val)) return visited.get(val);
      if (nodes.length >= limit || approxBytes >= byteBudget) return 0;
      var id = nextId++;
      visited.set(val, id);
      var info = forceType ? { type: forceType, name: forceName || 'Object' } : classifyHeapNode(val);
      var nodeName = safeStr(forceName || info.name).slice(0, 64);
      nodes.push({
        id: id,
        type: info.type,
        name: nodeName,
        selfSize: estimateShallowSize(val),
      });
      approxBytes += 56 + nodeName.length;
      queue.push({ id: id, val: val });
      return id;
    }

    addObj(global, 'globalThis', 'object');

    var qIdx = 0;
    while (qIdx < queue.length && nodes.length < limit && edges.length < edgeLimit && approxBytes < byteBudget) {
      var cur = queue[qIdx++];
      var obj = cur.val;
      var fromId = cur.id;
      try {
        if (Array.isArray(obj)) {
          var arrCap = Math.min(obj.length, 64);
          for (var ai = 0; ai < arrCap && edges.length < edgeLimit && approxBytes < byteBudget; ai++) {
            var item = obj[ai];
            if (item && (typeof item === 'object' || typeof item === 'function')) {
              var toArr = addObj(item);
              if (toArr) pushEdge(fromId, toArr, 'element', ai);
            } else if (typeof item === 'string' && item.length >= 64 && nodes.length < limit) {
              var strId = nextId++;
              var sName = item.slice(0, 48) + '...';
              nodes.push({ id: strId, type: 'string', name: sName, selfSize: estimateShallowSize(item) });
              approxBytes += 56 + sName.length;
              pushEdge(fromId, strId, 'element', ai);
            }
          }
          continue;
        }
        if (obj instanceof Map) {
          var mi = 0;
          obj.forEach(function (v, k) {
            if (mi++ >= 48 || edges.length >= edgeLimit || approxBytes >= byteBudget) return;
            if (v && (typeof v === 'object' || typeof v === 'function')) {
              var toM = addObj(v);
              if (toM) pushEdge(fromId, toM, 'property', safeStr(k).slice(0, 40));
            }
          });
          continue;
        }
        if (obj instanceof Set) {
          var si = 0;
          obj.forEach(function (v) {
            if (si >= 48 || edges.length >= edgeLimit || approxBytes >= byteBudget) return;
            if (v && (typeof v === 'object' || typeof v === 'function')) {
              var toS = addObj(v);
              if (toS) pushEdge(fromId, toS, 'element', si);
            }
            si++;
          });
          continue;
        }
        var keys = Object.keys(obj);
        var keyCap = Math.min(keys.length, 64);
        for (var ki = 0; ki < keyCap && edges.length < edgeLimit && approxBytes < byteBudget; ki++) {
          var k = keys[ki];
          if (k === '__bakeDevBridge' || k === '__bakeRawConsoleLog') continue;
          var v;
          try {
            v = obj[k];
          } catch (_e) {
            continue;
          }
          if (v && (typeof v === 'object' || typeof v === 'function')) {
            var toId = addObj(v);
            if (toId) pushEdge(fromId, toId, 'property', k);
          } else if (typeof v === 'string' && v.length >= 64 && nodes.length < limit) {
            var sId = nextId++;
            var sn = v.slice(0, 48) + '...';
            nodes.push({ id: sId, type: 'string', name: sn, selfSize: estimateShallowSize(v) });
            approxBytes += 56 + sn.length;
            pushEdge(fromId, sId, 'property', k);
          }
        }
      } catch (_e) {}
    }

    var stats = readHeapStats();
    // Reflect unaccounted Hermes VM heap bytes (compiled bytecode / native allocations) if reported.
    var walkedBytes = 0;
    for (var ni = 0; ni < nodes.length; ni++) walkedBytes += nodes[ni].selfSize;
    var reportedAlloc = Number(stats.js_allocatedBytes || stats.js_heapSize || 0);
    if (reportedAlloc > walkedBytes && nodes.length > 0) {
      var remId = nextId++;
      nodes.push({
        id: remId,
        type: 'native',
        name: '(Hermes VM heap)',
        selfSize: Math.round(reportedAlloc - walkedBytes),
      });
      edges.push({ from: 1, to: remId, type: 'internal', nameOrIndex: 'vm_heap' });
    }
    return { nodes: nodes, edges: edges, stats: stats };
  }

  function getHeapUsage(reqId) {
    var stats = readHeapStats();
    var used = Number(stats.js_allocatedBytes || 0);
    var total = Number(stats.js_heapSize || used || 0);
    if (!used && !total) {
      var g = collectHeapGraph(500);
      for (var i = 0; i < g.nodes.length; i++) used += g.nodes[i].selfSize;
      total = Math.max(used, 1024 * 1024);
    }
    emit({ type: 'cdpHeapUsage', id: reqId, usedSize: used, totalSize: Math.max(used, total) });
  }

  function collectGarbage(reqId) {
    try {
      if (typeof global.gc === 'function') global.gc();
    } catch (_e) {}
    emit({ type: 'cdpGcDone', id: reqId });
  }

  function takeHeapSnapshot(reqId) {
    try {
      var graph = collectHeapGraph(1500, 3000);
      emit({ type: 'cdpHeapGraph', id: reqId, graph: graph });
    } catch (_e) {
      emit({ type: 'cdpHeapGraph', id: reqId, graph: { nodes: [], edges: [] } });
    }
  }

  var heapSampleBaseline = null;
  function summarizeByCtor(graph) {
    var map = Object.create(null);
    for (var i = 0; i < graph.nodes.length; i++) {
      var n = graph.nodes[i];
      var key = n.name || n.type;
      map[key] = (map[key] || 0) + n.selfSize;
    }
    return map;
  }

  function startHeapSampling() {
    heapSampleBaseline = summarizeByCtor(collectHeapGraph(1200));
  }

  function stopHeapSampling(reqId) {
    var after = summarizeByCtor(collectHeapGraph(1200));
    var base = heapSampleBaseline || Object.create(null);
    heapSampleBaseline = null;
    var samples = [];
    var keys = Object.keys(after);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var delta = after[k] - (base[k] || 0);
      if (delta > 0) {
        samples.push({ name: k, selfSize: delta });
      }
    }
    if (samples.length === 0) {
      for (var j = 0; j < Math.min(keys.length, 20); j++) {
        var kk = keys[j];
        if (after[kk] > 0) samples.push({ name: kk, selfSize: after[kk] });
      }
    }
    emit({ type: 'cdpHeapSample', id: reqId, samples: samples });
  }

  // ---- Performance (CDP Profiler -> V8 CpuProfile) ----
  var profilerActive = false;
  var profilerStartUs = 0;
  var profilerSamples = [];
  var profilerTimer = null;
  var profilerLastTickMs = 0;
  var profilerLastGcCount = 0;

  function nowUs() {
    if (global.performance && typeof global.performance.now === 'function') {
      return Math.round(global.performance.now() * 1000);
    }
    return Date.now() * 1000;
  }

  function parseStackFrames(stackStr) {
    var out = [];
    if (typeof stackStr !== 'string') return out;
    var lines = stackStr.split('\n');
    for (var i = 0; i < lines.length && out.length < 16; i++) {
      var line = lines[i].trim();
      if (!line || line.indexOf('at ') !== 0) continue;
      if (
        line.indexOf('dev-bridge') >= 0 ||
        line.indexOf('recordProfilerEvent') >= 0 ||
        line.indexOf('parseStackFrames') >= 0 ||
        line.indexOf('hookFetch') >= 0
      ) {
        continue;
      }
      // Match both Hermes (`at fn (address at app.hbc:1:420)`) and V8/URL (`at fn (http://...:10:4)` or `at C:\foo:10:4`).
      var fnName = '(anonymous)';
      var loc = line.slice(3).trim();
      var parenIdx = loc.lastIndexOf(' (');
      if (parenIdx >= 0 && loc.charAt(loc.length - 1) === ')') {
        fnName = loc.slice(0, parenIdx).trim() || '(anonymous)';
        loc = loc.slice(parenIdx + 2, -1).trim();
      }
      var addrPrefix = 'address at ';
      if (loc.indexOf(addrPrefix) === 0) {
        loc = loc.slice(addrPrefix.length).trim();
      }
      var m = /^(.+):(\d+):(\d+)$/.exec(loc);
      if (m) {
        out.push({
          functionName: fnName,
          url: m[1] || '',
          lineNumber: Math.max(0, Number(m[2]) - 1),
          columnNumber: Math.max(0, Number(m[3]) - 1),
        });
      }
    }
    out.reverse();
    return out;
  }

  function recordProfilerEvent(label) {
    if (!profilerActive || profilerSamples.length >= 2000) return;
    var frames = [];
    try {
      frames = parseStackFrames(new Error().stack || '');
    } catch (_e) {}
    if (frames.length === 0 && label) {
      frames.push({ functionName: label, url: '', lineNumber: -1, columnNumber: -1 });
    }
    profilerSamples.push({ timestampUs: nowUs(), frames: frames });
  }

  function startProfiler(intervalUs) {
    stopProfilerTimer();
    profilerActive = true;
    profilerStartUs = nowUs();
    profilerSamples = [];
    profilerLastTickMs = nowUs() / 1000;
    var initStats = readHeapStats();
    profilerLastGcCount = Number(initStats.js_numGCs || 0);
    var stepMs = Math.max(10, Math.min(50, Math.round((intervalUs || 16000) / 1000)));
    if (typeof global.setInterval === 'function') {
      profilerTimer = global.setInterval(function () {
        if (!profilerActive || profilerSamples.length >= 2000) return;
        var tsUs = nowUs();
        var curMs = tsUs / 1000;
        var elapsed = curMs - profilerLastTickMs;
        profilerLastTickMs = curMs;
        var stats = readHeapStats();
        var gcCount = Number(stats.js_numGCs || 0);
        if (gcCount > profilerLastGcCount) {
          profilerLastGcCount = gcCount;
          profilerSamples.push({
            timestampUs: tsUs,
            frames: [{ functionName: '(garbage collector)', url: '', lineNumber: -1, columnNumber: -1 }],
          });
        } else if (elapsed > stepMs * 1.8) {
          profilerSamples.push({
            timestampUs: tsUs,
            frames: [{ functionName: 'JS Event Loop Task', url: '', lineNumber: -1, columnNumber: -1 }],
          });
        } else {
          profilerSamples.push({ timestampUs: tsUs, frames: [] });
        }
      }, stepMs);
    }
  }

  function stopProfilerTimer() {
    if (profilerTimer !== null && typeof global.clearInterval === 'function') {
      try {
        global.clearInterval(profilerTimer);
      } catch (_e) {}
      profilerTimer = null;
    }
  }

  function stopProfiler(reqId) {
    stopProfilerTimer();
    var endUs = nowUs();
    var recording = {
      startTimeUs: profilerStartUs || Math.max(0, endUs - 1000),
      endTimeUs: Math.max((profilerStartUs || 0) + 1000, endUs),
      samples: profilerSamples,
    };
    profilerActive = false;
    profilerSamples = [];
    emit({ type: 'cdpCpuProfile', id: reqId, recording: recording });
  }

  // ---- Generic CDP Bindings (Runtime.addBinding & BakePlugin extensions) ----
  function emitBinding(name, payload) {
    if (typeof name !== 'string' || !name) return;
    emit({
      type: 'cdpBinding',
      name: name,
      payload: safeStr(payload),
    });
  }

  function addBinding(name) {
    if (typeof name !== 'string' || !name) return;
    global[name] = function (payload) {
      emitBinding(name, payload);
    };
  }

  global.__bakeDevBridge = {
    evalForCdp: evalForCdp,
    getProperties: getProperties,
    callFunctionOn: callFunctionOn,
    releaseObject: releaseObject,
    addBinding: addBinding,
    emitBinding: emitBinding,
    hookFetch: hookFetch,
    getHeapUsage: getHeapUsage,
    collectGarbage: collectGarbage,
    takeHeapSnapshot: takeHeapSnapshot,
    startHeapSampling: startHeapSampling,
    stopHeapSampling: stopHeapSampling,
    startProfiler: startProfiler,
    stopProfiler: stopProfiler,
    recordProfilerEvent: recordProfilerEvent,
  };
})(globalThis);
