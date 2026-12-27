// bake.config.ts: found at --root only, validated with the place of each problem, its targets the
// default of bake build / package / dev / check and the limit of --target; an app without one
// behaves as before. The library entry does not load the config loader.
//   node --test tests/bake-config/bake-config.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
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
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const core = join(repo, 'packages/core');
const pkg = join(repo, 'packages/cli');
const bake = join(pkg, 'dist/bake.js');
const apps = join(here, 'apps');

function run(args: string[], { env, cwd }: { env?: Record<string, any>; cwd?: string } = {}) {
  return spawnSync(process.execPath, [bake, ...args], {
    cwd: cwd ?? repo,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
    env: { ...process.env, ...env },
  });
}

/** A temporary app root with `files` ({ 'bake.config.ts': '...' }). */
function app(t: any, files: Record<string, string | Buffer> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bake-config-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

// An empty app gets past target selection and reaches the missing renderer entry or package metadata.
const NO_ENTRY = /Missing app entry/i;
const PAST_PACKAGE = /Missing app entry|has no "bakenative": \{ "package"/i;

test('without bake.config.* every command behaves as before', (t) => {
  const root = app(t);
  for (const target of ['web', 'windows', 'android', 'mac', 'ios']) {
    const r = run(['build', '--root', root, '--target', target]);
    assert.match(r.stderr, NO_ENTRY, target);
  }
  assert.match(run(['build', '--root', root]).stderr, NO_ENTRY);
  assert.match(run(['package', 'ios', '--root', root]).stderr, PAST_PACKAGE);
  assert.equal(existsSync(join(root, '.bake')), false);
});

test("a config in a parent directory is not the app's", (t) => {
  const parent = app(t, { 'bake.config.ts': "export default { targets: ['web'] };\n" });
  const root = join(parent, 'child');
  mkdirSync(root);
  assert.match(run(['build', '--root', root, '--target', 'windows']).stderr, NO_ENTRY);
});

test('every config extension is read, TypeScript with types included', (t) => {
  const cases = {
    'bake.config.ts':
      "import type { BakeConfig } from 'bake-native';\nconst c: BakeConfig = { targets: ['web'] };\nexport default c;\n",
    'bake.config.mts': "export default { targets: ['web'] as const };\n",
    'bake.config.cts': "const config: { targets: string[] } = { targets: ['web'] };\nmodule.exports = config;\n",
    'bake.config.js': "export default { targets: ['web'] };\n",
    'bake.config.mjs': "export default { targets: ['web'] };\n",
  };
  for (const [name, text] of Object.entries(cases)) {
    const root = app(t, { 'package.json': '{ "type": "module" }\n', [name]: text });
    const r = run(['build', '--root', root, '--target', 'windows']);
    assert.match(
      r.stderr,
      /this app does not target windows; add it to targets in bake\.config\.[cm]?[tj]s \(declared: web\)/,
      name,
    );
    assert.equal(r.status, 2, name);
  }
});

test('the legacy name loads with a rename notice and conflicts with the new name', (t) => {
  const root = app(t, { 'oct.config.ts': "export default { targets: ['web'] };\n" }); // bake-legacy-name
  const args = ['build', '--root', root, '--target', 'ios'];
  const legacy = run(args);
  assert.equal(legacy.status, 2, legacy.stderr);
  assert.match(legacy.stderr, /oct\.config\.ts: rename to bake\.config\.ts/); // bake-legacy-name
  assert.match(legacy.stderr, /this app does not target ios/);

  writeFileSync(join(root, 'bake.config.ts'), "export default { targets: ['ios'] };\n");
  const duplicate = run(args);
  assert.equal(duplicate.status, 2, duplicate.stderr);
  assert.match(duplicate.stderr, /two config files.*bake\.config\.ts.*oct\.config\.ts/); // bake-legacy-name
});

test("a .ts config loads without Node's type stripping too (the stripped copy is removed)", (t) => {
  const root = app(t, { 'bake.config.ts': "const targets: string[] = ['web', 'ios'];\nexport default { targets };\n" });
  const r = run(['build', '--root', root, '--target', 'mac'], {
    env: { NODE_OPTIONS: '--no-experimental-strip-types' },
  });
  assert.match(r.stderr, /this app does not target mac; add it to targets in bake\.config\.ts \(declared: web, ios\)/);
  assert.doesNotMatch(r.stderr, /Warning/);
  assert.deepEqual(readdirSync(root), ['bake.config.ts']);
});

test('a bad config is an error that names the file, line and column', (t) => {
  const cases: Array<[string, RegExp]> = [
    [
      "export default {\n  targets: [\n    'web',\n    'linux',\n  ],\n};\n",
      /bake\.config\.ts:4:5: targets\[1\]: "linux" is not a target; use web, ios, android, mac, windows/,
    ],
    ["export default { targets: ['web', 'web'] };\n", /bake\.config\.ts:1:35: targets\[1\]: "web" is listed twice/],
    ['export default { targets: [] };\n', /bake\.config\.ts:1:18: targets is empty/],
    [
      "export default { targets: 'web' };\n",
      /bake\.config\.ts:1:18: targets must be an array of web, ios, android, mac, windows, not "web"/,
    ],
    [
      "export default { targets: ['web'], strictAot: false };\n",
      /bake\.config\.ts:1:36: "strictAot" is not read from bake\.config\.ts yet; keep it in package\.json "bakenative": \{ "strictAot" \}/,
    ],
    [
      "export default { package: { name: 'A' } };\n",
      /bake\.config\.ts:1:18: "package" is not read from bake\.config\.ts yet; keep it in package\.json "bakenative": \{ "package"/,
    ],
    [
      "export default { tragets: ['web'] };\n",
      /bake\.config\.ts:1:18: unknown key "tragets"; bake\.config\.ts has: renderer, targets, app, android/,
    ],
    [
      'export default { android: { minSdk: 27 } };\n',
      /bake\.config\.ts:1:29: android\.minSdk must be an API level from 28 \(the BakeNative host's minimum\) to 37, not 27/,
    ],
    [
      'export default { android: { minSdk: 31.5 } };\n',
      /bake\.config\.ts:1:29: android\.minSdk must be an API level from 28 .* not 31\.5/,
    ],
    ["export default { android: { minSdk: '31' } };\n", /android\.minSdk must be an API level from 28 .* not "31"/],
    [
      'export default { android: { minsdk: 31 } };\n',
      /bake\.config\.ts:1:29: unknown key "android\.minsdk"; android has: minSdk/,
    ],
    [
      'export default { android: 31 };\n',
      /bake\.config\.ts:1:18: android must be an object, such as android: \{ minSdk: 31 \}, not 31/,
    ],
    [
      "export default { direct: 'off' };\n",
      /bake\.config\.ts:1:18: direct must be true, false or \{ exclude: \['src\/legacy\/\*\*'\] \}, not "off"/,
    ],
    [
      "export default { direct: { exclude: 'src/a' } };\n",
      /direct\.exclude must be an array of globs relative to the app root, not "src\/a"/,
    ],
    ['export default { direct: { excludes: [] } };\n', /direct must be true, false or/],
    ['export default { locales: [] };\n', /bake\.config\.ts:1:18: locales must be a non-empty array of language tags/],
    [
      "export default { locales: 'en' };\n",
      /bake\.config\.ts:1:18: locales must be a non-empty array of language tags, such as locales: \['en', 'ko'\], not "en"/,
    ],
    [
      "export default { locales: ['en', 'korean!'] };\n",
      /bake\.config\.ts:1:34: locales\[1\]: "korean!" is not a BCP 47 language tag/,
    ],
    ["export default { locales: ['en', 'EN'] };\n", /bake\.config\.ts:1:34: locales\[1\]: "EN" is listed twice/],
    [
      "export default { locales: ['en'], intl: 'Locale' };\n",
      /bake\.config\.ts:1:35: intl must be an array of names, such as intl: \['PluralRules'\], not "Locale"/,
    ],
    [
      "export default { locales: ['en'], intl: ['Locale', 'Plurals'] };\n",
      /bake\.config\.ts:1:52: intl\[1\]: "Plurals" is not one of supportedValuesOf, Locale, PluralRules/,
    ],
    [
      "export default { locales: ['en'], intl: ['Locale', 'Locale'] };\n",
      /bake\.config\.ts:1:42: intl\[1\]: "Locale" is listed twice/,
    ],
    [
      "export default { locales: ['en'], intl: ['NumberFormat'] };\n",
      /bake\.config\.ts:1:42: intl\[0\]: every app has Intl\.NumberFormat; leave it out/,
    ],
    ["export default { intl: ['Locale'] };\n", /bake\.config\.ts:1:18: intl needs locales, the languages whose data/],
    ["export default { renderer: 'vue' };\n", /renderer must be 'react' or 'octane'/],
    [
      "export default { renderer: 'react', compiler: { strong: true } };\n",
      /Remove compiler when using the React renderer/,
    ],
    ["export default { compiler: { strong: 'yes' } };\n", /bake\.config\.ts: .*compiler\.strong must be a boolean/],
    [
      'export default { compiler: { strongDependencies: { require: true } } };\n',
      /compiler\.strongDependencies\.require needs compiler\.strong: true/,
    ],
    ['export default { compiler: { streng: true } };\n', /compiler\.streng is unsupported by bake/],
    ['export default { router: { routes: [] } };\n', /"router" belongs to Octane's app bundler integration/],
    [
      "export default { bake: 'no' };\n",
      /bake\.config\.ts:1:18: bake must be true or false \(false: this app's first screen is not baked\), not "no"/,
    ],
    ["export default ['web'];\n", /bake\.config\.ts: the default export must be an object/],
    ["export const targets = ['web'];\n", /bake\.config\.ts: no default export/],
    ['export default { targets: [\n', /bake\.config\.ts: cannot load it: /],
  ];
  for (const [text, expected] of cases) {
    const root = app(t, { 'package.json': '{ "type": "module" }\n', 'bake.config.ts': text });
    if (text.includes('compiler:')) {
      mkdirSync(join(root, 'node_modules/@bake-native'), { recursive: true });
      symlinkSync(join(repo, 'packages/octane'), join(root, 'node_modules/@bake-native/octane'), 'junction');
    }
    const r = run(['build', '--root', root]);
    assert.equal(r.status, 2, text);
    assert.match(r.stderr, expected, text);
    assert.doesNotMatch(r.stderr, NO_ENTRY, text);
  }
});

test('a Windows build accepts an RTL locale in bake.config.ts', (t) => {
  const root = app(t, {
    'bake.config.ts': "export default { targets: ['ios', 'windows'], locales: ['en', 'ar'] };\n",
  });
  const r = run(['build', '--root', root, '--target', 'windows']);
  assert.doesNotMatch(r.stderr, /does not lay out right-to-left text yet/);
  assert.match(r.stderr, NO_ENTRY);
});

test('two config files in one root are an error', (t) => {
  const root = app(t, { 'bake.config.ts': 'export default {};\n', 'bake.config.mjs': 'export default {};\n' });
  const r = run(['build', '--root', root]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /two config files, .*bake\.config\.ts and .*bake\.config\.mjs: keep one/);
});

test('a config outside the current directory is named by its absolute path', (t) => {
  const root = app(t, { 'bake.config.mjs': "export default { targets: ['linux'] };\n" });
  const r = run(['build', '--root', root]);
  assert.ok(r.stderr.startsWith(join(root, 'bake.config.mjs') + ':1:'), r.stderr);
});

test('--target outside the declared targets is refused by build, package, check, dev and native link', (t) => {
  const root = app(t, { 'bake.config.mjs': "export default { targets: ['web', 'ios'] };\n" });
  const refused = /this app does not target windows; add it to targets in bake\.config\.mjs \(declared: web, ios\)/;
  for (const args of [
    ['build', '--target', 'windows'],
    ['build', '--target', 'web,windows'],
    ['package', 'desktop', '--target', 'windows'],
    ['check', '--target', 'windows'],
    ['dev', '--target', 'windows', '--once'],
    ['native', 'link', '--target', 'windows'],
  ]) {
    const r = run([...args, '--root', root]);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, refused, args.join(' '));
  }
  // Declared targets get past it.
  assert.match(run(['build', '--root', root, '--target', 'ios']).stderr, NO_ENTRY);
  assert.match(run(['build', '--root', root]).stderr, NO_ENTRY);
});

test('bake package ios and android pack declared targets even when app is set in bake.config; undeclared targets are refused', (t) => {
  const dualMode = app(t, {
    'bake.config.mjs': "export default { targets: ['web', 'ios', 'android'], app: { appId: 'com.example.dual' } };\n",
  });
  // Dual-mode greenfield + brownfield: `app` in bake.config does NOT block `bake package ios|android|spm`.
  assert.match(run(['package', 'ios', '--root', dualMode]).stderr, PAST_PACKAGE);
  assert.match(run(['package', 'android', '--root', dualMode]).stderr, PAST_PACKAGE);
  assert.match(run(['package', 'spm', '--root', dualMode]).stderr, PAST_PACKAGE);

  const androidOnly = app(t, { 'bake.config.mjs': "export default { targets: ['android'] };\n" });
  const rIos = run(['package', 'ios', '--root', androidOnly]);
  assert.equal(rIos.status, 2);
  assert.match(
    rIos.stderr,
    /this app does not target ios; add it to targets in bake\.config\.mjs \(declared: android\)/,
  );

  const iosOnly = app(t, { 'bake.config.mjs': "export default { targets: ['ios'] };\n" });
  const rAndroid = run(['package', 'android', '--root', iosOnly]);
  assert.equal(rAndroid.status, 2);
  assert.match(
    rAndroid.stderr,
    /this app does not target android; add it to targets in bake\.config\.mjs \(declared: ios\)/,
  );
});

test('a config without targets declares the web', (t) => {
  const root = app(t, { 'bake.config.mjs': 'export default {};\n' });
  assert.match(
    run(['build', '--root', root, '--target', 'mac']).stderr,
    /does not target mac; add it to targets in bake\.config\.mjs \(declared: web\)/,
  );
});

test("a config that imports defineConfig from bake-native (the created app's shape) loads", () => {
  const r = run(['build', '--root', join(apps, 'declared'), '--target', 'android']);
  assert.equal(r.status, 2);
  assert.match(
    r.stderr,
    /this app does not target android; add it to targets in bake\.config\.ts \(declared: web, ios\)/,
  );
  assert.equal(r.stdout, '');
});

test('--help names the config as the default of --target', () => {
  for (const args of [['build'], ['package', 'desktop'], ['check'], ['dev']]) {
    const r = run([...args, '--help']);
    assert.equal(r.status, 0, args.join(' '));
    assert.match(r.stdout.replace(/\s+/g, ' '), /bake\.config\.ts/, args.join(' '));
  }
});

test('the library entry does not load the config loader', async () => {
  const dist = join(pkg, 'dist');
  const entry = import.meta.resolve('bake-native');
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/^(?:import|export)\s[^;]*?from\s*["'](\.\/[^"']+)["']/gm))
      walk(join(dirname(file), m[1]));
    for (const m of text.matchAll(/^import\s*["'](\.\/[^"']+)["']/gm)) walk(join(dirname(file), m[1]));
  };
  walk(fileURLToPath(entry));
  walk(fileURLToPath(import.meta.resolve('@bake-native/core')));
  for (const file of seen) {
    const text = readFileSync(file, 'utf8');
    for (const word of ['unconfig', 'quansync', 'jiti', 'loadBakeConfig'])
      assert.ok(!text.includes(word), `${file} (reached from a public entry) has ${word}`);
  }
  for (const name of ['@bake-native/core', '@bake-native/react', '@bake-native/octane'])
    assert.equal('defineConfig' in (await import(name)), false, name);
  const lib = await import(entry);
  const config = { targets: ['web'] };
  assert.equal(lib.defineConfig(config), config);
  // jiti stays out of the CLI too (imports of it go to cli/jiti-stub.ts; unconfig's synchronous
  // path, a createRequire of it, never runs: bake uses loadConfig with its own parser, on Node).
  for (const f of readdirSync(dist).filter((f) => f.endsWith('.js')))
    assert.doesNotMatch(readFileSync(join(dist, f), 'utf8'), /babel\.cjs|from ["']jiti["']|import\(["']jiti["']\)/, f);
});

// bake check: the fail-closed checks of every declared target, nothing written to dist/. Needs the
// Rust bake-css-lint (cargo); hermesc is not needed.
const hasCargo = spawnSync('cargo', ['--version'], { stdio: 'ignore' }).status === 0;

test(
  'bake check runs the fail-closed checks for every declared target and writes no bundle',
  { skip: !hasCargo, timeout: 600_000 },
  () => {
    const root = join(apps, 'linking');
    rmSync(join(root, 'dist'), { recursive: true, force: true });
    const all = run(['check', '--root', root, '--json']);
    assert.equal(all.status, 1, all.stderr);
    const report = JSON.parse(all.stdout);
    assert.equal(report.ok, false);
    assert.equal(report.config, 'bake.config.ts');
    assert.deepEqual(Object.keys(report.targets).sort(), ['android', 'ios']);
    assert.equal(report.targets.ios.ok, true);
    assert.equal(report.targets.android.ok, false);
    assert.deepEqual(
      report.targets.android.errors.map((e) => e.id),
      ['module-linking'],
    );
    // One declared target alone.
    const ios = run(['check', '--root', root, '--target', 'ios']);
    assert.equal(ios.status, 0, ios.stdout + ios.stderr);
    assert.match(ios.stdout, /✓ ios/);
    assert.equal(existsSync(join(root, 'dist')), false);
  },
);

test(
  'configured faces reach the web stylesheet and native font manifest with relocatable URLs',
  { skip: !hasCargo },
  async (t) => {
    const { defaultHermesc } = await import(pathToFileURL(join(pkg, 'dist/internal.js')).href);
    if (!defaultHermesc()) return t.skip('native bundle needs hermesc');
    const root = app(t, {
      'bake.config.ts': `export default {
      targets: ['web', 'android'],
      fonts: ['geist', { family: 'Brand Sans', src: './assets/Brand (한글)#.ttf', style: 'italic', weight: [200, 800] }]
    };`,
      'assets/Brand (한글)#.ttf': readFileSync(join(core, 'fonts/Geist-Italic-Variable.ttf')),
      'src/App.tsrx': 'export function App() @{ <p>Typeset</p> }',
      'src/styles.css': 'p { font-family: "Brand Sans"; }',
    });
    symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    const build = run(['build', '--root', root, '--json']);
    assert.equal(build.status, 0, build.stderr + build.stdout);
    const native = join(root, 'dist/android');
    const { fonts, files } = JSON.parse(readFileSync(join(native, 'manifest.json'), 'utf8'));
    assert.deepEqual(
      fonts.map((f) => [f.family, f.style, f.weight]),
      [
        ['Geist', 'normal', [100, 900]],
        ['Brand Sans', 'italic', [200, 800]],
      ],
    );
    const face = fonts[1].sources[0].url;
    assert.match(face, /^fonts\/[\w-]+\.ttf$/);
    assert.match(files[face], /^[a-f0-9]{64}$/);
    const expected = readFileSync(join(root, 'assets/Brand (한글)#.ttf'));
    assert.deepEqual(readFileSync(join(native, face)), expected);
    const web = join(root, 'dist/web/assets');
    const cssFile = readdirSync(web).find((f) => f.endsWith('.css'));
    const css = readFileSync(join(web, cssFile), 'utf8');
    assert.match(css, /Brand Sans/);
    const urls = [...css.matchAll(/url\(\s*["']?([^)'"]+\.ttf)["']?\s*\)/g)].map((m) => m[1]);
    assert.equal(urls.length, 2);
    assert.ok(urls.every((url) => !url.includes('..') && !url.startsWith('/')));
    assert.ok(urls.some((url) => readFileSync(join(web, url)).equals(expected)));
  },
);

test('viewportFit reaches the web page and the manifest of each phone', { skip: !hasCargo }, async (t) => {
  const { defaultHermesc } = await import(pathToFileURL(join(pkg, 'dist/internal.js')).href);
  if (!defaultHermesc()) return t.skip('native bundle needs hermesc');
  const root = app(t, {
    'bake.config.ts': "export default { targets: ['web', 'ios', 'android'], viewportFit: 'cover' };",
    'src/App.tsrx': `import { Text } from '@bake-native/octane'; export function App() @{ <Text>Edge to edge</Text> }`,
  });
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const build = run(['build', '--root', root, '--json']);
  assert.equal(build.status, 0, build.stderr + build.stdout);
  assert.match(
    readFileSync(join(root, 'dist/web/index.html'), 'utf8'),
    /<meta name="viewport" [^>]*viewport-fit=cover/,
  );
  for (const target of ['ios', 'android'])
    assert.equal(
      JSON.parse(readFileSync(join(root, 'dist', target, 'manifest.json'), 'utf8')).viewportFit,
      'cover',
      target,
    );
});

test('a configured font with an unsupported format, missing or unreadable bytes fails at the declaration', (t) => {
  const root = app(t, {
    'src/App.tsrx': 'export function App() @{ <p>Typeset</p> }',
    'assets/broken.ttf': 'invalid font',
  });
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  symlinkSync(join(core, 'fonts'), join(root, 'linked'), 'junction');
  for (const [src, reason] of [
    ['assets/web.woff2', /cannot be bundled for android.*\.ttf or \.otf/],
    ['assets/absent.ttf', /missing font.*under the app root/],
    ['linked/Geist-Variable.ttf', /resolves outside the app.*Copy/],
    ['assets/broken.ttf', /not a readable \.ttf font.*Replace/],
  ] as Array<[string, RegExp]>) {
    writeFileSync(
      join(root, 'bake.config.ts'),
      `export default { targets: ['android'], fonts: [\n{ family: "Brand", src: "${src}" }\n] };`,
    );
    const build = run(['build', '--root', root]);
    assert.notEqual(build.status, 0);
    assert.match(build.stderr, /bake\.config\.ts:2:\d+: fonts\[0\]\.src/);
    assert.match(build.stderr, reason);
    assert.equal(existsSync(join(root, 'dist/android/manifest.json')), false);
  }
});

test("notices: the app's own third-party entries are checked where the config names them", (t) => {
  const bad = app(t, {
    'licenses/empty.txt': '\n',
    'bake.config.ts':
      "export default {\n  targets: ['web'],\n  notices: [\n    { name: 'A', license: 'MIT', file: './licenses/missing.txt' },\n    { name: 'B', license: 'MIT', file: './licenses/empty.txt', homepage: 'x' },\n  ],\n};\n",
  });
  const r = run(['build', '--root', bad, '--target', 'web']);
  assert.equal(r.status, 2, r.stderr);
  assert.match(
    r.stderr,
    /bake\.config\.ts:3:\d+: notices: notices\[0\] \(A\): file \.\/licenses\/missing\.txt not found/,
  );
  assert.match(r.stderr, /notices\[1\] \(B\): unknown key homepage/);
  assert.match(r.stderr, /notices\[1\] \(B\): \.\/licenses\/empty\.txt is empty/);
  // A valid list passes the config and the build goes on (to the missing entry).
  const good = app(t, {
    'licenses/acme.txt': 'Copyright (c) Acme\n',
    'bake.config.ts':
      "export default { targets: ['web'], notices: [{ name: 'Acme SDK', version: '4.2.0', license: 'Apache-2.0', file: './licenses/acme.txt' }] };\n",
  });
  assert.match(run(['build', '--root', good, '--target', 'web']).stderr, NO_ENTRY);
});

test('targets accepts configured mac and windows installer entries and validates fail-closed', (t) => {
  const valid = app(t, {
    'assets/dmg-bg.png': Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]),
    'resources/vdd/driver.inf': '[Version]\n',
    'windows/hooks.nsh': '!macro NSIS_HOOK_POSTINSTALL\n!macroend\n',
    'windows/custom.nsi': 'Name "Demo"\n',
    'bake.config.ts': `
      import type { BakeConfig } from 'bake-native';
      const config: BakeConfig = {
        targets: [
          'web',
          {
            target: 'mac',
            minimumSystemVersion: '14.0',
            dmg: {
              volumeName: 'Demo',
              background: './assets/dmg-bg.png',
              window: { x: 200, y: 120, width: 660, height: 388 },
              iconSize: 128,
              textSize: 13,
              appPosition: [170, 190],
              applicationsPosition: [490, 190],
            },
            resources: { extras: './resources/vdd' },
          },
          {
            target: 'windows',
            nsis: { installMode: 'perMachine', hooks: './windows/hooks.nsh' },
            resources: { vdd: './resources/vdd' },
          },
        ],
        app: {
          name: 'Demo',
          appId: 'com.example.demo',
          publisher: 'Example Corp',
          copyright: '© 2026 Example Corp',
        },
      };
      export default config;
    `,
  });
  // Config validates cleanly (including normalizing targets before app validation) and proceeds to missing entry.
  assert.match(run(['build', '--root', valid, '--target', 'mac']).stderr, NO_ENTRY);
  assert.match(run(['build', '--root', valid, '--target', 'windows']).stderr, NO_ENTRY);
  // Target outside the mixed targets list is still rejected.
  const outside = run(['build', '--root', valid, '--target', 'ios']);
  assert.equal(outside.status, 2);
  assert.match(outside.stderr, /this app does not target ios.*declared: web, mac, windows/);

  // Custom NSIS script mode also validates cleanly.
  writeFileSync(
    join(valid, 'bake.config.ts'),
    `export default {
      targets: ['web', { target: 'windows', nsis: { script: './windows/custom.nsi' }, resources: { vdd: './resources/vdd' } }],
      app: { name: 'Demo', appId: 'com.example.demo' },
    };\n`,
  );
  assert.match(run(['build', '--root', valid, '--target', 'windows']).stderr, NO_ENTRY);

  // Fail-closed validation cases:
  const badCases: Array<[string, RegExp]> = [
    [
      "export default { targets: ['mac', { target: 'mac', dmg: true }], app: { appId: 'com.example.demo' } };\n",
      /targets\[1\]: "mac" is listed twice/,
    ],
    [
      "export default { targets: [{ target: 'web' }], app: { appId: 'com.example.demo' } };\n",
      /targets\[0\]: "web" does not accept target-level options/,
    ],
    [
      "export default { targets: [{ target: 'mac', dmg: true }] };\n",
      /desktop packaging options in targets require app in bake\.config\.ts/,
    ],
    [
      "export default { targets: [{ target: 'mac', icon: './a.icns' }], app: { appId: 'com.example.demo' } };\n",
      /targets\[0\]\.icon belongs in app\.mac\.icon/,
    ],
    [
      "export default { targets: ['windows'], app: { appId: 'com.example.demo', windows: { nsis: true } } };\n",
      /app\.windows\.nsis belongs in targets: \{ target: 'windows', nsis: \.\.\. \}/,
    ],
    [
      "export default { targets: [{ target: 'mac', minimumSystemVersion: '13.5' }], app: { appId: 'com.example.demo' } };\n",
      /minimumSystemVersion must be 14\.0 or later/,
    ],
    [
      "export default { targets: [{ target: 'windows', nsis: { script: './windows/custom.nsi', installMode: 'perMachine' } }], app: { appId: 'com.example.demo' } };\n",
      /nsis\.script cannot be combined with installMode or hooks/,
    ],
    [
      "export default { targets: [{ target: 'windows', resources: { './vdd': './resources/vdd' } }], app: { appId: 'com.example.demo' } };\n",
      /destination key must be a clean relative path/,
    ],
    [
      "export default { targets: [{ target: 'windows', resources: { bundle: './resources/vdd' } }], app: { appId: 'com.example.demo' } };\n",
      /collides with a reserved windows bundle path/,
    ],
    [
      "export default { targets: [{ target: 'windows', resources: { vdd: './resources/vdd', 'VDD/sub': './resources/vdd' } }], app: { appId: 'com.example.demo' } };\n",
      /overlaps with resource destination/,
    ],
    [
      "export default { targets: [{ target: 'windows', nsis: true }], app: { name: 'Bad$Name', appId: 'com.example.demo' } };\n",
      /app\.name must be a non-empty single-line name without \$/,
    ],
  ];
  for (const [src, pattern] of badCases) {
    writeFileSync(join(valid, 'bake.config.ts'), src);
    const r = run(['build', '--root', valid]);
    assert.equal(r.status, 2, `expected exit 2 for: ${src}\nstderr: ${r.stderr}`);
    assert.match(r.stderr, pattern, `for: ${src}`);
  }

  // Hooks file missing any NSIS_HOOK_* macro fails closed.
  writeFileSync(join(valid, 'windows/empty-hooks.nsh'), '; no macros here\n');
  writeFileSync(
    join(valid, 'bake.config.ts'),
    "export default { targets: [{ target: 'windows', nsis: { hooks: './windows/empty-hooks.nsh' } }], app: { appId: 'com.example.demo' } };\n",
  );
  const badHooks = run(['build', '--root', valid]);
  assert.equal(badHooks.status, 2);
  assert.match(badHooks.stderr, /must define at least one of NSIS_HOOK_PREINSTALL/);
});

test('targets accepts desktop signing, notarize, msix, and updates options and validates fail-closed', (t) => {
  const valid = app(t, {
    'macos/entitlements.plist': '<plist version="1.0"><dict/></plist>\n',
    'assets/logo.png': Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]),
    'certs/app.pfx': Buffer.from('fake-pfx'),
    'bake.config.ts': `
      import type { BakeConfig } from 'bake-native';
      const config: BakeConfig = {
        targets: [
          {
            target: 'mac',
            dmg: true,
            signing: {
              identity: 'Developer ID Application: Example Studio (TEAM123456)',
              entitlements: './macos/entitlements.plist',
              hardenedRuntime: true,
              timestamp: true,
            },
            notarize: { keychainProfile: 'example-notary' },
            updates: { url: 'https://releases.example.com/demo', channel: 'stable' },
          },
          {
            target: 'windows',
            nsis: true,
            msix: {
              publisher: 'CN=Example Studio',
              logo: './assets/logo.png',
            },
            signing: {
              certificateFile: './certs/app.pfx',
              certificatePasswordEnv: 'WIN_CERT_PW',
              digestAlgorithm: 'sha256',
              timestampUrl: 'http://timestamp.digicert.com',
            },
            updates: { url: 'https://releases.example.com/demo', channel: 'beta', manifest: 'latest-win-beta.json' },
          },
        ],
        app: { name: 'Demo', appId: 'com.example.demo', publisher: 'Example Studio' },
      };
      export default config;
    `,
  });
  assert.match(run(['build', '--root', valid, '--target', 'mac']).stderr, NO_ENTRY);
  assert.match(run(['build', '--root', valid, '--target', 'windows']).stderr, NO_ENTRY);

  const badCases: Array<[string, RegExp]> = [
    [
      "export default { targets: [{ target: 'windows', notarize: true }], app: { appId: 'com.example.demo' } };\n",
      /notarize only applies to the 'mac' target/,
    ],
    [
      "export default { targets: [{ target: 'mac', msix: { publisher: 'CN=Acme' } }], app: { appId: 'com.example.demo' } };\n",
      /msix only applies to the 'windows' target/,
    ],
    [
      "export default { targets: [{ target: 'windows', msix: { publisher: 'NotAnX500Name' } }], app: { appId: 'com.example.demo' } };\n",
      /X\.500 distinguished name/,
    ],
    [
      "export default { targets: [{ target: 'mac', updates: { url: 'http://insecure.example.com' } }], app: { appId: 'com.example.demo' } };\n",
      /updates\.url must be an https:\/\/ base URL/,
    ],
    [
      "export default { targets: [{ target: 'windows', signing: { signCommand: ['azuresigntool', 'sign'] } }], app: { appId: 'com.example.demo' } };\n",
      /must include the "\{file\}" placeholder/,
    ],
    [
      "export default { targets: ['mac'], app: { appId: 'com.example.demo', mac: { notarize: true } } };\n",
      /app\.mac\.notarize belongs in targets: \{ target: 'mac', notarize: \.\.\. \}/,
    ],
  ];
  for (const [src, pattern] of badCases) {
    writeFileSync(join(valid, 'bake.config.ts'), src);
    const r = run(['build', '--root', valid]);
    assert.equal(r.status, 2, `expected exit 2 for: ${src}\nstderr: ${r.stderr}`);
    assert.match(r.stderr, pattern, `for: ${src}`);
  }
});

test('targets accepts configured ios and android entries with permissions SSOT and validates fail-closed', async (t) => {
  const { loadBakeConfig } = await import(pathToFileURL(join(pkg, 'dist/internal.js')).href);
  const valid = app(t, {
    'bake.config.ts': `
      import type { BakeConfig } from 'bake-native';
      const config: BakeConfig = {
        targets: [
          'web',
          {
            target: 'ios',
            minimumOSVersion: '17.2',
            permissions: {
              camera: 'Scan QR codes & capture receipts',
              biometrics: { usage: 'Unlock your vault' },
            },
            infoPlist: {
              ITSAppUsesNonExemptEncryption: false,
              LSApplicationQueriesSchemes: ['mailto', 'tel'],
            },
          },
          {
            target: 'android',
            minSdk: 31,
            permissions: {
              camera: true,
              photos: { android: ['android.permission.READ_MEDIA_IMAGES', 'android.permission.READ_MEDIA_VIDEO'] },
            },
            usesPermissions: ['android.permission.VIBRATE'],
            usesFeatures: [{ name: 'android.hardware.camera.autofocus', required: false }],
          },
        ],
        permissions: {
          notifications: true,
          location: { usage: 'Show nearby stores', android: false },
          bluetooth: { ios: false },
        },
      };
      export default config;
    `,
  });

  // CLI validates cleanly without requiring `app` (brownfield mobile configs don't need standalone app).
  assert.match(run(['build', '--root', valid, '--target', 'ios']).stderr, NO_ENTRY);
  assert.match(run(['build', '--root', valid, '--target', 'android']).stderr, NO_ENTRY);

  // LoadedConfig exposes resolved iosTarget, androidTarget, androidMinSdk, and permissions.
  const loaded = await loadBakeConfig(valid);
  assert.ok(loaded);
  assert.deepEqual(loaded.targets, ['web', 'ios', 'android']);
  assert.equal(loaded.androidMinSdk, 31);
  assert.deepEqual(loaded.iosTarget, {
    minimumOSVersion: '17.2',
    minimumOSVersionExplicit: true,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      LSApplicationQueriesSchemes: ['mailto', 'tel'],
    },
  });
  assert.deepEqual(loaded.androidTarget, {
    minSdk: 31,
    minSdkExplicit: true,
    usesPermissions: ['android.permission.VIBRATE'],
    usesFeatures: [{ name: 'android.hardware.camera.autofocus', required: false }],
  });
  assert.deepEqual(loaded.permissions.declared, [
    'biometrics',
    'bluetooth',
    'camera',
    'location',
    'notifications',
    'photos',
  ]);
  assert.deepEqual(loaded.permissions.iosInfoPlist, {
    ITSAppUsesNonExemptEncryption: false,
    LSApplicationQueriesSchemes: ['mailto', 'tel'],
    NSCameraUsageDescription: 'Scan QR codes & capture receipts',
    NSFaceIDUsageDescription: 'Unlock your vault',
    NSLocationWhenInUseUsageDescription: 'Show nearby stores',
  });
  assert.deepEqual(loaded.permissions.androidUsesPermissions, [
    'android.permission.BLUETOOTH_CONNECT',
    'android.permission.BLUETOOTH_SCAN',
    'android.permission.CAMERA',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.READ_MEDIA_IMAGES',
    'android.permission.READ_MEDIA_VIDEO',
    'android.permission.VIBRATE',
  ]);
  assert.deepEqual(loaded.permissions.androidUsesFeatures, [
    { name: 'android.hardware.camera', required: false },
    { name: 'android.hardware.camera.autofocus', required: false },
  ]);

  // Android-only app can declare boolean permissions without iOS usage strings, and matching android.minSdk is allowed.
  const androidOnly = app(t, {
    'bake.config.ts': `export default {
      targets: [{ target: 'android', minSdk: 33 }],
      android: { minSdk: 33 },
      permissions: { camera: true, microphone: true },
    };\n`,
  });
  const loadedAndroid = await loadBakeConfig(androidOnly);
  assert.equal(loadedAndroid.androidMinSdk, 33);
  assert.equal(loadedAndroid.iosTarget, undefined);
  assert.deepEqual(loadedAndroid.permissions.declared, ['camera', 'microphone']);
  assert.deepEqual(loadedAndroid.permissions.iosInfoPlist, {});
  assert.deepEqual(loadedAndroid.permissions.androidUsesPermissions, [
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
  ]);

  // Fail-closed validation cases for mobile targets & permissions:
  const badCases: Array<[string, RegExp]> = [
    [
      "export default { targets: ['ios'], permissions: { camera: true } };\n",
      /permissions\.camera: iOS requires a usage description string for NSCameraUsageDescription/,
    ],
    [
      "export default { targets: ['ios'], permissions: { camera: '   ' } };\n",
      /permissions\.camera usage description must be a non-empty string/,
    ],
    [
      "export default { targets: ['ios'], permissions: { laser: 'Pew' } };\n",
      /unknown permission "laser" in permissions/,
    ],
    [
      "export default { targets: [{ target: 'ios', permissions: { telepathy: 'Read minds' } }] };\n",
      /unknown permission "telepathy" in targets\[0\]\.permissions/,
    ],
    [
      "export default { targets: [{ target: 'ios', minimumOSVersion: '15.5' }] };\n",
      /targets\[0\]\.minimumOSVersion must be 16\.0 or later/,
    ],
    [
      "export default { targets: [{ target: 'ios', minimumOSVersion: '16' }] };\n",
      /targets\[0\]\.minimumOSVersion must be an iOS version such as '16\.0'/,
    ],
    [
      "export default { targets: [{ target: 'ios', infoPlist: { BadKey: 123 } }] };\n",
      /targets\[0\]\.infoPlist\.BadKey must be a string, boolean, or array of strings/,
    ],
    [
      "export default { targets: [{ target: 'android', minSdk: 27 }] };\n",
      /targets\[0\]\.minSdk must be an API level from 28 .* to 37, not 27/,
    ],
    [
      "export default { targets: [{ target: 'android', minSdk: 31 }], android: { minSdk: 33 } };\n",
      /android\.minSdk \(33\) conflicts with targets android minSdk \(31\)/,
    ],
    [
      "export default { targets: [{ target: 'android', usesPermissions: ['bad perm'] }] };\n",
      /targets\[0\]\.usesPermissions\[0\] must be a valid Android permission name/,
    ],
    [
      "export default { targets: [{ target: 'android', usesFeatures: [{ name: 'android.hardware.camera', required: 'no' }] }] };\n",
      /targets\[0\]\.usesFeatures\[0\]\.required must be a boolean/,
    ],
    [
      "export default { targets: [{ target: 'ios', minSdk: 31 }] };\n",
      /targets\[0\]\.minSdk only applies to the 'android' target/,
    ],
    [
      "export default { targets: [{ target: 'android', minimumOSVersion: '16.0' }] };\n",
      /targets\[0\]\.minimumOSVersion only applies to the 'ios' target/,
    ],
  ];
  for (const [src, pattern] of badCases) {
    const dir = app(t, { 'bake.config.ts': src });
    const r = run(['build', '--root', dir]);
    assert.equal(r.status, 2, `expected exit 2 for: ${src}\nstderr: ${r.stderr}`);
    assert.match(r.stderr, pattern, `for: ${src}`);
  }
});

test('permissions helpers render deterministic fragments and check host Info.plist', async () => {
  const perms = await import(pathToFileURL(join(pkg, '../codegen/src/permissions.ts')).href);
  assert.deepEqual(perms.BAKE_PERMISSION_NAMES, [
    'camera',
    'photos',
    'microphone',
    'location',
    'locationAlways',
    'notifications',
    'biometrics',
    'contacts',
    'calendars',
    'bluetooth',
  ]);
  assert.deepEqual(perms.BAKE_PERMISSIONS.photos.androidPermissions, [
    'android.permission.READ_MEDIA_IMAGES',
    'android.permission.READ_MEDIA_VIDEO',
  ]);

  const resolved = perms.resolvePermissions({
    shared: {
      camera: 'Take "photos" & <videos>',
      notifications: true,
    },
    ios: {
      target: 'ios',
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        LSApplicationQueriesSchemes: ['mailto', 'sms'],
      },
    },
    android: {
      target: 'android',
      usesPermissions: ['android.permission.CAMERA', 'android.permission.VIBRATE'],
      usesFeatures: [{ name: 'android.hardware.camera', required: true }],
    },
    targets: ['ios', 'android'],
  });

  const plistFragment = perms.renderIosInfoPlistFragment(resolved.iosInfoPlist);
  assert.equal(
    plistFragment,
    [
      '  <key>ITSAppUsesNonExemptEncryption</key>',
      '  <false/>',
      '  <key>LSApplicationQueriesSchemes</key>',
      '  <array>',
      '    <string>mailto</string>',
      '    <string>sms</string>',
      '  </array>',
      '  <key>NSCameraUsageDescription</key>',
      '  <string>Take &quot;photos&quot; &amp; &lt;videos&gt;</string>',
      '',
    ].join('\n'),
  );
  assert.equal(perms.renderIosInfoPlistFragment({}), '');

  const androidXml = perms.renderAndroidPermissionsManifest(
    resolved.androidUsesPermissions,
    resolved.androidUsesFeatures,
  );
  assert.equal(
    androidXml,
    [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
      '  <uses-permission android:name="android.permission.CAMERA" />',
      '  <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
      '  <uses-permission android:name="android.permission.VIBRATE" />',
      '  <uses-feature android:name="android.hardware.camera" android:required="true" />',
      '</manifest>',
      '',
    ].join('\n'),
  );

  // checkHostInfoPlist: ignores comments and nested dicts, reports sorted missing keys.
  const hostPlist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>NSCameraUsageDescription</key>
  <string>Host camera usage</string>
  <!-- <key>ITSAppUsesNonExemptEncryption</key><false/> -->
  <key>Nested</key>
  <dict>
    <key>LSApplicationQueriesSchemes</key>
    <array/>
  </dict>
</dict>
</plist>`;
  assert.deepEqual(perms.checkHostInfoPlist(hostPlist, resolved.iosInfoPlist), [
    'ITSAppUsesNonExemptEncryption',
    'LSApplicationQueriesSchemes',
  ]);
  const fullHostPlist = `<plist><dict>\n${plistFragment}</dict></plist>`;
  assert.deepEqual(perms.checkHostInfoPlist(fullHostPlist, resolved.iosInfoPlist), []);

  assert.deepEqual(perms.missingPermissions(['photos', 'camera', 'photos'], ['camera']), ['photos']);
  assert.deepEqual(perms.missingPermissions(['camera'], ['camera', 'photos']), []);
});
