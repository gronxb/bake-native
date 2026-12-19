// node --test tests/fail-closed        (also run by tools/check.ts; runs on macOS and Windows)
//
// Fail closed. Each fixture is one unsupported input and names the error it must cause:
//   css/<id>.css        `/* expect: <id> */` (optional `target: ios` or `target: ios, mac, web`), linted by bake-css-lint
//   apps/<name>/src     `// expect: <ids>` (optional `// target: android`, `// bake: yes`: the first
//                       screen baked too), built with `bake build --json`
//                       (with the app's native/, package.json and bake.config.ts when it has them)
// plus: platform files (platform-files.ts), supported inputs and every escape hatch build clean, the generated support list and
// native-globals.d.ts are up to date, the Hermes globals match the list, and the native type
// definitions reject the DOM.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { fileURLToPath } from 'node:url';
import './renderers.ts';
import './platform-files.ts';
import { SUPPORT, allowed, globalAllowed } from '../../packages/compiler/src/index.ts';
import * as bakeCore from '../../packages/cli/dist/internal.js';
const { defaultHermesc, nativeTool } = bakeCore as any;
import { copyBundleFiles } from '../../packages/cli/src/xcframework.ts';
import { FIX, generated } from '../../tools/native-support.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const bake = join(repo, 'packages/cli/dist/bake.js');

const header = (text, key) => text.match(new RegExp(`${key}:\\s*([^*\\n]+)`))?.[1].trim();
const expected = (text) => {
  const e = header(text, 'expect');
  return e === '(none)'
    ? []
    : e
        .split(/[\s,]+/)
        .filter(Boolean)
        .sort();
};

test('every CSS fixture fails with its rule (and clean.css passes)', () => {
  const files = readdirSync(join(here, 'css')).filter((f) => f.endsWith('.css'));
  const byTarget = new Map();
  for (const f of files) {
    const text = readFileSync(join(here, 'css', f), 'utf8');
    // `target: ios, mac, android` lints the fixture once per target; `web` lints it with no
    // native target.
    for (const t of (header(text, 'target') ?? 'windows').split(/[\s,]+/).filter(Boolean)) {
      if (!byTarget.has(t)) byTarget.set(t, []);
      byTarget.get(t).push({ file: f, line: 1, css: text });
    }
  }
  const lint = nativeTool('bake-css-lint');
  for (const [target, sources] of byTarget) {
    // Each file on its own, so custom properties of one fixture do not reach another.
    for (const s of sources) {
      const input = { sources: [s], ...(target === 'web' ? {} : { target }) };
      const out = JSON.parse(execFileSync(lint, { input: JSON.stringify(input), encoding: 'utf8' }));
      const ids = [...new Set(out.filter((d) => !allowed(s.css, d.line, d.id)).map((d) => d.id))].sort();
      assert.deepEqual(ids, expected(s.css), `${s.file} (${target}): ${out.map((d) => d.message).join('\n')}`);
      for (const d of out) {
        assert.match(
          d.message,
          /is not supported on native targets: .+\. Instead: .+ \(css-[a-z0-9-]+\)\.$/,
          d.message,
        );
        assert.equal(d.line >= 1 && d.column >= 1, true);
      }
    }
  }
  // Every CSS rule the lint can report on a stylesheet has a fixture.
  const features = JSON.parse(execFileSync(lint, ['--supported-features'], { encoding: 'utf8' }));
  const treeOnly = new Set([
    'css-inline-formatting',
    'css-inline-isolate',
    'css-inline-relative',
    'css-inline-percent-edge',
    'css-inline-static-position',
    'css-inline-white-space',
    // These need the element's children (tree checks at build time, not a lone stylesheet).
    'css-line-clamp-content',
    'css-text-overflow-inline',
    'css-overflow-wrap-inline',
    'css-line-clamp-align',
    'css-text-overflow-wrap',
    'css-text-overflow-bidi',
    'css-pseudo-native-control',
    'css-appearance-select',
  ]);
  for (const r of features.rules) {
    if (treeOnly.has(r.id)) continue;
    assert.ok(files.includes(`${r.id}.css`), `no fixture for ${r.id} (tests/fail-closed/css/${r.id}.css)`);
  }
});

