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
    .flatMap((line) => line.slice(5).split(';')).map((row) => row.split(',').map(Number));
  if (frames.length !== result.sample.frames || frames.some((row) =>
    row.length !== 4 || row.some((n) => !Number.isSafeInteger(n) || n < 0))) throw new Error('incomplete frame records');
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

function record(log, title, fields) {
  const lines = log.split('\n').filter((l) => l.startsWith(title + ' '));
  if (lines.length !== 1) throw new Error('missing or duplicate ' + title);
  const result = {};
  for (const key of fields) {
    const m = new RegExp(' ' + key + '=([0-9]+)(?: |$)').exec(lines[0]);
    if (!m || !Number.isSafeInteger(+m[1])) throw new Error('invalid ' + key);
    result[key] = +m[1];
  }
  return result;
}

export function read(log, side) {
  if (/FATAL EXCEPTION/.test(log)) throw new Error('app crash');
  const failures = log.split('\n').filter((line) => line.startsWith('FAILED'));
  if (failures.length) {
    const short = /^FAILED (\d+) frames instead of 300, (\d+) lost$/.exec(failures[0]);
    if (failures.length === 1 && short && (+short[1] < 300 || +short[2] > 0)) throw new ShortLaunch(failures[0]);
    throw new Error('FAILED measurement');
  }
  if (!/^BENCH done$/m.test(log)) return undefined;
  const calls = record(log, 'CALLS', ['text', 'matrix', 'opacity']);
  const plant = record(log, 'PLANT', ['frames', 'cpuNs']);
  const sample = record(log, 'SAMPLE', ['frames', 'dropped', 'distance', 'step', 'cpuNs']);
  if (sample.dropped !== 0 || Math.abs(sample.frames - 300) > 3 || sample.step < 1 ||
      Math.abs(sample.distance - 300 * sample.step) > 2 * sample.step) throw new Error('invalid frame count or motion');
  if (side === 'plant' ? plant.frames !== 300 || plant.cpuNs < 600000000 : plant.frames !== 0 || plant.cpuNs !== 0) {
    throw new Error('wrong planted cost');
  }
  const result = { calls, plant, sample, ran: {} };
  for (const line of log.split('\n')) {
    const m = /^(BENCH|RAN) (.+) = ([0-9.E+-]+)$/.exec(line);
    if (!m) continue;
    const out = m[1] === 'RAN' ? result.ran : result;
    if (!rows.includes(m[2]) || Object.hasOwn(out, m[2]) || !Number.isFinite(+m[3])) throw new Error('bad row');
    out[m[2]] = +m[3];
  }
  for (const key of rows) {
    if (!(result[key] > 0 && result.ran[key] >= 0)) throw new Error('missing ' + key);
  }
  if (Math.abs(result.frame - result.bind - result.measure - result.draw) > 0.001 ||
      Math.abs(result['main thread'] - sample.cpuNs / 300000) > 0.001) throw new Error('work totals disagree');
  if (result.ran['sticky slanted'] !== 1 || result.ran['sticky ordinary'] !== 0) throw new Error('wrong sticky path');
  return result;
}
