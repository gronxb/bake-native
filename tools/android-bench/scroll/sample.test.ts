import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureHistory, claim, evidenceLog, lookSequence, publish } from './evidence.mjs';
import { orphaned, parentsAlive } from './watchdog.mjs';
import { expect, test } from 'vitest';
import { missedMinima, rows } from './compare.mjs';
import { appendedReading, attemptLog, dropReport, lossRecord, read, readCounters, MarkedRun, ShortLaunch, assignMarks, recordShort, excess, checkWork, checkBaseline } from './sample.mjs';

test('parent death stops work even when cancellation cannot be written', () => {
  const absent = () => { throw new Error('gone'); };
  expect(parentsAlive(123, 456, 456, () => true)).toBe(true);
  expect(parentsAlive(123, 456, 456, absent)).toBe(false);
  expect(parentsAlive(123, 456, 1, () => true)).toBe(false);
  let stops = 0;
  orphaned(() => { throw new Error('disk full'); }, () => { stops++; });
  expect(stops).toBe(1);
});

test('baseline checks the latest machine reading after the wait and rejects missing data', () => {
  const ok = '12:00:00 8.0 7.5 6.8 38100\n';
  expect(() => checkBaseline(ok)).not.toThrow();
  expect(appendedReading(ok, ok + ok)).toBe(ok);
  for (const after of [ok, ok + 'old 1 2 3 38100\n', ok + ok.trim(), ok + ok + ok, 'other' + ok]) {
    expect(() => appendedReading(ok, after)).toThrow(MarkedRun);
  }
  expect(() => checkBaseline('12:01:00 8.01 7.5 6.8 38100\n')).toThrow(MarkedRun);
  expect(() => checkBaseline('12:01:00 1 2 3 31000\n')).toThrow(MarkedRun);
  expect(() => checkBaseline(ok + '12:01:00 8.01 7.5 6.8 38100\n')).toThrow(MarkedRun);
  expect(() => checkBaseline('12:01:00 1 2 3 31000')).toThrow(MarkedRun);
  expect(() => checkBaseline('')).toThrow(MarkedRun);
  expect(() => checkBaseline('12:01:00 NaN 1 1 38100')).toThrow(MarkedRun);
});

const log = [
  'CALLS text=900 matrix=300 opacity=600',
  'HITS bind text=300 matrix=300 opacity=0',
  'HITS measure text=300 matrix=0 opacity=0',
  'HITS draw text=300 matrix=0 opacity=600',
  'HITS sticky slanted text=0 matrix=10250 opacity=0',
  'HITS sticky ordinary text=0 matrix=0 opacity=0',
  ...['slanted', 'ordinary'].map((key) => `POSITIONS sticky ${key} step=32 y=${Array(125).fill('32,16').join(',')}`),
  'PLANT frames=0 cpuNs=0',
  'WINDOW from=0 until=300',
  'SAMPLE frames=300 dropped=0 outside=0 distance=9600 step=32 cpuNs=600000000',
  ...rows.flatMap((key: string) => [
    `BENCH ${key} = ${key === 'frame' ? 3000 : key === 'main thread' ? 2000 : 1000}`,
    `RAN ${key} = ${({ bind: 2, measure: 1, draw: 3, frame: 6, 'main thread': 6, 'sticky slanted': 1, 'sticky ordinary': 0 } as Record<string, number>)[key]}`,
  ]),
  'BENCH done',
].join('\n');

test('the preflight has only counters, positions and all required paths', () => {
  const probe = log.split('\n').filter((l) => /^(HITS|CALLS|POSITIONS) /.test(l)).join('\n') + '\nCHECK done';
  expect(missedMinima(readCounters(probe, 'plant', true))).toEqual([]);
  expect(missedMinima(readCounters(probe.replace('bind text=300 matrix=300', 'bind text=300 matrix=149'), 'base', true)))
    .toContain('bind');
  expect(() => readCounters(log, 'base', true)).toThrow();
  expect(() => readCounters('BENCH frame = 1\n' + probe, 'base', true)).toThrow();
});