/** Builds one fixture app in a temp copy: { ok, ids, diagnostics }. */
function buildFixture(name: string, { linkRoot = false } = {}): Promise<any> {
  const src = join(here, 'apps', name);
  const text = readFileSync(join(src, 'src/App.tsrx'), 'utf8');
  const target = header(text, 'target') ?? 'windows';
  const work = mkdtempSync(join(tmpdir(), `bake-fail-closed-${name}-`));
  const root = linkRoot ? join(work, 'app') : work;
  if (linkRoot) mkdirSync(root);
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  cpSync(join(src, 'src'), join(root, 'src'), { recursive: true });
  // An app's own native views (native/views/*.view.json), its package.json "bakenative".views and
  // its bake.config.ts (android.minSdk).
  for (const extra of ['native', 'package.json', 'bake.config.ts']) {
    if (existsSync(join(src, extra))) cpSync(join(src, extra), join(root, extra), { recursive: true });
  }
  const entry = linkRoot ? join(work, 'linked-app') : root;
  if (linkRoot) symlinkSync(root, entry, 'junction');
  return new Promise((done) => {
    const child = spawn(process.execPath, [bake, 'build', '--root', entry, '--target', target, '--json'], {
      cwd: repo,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '',
      err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', () => {
      rmSync(work, { recursive: true, force: true });
      let report;
      try {
        report = JSON.parse(out);
      } catch {
        return done({ name, target, text, error: `no JSON report:\n${out}\n${err}` });
      }
      const r = report.targets[target];
      done({
        name,
        target,
        text,
        ok: r.ok,
        ids: [...new Set((r.errors ?? []).map((e) => e.id))].sort(),
        errors: r.errors ?? [],
        diagnostics: r.diagnostics ?? [],
      });
    });
  });
}

test('an unsupported Intl member points to the source relative to a linked app root', async () => {
  const r = await buildFixture('intl-unsupported', { linkRoot: true });
  const error = r.errors?.find((e) => e.id === 'intl-unsupported');
  assert.ok(error, r.error ?? r.diagnostics?.join('\n'));
  assert.deepEqual([error.file, error.line, error.column], ['src/App.tsrx', 5, 24]);
});

