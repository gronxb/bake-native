import { LaunchReplay } from './large20-replay';
import rawBenchmarks from '../data/benchmarks.json';

type TraceSpanSummary = {
  name: string;
  label: string;
  cat: string;
  startMs: number;
  durMs: number;
  endMs: number;
  kind: 'span' | 'milestone';
};

type TraceSummary = {
  traceSource: 'native' | 'headless' | 'telemetry' | 'reconstructed';
  traceFile?: string;
  totalMs: number;
  spans: TraceSpanSummary[];
  milestones: Record<string, number>;
  counters?: Record<string, number>;
};

type CoinRow = {
  id: string;
  name: string;
  shortName: string;
  fps?: number;
  p50Ms?: number;
  p95Ms?: number;
  p99Ms?: number;
  drops16?: number;
  drops25?: number;
  cpuMsPerSec: number;
  memEndMb: number;
  memBeforeHermesMb?: number;
  traceSummary?: TraceSummary;
};

type BallRow = {
  id: string;
  name?: string;
  shortName: string;
  fps: number;
  rafPerSec?: number;
  stalledJs?: boolean;
  renderedBalls?: number;
  movedBalls?: number;
  sustained?: boolean;
  p50Ms?: number;
  p95Ms?: number;
  p99Ms?: number;
  drops25?: number;
  cpuMsPerSec: number;
  memEndMb: number;
};

type BallCapacityRow = BallRow & {
  sustainedBalls: number;
  minTestedBalls: number;
  maxTestedBalls: number;
  firstFailedBalls: number | null;
  reachedCeiling: boolean;
  nextRate?: number;
};

type ColdStartRow = {
  id: string;
  name: string;
  shortName: string;
  firstContentMs: number;
  minMs?: number;
  maxMs?: number;
  interactiveMs?: number;
  amStartMs?: number;
  memAtFirstMb?: number;
  apkSizeMb?: number;
  totalViews?: number;
  loadedImages?: number;
  notes?: string;
  traceSummary?: TraceSummary;
};

type FirstInteractionDelayBucket = {
  tapDelayMs: number;
  runs: number;
  earlyTapSuccessRate: number;
  preHermesQueuedRate: number;
  firstContentMs: number;
  firstSuccessfulInteractionMs: number | null;
  firstTapLatencyMs: number | null;
  secondTapLatencyMs?: number;
  jsReadyMs?: number;
  traceSummary?: TraceSummary;
};

type FirstInteractionRow = {
  id: string;
  name: string;
  shortName: string;
  firstContentMs: number;
  jsReadyMs?: number;
  firstSuccessfulInteractionMs: number | null;
  firstTapLatencyMs: number | null;
  earlyTapSuccessRate: number;
  secondTapLatencyMs?: number;
  byDelay?: FirstInteractionDelayBucket[];
  traceSummary?: TraceSummary;
};

type ResumabilityArmRow = {
  id: string;
  suite?: 'heavy-feature' | 'multi-screen-20';
  renderer: 'octane' | 'react';
  mode: string;
  bootHbcBytes: number;
  lazyChunkCount: number;
  lazyChunksBytes: number;
  loadedChunksBytes?: number;
  idleWakeMs?: number;
  otaDeltaBytes?: number;
  bakedLoaded: boolean;
  viewsCreatedOnAdopt: number;
  tapHandled: boolean;
  verifiedPostTap: boolean;
  chunksLoadedOnBoot: number;
  chunksLoadedAfterTap: number;
  runs: number;
  median: {
    bakedCommitMs: number;
    hermesInitMs: number;
    evalBundleMs: number;
    postCommitMs: number;
    jsReadyMs: number;
    interactionMs: number;
    secondTapMs?: number;
  };
  p95?: {
    evalBundleMs: number;
    jsReadyMs: number;
    interactionMs: number;
  };
  traceSummary?: TraceSummary;
};

type SectionVideo = {
  src: string;
  poster: string;
  updatedAt: string;
  durationSec?: number;
  videoCount?: number;
  order?: string[];
  caption?: string;
};

type Large20Row = {
  interactionRuns: number[];
  id: string;
  name: string;
  shortName: string;
  firstContentMs: number;
  jsReadyMs?: number;
  firstSuccessfulInteractionMs: number;
  firstTapLatencyMs: number;
  secondTapLatencyMs?: number;
  earlyTapSuccessRate: number;
  preHermesQueuedRate?: number;
  memAtFirstMb: number;
  memEndMb: number;
  traceSummary?: TraceSummary;
};

type DeviceData = {
  platform: 'ios' | 'android';
  targetKey: string;
  name: string;
  model: string;
  os: string;
  refreshHz: number;
  A?: { coinlist20hz?: CoinRow[]; video?: SectionVideo };
  B?: { ballsRef?: Record<string, BallRow[]>; video?: SectionVideo };
  C?: { methodology?: string; norrow?: ColdStartRow[]; video?: SectionVideo };
  D?: { firstInteraction?: FirstInteractionRow[] };
  E?: { large20?: Large20Row[]; video?: SectionVideo };
};

type DesktopRow = {
  platform: string;
  gpuBackend: string;
  bnCore: string;
  bnJsi: string;
  gpui: string;
  checkSummary: string;
};

type BenchmarkDataset = {
  schemaVersion: number;
  updatedAt: string;
  devices: Record<string, DeviceData>;
  desktop: DesktopRow[];
  resumability?: {
    updatedAt: string;
    runner: string;
    runs: number;
    warmup: number;
    arms: ResumabilityArmRow[];
  };
};

const DATA = rawBenchmarks as unknown as BenchmarkDataset;

type ArmStyle = {
  label: string;
  short: string;
  bar: string;
  barSoft: string;
  stroke: string;
  dot: string;
  isBakeNative: boolean;
};

const ARM_STYLES: Record<string, ArmStyle> = {
  'bakenative-react': {
    label: 'Bake Native (React)',
    short: 'Bake Native (React)',
    bar: '#10b981',
    barSoft: 'rgba(16, 185, 129, 0.30)',
    stroke: '#10b981',
    dot: 'bg-emerald-500',
    isBakeNative: true,
  },
  'bakenative-octane': {
    label: 'Bake Native (Octane)',
    short: 'Bake Native (Octane)',
    bar: '#06b6d4',
    barSoft: 'rgba(6, 182, 212, 0.30)',
    stroke: '#06b6d4',
    dot: 'bg-cyan-500',
    isBakeNative: true,
  },
  'nitro-ui': {
    label: 'Nitro UI',
    short: 'Nitro UI',
    bar: '#f59e0b',
    barSoft: 'rgba(245, 158, 11, 0.28)',
    stroke: '#f59e0b',
    dot: 'bg-amber-500',
    isBakeNative: false,
  },
  'react-native': {
    label: 'React Native',
    short: 'React Native',
    bar: '#a3a3a3',
    barSoft: 'rgba(148, 163, 184, 0.32)',
    stroke: '#a3a3a3',
    dot: 'bg-neutral-400',
    isBakeNative: false,
  },
};

function armStyle(id: string, customLabel?: string): ArmStyle {
  const base = ARM_STYLES[id] ?? {
    label: customLabel ?? id,
    short: customLabel ?? id,
    bar: '#737373',
    barSoft: 'rgba(100, 116, 139, 0.3)',
    stroke: '#737373',
    dot: 'bg-neutral-500',
    isBakeNative: id.startsWith('bakenative-'),
  };
  return customLabel ? { ...base, label: customLabel, short: customLabel } : base;
}

function fmt(n: number | undefined, d = 1): string {
  return typeof n === 'number' && Number.isFinite(n) ? n.toFixed(d) : '—';
}

function fmtComma(n: number | undefined, d = 1): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  const [whole = '', frac] = n.toFixed(d).split('.');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac !== undefined ? `${withCommas}.${frac}` : withCommas;
}

function shortDevice(dev: DeviceData): string {
  return dev.name.replace(/^Apple\s+|^Samsung\s+/i, '');
}

function memUnit(dev: DeviceData): string {
  return dev.platform === 'ios' ? 'MiB' : 'MB';
}

function orderedDevices(): Array<{ key: string; dev: DeviceData }> {
  return Object.entries(DATA.devices)
    .map(([key, dev]) => ({ key, dev }))
    .sort((a, b) => {
      const pa = a.dev.platform === 'ios' ? 0 : 1;
      const pb = b.dev.platform === 'ios' ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return a.dev.name.localeCompare(b.dev.name);
    });
}

