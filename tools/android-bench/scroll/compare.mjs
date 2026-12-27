// Unit: percent of the base of the same pair. Compare unrounded values throughout.
export const rows = ['bind', 'measure', 'draw', 'frame', 'main thread', 'sticky slanted', 'sticky ordinary'];
const deciding = ['frame', 'main thread'];
const unknown = 'cannot answer';

// Minimum total calls per launch, in text / matrix / opacity order. Sticky controls are exact.
const minima = {
  bind: [0, 150, 0],
  measure: [1, 0, 0],
  draw: [150, 0, 0],
  frame: [150, 150, 1],
  'main thread': [150, 150, 1],
  'sticky slanted': [0, 10250, 0],
  'sticky ordinary': [0, 0, 0],
};

export function missedMinima(hits) {
  return rows.filter((key) => minima[key].some((limit, i) => {
    const count = hits[key]?.[i];
    return !Number.isSafeInteger(count) || (key.startsWith('sticky ') ? count !== limit : count < limit);
  }));
}

/** Freeze eligibility over every launch, including marked pairs, before looking at times. */
export function coverage(block) {
  const { all } = subsets(block);
  return Object.fromEntries(rows.map((key) => {
    const minimum = minima[key];
    const perSide = ['base', 'other'].map((side) => minimum.map((limit, index) => {
      const values = all.map((pair) => pair[side].hits[key][index]);
      if (values.some((n) => !Number.isSafeInteger(n) || n < 0)) throw new Error('bad counters: ' + key);
      if (key.startsWith('sticky ') && values.some((n) => n !== limit)) throw new Error('wrong sticky path');
      return Math.min(...values);
    }));
    const covered = key !== 'sticky ordinary' && perSide.every((counts) => counts.every((n, i) => n >= minimum[i]));
    return [key, { minimum, perSide, covered }];
  }));
}

export const decidingCovered = (counts) => deciding.every((key) => counts[key].covered);

export function bounds(values) {
  const n = values.length;
  if (n < 34 || n > 40 || !values.every(Number.isFinite)) throw new Error('invalid interval input');
  // The widest allowed tail is 2.5%. Sum integer Binomial(n, 1/2) weights, not a normal approximation.
  let tail = 0, weight = 1, k = 0;
  while (40 * (tail + weight) <= 2 ** n) {
    tail += weight;
    weight = (weight * (n - k)) / (k + 1);
    k++;
  }
  const sorted = values.toSorted((a, b) => a - b);
  const median = (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2;
  // k is a one-based rank: fewer than k observations below the true median is the lower tail.
  return { n, low: sorted[k - 1], median, high: sorted[n - k] };
}

export const classify = ({ low, high }) => high <= 3 ? 'pass' : low > 3 ? 'over' : unknown;
const steady = ({ low, median, high }) => high - low <= 3 && Math.abs(median) <= 1;

function subsets(block) {
  if (block.length !== 40 || block.some((p, i) => p.index !== i + 1 || typeof p.marked !== 'boolean')) {
    throw new Error('expected all 40 ordered pairs with machine marks');
  }
  const unmarked = block.filter((p) => !p.marked);
  return { all: block, unmarked };
}

function row(pairs, key) {
  if (pairs.length < 34) return { decision: unknown, reason: 'more than 15% marked', n: pairs.length };
  const interval = bounds(pairs.map(({ base, other }) => {
    if (!(base[key] > 0 && other[key] > 0)) throw new Error('missing work time for ' + key);
    return 100 * (other[key] - base[key]) / base[key];
  }));
  return { ...interval, decision: classify(interval) };
}

export function controlPasses(block) {
  if (!decidingCovered(coverage(block))) return false;
  return Object.values(subsets(block)).every((pairs) => deciding.every((key) => {
    const result = row(pairs, key);
    return steady(result);
  }));
}

export function plantCalibration(block) {
  const chargeUs = 2000;
  if (!decidingCovered(coverage(block))) return { chargeUs, passes: false, reason: 'not covered' };
  const { all, unmarked } = subsets(block);
  function evaluate(pairs) {
    if (pairs.length < 34) return { n: pairs.length, passes: false };
    const medianBaseFrameUs = bounds(pairs.map((p) => p.base.frame)).median;
    if (!(medianBaseFrameUs > 0)) throw new Error('invalid measured A frame work');
    const sharePercent = 100 * chargeUs / medianBaseFrameUs;
    const intervalsOver = deciding.every((key) => row(pairs, key).decision === 'over');
    return { n: pairs.length, medianBaseFrameUs, sharePercent, intervalsOver, passes: sharePercent >= 6 && intervalsOver };
  }
  const full = evaluate(all);
  const filtered = evaluate(unmarked);
  return { chargeUs, all: full, unmarked: filtered, passes: full.passes && filtered.passes };
}

export function assessment(control, change) {
  const aa = coverage(control), ab = coverage(change);
  const c = subsets(control), b = subsets(change);
  const results = {};
  for (const key of rows) {
    const evaluate = (which) => {
      if (!aa[key].covered || !ab[key].covered) return { decision: 'not covered' };
      const baseline = row(c[which], key);
      if (!steady(baseline)) return { decision: unknown, control: baseline };
      return { ...row(b[which], key), control: baseline };
    };
    const all = evaluate('all'), unmarked = evaluate('unmarked');
    const decision = all.decision === unmarked.decision ? all.decision : unknown;
    results[key] = { all, unmarked, decision, counts: { control: aa[key], change: ab[key] } };
  }
  const different = rows.some((key) => results[key].all.decision !== results[key].unmarked.decision);
  const disputed = deciding.some((key) => !['pass', 'over'].includes(results[key].decision));
  const over = rows.some((key) => results[key].decision === 'over');
  const crossing = rows.some((key) => results[key].decision === unknown &&
    steady(results[key].all.control) && steady(results[key].unmarked.control));
  const decision = !controlPasses(control) || different || disputed || crossing ? unknown : over ? 'over' : 'pass';
  return { rows: results, decision, disagreement: different };
}
