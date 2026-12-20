'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, Box, Pause, Play, Sparkles } from 'lucide-react';
import { ProductHeroArtwork, ProductHeroSkeleton } from './launch-frame-artwork';
import {
  CYCLE_DURATION_MS,
  PRODUCT_PRESETS,
  STAGE_PROGRESS,
  nextProductIndex,
  resolveLaunchFrameState,
  type PhoneSnapshotState,
  type ProductPreset,
} from './launch-frame-model';

const DIAGRAM_CSS = `
@keyframes lfd-shimmer {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(100%); }
}
@keyframes lfd-flow-dot {
  0% { transform: translateY(-6px); opacity: 0; }
  25% { opacity: 1; }
  80% { opacity: 1; }
  100% { transform: translateY(14px); opacity: 0; }
}
@keyframes lfd-pop {
  0% { transform: scale(0.96); opacity: 0.35; }
  100% { transform: scale(1); opacity: 1; }
}
.lfd-shimmer {
  background: linear-gradient(90deg, transparent 0%, rgba(148, 163, 184, 0.22) 50%, transparent 100%);
  animation: lfd-shimmer 1.6s ease-in-out infinite;
}
.lfd-flow-dot {
  animation: lfd-flow-dot 1.15s ease-in-out infinite;
}
.lfd-pop {
  animation: lfd-pop 280ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@media (prefers-reduced-motion: reduce) {
  .lfd-shimmer,
  .lfd-flow-dot,
  .lfd-pop {
    animation: none !important;
  }
}
`;

const TONE_BADGE = {
  amber: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
  sky: 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/30',
  emerald: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30',
} as const;

function SkeletonBar({ className }: { className: string }) {
  return (
    <div aria-hidden="true" className={`relative overflow-hidden rounded bg-fd-muted ${className}`}>
      <div className="lfd-shimmer absolute inset-0" />
    </div>
  );
}

