// Isolated Node VM sandbox runner for Pass-2 Frame-0 `fetch()` prefetch probing.
//
// Evaluates a built bundle inside a clean `node:vm` context with deterministic clock/PRNG,
// tracked prop & storage proxies, and bounded `delay <= 0` macrotask + microtask draining.

import { createContext, runInContext } from 'node:vm';
import { installVmEncoding } from './vm-encoding.ts';
import { createMockHost } from '@bake-native/core/host';
import { WEB_PROBE_ORIGIN, type CapturedFetch, type PrefetchProbeError } from './build-prefetch-template.ts';

export interface SingleRunInput {
  code: string;
  css: string;
  target: string;
  viewport: number[];
  screenName?: string;
  lazyChunkCode?: Map<string, string>;
  screenParams: Record<string, string>;
  propValues: Record<string, string>;
  storageValues: Record<string, string>;
  clockMs: number;
  randVal: number;
  uuidVal: string;
  randByte: number;
  webMode?: boolean;
}

export interface SingleRunOutput {
  fetches: CapturedFetch[];
  rootPropReads: string[];
  hostPropReads: string[];
  storageReads: string[];
  registeredScreens: {
    defaultParamsByScreen?: Record<string, Record<string, string>>;
    defaultSearchByScreen?: Record<string, Record<string, string>>;
  } | null;
  error?: PrefetchProbeError;
}

/** Expand dotted flat keys (`a.b.c`) into a null-prototype nested object for probe prop proxies. */
export function buildNestedProps(flat: Record<string, string>): Record<string, any> {
  const root: Record<string, any> = Object.create(null);
  for (const [k, v] of Object.entries(flat)) {
    const parts = k.split('.');
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      if (typeof cur[parts[i]] !== 'object' || cur[parts[i]] === null) {
        cur[parts[i]] = Object.create(null);
      }
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = v;
  }
  return root;
}

