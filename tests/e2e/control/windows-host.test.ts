import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { acquireWindowsHost, tryWindowsHost, withWindowsHostLock } from './windows-host.ts';
import { classifyLockContention, parseLockOwner, parseWindowsLockTimeoutMs, windowsRun } from './windows-policy.ts';

test('windowsRun activates only for main-process Windows run invocations', () => {
  const winRun = ['node', 'e2e', 'run', '--target', 'windows'];
  assert.equal(windowsRun(winRun, true, true, 'win32'), true);
  // Non-windows targets never acquire the Windows desktop lock.
  assert.equal(windowsRun(['node', 'e2e', 'run', '--target', 'web'], true, false, 'win32'), false);
  assert.equal(windowsRun(['node', 'e2e', 'run', '--target', 'android'], true, false, 'win32'), false);
  assert.equal(windowsRun(['node', 'e2e', 'run', '--target', 'ios'], true, false, 'win32'), false);
  assert.equal(windowsRun(['node', 'e2e', 'run', '--target', 'macos'], true, false, 'win32'), false);
  // Listing tests, forked workers, and non-Windows hosts never acquire it.
  assert.equal(windowsRun(['node', 'e2e', 'list'], true, true, 'win32'), false);
  assert.equal(windowsRun(winRun, false, true, 'win32'), false);
  assert.equal(windowsRun(winRun, true, true, 'darwin'), false);
  assert.equal(windowsRun(winRun, true, true, 'linux'), false);
});

test('parseWindowsLockTimeoutMs validates positive numbers and falls back when unset', () => {
  assert.equal(parseWindowsLockTimeoutMs({}, 12_345), 12_345);
  assert.equal(parseWindowsLockTimeoutMs({ E2E_WINDOWS_LOCK_TIMEOUT_MS: '  ' }, 12_345), 12_345);
  assert.equal(parseWindowsLockTimeoutMs({ E2E_WINDOWS_LOCK_TIMEOUT_MS: '5000' }, 12_345), 5_000);
  for (const bad of ['0', '-10', 'abc', 'Infinity']) {
    assert.throws(() => parseWindowsLockTimeoutMs({ E2E_WINDOWS_LOCK_TIMEOUT_MS: bad }), /positive number/);
  }
});

test('classifyLockContention distinguishes live, dead-PID stale, initializing, and abandoned locks', () => {
  const liveOwner = JSON.stringify({ pid: 4242, token: 'tok-1', cwd: 'C:/work', since: '2026-12-22T00:00:00.000Z' });
  assert.deepEqual(
    classifyLockContention(liveOwner, 10, (pid) => pid === 4242),
    {
      kind: 'live',
      owner: parseLockOwner(liveOwner)!,
    },
  );
  const dead = classifyLockContention(liveOwner, 10, () => false);
  assert.equal(dead.kind, 'stale');
  // Fresh empty/partial file is treated as initializing rather than immediately unlinked.
  assert.deepEqual(
    classifyLockContention('', 50, () => true, 5_000),
    { kind: 'initializing' },
  );
  assert.deepEqual(
    classifyLockContention('{', 4_999, () => true, 5_000),
    { kind: 'initializing' },
  );
  // Abandoned corrupt file past the grace period is reclaimed.
  assert.equal(classifyLockContention('', 5_000, () => true, 5_000).kind, 'stale');
});

