import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';

// Run the real scripts, replacing only their subprocesses and settling delays.
const fake = `
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync } from 'node:fs';
globalThis.setTimeout = (fn) => fn();
child.spawnSync = (cmd, args) => {
  const line = cmd === process.execPath ? args.slice(1).join(' ') : [cmd, ...args].join(' ');
  appendFileSync('calls', line + '\\n');
  let stdout = '';
  if (line.endsWith('shell dumpsys window windows')) {
    if (process.env.DUMP === 'offline') return { status: 1, stderr: 'device offline', stdout: '' };
    stdout = process.env.DUMP;
  } else if (line.startsWith('inspect tree')) {
    stdout = JSON.stringify({testId: 'mode-auto', ref: 'auto', children: [{testId:'count-600', ref:'600'}]});
  } else if (line.startsWith('inspect state')) stdout = '{"stress":{"frames":1}}';
  else if (line.startsWith('inspect perf')) stdout = '{"core_stages":{"apply":{},"commit":{}}}';
  else if (line.startsWith('inspect act')) stdout = '{}';
  else if (line.endsWith('dumpsys activity activities')) stdout = 'topResumedActivity= x com.bakenative.example/.MainActivity';
  else if (line.includes('logcat -d')) stdout = '1.0 stress frame t=1 phys=1 flush=1 writes=1 shocks=1';
  return {status:0, stdout, stderr:''};
};
syncBuiltinESMExports();
`;

const normal = 'window=1 transition=1 animator=1';
const dump = (values = normal, disabled = false) => `Animation settings: disabled=${disabled} ${values}`;

function run(script: string, output: string, target = 'android', device = 'fixture') {
  const cwd = mkdtempSync(join(tmpdir(), 'stress-measure-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'fake.mjs'), fake);
  const shockwave = script === 'measure-shockwave-android.ts';
  const args = shockwave
    ? ['--apk', 'fixture.apk', '--runs', '1', '--out', 'out']
    : ['--target', target, '--counts', '600', '--seconds', '0', '--json', 'rows.json'];
  if (target === 'android' && device) args.push('--device', device);
  const result = spawnSync(process.execPath, ['--import', './fake.mjs', join(import.meta.dirname, script), ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ADB: shockwave ? 'custom-adb' : 'adb', DUMP: output },
  });
  if (result.error) throw result.error;
  const calls = readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n');
  const path = join(cwd, shockwave ? 'out/results.json' : 'rows.json');
  const rows = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
  return { ...result, calls, rows, wrote: existsSync(join(cwd, shockwave ? 'out' : 'rows.json')) };
}

for (const script of ['measure-native.ts', 'measure-shockwave-android.ts']) {
  const adb = script === 'measure-native.ts' ? 'adb' : 'custom-adb';
  const check = `${adb} -s fixture shell dumpsys window windows`;
  test(script + ' checks the selected device before measuring', () => {
    const result = run(script, dump());
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls.slice(0, 2)).toEqual([
      check,
      script === 'measure-native.ts'
        ? 'inspect tree --target android --device fixture'
        : 'custom-adb -s fixture install -r fixture.apk',
    ]);
    expect(result.calls.some((line) => line.includes('settings '))).toBe(false);
    expect(result.stderr).toContain(normal);
    expect(result.rows).toHaveLength(1);
    expect(JSON.parse(result.stdout)).toEqual(result.rows[0]);
  });

  test.each([
    [dump('window=0 transition=1 animator=1'), 'window=0 transition=1 animator=1'],
    [dump('window=1 transition=2 animator=1'), 'window=1 transition=2 animator=1'],
    [dump('window=1 transition=1 animator=0.5'), 'window=1 transition=1 animator=0.5'],
    [dump('window=1.0005 transition=1 animator=1'), 'window=1.0005 transition=1 animator=1'],
    [dump(normal, true), 'window=0 transition=0 animator=0'],
    ['malformed', 'dumpsys window windows'],
    ['offline', 'device offline'],
  ])(script + ' stops before side effects for %s', (output, reason) => {
    const result = run(script, output);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(reason);
    expect(result.calls).toEqual([check]);
    expect(result.stdout).toBe('');
    expect(result.wrote).toBe(false);
  });
}

test('Windows starts with inspection and never invokes adb', () => {
  const result = run('measure-native.ts', 'offline', 'windows');
  expect(result.status, result.stderr).toBe(0);
  expect(result.calls[0]).toBe('inspect tree --target windows');
  expect(result.calls.every((line) => line.startsWith('inspect '))).toBe(true);
  expect(result.rows[0].platform).toBe('windows');
});

test('without --device the native measurement keeps adb default selection', () => {
  const result = run('measure-native.ts', dump(), 'android', '');
  expect(result.status, result.stderr).toBe(0);
  expect(result.calls.slice(0, 2)).toEqual(['adb shell dumpsys window windows', 'inspect tree --target android']);
});
