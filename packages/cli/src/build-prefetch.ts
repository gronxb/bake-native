// Pass-2 isolated Node VM differential probe for zero-API Frame-0 `fetch()` prefetching.
//
// Runs the built bundle in a clean `node:vm` sandbox with real mount effects (bounded `delay <= 0`
// macrotask + microtask drain) and compares captured `fetch()` calls across:
//   Run 0 (defaults) -> Run A (all candidate slots filled, origin auto-upgrade)
//   -> Run D (clock/PRNG perturbation) -> Run S_i (per-slot perturbation & encoding check)
//   -> Run Req_i (require & non-empty root-prop default check) -> Run J (joint verification).

import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { rootPropParams } from '@bake-native/compiler';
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
  formatPrefetchProbeWarning,
  isWebDomProbeError,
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
import { runSingleProbe, type SingleRunOutput } from './build-prefetch-vm.ts';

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
  warnings: string[];
  /** True if probe threw on a browser-only DOM API in webMode without attempting any fetch. */
  webDomSkipped?: boolean;
}

function locateFromStack(
  stack: string,
  where?: (
    line: number,
    column: number,
    file?: string,
  ) => { file: string; line: number; column: number } | null | undefined,
  fallbackFile = 'src/App.tsx',
): { file: string; line: number; column: number } {
  if (where) {
    for (const frame of stackFrames(stack)) {
      const pos = where(frame.line, frame.column, frame.file);
      if (pos && !/(^|\/)(node_modules|\.bake|packages\/(?:core|octane|react))\//.test(pos.file)) {
        return pos;
      }
    }
  }
  return { file: fallbackFile, line: 1, column: 1 };
}

