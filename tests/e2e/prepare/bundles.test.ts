import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type BundleDeps, buildBundles, bundleLine, bundleStates, bundleSummary } from './bundles.ts';
import { type CatalogRow, type InputState, type Stamp, planBundles, stampKey } from './plan.ts';
import type { Job, Outcome } from './run.ts';

const ROWS: CatalogRow[] = ['app', 'router', 'video'].map((id) => ({
  id,
  renderer: 'octane',
  example: `examples/${id}`,
  bundle: id,
}));
const { bundles: STEPS } = planBundles('web', ROWS, [], { repo: '/repo', node: 'node', path: posix });
const [app, router, video] = STEPS;
const INPUTS: InputState = { digest: 'd1', newestMs: 500, newestPath: 'packages/core/src/index.ts' };

/** A disk in memory and a `bake build` that writes its artifact unless told to fail. */
function world(options: { fail?: string[]; silent?: string[]; clock?: number } = {}) {
  const stamps = new Map<string, Stamp>();
  const mtimes = new Map<string, number>();
  const lines: string[] = [];
  const spawned: Job[] = [];
  let clock = options.clock ?? 1000;
  const deps: BundleDeps = {
    spawner: async (job): Promise<Outcome> => {
      spawned.push(job);
      clock += 10;
      const example = job.id.split(' ')[1];
      if (options.fail?.includes(example)) return { code: 1, output: `building ${example}\nerror: no such rule\n` };
      if (!options.silent?.includes(example)) mtimes.set(`/repo/${example}/dist/web/index.html`, clock);
      return { code: 0, output: '' };
    },
    readStamp: (file) => stamps.get(file) ?? null,
    writeStamp: (file, stamp) => void stamps.set(file, stamp),
    mtimeMs: (file) => mtimes.get(file) ?? null,
    now: () => clock,
    log: (line) => void lines.push(line),
  };
  return { deps, stamps, mtimes, lines, spawned, tick: (ms: number) => (clock += ms) };
}

const options = { jobs: 1, force: false, inputs: INPUTS };

