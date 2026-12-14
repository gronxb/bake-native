import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { standaloneApp, writeMobileApp } from '../cli/standalone-app.ts';
import { resolvePermissions } from '@bake-native/codegen';

test('standalone Android manifest follows configured permissions when added and removed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-android-permissions-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const app = standaloneApp({ appId: 'org.example.test' }, dir, (message) => assert.fail(message))!;
  const android = app.resolveTarget('android');
  const read = () => readFileSync(join(dir, 'AndroidManifest.xml'), 'utf8');
  const permissions = resolvePermissions({ shared: { camera: 'Scan a receipt' }, targets: ['android'] });
  writeMobileApp(dir, 'android', android, permissions);
  assert.match(read(), /android\.permission\.CAMERA/);
  assert.match(read(), /android\.hardware\.camera/);
  assert.doesNotMatch(read(), /<application/);
  writeMobileApp(dir, 'android', android);
  assert.doesNotMatch(read(), /<uses-(permission|feature)/);
});
