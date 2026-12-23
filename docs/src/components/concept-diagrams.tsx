import type { ReactNode } from 'react';
import rawBenchmarks from '../data/benchmarks.json';

type ResumabilityArm = {
  id: string;
  suite?: string;
  bootHbcBytes: number;
  lazyChunksBytes: number;
  loadedChunksBytes?: number;
  idleWakeMs?: number;
  otaDeltaBytes?: number;
  median: { jsReadyMs: number; interactionMs: number };
};

const DATA = rawBenchmarks as {
  updatedAt?: string;
  resumability?: { arms?: ResumabilityArm[] };
  devices?: {
    iphone12?: { B?: { ballsRef?: Record<string, Array<{ id: string; fps: number }>> } };
    galaxyA18?: { B?: { ballsRef?: Record<string, Array<{ id: string; fps: number }>> } };
  };
};

function CardShell({
  title,
  badge,
  rightBadge,
  children,
}: {
  title: string;
  badge?: string;
  rightBadge?: string;
  children: ReactNode;
}) {
  return (
    <figure className="not-prose my-6 rounded-xl border border-fd-border bg-fd-card p-4 sm:p-5">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-fd-foreground">{title}</span>
          {badge && (
            <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">{badge}</span>
          )}
        </div>
        {rightBadge && (
          <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
            {rightBadge}
          </span>
        )}
      </div>
      {children}
    </figure>
  );
}

