// Third-party notices of app outputs (notices.ts): the components of a bundle, the app's own
// entries, the written files and the check that an output's notices cover what it contains, for
// the layout of every output (macOS .app, Windows package, Android runtime AAR, Apple runtime
// framework, Swift package, web build). No bundler or cargo: tools/release/runtime-notices.test.ts
// makes the runtimes' inventories, create.test.ts (BAKE_CREATE_DESKTOP_BUILD=1) checks a built app.
//   pnpm exec vitest run packages/cli/test/notices.test.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { fileURLToPath } from 'node:url';
import { writeBundleNotices } from '../src/build-notices.ts';
import {
  appEntries,
  ASSETS,
  bundleComponents,
  checkOutputNotices,
  expectedComponents,
  mergeComponents,
  NOTICES,
  NOTICES_JSON,
  placedAt,
  readNoticesJson,
  renderOutput,
  REQUIRED,
  writeOutputNotices,
} from '../src/notices.ts';

const cli = dirname(dirname(fileURLToPath(import.meta.url)));
const core = resolve(cli, '../core');

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bake-notices-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(dir, file, text = '') {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
  return join(dir, file);
}
const mit = (who) => `MIT License\n\nCopyright (c) ${who}\n\nPermission is hereby granted...\n`;
const component = (name, extra = {}) => ({
  name,
  version: '1.0.0',
  license: 'MIT',
  url: '',
  where: ['x'],
  texts: [{ title: 'LICENSE', text: mit(name) }],
  ...extra,
});

test('bundle notices keep the supplied license and source when a private package has no text', (t) => {
  const root = tempDir(t);
  const name = '@scope/local';
  const pkg = join(root, 'node_modules', name);
  put(pkg, 'package.json', JSON.stringify({ name, private: true }));
  const entry = put(pkg, 'index.js');
  put(root, 'LICENSE', mit('Local'));
  const url = 'https://example.org/local';
  const notices = appEntries([{ name, license: 'MIT', file: 'LICENSE', url }], root);
  const build = () => writeBundleNotices({ root, notices }, root, 'web', 'app.js', [entry]);
  const first = build();
  assert.deepEqual(first.warnings, []);
  assert.equal(first.components.length, 1);
  assert.equal(first.components[0].license, 'MIT');
  assert.equal(first.components[0].url, url);
  assert.ok(readFileSync(join(root, NOTICES), 'utf8').includes(`- ${name} [MIT]:`));

  put(pkg, 'package.json', JSON.stringify({ name, license: 'ISC' }));
  assert.equal(build().components[0].license, 'ISC');

  put(pkg, 'package.json', JSON.stringify({ name, version: '1.0.0', license: 'ISC' }));
  const other = build();
  assert.equal(other.warnings.length, 1);
  const versioned = other.components.find((c) => c.version === '1.0.0');
  assert.equal(versioned.license, 'ISC');
  assert.notEqual(versioned.url, url);
});

test('an unversioned workspace package needs a matching notice with license text', (t) => {
  const root = tempDir(t);
  const name = '@scope/private';
  const pkg = join(root, 'node_modules', name);
  put(pkg, 'package.json', JSON.stringify({ name, private: true }));
  const entry = put(pkg, 'index.js');
  put(root, 'LICENSE', mit('Workspace'));
  const build = (entries) =>
    writeBundleNotices({ root, notices: appEntries(entries, root) }, root, 'web', 'app.js', [entry]);
  const notice = { name, license: 'MIT', file: 'LICENSE' };
  assert.equal(build([]).warnings.length, 1);
  assert.equal(build([{ ...notice, version: '1.0.0' }]).warnings.length, 1);
  const result = build([notice]);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.components.length, 1);
  assert.equal(result.components[0].texts[0].text, mit('Workspace'));
  put(pkg, 'package.json', JSON.stringify({ name, version: '1.0.0' }));
  assert.equal(build([notice]).warnings.length, 1);
  assert.deepEqual(build([{ ...notice, version: '1.0.0' }]).warnings, []);
});

