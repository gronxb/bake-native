// One plan per campaign. Run numbers are 1-based. Never infer the plan from observed results.
// init LOG RUNS [--order=AB,BA] [--zero=row1,row2] ROW... ; run LOG base|head NUMBER COMMAND ARG... ; compare LOG
// The default parser reads TSV: row, median, p95, bytes and then the work of one operation, calls and nodes.
// Use "json" in place of "run" for a command that prints { row: { value, calls, nodes } }.
// Work is what reached the engine: a side that lost the value is fast because it did nothing. A row gets
// a verdict only when every run of both sides reports the same work. A row that reports none gets no verdict.
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function check(ok, message) {
  if (!ok) throw new Error(message);
}
function finite(value, label) {
  check(Number.isFinite(value), label + ' must be finite');
  return value;
}
function validatePlan({ runs, rows, zero = [], order }) {
  check(Number.isSafeInteger(runs) && runs > 0, 'invalid run count');
  check(
    Array.isArray(rows) &&
      rows.length &&
      rows.every((r) => typeof r === 'string' && r.trim()) &&
      new Set(rows).size === rows.length,
    'invalid expected rows',
  );
  check(Array.isArray(zero) && zero.every((r) => rows.includes(r)), 'invalid zero policy');
  if (order !== undefined)
    check(
      Array.isArray(order) && order.length > 0 && order.every((o) => o === 'AB' || o === 'BA'),
      'invalid pair order',
    );
}

export function runChecked(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  if (result.error) throw result.error;
  check(result.status === 0, command + ' exited with status ' + (result.signal ?? result.status));
  return result.stdout;
}
function readTsv(output) {
  const values = Object.create(null);
  const work = Object.create(null);
  for (const line of output.trimEnd().split(/\r?\n/)) {
    const [row, ...fields] = line.split('\t');
    check(
      row && (fields.length === 3 || fields.length === 5) && !Object.hasOwn(values, row),
      'invalid or duplicate row ' + row,
    );
    for (const field of fields) {
      check(/^\d+(\.\d+)?$/.test(field), 'invalid value for ' + row);
      finite(Number(field), row);
    }
    values[row] = Number(fields[0]);
    if (fields.length === 5) work[row] = { calls: Number(fields[3]), nodes: Number(fields[4]) };
  }
  return { values, work };
}
export const parseRows = (output) => readTsv(output).values;
export const parseWork = (output) => readTsv(output).work;
export function parseJson(output) {
  const values = {};
  const work = {};
  for (const [row, entry] of Object.entries(JSON.parse(output))) {
    if (typeof entry !== 'object' || entry === null) {
      values[row] = entry;
      continue;
    }
    const { value, calls, nodes } = entry;
    values[row] = value;
    work[row] = checkWork({ calls, nodes }, row);
  }
  return { values, work };
}
function checkWork(work, label) {
  for (const unit of ['calls', 'nodes'])
    check(finite(work[unit], label + ' ' + unit) >= 0, 'negative ' + label + ' ' + unit);
  return work;
}

function checkOrder(plan, index, side, run) {
  if (!plan.order) return;
  const i = Math.floor(index / 2);
  const arm = plan.order[i % plan.order.length][index % 2];
  check(
    run === i + 1 && side === (arm === 'A' ? 'base' : 'head'),
    'wrong order: expected ' + arm + ' for run ' + (i + 1),
  );
}
function collect(plan, samples) {
  validatePlan(plan);
  const index = new Map();
  for (const { run, side, values, work } of samples) {
    const key = side + ' ' + run;
    check(
      (side === 'base' || side === 'head') && Number.isSafeInteger(run) && run >= 1 && run <= plan.runs,
      'unexpected run ' + key,
    );
    check(!index.has(key), 'duplicate run ' + key);
    checkOrder(plan, index.size, side, run);
    for (const row of plan.rows) {
      check(values && Object.hasOwn(values, row), 'missing ' + key + ' ' + row);
      finite(values[row], key + ' ' + row);
      check(values[row] >= 0, 'negative ' + key + ' ' + row);
      check(values[row] !== 0 || plan.zero?.includes(row), 'zero ' + key + ' ' + row);
    }
    check(Object.keys(values).length === plan.rows.length, 'unexpected rows in ' + key);
    for (const row of Object.keys(work ?? {})) {
      check(plan.rows.includes(row), 'unexpected work in ' + key + ' ' + row);
      checkWork(work[row], key + ' ' + row);
    }
    index.set(key, { values, work });
  }
  return index;
}
export function pair(plan, samples) {
  const index = collect(plan, samples);
  const result = Object.fromEntries(plan.rows.map((row) => [row, []]));
  for (let i = 1; i <= plan.runs; i++) {
    const base = index.get('base ' + i),
      head = index.get('head ' + i);
    check(base && head, 'missing ' + (base ? 'head' : 'base') + ' run ' + i);
    for (const row of plan.rows) result[row].push([base.values[row], head.values[row]]);
  }
  return result;
}

