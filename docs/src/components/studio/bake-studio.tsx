'use client';

import type { ChangeEvent, DragEvent } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cpu,
  FolderOpen,
  Grid,
  ImagePlus,
  Languages,
  Layers,
  Loader2,
  Maximize2,
  Monitor,
  Moon,
  RotateCcw,
  Share2,
  ShieldAlert,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Tablet,
  Upload,
} from 'lucide-react';
import { LeftStudioPanel, ParamsQueryBar, RightInspectorPanel } from './inspector-panels';
import { resolveUrlQueryParamsForDetected } from './params-model';
import { SceneStage } from './scene-stage';
import {
  buildStudioShareUrl,
  decodeBakedBytes,
  encodeBakedBytes,
  filterNonEmptyParams,
  parseStudioLocation,
  type StudioShareViewState,
} from './share-url';
import { isHiddenSwiftUiSheet, parseSwiftUiPayload } from './swiftui-preview';
import { formatBytes, type DevicePreset, type SampleEntry, type StudioSnapshot } from './types';
import { BakeWasmEngine } from './wasm-engine';
import './studio.css';

const STATIC_PRESETS: DevicePreset[] = [
  { id: 'iphone-16', label: 'iPhone 16', width: 393, height: 852, safeInsets: [59, 0, 34, 0], chrome: 'ios' },
  {
    id: 'iphone-duo-folded',
    label: 'iPhone Duo (Folded)',
    width: 466,
    height: 678,
    safeInsets: [54, 44, 34, 0],
    chrome: 'ios',
  },
  {
    id: 'iphone-duo-unfolded',
    label: 'iPhone Duo (Unfolded)',
    width: 951,
    height: 669,
    safeInsets: [24, 44, 21, 0],
    chrome: 'ios',
  },
  { id: 'iphone-se', label: 'iPhone SE', width: 375, height: 667, safeInsets: [20, 0, 0, 0], chrome: 'ios' },
  { id: 'pixel-8', label: 'Pixel 8', width: 412, height: 915, safeInsets: [36, 0, 24, 0], chrome: 'android' },
  { id: 'ipad', label: 'iPad', width: 768, height: 1024, safeInsets: [24, 0, 20, 0], chrome: 'ios' },
  { id: 'desktop', label: 'Desktop', width: 960, height: 640, safeInsets: [0, 0, 0, 0], chrome: 'desktop' },
];

function inferRefChrome(w: number, h: number): DevicePreset['chrome'] {
  if (w >= 500 && w >= h * 0.75) return 'desktop';
  if (Math.abs(w - 380) <= 5 && Math.abs(h - 600) <= 5) return 'desktop';
  return 'none';
}