test('a version in the notice name cannot hide a missing license for a different component', (t) => {
  const root = tempDir(t);
  const name = '@scope/versioned';
  const pkg = join(root, 'node_modules', name);
  put(pkg, 'package.json', JSON.stringify({ name, version: '1.0.0' }));
  const entry = put(pkg, 'index.js');
  put(root, 'LICENSE', mit('Workspace'));
  const build = (entries) =>
    writeBundleNotices({ root, notices: appEntries(entries, root) }, root, 'web', 'app.js', [entry]);
  const notice = { name, license: 'MIT', file: 'LICENSE' };
  const collision = build([{ ...notice, name: name + '@1.0.0' }]);
  assert.equal(collision.warnings.length, 1);
  assert.equal(collision.components.find((c) => c.name === name)?.texts.length, 0);
  assert.deepEqual(build([{ ...notice, version: '1.0.0' }]).warnings, []);
});

test('a bundle lists the packages its modules come from, not the app itself', (t) => {
  const app = tempDir(t);
  put(app, 'package.json', JSON.stringify({ name: 'my-app', version: '1.0.0' }));
  const own = put(app, 'src/main.tsx');
  const lib = join(app, 'node_modules/lib');
  put(lib, 'package.json', JSON.stringify({ name: 'lib', version: '2.0.0', license: 'MIT' }));
  put(lib, 'LICENSE', mit('Lib Authors'));
  // A nested package.json without a name (the "type" of dist/esm) belongs to the package above it.
  put(lib, 'dist/esm/package.json', JSON.stringify({ type: 'module' }));
  const libModule = put(lib, 'dist/esm/index.js');
  const bare = join(app, 'node_modules/@scope/bare');
  put(bare, 'package.json', JSON.stringify({ name: '@scope/bare', version: '0.1.0', license: 'ISC' }));
  const bareModule = put(bare, 'index.js');

  const { components, problems } = bundleComponents(
    ['\0virtual:x', `${own}?raw`, libModule, `${libModule}?v=1`, bareModule, '/does/not/exist.js'],
    { root: app, where: 'app.hbc' },
  );
  assert.deepEqual(
    components.map((c) => [c.name, c.version, c.license, c.where]),
    [
      ['@scope/bare', '0.1.0', 'ISC', ['app.hbc']],
      ['lib', '2.0.0', 'MIT', ['app.hbc']],
    ],
  );
  assert.equal(components[1].texts[0].text, mit('Lib Authors'));
  // A package without a license file is reported (the build warns and names the fix).
  assert.deepEqual(
    problems.map((p) => p.slice(0, p.indexOf(':'))),
    ['@scope/bare@0.1.0'],
  );
});

