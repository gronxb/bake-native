import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseModuleSpec, resolvePermissions } from '@bake-native/codegen';
import { describe, test } from 'vitest';
import { parseAst } from 'vite';
import { declaredPermissions, specPermissions } from './installed-permissions.ts';
import { nativeBundleUses } from './native-bundle.ts';
import { packageManifest } from './package.ts';
import { permissionFindings } from './permission-findings.ts';

const repo = join(import.meta.dirname, '../../..');
const specFile = join(repo, 'registry/modules/activity-result/ActivityResult.native.ts');
// `captureMedia` needs the camera; the pickers need nothing.
const spec = parseModuleSpec(readFileSync(specFile, 'utf8'), 'ActivityResult.native.ts');
const locationFile = join(repo, 'registry/modules/location/Location.native.ts');
// Every member of it needs the location.
const location = parseModuleSpec(readFileSync(locationFile, 'utf8'), 'Location.native.ts');
const SPECS = new Map([
  ['ActivityResult', spec],
  ['Location', location],
]);
const NATIVE = ['native', 'hasNative', 'invoke'];
const HEAD = 'const native = {};\nfunction hasNative(path) {}\nfunction invoke(module, method) {}\n';
// A helper that names the module and the member only at run time.
const HELPER = `function optional(module, method, ...args) {
  if (!hasNative(module + '.' + method)) return;
  return invoke(module, method, ...args);
}
optional('StatusBar', 'setHidden', true);`;
const PICK = 'native.ActivityResult.pickMedia();\n';

function findings(
  target: 'ios' | 'android',
  code: string,
  shared: any = {},
  installed = true,
  modules = ['ActivityResult'],
  config = resolvePermissions({ shared, targets: [target] }),
) {
  const specs = [...SPECS].filter(([name]) => modules.includes(name));
  const text = HEAD + code;
  const calls = nativeBundleUses(
    parseAst(text),
    (offset) => ({ file: 'src/App.tsx', line: text.slice(0, offset).split('\n').length }),
    ({ line }) => NATIVE[line - 1],
    modules,
  ).filter((use) => !use.probe);
  return permissionFindings(target, {
    calls,
    specs: new Map(specs),
    views: [],
    parts: installed ? specs.map(([name, s]) => ({ label: `native.${name}`, permissions: specPermissions(s) })) : [],
    config,
  });
}

const CAMERA = { camera: 'Scan a receipt.' };
/** `provides.permissions` of a package for `target`, whose bundle needs none. */
const packaged = (target: string, permissions: any): readonly string[] => {
  const pkg = { name: 'Shop', id: 'shop', version: '1.0.0', runtime: '*', nativeBuild: 1, requires: [], schema: {} };
  return (
    (packageManifest(pkg as any, { requires: {} } as any, { target, permissions }).provides as any).permissions ?? []
  );
};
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