/** Run one isolated VM pass of the bundle, draining microtasks and bounded `delay <= 0` macrotasks. */
export async function runSingleProbe(input: SingleRunInput): Promise<SingleRunOutput> {
  const context = createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
  });

  installVmEncoding(context);
  const storageReads = new Set<string>();
  const storageValues = input.storageValues;

  const mockBn = createMockHost({
    platform: input.target,
    evalChunk: input.lazyChunkCode
      ? (chunkId: string) => {
          const chunkSrc = input.lazyChunkCode!.get(chunkId);
          if (chunkSrc === undefined) throw new Error(`chunk not found: ${chunkId}`);
          runInContext(chunkSrc, context, { timeout: 3000, filename: chunkId });
        }
      : undefined,
  }) as any;

  const readStorageKey = (fullKey: string): string | null => {
    if (!fullKey) return null;
    storageReads.add(fullKey);
    return Object.hasOwn(storageValues, fullKey) ? storageValues[fullKey] : null;
  };
  mockBn.fetchStart = () => new Promise(() => {});
  mockBn.invokeModule = (mod: string, method: string, args: any[] = []) => {
    if (mod === 'KvStorage' && method === 'getString') {
      const k = String(args[0] ?? '');
      const opts = args[1] && typeof args[1] === 'object' ? args[1] : null;
      const id = typeof opts?.id === 'string' && opts.id ? opts.id : 'default';
      return k ? readStorageKey(`kv:${id}/${k}`) : null;
    }
    if (mod === 'KvStorage' && method === 'contains') {
      const k = String(args[0] ?? '');
      const opts = args[1] && typeof args[1] === 'object' ? args[1] : null;
      const id = typeof opts?.id === 'string' && opts.id ? opts.id : 'default';
      return k ? readStorageKey(`kv:${id}/${k}`) !== null : false;
    }
    if (mod === 'SecureStorage' && (method === 'getItemSync' || method === 'getItem')) {
      const k = String(args[0] ?? '');
      const opts = args[1] && typeof args[1] === 'object' ? args[1] : null;
      if (opts && (opts.service || opts.format || opts.accessGroup)) return null;
      return k ? readStorageKey(`secure:${k}`) : null;
    }
    if (mod === 'Storage' && (method === 'get' || method === 'getItem' || method === 'getItemSync')) {
      const key = String(args[0] ?? '');
      return key ? readStorageKey(key) : null;
    }
    if (mod === 'HttpStream' && method === 'open') {
      return 1;
    }
    return null;
  };
  mockBn.invokeModuleAsync = (mod: string, method: string, args: any[] = []) => {
    if (mod === 'SecureStorage' && method === 'getItem') {
      const k = String(args[0] ?? '');
      const opts = args[1] && typeof args[1] === 'object' ? args[1] : null;
      if (opts && (opts.service || opts.format || opts.accessGroup)) return Promise.resolve(null);
      return Promise.resolve(k ? readStorageKey(`secure:${k}`) : null);
    }
    if (mod === 'Storage' && (method === 'get' || method === 'getItem')) {
      const key = String(args[0] ?? '');
      return Promise.resolve(key ? readStorageKey(key) : null);
    }
    return Promise.resolve(null);
  };

  const fetches: CapturedFetch[] = [];
  const rootPropReads = new Set<string>();
  const hostPropReads = new Set<string>();

  context.__bn = mockBn;
  context.__bnPlatform = input.target;
  context.__bnViewport = { width: input.viewport[0], height: input.viewport[1] };
  context.__bakeAppCss = input.css || '';
  context.__bakePrefetchProbe = true;
  if (input.screenName !== undefined) context.__bnScreen = input.screenName;
  if (Object.keys(input.screenParams).length > 0) {
    context.__bnScreenParams = { ...input.screenParams };
  }

  const macrotasks: Array<() => void> = [];
  let nextTimerId = 1;
  const cancelledTimers = new Set<number>();

  context.__bakeRecordPrefetchProbe = (rec: CapturedFetch) => {
    let rawUrl = String(rec.url || '');
    if (input.webMode && rawUrl.startsWith(`${WEB_PROBE_ORIGIN}/`)) {
      rawUrl = rawUrl.slice(WEB_PROBE_ORIGIN.length);
    }
    const bodyStr = typeof rec.body === 'string' && rec.body.length > 0 ? rec.body : null;
    fetches.push({
      method: String(rec.method || 'GET').toUpperCase(),
      url: rawUrl,
      ...(input.webMode && typeof rec.inputUrl === 'string' ? { inputUrl: rec.inputUrl } : {}),
      headers: rec.headers && typeof rec.headers === 'object' ? { ...rec.headers } : {},
      body: bodyStr,
      credentials: rec.credentials === 'include' || rec.credentials === 'omit' ? rec.credentials : 'same-origin',
      hasBody: Boolean(rec.hasBody || bodyStr !== null),
      hasNonStringBody: Boolean(rec.hasNonStringBody),
      unsupportedReason: rec.unsupportedReason ?? null,
      stack: String(rec.stack || ''),
    });
  };
  context.__bakeProbeRecordPropRead = (tag: string, key: string) => {
    if (tag === 'root') rootPropReads.add(key);
    else hostPropReads.add(key);
  };
  context.__bakeProbeStorageRead = (key: string) => {
    if (key) storageReads.add(key);
    return Object.hasOwn(storageValues, key) ? storageValues[key] : null;
  };
  context.__bakeProbeEnqueueMacrotask = (fn: () => void, ms?: number) => {
    const id = nextTimerId++;
    if (typeof fn === 'function' && (ms === undefined || Number(ms) <= 0)) {
      macrotasks.push(() => {
        if (!cancelledTimers.has(id)) fn();
      });
    }
    return id;
  };
  context.__bakeProbeCancelTimer = (id: number) => {
    cancelledTimers.add(Number(id));
  };

  const nestedPropsJson = JSON.stringify(buildNestedProps(input.propValues));
  const webShim = input.webMode
    ? `
    globalThis.window = globalThis;
    globalThis.location = { href: 'https://bake-web.invalid/', origin: 'https://bake-web.invalid', pathname: '/', search: '', hash: '' };
    globalThis.localStorage = {
      getItem(k) { return globalThis.__bakeProbeStorageRead(String(k)); },
      setItem() {},
      removeItem() {},
      clear() {},
    };
    `
    : '';

  runInContext(
    `
    globalThis.console = { log() {}, warn() {}, error() {}, info() {}, debug() {} };
    globalThis.performance = { now: () => ${input.clockMs} % 100000, mark() {} };
    globalThis.setTimeout = (fn, ms, ...args) => globalThis.__bakeProbeEnqueueMacrotask(() => fn(...args), ms);
    globalThis.clearTimeout = (id) => globalThis.__bakeProbeCancelTimer(id);
    globalThis.setInterval = () => 0;
    globalThis.clearInterval = () => {};
    globalThis.requestAnimationFrame = () => 0;
    globalThis.cancelAnimationFrame = () => {};
    globalThis.queueMicrotask = (cb) => {
      if (typeof cb === 'function') Promise.resolve().then(cb).catch(() => {});
    };
    globalThis.__host = { post() {} };
    // Internal host bridge table read by NativeModuleRegistry.get()/getEnforcing() in @bake-native/core.
    // Expose only concrete storage/HTTP modules so NativeModuleRegistry.get('Unknown') stays null.
    const hostNative = Object.create(null);
    hostNative.KvStorage = {
      getString(k, opts) { return globalThis.__bn.invokeModule('KvStorage', 'getString', [k, opts]); },
      contains(k, opts) { return globalThis.__bn.invokeModule('KvStorage', 'contains', [k, opts]); },
      set() {},
      delete() {},
      getAllKeys() { return []; },
      clearAll() {},
    };
    hostNative.SecureStorage = {
      getItem(k, opts) { return globalThis.__bn.invokeModuleAsync('SecureStorage', 'getItem', [k, opts]); },
      getItemSync(k, opts) { return globalThis.__bn.invokeModule('SecureStorage', 'getItemSync', [k, opts]); },
      setItem() { return Promise.resolve(); },
      deleteItem() { return Promise.resolve(); },
    };
    hostNative.Storage = {
      get(k) { return globalThis.__bn.invokeModule('Storage', 'get', [k]); },
      getItem(k) { return globalThis.__bn.invokeModule('Storage', 'getItem', [k]); },
      getItemSync(k) { return globalThis.__bn.invokeModule('Storage', 'getItemSync', [k]); },
      set() {},
      setItem() {},
      remove() {},
      removeItem() {},
      clear() {},
      keys() { return []; },
    };
    hostNative.HttpStream = {
      open(u, o) { return globalThis.__bn.invokeModule('HttpStream', 'open', [u, o]); },
      abort() {},
    };
    globalThis.__bnModules = hostNative;

    const RealDate = globalThis.Date;
    const CLOCK = ${input.clockMs};
    function ProbeDate(...args) {
      if (!new.target) return new RealDate(CLOCK).toString();
      if (args.length === 0) return Reflect.construct(RealDate, [CLOCK], new.target);
      return Reflect.construct(RealDate, args, new.target);
    }
    ProbeDate.prototype = RealDate.prototype;
    ProbeDate.now = () => CLOCK;
    ProbeDate.UTC = RealDate.UTC;
    ProbeDate.parse = RealDate.parse;
    globalThis.Date = ProbeDate;
    globalThis.Math.random = () => ${input.randVal};
    globalThis.crypto = {
      randomUUID: () => ${JSON.stringify(input.uuidVal)},
      getRandomValues(arr) {
        if (arr && typeof arr.length === 'number') {
          for (let i = 0; i < arr.length; i++) arr[i] = (${input.randByte} + i) & 0xff;
        }
        return arr;
      },
    };

    const IGNORED_KEYS = new Set(['then', 'toJSON', 'constructor', '$$typeof', 'key', 'ref', 'children', 'valueOf', 'toString']);
    const backing = ${nestedPropsJson};
    function makePropProxy(target, tag, prefix) {
      return new Proxy(target, {
        get(t, key, receiver) {
          if (typeof key === 'symbol' || IGNORED_KEYS.has(key)) return Reflect.get(t, key, receiver);
          const full = prefix ? prefix + '.' + key : key;
          globalThis.__bakeProbeRecordPropRead(tag, full);
          const v = Reflect.get(t, key, receiver);
          if (v !== null && typeof v === 'object') return makePropProxy(v, tag, full);
          return v;
        },
      });
    }
    globalThis.__bakeProbeProps = makePropProxy(backing, 'root', '');
    globalThis.__bakeInitialProps = makePropProxy(backing, 'host', '');
    ${webShim}
    `,
    context,
  );

  let error: SingleRunOutput['error'];
  const onUnhandled = (reason: any) => {
    if (!error) {
      error = {
        name: String(reason?.name ?? 'Error'),
        message: String(reason?.message ?? reason),
        stack: String(reason?.stack ?? ''),
      };
    }
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    runInContext(input.code, context, { timeout: 3000, filename: 'app.js' });
    // All microtasks, however long their chain is, between bounded delay<=0 macrotasks (React passive useEffect flush).
    const microtasks = () => new Promise((done) => setImmediate(done));
    for (let turn = 0; turn < 32; turn++) {
      await microtasks();
      const next = macrotasks.shift();
      if (!next) break;
      try {
        next();
      } catch (e: any) {
        if (!error)
          error = { name: String(e?.name ?? 'Error'), message: String(e?.message ?? e), stack: String(e?.stack ?? '') };
      }
    }
    await microtasks();
  } catch (e: any) {
    error = { name: String(e?.name ?? 'Error'), message: String(e?.message ?? e), stack: String(e?.stack ?? '') };
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }

  let registeredScreens: SingleRunOutput['registeredScreens'] = null;
  try {
    registeredScreens = JSON.parse(
      runInContext('JSON.stringify(globalThis.__bnRegisteredScreens ?? null)', context, { timeout: 1000 }),
    );
  } catch {}

  return {
    fetches,
    rootPropReads: [...rootPropReads],
    hostPropReads: [...hostPropReads],
    storageReads: [...storageReads],
    registeredScreens,
    error,
  };
}