test('third-party files a package declares are listed when the bundle has them', (t) => {
  const app = tempDir(t);
  put(app, 'package.json', JSON.stringify({ name: 'my-app' }));
  // @bake-native/core itself: its Geist font and its icon geometry.
  const ids = [
    join(core, 'fonts/Geist-Variable.ttf'),
    join(core, 'src/tab-icons.js'),
    join(core, 'src/host-runtime.js'),
  ];
  const { components, problems } = bundleComponents(ids, { root: app, where: 'app.hbc' });
  assert.deepEqual(problems, []);
  const byName = Object.fromEntries(components.map((c) => [c.name, c]));
  assert.ok(byName['@bake-native/core'], 'the package itself (its Apache-2.0 notice)');
  const geist = byName[ASSETS['@bake-native/core'][0].name];
  assert.equal(geist.license, 'OFL-1.1');
  assert.match(geist.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(geist.where, ['@bake-native/core/fonts/Geist-Variable.ttf']);
  assert.match(geist.texts[0].text, /SIL OPEN FONT LICENSE/);
  const icons = byName['Material Icons and Material Symbols (24x24 SVG path data)'];
  assert.deepEqual(icons.where, ['app.hbc (@bake-native/core/src/tab-icons.js)']);
  assert.ok(
    icons.texts.some((x) => /Apache License/.test(x.text)),
    'the Apache-2.0 text bake-native ships (licenses/)',
  );
  // A bundle without the font or the icons does not list them.
  const plain = bundleComponents([join(core, 'src/host-runtime.js')], { root: app, where: 'app.hbc' }).components;
  assert.deepEqual(
    plain.map((c) => c.name),
    ['@bake-native/core'],
  );
});

test("the app's own entries (bake.config.ts notices): checked, with their license text", (t) => {
  const app = tempDir(t);
  put(app, 'licenses/vendor.txt', mit('Vendor'));
  put(app, 'licenses/empty.txt', '  \n');
  assert.deepEqual(appEntries(undefined, app), []);
  const [entry] = appEntries(
    [{ name: 'Vendor SDK', version: '3.1', license: 'MIT', url: 'https://example.com', file: 'licenses/vendor.txt' }],
    app,
  );
  assert.deepEqual(
    { ...entry, texts: entry.texts.map((x) => x.title) },
    {
      name: 'Vendor SDK',
      version: '3.1',
      license: 'MIT',
      url: 'https://example.com',
      where: ['the app'],
      texts: ['licenses/vendor.txt'],
    },
  );
  assert.throws(() => appEntries({ name: 'x' }, app), /must be a list/);
  assert.throws(
    () =>
      appEntries(
        [
          { name: 'A', license: 'MIT', file: 'licenses/missing.txt' },
          { license: 'MIT', file: 'licenses/vendor.txt', extra: 1 },
          { name: 'C', license: 'MIT', file: 'licenses/empty.txt' },
        ],
        app,
      ),
    (e) => {
      assert.match(e.message, /notices\[0\] \(A\): file licenses\/missing\.txt not found/);
      assert.match(e.message, /notices\[1\]: unknown key extra/);
      assert.match(e.message, /notices\[1\]: name is required/);
      assert.match(e.message, /notices\[2\] \(C\): licenses\/empty\.txt is empty/);
      return true;
    },
  );
  // An entry with a bundled package's name and version gives that package the license text it lacks.
  const merged = mergeComponents([component('pkg', { texts: [] })], [component('pkg', { where: ['the app'] })]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].where, ['x', 'the app']);
  assert.equal(merged[0].texts.length, 1);
});

test('the written notices: the text lists every component of the JSON, identical license texts once', (t) => {
  const dir = tempDir(t);
  const components = mergeComponents(
    [component('b'), component('a', { texts: [{ title: 'LICENSE', text: mit('b') }] })],
    placedAt([component('rt')], 'BakeNativeAppKit.framework'),
  );
  const { txt, json } = writeOutputNotices(dir, { title: 'My App (macOS)', generator: 'bake test', components });
  const text = readFileSync(txt, 'utf8');
  assert.match(
    text,
    /^THIRD-PARTY NOTICES: My App \(macOS\)\nGenerated by bake test from the components in this output\. Do not edit\.\n/,
  );
  assert.match(
    text,
    /\n- a 1\.0\.0 \[MIT\]: x\n- b 1\.0\.0 \[MIT\]: x\n- rt 1\.0\.0 \[MIT\]: BakeNativeAppKit\.framework\n/,
  );
  assert.equal(text.split(mit('b').trim()).length - 1, 1, 'the text a and b share is printed once');
  assert.equal(renderOutput({ title: 'My App (macOS)', generator: 'bake test', components }), text);
  assert.deepEqual(readNoticesJson(json), components);
  assert.deepEqual(checkOutputNotices(dir), []);
  assert.throws(() => readNoticesJson(join(dir, 'missing.json')), /cannot be read/);
});