function Pill({
  tone = 'neutral',
  children,
}: {
  tone?: 'sky' | 'emerald' | 'amber' | 'rose' | 'neutral';
  children: ReactNode;
}) {
  const cls = {
    sky: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    emerald: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    rose: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    neutral: 'bg-fd-secondary text-fd-muted-foreground',
  }[tone];
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${cls}`}>{children}</span>
  );
}

/**
 * Instant First Frame — Visual 1: Traditional JS-First vs BakeNative Bake-First.
 */
export function StartupOrderDiagram() {
  return (
    <CardShell title="Launch order: JS-first vs. BakeNative" badge="Why Frame 0 appears before Hermes boots">
      <div className="space-y-3">
        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fd-muted-foreground">
              Traditional JS-first native framework
            </span>
            <Pill tone="rose">Blank screen while JS boots</Pill>
          </div>
          <div className="grid grid-cols-4 gap-1.5 text-center text-[11px]">
            <div className="rounded-md bg-rose-500/15 px-2 py-2 font-medium text-rose-700 dark:text-rose-300">
              1. Boot JS VM
            </div>
            <div className="rounded-md bg-rose-500/15 px-2 py-2 font-medium text-rose-700 dark:text-rose-300">
              2. Eval bundle
            </div>
            <div className="rounded-md bg-rose-500/15 px-2 py-2 font-medium text-rose-700 dark:text-rose-300">
              3. Create views
            </div>
            <div className="rounded-md bg-fd-secondary px-2 py-2 font-semibold text-fd-foreground">
              4. Paint Frame 1
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-emerald-500/35 bg-fd-background/40 p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fd-foreground">BakeNative (bake-first)</span>
            <Pill tone="emerald">Real OS views on Frame 0 · 0 views recreated</Pill>
          </div>
          <div className="grid gap-1.5 text-center text-[11px] sm:grid-cols-3">
            <div className="rounded-md bg-emerald-500/20 px-2.5 py-2 font-semibold text-emerald-700 dark:text-emerald-300">
              1. Paint Frame 0 from frame.baked
            </div>
            <div className="rounded-md bg-sky-500/15 px-2.5 py-2 font-medium text-sky-700 dark:text-sky-300">
              2. Boot Hermes on next tick
            </div>
            <div className="rounded-md bg-sky-500/20 px-2.5 py-2 font-semibold text-sky-700 dark:text-sky-300">
              3. Adopt live views in place (0 new)
            </div>
          </div>
        </div>
      </div>
    </CardShell>
  );
}

/**
 * Instant First Frame — Visual 2: One Coordinate-Free Snapshot → Every Device.
 */
export function SnapshotAdaptDiagram() {
  return (
    <CardShell title="One build-time snapshot adapts to every screen" badge="Zero pixel coordinates stored">
      <div className="grid gap-3 lg:grid-cols-[1fr_auto_1.45fr] lg:items-center">
        <div className="rounded-lg border border-sky-500/35 bg-fd-background/40 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fd-foreground">frame.baked</span>
            <Pill tone="sky">Build time</Pill>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <Pill tone="emerald">View tree</Pill>
            <Pill tone="emerald">Inline styles</Pill>
            <Pill tone="emerald">Embedded CSS</Pill>
            <Pill tone="emerald">hbcIdentity</Pill>
          </div>
          <div className="mt-2.5 rounded-md bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
            No hardcoded x, y, width, or height
          </div>
        </div>

        <div className="hidden text-center text-sm font-semibold text-fd-muted-foreground lg:block">→</div>

        <div className="grid gap-2 sm:grid-cols-3">
          {[
            {
              name: 'iOS 16+',
              tone: 'sky' as const,
              items: ['CoreText / SF Pro', 'Dynamic notch insets', 'Live Light / Dark'],
            },
            {
              name: 'Android 9+',
              tone: 'emerald' as const,
              items: ['Minikin / Roboto', 'Display cutout & DPR', 'System theme & RTL'],
            },
            {
              name: 'macOS & Windows',
              tone: 'amber' as const,
              items: ['font-kit / GPUI', 'Live window resize', 'HiDPI scaling'],
            },
          ].map((d) => (
            <div key={d.name} className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
              <Pill tone={d.tone}>{d.name}</Pill>
              <ul className="mt-2 space-y-1 text-[11px] text-fd-muted-foreground">
                {d.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </CardShell>
  );
}

/**
 * Instant First Frame — Visual 3: Adopt in Place vs Rebuild.
 */
export function AdoptVsRebuildDiagram() {
  return (
    <CardShell title="What happens when JavaScript finishes booting" badge="One shared live document tree">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-rose-500/30 bg-fd-background/40 p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fd-foreground">Separate snapshot cache (Rebuild)</span>
            <Pill tone="rose">Flicker · 2× views</Pill>
          </div>
          <div className="space-y-1.5 text-xs text-fd-muted-foreground">
            <div>1. Paint placeholder snapshot views</div>
            <div>2. JS boots and constructs a second tree</div>
            <div className="font-medium text-rose-700 dark:text-rose-300">3. Tear down Frame 0 and recreate views</div>
          </div>
        </div>

        <div className="rounded-lg border border-emerald-500/35 bg-fd-background/40 p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fd-foreground">BakeNative (Adopt in place)</span>
            <Pill tone="emerald">viewsCreatedOnAdopt == 0</Pill>
          </div>
          <div className="space-y-1.5 text-xs text-fd-muted-foreground">
            <div>1. Frame 0 populates the live bake-core tree</div>
            <div>2. Hermes calls __bn.takeHydrationTree()</div>
            <div className="font-medium text-emerald-700 dark:text-emerald-300">
              3. Handlers bind straight to on-screen views
            </div>
          </div>
        </div>
      </div>
    </CardShell>
  );
}

/**
 * One Engine, Native Views — Visual 1: Five Layers Across Web & Native.
 */
export function OneEngineStackDiagram() {
  return (
    <CardShell title="One Rust engine across four native platforms" badge="Web stays pure Vite + Browser DOM">
      <div className="space-y-2.5">
        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 px-3.5 py-2.5 text-center">
          <div className="text-xs font-semibold text-fd-foreground">
            Your App — React (@bake-native/react) or Octane (@bake-native/octane) + CSS
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-[0.85fr_1.9fr]">
          <div className="flex flex-col justify-between rounded-lg border border-fd-border/70 bg-fd-background/40 p-3.5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fd-foreground">Web target</span>
                <Pill>dist/web</Pill>
              </div>
              <p className="mt-2 text-xs text-fd-muted-foreground">
                Standard Vite build rendered directly by the browser DOM. Zero native runtime overhead.
              </p>
            </div>
            <div className="mt-3 rounded-md bg-fd-secondary px-2.5 py-1.5 text-center text-[11px] font-medium text-fd-foreground">
              Browser DOM & CSS
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-sky-500/35 bg-fd-background/40 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-fd-foreground">
                Native targets (iOS · Android · macOS · Windows)
              </span>
              <Pill tone="sky">No JSON bridge</Pill>
            </div>

            <div className="rounded-md bg-sky-500/12 px-3 py-2 text-xs">
              <span className="font-semibold text-sky-700 dark:text-sky-300">Hermes + bake-jsi</span>
              <span className="ml-2 text-fd-muted-foreground">
                Direct JSI handles (__bn.*) · sync local chunk loader (__bn.evalChunk)
              </span>
            </div>

            <div className="rounded-md bg-emerald-500/12 px-3 py-2 text-xs">
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                Shared Rust Engine (bake-core)
              </span>
              <span className="ml-2 text-fd-muted-foreground">
                Zero-clone CSS cascade · Taffy 0.16.1 layout · Blink defaults · unified a11y.rs · 14-bit dirty mask
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {[
                { os: 'iOS 16+', host: 'UIKit · CoreText' },
                { os: 'Android 9+', host: 'Views · Minikin' },
                { os: 'macOS 14+', host: 'GPUI · Metal' },
                { os: 'Windows x64', host: 'GPUI · DX11' },
              ].map((p) => (
                <div key={p.os} className="rounded-md border border-fd-border/70 bg-fd-card px-2 py-1.5 text-center">
                  <div className="text-[11px] font-semibold text-fd-foreground">{p.os}</div>
                  <div className="text-[10px] text-fd-muted-foreground">{p.host}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </CardShell>
  );
}

/**
 * One Engine, Native Views — Visual 2: Bridge vs Direct JSI vs ViewRef GPU Fast Path.
 */
export function DirectFastPathDiagram() {
  const i12Fps = DATA.devices?.iphone12?.B?.ballsRef?.['10250']?.find((r) => r.id === 'bakenative-react')?.fps;
  const a18Fps = DATA.devices?.galaxyA18?.B?.ballsRef?.['1875']?.find((r) => r.id === 'bakenative-octane')?.fps;

  return (
    <CardShell
      title="How UI updates reach the screen"
      badge="Zero bridge · Direct GPU fast path"
      rightBadge={i12Fps && a18Fps ? `10,250 balls @ ${i12Fps.toFixed(1)} FPS (iPhone 12)` : undefined}
    >
      <div className="space-y-2.5">
        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-fd-muted-foreground">Traditional bridge & shadow tree</span>
            <Pill tone="rose">5 hops · serialized</Pill>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-fd-muted-foreground">
            {['JS render', 'JSON / Bridge', 'Shadow tree diff', 'Layout', 'OS View'].map((s, idx) => (
              <span key={s} className="flex items-center gap-1.5">
                <span className="rounded bg-rose-500/12 px-2 py-0.5 text-rose-700 dark:text-rose-300">{s}</span>
                {idx < 4 && <span>→</span>}
              </span>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-sky-500/30 bg-fd-background/40 p-3">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-fd-foreground">BakeNative direct writes</span>
            <Pill tone="sky">3 hops · UI-thread sync</Pill>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {['JS (__bn.* handle)', 'bake-core (dirty subtrees only)', 'OS View commit'].map((s, idx) => (
              <span key={s} className="flex items-center gap-1.5">
                <span className="rounded bg-sky-500/15 px-2 py-0.5 font-medium text-sky-700 dark:text-sky-300">
                  {s}
                </span>
                {idx < 2 && <span className="text-fd-muted-foreground">→</span>}
              </span>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-emerald-500/35 bg-fd-background/40 p-3">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-fd-foreground">ViewRef GPU fast path (setTransform / setOpacity)</span>
            <Pill tone="emerald">2 hops · skips reconcile & layout</Pill>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {['ViewRef / Octane signal', 'Direct OS GPU layer (Core Animation / RenderNode / GPUI)'].map((s, idx) => (
              <span key={s} className="flex items-center gap-1.5">
                <span className="rounded bg-emerald-500/18 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                  {s}
                </span>
                {idx === 0 && <span className="text-fd-muted-foreground">→</span>}
              </span>
            ))}
          </div>
        </div>
      </div>
    </CardShell>
  );
}

/**
 * One Engine, Native Views — Visual 3: Fail-Closed Safety Pillars.
 */
export function FailClosedPillarsCard() {
  return (
    <CardShell title="Fail-closed by design" badge="Catch incompatibilities before users ever see them">
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3.5">
          <Pill tone="rose">1. Build-time checks</Pill>
          <div className="mt-2 text-xs font-semibold text-fd-foreground">Unsupported API = build error</div>
          <p className="mt-1 text-xs text-fd-muted-foreground">
            Every native build validates elements, CSS, and globals against native-support.json with exact file and
            line.
          </p>
        </div>

        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3.5">
          <Pill tone="sky">2. Strict Octane AOT</Pill>
          <div className="mt-2 text-xs font-semibold text-fd-foreground">One-pass templates verified</div>
          <p className="mt-1 text-xs text-fd-muted-foreground">
            Static .tsrx templates compile into one-pass programs; bake check --aot flags patterns that fall off the
            fast path.
          </p>
        </div>

        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3.5">
          <Pill tone="emerald">3. Safe OTA contracts</Pill>
          <div className="mt-2 text-xs font-semibold text-fd-foreground">requires ⊆ provides</div>
          <p className="mt-1 text-xs text-fd-muted-foreground">
            Hosts verify manifest.json capabilities and frame.baked pairing before activating updates (bake release
            check).
          </p>
        </div>
      </div>
    </CardShell>
  );
}

/**
 * Resumability — Visual 1: Why Octane reaches Qwik-style 0-hydration while React must hydrate the active screen.
 */
export function ResumabilityTimelineDiagram() {
  const arms = DATA.resumability?.arms ?? [];
  const byId = Object.fromEntries(arms.map((a) => [a.id, a]));
  const om = byId['octane-20screen-monolithic'];
  const oq = byId['octane-20screen-resumable-qrl'];
  const rm = byId['react-20screen-monolithic'];
  const ri = byId['react-20screen-resumable-idle'];

  const monoMs = Math.max(om?.median.jsReadyMs ?? 39.7, rm?.median.jsReadyMs ?? 39.89);
  const reactMs = ri?.median.jsReadyMs ?? 3.55;
  const reactIdleMs = ri?.idleWakeMs ?? 6.49;
  const qrlMs = oq?.median.jsReadyMs ?? 3.49;

  const monoLoadedKb = (rm?.loadedChunksBytes ?? rm?.bootHbcBytes ?? 2033766) / 1024;
  const reactLoadedKb = (ri?.loadedChunksBytes ?? 607407) / 1024;
  const qrlLoadedKb = (oq?.loadedChunksBytes ?? 7268) / 1024;
  const qrlRatio = Math.max(1, Math.round(reactLoadedKb / Math.max(0.1, qrlLoadedKb)));

  const qrlPct = oq
    ? (((oq.loadedChunksBytes ?? 0) / (oq.bootHbcBytes + oq.lazyChunksBytes)) * 100).toFixed(2)
    : '0.32';
  const reactPct = ri
    ? (((ri.loadedChunksBytes ?? 0) / (ri.bootHbcBytes + ri.lazyChunksBytes)) * 100).toFixed(1)
    : '26.3';

  return (
    <CardShell
      title="20-screen cold start: React's hydration limit vs. Octane Qwik-style QRL"
      badge="Cold Hermes medians"
      rightBadge={DATA.updatedAt ? `Updated ${DATA.updatedAt}` : undefined}
    >
      <div className="space-y-3.5">
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-2.5 rounded-lg border border-fd-border/70 bg-fd-background/40 p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-fd-foreground">Bytecode loaded through first tap</span>
              <span className="text-[11px] text-sky-600 dark:text-sky-400">Lower ↓</span>
            </div>

            {[
              {
                label: 'Monolithic app.hbc',
                value: monoLoadedKb,
                valueLabel: `${monoLoadedKb.toFixed(1)} KiB (100%)`,
                barClass: 'bg-rose-500',
              },
              {
                label: 'React Resumable (resumable: true)',
                value: reactLoadedKb,
                valueLabel: `${reactLoadedKb.toFixed(1)} KiB (${reactPct}%)`,
                barClass: 'bg-emerald-500',
              },
              {
                label: 'Octane Per-Screen QRL',
                value: qrlLoadedKb,
                valueLabel: `${qrlLoadedKb.toFixed(1)} KiB (${qrlPct}%)`,
                barClass: 'bg-sky-500',
                highlight: true,
              },
            ].map((row) => (
              <div key={row.label} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-[11px]">
                  <span className={row.highlight ? 'font-semibold text-fd-foreground' : 'text-fd-muted-foreground'}>
                    {row.label}
                  </span>
                  <span
                    className={`font-mono tabular-nums ${row.highlight ? 'font-semibold text-sky-600 dark:text-sky-400' : 'text-fd-foreground'}`}
                  >
                    {row.valueLabel}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-fd-secondary">
                  <div
                    className={`h-full rounded-full ${row.barClass}`}
                    style={{ width: `${Math.max(2, Math.min(100, (row.value / monoLoadedKb) * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2.5 rounded-lg border border-fd-border/70 bg-fd-background/40 p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-fd-foreground">Boot dead-zone + hydration after the frame</span>
              <span className="text-[11px] text-sky-600 dark:text-sky-400">Lower ↓</span>
            </div>

            <div className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-[11px]">
                <span className="text-fd-muted-foreground">Monolithic app.hbc</span>
                <span className="font-mono tabular-nums text-fd-foreground">{monoMs.toFixed(2)} ms boot</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-fd-secondary">
                <div className="h-full rounded-full bg-rose-500" style={{ width: '100%' }} />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-[11px]">
                <span className="text-fd-muted-foreground">React Resumable (resumable: true)</span>
                <span className="font-mono tabular-nums text-fd-foreground">
                  {reactMs.toFixed(2)} ms + {reactIdleMs.toFixed(2)} ms after the frame
                </span>
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-fd-secondary">
                <div className="h-full bg-emerald-500" style={{ width: `${(reactMs / monoMs) * 100}%` }} />
                <div className="h-full bg-amber-500" style={{ width: `${(reactIdleMs / monoMs) * 100}%` }} />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-[11px]">
                <span className="font-semibold text-fd-foreground">Octane Per-Screen QRL</span>
                <span className="font-mono font-semibold tabular-nums text-sky-600 dark:text-sky-400">
                  {qrlMs.toFixed(2)} ms + 0 ms after the frame
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-fd-secondary">
                <div className="h-full rounded-full bg-sky-500" style={{ width: `${(qrlMs / monoMs) * 100}%` }} />
              </div>
            </div>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-amber-500/30 bg-fd-background/40 p-3.5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-fd-foreground">
                React: skips 19 screens, must hydrate the active one
              </span>
              <Pill tone="amber">Hydration required</Pill>
            </div>
            <p className="text-xs text-fd-muted-foreground">
              React hooks, Context, and useEffect cannot run without booting the React runtime (vendor) and hydrating
              the active screen ({reactLoadedKb.toFixed(1)} KiB). Waking right after the baked frame hides that{' '}
              {reactIdleMs.toFixed(2)} ms work after Frame 0 settles.
            </p>
          </div>

          <div className="rounded-lg border border-sky-500/35 bg-fd-background/40 p-3.5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-fd-foreground">Octane: true Qwik-style 0-hydration</span>
              <Pill tone="sky">{qrlRatio}× less code than React</Pill>
            </div>
            <p className="text-xs text-fd-muted-foreground">
              The compiler extracts pure state, patchers, and handlers into one ~1 KiB QRL chunk per screen. First tap
              runs directly on live native nodes ({qrlLoadedKb.toFixed(1)} KiB total) while vendor and app-main stay
              unloaded.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-fd-border/70 bg-fd-background/40 px-3.5 py-2 text-xs">
          <span className="font-medium text-fd-foreground">How Frame 0 handles early taps</span>
          <span className="text-fd-muted-foreground">
            iOS &amp; Android wake Hermes immediately, queue up to 64 events, and replay FIFO onto live bindings
          </span>
        </div>
      </div>
    </CardShell>
  );
}

/**
 * Resumability — Visual 2: Zero-Cascade Delta OTA Map.
 */
export function DeltaOtaDiagram() {
  const arms = DATA.resumability?.arms ?? [];
  const byId = Object.fromEntries(arms.map((a) => [a.id, a]));
  const om = byId['octane-20screen-monolithic'];
  const oq = byId['octane-20screen-resumable-qrl'];
  const rm = byId['react-20screen-monolithic'];
  const ri = byId['react-20screen-resumable-idle'];

  const monoKb = ((rm?.otaDeltaBytes ?? 2033766) / 1024).toFixed(1);
  const reactDeltaKb = ((ri?.otaDeltaBytes ?? 93491) / 1024).toFixed(1);
  const qrlDeltaKb = ((oq?.otaDeltaBytes ?? 96087) / 1024).toFixed(1);
  const reactSave =
    rm && ri && rm.otaDeltaBytes && ri.otaDeltaBytes
      ? (((ri.otaDeltaBytes - rm.otaDeltaBytes) / rm.otaDeltaBytes) * 100).toFixed(1)
      : '-95.4';
  const qrlSave =
    om && oq && om.otaDeltaBytes && oq.otaDeltaBytes
      ? (((oq.otaDeltaBytes - om.otaDeltaBytes) / om.otaDeltaBytes) * 100).toFixed(1)
      : '-95.1';

  return (
    <CardShell title="Zero-cascade Delta OTA: editing 1 of 20 screens" badge="Logical chunk IDs prevent hash cascades">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3.5">
          <div className="mb-2 text-xs font-semibold text-fd-foreground">What actually changes on disk</div>
          <div className="flex flex-wrap gap-1.5">
            <Pill tone="amber">app.hbc (3.5–6.1 KiB map) · updated</Pill>
            <Pill tone="sky">Screen 1 chunk · updated</Pill>
            <Pill tone="emerald">vendor · byte-identical</Pill>
            <Pill tone="emerald">Screens 2–20 · byte-identical</Pill>
          </div>
          <p className="mt-2.5 text-[11px] text-fd-muted-foreground">
            Chunks import each other by stable logical IDs. Only the tiny app.hbc boot shell maps logical names to
            hashed files.
          </p>
        </div>

        <div className="space-y-2.5 rounded-lg border border-fd-border/70 bg-fd-background/40 p-3.5">
          <div className="text-xs font-semibold text-fd-foreground">1-screen OTA download size</div>
          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <span className="text-fd-muted-foreground">Monolithic bundle</span>
              <span className="font-mono font-semibold text-fd-foreground">{monoKb} KiB</span>
            </div>
            <div className="h-2 rounded-full bg-rose-500" />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <span className="text-fd-foreground">React Resumable ({reactSave}%)</span>
              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{reactDeltaKb} KiB</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-fd-secondary">
              <div className="h-full rounded-full bg-emerald-500" style={{ width: '5%' }} />
            </div>
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <span className="text-fd-foreground">Octane Per-Screen QRL ({qrlSave}%)</span>
              <span className="font-mono font-semibold text-sky-700 dark:text-sky-300">{qrlDeltaKb} KiB</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-fd-secondary">
              <div className="h-full rounded-full bg-sky-500" style={{ width: '5%' }} />
            </div>
          </div>
        </div>
      </div>
    </CardShell>
  );
}

export function MicroNativeArchitectureDiagram() {
  const chat = (
    <div className="rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-2.5 text-center text-sm font-semibold text-sky-700 dark:text-sky-300">
      Chat
    </div>
  );

  return (
    <CardShell title="One Chat project" badge="iOS and Android">
      <div className="rounded-lg border border-sky-500/35 bg-sky-500/5 p-3">
        <div className="mb-2 font-mono text-sm font-semibold text-sky-700 dark:text-sky-300">chat/</div>
        <div className="grid gap-x-4 gap-y-1.5 text-xs text-fd-muted-foreground sm:grid-cols-[auto_1fr]">
          <code className="text-fd-foreground">src/</code>
          <span>Conversation screen, message composer and tests</span>
          <code className="text-fd-foreground">native/audio/</code>
          <span>TypeScript spec, Swift and Kotlin implementations</span>
        </div>
      </div>
      <div className="grid gap-3 text-center sm:grid-cols-2">
        <div>
          <div aria-hidden="true" className="py-1 text-fd-muted-foreground">
            ↓
          </div>
          <div className="space-y-3 rounded-lg border border-emerald-500/35 bg-fd-background/40 p-3">
            <Pill tone="emerald">Greenfield</Pill>
            <div className="text-sm font-semibold">Standalone chat app</div>
            {chat}
            <div className="text-xs text-fd-muted-foreground">Seller opens a conversation from the inbox</div>
          </div>
        </div>
        <div>
          <div aria-hidden="true" className="py-1 text-fd-muted-foreground">
            ↓
          </div>
          <div className="space-y-3 rounded-lg border border-amber-500/35 bg-fd-background/40 p-3">
            <Pill tone="amber">Brownfield</Pill>
            <div className="text-sm font-semibold">Existing shopping app</div>
            <div className="grid grid-cols-[1fr_auto_1fr] gap-1.5">
              <div className="grid place-items-center rounded-md bg-fd-secondary text-xs">Catalog</div>
              {chat}
              <div className="grid place-items-center rounded-md bg-fd-secondary text-xs">Orders</div>
            </div>
            <div className="text-xs text-fd-muted-foreground">Shopper taps “Message seller” on a product</div>
          </div>
        </div>
      </div>
    </CardShell>
  );
}

/**
 * Micro-native compatibility checks for feature packages and updates.
 */
export function MicroNativeCompatGatesDiagram() {
  const stages = [
    {
      step: 'At build time',
      cmd: 'bake build',
      detail: 'Pair the first frame with the bundle and record its native requirements.',
      tone: 'sky' as const,
    },
    {
      step: 'Before an update',
      cmd: 'bake release check',
      detail: 'Verify file hashes and compare native requirements with the shipped package.',
      tone: 'emerald' as const,
    },
    {
      step: 'Before integration',
      cmd: 'bake package host-check',
      detail: 'Check for conflicting feature IDs, namespaces, native libraries and SDK versions.',
      tone: 'amber' as const,
    },
    {
      step: 'At launch',
      cmd: 'loadBundle()',
      detail: 'Skip the saved first frame if it belongs to a different bundle.',
      tone: 'neutral' as const,
    },
  ];

  return (
    <CardShell title="Where compatibility checks happen">
      <div className="grid gap-2.5 sm:grid-cols-2">
        {stages.map((s) => (
          <div key={s.step} className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-xs font-semibold text-fd-foreground">{s.step}</span>
              <Pill tone={s.tone}>{s.cmd}</Pill>
            </div>
            <p className="text-[11px] leading-relaxed text-fd-muted-foreground">{s.detail}</p>
          </div>
        ))}
      </div>
    </CardShell>
  );
}