test('every app fixture fails with its errors (and escape-hatches builds clean)', async () => {
  nativeTool('bake-css-lint'); // build once before the parallel builds
  const names = readdirSync(join(here, 'apps'));
  // The first build alone: `bake build` runs `cargo build` for its own native tools (with its own
  // flags), and parallel cargo runs can relink a tool while another build executes it (seen as a
  // flaky fixture failure on macOS). Once built, the rest only get "Finished".
  const results = names.length ? [await buildFixture(names[0])] : [];
  const rest = names.slice(1);
  for (let i = 0; i < rest.length; i += 6)
    results.push(...(await Promise.all(rest.slice(i, i + 6).map((name) => buildFixture(name)))));
  // Every fixture that does not build as expected, not only the first: one regression often
  // breaks several (e.g. both ui-*-windows apps when the platform tab bar stays in the bundle).
  const mismatched = results.filter(
    (r) =>
      r.error !== undefined ||
      JSON.stringify(r.ids) !== JSON.stringify(expected(r.text)) ||
      r.ok !== (expected(r.text).length === 0),
  );
  assert.deepEqual(
    mismatched.map((r) => r.name),
    [],
    mismatched
      .map(
        (r) =>
          `${r.name} (${r.target}): expected [${expected(r.text).join(', ')}], got ${r.error ?? `[${r.ids.join(', ')}]`}\n${(r.diagnostics ?? []).join('\n')}`,
      )
      .join('\n'),
  );
  for (const r of results) {
    for (const e of r.errors) {
      assert.ok(e.file && e.line >= 1, `${r.name}: ${JSON.stringify(e)}`);
      // @bake-native/octane/ui scope findings name their rule only.
      if (e.id.startsWith('ui-')) {
        assert.match(e.message, /\((ui-[\w-]+)\)\.$/, e.message);
        continue;
      }
      // The message ends with its rule id; rules no longer carry tracker ids.
      assert.match(e.message, /\([\w-]+\)\.$/, e.message);
      assert.equal(e.ticket, undefined);
    }
  }
  for (const tag of ['div', 'span', 'table', 'fieldset']) {
    const result = results.find((r) => r.name === 'element-' + tag);
    assert.equal(result.errors[0].id, 'element-' + tag);
    assert.ok(result.errors[0].message.includes('<' + tag + '>'));
    assert.equal(result.errors[0].file, 'src/App.tsrx');
  }
  const scroll = results.find((r) => r.name === 'element-scroll-write');
  assert.deepEqual(
    scroll.errors.map((e) => [e.file, e.line, /element's `(\w+)`/.exec(e.message)?.[1]]),
    [
      ['src/App.tsrx', 10, 'scrollTop'],
      ['src/App.tsrx', 11, 'scrollLeft'],
    ],
  );
  assert.match(scroll.errors[0].message, /read-only.*import\.meta\.env\.BAKE_TARGET/);
  // @bake-native/octane/ui findings point at the source line of the import / prop.
  const ui = results.find((r) => r.name === 'ui-prop');
  assert.deepEqual([ui.errors[0].file, ui.errors[0].line], ['src/App.tsrx', 7]);
  const missing = results.find((r) => r.name === 'ui-component');
  assert.deepEqual([missing.errors[0].file, missing.errors[0].line], ['src/App.tsrx', 4]);
  // @bake-native/octane/ui/swift-ui on Android / Windows: one finding per rendered component, at its line
  // (not dozens inside the library), naming the Universal way out.
  const swift = results.find((r) => r.name === 'ui-swift-ui-android');
  assert.deepEqual(
    swift.errors.map((e) => `${e.file}:${e.line}`),
    ['src/App.tsrx:8', 'src/App.tsrx:9', 'src/App.tsrx:10'],
  );
  assert.match(
    swift.errors[0].message,
    /^`<Host>` of `@bake-native\/octane\/ui\/swift-ui` is not supported on android: .* Instead: the Universal components of `@bake-native\/octane\/ui`/,
  );
  const swiftProp = results.find((r) => r.name === 'ui-swift-ui-prop');
  assert.deepEqual([swiftProp.errors[0].file, swiftProp.errors[0].line], ['src/App.tsrx', 8]);
  // A baked first screen refuses runtime values at the line that reads them, naming the value
  // (packages/core/src/first-screen.js, through the bundle's source map).
  for (const [name, line, value] of [
    ['first-screen-date', 6, 'Date.now()'],
    ['first-screen-random', 5, 'Math.random()'],
    ['first-screen-intl', 6, 'Intl.NumberFormat'],
    ['first-screen-props', 6, 'host.props.name'],
    ['first-screen-crypto', 5, 'crypto.randomUUID()'],
    ['first-screen-alert', 5, 'alert()'],
    ['first-screen-locale-compare', 6, 'String.prototype.localeCompare()'],
  ]) {
    const r = results.find((x) => x.name === name);
    assert.deepEqual(
      [r.errors[0].file, r.errors[0].line],
      ['src/App.tsrx', line],
      `${name}: ${JSON.stringify(r.errors[0])}`,
    );
    assert.ok(r.errors[0].message.includes(`the first render reads ${value}`), r.errors[0].message);
  }
  assert.match(
    results.find((x) => x.name === 'first-screen-locale-compare').errors[0].message,
    /a code point comparison/,
  );
  // An Intl member Hermes does not have, on iOS too, names an alternative.
  const plural = results.find((r) => r.name === 'intl-unsupported');
  assert.deepEqual([plural.errors[0].file, plural.errors[0].line, plural.errors[0].column], ['src/App.tsrx', 5, 24]);
  assert.match(
    plural.errors[0].message,
    /^`Intl\.PluralRules` is not supported on ios: .* Instead: choose the plural form/,
  );
  // One bake reports every read, each at its line, with the components on the way to it.
  const many = results.find((r) => r.name === 'first-screen-many');
  assert.deepEqual(
    many.errors.map((e) => `${e.file}:${e.line} ${e.message.split('\n')[0]}`),
    [
      'src/App.tsrx:7 the first render reads host.props.name',
      'src/App.tsrx:12 the first render reads Math.random()',
      'src/App.tsrx:13 the first render reads Date.now()',
    ],
  );
  assert.match(
    many.errors[0].message,
    /\n    7 \|   const name = host\.props\.name \?\? 'there';\n +\| +\^+\n  in Greeting\n/,
  );
  assert.match(many.errors[1].message, /\n  in App\n/);
  // Root props without a default: a destructured key at its line, a key read whole at the read.
  const noDefault = results.find((r) => r.name === 'first-screen-prop-default');
  assert.deepEqual(
    noDefault.errors.map((e) => `${e.file}:${e.line}`),
    ['src/App.tsrx:5'],
  );
  assert.match(noDefault.errors[0].message, /^the root component's prop name has no default/);
  assert.match(noDefault.errors[0].message, /export function App\(\{ name = … \}\)/);
  const readWhole = results.find((r) => r.name === 'first-screen-prop-read');
  assert.deepEqual(
    readWhole.errors.map((e) => `${e.file}:${e.line} ${e.message.split('\n')[0]}`),
    ['src/App.tsrx:6 the first render reads props.name'],
  );
  // Static findings point at the fixture's own lines (not the bundle).
  const iframe = results.find((r) => r.name === 'element-iframe');
  assert.deepEqual([iframe.errors[0].file, iframe.errors[0].line], ['src/App.tsrx', 4]);
  const doc = results.find((r) => r.name === 'global-document');
  assert.deepEqual([doc.errors[0].file, doc.errors[0].line], ['src/App.tsrx', 4]);
  // A system module without a host implementation points at the app's import of it.
  // filter: blur() / drop-shadow() at android.minSdk 29 builds cleanly now (software-rasterized).
  const sdk29 = results.find((r) => r.name === 'effects-android-min-sdk-29');
  assert.equal(sdk29.ok, true, sdk29.errors.map((e) => e.message).join('\n'));
  assert.equal(sdk29.errors.length, 0, sdk29.errors.map((e) => e.message).join('\n'));
  // An old system module subpath points at the app's import of it; a module without an
  // implementation for the target points at the live call.
  const clip = results.find((r) => r.name === 'subpath-clipboard');
  assert.deepEqual([clip.errors[0].file, clip.errors[0].line], ['src/App.tsrx', 5]);
  const haptics = results.find((r) => r.name === 'module-haptics');
  assert.deepEqual([haptics.errors[0].file, haptics.errors[0].line], ['src/App.tsrx', 7]);
});

function buildApp(t) {
  const root = mkdtempSync(join(tmpdir(), 'bake-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  const source = (text) => writeFileSync(join(root, 'src/App.tsrx'), text);
  const run = (command, targets) => {
    const r = spawnSync(process.execPath, [bake, command, '--root', root, '--target', targets, '--json'], {
      encoding: 'utf8',
      cwd: repo,
      maxBuffer: 16 << 20,
    });
    assert.ok(r.stdout, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.equal(r.status, report.ok ? 0 : 1, r.stderr);
    return report;
  };
  return { root, source, run };
}

test('both adapters report invalid SafeAreaView edges where the array is written', (t) => {
  for (const [adapter, file, source] of [
    ['react', 'App.tsx', "export default function App() { return <SafeAreaView edges={['top', 'start']} />; }"],
    ['octane', 'App.tsrx', "export function App() @{ <SafeAreaView edges={['top', 'start']} /> }"],
  ]) {
    const { root, run } = buildApp(t);
    writeFileSync(join(root, 'src', file), `import { SafeAreaView } from '@bake-native/${adapter}';\n${source}\n`);
    const { errors } = run('check', 'mac').targets.mac;
    assert.equal(errors.length, 1, JSON.stringify(errors));
    const [error] = errors;
    assert.deepEqual([error.id, error.file, error.line], ['safe-area-edges', `src/${file}`, 2]);
    assert.match(
      error.message,
      /\[safe-area-edges\] Use an edges array containing only "top", "right", "bottom", or "left"/,
    );
  }
});

for (const [renderer, file, component] of [
  ['octane', 'App.tsrx', 'export function App() @{ <bake-text>{dir()}</bake-text> }'],
  ['react', 'App.tsx', 'export function App() { return <bake-text>{dir()}</bake-text>; }'],
]) {
  test(`importing a locale helper from the package root adds no unused ${renderer} code`, (t) => {
    const { root, run } = buildApp(t);
    const bytes = (entry) => {
      writeFileSync(join(root, 'src', file), `import { dir } from ${JSON.stringify(entry)};\n${component}`);
      const result = run('build', 'web');
      assert.ok(result.ok, JSON.stringify(result.targets));
      const assets = join(root, 'dist/web/assets');
      return readdirSync(assets)
        .filter((file) => file.endsWith('.js'))
        .reduce((total, file) => total + readFileSync(join(assets, file)).length, 0);
    };
    const direct = bytes(join(repo, 'packages/core/src/locale.js').replaceAll('\\', '/'));
    assert.ok(direct > 0);
    assert.equal(bytes('@bake-native/core'), direct);
    assert.equal(bytes(`@bake-native/${renderer}`), direct);
  });
}

test('Strong publishes only native frames that the device VM adopts, across targets and locales', (t) => {
  const { root, source, run } = buildApp(t);
  const config = join(root, 'bake.config.ts');
  writeFileSync(
    config,
    "export default { compiler: { strong: true }, targets: ['mac', 'ios'], locales: ['en', 'ko'] };",
  );
  source("export function App({ name = 'Guest' }) @{ <bake-text>{name + new Date(0).getUTCHours()}</bake-text> }");
  const built = run('build', 'mac,ios');
  assert.ok(built.ok, JSON.stringify(built.targets));
  const files = ['mac', 'ios'].flatMap((target) =>
    ['app.hbc', 'app.baked', 'app.ko.baked', 'manifest.json'].map((name) => {
      const path = join(root, 'dist', target, name);
      assert.equal(built.targets[target].artifacts[name], path);
      return path;
    }),
  );
  const original = files.map((p) => readFileSync(p));
  const resources = join(root, 'BakeNativeApp');
  mkdirSync(resources);
  copyBundleFiles(join(root, 'dist/ios'), resources);
  for (const name of ['app.baked', 'app.ko.baked']) {
    assert.deepEqual(readFileSync(join(resources, name)), readFileSync(join(root, 'dist/ios', name)));
  }
  source(
    "import { locale } from '@bake-native/octane'; export function App() @{ if (import.meta.env.BAKE_TARGET === 'ios' && locale() === 'ko') throw new Error('no Korean screen'); <bake-text>Updated</bake-text> }",
  );
  const failed = run('build', 'mac,ios');
  assert.equal(failed.ok, false);
  assert.match(failed.targets.ios.diagnostics.join(' '), /ios.*ko[\s\S]*no Korean screen/);
  assert.deepEqual(
    files.map((p) => readFileSync(p)),
    original,
  );
  for (const [expression, reason] of [
    ['Date.now()', 'Date.now()'],
    ['new Date(0).getHours()', 'getHours()'],
  ]) {
    source(`const first = ${expression}; export function App() @{ <bake-text>{first}</bake-text> }`);
    const report = run('build', 'mac');
    assert.equal(report.ok, false);
    assert.ok(report.targets.mac.errors.some((e) => e.file === 'src/App.tsrx' && e.message.includes(reason)));
  }
  source(
    "import { NativeModuleRegistry } from '@bake-native/octane'; export function App() @{ <bake-text>{NativeModuleRegistry.get('AppInfo') ? 'yes' : 'no'}</bake-text> }",
  );
  const registryRead = run('build', 'mac');
  assert.ok(
    registryRead.targets.mac.errors.some(
      (e) => e.file === 'src/App.tsrx' && e.message.includes("hasNative('AppInfo')"),
    ),
  );
  // This feature has no time/randomness trap. Only the independent device commit catches it.
  source(
    "const raf = typeof requestAnimationFrame === 'function'; export function App() @{ <bake-text>{raf ? 'frame clock' : 'no frame clock'}</bake-text> }",
  );
  assert.match(
    run('build', 'mac').targets.mac.diagnostics.join(' '),
    /first-screen-mismatch.*no frame clock.*frame clock/,
  );
  writeFileSync(config, "export default { bake: false, targets: ['mac'] };");
  writeFileSync(join(root, 'package.json'), '{"octane":{"strong":true}}');
  assert.match(run('build', 'mac').targets.mac.diagnostics.join(' '), /bake: false conflicts/);
  assert.match(run('check', 'mac').targets.mac.diagnostics.join(' '), /bake: false conflicts/);
});

test('a mobile-only module fails at live required calls and permits a guarded desktop fallback', (t) => {
  const { root, source, run } = buildApp(t);
  const dest = join(root, 'native/share');
  mkdirSync(dest, { recursive: true });
  for (const file of ['Share.native.ts', 'Share.ios.swift', 'Share.kt'])
    cpSync(join(repo, 'registry/modules/share', file), join(dest, file));
  const app = (body) =>
    source(`import { NativeModuleRegistry as registry } from '@bake-native/octane';
export function App() @{ const go = () => { ${body} }; <bake-container onClick={go}>Share</bake-container> }`);
  const call = "registry.getEnforcing('Share').share({ title: 'Hi' });";
  app(call);
  const required = run('check', 'ios,android,mac,windows,web');
  for (const target of ['ios', 'android']) assert.equal(required.targets[target].ok, true);
  for (const target of ['mac', 'windows', 'web']) assert.equal(required.targets[target].errors[0].id, 'module-share');
  app("const share = registry.get('Share'); if (!share) return; share.share({ title: 'Hi' });");
  const fallback = run('build', 'mac,windows,web');
  assert.ok(fallback.ok, JSON.stringify(fallback.targets));
  for (const target of ['mac', 'windows']) {
    assert.deepEqual(fallback.targets[target].requires.modules, []);
    assert.deepEqual(fallback.targets[target].registration.appModules, []);
  }
  // Octane captures the registry by identity in a keyed row's memo dependencies.
  source(`import { NativeModuleRegistry } from '@bake-native/octane';
import { useState } from 'octane';
export function App() @{
  const [picked, setPicked] = useState('first');
  <bake-container>@for (const item of ['first', 'second']; key item) {
    <bake-container aria-pressed={item === picked} onClick={() => {
      setPicked(item);
      NativeModuleRegistry.get('Share')?.share({ title: item });
    }}>{item}</bake-container>
  }</bake-container>
}`);
  const rows = run('build', 'mac');
  assert.ok(rows.ok, JSON.stringify(rows.targets));
  assert.deepEqual(rows.targets.mac.requires.modules, []);
  app(`registry.get('Share')?.share({ title: 'Hi' }); ${call}`);
  assert.equal(run('check', 'windows').targets.windows.errors[0].id, 'module-share');
  app(`if (import.meta.env.BAKE_TARGET === 'ios') { ${call} }`);
  const desktop = run('build', 'mac');
  assert.ok(desktop.ok, JSON.stringify(desktop.targets));
  assert.deepEqual(desktop.targets.mac.requires.modules, []);
  writeFileSync(
    join(root, 'src/fallback.js'),
    "import { NativeModuleRegistry } from '@bake-native/octane'; export function run() { NativeModuleRegistry.getEnforcing('Share').share({ title: 'mobile only' }); }",
  );
  app(
    `const share = registry.get('Share'); if (share) { share.share({ title: 'Hi' }); } else import('./fallback').then((m) => m.run());`,
  );
  assert.equal(run('check', 'web').targets.web.errors[0].file, 'src/fallback.js');
});

test('an iOS package omits signatures for its guarded Android-only module', (t) => {
  const { root, source, run } = buildApp(t);
  const dir = join(root, 'native/scanner');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'Scanner.native.ts'),
    "import type { NativeModule } from '@bake-native/core'; export interface Scanner extends NativeModule { scan(): void; }",
  );
  writeFileSync(join(dir, 'Scanner.kt'), 'class Scanner : ScannerSpec() { override fun scan() {} }');
  writeFileSync(join(root, 'package.json'), '{"name":"scan","bakenative":{"package":{"name":"Scan"}}}');
  source(
    "import { NativeModuleRegistry } from '@bake-native/octane'; export function App() @{ <bake-container onClick={() => { NativeModuleRegistry.get('Scanner')?.scan(); }}>Scan</bake-container> }",
  );
  const build = run('build', 'ios');
  assert.ok(build.ok, JSON.stringify(build.targets));
  assert.deepEqual(build.targets.ios.requires.native, {});
  assert.deepEqual(build.targets.ios.registration.appModules, []);
});

test('a library with its own installed core retains native module checks and registration', (t) => {
  const { root, source, run } = buildApp(t);
  const feature = join(root, 'src/node_modules/gallery-feature');
  const core = join(feature, 'node_modules/@bake-native/core');
  const original = join(repo, 'packages/core');
  mkdirSync(core, { recursive: true });
  const pkg = JSON.parse(readFileSync(join(original, 'package.json'), 'utf8'));
  for (const file of ['package.json', ...pkg.files.filter((f) => !f.startsWith('!'))]) {
    // THIRD_PARTY_NOTICES.txt is written only when the package is packed (tools/release/third-party.ts).
    if (file === 'THIRD_PARTY_NOTICES.txt' && !existsSync(join(original, file))) continue;
    cpSync(join(original, file), join(core, file), { recursive: true });
  }
  // A local package patch moves the declaration lines relative to the CLI's own copy.
  const nativeFile = join(core, 'src/native.js');
  writeFileSync(nativeFile, '// Local installation\n' + readFileSync(nativeFile, 'utf8'));
  writeFileSync(
    join(feature, 'package.json'),
    JSON.stringify({ name: 'gallery-feature', type: 'module', exports: './index.js' }),
  );
  writeFileSync(
    join(feature, 'index.js'),
    `import { NativeModuleRegistry } from '@bake-native/core';
export function gallery() { return NativeModuleRegistry.get('GalleryScreen')?.route; }
export function scan() { return NativeModuleRegistry.getEnforcing('Scanner').scan(); }`,
  );
  for (const [name, member] of [
    ['GalleryScreen', 'readonly route: string;'],
    ['Scanner', 'scan(): void;'],
    ['Preview', 'readonly route: string;'],
  ]) {
    const dir = join(root, 'native', name.toLowerCase());
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, name + '.native.ts'),
      `import type { NativeModule } from '@bake-native/core'; export interface ${name} extends NativeModule { ${member} }`,
    );
  }
  writeFileSync(join(root, 'native/scanner/Scanner.kt'), 'class Scanner : ScannerSpec() { override fun scan() {} }');
  writeFileSync(
    join(root, 'src/native.js'),
    `export const NativeModuleRegistry = { get: () => ({ route: 'local' }) };
export function hasNative(name) { return name === 'Preview'; }`,
  );
  source(`import { gallery, scan } from 'gallery-feature';
import { NativeModuleRegistry } from './native.js';
export function App() @{ <bake-container onClick={() => {
  gallery();
  console.log(NativeModuleRegistry.get('Preview')?.route);
  if (import.meta.env.BAKE_TARGET === 'android') scan();
}}>Gallery</bake-container> }`);
  const ios = run('build', 'ios');
  assert.ok(ios.ok, JSON.stringify(ios.targets));
  assert.deepEqual(ios.targets.ios.requires.optionalNativeModules, ['GalleryScreen']);
  assert.deepEqual(ios.targets.ios.requires.nativeModules, []);
  assert.deepEqual(ios.targets.ios.registration.appModules, ['GalleryScreen']);

  source(`import { scan } from 'gallery-feature';
export function App() @{ <bake-container onClick={scan}>Scan</bake-container> }`);
  const unsupported = run('check', 'ios,web');
  for (const target of ['ios', 'web']) assert.equal(unsupported.targets[target].errors[0]?.id, 'module-scanner');
  const runtime = readFileSync(nativeFile, 'utf8');
  writeFileSync(nativeFile, runtime.replace('export function hasNative(', 'export { hasNative }; function hasNative('));
  assert.match(run('check', 'ios').targets.ios.diagnostics.join(' '), /Cannot identify the native exports/);
  writeFileSync(nativeFile, runtime);
  writeFileSync(join(core, 'package.json'), JSON.stringify({ ...pkg, version: '9.9.9' }));
  assert.match(run('check', 'ios').targets.ios.diagnostics.join(' '), /@bake-native\/core 9\.9\.9.*Install the same/);
});

test('the support list in the docs and native-globals.d.ts are generated from the current data', () => {
  for (const [path, text] of generated()) {
    assert.equal(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'), text, `${path} is out of date: run ${FIX}`);
  }
});

/** hermesc and bake-frame (Hermes), or null when this machine cannot run Hermes. */
function hermes() {
  const hermesc = defaultHermesc(); // bake build's lookup (BAKE_HERMESC, BAKE_HERMES_ARTIFACTS, ...)
  if (!hermesc || !existsSync(hermesc)) return null;
  return { hermesc, bake: nativeTool('bake-frame') };
}

function bakeProbeEnv() {
  const env = { ...process.env };
  if (process.platform === 'win32') {
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    const artifacts = process.env.BAKE_HERMES_ARTIFACTS ?? join(repo, 'native/hermes/artifacts');
    env[key] = `${join(artifacts, 'windows/x64')};${env[key] ?? ''}`;
  }
  return env;
}

test('SwiftUI controls send keyboard hints and accessible names in the first native commit', (t) => {
  const h = hermes();
  if (!h) return t.skip('hermesc is not built (pnpm hermes)');
  const { root, source, run } = buildApp(t);
  source(`import { Button, Host, TextField, accessibilityLabel } from '@bake-native/octane/ui/swift-ui';
export function App() @{
  <Host matchContents>
    <TextField placeholder="Website" autoCapitalize="none" autoCorrect={false} inputMode="url" enterKeyHint="go" />
    <Button systemImage="gearshape" modifiers={[accessibilityLabel('Settings')]} />
  </Host>
}`);
  const build = run('build', 'ios');
  assert.ok(build.ok, JSON.stringify(build.targets));
  const prelude = join(root, 'bake-prelude.hbc');
  execFileSync(h.hermesc, ['-emit-binary', '-out', prelude, join(repo, 'packages/core/src/bake-prelude.js')]);
  const batch = JSON.parse(
    execFileSync(h.bake, ['--first-commit', join(root, 'dist/ios/app.hbc')], {
      encoding: 'utf8',
      env: { ...bakeProbeEnv(), BAKE_FRAME_PRELUDE: prelude },
    }),
  );
  const field = batch.commands.find((command) => command.op === 'create' && command.type === 'swiftui-textfield');
  assert.deepEqual(field?.props, {
    placeholder: 'Website',
    text: '',
    autoCapitalize: 'none',
    autoCorrect: false,
    inputMode: 'url',
    enterKeyHint: 'go',
  });
  const button = batch.commands.find((command) => command.op === 'create' && command.type === 'swiftui-button');
  assert.deepEqual(button?.props.modifiers, [{ $type: 'accessibilityLabel', value: 'Settings' }]);
});

test('a failed first render cannot bake a batch the app already posted', (t) => {
  const h = hermes();
  if (!h) return t.skip('hermesc is not built (pnpm hermes)');
  const dir = mkdtempSync(join(tmpdir(), 'bake-frame-error-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'probe.js');
  const hbc = join(dir, 'probe.hbc');
  const batch = JSON.stringify({ renderer: 'octane-universal', version: 1, commands: [] });
  const posted = `__host.post('batch', ${JSON.stringify(batch)});`;
  const cause = 'device data is unavailable in the first render';
  const probe = (code) => {
    writeFileSync(source, code);
    execFileSync(h.hermesc, ['-emit-binary', '-out', hbc, source]);
    return spawnSync(h.bake, ['--first-commit', hbc], { encoding: 'utf8', env: bakeProbeEnv() });
  };
  const successful = probe(posted);
  assert.equal(successful.status, 0, successful.stderr);
  assert.equal(successful.stdout.trim(), batch);
  const failed = probe(`${posted} throw new Error(${JSON.stringify(cause)});`);
  assert.equal(failed.status, 1);
  assert.ok(failed.stderr.includes(cause), failed.stderr);
  assert.equal(failed.stdout, '');
});

test('a failed locale bake leaves no shippable native bundle', (t) => {
  const h = hermes();
  if (!h) return t.skip('hermesc is not built (pnpm hermes)');
  const root = mkdtempSync(join(tmpdir(), 'bake-frame-locale-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'bake.config.ts'),
    `
    import { defineConfig } from 'bake-native';
    export default defineConfig({ targets: ['mac'], locales: ['en', 'ko'] });
  `,
  );
  const build = (value) => {
    writeFileSync(
      join(root, 'src/App.tsrx'),
      `
      import { locale } from '@bake-native/octane';
      export function App() @{
        const text = locale() === 'ko' ? ${value} : 'Hello';
        <bake-text>{text}</bake-text>
      }
    `,
    );
    return spawnSync(process.execPath, [bake, 'build', '--root', root, '--target', 'mac', '--json'], {
      encoding: 'utf8',
      env: { ...bakeProbeEnv(), BAKE_HERMESC: h.hermesc, BAKE_FRAME: h.bake },
    });
  };
  const bundle = join(root, 'dist/mac');
  const pass = build("'안녕하세요'");
  assert.equal(pass.status, 0, pass.stdout + pass.stderr);
  assert.ok(existsSync(join(bundle, 'app.ko.baked')));

  const fail = build('String(Date.now())');
  assert.equal(fail.status, 1, fail.stdout + fail.stderr);
  const result = JSON.parse(fail.stdout).targets.mac;
  assert.equal(result.ok, false);
  assert.match(result.errors[0]?.message, /Date\.now\(\).*ko/s);
  assert.equal(existsSync(bundle), false, 'a failed locale bake left a partial native bundle');
});

test('a requested bake records the render without running effects', (t) => {
  const h = hermes();
  if (!h) return t.skip('hermesc is not built (pnpm hermes)');
  const root = mkdtempSync(join(tmpdir(), 'bake-frame-effects-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'src/App.tsrx'),
    `
    import { useEffect, useLayoutEffect, useInsertionEffect } from 'octane';
    export function App() @{
      useInsertionEffect(() => { throw new Error('runtime insertion effect'); });
      useLayoutEffect(() => { throw new Error('runtime layout effect'); });
      useEffect(() => { throw new Error('runtime passive effect'); });
      <bake-text>Baked content</bake-text>
    }
  `,
  );
  const result = spawnSync(process.execPath, [bake, 'build', '--root', root, '--target', 'mac', '--json'], {
    encoding: 'utf8',
    env: { ...bakeProbeEnv(), BAKE_HERMESC: h.hermesc, BAKE_FRAME: h.bake },
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(JSON.parse(result.stdout).targets.mac.ok, true);
  const bundle = join(root, 'dist/mac');
  assert.equal(readFileSync(join(bundle, 'app.baked')).readUInt32LE(0), 0x4d52464f);
  // A direct bake-frame call gets the bake's traps as bake build hands them over (bake-prelude.js,
  // run before the app): without them a bake fails, its first render unchecked.
  const prelude = join(root, 'bake-prelude.hbc');
  execFileSync(h.hermesc, [
    '-Xes6-block-scoping',
    '-O',
    '-emit-binary',
    '-out',
    prelude,
    join(repo, 'packages/core/src/bake-prelude.js'),
  ]);
  const batch = execFileSync(h.bake, ['--first-commit', join(bundle, 'app.hbc')], {
    encoding: 'utf8',
    env: { ...bakeProbeEnv(), BAKE_FRAME_PRELUDE: prelude },
  });
  assert.match(batch, /Baked content/);
  const bare = spawnSync(h.bake, ['--first-commit', join(bundle, 'app.hbc')], {
    encoding: 'utf8',
    env: { ...bakeProbeEnv(), BAKE_FRAME_PRELUDE: '' },
  });
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /the bake prelude is not loaded/);
});

// Inputs the runtime accepts that are not on the support list: every global the real Hermes
// defines is either allowed or listed as unsupported, and every allowed Hermes global exists.
test('the Hermes globals match native-support.json', (t) => {
  const h = hermes();
  if (!h) return t.skip('hermesc is not built (pnpm hermes)');
  const dir = mkdtempSync(join(tmpdir(), 'bake-globals-'));
  writeFileSync(
    join(dir, 'probe.js'),
    `(function () { var names = Object.getOwnPropertyNames(globalThis);
__host.post('batch', JSON.stringify({ names: names, console: Object.getOwnPropertyNames(globalThis.console) })); })();`,
  );
  execFileSync(h.hermesc, ['-O', '-emit-binary', '-out', join(dir, 'probe.hbc'), join(dir, 'probe.js')]);
  const probe = JSON.parse(
    execFileSync(h.bake, ['--first-commit', join(dir, 'probe.hbc')], { encoding: 'utf8', env: bakeProbeEnv() }),
  );
  rmSync(dir, { recursive: true, force: true });
  const g = SUPPORT.globals;
  const known = (n) =>
    globalAllowed(n) ||
    g.hermesInternal.includes(n) ||
    n in g.unsupported ||
    n === 'Intl' ||
    n === '__host' ||
    n === '__bakeBaking' ||
    // Hermes built with Intl (Apple) also installs its Intl constructors as top-level globals.
    (probe.names.includes('Intl') && ['Collator', 'DateTimeFormat', 'NumberFormat'].includes(n));
  const unlisted = probe.names.filter((n) => !known(n));
  assert.deepEqual(unlisted, [], 'Hermes defines globals native-support.json does not classify');
  const missing = g.hermes.filter((n) => !probe.names.includes(n));
  assert.deepEqual(missing, [], 'native-support.json allows globals this Hermes does not define');
  assert.deepEqual(probe.console.sort(), [...g.console].sort());
});

test('the native type definitions reject what native does not have', (t) => {
  const tsc = join(repo, 'docs/node_modules/typescript/bin/tsc');
  if (!existsSync(tsc)) return t.skip('typescript is not installed (docs workspace)');
  const r = spawnSync(process.execPath, [tsc, '-p', join(here, 'types'), '--pretty', 'false'], { encoding: 'utf8' });
  const lines = readFileSync(join(here, 'types/native.ts'), 'utf8').split('\n');
  const want = lines.map((l, i) => (l.includes('// expect-error') ? i + 1 : 0)).filter(Boolean);
  const got = [...r.stdout.matchAll(/native\.ts\((\d+),\d+\): error/g)].map((m) => Number(m[1]));
  assert.deepEqual([...new Set(got)], want, r.stdout);
});
