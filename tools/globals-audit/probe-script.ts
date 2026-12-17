export const GLOBAL_DUMP_BEGIN = 'GLOBAL_DUMP_BEGIN:';
export const GLOBAL_DUMP_END = ':GLOBAL_DUMP_END';

export const INSPECTED_SUBKEY_OBJECTS = [
  'console',
  'performance',
  'navigator',
  'crypto',
  'Intl',
  'document',
  'visualViewport',
  'process',
  'ErrorUtils',
  'location',
  'screen',
  'HermesInternal',
  'window',
  'self',
  'global',
] as const;

export const INSPECTED_API_CONSTRUCTORS = [
  'DOMException',
  'Event',
  'CustomEvent',
  'EventTarget',
  'AbortController',
  'AbortSignal',
  'Headers',
  'Request',
  'Response',
  'Blob',
  'File',
  'FormData',
  'FileReader',
  'URL',
  'URLSearchParams',
  'WebSocket',
  'Performance',
  'PerformanceEntry',
  'PerformanceMark',
  'PerformanceMeasure',
  'PerformanceObserver',
  'PerformanceObserverEntryList',
] as const;

/**
 * Pure ES5-compatible `inspectGlobal(label)` function source injected into Hermes runtimes
 * (both React Native and BakeNative) so both sides measure identical metadata.
 */
export function buildInspectGlobalFnSource(): string {
  const subKeyMap = INSPECTED_SUBKEY_OBJECTS.map((k) => `${JSON.stringify(k)}:true`).join(',');
  const ctorMap = INSPECTED_API_CONSTRUCTORS.map((k) => `${JSON.stringify(k)}:true`).join(',');
  return `function __auditInspectGlobal(label) {
  var g = globalThis;
  var ownNames = Object.getOwnPropertyNames(g).sort();
  var ownSymbols = Object.getOwnPropertySymbols(g).map(function (s) { return String(s); });
  var protoChain = [];
  var cur = Object.getPrototypeOf(g);
  while (cur && cur !== Object.prototype) {
    protoChain.push({
      ctor: (cur.constructor && cur.constructor.name) || null,
      ownNames: Object.getOwnPropertyNames(cur).sort(),
    });
    cur = Object.getPrototypeOf(cur);
  }
  var inspectSub = {${subKeyMap}};
  var inspectCtor = {${ctorMap}};
  var fnNoise = { length: true, name: true, prototype: true, arguments: true, caller: true, constructor: true };
  var protoNoise = { constructor: true };
  function collectChainNames(startObj, stopProto, excludeMap) {
    var seen = Object.create(null);
    var out = [];
    var node = startObj;
    while (node && node !== stopProto && node !== Object.prototype) {
      var names = Object.getOwnPropertyNames(node);
      for (var j = 0; j < names.length; j++) {
        var nm = names[j];
        if (!Object.prototype.hasOwnProperty.call(excludeMap, nm) && !seen[nm]) {
          seen[nm] = true;
          out.push(nm);
        }
      }
      node = Object.getPrototypeOf(node);
    }
    return out.sort();
  }
  var entries = {};
  for (var i = 0; i < ownNames.length; i++) {
    var k = ownNames[i];
    if (k === '__AUDIT_BEFORE_RN_INIT__') continue;
    var d = null;
    var valType = 'unknown';
    var ctorName = null;
    var isGetter = false;
    var subKeys = null;
    var sameAsGlobal = false;
    try {
      d = Object.getOwnPropertyDescriptor(g, k);
      isGetter = !!(d && (d.get || d.set));
      var v = g[k];
      sameAsGlobal = v === g;
      valType = v === null ? 'null' : typeof v;
      if (v !== null && (typeof v === 'object' || typeof v === 'function')) {
        try { ctorName = (v.constructor && v.constructor.name) || null; } catch (e) {}
      }
      if (inspectSub[k] && v && typeof v === 'object' && v !== g) {
        var ownK = Object.getOwnPropertyNames(v).sort();
        var p = Object.getPrototypeOf(v);
        var pK = (p && p !== Object.prototype) ? collectChainNames(p, Object.prototype, protoNoise) : [];
        subKeys = { own: ownK, proto: pK };
      } else if (inspectCtor[k] && typeof v === 'function') {
        var ctorOwnK = collectChainNames(v, Function.prototype, fnNoise);
        var ctorProtoK = (v.prototype && typeof v.prototype === 'object')
          ? collectChainNames(v.prototype, Object.prototype, protoNoise)
          : [];
        subKeys = { own: ctorOwnK, proto: ctorProtoK };
      }
    } catch (err) {
      valType = 'error:' + String(err);
    }
    entries[k] = {
      type: valType,
      ctor: ctorName,
      sameAsGlobal: sameAsGlobal,
      enumerable: d ? !!d.enumerable : null,
      writable: d && 'writable' in d ? !!d.writable : null,
      configurable: d ? !!d.configurable : null,
      accessor: isGetter,
      subKeys: subKeys,
    };
  }
  var filteredNames = ownNames.filter(function (n) { return n !== '__AUDIT_BEFORE_RN_INIT__'; });
  return {
    label: label,
    hermesVersion: (typeof HermesInternal !== 'undefined' && HermesInternal.getRuntimeProperties)
      ? HermesInternal.getRuntimeProperties()
      : null,
    count: filteredNames.length,
    ownNames: filteredNames,
    ownSymbols: ownSymbols,
    protoChain: protoChain,
    entries: entries,
  };
}`;
}

