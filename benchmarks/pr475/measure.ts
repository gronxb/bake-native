// One observation is one process. Never treat individual ticks as independent samples.
export const PAIRS = 40;
export const workloads = {
  native: ['TICKS100_MS'],
  'react-batch': ['apply', 'commit'],
  'octane-batch': ['apply', 'commit'],
  'react-norrow': ['firstCommitMs', 'processHydratedMs'],
  'octane-norrow': ['firstCommitMs', 'processHydratedMs'],
} as const;
export type Work = keyof typeof workloads;
export type Arm = 'base' | 'head';
export type Phase = 'AA' | 'AB';
export const order = (i: number): Arm[] => (i % 2 ? ['head', 'base'] : ['base', 'head']);
export const kind = (work: Work) => (work.endsWith('norrow') ? 'start' : 'probe');

function positive(n: unknown): number {
  if (typeof n !== 'number' || !(n > 0 && Number.isFinite(n))) throw Error('missing or invalid time: ' + n);
  return n;
}

export function parse(work: Work, log: string, metrics: readonly string[] = workloads[work]): Record<string, number> {
  const start = kind(work) === 'start';
  const matches = log
    .split(/\r?\n/)
    .filter((l) => (start ? /PR475_START |BAKE_IOS_HYDRATED /.test(l) : l.includes('PR475 {')));
  if (matches.length !== 1) throw Error('expected one result, found ' + matches.length);
  const line = matches[0];
  if (start) {
    const fields = Object.fromEntries(line.split(/\s+/).map((field) => field.split('=')));
    if (fields.baked !== 'true' || fields.viewsCreatedOnAdopt !== '0') throw Error('snapshot did not adopt cleanly');
    return Object.fromEntries(metrics.map((m) => [m, positive(Number(fields[m]))]));
  }
  const data = JSON.parse(line.slice(line.indexOf('PR475 ') + 6));
  const resolution = positive(data.resolution);
  if (work === 'native') {
    if (data.maxLayout !== 0 || positive(data.TICKS100_MS) < 100 * resolution)
      throw Error('layout or short tick group');
    return { TICKS100_MS: data.TICKS100_MS, resolution };
  }
  if (data.invalid !== false || data.batches !== 1088 || data.commits !== 1088)
    throw Error('bad text batch, layout or count');
  function perBatch(groups: number[]) {
    if (!Array.isArray(groups) || groups.length !== 16) throw Error('missing timing group');
    // Retain every group. Reject a row that even 64 intervals cannot resolve.
    if (groups.some((n) => positive(n) < 100 * resolution)) throw Error('short timing group');
    return groups.reduce((sum, n) => sum + n, 0) / 1024;
  }
  return { ...Object.fromEntries(metrics.map((m) => [m, perBatch(data[m])])), resolution };
}

const numeric = (a: number, b: number) => a - b;
function median(xs: number[]) {
  const sorted = [...xs].sort(numeric);
  return (sorted[19] + sorted[20]) / 2;
}

// Percentile interval of the paired median. Reset the seed per row so every row
// resamples exactly the same 40 pair indices, never two independent sets of arms.
export function assess(phase: Phase, pairs: [number, number][]) {
  if (pairs.length !== PAIRS) return { decision: 'cannot answer', valid: pairs.length, reason: 'incomplete' };
  const changes = pairs.map(([a, b]) => (100 * (positive(b) - positive(a))) / a);
  let seed = 475;
  const bootstrap = Array.from({ length: 20000 }, () =>
    median(
      changes.map(() => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return changes[Math.floor((seed / 2 ** 32) * PAIRS)];
      }),
    ),
  ).sort(numeric);
  const low = bootstrap[499],
    high = bootstrap[19499];
  // Ignore floating point roundoff at exactly three percentage points.
  const overLimit = (pct: number) => pct - 3 > 1e-12;
  const medianPct = median(changes);
  const decision =
    phase === 'AA'
      ? overLimit(high - low)
        ? 'cannot answer'
        : 'eligible'
      : overLimit(medianPct)
        ? 'regression'
        : 'pass';
  function stats(values: number[]) {
    return { median: median(values), p95: [...values].sort(numeric)[37] };
  }
  return {
    decision,
    valid: PAIRS,
    medianPct,
    crossesLimit: 3 - low > 1e-12 && overLimit(high),
    low,
    high,
    width: high - low,
    slower: changes.filter((x) => x > 0).length,
    left: stats(pairs.map((p) => p[0])),
    right: stats(pairs.map((p) => p[1])),
  };
}