test('a positive but clamped sticky position fails on either page', () => {
  for (const name of ['ordinary', 'slanted']) {
    const prefix = `POSITIONS sticky ${name} step=32 y=`;
    expect(() => readCounters(log.replace(prefix + '32,16', prefix + '16,16'))).toThrow('clamped');
    expect(() => readCounters(log.replace(prefix + '32,16', prefix + '32,32'))).toThrow('clamped');
  }
});

test('loss accounting validates syntax but does not decode the CPU time before coverage', () => {
  const large = log.replace('cpuNs=600000000', 'cpuNs=9007199254740993');
  expect(lossRecord(large)).toEqual({ missing: 0, dropped: 0, outside: 0 });
  expect(() => lossRecord(log.replace('cpuNs=600000000', 'cpuNs=bad'))).toThrow('cpuNs');
  expect(() => read(large, 'base')).toThrow('cpuNs');
});

test('only drops bracketed outside the sample can accompany a full launch', () => {
  const outside = log.replace('SAMPLE', 'GAP previous=-1 current=0 count=2\nGAP previous=300 current=302 count=1\nSAMPLE')
    .replace('outside=0', 'outside=3');
  expect(read(outside, 'base').sample.outside).toBe(3);
  expect(() => read(outside.replace('current=0', 'current=2'), 'base')).toThrow();
  expect(() => read(outside.replace('previous=300', 'previous=299'), 'base')).toThrow();
  expect(() => read(outside.replace('outside=3', 'outside=2'), 'base')).toThrow();
});

test('more than 15 percent affected on exactly one side closes the block', () => {
  const launches = (side: string, n: number) => Array.from({ length: 40 }, (_, i) =>
    ({ side, outside: i < n ? 3 : 0, dropped: 0, missing: 0 }));
  const report = (a: number, b: number) => dropReport([...launches('base', a), ...launches('plant', b)], 'plant');
  expect(report(6, 0).asymmetric).toBe(false);
  expect(report(7, 6).asymmetric).toBe(true);
  expect(report(6, 7).asymmetric).toBe(true);
  expect(report(7, 7).asymmetric).toBe(false);
  expect(report(7, 7).sides.base).toMatchObject({ launches: 40, affected: 7, outside: 21 });
});

test('counter pass ignores durations and validates separate paths before analysis', () => {
  const hits = readCounters(log.replace(/^BENCH frame = .*$/m, 'BENCH frame = invalid'));
  expect(hits.frame).toEqual([900, 300, 600]);
  expect(hits.bind).toEqual([300, 300, 0]);
  expect(() => readCounters(log.replace('HITS draw', 'HITS missing'))).toThrow();
  expect(() => readCounters(log.replace('text=900', 'text=899'))).toThrow();
  expect(() => readCounters(log.replace('text=0 matrix=10250', 'text=1 matrix=10249'))).toThrow();
});

test('a stale completion cannot be reused under a new attempt or package', () => {
  const stale = 'old pkg BEGIN\nold pkg BENCH done\nold pkg FAILED stale';
  expect(attemptLog(stale, 'new', 'pkg')).toBe('');
  expect(attemptLog(stale + '\nnew pkg BEGIN\nnew pkg SAMPLE', 'new', 'pkg')).toBe('SAMPLE');
  expect(() => attemptLog('new other BEGIN', 'new', 'pkg')).toThrow();
  expect(() => attemptLog('new pkg BEGIN\nnew pkg BEGIN', 'new', 'pkg')).toThrow();
  expect(() => attemptLog('new pkg BENCH done', 'new', 'pkg')).toThrow();
});

