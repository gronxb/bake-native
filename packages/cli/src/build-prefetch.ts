// Pass-2 isolated Node VM differential probe for zero-API Frame-0 `fetch()` prefetching.
//
// Runs the built bundle in a clean `node:vm` sandbox with real mount effects (bounded `delay <= 0`
// macrotask + microtask drain) and compares captured `fetch()` calls across:
//   Run 0 (defaults) -> Run A (all candidate slots filled, origin auto-upgrade)
//   -> Run D (clock/PRNG perturbation) -> Run S_i (per-slot perturbation & encoding check)
//   -> Run Req_i (require & non-empty root-prop default check) -> Run J (joint verification).

import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { rootPropParams } from '@bake-native/compiler';
import { createMockHost } from '@bake-native/core/host';
import { failClosed, throwErrors, type BuildFinding } from './build-checks.ts';
import type { BuildTools } from './build-bundle.ts';
import { sourceLookups } from './build-hmr.ts';
import type { NativePreviews } from './build-preview.ts';
import type { NativeSources } from './build-sources.ts';
import { stackFrames } from './first-screen-report.ts';
import {
  MAX_PREFETCHES_PER_SCREEN,
  buildTemplateFromSpans,
  diffSlotInString,
  pickProbeValues,
  renderPrefetchTemplate,
  slotId,
  validatePrefetchCapture,
  type CapturedFetch,
  type MultiSlotReplacement,
  type PrefetchSpec,
  type ProbeValues,
  type SlotDescriptor,
} from './build-prefetch-template.ts';

export type { PrefetchSpec };

export interface PrefetchProbeInput {
  code: string;
  css: string;
  target: string;
  viewport?: number[];
  screenName?: string;
  lazyChunkCode?: Map<string, string>;
  /** Root component parameter names from `reactRootParams` / `rootPropParams`. */
  rootParamNames?: string[];
  /** True for `buildWeb` probing (exposes lightweight `window`/`location`/`localStorage` shims). */
  webMode?: boolean;
}

export interface PrefetchProbeResult {
  specs: PrefetchSpec[];
  errors: BuildFinding[];
  /** True if probe threw on a browser-only DOM API in webMode without attempting any fetch. */
  webDomSkipped?: boolean;
}

interface SingleRunInput {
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

interface SingleRunOutput {
  fetches: CapturedFetch[];
  rootPropReads: string[];
  hostPropReads: string[];
  storageReads: string[];
  registeredScreens: {
    defaultParamsByScreen?: Record<string, Record<string, string>>;
    defaultSearchByScreen?: Record<string, Record<string, string>>;
  } | null;
  error?: { name: string; message: string; stack: string };
}

function buildNestedProps(flat: Record<string, string>): Record<string, any> {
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
async function runSingleProbe(input: SingleRunInput): Promise<SingleRunOutput> {
  const context = createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
  });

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

