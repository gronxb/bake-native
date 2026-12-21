import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, vi } from 'vitest';
import { acquireIosHost, tryIosHost } from './ios-host.ts';
import { simulatorRun, startSimulatorRun, waitForHost } from './ios-policy.ts';

test('a functional sweep caps iOS leases even with a pool, overflow and a higher worker count', async () => {
  vi.stubEnv('E2E_CONTROL', 'local');
  vi.stubEnv('E2E_IOS_PHYSICAL', '');
  vi.stubEnv('E2E_IOS_CLOUD_SESSIONS', 'sweep,other');
  vi.stubEnv('E2E_AGENT_QA', '');
  vi.stubEnv('E2E_IOS_CLOUD', '1');
  vi.stubEnv('E2E_WORKERS', '4');
  try {
    const { default: config } = await import('../e2e.config.ts');
    assert.equal(config.actionTimeout, 45_000);
    assert.equal(config.workers, 4);
    assert.equal(config.targets.find((target) => target.name === 'ios')?.engine?.workers, 1);
    vi.stubEnv('E2E_IOS_CLOUD_SESSIONS', 'parity');
    vi.stubEnv('E2E_IOS_DEVICE', 'sim');
    const { default: parity } = await import('../pipeline.parity5-ios.config.ts');
    assert.equal(parity.targets[0].engine.workers, 1);
    assert.equal(parity.actionTimeout, 90_000);
  } finally {
    vi.unstubAllEnvs();
  }
});

test('the main run reserves the host for attached, allocated, named and auto-selected simulators', () => {
  const run = ['run', '--target', 'ios'];
  for (const env of [{ E2E_IOS_CLOUD_SESSIONS: 'sweep' }, { E2E_IOS_CLOUD: '1' }, { E2E_IOS_DEVICE: 'sim' }, {}]) {
    assert.equal(simulatorRun(env, run, true, true), true);
    assert.equal(simulatorRun(env, ['run', '--config', 'pipeline.parity5-ios.config.ts'], true, true), true);
    assert.equal(simulatorRun(env, run, false, true), false);
    assert.equal(simulatorRun(env, ['list'], true, true), false);
    assert.equal(simulatorRun(env, ['run', '--target', 'android'], true, false), false);
  }
  assert.equal(simulatorRun({ E2E_IOS_PHYSICAL: '1' }, run, true, true), false);
});

test('a second run waits through cleanup, then acquires without overlapping the first', async () => {
  const events: string[] = [];
  const exits: Array<() => void> = [];
  let active = false;
  const run = (name: string) =>
    startSimulatorRun(
      () =>
        waitForHost(
          () => {
            if (active) return;
            active = true;
            return () => {
              events.push('release ' + name);
              active = false;
            };
          },
          async () => {
            for (const exit of exits.splice(0)) exit();
          },
          () => events.push('waiting ' + name),
        ),
      () => {
        events.push('start ' + name);
        exits.push(() => events.push('cleanup ' + name));
      },
      (release) => exits.push(release),
    );
  await run('functional');
  await run('parity5');
  assert.deepEqual(events, [
    'start functional',
    'waiting parity5',
    'cleanup functional',
    'release functional',
    'start parity5',
  ]);
});

test('failed preflight immediately releases the host and a broken lock fails without retry', async () => {
  const release = vi.fn();
  const onExit = vi.fn();
  await assert.rejects(
    startSimulatorRun(
      async () => release,
      () => {
        throw new Error('preflight');
      },
      onExit,
    ),
    /preflight/,
  );
  assert.equal(release.mock.calls.length, 1);
  assert.equal(onExit.mock.calls.length, 0);
  const wait = vi.fn();
  await assert.rejects(
    waitForHost(
      () => {
        throw new Error('permission denied');
      },
      wait,
      vi.fn(),
    ),
    /permission denied/,
  );
  assert.equal(wait.mock.calls.length, 0);
});

if (process.platform === 'darwin') {
  test('a killed Mac runner leaves stale metadata but its waiting peer inherits the lock', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ios-host-'));
    const file = join(dir, 'host.lock');
    const module = new URL('./ios-host.ts', import.meta.url).href;
    const holder = spawn(process.execPath, [
      '--input-type=module',
      '-e',
      `
      import { acquireIosHost } from '${module}';
      await acquireIosHost(process.argv[1]);
      console.log('held');
      process.stdin.resume();
    `,
      file,
    ]);
    try {
      await Promise.race([once(holder.stdout, 'data'), once(holder, 'exit').then(() => assert.fail('holder exited'))]);
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).pid, holder.pid);
      assert.equal(tryIosHost(file, 'second'), undefined);
      const waiting = acquireIosHost(file);
      const exited = once(holder, 'exit');
      holder.kill('SIGKILL');
      await exited;
      const release = await waiting;
      try {
        assert.equal(JSON.parse(readFileSync(file, 'utf8')).pid, process.pid);
        assert.equal(tryIosHost(file, 'third'), undefined);
      } finally {
        release();
      }
      const next = tryIosHost(file, 'third');
      assert.ok(next);
      next();
      await assert.rejects(acquireIosHost(dir), /EISDIR/);
    } finally {
      holder.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