// An app for both platforms. Only the settings of the target that is built count for it.
const BOTH = ['ios', 'android'] as const;
const other = { ios: 'android', android: 'ios' } as const;
const two = (config: object) => resolvePermissions({ ...config, targets: BOTH });
const REFUSED = { camera: false } as const;
describe.each(BOTH)('an app for iOS and Android, built for %s', (target) => {
  // Allowed for the other platform alone, in the three ways a config can say it.
  const elsewhere = {
    'a target that refuses the shared one': two({ shared: CAMERA, [target]: { permissions: REFUSED } }),
    'one entry for both': two({ shared: { camera: { usage: 'Scan a receipt.', [target]: false } } }),
    'only the other target declares it': two({ [other[target]]: { permissions: CAMERA } }),
  };
  const here = two({ shared: CAMERA, [other[target]]: { permissions: REFUSED } });
  const run = (code: string, config: any) => findings(target, code, {}, true, ['ActivityResult'], config);
  const show = (config: any) =>
    permissionFindings(target, {
      calls: [],
      specs: new Map(),
      views: [{ label: 'the view CameraView', permissions: ['camera'], file: 'src/App.tsx', line: 9 }],
      parts: [],
      config,
    });

  test.each(Object.entries(elsewhere))('%s: a direct call and a shown view stop', (_, config) => {
    assert.deepEqual(
      run('native.ActivityResult.captureMedia();', config).errors.map((error) => error.permission),
      ['camera'],
    );
    assert.deepEqual(
      show(config).errors.map((error) => error.permission),
      ['camera'],
    );
  });

  test('an unclear call is settled by `false` for this target, and not by the other target', () => {
    const [refused, refusedInOne, silent] = Object.values(elsewhere).map((config) => run(PICK + HELPER, config));
    for (const found of [refused!, refusedInOne!]) assert.deepEqual([found.errors, found.warnings], [[], []]);
    assert.equal(target === 'ios' ? silent!.errors.length : silent!.warnings.length, 1);
  });

  test.each(Object.entries(elsewhere))('%s: the package does not state it', (_, permissions) => {
    assert.ok(!declaredPermissions(target, permissions).includes('camera'));
    assert.ok(!packaged(target, permissions).includes('camera'));
  });

  test('a permission of this target passes, and the package states it', () => {
    assert.deepEqual(run('native.ActivityResult.captureMedia();', here).errors, []);
    assert.deepEqual(show(here).errors, []);
    assert.ok(packaged(target, here).includes('camera'));
  });

  test('an entry that the config adds by hand for this target counts', () => {
    const byHand = two({
      [target]: {
        infoPlist: { NSCameraUsageDescription: 'Scan a receipt.' },
        usesPermissions: ['android.permission.CAMERA'],
      },
    });
    assert.deepEqual(show(byHand).errors, []);
    assert.ok(packaged(target, byHand).includes('camera'));
    assert.ok(!packaged(other[target], byHand).includes('camera'));
  });
});