/** Standalone JS bundle for probing bare BakeNative Hermes + bake_jsi (before host-runtime.js). */
export function buildBakeBareProbeScript(label = 'bake-bare'): string {
  return `(function () {
${buildInspectGlobalFnSource()}
  var dump = __auditInspectGlobal(${JSON.stringify(label)});
  console.log(${JSON.stringify(GLOBAL_DUMP_BEGIN)} + JSON.stringify(dump) + ${JSON.stringify(GLOBAL_DUMP_END)});
})();
`;
}

/** Vite entry module for probing BakeNative after `@bake-native/core/host-runtime` initializes. */
export function buildBakeEntryScript(hostRuntimePath: string): string {
  return `import ${JSON.stringify(hostRuntimePath)};
${buildInspectGlobalFnSource()}
const dump = __auditInspectGlobal(__PROBE_LABEL__);
console.log(${JSON.stringify(GLOBAL_DUMP_BEGIN)} + JSON.stringify(dump) + ${JSON.stringify(GLOBAL_DUMP_END)});
`;
}

/** Prepended before a React Native Metro bundle to snapshot Hermes + RN C++ globals pre-JS. */
export function buildRnBeforePrelude(): string {
  return `(function () {
${buildInspectGlobalFnSource()}
  globalThis.__AUDIT_BEFORE_RN_INIT__ = __auditInspectGlobal('rn-before-js');
})();
`;
}

/** Entry file for a clean React Native Metro bundle that initializes `setup-env`, mounts, and POSTs JSON. */
export function buildRnEntryScript(opts: { port: number; appName: string; setupEntry: string }): string {
  return `require(${JSON.stringify(opts.setupEntry)});
const React = require('react');
const { AppRegistry, View } = require('react-native');
${buildInspectGlobalFnSource()}
const afterSetupEnv = __auditInspectGlobal('rn-after-setup-env');

setTimeout(function () {
  const afterMount = __auditInspectGlobal('rn-after-mount');
  const payload = JSON.stringify({
    before: globalThis.__AUDIT_BEFORE_RN_INIT__ || null,
    afterSetupEnv: afterSetupEnv,
    afterMount: afterMount,
  });
  fetch('http://127.0.0.1:${opts.port}/dump', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
  }).catch(function () {});
}, 600);

function ProbeApp() {
  return React.createElement(View, null);
}

AppRegistry.registerComponent(${JSON.stringify(opts.appName)}, function () { return ProbeApp; });
`;
}

/** Extracts the serialized JSON payload between GLOBAL_DUMP_BEGIN and GLOBAL_DUMP_END from logs. */
export function extractDumpFromLog<T = unknown>(logText: string): T {
  const start = logText.indexOf(GLOBAL_DUMP_BEGIN);
  if (start === -1) {
    throw new Error(`Probe output missing ${GLOBAL_DUMP_BEGIN}:\n${logText.slice(0, 1000)}`);
  }
  const jsonStart = start + GLOBAL_DUMP_BEGIN.length;
  const end = logText.indexOf(GLOBAL_DUMP_END, jsonStart);
  if (end === -1) {
    throw new Error(`Probe output missing ${GLOBAL_DUMP_END}:\n${logText.slice(jsonStart, jsonStart + 1000)}`);
  }
  return JSON.parse(logText.slice(jsonStart, end)) as T;
}
