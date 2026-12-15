import { describe, expect, it } from 'vitest';
import { type Job, type Outcome, type Spawner, captured, runPool, tail } from './run.ts';

const job = (id: string): Job => ({ id, command: 'build', args: [id] });
const jobs = (count: number) => Array.from({ length: count }, (_, i) => job(`j${i}`));

/** A spawner whose children finish when the test says so. */
function manual() {
  const open = new Map<string, (outcome: Outcome) => void>();
  const started: string[] = [];
  let peak = 0;
  const spawner: Spawner = (j) =>
    new Promise((done) => {
      started.push(j.id);
      open.set(j.id, done);
      peak = Math.max(peak, open.size);
    });
  const finish = (id: string, outcome: Outcome = { code: 0, output: '' }) => {
    open.get(id)!(outcome);
    open.delete(id);
  };
  return { spawner, started, finish, running: () => [...open.keys()], peak: () => peak };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe('runPool', () => {
  it('runs at most `concurrency` jobs at a time and starts the next as one ends', async () => {
    const m = manual();
    const pool = runPool(jobs(5), { concurrency: 2, spawner: m.spawner });
    await settled();
    expect(m.running()).toEqual(['j0', 'j1']);
    m.finish('j1');
    await settled();
    expect(m.running()).toEqual(['j0', 'j2']);
    m.finish('j0');
    m.finish('j2');
    await settled();
    expect(m.running()).toEqual(['j3', 'j4']);
    m.finish('j3');
    m.finish('j4');
    expect((await pool).map((r) => r.job.id)).toEqual(['j0', 'j1', 'j2', 'j3', 'j4']);
    expect(m.peak()).toBe(2);
  });

  it('returns results in the jobs’ order, whatever order they end in', async () => {
    const m = manual();
    const pool = runPool(jobs(3), { concurrency: 3, spawner: m.spawner });
    await settled();
    m.finish('j2', { code: 0, output: 'two' });
    m.finish('j0', { code: 0, output: 'zero' });
    m.finish('j1', { code: 0, output: 'one' });
    expect((await pool).map((r) => r.output)).toEqual(['zero', 'one', 'two']);
  });

  it('a failed job does not stop the others', async () => {
    const spawner: Spawner = async (j) => ({ code: j.id === 'j1' ? 1 : 0, output: j.id });
    const results = await runPool(jobs(4), { concurrency: 2, spawner });
    expect(results.map((r) => r.ok)).toEqual([true, false, true, true]);
    expect(results[1]).toMatchObject({ code: 1, output: 'j1' });
  });

  it('a spawner that throws is that job’s failure, with the reason', async () => {
    const spawner: Spawner = async (j) => {
      if (j.id === 'j0') throw new Error('spawn build ENOENT');
      return { code: 0, output: '' };
    };
    const results = await runPool(jobs(2), { concurrency: 1, spawner });
    expect(results[0]).toMatchObject({ ok: false, code: null, error: 'spawn build ENOENT' });
    expect(results[1].ok).toBe(true);
  });

  it('a job with no exit code is not ok', async () => {
    const spawner: Spawner = async () => ({ code: null, output: '', error: 'stopped after 600 s' });
    expect((await runPool(jobs(1), { concurrency: 1, spawner }))[0].ok).toBe(false);
  });

  it('times each job with the given clock and reports it as it ends', async () => {
    let clock = 100;
    const spawner: Spawner = async () => {
      clock += 7;
      return { code: 0, output: '' };
    };
    const done: string[] = [];
    const results = await runPool(jobs(2), {
      concurrency: 1,
      spawner,
      now: () => clock,
      onDone: (r) => done.push(`${r.job.id} ${r.finishedAt - r.startedAt}`),
    });
    expect(results.map((r) => [r.startedAt, r.finishedAt])).toEqual([
      [100, 107],
      [107, 114],
    ]);
    expect(done).toEqual(['j0 7', 'j1 7']);
  });

  it('runs one job at a time for a concurrency below one, and nothing for no jobs', async () => {
    const m = manual();
    const pool = runPool(jobs(2), { concurrency: 0, spawner: m.spawner });
    await settled();
    expect(m.running()).toEqual(['j0']);
    m.finish('j0');
    await settled();
    m.finish('j1');
    await pool;
    expect(m.peak()).toBe(1);
    expect(await runPool([], { concurrency: 4, spawner: m.spawner })).toEqual([]);
  });
});

describe('tail', () => {
  it('keeps the last lines', () => {
    const text = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n') + '\n\n';
    expect(tail(text, 3)).toBe('line 37\nline 38\nline 39');
  });

  it('reads Windows line ends and caps the characters', () => {
    expect(tail('a\r\nb\r\n', 5)).toBe('a\nb');
    expect(tail('x'.repeat(50), 5, 10)).toBe('x'.repeat(10));
  });
});

describe('captured', () => {
  const node = process.execPath;

  it('keeps stdout and stderr of a real child and its exit code', async () => {
    const outcome = await captured()({
      id: 'child',
      command: node,
      args: ['-e', 'console.log("out " + process.env.PREPARE_TEST); console.error("err"); process.exit(3)'],
      env: { PREPARE_TEST: 'yes' },
    });
    expect(outcome.code).toBe(3);
    expect(outcome.output).toContain('out yes');
    expect(outcome.output).toContain('err');
    expect(outcome.error).toBeUndefined();
  });

  it('reports a command that does not exist instead of throwing', async () => {
    const outcome = await captured()({ id: 'none', command: 'prepare-test-no-such-command', args: [] });
    expect(outcome.code).toBeNull();
    expect(outcome.error).toMatch(/ENOENT/);
  });

  it('stops a child that outlives its time', async () => {
    const outcome = await captured(
      process.env,
      300,
    )({
      id: 'slow',
      command: node,
      args: ['-e', 'setTimeout(() => {}, 60000)'],
    });
    expect(outcome).toMatchObject({ code: null, error: 'stopped after 0 s' });
  });
});