  mockBn.fetchStart = () => new Promise(() => {});
  mockBn.invokeModule = (mod: string, method: string, args: any[] = []) => {
    if (mod === 'Storage' && (method === 'get' || method === 'getItem' || method === 'getItemSync')) {
      const key = String(args[0] ?? '');
      if (key) storageReads.add(key);
      return Object.hasOwn(storageValues, key) ? storageValues[key] : null;
    }
    if (mod === 'HttpStream' && method === 'open') {
      return 1;
    }
    return null;
  };
  mockBn.invokeModuleAsync = (mod: string, method: string, args: any[] = []) => {
    if (mod === 'Storage' && (method === 'get' || method === 'getItem')) {
      const key = String(args[0] ?? '');
      if (key) storageReads.add(key);
      return Promise.resolve(Object.hasOwn(storageValues, key) ? storageValues[key] : null);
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
    fetches.push({
      method: String(rec.method || 'GET').toUpperCase(),
      url: String(rec.url || ''),
      headers: rec.headers && typeof rec.headers === 'object' ? { ...rec.headers } : {},
      credentials: rec.credentials === 'include' || rec.credentials === 'omit' ? rec.credentials : 'same-origin',
      hasBody: Boolean(rec.hasBody),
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
  try {
    runInContext(input.code, context, { timeout: 3000, filename: 'app.js' });
    // Interleave microtask ticks and bounded delay<=0 macrotasks (React passive useEffect flush).
    for (let turn = 0; turn < 32; turn++) {
      for (let m = 0; m < 4; m++) await Promise.resolve();
      const next = macrotasks.shift();
      if (!next) break;
      try {
        next();
      } catch (e: any) {
        if (!error)
          error = { name: String(e?.name ?? 'Error'), message: String(e?.message ?? e), stack: String(e?.stack ?? '') };
      }
    }
    for (let m = 0; m < 4; m++) await Promise.resolve();
  } catch (e: any) {
    error = { name: String(e?.name ?? 'Error'), message: String(e?.message ?? e), stack: String(e?.stack ?? '') };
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

function locateFromStack(
  stack: string,
  where?: (line: number, column: number) => { file: string; line: number; column: number } | null | undefined,
  fallbackFile = 'src/App.tsx',
): { file: string; line: number; column: number } {
  if (where) {
    for (const frame of stackFrames(stack)) {
      const pos = where(frame.line, frame.column);
      if (pos && !/(^|\/)(node_modules|\.bake|packages\/(?:core|octane|react))\//.test(pos.file)) {
        return pos;
      }
    }
  }
  return { file: fallbackFile, line: 1, column: 1 };
}

function buildScreenParamsMap(slots: SlotDescriptor[], values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of slots) {
    const id = slotId(s);
    const v = values[id];
    if (v === undefined) continue;
    if (s.kind === 'param') {
      out[`params.${s.key}`] = v;
      out[s.key] = v;
    } else if (s.kind === 'search') {
      out[`search.${s.key}`] = v;
      out[s.key] = v;
    }
  }
  return out;
}

function buildKindMap(
  slots: SlotDescriptor[],
  values: Record<string, string>,
  kind: 'prop' | 'storage',
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of slots) {
    if (s.kind !== kind) continue;
    const v = values[slotId(s)];
    if (v !== undefined) out[s.key] = v;
  }
  return out;
}

function fetchesEqual(a: CapturedFetch[], b: CapturedFetch[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].method !== b[i].method || a[i].url !== b[i].url || a[i].credentials !== b[i].credentials) return false;
    const aKeys = Object.keys(a[i].headers).sort();
    const bKeys = Object.keys(b[i].headers).sort();
    if (aKeys.length !== bKeys.length) return false;
    for (let j = 0; j < aKeys.length; j++) {
      if (aKeys[j] !== bKeys[j] || a[i].headers[aKeys[j]] !== b[i].headers[bKeys[j]]) return false;
    }
  }
  return true;
}

/**
 * Run the 6-step differential probe for one screen/app and return validated `PrefetchSpec[]`
 * or fail-closed `BuildFinding[]` errors.
 */
export async function probeScreenPrefetches(
  input: PrefetchProbeInput,
  where?: (line: number, column: number) => { file: string; line: number; column: number } | null | undefined,
  fallbackFile = 'src/App.tsx',
): Promise<PrefetchProbeResult> {
  const viewport = input.viewport ?? [393, 852];
  const baseClock = 1_700_000_000_000;
  const baseRand = 0.123456;
  const baseUuid = '11111111-1111-4111-8111-111111111111';
  const baseByte = 0x11;

  const runWith = (
    slots: SlotDescriptor[],
    vals: Record<string, string>,
    clock = { clockMs: baseClock, randVal: baseRand, uuidVal: baseUuid, randByte: baseByte },
  ) =>
    runSingleProbe({
      code: input.code,
      css: input.css,
      target: input.target,
      viewport,
      screenName: input.screenName,
      lazyChunkCode: input.lazyChunkCode,
      screenParams: buildScreenParamsMap(slots, vals),
      propValues: buildKindMap(slots, vals, 'prop'),
      storageValues: buildKindMap(slots, vals, 'storage'),
      ...clock,
      webMode: input.webMode,
    });

  // 1. Run 0 (Defaults)
  const run0 = await runSingleProbe({
    code: input.code,
    css: input.css,
    target: input.target,
    viewport,
    screenName: input.screenName,
    lazyChunkCode: input.lazyChunkCode,
    screenParams: {},
    propValues: {},
    storageValues: {},
    clockMs: baseClock,
    randVal: baseRand,
    uuidVal: baseUuid,
    randByte: baseByte,
    webMode: input.webMode,
  });

  if (run0.error && run0.fetches.length === 0) {
    // Non-fetch mount effect threw (e.g. Worker, WebGPU canvas, browser DOM API in webMode).
    return { specs: [], errors: [], ...(input.webMode ? { webDomSkipped: true } : {}) };
  }

  // Collect candidate slots from route defaults, root params, and observed reads in Run 0.
  const slotMap = new Map<string, SlotDescriptor>();
  const addSlot = (s: SlotDescriptor) => {
    const id = slotId(s);
    if (!slotMap.has(id)) slotMap.set(id, s);
  };

  const screenKey = input.screenName ?? '';
  const defParams = run0.registeredScreens?.defaultParamsByScreen?.[screenKey] ?? {};
  const defSearch = run0.registeredScreens?.defaultSearchByScreen?.[screenKey] ?? {};
  for (const [k, v] of Object.entries(defParams)) {
    addSlot({ kind: 'param', key: k, source: 'param', defaultValue: v });
  }
  for (const [k, v] of Object.entries(defSearch)) {
    addSlot({ kind: 'search', key: k, source: 'search', defaultValue: v });
  }
  for (const k of input.rootParamNames ?? []) {
    if (k !== 'route' && k !== 'screen' && k !== 'bakedParam') {
      addSlot({ kind: 'prop', key: k, source: 'rootProp' });
    }
  }
  for (const k of run0.rootPropReads) {
    if (k !== 'route' && k !== 'screen' && k !== 'bakedParam') {
      addSlot({ kind: 'prop', key: k, source: 'rootProp' });
    }
  }
  for (const k of run0.hostPropReads) {
    addSlot({ kind: 'prop', key: k, source: 'hostProp' });
  }
  for (const k of run0.storageReads) {
    addSlot({ kind: 'storage', key: k, source: 'storage' });
  }

  let slots = [...slotMap.values()];

  // Fast exit: no fetches in Run 0 and no candidate slots that could unlock a guarded fetch.
  if (run0.fetches.length === 0 && slots.length === 0) {
    return { specs: [], errors: [] };
  }

  // 2. Run A (All-Filled Baseline) — filter out Storage keys that throw JSON SyntaxError without fetching.
  const probeTable = new Map<string, ProbeValues>();
  const rebuildTable = () => {
    probeTable.clear();
    slots.forEach((s, idx) => probeTable.set(slotId(s), pickProbeValues(s, idx)));
  };
  rebuildTable();

  const buildAllFilledValues = (): Record<string, string> => {
    const vals: Record<string, string> = {};
    for (const s of slots) {
      const id = slotId(s);
      vals[id] = probeTable.get(id)!.a;
    }
    return vals;
  };

  let allVals = buildAllFilledValues();
  let runA = await runWith(slots, allVals);

  // If a Storage slot caused a JSON SyntaxError (e.g. persisted query cache blob) with no fetches, drop it.
  if (runA.error && runA.fetches.length === 0 && slots.some((s) => s.kind === 'storage')) {
    const nonStorage = slots.filter((s) => s.kind !== 'storage');
    const storageSlots = slots.filter((s) => s.kind === 'storage');
    const safeStorage: SlotDescriptor[] = [];
    for (const st of storageSlots) {
      const testSlots = [...nonStorage, st];
      const testVals: Record<string, string> = {};
      for (const s of testSlots) testVals[slotId(s)] = probeTable.get(slotId(s))!.a;
      const r = await runWith(testSlots, testVals);
      if (!r.error || r.fetches.length > 0) safeStorage.push(st);
    }
    slots = [...nonStorage, ...safeStorage];
    rebuildTable();
    allVals = buildAllFilledValues();
    runA = await runWith(slots, allVals);
  }

  // Origin auto-upgrade: if a captured URL lacks http(s):// and begins with slot's `a` value,
  // or if Run A threw `Invalid URL` while using a bare string for an empty-default slot, upgrade to origin.
  let upgradedOrigin = false;
  for (const s of slots) {
    if (s.isOrigin) continue;
    const aVal = probeTable.get(slotId(s))!.a;
    const looksLikeOriginFetch = runA.fetches.some(
      (f) =>
        !/^https?:\/\//i.test(f.url) &&
        (f.url === aVal || f.url.startsWith(`${aVal}/`) || f.url.startsWith(`${aVal}?`)),
    );
    const looksLikeInvalidUrlErr = Boolean(
      runA.error && /Invalid URL/i.test(runA.error.message) && runA.fetches.length === 0,
    );
    if (looksLikeOriginFetch || looksLikeInvalidUrlErr) {
      s.isOrigin = true;
      upgradedOrigin = true;
    }
  }
  if (upgradedOrigin) {
    rebuildTable();
    allVals = buildAllFilledValues();
    runA = await runWith(slots, allVals);
  }

  // Pick up any secondary Storage/prop reads revealed only after Run A passed initial guards.
  let addedSecondary = false;
  for (const k of runA.storageReads) {
    const id = `storage:${k}`;
    if (!slotMap.has(id)) {
      const s: SlotDescriptor = { kind: 'storage', key: k, source: 'storage' };
      slotMap.set(id, s);
      slots.push(s);
      addedSecondary = true;
    }
  }
  for (const k of runA.hostPropReads) {
    const id = `prop:${k}`;
    if (!slotMap.has(id)) {
      const s: SlotDescriptor = { kind: 'prop', key: k, source: 'hostProp' };
      slotMap.set(id, s);
      slots.push(s);
      addedSecondary = true;
    }
  }
  if (addedSecondary) {
    rebuildTable();
    allVals = buildAllFilledValues();
    runA = await runWith(slots, allVals);
  }

  const baselineFetches = runA.fetches.length > 0 ? runA.fetches : run0.fetches;
  if (baselineFetches.length === 0) {
    return { specs: [], errors: [] };
  }

  const errors: BuildFinding[] = [];
  const optOut = 'or set prefetch: false in bake.config.ts';

  if (baselineFetches.length > MAX_PREFETCHES_PER_SCREEN) {
    const extra = baselineFetches[MAX_PREFETCHES_PER_SCREEN];
    errors.push({
      ...locateFromStack(extra.stack, where, fallbackFile),
      id: 'first-screen-fetch-limit',
      message: `first-frame fetch() called ${baselineFetches.length} times (max ${MAX_PREFETCHES_PER_SCREEN} per screen); combine or defer requests (${optOut})`,
    });
    return { specs: [], errors };
  }

  // 3. Run D (Clock/PRNG/UUID Perturbation around Run A)
  const runD = await runWith(slots, allVals, {
    clockMs: 1_700_000_999_999,
    randVal: 0.876543,
    uuidVal: '22222222-2222-4222-8222-222222222222',
    randByte: 0x7a,
  });
  const dynamicBase = runA.fetches.length > 0 ? runA.fetches : run0.fetches;
  if (!fetchesEqual(dynamicBase, runD.fetches)) {
    const culprit =
      dynamicBase.find((f, idx) => !runD.fetches[idx] || !fetchesEqual([f], [runD.fetches[idx]])) ?? dynamicBase[0];
    errors.push({
      ...locateFromStack(culprit.stack, where, fallbackFile),
      id: 'first-screen-fetch-dynamic',
      message: `first-frame fetch() URL or headers depend on clock/random runtime values (Date.now(), Math.random(), or crypto.randomUUID/getRandomValues) and cannot match at hydration (${optOut})`,
    });
    return { specs: [], errors };
  }

  // 4. Run S_i (Per-Slot Perturbation around Run A)
  const urlReplacements: MultiSlotReplacement[][] = baselineFetches.map(() => []);
  const headerReplacements: Map<string, MultiSlotReplacement[]>[] = baselineFetches.map(() => new Map());
  const usedSlotsPerFetch: Set<SlotDescriptor>[] = baselineFetches.map(() => new Set());

  for (const slot of slots) {
    const id = slotId(slot);
    const pv = probeTable.get(id)!;
    const r1 = await runWith(slots, { ...allVals, [id]: pv.v1 });
    const r2 = await runWith(slots, { ...allVals, [id]: pv.v2 });

    // If perturbing an unused slot caused a type error (e.g., numeric/boolean prop) while baseline didn't depend on it:
    if (r1.fetches.length !== baselineFetches.length || r2.fetches.length !== baselineFetches.length) {
      if (r1.fetches.length === 0 && r2.fetches.length === 0 && run0.fetches.length === baselineFetches.length) {
        // Slot perturbation broke a non-string prop unrelated to the fetch.
        continue;
      }
      errors.push({
        ...locateFromStack(baselineFetches[0].stack, where, fallbackFile),
        id: 'first-screen-fetch-transformed',
        message: `first-frame fetch() branches conditionally on ${id} in a way Frame 0 cannot express statically (${optOut})`,
      });
      return { specs: [], errors };
    }

    let rEnc: SingleRunOutput | null = null;
    const ensureEncRun = async () => {
      if (rEnc === null && pv.vEnc !== undefined) {
        rEnc = await runWith(slots, { ...allVals, [id]: pv.vEnc });
      }
      return rEnc;
    };

    for (let i = 0; i < baselineFetches.length; i++) {
      const b = baselineFetches[i];
      const f1 = r1.fetches[i];
      const f2 = r2.fetches[i];

      if (f1.url !== b.url || f2.url !== b.url) {
        const encOut = await ensureEncRun();
        const encUrl = encOut && encOut.fetches.length === baselineFetches.length ? encOut.fetches[i].url : undefined;
        const diff = diffSlotInString(b.url, pv.a, f1.url, pv.v1, f2.url, pv.v2, {
          sEnc: encUrl,
          vEnc: pv.vEnc,
          isUrl: true,
        });
        if (diff.status === 'transformed') {
          errors.push({
            ...locateFromStack(b.stack, where, fallbackFile),
            id: 'first-screen-fetch-transformed',
            message: `first-frame fetch() transforms ${id} before passing it to URL ${JSON.stringify(b.url)}; only raw or encodeURIComponent() interpolation is supported (${optOut})`,
          });
          return { specs: [], errors };
        }
        if (diff.status === 'matched') {
          usedSlotsPerFetch[i].add(slot);
          for (const sp of diff.spans) {
            urlReplacements[i].push({ ...sp, slot });
          }
        }
      }

      const hKeys = new Set([...Object.keys(b.headers), ...Object.keys(f1.headers), ...Object.keys(f2.headers)]);
      for (const hk of hKeys) {
        const bv = b.headers[hk] ?? '';
        const v1h = f1.headers[hk] ?? '';
        const v2h = f2.headers[hk] ?? '';
        if (v1h === bv && v2h === bv) continue;
        const encOut = await ensureEncRun();
        const encH =
          encOut && encOut.fetches.length === baselineFetches.length ? encOut.fetches[i].headers[hk] : undefined;
        const diff = diffSlotInString(bv, pv.a, v1h, pv.v1, v2h, pv.v2, {
          sEnc: encH,
          vEnc: pv.vEnc,
          isUrl: false,
        });
        if (diff.status === 'transformed') {
          errors.push({
            ...locateFromStack(b.stack, where, fallbackFile),
            id: 'first-screen-fetch-transformed',
            message: `first-frame fetch() transforms ${id} inside header "${hk}"; pass the ready-to-send value (${optOut})`,
          });
          return { specs: [], errors };
        }
        if (diff.status === 'matched') {
          usedSlotsPerFetch[i].add(slot);
          const list = headerReplacements[i].get(hk) ?? [];
          for (const sp of diff.spans) list.push({ ...sp, slot });
          headerReplacements[i].set(hk, list);
        }
      }
    }
  }

  // 5. Run Req_i (Require detection & non-empty root-prop default check)
  const requiredPerFetch: string[][] = baselineFetches.map(() => []);
  const allUsedSlots = new Set<SlotDescriptor>();
  for (const sset of usedSlotsPerFetch) for (const s of sset) allUsedSlots.add(s);

  for (const slot of allUsedSlots) {
    const id = slotId(slot);
    const revertedVals = { ...allVals };
    delete revertedVals[id];
    const rRev = await runWith(slots, revertedVals);
    for (let i = 0; i < baselineFetches.length; i++) {
      if (!usedSlotsPerFetch[i].has(slot)) continue;
      if (rRev.fetches.length < baselineFetches.length) {
        requiredPerFetch[i].push(id);
      } else if (slot.source === 'rootProp' && run0.fetches.length > i) {
        // Fetch fired in Run 0 with a non-empty root-prop default AND depends on that root prop:
        // Render 1 on device would fire a duplicate request to the default URL before Render 2 applies initialProps.
        errors.push({
          ...locateFromStack(baselineFetches[i].stack, where, fallbackFile),
          id: 'first-screen-fetch-prop-default',
          message: `first-frame fetch() uses non-empty root prop default for "${slot.key}", which fires a duplicate Render-1 request before initialProps arrive; read host.props.${slot.key} inside your mount effect or guard an empty default (if (!${slot.key}) return;), ${optOut}`,
        });
        return { specs: [], errors };
      }
    }
  }

  // Build templates and run static validation + 6. Run J (Joint Verification)
  const specs: PrefetchSpec[] = [];
  const jointVals: Record<string, string> = {};
  for (const s of slots) {
    const id = slotId(s);
    jointVals[id] = probeTable.get(id)!.w;
  }
  const runJ = allUsedSlots.size > 0 ? await runWith(slots, jointVals) : null;

  for (let i = 0; i < baselineFetches.length; i++) {
    const b = baselineFetches[i];
    const tplUrl = buildTemplateFromSpans(b.url, urlReplacements[i]);
    if (tplUrl === null) {
      errors.push({
        ...locateFromStack(b.stack, where, fallbackFile),
        id: 'first-screen-fetch-transformed',
        message: `first-frame fetch() has overlapping dynamic spans in URL ${JSON.stringify(b.url)} (${optOut})`,
      });
      return { specs: [], errors };
    }

    const tplHeaders: Record<string, string> = {};
    for (const [hk, hv] of Object.entries(b.headers)) {
      const spans = headerReplacements[i].get(hk) ?? [];
      const th = buildTemplateFromSpans(hv, spans);
      if (th === null) {
        errors.push({
          ...locateFromStack(b.stack, where, fallbackFile),
          id: 'first-screen-fetch-transformed',
          message: `first-frame fetch() has overlapping dynamic spans in header "${hk}" (${optOut})`,
        });
        return { specs: [], errors };
      }
      tplHeaders[hk] = th;
    }

    const staticIssue = validatePrefetchCapture(b, tplUrl, tplHeaders, requiredPerFetch[i]);
    if (staticIssue) {
      errors.push({
        ...locateFromStack(b.stack, where, fallbackFile),
        id: staticIssue.id,
        message: staticIssue.message,
      });
      return { specs: [], errors };
    }

    // Joint Verification (Run J): prove rendered template matches Run J exactly across all slots simultaneously.
    if (runJ && usedSlotsPerFetch[i].size > 0) {
      const jf = runJ.fetches[i];
      const renderedUrl = renderPrefetchTemplate(tplUrl, jointVals, true);
      if (!jf || renderedUrl !== jf.url) {
        errors.push({
          ...locateFromStack(b.stack, where, fallbackFile),
          id: 'first-screen-fetch-transformed',
          message: `first-frame fetch() URL failed joint multi-slot verification (${optOut})`,
        });
        return { specs: [], errors };
      }
      for (const [hk, th] of Object.entries(tplHeaders)) {
        const renderedH = renderPrefetchTemplate(th, jointVals, false);
        if (renderedH !== jf.headers[hk]) {
          errors.push({
            ...locateFromStack(b.stack, where, fallbackFile),
            id: 'first-screen-fetch-transformed',
            message: `first-frame fetch() header "${hk}" failed joint multi-slot verification (${optOut})`,
          });
          return { specs: [], errors };
        }
      }
    }

    const spec: PrefetchSpec = {
      method: b.method.toUpperCase() as 'GET' | 'HEAD',
      url: tplUrl,
      ...(Object.keys(tplHeaders).length > 0 ? { headers: tplHeaders } : {}),
      ...(requiredPerFetch[i].length > 0 ? { require: [...requiredPerFetch[i]].sort() } : {}),
      ...(b.credentials !== 'same-origin' ? { credentials: b.credentials } : {}),
    };
    specs.push(spec);
  }

  return { specs, errors };
}

export interface NativePrefetchMap {
  single?: PrefetchSpec[];
  byScreen: Map<string, PrefetchSpec[]>;
}

/**
 * Run Pass-2 differential prefetch probing across all baked screens of a native build.
 * Must run BEFORE `if (opts.checkOnly)` so `bake check` enforces every `first-screen-fetch-*` rule.
 */
export async function probeNativePrefetches(
  opts: {
    root: string;
    baked: boolean;
    prefetch?: boolean;
    dev?: boolean;
    resumableWake?: string;
  },
  target: string,
  tools: BuildTools,
  inputs: NativeSources,
  previews: NativePreviews,
): Promise<NativePrefetchMap> {
  const empty: NativePrefetchMap = { byScreen: new Map() };
  if (!opts.baked || opts.dev || opts.prefetch === false || !inputs.bundle.binaryFetch) {
    return empty;
  }
  if (opts.resumableWake === 'interaction') {
    return empty;
  }

  const lookups = sourceLookups(inputs.chunks, opts.root);
  const lazyChunkCode = inputs.split?.lazyChunkCode;
  const fallbackEntry = tools.react ? 'src/App.tsx' : 'src/App.tsrx';
  const resolveRootParamNames = (entry: string): string[] => {
    const rootFile = relative(opts.root, resolve(opts.root, entry)).replaceAll('\\', '/');
    if (tools.react) {
      const abs = join(opts.root, rootFile);
      const parsed = existsSync(abs) ? tools.react.reactRootParams(abs, rootFile) : null;
      return parsed?.params?.keys?.map((p: any) => p.name) ?? [];
    }
    const parsed = lookups.chunk
      ? rootPropParams(tools.parseAst(lookups.chunk.code), (start: number) => lookups.at(start)?.file === rootFile)
      : null;
    return parsed?.keys?.map((p: any) => p.name) ?? [];
  };

  const allErrors: BuildFinding[] = [];
  const byScreen = new Map<string, PrefetchSpec[]>();
  const { declaredScreens, vp } = previews;

  if (declaredScreens) {
    for (const entry of declaredScreens.entries) {
      if (entry.bake === false) continue;
      const entryFile = entry.entry ?? fallbackEntry;
      const res = await probeScreenPrefetches(
        {
          code: inputs.js,
          css: inputs.css,
          target,
          viewport: vp,
          screenName: entry.name,
          lazyChunkCode,
          rootParamNames: resolveRootParamNames(entryFile),
        },
        lookups.where,
        entryFile,
      );
      allErrors.push(...res.errors);
      if (res.specs.length > 0) byScreen.set(entry.name, res.specs);
    }
  } else {
    const res = await probeScreenPrefetches(
      {
        code: inputs.js,
        css: inputs.css,
        target,
        viewport: vp,
        lazyChunkCode,
        rootParamNames: resolveRootParamNames(fallbackEntry),
      },
      lookups.where,
      fallbackEntry,
    );
    allErrors.push(...res.errors);
    if (allErrors.length > 0) {
      throwErrors(failClosed(allErrors, opts.root), target);
    }
    return { single: res.specs.length > 0 ? res.specs : undefined, byScreen };
  }

  if (allErrors.length > 0) {
    throwErrors(failClosed(allErrors, opts.root), target);
  }
  return { byScreen };
}