function ProductPhone({
  product,
  phone,
  accent,
}: {
  product: ProductPreset;
  phone: PhoneSnapshotState;
  accent?: boolean;
}) {
  return (
    <div
      className={`mx-auto w-full max-w-[232px] overflow-hidden rounded-[22px] border-2 bg-fd-background shadow-sm transition-colors duration-300 ${
        accent && phone.filledFromQuery ? 'border-emerald-500/55' : 'border-fd-border'
      }`}
    >
      {/* Mini status bar */}
      <div className="flex items-center justify-between border-b border-fd-border/70 px-3 py-1.5 text-[10px] text-fd-muted-foreground">
        <span className="font-mono">/product/{product.id}</span>
        <span className="h-1.5 w-8 rounded-full bg-fd-border" aria-hidden="true" />
        <span className="font-medium">{phone.interactive ? 'JS' : 'Frame 0'}</span>
      </div>

      <div className="space-y-2.5 p-2.5">
        {/* Hero image slot */}
        <div className="relative h-[106px] overflow-hidden rounded-xl border border-fd-border/70 bg-fd-muted">
          {phone.showImage ? (
            <div key={`${product.id}-img`} className="lfd-pop relative h-full w-full">
              <ProductHeroArtwork artwork={product.artwork} label={`${product.title} preview`} />
              {phone.filledFromQuery && !phone.interactive && (
                <span className="absolute top-1.5 right-1.5 rounded-full bg-slate-950/75 px-2 py-0.5 font-mono text-[9px] font-semibold text-sky-300 backdrop-blur-xs">
                  from ?img
                </span>
              )}
            </div>
          ) : (
            <ProductHeroSkeleton />
          )}
        </div>

        {/* Title + price slots (category waits for JS fetch) */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            {phone.showTitleAndPrice ? (
              <div key={`${product.id}-title`} className="lfd-pop truncate text-xs font-semibold text-fd-foreground">
                {product.title}
              </div>
            ) : (
              <SkeletonBar className="mt-0.5 h-3 w-24" />
            )}
            {phone.showDetails ? (
              <div key={`${product.id}-cat`} className="lfd-pop text-[10px] text-fd-muted-foreground">
                {product.category}
              </div>
            ) : (
              <SkeletonBar className="h-2 w-14" />
            )}
          </div>
          {phone.showTitleAndPrice ? (
            <span
              key={`${product.id}-price`}
              className="lfd-pop shrink-0 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"
            >
              {product.price}
            </span>
          ) : (
            <SkeletonBar className="h-5 w-11 shrink-0 rounded-md" />
          )}
        </div>

        {/* Extra details fetched after JS starts */}
        <div className="min-h-[28px]">
          {phone.showDetails ? (
            <p className="lfd-pop text-[10.5px] leading-snug text-fd-muted-foreground">{product.description}</p>
          ) : (
            <div className="space-y-1.5 pt-0.5">
              <SkeletonBar className="h-2 w-full" />
              <SkeletonBar className="h-2 w-4/5" />
            </div>
          )}
        </div>

        {/* Action button */}
        <div
          className={`flex h-7 items-center justify-center rounded-lg text-[11px] font-semibold transition-colors duration-300 ${
            phone.interactive
              ? 'bg-fd-primary text-fd-primary-foreground'
              : 'border border-fd-border bg-fd-muted/70 text-fd-muted-foreground'
          }`}
        >
          Add to cart
        </div>

        {/* Status badge */}
        <div
          className={`rounded-lg border px-2 py-1 text-center text-[10px] font-semibold transition-colors duration-300 ${
            TONE_BADGE[phone.statusTone]
          }`}
        >
          {phone.statusLabel}
        </div>
      </div>
    </div>
  );
}

export function LaunchFrameDiagram() {
  const [productIndex, setProductIndex] = useState(0);
  const [progress, setProgress] = useState<number>(STAGE_PROGRESS.frame0);
  const [playing, setPlaying] = useState(true);

  const progressRef = useRef(progress);
  progressRef.current = progress;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (media.matches) {
      setPlaying(false);
      setProgress(STAGE_PROGRESS.frame0);
    } else {
      setProgress(0.08);
    }
  }, []);

  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(now - lastTime, 120);
      lastTime = now;
      const next = progressRef.current + dt / CYCLE_DURATION_MS;
      if (next >= 1) {
        progressRef.current = 0;
        setProgress(0);
        setProductIndex((idx) => nextProductIndex(idx));
      } else {
        progressRef.current = next;
        setProgress(next);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing]);

  const view = resolveLaunchFrameState(progress, productIndex);
  const { product } = view;

  function selectProduct(index: number) {
    setProductIndex(index);
    if (playing) {
      progressRef.current = 0.1;
      setProgress(0.1);
    }
  }

  function jumpToStage(target: 'frame0' | 'hydrated') {
    setPlaying(false);
    const next = STAGE_PROGRESS[target];
    progressRef.current = next;
    setProgress(next);
  }

  function togglePlay() {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (progressRef.current > 0.92) {
      progressRef.current = 0.08;
      setProgress(0.08);
    }
    setPlaying(true);
  }

  return (
    <figure className="not-prose my-6 overflow-hidden rounded-xl border border-fd-border bg-fd-card text-sm">
      <style>{DIAGRAM_CSS}</style>

      {/* Header + product & playback controls */}
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b border-fd-border px-4 py-3">
        <div>
          <div className="font-semibold text-fd-foreground">One baked template, dynamic on Frame 0</div>
          <div className="text-xs text-fd-muted-foreground">
            Same <code>frames/product__param_id.baked</code> file — query params swap values before JS runs
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            className="inline-flex rounded-lg border border-fd-border bg-fd-background p-0.5"
            role="group"
            aria-label="Product preset"
          >
            {PRODUCT_PRESETS.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={idx === view.productIndex}
                onClick={() => selectProduct(idx)}
                className="cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium text-fd-muted-foreground transition-colors hover:text-fd-foreground aria-pressed:bg-fd-primary aria-pressed:text-fd-primary-foreground"
              >
                {item.title}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? 'Pause animation' : 'Play animation'}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-fd-border bg-fd-background px-2.5 py-1.5 text-[11px] font-medium text-fd-foreground hover:bg-fd-muted"
          >
            {playing ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
            {playing ? 'Pause' : 'Play'}
          </button>
        </div>
      </figcaption>

      {/* Shared build-time template strip */}
      <div className="border-b border-fd-border bg-fd-background/40 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-fd-foreground">
            <Box size={14} aria-hidden="true" />
            Built once: <code className="text-[11px]">frames/product__param_id.baked</code>
          </span>
          <span className="text-[11px] text-fd-muted-foreground">Placeholders wait for query values at launch</span>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px]">
          <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-sky-500/45 bg-sky-500/10 px-2 py-1 text-sky-800 dark:text-sky-300">
            <span>{'<Image source={route.search.img} />'}</span>
            <span className="opacity-60">→</span>
            <strong className="font-semibold">{product.img}</strong>
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-violet-500/45 bg-violet-500/10 px-2 py-1 text-violet-800 dark:text-violet-300">
            <span>{'<Text>{route.search.title}</Text>'}</span>
            <span className="opacity-60">→</span>
            <strong className="font-semibold">{product.title}</strong>
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-emerald-500/45 bg-emerald-500/10 px-2 py-1 text-emerald-800 dark:text-emerald-300">
            <span>{'<Text>{route.search.price}</Text>'}</span>
            <span className="opacity-60">→</span>
            <strong className="font-semibold">{product.price}</strong>
          </span>
        </div>
      </div>

      {/* Side-by-side comparison stage */}
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        {/* Left: No query params -> all skeleton on Frame 0 */}
        <div className="flex flex-col rounded-xl border border-fd-border bg-fd-background/50 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fd-foreground">No query params</span>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
              Skeleton on Frame 0
            </span>
          </div>

          <div className="mt-2 flex min-h-[70px] flex-wrap items-center gap-1 rounded-lg border border-fd-border bg-fd-card px-2.5 py-1.5 font-mono text-[11px] text-fd-foreground">
            <span>/product/</span>
            <span className="font-semibold text-sky-700 dark:text-sky-300">{product.id}</span>
            <span className="ml-auto text-[10px] font-sans text-fd-muted-foreground">no query values</span>
          </div>

          <div className="my-2 flex items-center justify-center gap-1.5 text-[10.5px] text-fd-muted-foreground">
            <ArrowDown size={13} aria-hidden="true" />
            <span>Falls back to default skeleton slots</span>
          </div>

          <ProductPhone product={product} phone={view.withoutQuery} />
        </div>

        {/* Right: With query params -> dynamic image + text on Frame 0 */}
        <div className="flex flex-col rounded-xl border border-emerald-500/35 bg-emerald-500/[0.03] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-fd-foreground">
              <Sparkles size={13} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              With query params
            </span>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
              Dynamic on Frame 0
            </span>
          </div>

          <div className="mt-2 flex min-h-[70px] flex-wrap items-center gap-1 rounded-lg border border-emerald-500/30 bg-fd-card px-2.5 py-1.5 font-mono text-[11px] leading-tight text-fd-foreground">
            <span>
              /product/<strong className="text-sky-700 dark:text-sky-300">{product.id}</strong>?
            </span>
            <span className="rounded bg-sky-500/15 px-1 py-0.5 text-sky-800 dark:text-sky-300">img={product.img}</span>
            <span className="text-fd-muted-foreground">&amp;</span>
            <span className="rounded bg-violet-500/15 px-1 py-0.5 text-violet-800 dark:text-violet-300">
              title={product.title.replaceAll(' ', '+')}
            </span>
            <span className="text-fd-muted-foreground">&amp;</span>
            <span className="rounded bg-emerald-500/15 px-1 py-0.5 text-emerald-800 dark:text-emerald-300">
              price={product.price}
            </span>
          </div>

          <div className="relative my-2 flex items-center justify-center gap-1.5 text-[10.5px] font-medium text-emerald-800 dark:text-emerald-300">
            <span className="relative inline-flex h-4 w-4 items-center justify-center">
              <ArrowDown size={13} aria-hidden="true" />
              {view.slotsFilling && (
                <span aria-hidden="true" className="lfd-flow-dot absolute h-1.5 w-1.5 rounded-full bg-emerald-500" />
              )}
            </span>
            <span>Host injects image, title &amp; price before JS</span>
          </div>

          <ProductPhone product={product} phone={view.withQuery} accent />
        </div>
      </div>

      {/* Synchronized launch timeline footer */}
      <div className="border-t border-fd-border bg-fd-background/40 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5" role="group" aria-label="Launch phase">
            <button
              type="button"
              aria-pressed={view.beforeJs}
              onClick={() => jumpToStage('frame0')}
              className="cursor-pointer rounded-md border border-fd-border bg-fd-background px-2 py-0.5 font-medium text-fd-muted-foreground hover:text-fd-foreground aria-pressed:border-emerald-500/50 aria-pressed:bg-emerald-500/10 aria-pressed:text-emerald-800 dark:aria-pressed:text-emerald-300"
            >
              1. Frame 0 (before JS)
            </button>
            <button
              type="button"
              aria-pressed={!view.beforeJs}
              onClick={() => jumpToStage('hydrated')}
              className="cursor-pointer rounded-md border border-fd-border bg-fd-background px-2 py-0.5 font-medium text-fd-muted-foreground hover:text-fd-foreground aria-pressed:border-sky-500/50 aria-pressed:bg-sky-500/10 aria-pressed:text-sky-800 dark:aria-pressed:text-sky-300"
            >
              2. JS adopts &amp; fetches
            </button>
          </div>
          <span className="text-fd-muted-foreground">
            {view.beforeJs
              ? 'Hermes has not started yet — only query-filled slots render live content.'
              : 'Hermes adopts existing views in place and fetches remaining details.'}
          </span>
        </div>

        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-fd-secondary">
          <div
            className={`h-full rounded-full transition-colors duration-200 ${
              view.beforeJs ? 'bg-emerald-500' : 'bg-sky-500'
            }`}
            style={{ width: `${Math.round(view.progress * 100)}%` }}
          />
        </div>
      </div>
    </figure>
  );
}