/** For each row: did every run of both sides do the same work? If not, the reason. */
export function sameWork(plan, samples) {
  const index = collect(plan, samples);
  const describe = (side, row) => {
    const seen = new Set();
    for (const [key, { work }] of index)
      if (key.startsWith(side + ' '))
        seen.add(work?.[row] ? work[row].calls + ' calls, ' + work[row].nodes + ' nodes' : 'work not reported');
    return [...seen].join(' or ');
  };
  return Object.fromEntries(
    plan.rows.map((row) => {
      const base = describe('base', row),
        head = describe('head', row);
      const same = base === head && !/ or |not reported/.test(base) && base !== '';
      return [row, same ? { same } : { same, reason: 'base ' + base + '; head ' + head }];
    }),
  );
}

// Exact sign-test interval. Choose the largest k with P(Binomial(n, 1/2) < k) <= .025.
// At 30 pairs the endpoints are the 10th and 21st order statistics.
export function summary(pairs) {
  const n = pairs.length;
  check(n >= 6 && n <= 1022, '95% interval requires 6 to 1022 pairs');
  let term = 0.5 ** n,
    below = 0,
    k = 0;
  while (below + term <= 0.025) {
    below += term;
    term *= (n - k) / (k + 1);
    k++;
  }
  const zeroBase = pairs.some(([a]) => a === 0);
  const sorted = (xs) => xs.sort((a, b) => a - b);
  const median = (xs) => {
    const i = Math.floor(n / 2);
    return n % 2 ? xs[i] : xs[i - 1] / 2 + xs[i] / 2;
  };
  const changes = sorted(
    pairs.map(([a, b]) => {
      finite(a, 'base');
      finite(b, 'head');
      return finite(zeroBase ? b - a : (b / a - 1) * 100, 'difference');
    }),
  );
  return {
    pairs: n,
    base: median(sorted(pairs.map((p) => p[0]))),
    head: median(sorted(pairs.map((p) => p[1]))),
    zeroBase,
    unit: zeroBase ? 'absolute' : '%',
    change: median(changes),
    low: changes[k - 1],
    high: changes[n - k],
  };
}

function main([action, file, ...args]) {
  if (action === 'init') {
    const [runs, ...options] = args;
    const plan = { runs: Number(runs), rows: [], order: ['AB', 'BA'], zero: [] };
    for (const option of options) {
      if (option.startsWith('--order=')) plan.order = option.slice(8).split(',');
      else if (option.startsWith('--zero=')) plan.zero = option.slice(7).split(',');
      else plan.rows.push(option);
    }
    validatePlan(plan);
    writeFileSync(file, JSON.stringify(plan) + '\n', { flag: 'wx' });
    return;
  }
  const [plan, ...samples] = readFileSync(file, 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  if (action === 'run' || action === 'json') {
    const [side, number, command, ...argv] = args;
    const index = collect(plan, samples);
    check(index.size < 2 * plan.runs, 'plan already complete');
    checkOrder(plan, index.size, side, Number(number));
    const output = runChecked(command, argv);
    const sample = { side, run: Number(number), ...(action === 'json' ? parseJson(output) : readTsv(output)) };
    collect(plan, [...samples, sample]);
    appendFileSync(file, JSON.stringify(sample) + '\n');
    return;
  }
  check(action === 'compare' && !args.length, 'expected init, run, json or compare');
  const index = collect(plan, samples);
  let valid = 0;
  for (let i = 1; i <= plan.runs; i++) if (index.has('base ' + i) && index.has('head ' + i)) valid++;
  console.log('planned=' + plan.runs + ' valid=' + valid + ' dropped=' + (plan.runs - valid));
  const rows = pair(plan, samples);
  const work = sameWork(plan, samples);
  const report = plan.rows.map((row) => {
    const r = summary(rows[row]);
    if (!work[row].same) return [row, r.pairs, r.base, r.head, 'not comparable: ' + work[row].reason].join('\t');
    return [row, r.pairs, r.base, r.head, r.change, r.low, r.high, r.zeroBase ? 'zero base (absolute)' : r.unit].join(
      '\t',
    );
  });
  console.log(['row\tpairs\tbase\thead\tmedian difference\tlow95\thigh95\tunit', ...report].join('\n'));
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
