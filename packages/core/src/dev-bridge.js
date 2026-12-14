// Native `bake dev` Chrome DevTools (CDP) & Rozenite bridge (never in `bake build` bundles).
// Runs inside Hermes right after `dev-overlay.js`.
//
// Responsibilities:
//   1. Installs `globalThis.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__` +
//      `globalThis.__CHROME_DEVTOOLS_FRONTEND_BINDING__` matching Rozenite's exact CDP contract.
//   2. Provides `globalThis.__bakeDevBridge` for live CDP `Runtime.evaluate`,
//      `Runtime.getProperties`, `Runtime.callFunctionOn`, and `Runtime.releaseObject`.
//   3. Forwards structured console logs & fetch network events over `\u0001bake:dev <json>` so
//      Chrome DevTools Console + Network panels stay live without noisy terminal output.
//
// Classic ES5-safe script so `hermesc` compiles it cleanly.
(function (global) {
  'use strict';
  if (global.__bakeDevBridge || global.__bakeBaking || global.__bakeBakePreview) return;

  var DEV_PREFIX = '\u0001bake:dev ';
  var BINDING_NAME = '__CHROME_DEVTOOLS_FRONTEND_BINDING__';
  var MAX_REMOTE_OBJECTS = 512;

  var rawConsole = global.console || {};
  var rawLog = typeof rawConsole.log === 'function' ? rawConsole.log.bind(rawConsole) : null;
  if (rawLog && !global.__bakeRawConsoleLog) {
    global.__bakeRawConsoleLog = rawLog;
  }

  function emit(event) {
    try {
      var fn = global.__bakeRawConsoleLog || rawLog;
      if (typeof fn === 'function') fn(DEV_PREFIX + JSON.stringify(event));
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
          ? String(val.stack || val.message || val)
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
        var v;
        try {
          v = val[k];
        } catch (_e) {
          v = '<error>';
        }
        var tv = typeof v;
        props.push({
          name: String(k),
          type: v === null ? 'object' : tv,
          subtype: v === null ? 'null' : Array.isArray(v) ? 'array' : undefined,
          value: tv === 'object' && v !== null ? (Array.isArray(v) ? 'Array(' + v.length + ')' : 'Object') : String(v),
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
      var val = (0, eval)(expression);
      var remote = returnByValue ? byValueResult(val) : previewValue(val, 0);
      emit({ type: 'cdpEvalResult', id: reqId, result: remote });
    } catch (e) {
      emit({
        type: 'cdpEvalResult',
        id: reqId,
        exceptionDetails: {
          text: String((e && e.message) || e),
          name: String((e && e.name) || 'Error'),
          stack: String((e && e.stack) || ''),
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
          var val;
          try {
            val = target[name];
          } catch (_e) {
            val = undefined;
          }
          result.push({
            name: name,
            value: previewValue(val, 1),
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
          text: String((e && e.message) || e),
          name: String((e && e.name) || 'Error'),
          stack: String((e && e.stack) || ''),
        },
      });
    }
  }

  function releaseObject(objectId) {
    objects.delete(objectId);
  }

  // ---- Console hook -> CDP Runtime.consoleAPICalled ----
  var consoleLevels = ['log', 'info', 'warn', 'error', 'debug'];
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
          try {
            var remoteArgs = [];
            for (var k = 0; k < args.length; k++) remoteArgs.push(previewValue(args[k], 0));
            emit({
              type: 'cdpConsole',
              level: level,
              args: remoteArgs,
              timestamp: Date.now(),
            });
          } catch (_e) {}
        };
      })(consoleLevels[ci]);
    }
  }

  // ---- Fetch hook -> CDP Network domain ----
  var nextNetId = 1;
  function hookFetch() {
    if (typeof global.fetch !== 'function' || global.fetch.__bakeCdpWrapped) return;
    var origFetch = global.fetch;
    var wrapped = function (input, init) {
      var requestId = 'bake-net-' + nextNetId++;
      var url = typeof input === 'string' ? input : (input && input.url) || String(input);
      var method = (init && init.method) || (input && input.method) || 'GET';
      var start = Date.now();
      emit({
        type: 'cdpNetwork',
        phase: 'request',
        requestId: requestId,
        url: url,
        method: String(method).toUpperCase(),
        timestamp: start,
      });
      return origFetch.apply(this, arguments).then(
        function (res) {
          emit({
            type: 'cdpNetwork',
            phase: 'response',
            requestId: requestId,
            url: url,
            status: res && typeof res.status === 'number' ? res.status : 200,
            statusText: (res && res.statusText) || '',
            durationMs: Date.now() - start,
            timestamp: Date.now(),
          });
          return res;
        },
        function (err) {
          emit({
            type: 'cdpNetwork',
            phase: 'failed',
            requestId: requestId,
            url: url,
            errorText: String((err && err.message) || err),
            timestamp: Date.now(),
          });
          throw err;
        },
      );
    };
    wrapped.__bakeCdpWrapped = true;
    global.fetch = wrapped;
  }

  // ---- Rozenite Fusebox Dispatcher (__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__) ----
  function createEventScope() {
    var listeners = new Set();
    return {
      addEventListener: function (fn) {
        listeners.add(fn);
      },
      removeEventListener: function (fn) {
        listeners.delete(fn);
      },
      emit: function (val) {
        listeners.forEach(function (fn) {
          try {
            fn(val);
          } catch (_e) {}
        });
      },
    };
  }

  if (typeof global[BINDING_NAME] !== 'function') {
    global[BINDING_NAME] = function (payload) {
      emit({
        type: 'cdpBinding',
        name: BINDING_NAME,
        payload: String(payload),
      });
    };
  }

  if (!global.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__) {
    var domainMap = new Map();
    var onDomainInitialization = createEventScope();

    function createDomain(name) {
      var onMessage = createEventScope();
      return {
        name: name,
        onMessage: onMessage,
        sendMessage: function (message) {
          var serialized = JSON.stringify({ domain: name, message: message });
          var binding = global[BINDING_NAME];
          if (typeof binding === 'function') binding(serialized);
        },
        close: function () {
          domainMap.delete(name);
        },
      };
    }

    global.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__ = {
      BINDING_NAME: BINDING_NAME,
      onDomainInitialization: onDomainInitialization,
      initializeDomain: function (name) {
        var domain = domainMap.get(name);
        if (!domain) {
          domain = createDomain(name);
          domainMap.set(name, domain);
        }
        onDomainInitialization.emit(domain);
        return domain;
      },
      sendMessage: function (name, serialized) {
        var domain = domainMap.get(name);
        if (!domain) return;
        var parsed = serialized;
        if (typeof serialized === 'string') {
          try {
            parsed = JSON.parse(serialized);
          } catch (_e) {}
        }
        domain.onMessage.emit(parsed);
      },
    };
  }

  function addBinding(name) {
    if (typeof name !== 'string' || !name) return;
    global[name] = function (payload) {
      emit({
        type: 'cdpBinding',
        name: name,
        payload: String(payload),
      });
    };
  }

  function enableRozeniteGlobals() {
    // Only called when the bundle includes `@rozenite/plugin-bridge` so apps not using
    // Rozenite never see a synthetic `window` global on Hermes.
    if (typeof global.window === 'undefined') {
      global.window = global;
    }
  }

  global.__bakeDevBridge = {
    evalForCdp: evalForCdp,
    getProperties: getProperties,
    callFunctionOn: callFunctionOn,
    releaseObject: releaseObject,
    addBinding: addBinding,
    hookFetch: hookFetch,
    enableRozeniteGlobals: enableRozeniteGlobals,
  };
})(globalThis);