test('a short launch is distinct from a crash, a missing row or too many frames', () => {
  expect(read(log, 'base').frame).toBe(3000);
  expect(read(log.slice(0, -1), 'base')).toBeUndefined();
  const failed = (count: number, lost = 0) => {
    const header = log.split('\n').filter((l) => /^(CALLS |HITS (bind|measure|draw) |PLANT |WINDOW |SAMPLE )/.test(l))
      .join('\n').replace('SAMPLE frames=300 dropped=0', `SAMPLE frames=${count} dropped=${lost}`);
    const stamps = Array.from({ length: count }, (_, i) => i).join(',');
    const gap = lost ? `GAP previous=299 current=301 count=${lost}\n` : '';
    return `${header}\n${gap}STAMPS ${stamps}\nFAILED ${count} frames instead of 300, ${lost} lost`;
  };
  const short = failed(296);
  expect(() => read(short.replace('cpuNs=600000000', 'cpuNs=9007199254740993'), 'base')).toThrow('cpuNs');
  expect(() => read(short, 'base')).toThrow(ShortLaunch);
  expect(() => read(failed(299), 'base')).toThrow(ShortLaunch);
  expect(() => read(failed(300, 1), 'base')).toThrow(ShortLaunch);
  for (const invalid of [
    failed(300), failed(301), 'FAILED 299 frames instead of 300, 0 lost', short.replace('0,1,2,', '0,1,1,'),
    'FAILED 296 frames instead of 300, 0 lost', short.replaceAll('296', '299'), short.replace('296', '295'),
    short.replace('distance=9600', 'distance=200'), short + '\nBENCH done', short.replace('text=900', 'text=900 text=900'),
  ]) {
    expect(() => read(invalid, 'base')).toThrow();
    expect(() => read(invalid, 'base')).not.toThrow(ShortLaunch);
  }
  expect(() => read(short + '\nFATAL EXCEPTION: main', 'base')).not.toThrow(ShortLaunch);
  expect(() => read(short + '\nFATAL EXCEPTION: main', 'base')).toThrow();
  expect(() => read('FAILED 304 frames instead of 300, 0 lost', 'head')).toThrow('FAILED');
  expect(() => read(log.replace('RAN frame', 'RAN other'), 'base')).toThrow();
  expect(() => read(log.replace('RAN frame = 6', 'RAN frame = 5'), 'base')).toThrow();
  expect(() => read(log.replace('RAN main thread = 6', 'RAN main thread = 2'), 'base')).toThrow();
  expect(() => read(log.replace('BENCH done', 'BENCH bad\nBENCH done'), 'base')).toThrow();
  expect(() => read(log.replace('distance=9600', 'distance=200'), 'base')).toThrow();
});

test('the planted build must execute exactly 300 charges, each at least two milliseconds', () => {
  expect(() => read(log, 'plant')).toThrow();
  const charged = log.replace('PLANT frames=0 cpuNs=0', 'PLANT frames=300 cpuNs=600000000');
  expect(read(charged, 'plant').plant.cpuNs).toBe(600000000);
  expect(() => read(charged, 'control')).toThrow();
  expect(() => read(charged.replace('PLANT frames=300', 'PLANT frames=299'), 'plant')).toThrow();
});

test('the ninth short launch stops, and calibration never gets a replacement', () => {
  const short: object[] = [];
  for (let i = 1; i <= 8; i++) recordShort(short, 'control', i, 'base');
  expect(() => recordShort(short, 'head', 1, 'head')).toThrow(MarkedRun);
  expect(() => recordShort([], 'plant', 1, 'base')).toThrow(MarkedRun);
});

test('four excess shorts invalidate the paired comparison, not a three-launch imbalance', () => {
  const head = Array.from({ length: 4 }, () => ({ block: 'head', side: 'head' }));
  expect(excess([...head, { block: 'control', side: 'base' }])).toBe(true);
  expect(excess([...head, { block: 'head', side: 'base' }])).toBe(false);
});

test('the recorded frame work must reproduce all three reported averages', () => {
  const sample = read(log, 'base');
  const raw = Array.from({ length: 300 }, (_, i) => `WORK ${i},1000000,1000000,1000000`).join('\n');
  expect(() => checkWork(raw, sample)).not.toThrow();
  expect(() => checkWork(raw.replace('1000000', '0'), sample)).toThrow();
  expect(() => checkWork(raw.replace('WORK 1,', 'WORK 0,'), sample)).toThrow();
  expect(() => checkWork(raw.replace('WORK 299,', 'WORK 300,'), sample)).toThrow();
  expect(() => checkWork(raw.replace('WORK 0,', 'WORK ,'), sample)).toThrow();
  expect(() => checkWork('', sample)).toThrow();
});