export function BakeStudio() {
  const engineRef = useRef<BakeWasmEngine | null>(null);
  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const assetInputRef = useRef<HTMLInputElement | null>(null);
  const customBakedBytesRef = useRef<Uint8Array | null>(null);
  const encodedCustomBakedRef = useRef<string | null>(null);
  const encodeSeqRef = useRef<number>(0);
  const urlHydratedRef = useRef<boolean>(false);
  const shareResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [samples, setSamples] = useState<SampleEntry[]>([]);
  const [activeFileName, setActiveFileName] = useState<string>('');
  const [activeSampleId, setActiveSampleId] = useState<string | null>(null);
  const [encodedCustomBaked, setEncodedCustomBaked] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [shareStatus, setShareStatus] = useState<{ kind: 'copied' | 'error'; detail?: string } | null>(null);

  const [snapshot, setSnapshot] = useState<StudioSnapshot | null>(null);
  const [timing, setTiming] = useState<{ loadMs: number; commitMs: number }>({ loadMs: 0, commitMs: 0 });

  // Viewport & environment controls
  const [presetId, setPresetId] = useState<string>('ref');
  const [customWidth, setCustomWidth] = useState<number>(390);
  const [customHeight, setCustomHeight] = useState<number>(844);
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [rtl, setRtl] = useState<boolean>(false);
  const [useSafeArea, setUseSafeArea] = useState<boolean>(true);
  const [wireframe, setWireframe] = useState<boolean>(false);
  const [zoomMode, setZoomMode] = useState<'fit' | number>('fit');
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 720, h: 720 });

  // Selection & interactive state
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<number | null>(null);
  const [previewSwiftSheetId, setPreviewSwiftSheetId] = useState<number | null>(null);
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [showParamsBar, setShowParamsBar] = useState<boolean>(false);
  const [localAssets, setLocalAssets] = useState<Record<string, string>>({});
  const [sampleAssetsBaseUrl, setSampleAssetsBaseUrl] = useState<string | undefined>(undefined);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Measure stage container for auto-fit zoom
  useEffect(() => {
    const el = stageWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) setStageSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const refPreset = useMemo<DevicePreset>(() => {
    const rw = Math.round(snapshot?.header?.refWidth || 390);
    const rh = Math.round(snapshot?.header?.refHeight || 844);
    const chrome = inferRefChrome(rw, rh);
    return {
      id: 'ref',
      label: `Ref (${rw}×${rh})`,
      width: rw,
      height: rh,
      safeInsets: chrome === 'ios' ? [47, 0, 34, 0] : [0, 0, 0, 0],
      chrome,
    };
  }, [snapshot?.header?.refWidth, snapshot?.header?.refHeight]);

  const activePreset = useMemo<DevicePreset>(() => {
    if (presetId === 'ref') return refPreset;
    if (presetId === 'custom') {
      return {
        id: 'custom',
        label: 'Custom',
        width: Math.max(240, Math.min(1920, customWidth || 390)),
        height: Math.max(240, Math.min(1920, customHeight || 844)),
        safeInsets: [0, 0, 0, 0],
        chrome: customWidth >= 560 ? 'desktop' : 'none',
      };
    }
    return STATIC_PRESETS.find((p) => p.id === presetId) ?? refPreset;
  }, [presetId, refPreset, customWidth, customHeight]);

  const runCommit = useCallback(
    (
      w: number,
      h: number,
      dark: boolean,
      isRtl: boolean,
      safeInsets: [number, number, number, number],
      loadMs?: number,
    ) => {
      const engine = engineRef.current;
      if (!engine) return;
      try {
        const dpr = typeof window !== 'undefined' ? Math.min(3, Math.max(1, window.devicePixelRatio || 2)) : 2;
        const res = engine.commit({ width: w, height: h, dpr, darkMode: dark, rtl: isRtl, safeInsets });
        setSnapshot(res.snapshot);
        setTiming((prev) => ({ loadMs: loadMs ?? prev.loadMs, commitMs: res.commitMs }));
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : String(err));
      }
    },
    [],
  );

  const loadBakedBytes = useCallback(
    (
      bytes: Uint8Array,
      fileName: string,
      sampleId: string | null,
      opts?: {
        assetsBaseUrl?: string;
        defaultPreset?: string;
        view?: StudioShareViewState;
        preEncodedBaked?: string | null;
      },
    ) => {
      const engine = engineRef.current;
      if (!engine) return false;
      setLoadError(null);
      const nextParams = filterNonEmptyParams(opts?.view?.params);
      const paramsJson = Object.keys(nextParams).length > 0 ? JSON.stringify(nextParams) : undefined;
      const res = engine.loadBaked(bytes, paramsJson);
      if (!res.ok) {
        setLoadError(`BakedError(${res.code}): ${res.message}`);
        return false;
      }

      const seq = ++encodeSeqRef.current;
      if (sampleId !== null) {
        customBakedBytesRef.current = null;
        encodedCustomBakedRef.current = null;
        setEncodedCustomBaked(null);
      } else {
        customBakedBytesRef.current = bytes;
        if (opts?.preEncodedBaked) {
          encodedCustomBakedRef.current = opts.preEncodedBaked;
          setEncodedCustomBaked(opts.preEncodedBaked);
        } else {
          encodedCustomBakedRef.current = null;
          setEncodedCustomBaked(null);
          void encodeBakedBytes(bytes).then((encoded) => {
            if (encodeSeqRef.current === seq) {
              encodedCustomBakedRef.current = encoded;
              setEncodedCustomBaked(encoded);
            }
          });
        }
      }

      setActiveFileName(fileName);
      setActiveSampleId(sampleId);
      setSampleAssetsBaseUrl(opts?.assetsBaseUrl);
      setSelectedNodeId(null);
      setHoveredNodeId(null);
      setPreviewSwiftSheetId(null);
      setParamValues(nextParams);

      const nextDark = opts?.view?.darkMode ?? darkMode;
      const nextRtl = opts?.view?.rtl ?? rtl;
      const nextSafeArea = opts?.view?.useSafeArea ?? useSafeArea;
      const nextWireframe = opts?.view?.wireframe ?? wireframe;

      if (opts?.view?.darkMode !== undefined) setDarkMode(nextDark);
      if (opts?.view?.rtl !== undefined) setRtl(nextRtl);
      if (opts?.view?.useSafeArea !== undefined) setUseSafeArea(nextSafeArea);
      if (opts?.view?.wireframe !== undefined) setWireframe(nextWireframe);

      // Peek refWidth/refHeight directly from the .baked header (offsets 24 and 28) so first commit uses exact ref viewport!
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const refW = bytes.byteLength >= 32 ? Math.round(dv.getFloat32(24, true)) || 390 : 390;
      const refH = bytes.byteLength >= 32 ? Math.round(dv.getFloat32(28, true)) || 844 : 844;

      const requestedPreset = opts?.view?.preset ?? opts?.defaultPreset;
      if (requestedPreset === 'custom') {
        const w = opts?.view?.width ?? refW;
        const h = opts?.view?.height ?? refH;
        setPresetId('custom');
        setCustomWidth(w);
        setCustomHeight(h);
        runCommit(w, h, nextDark, nextRtl, [0, 0, 0, 0], res.loadMs);
        return true;
      }

      const presetOverride =
        requestedPreset && requestedPreset !== 'ref' ? STATIC_PRESETS.find((p) => p.id === requestedPreset) : undefined;

      if (presetOverride) {
        setPresetId(presetOverride.id);
        setCustomWidth(presetOverride.width);
        setCustomHeight(presetOverride.height);
        const insets: [number, number, number, number] = nextSafeArea ? presetOverride.safeInsets : [0, 0, 0, 0];
        runCommit(presetOverride.width, presetOverride.height, nextDark, nextRtl, insets, res.loadMs);
        return true;
      }

      setPresetId('ref');
      setCustomWidth(refW);
      setCustomHeight(refH);

      const chrome = inferRefChrome(refW, refH);
      const insets: [number, number, number, number] = nextSafeArea && chrome === 'ios' ? [47, 0, 34, 0] : [0, 0, 0, 0];
      runCommit(refW, refH, nextDark, nextRtl, insets, res.loadMs);
      return true;
    },
    [darkMode, rtl, useSafeArea, wireframe, runCommit],
  );

  const loadSample = useCallback(
    async (entry: SampleEntry, viewOverride?: StudioShareViewState) => {
      try {
        setLoadError(null);
        const resp = await fetch(entry.url);
        if (!resp.ok) throw new Error(`Could not fetch ${entry.url} (${resp.status})`);
        const buf = new Uint8Array(await resp.arrayBuffer());
        const ok = loadBakedBytes(buf, entry.url.split('/').pop() ?? `${entry.id}.baked`, entry.id, {
          assetsBaseUrl: entry.assetsBaseUrl,
          defaultPreset: entry.defaultPreset,
          view: viewOverride,
        });
        if (ok && typeof window !== 'undefined' && (window.location.hash || window.location.search)) {
          const next = buildStudioShareUrl({
            baseUrl: window.location.pathname,
            sampleId: entry.id,
          });
          window.history.replaceState(null, '', next.url);
        }
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : String(err));
      }
    },
    [loadBakedBytes],
  );

  const buildCurrentShareUrl = useCallback(
    (encodedOverride?: string | null) => {
      const baseUrl = typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '';
      const view: StudioShareViewState = {
        preset: presetId,
        width: presetId === 'custom' ? customWidth : undefined,
        height: presetId === 'custom' ? customHeight : undefined,
        darkMode,
        rtl,
        useSafeArea,
        wireframe,
        params: paramValues,
      };
      return buildStudioShareUrl({
        baseUrl,
        sampleId: activeSampleId,
        encodedBaked: activeSampleId === null ? (encodedOverride ?? encodedCustomBakedRef.current) : null,
        fileName: activeFileName,
        view,
      });
    },
    [
      presetId,
      customWidth,
      customHeight,
      darkMode,
      rtl,
      useSafeArea,
      wireframe,
      paramValues,
      activeSampleId,
      activeFileName,
    ],
  );

  // Boot Rust WASM engine + load initial shared URL or sample
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [engine, manifestRes] = await Promise.all([
          BakeWasmEngine.create('/studio/bake-core.wasm'),
          fetch('/studio/samples/manifest.json').catch(() => null),
          typeof document !== 'undefined' && document.fonts
            ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 400))])
            : Promise.resolve(),
        ]);
        engine.clearTextCache();
        if (cancelled) {
          engine.dispose();
          return;
        }
        engineRef.current = engine;
        setEngineReady(true);

        let list: SampleEntry[] = [];
        if (manifestRes && manifestRes.ok) {
          list = (await manifestRes.json()) as SampleEntry[];
          setSamples(list);
        }

        const parsed = parseStudioLocation(window.location.search, window.location.hash);
        const isSiteDark = document.documentElement.classList.contains('dark');
        const initialView: StudioShareViewState = {
          ...parsed.view,
          darkMode: parsed.view.darkMode ?? isSiteDark,
          rtl: parsed.view.rtl ?? false,
          useSafeArea: parsed.view.useSafeArea ?? true,
          wireframe: parsed.view.wireframe ?? false,
        };

        const bootWithBytes = (
          buf: Uint8Array,
          fileName: string,
          sampleId: string | null,
          opts?: { assetsBaseUrl?: string; defaultPreset?: string; preEncodedBaked?: string | null },
        ) => {
          const nextParams = filterNonEmptyParams(initialView.params);
          const paramsJson = Object.keys(nextParams).length > 0 ? JSON.stringify(nextParams) : undefined;
          const r = engine.loadBaked(buf, paramsJson);
          if (cancelled) return;
          if (!r.ok) {
            setLoadError(`BakedError(${r.code}): ${r.message}`);
            return;
          }

          if (sampleId === null) {
            customBakedBytesRef.current = buf;
            encodedCustomBakedRef.current = opts?.preEncodedBaked ?? null;
            setEncodedCustomBaked(opts?.preEncodedBaked ?? null);
          }

          const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
          const refW = buf.byteLength >= 32 ? Math.round(dv.getFloat32(24, true)) || 390 : 390;
          const refH = buf.byteLength >= 32 ? Math.round(dv.getFloat32(28, true)) || 844 : 844;
          const requestedPreset = initialView.preset ?? opts?.defaultPreset;
          const presetOverride =
            requestedPreset && requestedPreset !== 'ref' && requestedPreset !== 'custom'
              ? STATIC_PRESETS.find((p) => p.id === requestedPreset)
              : undefined;

          const initPresetId = requestedPreset === 'custom' ? 'custom' : presetOverride ? presetOverride.id : 'ref';
          const initW = requestedPreset === 'custom' ? (initialView.width ?? refW) : (presetOverride?.width ?? refW);
          const initH = requestedPreset === 'custom' ? (initialView.height ?? refH) : (presetOverride?.height ?? refH);
          const initDark = initialView.darkMode ?? isSiteDark;
          const initRtl = initialView.rtl ?? false;
          const initSafe = initialView.useSafeArea ?? true;
          const initWireframe = initialView.wireframe ?? false;

          setDarkMode(initDark);
          setRtl(initRtl);
          setUseSafeArea(initSafe);
          setWireframe(initWireframe);
          setPresetId(initPresetId);
          setCustomWidth(initW);
          setCustomHeight(initH);
          setActiveFileName(fileName);
          setActiveSampleId(sampleId);
          setSampleAssetsBaseUrl(opts?.assetsBaseUrl);
          setParamValues(nextParams);

          const chrome = initPresetId === 'ref' ? inferRefChrome(refW, refH) : undefined;
          const insets: [number, number, number, number] = !initSafe
            ? [0, 0, 0, 0]
            : presetOverride
              ? presetOverride.safeInsets
              : chrome === 'ios'
                ? [47, 0, 34, 0]
                : [0, 0, 0, 0];
          const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 2));
          const committed = engine.commit({
            width: initW,
            height: initH,
            dpr,
            darkMode: initDark,
            rtl: initRtl,
            safeInsets: insets,
          });
          // Also auto-fill any matching plain URL query parameters (e.g. ?tab=wear&id=42)
          const detected = committed.snapshot.header?.detectedParams ?? [];
          const resolvedParams = resolveUrlQueryParamsForDetected(window.location.search, detected, nextParams);
          const hasExtraUrlParams = Object.keys(resolvedParams).length > Object.keys(nextParams).length;
          if (hasExtraUrlParams) {
            const reloaded = engine.setParams(JSON.stringify(resolvedParams));
            if (reloaded.ok) {
              const recommitted = engine.commit({
                width: initW,
                height: initH,
                dpr,
                darkMode: initDark,
                rtl: initRtl,
                safeInsets: insets,
              });
              setParamValues(resolvedParams);
              setSnapshot(recommitted.snapshot);
              setTiming({ loadMs: reloaded.loadMs, commitMs: recommitted.commitMs });
              return;
            }
          }
          setSnapshot(committed.snapshot);
          setTiming({ loadMs: r.loadMs, commitMs: committed.commitMs });
        };

        if (parsed.source.kind === 'baked') {
          try {
            const bytes = await decodeBakedBytes(parsed.source.encoded);
            if (!cancelled) {
              bootWithBytes(bytes, parsed.source.fileName, null, {
                preEncodedBaked: parsed.source.encoded,
              });
            }
          } catch (err) {
            if (!cancelled) {
              setLoadError(err instanceof Error ? err.message : String(err));
            }
          }
        } else {
          const requestedSample = parsed.source.kind === 'sample' ? parsed.source.sampleId : null;
          const initial = (requestedSample ? list.find((s) => s.id === requestedSample) : null) ?? list[0];
          if (initial) {
            const resp = await fetch(initial.url);
            if (resp.ok && !cancelled) {
              const buf = new Uint8Array(await resp.arrayBuffer());
              bootWithBytes(buf, initial.url.split('/').pop() ?? `${initial.id}.baked`, initial.id, {
                assetsBaseUrl: initial.assetsBaseUrl,
                defaultPreset: initial.defaultPreset,
              });
            }
          }
        }

        if (!cancelled) {
          urlHydratedRef.current = true;
        }
      } catch (err) {
        if (!cancelled) {
          setEngineError(err instanceof Error ? err.message : String(err));
        }
      }
    })();

    return () => {
      cancelled = true;
      if (shareResetTimerRef.current) clearTimeout(shareResetTimerRef.current);
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  // Keep the URL hash automatically synced when inspecting a custom uploaded .baked snapshot
  useEffect(() => {
    if (!urlHydratedRef.current || activeSampleId !== null || !encodedCustomBaked) return;
    const built = buildCurrentShareUrl(encodedCustomBaked);
    if (!built.exceedsHistoryLimit && typeof window !== 'undefined') {
      const targetRelative = `${window.location.pathname}${built.url.slice(window.location.origin.length + window.location.pathname.length)}`;
      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== targetRelative) {
        window.history.replaceState(null, '', targetRelative);
      }
    }
  }, [encodedCustomBaked, activeSampleId, buildCurrentShareUrl]);

  // Support pasting or navigating to another #baked=... or #sample=... hash in the same tab
  useEffect(() => {
    if (!engineReady) return;
    const onHashChange = () => {
      const parsed = parseStudioLocation(window.location.search, window.location.hash);
      const source = parsed.source;
      if (source.kind === 'baked' && source.encoded !== encodedCustomBakedRef.current) {
        void decodeBakedBytes(source.encoded)
          .then((bytes) => {
            loadBakedBytes(bytes, source.fileName, null, {
              view: parsed.view,
              preEncodedBaked: source.encoded,
            });
          })
          .catch((err) => {
            setLoadError(err instanceof Error ? err.message : String(err));
          });
      } else if (source.kind === 'sample') {
        const chosen = samples.find((s) => s.id === source.sampleId);
        if (chosen) void loadSample(chosen, parsed.view);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [engineReady, loadBakedBytes, loadSample, samples]);

  const handleCopyShareLink = useCallback(async () => {
    if (shareResetTimerRef.current) {
      clearTimeout(shareResetTimerRef.current);
      shareResetTimerRef.current = null;
    }
    try {
      let encoded = encodedCustomBakedRef.current;
      if (activeSampleId === null && !encoded && customBakedBytesRef.current) {
        encoded = await encodeBakedBytes(customBakedBytesRef.current);
        encodedCustomBakedRef.current = encoded;
        setEncodedCustomBaked(encoded);
      }

      const built = buildCurrentShareUrl(encoded);
      if (!built.exceedsHistoryLimit && typeof window !== 'undefined') {
        const relative = `${window.location.pathname}${built.url.slice(window.location.origin.length + window.location.pathname.length)}`;
        window.history.replaceState(null, '', relative);
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(built.url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = built.url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }

      const notes: string[] = [];
      if (built.isLong) {
        notes.push(`${formatBytes(built.length)} URL — some chat apps may truncate very long links`);
      }
      if (activeSampleId === null && Object.keys(localAssets).length > 0) {
        notes.push('separately attached local Assets images are not embedded in the URL');
      }
      setShareStatus({ kind: 'copied', detail: notes.length > 0 ? notes.join('; ') : undefined });
    } catch (err) {
      setShareStatus({
        kind: 'error',
        detail: err instanceof Error ? err.message : 'Failed to copy share link',
      });
    } finally {
      shareResetTimerRef.current = setTimeout(() => {
        setShareStatus(null);
      }, 4500);
    }
  }, [activeSampleId, buildCurrentShareUrl, localAssets]);

  // Re-commit in Rust WASM whenever viewport, dark mode, RTL, or safe-area changes
  useEffect(() => {
    if (!engineReady || !snapshot) return;
    const insets: [number, number, number, number] = useSafeArea ? activePreset.safeInsets : [0, 0, 0, 0];
    runCommit(activePreset.width, activePreset.height, darkMode, rtl, insets);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePreset.width, activePreset.height, darkMode, rtl, useSafeArea, activePreset.id]);

  const handleReplaceParams = useCallback(
    (next: Record<string, string>) => {
      setParamValues(next);
      const engine = engineRef.current;
      if (!engine) return;
      const nonEmpty: Record<string, string> = {};
      for (const [k, v] of Object.entries(next)) {
        if (v !== '') nonEmpty[k] = v;
      }
      const res = engine.setParams(JSON.stringify(nonEmpty));
      if (!res.ok) {
        setLoadError(`BakedError(${res.code}): ${res.message}`);
        return;
      }
      const insets: [number, number, number, number] = useSafeArea ? activePreset.safeInsets : [0, 0, 0, 0];
      runCommit(activePreset.width, activePreset.height, darkMode, rtl, insets, res.loadMs);
    },
    [useSafeArea, activePreset, darkMode, rtl, runCommit],
  );

  const handleChangeParam = useCallback(
    (key: string, value: string) => {
      handleReplaceParams({ ...paramValues, [key]: value });
    },
    [paramValues, handleReplaceParams],
  );

  const handleScrollContainer = useCallback((nodeId: number, sx: number, sy: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    const updated = engine.setScroll(nodeId, sx, sy);
    setSnapshot(updated);
  }, []);

  const handleIncomingFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (list.length === 0) return;

      const nextAssets: Record<string, string> = {};
      let bakedFile: File | null = null;

      for (const f of list) {
        const lower = f.name.toLowerCase();
        if (lower.endsWith('.baked')) {
          if (!bakedFile) bakedFile = f;
        } else if (/\.(png|jpe?g|webp|gif|svg|avif)$/.test(lower)) {
          const url = URL.createObjectURL(f);
          nextAssets[f.name] = url;
          const rel = (f as any).webkitRelativePath as string | undefined;
          if (rel) nextAssets[rel.replace(/^[^/]+\//, '')] = url;
        } else if (!bakedFile && list.length === 1) {
          // Still feed unknown single files into Rust fail-closed validator so user sees exact BakedError!
          bakedFile = f;
        }
      }

      if (Object.keys(nextAssets).length > 0) {
        setLocalAssets((prev) => ({ ...prev, ...nextAssets }));
      }
      if (bakedFile) {
        const bytes = new Uint8Array(await bakedFile.arrayBuffer());
        loadBakedBytes(bytes, bakedFile.name, null);
      }
    },
    [loadBakedBytes],
  );

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      void handleIncomingFiles(e.target.files);
      e.target.value = '';
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      void handleIncomingFiles(e.dataTransfer.files);
    }
  };

  const computedZoom = useMemo(() => {
    if (typeof zoomMode === 'number') return zoomMode;
    const availW = Math.max(240, stageSize.w - 56);
    const availH = Math.max(240, stageSize.h - 72);
    const chromeExtra =
      activePreset.chrome === 'desktop'
        ? 32
        : activePreset.chrome === 'ios' && useSafeArea && activePreset.safeInsets[0] >= 40
          ? 44
          : 0;
    const totalH = activePreset.height + chromeExtra;
    const fit = Math.min(1, availW / activePreset.width, availH / totalH);
    return Math.max(0.35, Math.round(fit * 100) / 100);
  }, [zoomMode, stageSize, activePreset, useSafeArea]);

  // Discover any hidden SwiftUI bottom sheets in the current snapshot so user can preview them with 1 click
  const hiddenSwiftSheets = useMemo(() => {
    if (!snapshot) return [];
    const out: Array<{ nodeId: number; title: string }> = [];
    for (const rec of snapshot.paint) {
      if (rec.content.kind === 'swiftUi') {
        const info = isHiddenSwiftUiSheet(parseSwiftUiPayload(rec.content.payload));
        if (info.isSheet && !info.isPresented) {
          out.push({ nodeId: rec.nodeId, title: info.title });
        }
      }
    }
    return out;
  }, [snapshot]);

  return (
    <div
      className="studio-root relative flex h-[calc(100vh-56px)] min-h-[620px] w-full flex-col overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={onDrop}
    >
      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        data-testid="baked-file-input"
        type="file"
        accept=".baked,application/octet-stream"
        onChange={onFileChange}
        className="hidden"
      />
      <input ref={assetInputRef} type="file" multiple accept="image/*" onChange={onFileChange} className="hidden" />

      {/* Full-window Drop Overlay */}
      {isDragging && (
        <div
          onDragLeave={() => setIsDragging(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs"
        >
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-[#ff8956] bg-[var(--studio-surface)] px-10 py-8 text-center shadow-2xl">
            <Upload size={34} className="text-[#b4421c] dark:text-[#ff8956]" />
            <p className="text-base font-semibold">Drop your `.baked` file to preview</p>
            <p className="text-xs text-[var(--studio-muted)]">
              Runs locally in your browser with the Rust <code className="font-mono">bake-core</code> WASM engine.
            </p>
          </div>
        </div>
      )}

      {/* Top Toolbar */}
      <header className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-1.5">
        {/* Open File + Samples */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#b4421c] px-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#953514] dark:bg-[#ff8956] dark:text-[#1c1715] dark:hover:bg-[#ffa67d]"
          >
            <FolderOpen size={13} />
            Open .baked
          </button>

          <button
            type="button"
            title="Attach local images referenced by the .baked snapshot"
            onClick={() => assetInputRef.current?.click()}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-bg)] px-2 text-xs font-medium text-[var(--studio-muted)] transition-colors hover:text-[var(--studio-text)]"
          >
            <ImagePlus size={13} />
            <span className="hidden 2xl:inline">Assets</span>
            {Object.keys(localAssets).length > 0 && (
              <span className="rounded bg-[#b4421c]/15 px-1 font-mono text-[10px] text-[#b4421c] dark:text-[#ff8956]">
                {Object.keys(localAssets).length}
              </span>
            )}
          </button>

          {samples.length > 0 && (
            <select
              aria-label="Sample .baked snapshot"
              value={activeSampleId ?? '__custom__'}
              onChange={(e) => {
                const chosen = samples.find((s) => s.id === e.target.value);
                if (chosen) void loadSample(chosen);
              }}
              className="h-8 max-w-[190px] truncate rounded-lg border border-[var(--studio-border)] bg-[var(--studio-bg)] px-2 text-xs font-medium text-[var(--studio-text)] focus:border-[#b4421c] focus:outline-none dark:focus:border-[#ff8956]"
            >
              {!activeSampleId && activeFileName && <option value="__custom__">{activeFileName}</option>}
              {samples.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({formatBytes(s.bytes)})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="h-4 w-px shrink-0 bg-[var(--studio-border)]" />

        {/* Viewport Device Presets */}
        <div className="flex shrink-0 items-center gap-1">
          <select
            aria-label="Viewport preset"
            value={presetId}
            onChange={(e) => {
              const id = e.target.value;
              setPresetId(id);
              const found = id === 'ref' ? refPreset : STATIC_PRESETS.find((p) => p.id === id);
              if (found) {
                setCustomWidth(found.width);
                setCustomHeight(found.height);
              }
            }}
            className="h-8 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-bg)] px-2 text-xs font-medium text-[var(--studio-text)] focus:border-[#b4421c] focus:outline-none"
          >
            <option value="ref">{refPreset.label}</option>
            {STATIC_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} ({p.width}×{p.height})
              </option>
            ))}
            <option value="custom">Custom</option>
          </select>

          <div className="hidden items-center gap-0.5 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-bg)] px-1 sm:flex">
            <input
              aria-label="Viewport width"
              type="number"
              min={240}
              max={1920}
              value={activePreset.width}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v > 0) {
                  setCustomWidth(v);
                  setCustomHeight(activePreset.height);
                  setPresetId('custom');
                }
              }}
              className="h-7 w-11 bg-transparent text-center font-mono text-[11px] focus:outline-none"
            />
            <span className="text-[10px] text-[var(--studio-faint)]">×</span>
            <input
              aria-label="Viewport height"
              type="number"
              min={240}
              max={1920}
              value={activePreset.height}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v > 0) {
                  setCustomWidth(activePreset.width);
                  setCustomHeight(v);
                  setPresetId('custom');
                }
              }}
              className="h-7 w-11 bg-transparent text-center font-mono text-[11px] focus:outline-none"
            />
          </div>
        </div>

        <div className="h-4 w-px shrink-0 bg-[var(--studio-border)]" />

        {/* Environment Toggles */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            title="Toggle prefers-color-scheme in Rust bake-css"
            onClick={() => setDarkMode((v) => !v)}
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors ${
              darkMode
                ? 'border-[#ff8956]/40 bg-[#ff8956]/12 text-[#b4421c] dark:text-[#ff8956]'
                : 'border-[var(--studio-border)] bg-[var(--studio-bg)] text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
            }`}
          >
            {darkMode ? <Moon size={13} /> : <Sun size={13} />}
            <span className="hidden xl:inline">{darkMode ? 'Dark' : 'Light'}</span>
          </button>

          <button
            type="button"
            title="Toggle Safe Area Insets (env(safe-area-inset-*))"
            onClick={() => setUseSafeArea((v) => !v)}
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors ${
              useSafeArea
                ? 'border-[#b4421c]/35 bg-[#b4421c]/10 text-[#b4421c] dark:border-[#ff8956]/35 dark:bg-[#ff8956]/12 dark:text-[#ff8956]'
                : 'border-[var(--studio-border)] bg-[var(--studio-bg)] text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
            }`}
          >
            <Smartphone size={13} />
            <span className="hidden xl:inline">Safe Area</span>
          </button>

          <button
            type="button"
            title="Toggle RTL direction in Rust bake-core"
            onClick={() => setRtl((v) => !v)}
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors ${
              rtl
                ? 'border-[#b4421c]/35 bg-[#b4421c]/10 text-[#b4421c] dark:border-[#ff8956]/35 dark:bg-[#ff8956]/12 dark:text-[#ff8956]'
                : 'border-[var(--studio-border)] bg-[var(--studio-bg)] text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
            }`}
          >
            <Languages size={13} />
            <span className="hidden 2xl:inline">RTL</span>
          </button>

          <button
            type="button"
            title="Toggle Taffy layout wireframe bounds"
            onClick={() => setWireframe((v) => !v)}
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors ${
              wireframe
                ? 'border-[#b4421c]/35 bg-[#b4421c]/10 text-[#b4421c] dark:border-[#ff8956]/35 dark:bg-[#ff8956]/12 dark:text-[#ff8956]'
                : 'border-[var(--studio-border)] bg-[var(--studio-bg)] text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
            }`}
          >
            <Grid size={13} />
            <span className="hidden xl:inline">Bounds</span>
          </button>

          <button
            type="button"
            data-testid="studio-params-toggle"
            title="Edit query parameters and route launch params"
            onClick={() => setShowParamsBar((v) => !v)}
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors ${
              showParamsBar ||
              (snapshot?.header?.detectedParams.length ?? 0) > 0 ||
              Object.values(paramValues).some((v) => v !== '')
                ? 'border-[#b4421c]/35 bg-[#b4421c]/10 text-[#b4421c] dark:border-[#ff8956]/35 dark:bg-[#ff8956]/12 dark:text-[#ff8956]'
                : 'border-[var(--studio-border)] bg-[var(--studio-bg)] text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
            }`}
          >
            <SlidersHorizontal size={13} />
            <span className="hidden xl:inline">Params</span>
            {((snapshot?.header?.detectedParams.length ?? 0) > 0 ||
              Object.values(paramValues).some((v) => v !== '')) && (
              <span className="rounded bg-[#b4421c]/15 px-1 font-mono text-[10px] text-[#b4421c] dark:bg-[#ff8956]/20 dark:text-[#ff8956]">
                {Math.max(
                  snapshot?.header?.detectedParams.length ?? 0,
                  Object.values(paramValues).filter((v) => v !== '').length,
                )}
              </span>
            )}
          </button>
        </div>

        {/* Zoom, Share & Telemetry */}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <div className="hidden items-center rounded-lg border border-[var(--studio-border)] bg-[var(--studio-bg)] p-0.5 md:flex">
            {(['fit', 0.75, 1, 1.25] as const).map((z) => {
              const active = zoomMode === z;
              return (
                <button
                  key={String(z)}
                  type="button"
                  onClick={() => setZoomMode(z)}
                  className={`rounded-md px-1.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-[var(--studio-surface)] text-[var(--studio-text)] shadow-xs'
                      : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
                  }`}
                >
                  {z === 'fit' ? 'Fit' : `${Math.round(z * 100)}%`}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="studio-share-button"
            disabled={!snapshot}
            title="Copy shareable URL with the current .baked snapshot and view settings"
            onClick={() => void handleCopyShareLink()}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              shareStatus?.kind === 'copied'
                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : shareStatus?.kind === 'error'
                  ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
                  : 'border-[var(--studio-border)] bg-[var(--studio-bg)] text-[var(--studio-text)] hover:border-[#b4421c]/50 dark:hover:border-[#ff8956]/50'
            }`}
          >
            {shareStatus?.kind === 'copied' ? <Check size={13} /> : <Share2 size={13} />}
            <span>{shareStatus?.kind === 'copied' ? 'Copied' : 'Share'}</span>
          </button>

          {/* Rust WASM Telemetry Badge */}
          <div
            data-testid="studio-telemetry"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-bg)] px-2 font-mono text-[11px] text-[var(--studio-muted)]"
          >
            <Cpu size={13} className={engineReady ? 'text-emerald-500' : 'text-amber-500'} />
            {engineReady && snapshot ? (
              <span>
                WASM · {timing.commitMs.toFixed(1)}ms · {snapshot.header?.nodeCount ?? 0} nodes
              </span>
            ) : (
              <span>Loading Rust WASM…</span>
            )}
          </div>
          <a
            href="/studio/THIRD_PARTY_NOTICES.txt"
            title="Licenses of the third-party code in the WASM engine"
            className="shrink-0 px-1 text-[11px] text-[var(--studio-muted)] underline hover:text-[var(--studio-text)]"
          >
            Licenses
          </a>
        </div>
      </header>

      {/* Share notice banner (long URL / unembedded local assets / clipboard error) */}
      {shareStatus?.detail && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 border-b px-4 py-1.5 text-xs ${
            shareStatus.kind === 'error'
              ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
          }`}
        >
          <span>
            {shareStatus.kind === 'copied' ? 'Share link copied: ' : ''}
            {shareStatus.detail}
          </span>
          <button
            type="button"
            onClick={() => setShareStatus(null)}
            className="rounded px-2 py-0.5 text-[11px] font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Error banner (fail-closed Rust BakedError or WASM init error) */}
      {(engineError || loadError) && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-700 dark:text-red-300"
        >
          <span className="flex items-center gap-2 font-mono">
            {loadError ? <ShieldAlert size={14} /> : <AlertTriangle size={14} />}
            {engineError ?? loadError}
          </span>
          {loadError && (
            <button
              type="button"
              onClick={() => setLoadError(null)}
              className="rounded px-2 py-0.5 text-[11px] font-medium underline"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* Query & Route Parameters Bar */}
      {snapshot &&
        (showParamsBar ||
          (snapshot.header?.detectedParams.length ?? 0) > 0 ||
          Object.values(paramValues).some((v) => v !== '')) && (
          <ParamsQueryBar
            detectedParams={snapshot.header?.detectedParams ?? []}
            paramValues={paramValues}
            fileName={activeFileName || 'frame.baked'}
            exampleQueries={samples.find((s) => s.id === activeSampleId)?.exampleQueries}
            onChangeParam={handleChangeParam}
            onReplaceParams={handleReplaceParams}
            onClose={() => setShowParamsBar(false)}
          />
        )}

      {/* Main 3-Pane Studio Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)_290px]">
        {/* Left: Node Tree / Binary Header / Embedded CSS */}
        <div className="hidden min-h-0 lg:block">
          {snapshot ? (
            <LeftStudioPanel
              snapshot={snapshot}
              selectedNodeId={selectedNodeId}
              hoveredNodeId={hoveredNodeId}
              previewSwiftSheetId={previewSwiftSheetId}
              paramValues={paramValues}
              onSelectNode={setSelectedNodeId}
              onHoverNode={setHoveredNodeId}
              onToggleSwiftSheet={(id) => setPreviewSwiftSheetId((prev) => (prev === id ? null : id))}
              onChangeParam={handleChangeParam}
              onResetParams={() => handleReplaceParams({})}
            />
          ) : (
            <div className="h-full border-r border-[var(--studio-border)] bg-[var(--studio-surface)] p-4 text-xs text-[var(--studio-muted)]">
              Loading snapshot…
            </div>
          )}
        </div>

        {/* Center: Live Rust WASM Preview Stage */}
        <div
          ref={stageWrapRef}
          className="studio-stage-grid relative flex min-h-0 flex-1 flex-col items-center overflow-auto px-6 py-5"
        >
          {/* File & SwiftUI Sheet Switcher Strip */}
          {snapshot && (
            <div className="mb-4 flex flex-wrap items-center justify-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3 py-1 font-mono text-[11px] text-[var(--studio-muted)] shadow-xs">
                {activePreset.chrome === 'desktop' ? (
                  <Monitor size={12} />
                ) : activePreset.width >= 600 ? (
                  <Tablet size={12} />
                ) : (
                  <Smartphone size={12} />
                )}
                <strong className="font-semibold text-[var(--studio-text)]">{activeFileName}</strong>
                <span>·</span>
                <span>{formatBytes(snapshot.header?.totalBytes ?? 0)}</span>
                <span>·</span>
                <span>{Math.round(computedZoom * 100)}%</span>
              </span>

              {hiddenSwiftSheets.length > 0 && (
                <div className="inline-flex items-center gap-1 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface)] p-0.5 text-[11px] shadow-xs">
                  <button
                    type="button"
                    onClick={() => setPreviewSwiftSheetId(null)}
                    className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                      previewSwiftSheetId === null
                        ? 'bg-[#b4421c] text-white dark:bg-[#ff8956] dark:text-[#1c1715]'
                        : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
                    }`}
                  >
                    Main Screen
                  </button>
                  {hiddenSwiftSheets.map((sh) => (
                    <button
                      key={sh.nodeId}
                      type="button"
                      onClick={() => setPreviewSwiftSheetId(sh.nodeId)}
                      className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                        previewSwiftSheetId === sh.nodeId
                          ? 'bg-sky-600 text-white dark:bg-sky-400 dark:text-neutral-950'
                          : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
                      }`}
                    >
                      Sheet: {sh.title}
                    </button>
                  ))}
                </div>
              )}

              {(() => {
                const scrolled = (snapshot.scrollContainers ?? []).find((c) => c.scrollY > 0.5 || c.scrollX > 0.5);
                if (!scrolled) return null;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      if (!engineRef.current) return;
                      let latest = snapshot;
                      for (const sc of snapshot.scrollContainers ?? []) {
                        if (sc.scrollX > 0 || sc.scrollY > 0) {
                          latest = engineRef.current.setScroll(sc.nodeId, 0, 0);
                        }
                      }
                      setSnapshot(latest);
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--studio-muted)] hover:text-[var(--studio-text)]"
                  >
                    <RotateCcw size={11} />
                    scroll {Math.round(scrolled.scrollY)}px
                  </button>
                );
              })()}
            </div>
          )}

          {/* Stage Content */}
          {!engineReady ? (
            <div className="my-auto flex flex-col items-center gap-3 text-center">
              <Loader2 size={28} className="animate-spin text-[#b4421c] dark:text-[#ff8956]" />
              <p className="text-sm font-medium">Booting Rust bake-core WebAssembly…</p>
              <p className="text-xs text-[var(--studio-muted)]">Taffy 0.16 + bake-css cascade + .baked binary parser</p>
            </div>
          ) : snapshot ? (
            <div
              style={{
                height:
                  (activePreset.height +
                    (activePreset.chrome === 'desktop'
                      ? 32
                      : activePreset.chrome === 'ios' && useSafeArea && activePreset.safeInsets[0] >= 40
                        ? 44
                        : 0) +
                    16) *
                  computedZoom,
              }}
            >
              <SceneStage
                snapshot={snapshot}
                preset={activePreset}
                zoom={computedZoom}
                wireframe={wireframe}
                selectedNodeId={selectedNodeId}
                hoveredNodeId={hoveredNodeId}
                previewSwiftSheetId={previewSwiftSheetId}
                localAssets={localAssets}
                sampleAssetsBaseUrl={sampleAssetsBaseUrl}
                onSelectNode={setSelectedNodeId}
                onHoverNode={setHoveredNodeId}
                onScrollContainer={handleScrollContainer}
              />
            </div>
          ) : (
            <div className="my-auto flex max-w-md flex-col items-center gap-4 rounded-2xl border border-dashed border-[var(--studio-border)] bg-[var(--studio-surface)] p-8 text-center">
              <Layers size={32} className="text-[#b4421c] dark:text-[#ff8956]" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold">Drop a `.baked` file to preview</h2>
                <p className="text-xs leading-relaxed text-[var(--studio-muted)]">
                  Inspect any BakeNative <code className="font-mono">frame.baked</code> binary snapshot using the real
                  Rust <code className="font-mono">bake-core</code> engine compiled to WebAssembly.
                </p>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-full bg-[#b4421c] px-4 py-2 text-xs font-semibold text-white hover:bg-[#953514] dark:bg-[#ff8956] dark:text-[#1c1715]"
              >
                <Maximize2 size={13} />
                Choose .baked file
              </button>
            </div>
          )}
        </div>

        {/* Right: Element Inspector */}
        <div className="hidden min-h-0 lg:block">
          {snapshot ? (
            <RightInspectorPanel
              snapshot={snapshot}
              selectedNodeId={selectedNodeId}
              previewSwiftSheetId={previewSwiftSheetId}
              onToggleSwiftSheet={(id) => setPreviewSwiftSheetId((prev) => (prev === id ? null : id))}
            />
          ) : (
            <div className="h-full border-l border-[var(--studio-border)] bg-[var(--studio-surface)] p-4 text-xs text-[var(--studio-muted)]">
              Waiting for snapshot…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
