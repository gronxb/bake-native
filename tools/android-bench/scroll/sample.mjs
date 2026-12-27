import { rows } from './compare.mjs';

export class MarkedRun extends Error {}
export class ShortLaunch extends Error {}

// machine.py records local time, three load averages and free MiB. Do not start another wait.
export function appendedReading(before, after) {
  if (!after.startsWith(before)) throw new MarkedRun('machine log changed');
  const line = after.slice(before.length);
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?: \d+(?:\.\d+)?){3} \d+\n$/.test(line) ||
      line.indexOf('\n') !== line.length - 1) throw new MarkedRun('missing or malformed fresh machine reading');
  return line;
}

export function checkBaseline(line) {
  const [, load, , , free] = appendedReading('', line).trimEnd().split(' ');
  if (!Number.isSafeInteger(+free) || +free <= 31000 || +load > 8) {
    throw new MarkedRun('high load or low disk after baseline');
  }
}

function checkStamps(stamps, { window, sample }) {
  if (stamps.length !== sample.frames || stamps.some((t, i) => !Number.isSafeInteger(t) ||
      t < window.from || t >= window.until || (i > 0 && t <= stamps[i - 1]))) throw new Error('invalid frame timestamps');
}

export function checkWork(log, result) {
  const frames = log.split('\n').filter((line) => line.startsWith('WORK '))
    .flatMap((line) => line.slice(5).split(';')).map((row) => {
      if (!/^\d+,\d+,\d+,\d+$/.test(row)) throw new Error('invalid frame cells');
      return row.split(',').map(Number);
    });
  if (frames.some((row) => row.some((n) => !Number.isSafeInteger(n)))) throw new Error('invalid frame cells');
  checkStamps(frames.map((row) => row[0]), result);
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
    if (line.includes('FATAL EXCEPTION')) throw new Error('app crash');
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

function record(log, title, fields, decode = fields) {
  const lines = log.split('\n').filter((l) => l.startsWith(title + ' '));
  if (lines.length !== 1) throw new Error('missing or duplicate ' + title);
  const values = lines[0].slice(title.length + 1).split(' ');
  if (values.length !== fields.length) throw new Error('wrong fields for ' + title);
  const result = {};
  for (const [i, key] of fields.entries()) {
    const m = /^(\w+)=(\d+)$/.exec(values[i]);
    if (!m || m[1] !== key) throw new Error('invalid ' + key);
    if (decode.includes(key)) {
      if (!Number.isSafeInteger(+m[2])) throw new Error('invalid ' + key);
      result[key] = +m[2];
    }
  }
  return result;
}

// Count attempts, not individual callbacks, for the 15% comparison. Include replacements.
export function dropReport(attempts, block) {
  const sides = {};
  for (const side of ['base', block]) {
    const own = attempts.filter((a) => a.side === side);
    const affected = own.filter((a) => a.outside > 0).length;
    const sum = (field) => own.reduce((n, a) => n + a[field], 0);
    sides[side] = { launches: own.length, affected, outside: sum('outside'), measured: sum('dropped'),
      missing: sum('missing'), over: affected * 100 > 15 * own.length };
  }
  return { sides, asymmetric: sides.base.over !== sides[block].over };
}

function checkDrops(log, window, sample) {
  let measured = 0, outside = 0;
  const seen = new Set();
  for (const line of log.split('\n')) {
    if (!line.startsWith('GAP')) continue;
    const gap = /^GAP previous=(-1|\d+) current=(\d+) count=(\d+)$/.exec(line);
    if (!gap) throw new Error('malformed drop');
    const [previous, current, count] = gap.slice(1).map(Number);
    if (![previous, current, count].every(Number.isSafeInteger) || !count || seen.has(current)) throw new Error('invalid drop');
    seen.add(current);
    if (previous < current && (current <= window.from || previous >= window.until)) outside += count;
    else measured += count;
  }
  if (measured !== sample.dropped || outside !== sample.outside) throw new Error('unreconciled drops');
}

function header(log, side) {
  const calls = record(log, 'CALLS', keys);
  const plant = record(log, 'PLANT', ['frames', 'cpuNs']);
  const window = record(log, 'WINDOW', ['from', 'until']);
  const sample = record(log, 'SAMPLE', ['frames', 'dropped', 'outside', 'distance', 'step', 'cpuNs']);
  checkDrops(log, window, sample);
  if (window.until <= window.from || !sample.cpuNs || !sample.step || sample.frames > 300 ||
      Math.abs(sample.distance - 300 * sample.step) > 2 * sample.step) throw new Error('invalid window or motion');
  if (side === 'plant' ? plant.frames !== 300 || plant.cpuNs < 600000000 : plant.frames !== 0 || plant.cpuNs !== 0) {
    throw new Error('wrong planted cost');
  }
  return { calls, plant, window, sample };
}

export function lossRecord(log) {
  // Only the count fields are numeric before coverage is frozen. Duration stays in the raw file.
  const { frames, dropped, outside } = record(log, 'SAMPLE',
    ['frames', 'dropped', 'outside', 'distance', 'step', 'cpuNs'], ['frames', 'dropped', 'outside']);
  if (frames > 300) throw new Error('excess frames');
  return { missing: 300 - frames, dropped, outside };
}

function checkPositions(log, probe) {
  const positions = log.split('\n').filter((line) => line.startsWith('POSITIONS '));
  if (positions.length !== 2) throw new Error('missing sticky positions');
  let step = probe ? null : record(log, 'SAMPLE',
    ['frames', 'dropped', 'outside', 'distance', 'step', 'cpuNs'], ['step']).step;
  for (const [i, key] of sticky.entries()) {
    const line = /^POSITIONS (sticky slanted|sticky ordinary) step=(\d+) y=(\d+(?:,\d+)*)$/.exec(positions[i]);
    if (!line || line[1] !== key) throw new Error('wrong sticky page');
    step ??= Number(line[2]);
    const values = line[3].split(',').map(Number);
    if (!Number.isSafeInteger(step) || step < 2 || Number(line[2]) !== step || values.length !== 250 ||
        values.some((actual, j) => actual !== (j % 2 ? Math.floor(step / 2) : step))) throw new Error('clamped sticky position');
  }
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
export function readCounters(log, side = 'base', probe = false) {
  if (probe) {
    const lines = log.split('\n');
    if (lines.length !== 9 || lines.at(-1) !== 'CHECK done' || lines.slice(0, -1).some((l) => !/^(CALLS|HITS|POSITIONS) /.test(l))) {
      throw new Error('counter probe must contain counts only');
    }
    log = [...lines.slice(0, -1), 'BENCH done'].join('\n');
  }
  if (/FATAL EXCEPTION/.test(log)) throw new Error('app crash');
  const failures = log.split('\n').filter((line) => line.startsWith('FAILED'));
  const done = log.split('\n').filter((line) => line === 'BENCH done');
  if (!failures.length && !done.length) return undefined;
  if (failures.length + done.length !== 1 || !log.endsWith(failures[0] ?? 'BENCH done')) throw new Error('ambiguous completion');
  for (const line of log.split('\n')) {
    if (!/^(?:CALLS|HITS (?:bind|draw|measure|sticky slanted|sticky ordinary)|BENCH|RAN|GAP|WINDOW|PLANT|SAMPLE|FAILED|WORK|STAMPS|POSITIONS) .+/.test(line)) {
      throw new Error('malformed extra record');
    }
    if (line.startsWith('HITS ') && !/^HITS (?:bind|draw|measure|sticky slanted|sticky ordinary) text=/.test(line)) {
      throw new Error('unknown phase');
    }
  }
  const short = failures.length && /^FAILED (\d+) frames instead of 300, (\d+) lost$/.exec(failures[0]);
  if (failures.length && (!short || (+short[1] >= 300 && +short[2] === 0))) throw new Error('FAILED measurement');
  const hits = counterRows(log, record(log, 'CALLS', keys));
  if (short) {
    const { window, sample } = header(log, side);
    const stamps = log.split('\n').filter((line) => line.startsWith('STAMPS')).flatMap((line) => {
      if (!/^STAMPS \d+(,\d+)*$/.test(line)) throw new Error('invalid failed frame stamps');
      return line.slice(7).split(',').map(Number);
    });
    checkStamps(stamps, { window, sample });
    if (sample.frames !== +short[1] || sample.dropped !== +short[2] || /^(BENCH|RAN|WORK|HITS sticky|POSITIONS)/m.test(log)) {
      throw new Error('invalid frame rejection');
    }
    throw new ShortLaunch(failures[0]);
  }
  if (/^STAMPS /m.test(log)) throw new Error('failure stamps on a successful launch');
  checkPositions(log, probe);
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
  if (result.sample.dropped !== 0 || result.sample.frames !== 300) throw new Error('invalid frame count');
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