/** An output directory with `files`, and notices listing `listed`. */
function output(t, files, listed, { notices = true } = {}) {
  const dir = tempDir(t);
  for (const f of files) {
    if (f.endsWith('/')) mkdirSync(join(dir, f), { recursive: true });
    else put(dir, f, f.endsWith('manifest.json') ? JSON.stringify({ react: '19.3.1' }) : '');
  }
  const at = notices === true ? dir : join(dir, notices || '');
  if (notices !== false)
    writeOutputNotices(at, { title: 't', generator: 'g', components: listed.map((n) => component(n)) });
  return { dir, at };
}
const RUNTIME = [REQUIRED.bakeNative, REQUIRED.hermes, REQUIRED.rustStd];

test("each output's layout: what it contains decides what its notices must list", (t) => {
  const layouts = {
    // bake package --standalone --target mac: the notices in Contents/Resources.
    'macOS .app (prebuilt runtime)': {
      files: [
        'App.app/Contents/MacOS/App',
        'App.app/Contents/Frameworks/BakeNativeAppKit.framework/',
        'App.app/Contents/Resources/App_App.bundle/Contents/Resources/Bundle/manifest.json',
      ],
      at: 'App.app/Contents/Resources',
      needs: [...RUNTIME, 'react'],
    },
    'macOS .app (checkout)': {
      files: ['App.app/Contents/MacOS/App', 'App.app/Contents/Frameworks/hermesvm.framework/'],
      at: 'App.app/Contents/Resources',
      needs: RUNTIME,
    },
    // bake package --standalone --target windows: next to the executable.
    'Windows package': {
      files: [
        'App.exe',
        'hermesvm.dll',
        'bakenative_hermes.dll',
        'msvcp140.dll',
        'vcruntime140.dll',
        'vcruntime140_1.dll',
        'bundle/fonts/Geist-Variable-0a1b2c3d.ttf',
      ],
      at: '',
      needs: [...RUNTIME, REQUIRED.vcRuntime, REQUIRED.geist],
    },
    // tools/build-android-aar: an asset of the AAR (assets/bakenative-runtime/).
    'Android runtime AAR': {
      files: ['jni/arm64-v8a/libbakenative.so', 'jni/x86_64/libbakenative.so', 'classes.jar'],
      at: 'assets/bakenative-runtime',
      needs: [...RUNTIME, REQUIRED.libcxx],
    },
    // bake build --xcframework: at the Swift package's root.
    'Swift package': {
      files: ['BakeNative.xcframework/macos-arm64/BakeNativeAppKit.framework/', 'App.xcframework/'],
      at: '',
      needs: RUNTIME,
    },
    // bake build --target web: next to index.html.
    'web build': {
      files: ['index.html', 'assets/index-abc.js', 'assets/GeistMono-Variable-x1.ttf'],
      at: '',
      needs: [REQUIRED.geist],
    },
  };
  for (const [name, { files, at, needs }] of Object.entries(layouts)) {
    const { dir } = output(t, files, needs, { notices: at || true });
    assert.deepEqual(
      expectedComponents(dir)
        .map((e) => e.component)
        .sort(),
      [...needs].sort(),
      name,
    );
    assert.deepEqual(checkOutputNotices(dir, { at: join(dir, at) }), [], name);
    // A component the output contains but the notices leave out fails, naming why it is needed.
    for (const dropped of needs) {
      const partial = output(
        t,
        files,
        needs.filter((n) => n !== dropped),
        { notices: at || true },
      );
      assert.match(
        checkOutputNotices(partial.dir, { at: join(partial.dir, at) }).join('\n'),
        new RegExp(`${dropped.replace(/[()+]/g, '\\$&')} is not listed \\(the output has `),
        `${name} without ${dropped}`,
      );
    }
    // No notices at all fails.
    const none = output(t, files, needs, { notices: false });
    assert.match(
      checkOutputNotices(none.dir, { at: join(none.dir, at) }).join('\n'),
      new RegExp(`${NOTICES} is missing`),
      name,
    );
  }
});

