import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { macosApp, windowsHostExe } from './desktop.ts';

const e2eRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const cwd = resolve('/work');

test('the desktop hosts default to what prepare.ts stages', () => {
  assert.equal(macosApp({}, cwd), join(e2eRoot, '.out', 'desktop', 'mac', 'BakeNative E2E.app'));
  assert.equal(windowsHostExe({}, cwd), join(e2eRoot, '.out', 'desktop', 'windows', 'bakenative-app.exe'));
});

test('a run can bring its own macOS app', () => {
  assert.equal(macosApp({ E2E_MACOS_APP: 'artifacts/Host.app' }, cwd), join(cwd, 'artifacts', 'Host.app'));
  const absolute = resolve('/builds/Host.app');
  assert.equal(macosApp({ E2E_MACOS_APP: ` ${absolute} ` }, cwd), absolute);
});

test('a run can bring its own Windows host directory', () => {
  assert.equal(
    windowsHostExe({ E2E_WINDOWS_HOST_DIR: 'artifacts/host' }, cwd),
    join(cwd, 'artifacts', 'host', 'bakenative-app.exe'),
  );
  assert.equal(windowsHostExe({ E2E_WINDOWS_HOST_DIR: '  ' }, cwd), windowsHostExe({}, cwd));
});