function ballEffectiveRate(r: BallRow): number {
  if (r.stalledJs) return r.rafPerSec ?? 0;
  if (typeof r.rafPerSec === 'number') return r.rafPerSec;
  return r.fps ?? 0;
}

function isBallCountSustained(r: BallRow, count: number, targetFps = 60): boolean {
  if (r.stalledJs || r.sustained === false) return false;
  if (typeof r.renderedBalls === 'number' && r.renderedBalls < Math.floor(count * 0.98)) return false;
  if (typeof r.movedBalls === 'number' && r.movedBalls < Math.floor(count * 0.95)) return false;
  const smoothFloor = targetFps - 3.5;
  const animRate = ballEffectiveRate(r);
  const displayFps = typeof r.fps === 'number' ? r.fps : animRate;
  if (animRate < smoothFloor || displayFps < smoothFloor) return false;
  const maxDrops = Math.max(5, Math.ceil(targetFps * 0.08));
  if ((r.drops25 ?? 0) > maxDrops) return false;
  return true;
}

function rankBallsCapacity(ballsRef: Record<string, BallRow[]>, targetFps = 60): BallCapacityRow[] {
  const counts = Object.keys(ballsRef)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (counts.length === 0) return [];

  const arms = new Map<
    string,
    { id: string; name?: string; shortName: string; entries: Array<{ count: number; row: BallRow }> }
  >();
  for (const count of counts) {
    for (const row of ballsRef[String(count)] ?? []) {
      const key = row.id || row.shortName;
      if (!arms.has(key)) {
        arms.set(key, { id: row.id, name: row.name, shortName: row.shortName, entries: [] });
      }
      arms.get(key)!.entries.push({ count, row });
    }
  }

  const summaries: BallCapacityRow[] = [];
  for (const arm of arms.values()) {
    arm.entries.sort((a, b) => a.count - b.count);
    let sustainedBalls = 0;
    let rowAtSustained: BallRow | null = null;
    for (const { count, row } of arm.entries) {
      if (isBallCountSustained(row, count, targetFps)) {
        sustainedBalls = count;
        rowAtSustained = row;
      }
    }
    const nextEntry =
      arm.entries.find(({ count, row }) => count > sustainedBalls && !isBallCountSustained(row, count, targetFps)) ??
      null;
    const firstEntry = arm.entries[0]!;
    const lastEntry = arm.entries[arm.entries.length - 1]!;
    const rep = rowAtSustained ?? firstEntry.row;
    summaries.push({
      ...rep,
      id: arm.id,
      name: arm.name ?? rep.name,
      shortName: arm.shortName ?? rep.shortName,
      sustainedBalls,
      minTestedBalls: firstEntry.count,
      maxTestedBalls: lastEntry.count,
      firstFailedBalls: nextEntry ? nextEntry.count : null,
      reachedCeiling: sustainedBalls === 0 || nextEntry !== null,
      nextRate: nextEntry ? ballEffectiveRate(nextEntry.row) : undefined,
    });
  }

  return summaries.sort((a, b) => {
    if (a.sustainedBalls !== b.sustainedBalls) return b.sustainedBalls - a.sustainedBalls;
    if (
      a.firstFailedBalls != null &&
      a.firstFailedBalls === b.firstFailedBalls &&
      a.nextRate != null &&
      b.nextRate != null &&
      Math.abs(a.nextRate - b.nextRate) > 1.0
    ) {
      return b.nextRate - a.nextRate;
    }
    if (a.sustainedBalls === 0) {
      const aRate = ballEffectiveRate(a);
      const bRate = ballEffectiveRate(b);
      if (Math.abs(aRate - bRate) > 1.0) return bRate - aRate;
    }
    const dropA = a.drops25 ?? 0;
    const dropB = b.drops25 ?? 0;
    if (dropA !== dropB) return dropA - dropB;
    return a.cpuMsPerSec - b.cpuMsPerSec;
  });
}

function rankColdStart(rows: ColdStartRow[]): ColdStartRow[] {
  return [...rows].sort((a, b) => {
    if (a.firstContentMs !== b.firstContentMs) return a.firstContentMs - b.firstContentMs;
    return (a.memAtFirstMb ?? 99999) - (b.memAtFirstMb ?? 99999);
  });
}

function sortAsc<T>(rows: T[], get: (r: T) => number): T[] {
  return [...rows].sort((a, b) => get(a) - get(b));
}

function metricRanks<T>(
  rows: T[],
  value: (row: T) => number,
  digits: number,
  tolerance = (leader: number) => Math.abs(leader) * 0.05,
) {
  const points: Array<{ row: T; rank: number; value: number; shown: string; label?: string }> = rows.map((row, i) => {
    const metric = value(row);
    return { row, rank: i + 1, value: metric, shown: fmt(metric, digits) };
  });
  let start = 0;
  for (let leader = points[start]; leader; leader = points[start]) {
    // Measure gaps from the leading value, so adjacent gaps cannot chain into a wide band.
    let end = start + 1;
    let next = points[end];
    while (
      next &&
      (Math.abs(next.value - leader.value) <= tolerance(leader.value) || next.shown === points[end - 1]?.shown)
    ) {
      next = points[++end];
    }

    const group = points.slice(start, end);
    for (const point of group) {
      const [first, tied] = group.filter((other) => other.shown === point.shown);
      if (first && tied) {
        point.rank = first.rank;
        point.label = `Tied #${point.rank}`;
      } else if (group.length > 1) {
        point.label = `Close #${start + 1}–${end}`;
      }
    }
    start = end;
  }
  return points;
}

const coldStartTolerance = (leader: number) => Math.min(10, leader * 0.1);

function extractVersion(rows: Array<{ id: string; name?: string }>, id: string, fallback: string): string {
  const row = rows.find((r) => r.id === id);
  const m = row?.name?.match(/`?(\d+\.\d+\.\d+)`?/);
  return m?.[1] ?? fallback;
}

function BenchVideo({ video, title }: { video?: SectionVideo; title: string }) {
  if (!video?.src) return null;
  return (
    <div className="mt-4 overflow-hidden rounded-lg border border-fd-border bg-black">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-zinc-950/90 px-3 py-1.5 text-[11px] text-zinc-300">
        <span className="font-medium text-zinc-100">{title}</span>
        <span className="text-zinc-400">
          {video.caption ?? '4-way side-by-side (#1 → #4)'} · Recorded {video.updatedAt}
        </span>
      </div>
      <video
        src={video.src}
        poster={video.poster}
        width={1920}
        height={1080}
        autoPlay
        muted
        loop
        playsInline
        controls
        preload="metadata"
        aria-label={video.caption ?? title}
        className="block w-full h-auto bg-black"
        style={{ aspectRatio: '16 / 9' }}
      />
    </div>
  );
}

export function BenchmarkDemo({ device, section }: { device: string; section: 'B' | 'C' }) {
  const dev = DATA.devices[device];
  if (!dev) return null;
  const title = section === 'B' ? 'Bouncing balls' : 'Norrow cold launch';
  return (
    <figure className="not-prose rounded-xl bg-fd-card p-4 sm:p-5">
      {section === 'B' ? (
        <BallCapacityBars rows={rankBallsCapacity(dev.B?.ballsRef ?? {}, dev.refreshHz)} hz={dev.refreshHz} />
      ) : (
        <LaunchReplay
          device={shortDevice(dev)}
          lanes={rankColdStart(dev.C?.norrow ?? []).map((row) => ({
            id: row.id,
            label: row.shortName,
            color: armStyle(row.id).bar,
            frame: row.firstContentMs,
          }))}
        />
      )}
      <BenchVideo video={dev[section]?.video} title={`${shortDevice(dev)} · ${title}`} />
    </figure>
  );
}