test('a second acquirer waits until the first process releases the lock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'windows-host-wait-'));
  const file = join(dir, 'desktop.lock');
  const moduleUrl = new URL('./windows-host.ts', import.meta.url).href;
  const holder = spawn(process.execPath, [
    '--input-type=module',
    '-e',
    `
      import { acquireWindowsHost, bindWindowsHostRelease } from ${JSON.stringify(moduleUrl)};
      const release = bindWindowsHostRelease(await acquireWindowsHost({ file: process.argv[1], timeoutMs: 5000, pollMs: 25 }));
      console.log('held');
      process.stdin.resume();
      process.stdin.once('data', () => {
        release();
        process.exit(0);
      });
    `,
    file,
  ]);
  try {
    await Promise.race([
      once(holder.stdout, 'data'),
      once(holder, 'exit').then(([code]) => assert.fail(`holder exited early with ${code}`)),
    ]);
    assert.equal(parseLockOwner(readFileSync(file, 'utf8'))?.pid, holder.pid);
    assert.equal(tryWindowsHost(file), undefined);

    let acquired = false;
    const waiting = acquireWindowsHost({ file, timeoutMs: 5_000, pollMs: 25 }).then((release) => {
      acquired = true;
      return release;
    });

    // Give the waiter a couple of polls while the holder still owns the lock.
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(acquired, false);

    holder.stdin.write('release\n');
    const release = await waiting;
    try {
      assert.equal(parseLockOwner(readFileSync(file, 'utf8'))?.pid, process.pid);
      assert.equal(tryWindowsHost(file), undefined);
    } finally {
      release();
    }
    assert.equal(existsSync(file), false);
  } finally {
    holder.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a dead-PID stale lock is cleanly reclaimed without waiting for timeout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'windows-host-stale-'));
  const file = join(dir, 'desktop.lock');
  // Spawn a short-lived child and wait for it to exit so we hold a real, provably dead PID.
  const shortLived = spawn(process.execPath, ['-e', 'process.exit(0)']);
  const deadPid = shortLived.pid!;
  await once(shortLived, 'exit');

  try {
    writeFileSync(
      file,
      JSON.stringify({
        pid: deadPid,
        token: 'dead-token',
        cwd: dir,
        since: new Date(Date.now() - 60_000).toISOString(),
      }),
    );

    const release = await acquireWindowsHost({ file, timeoutMs: 2_000, pollMs: 25 });
    try {
      const owner = parseLockOwner(readFileSync(file, 'utf8'));
      assert.equal(owner?.pid, process.pid);
      assert.notEqual(owner?.token, 'dead-token');
    } finally {
      release();
    }
    assert.equal(existsSync(file), false);

    // An old corrupt lock file is also reclaimed cleanly.
    writeFileSync(file, 'corrupt-json');
    const past = new Date(Date.now() - 10_000);
    utimesSync(file, past, past);
    const releaseCorrupt = await acquireWindowsHost({ file, timeoutMs: 2_000, pollMs: 25 });
    releaseCorrupt();
    assert.equal(existsSync(file), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a bounded timeout fails cleanly with holder diagnostics when held by a live process', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'windows-host-timeout-'));
  const file = join(dir, 'desktop.lock');
  const release = tryWindowsHost(file);
  assert.ok(release);
  try {
    await assert.rejects(acquireWindowsHost({ file, timeoutMs: 120, pollMs: 25 }), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Timed out after \d+ms waiting for Windows desktop E2E lock/);
      assert.ok(error.message.includes(file));
      assert.ok(error.message.includes(`pid ${process.pid}`));
      return true;
    });
    // A broken lock path (directory) fails immediately rather than waiting for the timeout.
    await assert.rejects(acquireWindowsHost({ file: dir, timeoutMs: 5_000, pollMs: 25 }), /EISDIR/);
  } finally {
    release();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a process that exits normally or is killed releases or yields the lock to a waiting peer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'windows-host-exit-'));
  const file = join(dir, 'desktop.lock');
  const moduleUrl = new URL('./windows-host.ts', import.meta.url).href;
  const spawnHolder = (body: string) =>
    spawn(process.execPath, [
      '--input-type=module',
      '-e',
      `
        import { acquireWindowsHost, bindWindowsHostRelease } from ${JSON.stringify(moduleUrl)};
        bindWindowsHostRelease(await acquireWindowsHost({ file: process.argv[1], timeoutMs: 5000, pollMs: 25 }));
        console.log('held');
        ${body}
      `,
      file,
    ]);

  // Normal exit without calling release() explicitly triggers the process 'exit' cleanup hook.
  const normal = spawnHolder(`process.stdin.resume(); process.stdin.once('data', () => process.exit(0));`);
  try {
    await Promise.race([
      once(normal.stdout, 'data'),
      once(normal, 'exit').then(([code]) => assert.fail(`normal holder exited early with ${code}`)),
    ]);
    assert.equal(existsSync(file), true);
    const waiting = acquireWindowsHost({ file, timeoutMs: 5_000, pollMs: 25 });
    normal.stdin.write('bye\n');
    const release = await waiting;
    release();
    assert.equal(existsSync(file), false);
  } finally {
    normal.kill();
  }

  // Abrupt kill (leaving the lock file behind with a dead PID) is reclaimed cleanly by a waiting peer.
  const killed = spawnHolder(`process.stdin.resume();`);
  try {
    await Promise.race([
      once(killed.stdout, 'data'),
      once(killed, 'exit').then(([code]) => assert.fail(`killed holder exited early with ${code}`)),
    ]);
    const waiting = acquireWindowsHost({ file, timeoutMs: 5_000, pollMs: 25 });
    killed.kill('SIGKILL');
    const release = await waiting;
    try {
      assert.equal(parseLockOwner(readFileSync(file, 'utf8'))?.pid, process.pid);
    } finally {
      release();
    }
    assert.equal(existsSync(file), false);
  } finally {
    killed.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('withWindowsHostLock shares the env-configured lock for ad-hoc launches and releases on error', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'windows-host-adhoc-'));
  const file = join(dir, 'desktop.lock');
  const env = { E2E_WINDOWS_LOCK_FILE: file, E2E_WINDOWS_LOCK_TIMEOUT_MS: '2000' };
  try {
    const value = await withWindowsHostLock(
      async () => {
        assert.equal(parseLockOwner(readFileSync(file, 'utf8'))?.pid, process.pid);
        assert.equal(tryWindowsHost(file), undefined);
        return 'launched';
      },
      { env, pollMs: 25 },
    );
    assert.equal(value, 'launched');
    assert.equal(existsSync(file), false);

    await assert.rejects(
      withWindowsHostLock(
        async () => {
          assert.equal(existsSync(file), true);
          throw new Error('ad-hoc host failed');
        },
        { env, pollMs: 25 },
      ),
      /ad-hoc host failed/,
    );
    assert.equal(existsSync(file), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