function buildScreenParamsMap(slots: SlotDescriptor[], values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const paramKeys = new Set(slots.filter((s) => s.kind === 'param').map((s) => s.key));
  const searchKeys = new Set(slots.filter((s) => s.kind === 'search').map((s) => s.key));
  for (const s of slots) {
    const id = slotId(s);
    const v = values[id];
    if (v === undefined) continue;
    if (s.kind === 'param') {
      out[`params.${s.key}`] = v;
      if (!searchKeys.has(s.key)) out[s.key] = v;
    } else if (s.kind === 'search') {
      out[`search.${s.key}`] = v;
      if (!paramKeys.has(s.key)) out[s.key] = v;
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
    if (
      a[i].method !== b[i].method ||
      a[i].url !== b[i].url ||
      a[i].credentials !== b[i].credentials ||
      a[i].body !== b[i].body ||
      Boolean(a[i].hasNonStringBody) !== Boolean(b[i].hasNonStringBody)
    ) {
      return false;
    }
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
  where?: (
    line: number,
    column: number,
    file?: string,
  ) => { file: string; line: number; column: number } | null | undefined,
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
    if (input.webMode && isWebDomProbeError(run0.error)) {
      return { specs: [], errors: [], warnings: [], webDomSkipped: true };
    }
    const location = where ? locateFromStack(run0.error.stack, where, fallbackFile) : null;
    return {
      specs: [],
      errors: [],
      warnings: [
        formatPrefetchProbeWarning({
          error: run0.error,
          screenName: input.screenName,
          location,
          webMode: input.webMode,
        }),
      ],
    };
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
    return { specs: [], errors: [], warnings: [] };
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

  const filterBrokenStorageAndUpgradeOrigins = async () => {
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

    // Origin auto-upgrade: upgrade only the specific slot(s) that appear at origin position or fix Invalid URL.
    let upgradedOrigin = false;
    for (const s of slots) {
      if (s.isOrigin) continue;
      const aVal = probeTable.get(slotId(s))!.a;
      const looksLikeOriginFetch = runA.fetches.some((f) => {
        // A sentinel standing in for an origin looks like a relative path to the web URL parser.
        const url = f.inputUrl ?? f.url;
        return (
          !/^https?:\/\//i.test(url) &&
          !url.startsWith('/') &&
          (url === aVal || url.startsWith(`${aVal}/`) || url.startsWith(`${aVal}?`))
        );
      });
      if (looksLikeOriginFetch) {
        s.isOrigin = true;
        upgradedOrigin = true;
      }
    }
    if (!upgradedOrigin && runA.error && /Invalid URL/i.test(runA.error.message) && runA.fetches.length === 0) {
      for (const s of slots) {
        if (s.isOrigin) continue;
        const testVals = { ...allVals, [slotId(s)]: 'https://alpha-origin.bake-probe.invalid' };
        const probeRes = await runWith(slots, testVals);
        if (probeRes.fetches.length > 0 || !probeRes.error || !/Invalid URL/i.test(probeRes.error.message)) {
          s.isOrigin = true;
          upgradedOrigin = true;
          break;
        }
      }
    }
    if (upgradedOrigin) {
      rebuildTable();
      allVals = buildAllFilledValues();
      runA = await runWith(slots, allVals);
    }
  };

  await filterBrokenStorageAndUpgradeOrigins();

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
  for (const k of runA.rootPropReads) {
    if (k === 'route' || k === 'screen' || k === 'bakedParam') continue;
    const id = `prop:${k}`;
    if (!slotMap.has(id)) {
      const s: SlotDescriptor = { kind: 'prop', key: k, source: 'rootProp' };
      slotMap.set(id, s);
      slots.push(s);
      addedSecondary = true;
    }
  }
  if (addedSecondary) {
    rebuildTable();
    allVals = buildAllFilledValues();
    runA = await runWith(slots, allVals);
    await filterBrokenStorageAndUpgradeOrigins();
  }

  const useRunA = runA.fetches.length > 0;
  const baselineFetches = useRunA ? runA.fetches : run0.fetches;
  const baselineVals = useRunA ? allVals : {};
  if (baselineFetches.length === 0) {
    return { specs: [], errors: [], warnings: [] };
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
    return { specs: [], errors, warnings: [] };
  }

  // 3. Run D (Clock/PRNG/UUID Perturbation around the chosen baseline inputs)
  const runD = await runWith(slots, baselineVals, {
    clockMs: 1_700_000_999_999,
    randVal: 0.876543,
    uuidVal: '22222222-2222-4222-8222-222222222222',
    randByte: 0x7a,
  });
  if (!fetchesEqual(baselineFetches, runD.fetches)) {
    const culprit =
      baselineFetches.find((f, idx) => !runD.fetches[idx] || !fetchesEqual([f], [runD.fetches[idx]])) ??
      baselineFetches[0];
    errors.push({
      ...locateFromStack(culprit.stack, where, fallbackFile),
      id: 'first-screen-fetch-dynamic',
      message: `first-frame fetch() URL, headers, or body depend on clock/random runtime values (Date.now(), Math.random(), or crypto.randomUUID/getRandomValues) and cannot match at hydration (${optOut})`,
    });
    return { specs: [], errors, warnings: [] };
  }

  // 4. Run S_i (Per-Slot Perturbation around Run A)
  const urlReplacements: MultiSlotReplacement[][] = baselineFetches.map(() => []);
  const headerReplacements: Map<string, MultiSlotReplacement[]>[] = baselineFetches.map(() => new Map());
  const bodyReplacements: MultiSlotReplacement[][] = baselineFetches.map(() => []);
  const usedSlotsPerFetch: Set<SlotDescriptor>[] = baselineFetches.map(() => new Set());

  for (const slot of slots) {
    if (!useRunA) break;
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
      return { specs: [], errors, warnings: [] };
    }

    let rEnc: SingleRunOutput | null = null;
    const ensureEncRun = async () => {
      if (rEnc === null && pv.vEnc !== undefined) {
        rEnc = await runWith(slots, { ...allVals, [id]: pv.vEnc });
      }
      return rEnc;
    };
    let rJson: SingleRunOutput | null = null;
    const ensureJsonRun = async () => {
      if (rJson === null && pv.vJson !== undefined) {
        rJson = await runWith(slots, { ...allVals, [id]: pv.vJson });
      }
      return rJson;
    };

    for (let i = 0; i < baselineFetches.length; i++) {
      const b = baselineFetches[i];
      const f1 = r1.fetches[i];
      const f2 = r2.fetches[i];

      if (
        f1.method !== b.method ||
        f2.method !== b.method ||
        f1.credentials !== b.credentials ||
        f2.credentials !== b.credentials ||
        Boolean(f1.hasNonStringBody) !== Boolean(b.hasNonStringBody) ||
        Boolean(f2.hasNonStringBody) !== Boolean(b.hasNonStringBody)
      ) {
        errors.push({
          ...locateFromStack(b.stack, where, fallbackFile),
          id: 'first-screen-fetch-transformed',
          message: `first-frame fetch() varies method, credentials, or body kind based on ${id}, which Frame 0 cannot express statically (${optOut})`,
        });
        return { specs: [], errors, warnings: [] };
      }

      if (f1.url !== b.url || f2.url !== b.url) {
        const encOut = await ensureEncRun();
        const encUrl = encOut && encOut.fetches.length === baselineFetches.length ? encOut.fetches[i].url : undefined;
        const diff = diffSlotInString(b.url, pv.a, f1.url, pv.v1, f2.url, pv.v2, {
          sEnc: encUrl,
          vEnc: pv.vEnc,
          kind: 'url',
        });
        if (diff.status === 'transformed') {
          errors.push({
            ...locateFromStack(b.stack, where, fallbackFile),
            id: 'first-screen-fetch-transformed',
            message: `first-frame fetch() transforms ${id} before passing it to URL ${JSON.stringify(b.url)}; only raw or encodeURIComponent() interpolation is supported (${optOut})`,
          });
          return { specs: [], errors, warnings: [] };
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
          kind: 'header',
        });
        if (diff.status === 'transformed') {
          errors.push({
            ...locateFromStack(b.stack, where, fallbackFile),
            id: 'first-screen-fetch-transformed',
            message: `first-frame fetch() transforms ${id} inside header "${hk}"; pass the ready-to-send value (${optOut})`,
          });
          return { specs: [], errors, warnings: [] };
        }
        if (diff.status === 'matched') {
          usedSlotsPerFetch[i].add(slot);
          const list = headerReplacements[i].get(hk) ?? [];
          for (const sp of diff.spans) list.push({ ...sp, slot });
          headerReplacements[i].set(hk, list);
        }
      }

      const bBody = b.body ?? '';
      const b1 = f1.body ?? '';
      const b2 = f2.body ?? '';
      if (b1 !== bBody || b2 !== bBody) {
        const jsonOut = await ensureJsonRun();
        const jsonBody =
          jsonOut && jsonOut.fetches.length === baselineFetches.length
            ? (jsonOut.fetches[i].body ?? undefined)
            : undefined;
        const encOut = jsonBody === undefined ? await ensureEncRun() : null;
        const encBody =
          encOut && encOut.fetches.length === baselineFetches.length
            ? (encOut.fetches[i].body ?? undefined)
            : undefined;
        const diff = diffSlotInString(bBody, pv.a, b1, pv.v1, b2, pv.v2, {
          sJson: jsonBody,
          vJson: pv.vJson,
          sEnc: encBody,
          vEnc: pv.vEnc,
          kind: 'body',
        });
        if (diff.status === 'transformed') {
          errors.push({
            ...locateFromStack(b.stack, where, fallbackFile),
            id: 'first-screen-fetch-transformed',
            message: `first-frame fetch() transforms ${id} inside request body; only raw, JSON string, or encodeURIComponent() interpolation is supported (${optOut})`,
          });
          return { specs: [], errors, warnings: [] };
        }
        if (diff.status === 'matched') {
          usedSlotsPerFetch[i].add(slot);
          for (const sp of diff.spans) {
            bodyReplacements[i].push({ ...sp, slot });
          }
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
        return { specs: [], errors, warnings: [] };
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
      return { specs: [], errors, warnings: [] };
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
        return { specs: [], errors, warnings: [] };
      }
      tplHeaders[hk] = th;
    }

    const tplBody = b.body !== null ? buildTemplateFromSpans(b.body, bodyReplacements[i]) : null;
    if (b.body !== null && tplBody === null) {
      errors.push({
        ...locateFromStack(b.stack, where, fallbackFile),
        id: 'first-screen-fetch-transformed',
        message: `first-frame fetch() has overlapping dynamic spans in request body (${optOut})`,
      });
      return { specs: [], errors, warnings: [] };
    }

    const staticIssue = validatePrefetchCapture(b, tplUrl, tplHeaders, requiredPerFetch[i], {
      templateBody: tplBody,
      webMode: input.webMode,
    });
    if (staticIssue) {
      errors.push({
        ...locateFromStack(b.stack, where, fallbackFile),
        id: staticIssue.id,
        message: staticIssue.message,
      });
      return { specs: [], errors, warnings: [] };
    }

    // Joint Verification (Run J): prove rendered template matches Run J exactly across all slots simultaneously.
    if (runJ && usedSlotsPerFetch[i].size > 0) {
      const jf = runJ.fetches[i];
      const renderedUrl = renderPrefetchTemplate(tplUrl, jointVals, true);
      if (!jf || jf.method !== b.method || jf.credentials !== b.credentials || renderedUrl !== jf.url) {
        errors.push({
          ...locateFromStack(b.stack, where, fallbackFile),
          id: 'first-screen-fetch-transformed',
          message: `first-frame fetch() URL failed joint multi-slot verification (${optOut})`,
        });
        return { specs: [], errors, warnings: [] };
      }
      if (Object.keys(jf.headers).length !== Object.keys(tplHeaders).length) {
        errors.push({
          ...locateFromStack(b.stack, where, fallbackFile),
          id: 'first-screen-fetch-transformed',
          message: `first-frame fetch() headers changed shape during joint multi-slot verification (${optOut})`,
        });
        return { specs: [], errors, warnings: [] };
      }
      for (const [hk, th] of Object.entries(tplHeaders)) {
        const renderedH = renderPrefetchTemplate(th, jointVals, false);
        if (renderedH !== jf.headers[hk]) {
          errors.push({
            ...locateFromStack(b.stack, where, fallbackFile),
            id: 'first-screen-fetch-transformed',
            message: `first-frame fetch() header "${hk}" failed joint multi-slot verification (${optOut})`,
          });
          return { specs: [], errors, warnings: [] };
        }
      }
      if (tplBody !== null || jf.body !== null) {
        const renderedBody = tplBody !== null ? renderPrefetchTemplate(tplBody, jointVals, false) : null;
        if (renderedBody !== jf.body) {
          errors.push({
            ...locateFromStack(b.stack, where, fallbackFile),
            id: 'first-screen-fetch-transformed',
            message: `first-frame fetch() body failed joint multi-slot verification (${optOut})`,
          });
          return { specs: [], errors, warnings: [] };
        }
      }
    }

    const spec: PrefetchSpec = {
      method: b.method.toUpperCase() as 'GET' | 'HEAD' | 'POST',
      url: tplUrl,
      ...(Object.keys(tplHeaders).length > 0 ? { headers: tplHeaders } : {}),
      ...(tplBody !== null && tplBody.length > 0 ? { body: tplBody } : {}),
      ...(requiredPerFetch[i].length > 0 ? { require: [...requiredPerFetch[i]].sort() } : {}),
      ...(b.credentials !== 'same-origin' ? { credentials: b.credentials } : {}),
    };
    specs.push(spec);
  }

  return { specs, errors, warnings: [] };
}

export interface NativePrefetchMap {
  single?: PrefetchSpec[];
  byScreen: Map<string, PrefetchSpec[]>;
  warnings: string[];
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
  const empty: NativePrefetchMap = { byScreen: new Map(), warnings: [] };
  if (!opts.baked || opts.dev || opts.prefetch === false || !inputs.bundle.binaryFetch) {
    return empty;
  }
  if (opts.resumableWake === 'interaction') {
    return empty;
  }

  const lookups = sourceLookups(inputs.chunks, opts.root, null, undefined, inputs.split);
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
  const allWarnings: string[] = [];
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
      allWarnings.push(...res.warnings);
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
    allWarnings.push(...res.warnings);
    if (allErrors.length > 0) {
      throwErrors(failClosed(allErrors, opts.root), target);
    }
    return { single: res.specs.length > 0 ? res.specs : undefined, byScreen, warnings: allWarnings };
  }

  if (allErrors.length > 0) {
    throwErrors(failClosed(allErrors, opts.root), target);
  }
  return { byScreen, warnings: allWarnings };
}