test('the installed process check must return the complete block without a closing reason', () => {
  const pairs = Array.from({ length: 40 }, (_, i) => ({ index: i + 1 }));
  const marks = { looks: 40, load: false, unknown: false, closed: null, pairs: [1, 40] };
  expect(assignMarks(pairs, marks).filter((p: { marked: boolean }) => p.marked)).toHaveLength(2);
  for (const change of [{ looks: 39 }, { unknown: true }, { load: true }, { closed: 'void' }, { pairs: [0] },
    { pairs: [1, 1] }, { pairs: [1, 2, 3, 4, 5, 6, 7] }]) {
    expect(() => assignMarks(pairs, { ...marks, ...change })).toThrow(MarkedRun);
  }
});

test('a failed end look is recorded once even after the sampler advanced', () => {
  const calls: string[] = [];
  const errors: object[] = [];
  const looks = lookSequence((phase: string) => {
    calls.push(phase);
    if (phase === 'end') throw new Error('after state write');
    return 'ok';
  }, () => {}, (error: object) => errors.push(error));
  expect(() => {
    try {
      looks.baseline();
      looks.begin(1);
      looks.midpoint();
      looks.end();
    } finally {
      looks.finish();
    }
  }).toThrow('after state write');
  expect(calls).toEqual(['baseline', 'midpoint', 'end']);
  expect(errors).toEqual([{ phase: 'end', index: 1, step: 'sampler', exit: null }]);
});

test('an interrupted baseline summary still gets a final look', () => {
  const calls: string[] = [];
  const looks = lookSequence((phase: string) => {
    calls.push(phase);
    return phase;
  }, (text: string) => {
    if (text === 'baseline') throw new Error('summary write');
  }, () => {});
  expect(() => {
    try { looks.baseline(); } finally { looks.finish(); }
  }).toThrow('summary write');
  expect(calls).toEqual(['baseline', 'interrupted']);
});

test('a failed initial sampler gets a closing look only if it created baseline state', () => {
  for (const changed of [false, true]) {
    const calls: string[] = [];
    const looks = lookSequence((phase: string) => {
      calls.push(phase);
      if (phase === 'baseline') throw new Error('baseline interrupted');
      return 'ok';
    }, () => {}, () => {}, () => changed);
    expect(() => looks.baseline()).toThrow('baseline interrupted');
    looks.finish();
    expect(calls).toEqual(changed ? ['baseline', 'interrupted'] : ['baseline']);
  }
});

function fixture(check: (ledger: string, folder: string, seal: string, session: string) => void) {
  const root = mkdtempSync(join(tmpdir(), 'scroll-evidence-'));
  const folder = join(root, 'first');
  mkdirSync(folder);
  try {
    check(join(root, 'ledger'), folder, 'b'.repeat(64), 'only-this-run');
  } finally {
    // Only this fixture's own private scratch files, outside the repository.
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' });
    for (const file of files) expect(file.startsWith('..')).toBe(false);
    rmSync(root, { recursive: true });
  }
}

test('a shorter capture and a subsequent empty one cannot erase the original prefix', () => {
  fixture((_, folder) => {
    const record = captureHistory(folder);
    record('start');
    record('start\nmore');
    expect(() => record('more')).toThrow('truncated');
    expect(() => record('')).toThrow('truncated');
    expect(readFileSync(join(folder, 'partial.log'), 'utf8')).toBe('start\nmore');
    expect(readFileSync(join(folder, 'conflict-1.log'), 'utf8')).toBe('more');
    expect(readFileSync(join(folder, 'conflict-2.log'), 'utf8')).toBe('');
  });
});

test('a used seal cannot start in a fresh folder, and a killed job blocks even a different seal', () => {
  fixture((ledger, folder, seal, session) => {
    const other = join(folder, '..', 'other');
    mkdirSync(other);
    claim(ledger, folder, seal, session);
    expect(() => claim(ledger, other, 'c'.repeat(64), 'other')).toThrow();
    unlinkSync(join(ledger, 'recovery-required'));
    expect(() => claim(ledger, other, seal, 'other')).toThrow('consumed');
    expect(existsSync(join(ledger, 'recovery-required'))).toBe(false);
  });
});