function BallCapacityBars({ rows, hz }: { rows: BallCapacityRow[]; hz: number }) {
  const max = Math.max(1, ...rows.map((row) => row.sustainedBalls));
  return (
    <div className="space-y-4 rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-100 sm:p-5">
      <div className="flex flex-wrap justify-between gap-2">
        <strong className="text-sm">Sustained ball count · {hz} Hz</strong>
        <span className="text-slate-300">Higher is better</span>
      </div>
      {rows.map((row) => (
        <div key={row.id}>
          <div className="mb-2 flex items-baseline justify-between gap-2 font-semibold">
            <span>{row.shortName}</span>
            <span className="whitespace-nowrap font-mono">
              {row.sustainedBalls === 0
                ? `< ${fmtComma(row.minTestedBalls, 0)}`
                : `${fmtComma(row.sustainedBalls, 0)}${row.reachedCeiling ? '' : '+'}`} balls
            </span>
          </div>
          <div className="h-3 rounded bg-slate-800" aria-hidden>
            <div
              className="h-full rounded"
              style={{ background: armStyle(row.id).bar, width: `${(100 * row.sustainedBalls) / max}%` }}
            />
          </div>
        </div>
      ))}
      <p className="border-t border-slate-800 pt-3 text-slate-300">
        Each bar shows the highest count that passed the smoothness test. The video uses one shared load.
      </p>
    </div>
  );
}

function Legend({ rows }: { rows?: Array<{ id: string; shortName?: string }> }) {
  const items = ['bakenative-react', 'bakenative-octane', 'nitro-ui', 'react-native'];
  const labelById = new Map((rows ?? []).map((r) => [r.id, r.shortName]));
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-fd-muted-foreground">
      {items.map((id) => {
        const s = armStyle(id, labelById.get(id));
        return (
          <span key={id} className="inline-flex items-center gap-1.5">
            <span className={`inline-block h-2.5 w-2.5 rounded-sm ${s.dot}`} />
            <span className={s.isBakeNative ? 'font-medium text-fd-foreground' : ''}>{s.label}</span>
          </span>
        );
      })}
    </div>
  );
}