// The app needs no text and no entry for them on iOS, so an installed app can always ask for them there.
test('notifications need nothing on iOS, only `false` refuses them', () => {
  const view = { label: 'the view Inbox', permissions: ['notifications'], file: 'src/App.tsx', line: 9 };
  const errors = (target: string, config: any) =>
    permissionFindings(target, { calls: [], specs: new Map(), views: [view], parts: [], config }).errors.length;
  const allow = { permissions: { notifications: true } };
  for (const config of [two({}), two({ android: allow }), two({ shared: allow.permissions })]) {
    assert.equal(errors('ios', config), 0);
    assert.deepEqual(packaged('ios', config), ['notifications']);
  }
  const refused = two({ shared: allow.permissions, ios: { permissions: { notifications: false } } });
  assert.equal(errors('ios', refused), 1);
  assert.deepEqual(packaged('ios', refused), []);
  assert.equal(errors('android', two({})), 1);
  assert.deepEqual(packaged('android', two({ ios: allow })), []);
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

test.each([
  ['a call with a computed member', 'native.Location[name]();', 'native\\.Location'],
  ['the module as a value', 'const where = native.Location; use(where);', 'native\\.Location'],
  ['a call that names its member', 'native.Location.getCurrentPosition();', 'native\\.Location\\.getCurrentPosition'],
])('a permission of the whole module is needed by %s', (_, code, call) => {
  const found = findings('android', code, { location: false }, true, ['Location']);
  assert.deepEqual([found.required, found.unclear], [['location'], []]);
  assert.match(found.errors[0]!.message, new RegExp(`src/App\\.tsx:4 calls ${call}, .*\`location: false\``));
});

test('a call with a computed module needs nothing for sure, also not from a module that needs it for every member', () => {
  const found = findings('android', HELPER, {}, true, ['ActivityResult', 'Location']);
  assert.deepEqual([found.required, found.unclear, found.errors], [[], ['camera', 'location'], []]);
  for (const permission of ['camera', 'location'])
    assert.ok(
      found.warnings.some(
        (text) =>
          text.includes(`"${permission}"`) && text.includes('src/App.tsx:6 does not name the native module it calls'),
      ),
      found.warnings.join('\n'),
    );
});

test.each(['ios', 'android'] as const)(
  'a view on screen needs its permission on %s, an installed one does not',
  (target) => {
    const view = { label: 'the view CameraView', permissions: ['camera'] };
    const run = (shared: object, shown: boolean) =>
      permissionFindings(target, {
        calls: [],
        specs: new Map(),
        views: shown ? [{ ...view, file: 'src/App.tsx', line: 9 }] : [],
        parts: [view],
        config: resolvePermissions({ shared: shared as any, targets: [target] }),
      });
    assert.match(run({}, true).errors[0]!.message, /permission "camera" is required by the .* bundle/);
    assert.match(
      run({ camera: false }, true).errors[0]!.message,
      /src\/App\.tsx:9 shows the view CameraView, .*`camera: false`/,
    );
    const declared = run(CAMERA, true);
    assert.deepEqual([declared.required, declared.errors, declared.warnings], [['camera'], [], []]);
    assert.deepEqual([run({ camera: false }, false).errors, run({}, false).required], [[], []]);
    assert.equal(run({}, false).errors.length, target === 'ios' ? 1 : 0);
  },
);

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

describe.each(['mac', 'windows'] as const)('%s', (target) => {
  const audio = { permissions: undefined, members: [{ name: 'startRecording', permissions: ['microphone'] }] };
  const run = (shared: object, { used = true, dev = false, permission = 'microphone' } = {}) =>
    permissionFindings(target, {
      calls: used ? [{ module: 'Audio', member: 'startRecording', file: 'src/App.tsx', line: 4 }] : [],
      specs: new Map([['Audio', { ...audio, members: [{ name: 'startRecording', permissions: [permission] }] }]]),
      views: [],
      parts: [{ label: 'native.Audio', permissions: [permission] }],
      config: resolvePermissions({ shared: shared as any, targets: [target] }),
      dev,
    });

  test('a clear use without an entry stops the build, and `bake dev` only warns', () => {
    assert.match(run({}).errors[0]!.message, /permission "microphone" is required .*microphone: 'Explain/);
    const dev = run({}, { dev: true });
    assert.deepEqual([dev.errors, dev.warnings.length], [[], 1]);
    assert.match(dev.warnings[0]!, /`permissions: \{ microphone: .*`bake build` stops here/);
    // Nobody has seen what macOS does there, so the text promises nothing.
    const mayEnd = "has none of your app's texts, so macOS may refuse the call or end the program";
    assert.equal(dev.warnings[0]!.includes(mayEnd), target === 'mac');
  });

  test('two texts for the one that macOS shows give one line in the build', () => {
    const texts = { microphone: 'Record.', location: 'Find shops.', locationAlways: 'Track a run.' };
    const { errors, warnings } = run(texts);
    assert.deepEqual([errors, warnings.length], [[], target === 'mac' ? 1 : 0]);
    if (target === 'mac') assert.match(warnings[0]!, /shows that of `permissions\.location`/);
  });

  test('a part that no code calls gives a warning with its cost, and an entry or `false` ends it', () => {
    const { errors, warnings } = run({}, { used: false });
    assert.deepEqual([errors, warnings.length], [[], 1]);
    assert.match(warnings[0]!, /native\.Audio is installed.*An update that uses it cannot add it to the installed app/);
    for (const shared of [{ microphone: 'Record a note.' }, { microphone: false }])
      assert.deepEqual(run(shared, { used: false }).warnings, []);
  });

  test('a permission that needs nothing in the app stops only when it is refused', () => {
    const code = { permission: 'biometrics' };
    assert.deepEqual([run({}, code).errors, run({}, code).warnings], [[], []]);
    assert.equal(run({ biometrics: false }, code).errors.length, 1);
  });

  test('the location is asked for by the same rule', () => {
    assert.equal(run({}, { permission: 'location' }).errors.length, 1);
    assert.deepEqual(run({ location: 'Find shops.' }, { permission: 'location' }).errors, []);
  });
});