test('deleting or changing an accepted or rejected log before inventory fails closed', () => {
  fixture((_, folder) => {
    const evidence = evidenceLog(folder);
    for (const name of ['1-base-1', '1-base-2', '1-control-1']) {
      const dir = join(folder, 'control', name);
      mkdirSync(dir, { recursive: true });
      const path = join(dir, 'complete.log');
      const original = name === '1-base-1' ? 'FAILED short' : 'BENCH done';
      const hash = evidence.pin(path, original);
      writeFileSync(path, original);
      expect(evidence.inventory()[join('control', name, 'complete.log')]).toBe(hash);
      writeFileSync(path, 'changed before hashing');
      expect(() => evidence.inventory()).toThrow('original evidence');
      unlinkSync(path);
      expect(() => evidence.inventory()).toThrow('original evidence');
      writeFileSync(path, original);
    }
  });
});

test('only an atomic rename after cleanup, receipt and verified raw hashes makes result.json visible', () => {
  fixture((ledger, folder, seal, session) => {
    const evidence = join(folder, 'observations');
    mkdirSync(evidence);
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    const pending = JSON.stringify({ report: { decision: 'pass' } });
    const hashes = JSON.stringify({ 'raw.log': digest('complete'), 'result.json': digest(pending) });
    const missing = () => {
      expect(() => publish(ledger, folder, seal, session)).toThrow();
      expect(existsSync(join(evidence, 'result.json'))).toBe(false);
    };
    claim(ledger, folder, seal, session);
    writeFileSync(join(ledger, seal + '.started'), session);
    writeFileSync(join(folder, 'session'), session);
    writeFileSync(join(evidence, 'result.pending'), pending);
    missing();
    writeFileSync(join(folder, 'released.json'), JSON.stringify({ seal, hashes: digest(hashes), code: 0 }));
    missing();
    writeFileSync(join(evidence, 'hashes.json'), hashes);
    writeFileSync(join(evidence, 'raw.log'), 'complete');
    missing();
    unlinkSync(join(ledger, 'recovery-required'));
    writeFileSync(join(evidence, 'raw.log'), 'changed');
    missing();
    writeFileSync(join(evidence, 'raw.log'), 'complete');
    writeFileSync(join(folder, 'CANCEL'), '');
    missing();
    unlinkSync(join(folder, 'CANCEL'));
    publish(ledger, folder, seal, session);
    expect(existsSync(join(evidence, 'result.json'))).toBe(true);
    expect(existsSync(join(evidence, 'result.pending'))).toBe(false);
  });
});

test('the supervised verifier cannot make the final marker before the supervisor returns', () => {
  fixture((ledger, folder, seal, session) => {
    const evidence = join(folder, 'observations');
    mkdirSync(evidence);
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    const pending = JSON.stringify({ report: { decision: 'over' } });
    const hashes = JSON.stringify({ 'result.json': digest(pending) });
    claim(ledger, folder, seal, session);
    writeFileSync(join(ledger, seal + '.started'), session);
    writeFileSync(join(folder, 'session'), session);
    writeFileSync(join(folder, 'released.json'), JSON.stringify({ seal, hashes: digest(hashes), code: 1 }));
    writeFileSync(join(evidence, 'result.pending'), pending);
    writeFileSync(join(evidence, 'hashes.json'), hashes);
    publish(ledger, folder, seal, session, true);
    expect(existsSync(join(evidence, 'result.verified'))).toBe(true);
    expect(existsSync(join(evidence, 'result.json'))).toBe(false);
    expect(existsSync(join(ledger, 'recovery-required'))).toBe(true);
  });
});

test('malformed extra records and repeated fields cannot enter a sample', () => {
  for (const line of ['BENCH missing', 'RAN main thread = 6', 'other 1', 'WORK', 'HITS fake text=0 matrix=0 opacity=0',
    'CALLS text=900 matrix=300 opacity=600', 'STAMPS 0,1', 'GAP invalid']) {
    expect(() => read(log.replace('BENCH done', line + '\nBENCH done'), 'base')).toThrow();
  }
  expect(() => read(log.replace('outside=0', 'outside=0 outside=0'), 'base')).toThrow();
});