test('a damaged notices file fails the check', (t) => {
  const { dir } = output(t, ['hermesvm.dll'], RUNTIME);
  // The text no longer lists a component of the JSON.
  writeFileSync(
    join(dir, NOTICES),
    readFileSync(join(dir, NOTICES), 'utf8').replace(`- ${REQUIRED.hermes} 1.0.0 [MIT]: x\n`, ''),
  );
  assert.match(
    checkOutputNotices(dir).join('\n'),
    /THIRD_PARTY_NOTICES\.txt does not list Hermes JavaScript engine \(with JSI\) 1\.0\.0/,
  );
  // A component without a license text.
  const doc = JSON.parse(readFileSync(join(dir, NOTICES_JSON), 'utf8'));
  doc.components[0].texts = [];
  writeFileSync(join(dir, NOTICES_JSON), JSON.stringify(doc));
  assert.match(checkOutputNotices(dir).join('\n'), /: no license text/);
  writeFileSync(join(dir, NOTICES_JSON), '{"format":0}');
  assert.match(checkOutputNotices(dir).join('\n'), /is not a THIRD_PARTY_NOTICES\.json/);
});

test('the bundle files a Swift package and an app framework carry include the notices', async () => {
  const { BUNDLE_FILES } = await import('../src/xcframework.ts');
  assert.ok(BUNDLE_FILES.includes(NOTICES) && BUNDLE_FILES.includes(NOTICES_JSON));
  // The generated hosts copy them with the bundle.
  const createTemplates = join(core, '../create-bake-app/templates/base');
  assert.match(
    readFileSync(join(createTemplates, 'ios/build.sh'), 'utf8'),
    /dist\/ios\/THIRD_PARTY_NOTICES\.txt dist\/ios\/THIRD_PARTY_NOTICES\.json/,
  );
  assert.match(
    readFileSync(join(createTemplates, 'android/app/build.gradle.kts'), 'utf8'),
    /include\([^)]*"THIRD_PARTY_NOTICES\.\*"\)/,
  );
  // The published package ships the license texts an app build reads (notices.ts is bundled into dist/).
  assert.ok(JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8')).files.includes('licenses'));
});

test("a Swift package reads the runtime's notices from each framework the xcframework has", async (t) => {
  const { runtimeNoticeFiles } = await import('../src/xcframework.ts');
  const dir = tempDir(t);
  const xcf = join(dir, 'BakeNative.xcframework');
  // macOS: Versions/A/Resources (through the Resources link); iOS: the flat framework.
  writeOutputNotices(join(xcf, 'macos-arm64/BakeNativeAppKit.framework/Resources'), {
    title: 'mac',
    generator: 'g',
    components: RUNTIME.map((n) => component(n)),
  });
  writeOutputNotices(join(xcf, 'ios-arm64/BakeNativeKit.framework'), {
    title: 'ios',
    generator: 'g',
    components: RUNTIME.map((n) => component(n)),
  });
  mkdirSync(join(xcf, 'ios-arm64-simulator/BakeNativeKit.framework'), { recursive: true });
  const [mac] = runtimeNoticeFiles(xcf, ['mac']);
  assert.equal(mac.framework, 'BakeNativeAppKit.framework');
  assert.deepEqual(
    readNoticesJson(mac.file).map((c) => c.name),
    [...RUNTIME].sort(),
  );
  assert.equal(runtimeNoticeFiles(xcf, ['ios'])[0].framework, 'BakeNativeKit.framework');
  // A runtime built without them fails the package build, naming the fix.
  assert.throws(
    () => runtimeNoticeFiles(xcf, ['ios', 'ios-sim']),
    /\(ios-sim\) carries no THIRD_PARTY_NOTICES\.json: rebuild the runtime/,
  );
});
