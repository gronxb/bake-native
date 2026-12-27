import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseModuleSpec, resolvePermissions } from '@bake-native/codegen';
import { test } from 'vitest';
import { parseAst } from 'vite';
import { specPermissions } from './installed-permissions.ts';
import { nativeBundleUses } from './native-bundle.ts';
import { permissionFindings } from './permission-findings.ts';

const repo = join(import.meta.dirname, '../../..');
const specFile = join(repo, 'registry/modules/activity-result/ActivityResult.native.ts');
// `captureMedia` needs the camera; the pickers need nothing.
const spec = parseModuleSpec(readFileSync(specFile, 'utf8'), 'ActivityResult.native.ts');
const NATIVE = ['native', 'hasNative', 'invoke'];
const HEAD = 'const native = {};\nfunction hasNative(path) {}\nfunction invoke(module, method) {}\n';
// A helper that names the module and the member only at run time.
const HELPER = `function optional(module, method, ...args) {
  if (!hasNative(module + '.' + method)) return;
  return invoke(module, method, ...args);
}
optional('StatusBar', 'setHidden', true);`;
const PICK = 'native.ActivityResult.pickMedia();\n';

function findings(target: 'ios' | 'android', code: string, shared: any = {}, installed = true) {
  const text = HEAD + code;
  const calls = nativeBundleUses(
    parseAst(text),
    (offset) => ({ file: 'src/App.tsx', line: text.slice(0, offset).split('\n').length }),
    ({ line }) => NATIVE[line - 1],
    ['ActivityResult'],
  ).filter((use) => !use.probe);
  return permissionFindings(target, {
    calls,
    specs: new Map([['ActivityResult', spec]]),
    views: [],
    parts: installed ? [{ label: 'native.ActivityResult', permissions: specPermissions(spec) }] : [],
    config: resolvePermissions({ shared, targets: [target] }),
  });
}

const CAMERA = { camera: 'Scan a receipt.' };
test.each([
  ['a picker', PICK, {}, 'warns'],
  ['a picker', PICK, { camera: false }, 'passes'],
  ['a picker', PICK, CAMERA, 'passes'],
  ['a picker and a helper with computed names', PICK + HELPER, {}, 'warns'],
  ['a picker and a helper with computed names', PICK + HELPER, { camera: false }, 'passes'],
  ['a picker and a helper with computed names', PICK + HELPER, CAMERA, 'passes'],
  ['the camera', 'native.ActivityResult.captureMedia();', {}, 'stops'],
  ['the camera', 'native.ActivityResult.captureMedia();', { camera: false }, 'stops'],
  ['the camera', 'native.ActivityResult.captureMedia();', CAMERA, 'passes'],
  ['the camera and a helper', 'native.ActivityResult.captureMedia();\n' + HELPER, {}, 'stops'],
])('an Android app with %s: %s %j %s', (_, code, config, result) => {
  const { errors, warnings } = findings('android', code, config);
  assert.equal(errors.length ? 'stops' : warnings.length ? 'warns' : 'passes', result);
});

test('on iOS `false` settles an unclear call, and nothing at all stops as for every installed module', () => {
  assert.deepEqual(findings('ios', PICK + HELPER, { camera: false }).errors, []);
  const [error] = findings('ios', PICK + HELPER).errors;
  assert.match(error!.message, /native\.ActivityResult is installed.*camera: false/);
});

test('a clear call that the config refuses names the call and the setting', () => {
  const [error] = findings('android', 'native.ActivityResult.captureMedia();', { camera: false }).errors;
  assert.match(error!.message, /src\/App\.tsx:4 calls native\.ActivityResult\.captureMedia/);
  assert.match(error!.message, /`camera: false`/);
});

test('the warning for an unclear call says where it is, also when only the host has the module', () => {
  for (const installed of [true, false]) {
    const [warning, ...more] = findings('android', PICK + HELPER, {}, installed).warnings;
    assert.deepEqual(more, []);
    assert.match(warning!, /src\/App\.tsx:7 .*native\.ActivityResult\.captureMedia/);
  }
});

test('the manifest requires what clear calls need, and lists what it cannot judge', () => {
  const unclear = findings('android', PICK + HELPER);
  assert.deepEqual([unclear.required, unclear.unclear], [[], ['camera']]);
  const clear = findings('android', 'native.ActivityResult.captureMedia();\n' + HELPER, CAMERA);
  assert.deepEqual([clear.required, clear.unclear], [['camera'], []]);
});

test('a permission of the whole module is needed by a call that does not name its member', () => {
  const location = { permissions: ['location'], members: [{ name: 'getCurrentPosition', permissions: ['motion'] }] };
  const calls = [{ module: 'Location', member: null, file: 'src/App.tsx', line: 4 }];
  const found = permissionFindings('android', {
    calls,
    specs: new Map([['Location', location]]),
    views: [],
    parts: [{ label: 'native.Location', permissions: ['location', 'motion'] }],
    config: resolvePermissions({ shared: { location: false }, targets: ['android'] }),
  });
  assert.deepEqual([found.required, found.unclear], [['location'], ['motion']]);
  assert.match(found.errors[0]!.message, /src\/App\.tsx:4 calls native\.Location, .*`location: false`/);
});

test('no code of our own packages leaves the module of a native call open', () => {
  const open: string[] = [];
  const read = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      // The test harness is in no bundle.
      if (entry.isDirectory()) entry.name === 'test-harness' || read(path);
      else if (/\.(js|ts|tsx|tsrx)$/.test(entry.name) && !/\.test\.|\.d\.ts$/.test(entry.name))
        for (const [i, line] of readFileSync(path, 'utf8').split('\n').entries())
          if (
            /(?<!function )\b(?:invoke|NativeModuleRegistry\.get(?:Enforcing)?(?:<[^>]*>)?)\((?!['"])|\bnative\[/.test(
              line,
            )
          )
            open.push(`${relative(repo, path).replaceAll('\\', '/')}:${i + 1}`);
    }
  };
  for (const name of ['core', 'react', 'octane', 'screens', 'router-core', 'react-router', 'octane-router'])
    read(join(repo, 'packages', name, 'src'));
  assert.deepEqual(open, []);
});