describe('buildBundles', () => {
  it('builds what is not there, stamps it, and says so one line per bundle', async () => {
    const w = world();
    const results = await buildBundles(STEPS, options, w.deps);
    expect(results.map((r) => r.status)).toEqual(['built', 'built', 'built']);
    expect(w.lines).toEqual(['✓ web examples/app 0.0s', '✓ web examples/router 0.0s', '✓ web examples/video 0.0s']);
    expect(w.stamps.get(app.stamp)).toEqual({
      command: stampKey(app),
      inputs: 'd1',
      startedAt: 1000,
      finishedAt: 1010,
    });
  });

  it('keeps on the second run what the first built, and starts no process', async () => {
    const w = world();
    await buildBundles(STEPS, options, w.deps);
    w.spawned.length = 0;
    w.lines.length = 0;
    const results = await buildBundles(STEPS, options, w.deps);
    expect(results.map((r) => r.status)).toEqual(['kept', 'kept', 'kept']);
    expect(w.spawned).toEqual([]);
    expect(w.lines).toEqual([
      '· web examples/app up to date',
      '· web examples/router up to date',
      '· web examples/video up to date',
    ]);
  });

  it('builds everything again once an input is newer than the builds', async () => {
    const w = world();
    await buildBundles(STEPS, options, w.deps);
    w.spawned.length = 0;
    const edited = { ...INPUTS, newestMs: 5000, newestPath: 'examples/app/src/App.tsrx' };
    const results = await buildBundles(STEPS, { ...options, inputs: edited }, w.deps);
    expect(results.map((r) => [r.status, r.detail])).toEqual([
      ['built', 'examples/app/src/App.tsrx changed'],
      ['built', 'examples/app/src/App.tsrx changed'],
      ['built', 'examples/app/src/App.tsrx changed'],
    ]);
    expect(w.spawned).toHaveLength(3);
  });

  it('--force builds what is up to date', async () => {
    const w = world();
    await buildBundles(STEPS, options, w.deps);
    w.spawned.length = 0;
    const results = await buildBundles(STEPS, { ...options, force: true }, w.deps);
    expect(results.map((r) => r.status)).toEqual(['built', 'built', 'built']);
    expect(w.spawned).toHaveLength(3);
  });

  it('a failed build is reported with the tail of its output, leaves no stamp and does not stop the others', async () => {
    const w = world({ fail: ['examples/router'] });
    const results = await buildBundles(STEPS, options, w.deps);
    expect(results.map((r) => r.status)).toEqual(['built', 'failed', 'built']);
    expect(w.lines[1]).toBe(
      '✗ web examples/router 0.0s\n    building examples/router\n    error: no such rule\n    exit 1',
    );
    expect(w.stamps.has(router.stamp)).toBe(false);
    expect(w.stamps.has(video.stamp)).toBe(true);
  });

  it('a failed build is built again on the next run', async () => {
    const w = world({ fail: ['examples/router'] });
    await buildBundles(STEPS, options, w.deps);
    w.spawned.length = 0;
    await buildBundles(STEPS, options, w.deps);
    expect(w.spawned.map((job) => job.id)).toEqual(['web examples/router']);
  });

  it('a build that exits 0 without its bundle failed', async () => {
    const w = world({ silent: ['examples/video'] });
    const results = await buildBundles(STEPS, options, w.deps);
    expect(results[2]).toMatchObject({
      status: 'failed',
      detail: 'bake build exited 0 but did not write /repo/examples/video/dist/web/index.html',
    });
    expect(w.stamps.has(video.stamp)).toBe(false);
  });

  it('a build that did not start is reported with why', async () => {
    const w = world();
    w.deps.spawner = async () => ({ code: null, output: '', error: 'spawn node ENOENT' });
    const [first] = await buildBundles([app], options, w.deps);
    expect(first).toMatchObject({ status: 'failed', detail: 'spawn node ENOENT' });
  });

  it('gives each build the plan’s environment and the extra one', async () => {
    const w = world();
    await buildBundles([app], { ...options, env: { BAKE_CSS_LINT: '/tools/bake-css-lint' } }, w.deps);
    expect(w.spawned[0]).toMatchObject({
      command: 'node',
      args: app.args,
      cwd: '/repo',
      env: { NODE_ENV: 'production', BAKE_CSS_LINT: '/tools/bake-css-lint' },
    });
    // The stamp is keyed by the plan's command, so resolved tool paths do not make a bundle stale.
    expect(w.stamps.get(app.stamp)?.command).toBe(stampKey(app));
  });

  it('with inputs that cannot be listed, builds every time', async () => {
    const w = world();
    await buildBundles([app], { ...options, inputs: null }, w.deps);
    w.spawned.length = 0;
    await buildBundles([app], { ...options, inputs: null }, w.deps);
    expect(w.spawned).toHaveLength(1);
  });

  it('builds a bundle something else rewrote after the stamp', async () => {
    const w = world();
    await buildBundles([app], options, w.deps);
    w.mtimes.set(app.artifact, 9999);
    expect(bundleStates([app], INPUTS, false, w.deps)[0].reason).toBe('the output was rebuilt by something else');
  });
});

describe('the report', () => {
  const result = (status: 'built' | 'kept' | 'failed', ms = 7840, detail = '') => ({ step: app, status, ms, detail });

  it('writes one line per bundle', () => {
    expect(bundleLine(result('built'))).toBe('✓ web examples/app 7.8s');
    expect(bundleLine(result('kept', 0))).toBe('· web examples/app up to date');
    expect(bundleLine(result('failed', 3210, 'a\nb'))).toBe('✗ web examples/app 3.2s\n    a\n    b');
  });

  it('counts what happened', () => {
    expect(bundleSummary([result('built'), result('built'), result('kept'), result('failed')])).toBe(
      '4 bundles: 2 built, 1 up to date, 1 failed',
    );
    expect(bundleSummary([result('kept')])).toBe('1 bundle: 0 built, 1 up to date, 0 failed');
  });
});
