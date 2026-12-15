import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { parseTasklistPids, runningDesktopExes, runningDesktopMessage } from '../src/desktop-running.ts';

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'bake-running-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('parseTasklistPids reads the PIDs of one image name from tasklist CSV', () => {
  const csv = '"Receipts.exe","4242","Console","1","40,000 K"\r\n"receipts.exe","77","Console","1","1 K"\r\n"Other.exe","9","Console","1","1 K"\r\n';
  assert.deepEqual(parseTasklistPids(csv, 'Receipts.exe'), [4242, 77]);
  assert.deepEqual(parseTasklistPids('INFO: No tasks are running which match the specified criteria.\r\n', 'Receipts.exe'), []);
});

test('runningDesktopExes asks only about the exes of the folder, and only for PIDs of busy ones', () => {
  const dir = tempDir();
  for (const file of ['Receipts.exe', 'uninstall.exe', 'hermesvm.dll', 'Shell.json']) writeFileSync(join(dir, file), '');
  const busy: string[] = [];
  const running = runningDesktopExes(dir, {
    busy: (path) => (busy.push(path), path.endsWith('Receipts.exe')),
    pids: (image) => (image === 'Receipts.exe' ? [4242] : assert.fail(image)),
  });
  assert.deepEqual(busy.sort(), [join(dir, 'Receipts.exe'), join(dir, 'uninstall.exe')]);
  assert.deepEqual(running, [{ exe: join(dir, 'Receipts.exe'), pids: [4242] }]);
  assert.deepEqual(runningDesktopExes(join(dir, 'missing')), []);
});

test('runningDesktopMessage names every running exe with its PIDs and says to close it', () => {
  assert.equal(
    runningDesktopMessage('C:\\app\\dist\\standalone\\windows', [{ exe: 'C:\\app\\dist\\standalone\\windows\\Receipts.exe', pids: [4242] }]),
    'Cannot replace C:\\app\\dist\\standalone\\windows: Receipts.exe (pid 4242) is still running from it, and Windows locks a running exe. Close it and run the command again.',
  );
  assert.match(
    runningDesktopMessage('w', [
      { exe: 'w/A.exe', pids: [1, 2] },
      { exe: 'w/B.exe', pids: [] },
    ]),
    /A\.exe \(pid 1, pid 2\), B\.exe are still running from it.*Close them/,
  );
});

test.runIf(process.platform === 'win32')('runningDesktopExes finds a real running exe on Windows, and not once it exits', async () => {
  const dir = join(tempDir(), 'windows');
  mkdirSync(dir);
  const exe = join(dir, 'BakeRunningProbe.exe');
  copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'PING.EXE'), exe);
  assert.deepEqual(runningDesktopExes(dir), []);
  const child = spawn(exe, ['-n', '30', '127.0.0.1'], { stdio: 'ignore' });
  try {
    await new Promise((done) => child.once('spawn', done));
    assert.deepEqual(runningDesktopExes(dir), [{ exe, pids: [child.pid] }]);
  } finally {
    child.kill();
    await new Promise((done) => child.once('exit', done));
  }
  assert.deepEqual(runningDesktopExes(dir), []);
});