function TiedBarRow({
  items,
  rankLabel,
  value,
  max,
  valueLabel,
  subLabel,
  isBest,
}: {
  items: Array<{ id: string; label?: string }>;
  rankLabel: string;
  value?: number;
  max: number;
  valueLabel: string;
  subLabel?: string;
  isBest?: boolean;
}) {
  const pct = value != null && max > 0 ? Math.max(2, Math.min(100, (value / max) * 100)) : 0;
  const styles = items.map((item) => ({ item, style: armStyle(item.id, item.label) }));

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-xs">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <span className="inline-flex h-4 min-w-5 shrink-0 items-center justify-center whitespace-nowrap rounded bg-sky-500/15 px-1.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
            {rankLabel}
          </span>
          {styles.map(({ item, style }) => (
            <span key={item.id} className="inline-flex items-center gap-1 whitespace-nowrap">
              <span className={`inline-block h-2 w-2 shrink-0 rounded-sm ${style.dot}`} />
              <span className={style.isBakeNative ? 'font-semibold text-fd-foreground' : 'text-fd-muted-foreground'}>
                {style.short}
              </span>
            </span>
          ))}
        </div>
        <div className="flex items-baseline gap-1.5 shrink-0 tabular-nums">
          <span className={`font-mono font-semibold ${isBest ? 'text-fd-foreground' : 'text-fd-foreground/90'}`}>
            {valueLabel}
          </span>
          {subLabel && <span className="text-[11px] text-fd-muted-foreground">{subLabel}</span>}
        </div>
      </div>
      {value != null && (
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-fd-secondary">
          <div className="flex h-full overflow-hidden rounded-full" style={{ width: `${pct}%` }}>
            {styles.map(({ item, style }) => (
              <div key={item.id} className="h-full flex-1" style={{ backgroundColor: style.bar }} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

type RankedBarItem<T> = {
  row: T;
  rank: number;
  value: number;
  shown: string;
  label?: string;
};

function renderRankedBars<T extends { id: string; shortName?: string }>(
  points: RankedBarItem<T>[],
  opts: {
    max: number;
    valueLabel: (row: T, group: T[]) => string;
    subLabel?: (row: T, group: T[]) => string | undefined;
    isBest?: (row: T, group: T[]) => boolean;
    warn?: (row: T, index: number) => boolean;
  },
) {
  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < points.length;) {
    const first = points[i]!;
    if (first.label?.startsWith('Tied #')) {
      let j = i + 1;
      while (j < points.length && points[j]!.rank === first.rank && points[j]!.label === first.label) {
        j += 1;
      }
      if (j - i > 1) {
        const group = points.slice(i, j).map((p) => p.row);
        nodes.push(
          <TiedBarRow
            key={`tied-${first.rank}-${group.map((r) => r.id).join('-')}`}
            items={group.map((r) => ({ id: r.id, label: r.shortName }))}
            rankLabel={first.label}
            value={first.value}
            max={opts.max}
            valueLabel={opts.valueLabel(first.row, group)}
            subLabel={opts.subLabel?.(first.row, group)}
            isBest={opts.isBest?.(first.row, group)}
          />,
        );
        i = j;
        continue;
      }
    }
    nodes.push(
      <BarRow
        key={first.row.id}
        id={first.row.id}
        label={first.row.shortName}
        rank={first.rank}
        rankLabel={first.label}
        value={first.value}
        max={opts.max}
        valueLabel={opts.valueLabel(first.row, [first.row])}
        subLabel={opts.subLabel?.(first.row, [first.row])}
        isBest={opts.isBest?.(first.row, [first.row])}
        warn={opts.warn?.(first.row, i)}
      />,
    );
    i += 1;
  }
  return nodes;
}

function BarRow({
  id,
  label,
  rank,
  rankLabel,
  value,
  max,
  valueLabel,
  subLabel,
  isBest,
  warn,
}: {
  id: string;
  label?: string;
  rank?: number;
  rankLabel?: string;
  value?: number;
  max: number;
  valueLabel: string;
  subLabel?: string;
  isBest?: boolean;
  warn?: boolean;
}) {
  const s = armStyle(id, label);
  const pct = value != null && value > 0 && max > 0 ? Math.max(2, Math.min(100, (value / max) * 100)) : 0;

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          {rank != null && (
            <span
              className={`inline-flex h-4 min-w-5 shrink-0 items-center justify-center whitespace-nowrap rounded px-1 text-[10px] font-semibold ${
                rankLabel ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300' : 'bg-fd-secondary text-fd-muted-foreground'
              }`}
            >
              {rankLabel ?? `#${rank}`}
            </span>
          )}
          <span
            className={`truncate ${s.isBakeNative ? 'font-semibold text-fd-foreground' : 'text-fd-muted-foreground'}`}
          >
            {s.short}
          </span>
          {isBest && !rankLabel && (
            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              Best
            </span>
          )}
        </div>
        <div className="flex items-baseline gap-1.5 shrink-0 tabular-nums">
          <span
            className={`font-mono font-semibold ${
              warn ? 'text-rose-600 dark:text-rose-400' : isBest ? 'text-fd-foreground' : 'text-fd-foreground/90'
            }`}
          >
            {valueLabel}
          </span>
          {subLabel && <span className="text-[11px] text-fd-muted-foreground">{subLabel}</span>}
        </div>
      </div>
      {value != null && (
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-fd-secondary">
          <div
            className="h-full rounded-full"
            style={{ width: `${pct}%`, backgroundColor: warn ? '#f43f5e' : s.bar }}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Displays the auto-synced benchmark timestamp, devices, and compared runtime versions.
 */
export function BenchmarkUpdatedBanner({ compact = false }: { compact?: boolean }) {
  const devices = orderedDevices();
  const firstCoin = devices[0]?.dev.A?.coinlist20hz ?? [];
  const nitroVer = extractVersion(firstCoin, 'nitro-ui', '—');
  const rnVer = extractVersion(firstCoin, 'react-native', '0.88.1');

  if (compact) {
    return (
      <div className="not-prose my-4 flex flex-wrap items-center gap-2 rounded-lg border border-fd-border bg-fd-card px-3.5 py-2.5 text-xs text-fd-muted-foreground">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          Updated {DATA.updatedAt}
        </span>
        <span>
          Auto-ranked from <code className="text-fd-foreground">latest.json</code>
        </span>
        <span className="hidden sm:inline">·</span>
        <span>
          Nitro UI <strong className="text-fd-foreground">{nitroVer}</strong> · React Native{' '}
          <strong className="text-fd-foreground">{rnVer}</strong>
        </span>
      </div>
    );
  }

  return (
    <div className="not-prose my-4 rounded-xl border border-fd-border bg-fd-card px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Updated {DATA.updatedAt}
          </span>
          <span className="rounded-full bg-fd-secondary px-2.5 py-0.5 text-xs text-fd-muted-foreground">
            Auto-ranked via <code className="text-fd-foreground">pnpm bench:run</code>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-fd-muted-foreground">
          {devices.map(({ key, dev }) => (
            <span key={key} className="rounded-md bg-fd-secondary/70 px-2 py-0.5 text-fd-foreground">
              <strong className="font-semibold">{shortDevice(dev)}</strong>{' '}
              <span className="text-fd-muted-foreground">{dev.refreshHz} Hz</span>
            </span>
          ))}
          <span className="text-fd-muted-foreground">
            · Nitro UI <strong className="text-fd-foreground">{nitroVer}</strong> · RN{' '}
            <strong className="text-fd-foreground">{rnVer}</strong>
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Visual chart panel for Benchmark A (5,000-coin 20 Hz list + scroll).
 * Each sub-panel sorts its own bars #1 -> #4 mechanically by that metric!
 */
export function CoinListChart({ device, compact = false }: { device: 'iphone12' | 'galaxyA18'; compact?: boolean }) {
  const dev = DATA.devices[device];
  if (!dev?.A?.coinlist20hz?.length) return null;

  const byFps = [...dev.A.coinlist20hz].sort((a, b) => (b.fps ?? 0) - (a.fps ?? 0));
  const byCpu = sortAsc(dev.A.coinlist20hz, (r) => r.cpuMsPerSec);
  const byMem = sortAsc(dev.A.coinlist20hz, (r) => r.memEndMb);
  const gaps = dev.A.coinlist20hz;
  const maxGaps = Math.max(1, ...gaps.map((row) => Math.max(row.drops16 ?? 0, row.drops25 ?? 0)));
  const fpsDigits = dev.platform === 'ios' ? 2 : 1;

  const unit = memUnit(dev);
  const targetHz = dev.refreshHz;
  const maxCpu = Math.max(...byCpu.map((r) => r.cpuMsPerSec));
  const minCpu = byCpu[0]?.cpuMsPerSec ?? 0;
  const maxMem = Math.max(...byMem.map((r) => r.memEndMb));
  const minMem = byMem[0]?.memEndMb ?? 0;

  return (
    <figure className="@container not-prose my-4 rounded-xl border border-fd-border bg-fd-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-fd-foreground">
            {shortDevice(dev)} ({dev.refreshHz} Hz)
          </span>
          <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
            5,000 rows · 20 Hz live ticks
          </span>
        </div>
        <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
          Updated {DATA.updatedAt}
        </span>
      </div>

      {(['drops16', 'drops25'] as const).map((key) => {
        const measured = gaps.filter((row) => row[key] != null);
        if (!measured.length) return null;
        const counts = [...new Set(measured.map((row) => row[key]!))].sort((a, b) => a - b);
        return (
          <table key={key} className="mt-4 w-full text-left text-xs tabular-nums">
            <thead className="text-fd-muted-foreground">
              <tr>
                <th className="w-16 pb-2 font-medium">Rank</th>
                <th className="pb-2 font-medium">Builds</th>
                <th className="pb-2 text-right font-medium">
                  Median gaps <span className="whitespace-nowrap">&gt; {key === 'drops16' ? '16.7' : '25'} ms</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {counts.map((count) => {
                const tied = measured.filter((row) => row[key] === count);
                const allTied = tied.length === gaps.length && tied.length > 1;
                const rank = 1 + measured.filter((row) => row[key]! < count).length;
                return (
                  <tr key={count} className="border-t border-fd-border">
                    <td className="py-2 pr-2">
                      <span className="whitespace-nowrap rounded bg-fd-secondary px-1.5 py-1 font-semibold">
                        {tied.length > 1 && 'Tied '}#{rank}
                      </span>
                    </td>
                    <td className="py-2">
                      {allTied && <span className="whitespace-nowrap @2xl:hidden">All {tied.length} builds</span>}
                      <div className={`flex-wrap gap-x-3 gap-y-1 ${allTied ? 'hidden @2xl:flex' : 'flex'}`}>
                        {tied.map((row) => (
                          <span key={row.id} className="inline-flex items-center gap-1">
                            <span className={`size-2 shrink-0 rounded-sm ${armStyle(row.id).dot}`} />
                            {row.shortName}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="w-1/4 py-2 pl-2 text-right font-mono font-semibold">
                      <div className="flex items-center justify-end gap-2">
                        <div className="h-2.5 flex-1 overflow-hidden rounded bg-fd-secondary" aria-hidden>
                          <div
                            className="h-full rounded bg-amber-500"
                            style={{ width: `${(100 * count) / maxGaps}%` }}
                          />
                        </div>
                        <span className={count === 0 ? 'text-emerald-600 dark:text-emerald-400' : ''}>{count}</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        );
      })}
      <BenchVideo video={dev.A?.video} title={`${shortDevice(dev)} · Live price updates while scrolling`} />
      {!compact && (
        <div className="mt-3.5 grid gap-3.5 lg:grid-cols-3">
          {/* Panel 1: FPS (co-#1 smooth tier >= targetHz - 1 grouped on one line) */}
          <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-fd-foreground">Scroll FPS</span>
              <span className="text-[11px] text-emerald-600 dark:text-emerald-400">≥ {targetHz - 1} FPS = Co-#1</span>
            </div>
            <div className="space-y-2.5">
              {(() => {
                const smoothFloor = targetHz - 1;
                const smooth = byFps.filter((r) => (r.fps ?? 0) >= smoothFloor);
                const slower = byFps.filter((r) => (r.fps ?? 0) < smoothFloor);
                const nodes: React.ReactNode[] = [];
                if (smooth.length > 1) {
                  const minSmooth = Math.min(...smooth.map((r) => r.fps ?? 0));
                  const maxSmooth = Math.max(...smooth.map((r) => r.fps ?? 0));
                  const minStr = fmt(minSmooth, fpsDigits);
                  const maxStr = fmt(maxSmooth, fpsDigits);
                  const maxDrops = Math.max(...smooth.map((r) => r.drops25 ?? 0));
                  nodes.push(
                    <TiedBarRow
                      key="smooth-co-1"
                      items={smooth.map((r) => ({ id: r.id, label: r.shortName }))}
                      rankLabel="Tied #1"
                      value={maxSmooth}
                      max={targetHz}
                      valueLabel={minStr === maxStr ? `${maxStr} FPS` : `${minStr}–${maxStr} FPS`}
                      subLabel={maxDrops === 0 ? '0 drops' : `≤ ${maxDrops} drops`}
                      isBest
                    />,
                  );
                } else if (smooth.length === 1) {
                  const r = smooth[0]!;
                  nodes.push(
                    <BarRow
                      key={r.id}
                      id={r.id}
                      label={r.shortName}
                      rank={1}
                      value={r.fps ?? 0}
                      max={targetHz}
                      valueLabel={`${fmt(r.fps, fpsDigits)} FPS`}
                      subLabel={`${r.drops25 ?? 0} drops`}
                      isBest
                      warn={(r.drops25 ?? 0) >= 10}
                    />,
                  );
                }
                const offset = smooth.length;
                for (const { row: r, rank, label } of metricRanks(
                  slower,
                  (x) => x.fps ?? 0,
                  fpsDigits,
                  () => 0.6,
                )) {
                  nodes.push(
                    <BarRow
                      key={r.id}
                      id={r.id}
                      label={r.shortName}
                      rank={rank + offset}
                      rankLabel={label ? label.replace(/\d+/g, (m) => String(Number(m) + offset)) : undefined}
                      value={r.fps ?? 0}
                      max={targetHz}
                      valueLabel={`${fmt(r.fps, fpsDigits)} FPS`}
                      subLabel={`${r.drops25 ?? 0} drops`}
                      warn={(r.drops25 ?? 0) >= 10}
                    />,
                  );
                }
                return nodes;
              })()}
            </div>
          </div>

          {/* Panel 2: CPU (sorted lowest -> highest) */}
          <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-fd-foreground">App CPU</span>
              <span className="text-[11px] text-sky-600 dark:text-sky-400">Lower ↓</span>
            </div>
            <div className="space-y-2.5">
              {renderRankedBars(
                metricRanks(byCpu, (r) => r.cpuMsPerSec, 1),
                {
                  max: maxCpu,
                  valueLabel: (r) => `${fmtComma(r.cpuMsPerSec, 1)} ms/s`,
                  isBest: (r) => r.cpuMsPerSec === minCpu,
                  warn: (r, i) => i === byCpu.length - 1 && r.cpuMsPerSec >= minCpu * 1.8,
                },
              )}
            </div>
          </div>

          {/* Panel 3: Memory (sorted lowest -> highest) */}
          <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-fd-foreground">End Memory</span>
              <span className="text-[11px] text-sky-600 dark:text-sky-400">Lower ↓</span>
            </div>
            <div className="space-y-2.5">
              {renderRankedBars(
                metricRanks(byMem, (r) => r.memEndMb, 1),
                {
                  max: maxMem,
                  valueLabel: (r) => `${fmt(r.memEndMb, 1)} ${unit}`,
                  isBest: (r) => r.memEndMb === minMem,
                  warn: (r, i) => i === byMem.length - 1 && r.memEndMb >= minMem * 1.8,
                },
              )}
            </div>
          </div>
        </div>
      )}
      {!compact && (
        <div className="mt-3 pt-2 border-t border-fd-border/60">
          <Legend rows={dev.A.coinlist20hz} />
        </div>
      )}
    </figure>
  );
}

/**
 * Visual scaling chart + sustained ball capacity breakdown for Benchmark B.
 * Ranks frameworks by highest ball count sustained smoothly with verified rendering.
 */
export function BallsScalingChart({ device }: { device: 'iphone12' | 'galaxyA18' }) {
  const dev = DATA.devices[device];
  const ballsRef = dev?.B?.ballsRef;
  if (!dev || !ballsRef) return null;

  const counts = Object.keys(ballsRef)
    .map(Number)
    .sort((a, b) => a - b);
  if (counts.length === 0) return null;

  const maxCount = counts[counts.length - 1]!;
  const byCapacity = rankBallsCapacity(ballsRef, dev.refreshHz);
  const leaderCount = byCapacity[0]?.sustainedBalls || counts[0]!;
  const videoCount = dev.B?.video?.videoCount ?? leaderCount;
  const byCpu = sortAsc(byCapacity, (r) => r.cpuMsPerSec);
  const unit = memUnit(dev);

  const armIds = ['bakenative-react', 'bakenative-octane', 'nitro-ui', 'react-native'];

  // SVG line chart dimensions
  const W = 520;
  const H = 220;
  const padL = 52;
  const padR = 24;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const getYVal = (r: BallRow): number => ballEffectiveRate(r);
  const yMax = dev.refreshHz;
  const smoothFloor = dev.refreshHz - 3.5;
  const yTicks = dev.refreshHz >= 90 ? [0, 30, 60, 90] : [0, 15, 30, 45, 60];

  const xMax = Math.max(100, maxCount);
  const xTickStep = xMax <= 1000 ? 250 : xMax <= 2000 ? 500 : 1000;
  const xTicks: number[] = [];
  for (let v = 0; v <= xMax; v += xTickStep) xTicks.push(v);
  if (xTicks[xTicks.length - 1] !== xMax) xTicks.push(xMax);

  const xOfCount = (count: number) => padL + Math.max(0, Math.min(1, count / xMax)) * plotW;
  const yOfVal = (v: number) => padT + plotH - Math.max(0, Math.min(1, v / yMax)) * plotH;

  const capacityRanks = metricRanks(
    byCapacity,
    (r) => r.sustainedBalls,
    0,
    () => 0,
  );
  const maxSustained = Math.max(maxCount, ...byCapacity.map((r) => r.sustainedBalls));
  const bestSustained = byCapacity[0]?.sustainedBalls ?? 0;
  const maxCpu = Math.max(...byCpu.map((r) => r.cpuMsPerSec));
  const minCpu = byCpu[0]?.cpuMsPerSec ?? 0;

  return (
    <figure className="not-prose my-4 rounded-xl border border-fd-border bg-fd-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-fd-foreground">
            {shortDevice(dev)} ({dev.refreshHz} Hz)
          </span>
          <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
            {counts[0]} → {maxCount.toLocaleString('en-US')} balls tested
          </span>
        </div>
        <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
          Updated {DATA.updatedAt}
        </span>
      </div>

      <div className="mt-3.5 grid gap-3.5 lg:grid-cols-5">
        {/* SVG Scaling Curve: On-Screen Animation Rate vs Ball Count */}
        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3 lg:col-span-3">
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-semibold text-fd-foreground">On-Screen Animation Rate (rAF/s)</span>
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
              Higher ↑ ({dev.refreshHz} Hz target)
            </span>
          </div>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            width="100%"
            role="img"
            aria-label={`${dev.name} bouncing balls animation rate chart from ${counts[0]} to ${maxCount} balls`}
            style={{ fontFamily: 'inherit' }}
          >
            {yTicks.map((t) => {
              const y = yOfVal(t);
              return (
                <g key={t}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={W - padR}
                    y2={y}
                    stroke="var(--color-fd-border)"
                    strokeWidth={1}
                    strokeDasharray={t === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padL - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize={10.5}
                    fill="var(--color-fd-muted-foreground)"
                  >
                    {t}
                  </text>
                </g>
              );
            })}

            {/* Smooth target floor line */}
            <line
              x1={padL}
              y1={yOfVal(smoothFloor)}
              x2={W - padR}
              y2={yOfVal(smoothFloor)}
              stroke="#10b981"
              strokeOpacity={0.45}
              strokeWidth={1}
              strokeDasharray="4 4"
            />

            {xTicks.map((c) => (
              <text
                key={c}
                x={xOfCount(c)}
                y={H - 10}
                textAnchor="middle"
                fontSize={10.5}
                fill="var(--color-fd-muted-foreground)"
              >
                {c.toLocaleString('en-US')}
              </text>
            ))}

            {armIds.map((armId) => {
              const s = armStyle(armId);
              const pts = counts
                .map((c) => {
                  const row = (ballsRef[String(c)] ?? []).find((r) => r.id === armId);
                  if (!row) return null;
                  return { x: xOfCount(c), y: yOfVal(getYVal(row)) };
                })
                .filter((p): p is { x: number; y: number } => p !== null);

              if (pts.length === 0) return null;
              const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
              return (
                <g key={armId}>
                  <path
                    d={d}
                    fill="none"
                    stroke={s.stroke}
                    strokeWidth={s.isBakeNative ? 2.5 : 2}
                    strokeDasharray={armId === 'react-native' ? '5 3' : undefined}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {pts.map((p, i) => (
                    <circle
                      key={i}
                      cx={p.x}
                      cy={p.y}
                      r={s.isBakeNative ? 3.5 : 3}
                      fill={s.stroke}
                      stroke="var(--color-fd-card)"
                      strokeWidth={1.5}
                    />
                  ))}
                </g>
              );
            })}
          </svg>
        </div>

        {/* Sustained Ball Capacity Breakdown */}
        <div className="space-y-3 rounded-lg border border-fd-border/70 bg-fd-background/40 p-3 lg:col-span-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-fd-foreground">Max Sustained Balls ({dev.refreshHz} Hz)</span>
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400">Higher ↑</span>
          </div>
          <div className="space-y-2">
            {renderRankedBars(capacityRanks, {
              max: maxSustained,
              valueLabel: (r) =>
                r.sustainedBalls > 0
                  ? `${fmtComma(r.sustainedBalls, 0)}${r.reachedCeiling ? '' : '+'} balls`
                  : `<${fmtComma(r.minTestedBalls, 0)} balls`,
              subLabel: (r, group) =>
                group.length > 1
                  ? undefined
                  : r.sustainedBalls === 0
                    ? r.stalledJs
                      ? 'JS stalled'
                      : `${fmt(ballEffectiveRate(r), 0)} rAF/s`
                    : r.movedBalls != null && r.renderedBalls != null
                      ? `${fmt(ballEffectiveRate(r), 0)} rAF/s · ${fmtComma(r.movedBalls, 0)}/${fmtComma(r.renderedBalls, 0)} moved`
                      : `${fmt(ballEffectiveRate(r), 0)} rAF/s · ${fmt(r.memEndMb, 1)} ${unit}`,
              isBest: (r) => r.sustainedBalls > 0 && r.sustainedBalls === bestSustained,
              warn: (r) => r.sustainedBalls === 0 || Boolean(r.stalledJs),
            })}
          </div>
          <div className="border-t border-fd-border/60 pt-2.5">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-fd-foreground">App CPU @ Sustained</span>
              <span className="text-[11px] text-sky-600 dark:text-sky-400">Lower ↓</span>
            </div>
            <div className="space-y-2">
              {metricRanks(byCpu, (r) => r.cpuMsPerSec, 0).map(({ row: r, rank, label }) => (
                <BarRow
                  key={r.id}
                  id={r.id}
                  label={r.shortName}
                  rank={rank}
                  rankLabel={label}
                  value={r.cpuMsPerSec}
                  max={maxCpu}
                  valueLabel={`${fmtComma(r.cpuMsPerSec, 0)} ms/s`}
                  subLabel={`${fmt(r.memEndMb, 1)} ${unit}`}
                  isBest={r.cpuMsPerSec === minCpu}
                  warn={Boolean(r.stalledJs) || r.cpuMsPerSec >= 1200}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      <BenchVideo
        video={dev.B?.video}
        title={`${shortDevice(dev)} · Bouncing Balls Capacity (${videoCount.toLocaleString('en-US')} balls · 4-Way Recording)`}
      />

      <div className="mt-3 pt-2 border-t border-fd-border/60">
        <Legend rows={byCapacity} />
      </div>
    </figure>
  );
}

/**
 * Visual chart for Benchmark C (Realistic Norrow Cold Start).
 * Each panel (First Content, Memory @ First, Release APK) sorts its own bars #1 -> #4 mechanically.
 */
export function ColdStartChart({ device }: { device: 'iphone12' | 'galaxyA18' }) {
  const dev = DATA.devices[device];
  const norrow = dev?.C?.norrow;
  if (!dev || !norrow?.length) return null;

  const byTime = rankColdStart(norrow);
  const timeRanks = metricRanks(byTime, (r) => r.firstContentMs, 1, coldStartTolerance);
  const byMem = sortAsc(
    norrow.filter((r) => typeof r.memAtFirstMb === 'number'),
    (r) => r.memAtFirstMb ?? 99999,
  );
  const byApk = sortAsc(
    norrow.filter((r) => typeof r.apkSizeMb === 'number'),
    (r) => r.apkSizeMb ?? 99999,
  );

  const unit = memUnit(dev);
  const maxTime = Math.max(...byTime.map((r) => Math.max(r.firstContentMs, r.interactiveMs ?? 0)));
  const minTime = byTime[0]?.firstContentMs ?? 0;
  const maxMem = byMem.length ? Math.max(...byMem.map((r) => r.memAtFirstMb ?? 0)) : 0;
  const minMem = byMem[0]?.memAtFirstMb ?? 0;
  const maxApk = byApk.length ? Math.max(...byApk.map((r) => r.apkSizeMb ?? 0)) : 0;
  const minApk = byApk[0]?.apkSizeMb ?? 0;

  return (
    <figure className="not-prose my-4 rounded-xl border border-fd-border bg-fd-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-fd-foreground">{shortDevice(dev)} — Norrow Cold Start</span>
          <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
            Interleaved cold launches
          </span>
        </div>
        <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
          Updated {DATA.updatedAt}
        </span>
      </div>

      <div className="mt-3.5 grid gap-3.5 lg:grid-cols-2">
        {/* Panel 1: Cold Start Time (sorted fastest -> slowest) */}
        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
          <div className="mb-2.5 flex items-center justify-between text-xs">
            <span className="font-semibold text-fd-foreground">First visible content</span>
            <span className="text-[11px] text-sky-600 dark:text-sky-400">Lower ↓</span>
          </div>
          <div className="space-y-2.5">
            {renderRankedBars(timeRanks, {
              max: maxTime,
              valueLabel: (r) => `${fmt(r.firstContentMs, 1)} ms`,
              isBest: (r) => r.firstContentMs === minTime,
            })}
          </div>
          <p className="mt-2.5 text-[10.5px] text-fd-muted-foreground">Populated storefront and photos are visible.</p>
        </div>

        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
          <div className="mb-2.5 flex items-center justify-between text-xs">
            <span className="font-semibold text-fd-foreground">JS ready signal</span>
            <span className="text-[11px] text-fd-muted-foreground">Not ranked</span>
          </div>
          <div className="space-y-2.5">
            {byTime.map((r) => (
              <BarRow
                key={r.id}
                id={r.id}
                label={r.shortName}
                value={r.interactiveMs}
                max={maxTime}
                valueLabel={r.interactiveMs == null ? 'Not measured' : `${fmt(r.interactiveMs, 1)} ms`}
              />
            ))}
          </div>
          <p className="mt-2.5 text-[10.5px] text-fd-muted-foreground">
            App-reported readiness. Does not measure tap response.
          </p>
        </div>

        {/* Panel 2: Memory @ First Content (sorted lowest -> highest) */}
        {byMem.length > 0 && (
          <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-fd-foreground">Memory @ First</span>
              <span className="text-[11px] text-sky-600 dark:text-sky-400">Lower ↓</span>
            </div>
            <div className="space-y-2.5">
              {metricRanks(byMem, (r) => r.memAtFirstMb ?? 0, 1).map(({ row: r, rank, label }) => (
                <BarRow
                  key={r.id}
                  id={r.id}
                  label={r.shortName}
                  rank={rank}
                  rankLabel={label}
                  value={r.memAtFirstMb ?? 0}
                  max={maxMem}
                  valueLabel={`${fmt(r.memAtFirstMb, 1)} ${unit}`}
                  isBest={r.memAtFirstMb === minMem}
                />
              ))}
            </div>
          </div>
        )}

        {/* Panel 3: Release APK Size (sorted smallest -> largest) */}
        {byApk.length > 0 && (
          <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-fd-foreground">Release APK (arm64)</span>
              <span className="text-[11px] text-sky-600 dark:text-sky-400">Lower ↓</span>
            </div>
            <div className="space-y-2.5">
              {metricRanks(byApk, (r) => r.apkSizeMb ?? 0, 2).map(({ row: r, rank, label }) => (
                <BarRow
                  key={r.id}
                  id={r.id}
                  label={r.shortName}
                  rank={rank}
                  rankLabel={label}
                  value={r.apkSizeMb ?? 0}
                  max={maxApk}
                  valueLabel={`${fmt(r.apkSizeMb, 2)} MiB`}
                  isBest={r.apkSizeMb === minApk}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <BenchVideo video={dev.C?.video} title={`${shortDevice(dev)} · Norrow Cold Start (4-Way Recording)`} />

      <TraceTimelineStrip
        title="Startup trace timeline (Perfetto JSON)"
        rows={byTime
          .filter((r) => r.traceSummary)
          .map((r) => ({
            id: r.id,
            label: r.shortName,
            trace: r.traceSummary!,
          }))}
      />

      <div className="mt-3 pt-2 border-t border-fd-border/60">
        <Legend rows={norrow} />
      </div>
    </figure>
  );
}

const TRACE_SPAN_COLORS: Record<string, string> = {
  native_init: '#64748b',
  snapshot_decode_commit: '#10b981',
  hermes_init: '#38bdf8',
  boot_eval: '#0284c7',
  adopt_commit: '#0284c7',
  idle_wake: '#f59e0b',
  qrl_chunk_load: '#f59e0b',
  handler_exec: '#f43f5e',
  second_handler_exec: '#f43f5e',
};

const TRACE_SOURCE_LABEL: Record<TraceSummary['traceSource'], string> = {
  native: 'Native trace',
  headless: 'Headless trace',
  telemetry: 'Telemetry trace',
  reconstructed: 'Summary trace',
};

const RESUMABILITY_ARM_LABEL: Record<string, string> = {
  'octane-20screen-monolithic': 'Octane · All at once',
  'octane-20screen-resumable-idle': 'Octane · After first frame',
  'octane-20screen-resumable-qrl': 'Octane + QRL · On tap',
  'react-20screen-monolithic': 'React · All at once',
  'react-20screen-resumable-idle': 'React · After first frame',
};

function TraceTimelineStrip({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ id: string; label: string; trace: TraceSummary; badge?: string }>;
}) {
  if (!rows.length) return null;
  const maxEndMs = Math.max(
    1,
    ...rows.map((r) => {
      const spanMax = r.trace.spans
        .filter(
          (s) =>
            s.name !== 'second_user_input' &&
            s.name !== 'second_handler_exec' &&
            s.name !== 'second_interaction_presented',
        )
        .reduce((m, s) => Math.max(m, s.endMs), 0);
      return spanMax || r.trace.totalMs;
    }),
  );

  const uniqueSources = [...new Set(rows.map((r) => r.trace.traceSource))];
  const sharedSource = uniqueSources.length === 1 && uniqueSources[0] ? TRACE_SOURCE_LABEL[uniqueSources[0]] : null;

  const presentNames = new Set<string>();
  const rowData = rows.map(({ id, label, trace, badge }) => {
    const candidates = trace.spans
      .filter(
        (s) =>
          s.kind === 'span' &&
          s.durMs > 0 &&
          s.name !== 'second_handler_exec' &&
          s.name !== 'scroll_window' &&
          s.name !== 'balls_window',
      )
      .sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs);

    // Drop nested child spans (e.g. qrl_chunk_load inside idle_wake or handler_exec) so segments never collide.
    const topLevel: TraceSpanSummary[] = [];
    for (const s of candidates) {
      const parent = topLevel[topLevel.length - 1];
      if (parent && s.endMs <= parent.endMs + 0.001) continue;
      if (parent && s.startMs < parent.endMs) {
        const trimmedStart = parent.endMs;
        if (s.endMs > trimmedStart) {
          topLevel.push({ ...s, startMs: trimmedStart, durMs: s.endMs - trimmedStart });
        }
        continue;
      }
      topLevel.push(s);
    }

    for (const s of topLevel) presentNames.add(s.name);

    const fc = trace.milestones.first_content;
    const jsReady = trace.milestones.js_ready;
    const presented = trace.milestones.first_interaction_presented;
    const totalMs = presented ?? jsReady ?? topLevel[topLevel.length - 1]?.endMs ?? trace.totalMs;
    const idleSpan = topLevel.find((s) => s.name === 'idle_wake');

    return { id, label, badge, trace, topLevel, fc, jsReady, presented, totalMs, idleSpan };
  });

  const minTotal = Math.min(...rowData.map((r) => r.totalMs));

  const legend = [
    presentNames.has('native_init') && { label: 'OS / Native init', color: '#64748b' },
    presentNames.has('snapshot_decode_commit') && { label: 'Frame 0 (baked)', color: '#10b981' },
    (presentNames.has('hermes_init') || presentNames.has('boot_eval')) && { label: 'Hermes & boot', color: '#0ea5e9' },
    presentNames.has('idle_wake') && { label: 'Hydration after frame', color: '#f59e0b' },
    presentNames.has('handler_exec') && { label: 'First tap', color: '#f43f5e' },
  ].filter(Boolean) as Array<{ label: string; color: string }>;

  return (
    <div className="mt-4 rounded-lg border border-fd-border/70 bg-fd-background/40 p-3.5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-fd-foreground">{title}</span>
          {sharedSource && (
            <span className="rounded bg-fd-secondary px-1.5 py-0.5 text-[10.5px] text-fd-muted-foreground">
              {sharedSource}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-fd-muted-foreground">
          {legend.map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: item.color }} />
              {item.label}
            </span>
          ))}
        </div>
      </div>

      <div className="divide-y divide-fd-border/40">
        {rowData.map(({ id, label, badge, trace, topLevel, fc, jsReady, presented, totalMs, idleSpan }) => {
          const isBest = rowData.length > 1 && totalMs === minTotal;
          return (
            <div key={id} className="py-2.5 first:pt-0 last:pb-0">
              <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={isBest ? 'font-semibold text-fd-foreground' : 'font-medium text-fd-foreground'}>
                    {label}
                  </span>
                  {badge && (
                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                      {badge}
                    </span>
                  )}
                  {!sharedSource && (
                    <span className="rounded bg-fd-secondary px-1.5 py-0.5 text-[10px] text-fd-muted-foreground">
                      {TRACE_SOURCE_LABEL[trace.traceSource]}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-fd-muted-foreground tabular-nums">
                  {fc != null && <span>Frame 0 {fmt(fc, 1)} ms</span>}
                  {jsReady != null && <span>· JS {fmt(jsReady, 1)} ms</span>}
                  {idleSpan && <span>· After frame {fmt(idleSpan.durMs, 1)} ms</span>}
                  {presented != null && (
                    <span className={isBest ? 'font-semibold text-sky-600 dark:text-sky-400' : 'font-semibold text-fd-foreground'}>
                      · Total {fmt(presented, 1)} ms
                    </span>
                  )}
                  {trace.traceFile && (
                    <a
                      href={trace.traceFile}
                      download
                      className="font-sans text-[11px] text-fd-muted-foreground underline-offset-2 hover:text-fd-foreground hover:underline"
                    >
                      JSON ↗
                    </a>
                  )}
                </div>
              </div>

              <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-fd-secondary/60">
                {topLevel.map((s, idx) => {
                  const leftPct = (s.startMs / maxEndMs) * 100;
                  const widthPct = (s.durMs / maxEndMs) * 100;
                  if (widthPct <= 0) return null;
                  return (
                    <div
                      key={`${s.name}-${idx}`}
                      title={`${s.label}: ${fmt(s.durMs, 2)} ms (${fmt(s.startMs, 2)}–${fmt(s.endMs, 2)} ms)`}
                      className="absolute top-0 bottom-0"
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        background: TRACE_SPAN_COLORS[s.name] ?? '#64748b',
                      }}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-2.5 flex justify-between font-mono text-[10px] text-fd-muted-foreground/80">
        <span>0 ms</span>
        <span>{fmt(maxEndMs / 2, 0)} ms</span>
        <span>{fmt(maxEndMs, 0)} ms</span>
      </div>
    </div>
  );
}

/**
 * Section D — First Interaction & Early Tap Capture (0 / 16 / 50 / 100 / 200 ms).
 */
export function FirstInteractionChart({ device = 'iphone12' }: { device?: string }) {
  const dev = DATA.devices?.[device];
  const rows = dev?.D?.firstInteraction;
  if (!dev || !rows?.length) return null;

  const sorted = [...rows].sort(
    (a, b) =>
      b.earlyTapSuccessRate - a.earlyTapSuccessRate ||
      (a.firstSuccessfulInteractionMs ?? 99999) - (b.firstSuccessfulInteractionMs ?? 99999),
  );
  const maxMs = Math.max(
    1,
    ...sorted.map((r) => Math.max(r.firstContentMs, r.jsReadyMs ?? 0, r.firstSuccessfulInteractionMs ?? 0)),
  );
  const minInter = Math.min(...sorted.map((r) => r.firstSuccessfulInteractionMs ?? 99999));
  const maxSecond = Math.max(1, ...sorted.map((r) => r.secondTapLatencyMs ?? 0));
  const minSecond = Math.min(...sorted.map((r) => r.secondTapLatencyMs ?? 99999));

  return (
    <figure className="not-prose my-4 rounded-xl border border-fd-border bg-fd-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-fd-foreground">
            {shortDevice(dev)} — First Interaction &amp; Early Tap Capture
          </span>
          <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
            0 / 16 / 50 / 100 / 200 ms tap sweep
          </span>
        </div>
        <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
          Updated {DATA.updatedAt}
        </span>
      </div>

      <div className="mt-3.5 grid gap-3.5 lg:grid-cols-2">
        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
          <div className="mb-2.5 flex items-center justify-between text-xs">
            <span className="font-semibold text-fd-foreground">Time to First Interaction (0 ms tap)</span>
            <span className="text-[11px] text-sky-600 dark:text-sky-400">Lower ↓</span>
          </div>
          <div className="space-y-2.5">
            {sorted.map((r, idx) => (
              <BarRow
                key={r.id}
                id={r.id}
                label={r.shortName}
                rank={idx + 1}
                value={r.firstSuccessfulInteractionMs ?? 0}
                max={maxMs}
                valueLabel={
                  r.firstSuccessfulInteractionMs != null
                    ? `${fmt(r.firstSuccessfulInteractionMs, 1)} ms (${fmt(r.earlyTapSuccessRate, 0)}% captured)`
                    : 'Dropped'
                }
                isBest={r.firstSuccessfulInteractionMs === minInter}
              />
            ))}
          </div>
          <p className="mt-2.5 text-[10.5px] text-fd-muted-foreground">
            Tapping immediately on Frame 0 (before Hermes starts) is queued and replayed on adoption.
          </p>
        </div>

        <div className="rounded-lg border border-fd-border/70 bg-fd-background/40 p-3">
          <div className="mb-2.5 flex items-center justify-between text-xs">
            <span className="font-semibold text-fd-foreground">Warm second-tap latency</span>
            <span className="text-[11px] text-sky-600 dark:text-sky-400">Lower ↓</span>
          </div>
          <div className="space-y-2.5">
            {sorted.map((r, idx) => (
              <BarRow
                key={r.id}
                id={r.id}
                label={r.shortName}
                rank={idx + 1}
                value={r.secondTapLatencyMs ?? 0}
                max={maxSecond}
                valueLabel={r.secondTapLatencyMs != null ? `${fmt(r.secondTapLatencyMs, 2)} ms` : '—'}
                isBest={r.secondTapLatencyMs === minSecond}
              />
            ))}
          </div>
          <p className="mt-2.5 text-[10.5px] text-fd-muted-foreground">
            Steady-state tap-to-commit latency once hydrated.
          </p>
        </div>
      </div>

      <TraceTimelineStrip
        title="Early-tap execution trace (0 ms offset · Perfetto JSON)"
        rows={sorted
          .filter((r) => r.traceSummary)
          .map((r) => ({
            id: r.id,
            label: r.shortName,
            trace: r.traceSummary!,
          }))}
      />
    </figure>
  );
}

/**
 * Section E (Real-Device 4-Way) — 20-Screen Heavy Catalog App Comparison.
 */
export function Large20Chart({ device = 'iphone12' }: { device?: string }) {
  const dev = DATA.devices?.[device];
  const rows = dev?.E?.large20;
  if (!dev || !rows?.length) return null;

  const byInter = [...rows].sort((a, b) => a.firstSuccessfulInteractionMs - b.firstSuccessfulInteractionMs);
  return (
    <figure className="not-prose my-4 rounded-xl border border-fd-border bg-fd-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-fd-foreground">
            {shortDevice(dev)} · Large20
          </span>
          <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
            20 screens · 24,000 indexed items · {rows[0]!.interactionRuns.length} cold launches
          </span>
        </div>
        <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">
          Updated {DATA.updatedAt}
        </span>
      </div>

      <LaunchReplay
        device={shortDevice(dev)}
        lanes={byInter.map((row) => ({
          id: row.id,
          label: row.id === 'bakenative-octane' ? 'Octane + QRL' : row.id === 'bakenative-react' ? 'React Resumable' : row.shortName,
          color: armStyle(row.id).bar,
          frame: row.firstContentMs,
          interaction: row.firstSuccessfulInteractionMs,
        }))}
      />
      {dev.E?.video?.src ? (
        <BenchVideo video={dev.E.video} title={`${shortDevice(dev)} · Large20 launch and first tap`} />
      ) : (
        <p className="mt-3 text-xs text-fd-muted-foreground">No launch recording for {shortDevice(dev)}.</p>
      )}
    </figure>
  );
}

/**
 * Section E — Resumability & On-Demand QRL Chunk Loading.
 */
export function ResumabilityChart() {
  const res = DATA.resumability;
  if (!res?.arms?.length) return null;

  const multi = res.arms.filter((a) => a.suite === 'multi-screen-20');
  const loaded = (arm: ResumabilityArmRow) => arm.loadedChunksBytes ?? arm.bootHbcBytes;
  const rows = [...(multi.length ? multi : res.arms)].sort((a, b) => loaded(a) - loaded(b));
  const maxBytes = Math.max(1, ...rows.map(loaded));
  const label = (id: string) => RESUMABILITY_ARM_LABEL[id] ?? id;
  const columns = 'items-center gap-x-3 gap-y-1 @lg:grid-cols-[minmax(0,1fr)_6rem_7rem_5rem]';

  return (
    <figure className="@container not-prose my-4 rounded-xl border border-fd-border bg-fd-card p-4 sm:p-5">
      <figcaption className="mb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-1">
          <strong className="text-sm text-fd-foreground">Bytecode loaded by the first tap</strong>
          <span className="text-xs text-fd-muted-foreground">
            Cold Hermes · {res.runs} runs · {res.updatedAt}
          </span>
        </div>
        <p className="mt-1 text-xs text-fd-muted-foreground">
          {multi.length > 0 && '20 screens. '}Bars show total HBC file size through the first tap, including startup code.
        </p>
      </figcaption>
      <div className={`${columns} hidden text-right text-xs text-fd-muted-foreground @lg:grid`}>
        <span className="text-left">Build</span>
        <span>At startup</span>
        <span className="font-semibold text-fd-foreground">By first tap</span>
        <span>JS ready</span>
      </div>
      <div className="divide-y divide-fd-border">
        {rows.map((arm) => {
          const bytes = loaded(arm);
          const best = bytes === loaded(rows[0]!);
          return (
            <div key={arm.id} className="py-3">
              <div className={`${columns} grid grid-cols-[1fr_auto] text-xs tabular-nums`}>
                <span className="font-medium text-fd-foreground">{label(arm.id)}</span>
                <span className="row-start-2 text-fd-muted-foreground @lg:row-auto @lg:text-right">
                  <span className="@lg:hidden">Startup </span>
                  {fmtComma(arm.bootHbcBytes / 1024)} KiB
                </span>
                <strong
                  className={`col-start-2 row-start-1 text-right @lg:col-auto @lg:row-auto ${best ? 'text-emerald-700 dark:text-emerald-300' : 'text-fd-foreground'}`}
                >
                  {fmtComma(bytes / 1024)} KiB
                </strong>
                <span className="text-right text-fd-muted-foreground">
                  <span className="@lg:hidden">JS ready </span>
                  {fmt(arm.median.jsReadyMs, 2)} ms
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-fd-secondary" aria-hidden>
                <div
                  className={`h-full rounded-full ${best ? 'bg-emerald-500' : arm.renderer === 'octane' ? 'bg-cyan-500' : 'bg-slate-400'}`}
                  style={{ width: `${(100 * bytes) / maxBytes}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
      <details className="mt-1 border-t border-fd-border pt-3">
        <summary className="cursor-pointer text-xs font-medium">Execution timeline and trace files</summary>
        <TraceTimelineStrip
          title="From the first frame to the first tap"
          rows={rows
            .filter((arm) => arm.traceSummary)
            .map((arm) => ({
              id: arm.id,
              label: label(arm.id),
              badge: arm.mode === 'resumable-qrl' ? `QRL chunks loaded: ${arm.chunksLoadedAfterTap}` : undefined,
              trace: arm.traceSummary!,
            }))}
        />
      </details>
    </figure>
  );
}

/**
 * Compact desktop verification card for macOS Metal & Windows DirectX 11.
 */
export function DesktopVerificationCard({ summaryOnly = false }: { summaryOnly?: boolean }) {
  if (!DATA.desktop?.length) return null;
  return (
    <div className="not-prose my-4 grid gap-3 sm:grid-cols-2">
      {DATA.desktop.map((d) => (
        <div key={d.platform} className="rounded-xl border border-fd-border bg-fd-card p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-semibold text-fd-foreground">{d.platform}</div>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              Verified
            </span>
          </div>
          <div className="mt-1 text-xs text-fd-muted-foreground">
            {d.gpuBackend.split(' (')[0]}
          </div>
          {!summaryOnly && (
            <>
              <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px]">
                <span className="rounded bg-fd-secondary px-2 py-0.5 text-fd-foreground">bake-core {d.bnCore}</span>
                <span className="rounded bg-fd-secondary px-2 py-0.5 text-fd-foreground">bake-jsi {d.bnJsi}</span>
                <span className="rounded bg-fd-secondary px-2 py-0.5 text-fd-foreground">gpui {d.gpui}</span>
              </div>
              <div className="mt-2 rounded bg-fd-secondary/60 px-2.5 py-1.5 font-mono text-[11px] text-fd-muted-foreground break-all">
                {d.checkSummary}
              </div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
