import { rows } from './compare.mjs';

export class MarkedRun extends Error {}
export class ShortLaunch extends Error {}

// machine.py records local time, three load averages and free MiB. Do not start another wait.
export function checkBaseline(log) {
  const fields = log.trimEnd().split('\n').at(-1).trim().split(/\s+/);
  const [load, five, fifteen, free] = fields.slice(1).map(Number);
  if (fields.length !== 5 || ![load, five, fifteen].every((x) => Number.isFinite(x) && x >= 0) ||
      !Number.isSafeInteger(free) || free <= 31000 || load > 8) {
    throw new MarkedRun('missing machine reading, high load or low disk after baseline');
  }
}

export function checkWork(log, result) {
  const frames = log.split('\n').filter((line) => line.startsWith('WORK '))
    .flatMap((line) => line.slice(5).split(';')).map((row) => {
      if (!/^\d+,\d+,\d+,\d+$/.test(row)) throw new Error('invalid frame cells');
      return row.split(',').map(Number);
    });
  if (frames.length !== result.sample.frames || frames.some((row, i) =>
    row.some((n) => !Number.isSafeInteger(n)) || row[0] < result.window.from ||
    row[0] >= result.window.until || (i > 0 && row[0] <= frames[i - 1][0]))) throw new Error('invalid frame timestamps');
  for (const [i, key] of ['bind', 'measure', 'draw'].entries()) {
    const mean = frames.reduce((s, row) => s + row[i + 1], 0) / 1000 / frames.length;
    if (Math.abs(mean - result[key]) > 0.001) throw new Error('frame record mismatch');
  }
}

export function assignMarks(pairs, marks) {
  const ids = marks.pairs;
  if (marks.looks !== 40 || pairs.length !== 40 || marks.load !== false || marks.unknown !== false ||
      marks.closed !== null || !Array.isArray(ids) || ids.length > 6 || new Set(ids).size !== ids.length ||
      ids.some((i) => !Number.isInteger(i) || i < 1 || i > 40)) {
    throw new MarkedRun('incomplete, invalid or closed machine observations');
  }
  return pairs.map((p) => ({ ...p, marked: ids.includes(p.index) }));
}

export function recordShort(short, block, index, side) {
  short.push({ block, index, side });
  if (block === 'plant' || short.length > 8) throw new MarkedRun('short launch outside the allowance');
}

export function excess(short) {
  const count = (side) => short.filter((s) => s.block === 'head' && s.side === side).length;
  return count('head') - count('base') >= 4;
}

// The package and fresh nonce arrive on every line. A reused PID alone identifies nothing.
export function attemptLog(raw, token, pkg) {
  const prefix = token + ' ' + pkg + ' ';
  const lines = [];
  for (const line of raw.split('\n')) {
    if (line.includes('FATAL EXCEPTION') && lines.length) throw new Error('app crash');
    if (!line.startsWith(token + ' ')) continue;
    if (!line.startsWith(prefix)) throw new Error('wrong package for launch token');
    lines.push(line.slice(prefix.length));
  }
  if (lines.length && (lines[0] !== 'BEGIN' || lines.lastIndexOf('BEGIN') !== 0)) throw new Error('ambiguous launch');
  return lines.slice(1).join('\n');
}

const keys = ['text', 'matrix', 'opacity'];
const phases = ['bind', 'measure', 'draw'];
const sticky = ['sticky slanted', 'sticky ordinary'];

function record(log, title, fields) {
  const lines = log.split('\n').filter((l) => l.startsWith(title + ' '));
  if (lines.length !== 1) throw new Error('missing or duplicate ' + title);
  const values = lines[0].slice(title.length + 1).split(' ');
  if (values.length !== fields.length) throw new Error('wrong fields for ' + title);
  const result = {};
  for (const [i, key] of fields.entries()) {
    const m = /^(\w+)=(\d+)$/.exec(values[i]);
    if (!m || m[1] !== key || !Number.isSafeInteger(+m[2])) throw new Error('invalid ' + key);
    result[key] = +m[2];
  }
  return result;
}

function header(log, side) {
  const calls = record(log, 'CALLS', keys);
  const plant = record(log, 'PLANT', ['frames', 'cpuNs']);
  const window = record(log, 'WINDOW', ['from', 'until']);
  const sample = record(log, 'SAMPLE', ['frames', 'dropped', 'distance', 'step', 'cpuNs']);
  if (window.until <= window.from || !sample.cpuNs || !sample.step ||
      Math.abs(sample.distance - 300 * sample.step) > 2 * sample.step) throw new Error('invalid window or motion');
  if (side === 'plant' ? plant.frames !== 300 || plant.cpuNs < 600000000 : plant.frames !== 0 || plant.cpuNs !== 0) {
    throw new Error('wrong planted cost');
  }
  return { calls, plant, window, sample };
}

function counterRows(log, calls) {
  const hits = {};
  for (const key of phases) hits[key] = Object.values(record(log, 'HITS ' + key, keys));
  hits.frame = keys.map((_, i) => phases.reduce((sum, key) => sum + hits[key][i], 0));
  hits['main thread'] = Object.values(calls);
  if (hits.frame.some((n, i) => n > hits['main thread'][i])) throw new Error('phase counters exceed total');
  return hits;
}

/** Validate an entire failed attempt before charging any replacement. No partial log qualifies. */
export function readCounters(log, side = 'base') {
  if (/FATAL EXCEPTION/.test(log)) throw new Error('app crash');
  const failures = log.split('\n').filter((line) => line.startsWith('FAILED'));
  const done = log.split('\n').filter((line) => line === 'BENCH done');
  if (!failures.length && !done.length) return undefined;
  if (failures.length + done.length !== 1 || !log.endsWith(failures[0] ?? 'BENCH done')) throw new Error('ambiguous completion');
  const short = failures.length && /^FAILED (\d+) frames instead of 300, (\d+) lost$/.exec(failures[0]);
  if (failures.length && (!short || (+short[1] >= 297 && +short[2] === 0))) throw new Error('FAILED measurement');
  const hits = counterRows(log, record(log, 'CALLS', keys));
  if (short) {
    const { sample } = header(log, side);
    if (sample.frames !== +short[1] || sample.dropped !== +short[2] || /^(BENCH|RAN|WORK|HITS sticky)/m.test(log)) {
      throw new Error('invalid frame rejection');
    }
    throw new ShortLaunch(failures[0]);
  }
  for (const [i, key] of sticky.entries()) {
    const values = Object.values(record(log, 'HITS ' + key, keys));
    if (values[0] || values[2] || values[1] !== (i === 0 ? 10250 : 0)) throw new Error('wrong sticky path');
    hits[key] = values;
  }
  return hits;
}

export function read(log, side) {
  const hits = readCounters(log, side);
  if (!hits) return undefined;
  const result = { ...header(log, side), hits, ran: {} };
  if (result.sample.dropped !== 0 || Math.abs(result.sample.frames - 300) > 3) throw new Error('invalid frame count');
  for (const line of log.split('\n')) {
    if (line === 'BENCH done' || !/^(BENCH|RAN)/.test(line)) continue;
    const m = /^(BENCH|RAN) (.+) = (\d+(?:\.\d+)?(?:E[+-]?\d+)?)$/.exec(line);
    if (!m) throw new Error('malformed timing or counter');
    const out = m[1] === 'RAN' ? result.ran : result;
    if (!rows.includes(m[2]) || Object.hasOwn(out, m[2]) || !Number.isFinite(+m[3])) throw new Error('bad row');
    out[m[2]] = +m[3];
  }
  for (const key of rows) {
    if (!(result[key] > 0 && result.ran[key] >= 0)) throw new Error('missing ' + key);
    const expected = hits[key].reduce((sum, n) => sum + n, 0) / (sticky.includes(key) ? 10250 : 300);
    if (Math.abs(result.ran[key] - expected) > 1e-9) throw new Error('counter mismatch: ' + key);
  }
  if (Math.abs(result.frame - result.bind - result.measure - result.draw) > 0.001 ||
      Math.abs(result['main thread'] - result.sample.cpuNs / 300000) > 0.001) throw new Error('work totals disagree');
  return result;
}
