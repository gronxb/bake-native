import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { bundleFilesCheck, bakedHbcHash } from '../src/bundle-files.ts';
import { ConfigError, loadBakeConfig, validateConfig } from '../cli/config.ts';
import { buildTargets } from '../src/build.ts';
import { computeHbcIdentity, createMockHost, encodeBaked, STYLE_KEY, TAG_ID, UNIT_POINT } from '@bake-native/core/host';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');

function makeTempApp(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'bake-screens-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
}

function findHermesc(): string | null {
  if (process.env.BAKE_HERMESC && existsSync(process.env.BAKE_HERMESC)) return process.env.BAKE_HERMESC;
  const candidates = [
    join(repoRoot, 'native/hermes/artifacts/windows/x64/hermesc.exe'),
    join(repoRoot, 'native/hermes/artifacts/macos/hermesc'),
    join(repoRoot, 'native/hermes/artifacts/linux/x64/hermesc'),
    'C:\\src\\bake-native\\native\\hermes\\artifacts\\windows\\x64\\hermesc.exe',
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

function findHeadlessBinary(): string | null {
  const targetDir = process.env.CARGO_TARGET_DIR || join(repoRoot, 'native/rust/target');
  const bin = join(targetDir, 'debug', process.platform === 'win32' ? 'bake_headless.exe' : 'bake_headless');
  return existsSync(bin) ? bin : null;
}

function headlessEnv(): NodeJS.ProcessEnv {
  const hermesDirs = [
    join(repoRoot, 'native/hermes/artifacts/windows/x64'),
    'C:\\src\\bake-native\\native\\hermes\\artifacts\\windows\\x64',
  ].filter((d) => existsSync(d));
  if (process.platform === 'win32' && hermesDirs.length) {
    return { ...process.env, PATH: `${hermesDirs.join(';')};${process.env.PATH ?? ''}` };
  }
  return process.env;
}

test('validateConfig: screens supports shorthand array, object form with bake flag, and backward-compatible omission', () => {
  const dir = makeTempApp({
    'bake.config.ts': 'export default {};',
    'src/screens/Login.tsx': 'export default function Login() { return null; }',
    'src/screens/Main.tsx': 'export default function Main() { return null; }',
  });
  const cfgFile = join(dir, 'bake.config.ts');

  const none = validateConfig({ targets: ['web'] }, cfgFile);
  assert.equal(none.screens, undefined);

  const formB = validateConfig({ targets: ['web', 'ios'], screens: ['login', 'main'] }, cfgFile);
  assert.deepEqual(formB.screens, {
    names: ['login', 'main'],
    defaultScreen: 'login',
    allHaveEntries: false,
    entries: [
      { name: 'login', default: true },
      { name: 'main', default: false },
    ],
  });

  const formA = validateConfig(
    {
      targets: ['web', 'ios'],
      screens: {
        login: { entry: './src/screens/Login.tsx' },
        main: { entry: './src/screens/Main.tsx', default: true, bake: false },
      },
    },
    cfgFile,
  );
  assert.equal(formA.screens?.defaultScreen, 'main');
  assert.deepEqual(formA.screens?.names, ['login', 'main']);
  assert.equal(formA.screens?.allHaveEntries, true);
  assert.equal(formA.screens?.entries[0].entry, 'src/screens/Login.tsx');
  assert.equal(formA.screens?.entries[1].bake, false);
});

test('validateConfig: screens rejects invalid ids, duplicates, empty lists, multiple defaults, and bad entries', () => {
  const dir = makeTempApp({
    'bake.config.ts': 'export default {};',
    'src/screens/Login.tsx': 'export default function Login() { return null; }',
    'src/screens/dir/placeholder.txt': 'x',
  });
  const cfgFile = join(dir, 'bake.config.ts');

  const badConfigs: [Record<string, unknown>, RegExp][] = [
    [{ screens: [] }, /non-empty/],
    [{ screens: {} }, /at least one screen/],
    [{ screens: ['Login'] }, /not a valid screen id/],
    [{ screens: ['-bad'] }, /not a valid screen id/],
    [{ screens: ['a/b'] }, /not a valid screen id/],
    [{ screens: ['login', 'login'] }, /listed twice/],
    [{ screens: { BadName: {} } }, /not a valid screen id/],
    [{ screens: { login: { default: true }, main: { default: true } } }, /at most one screen may set default: true/],
    [{ screens: { login: { default: 'yes' } } }, /must be a boolean/],
    [{ screens: { login: { bake: 'no' } } }, /must be a boolean/],
    [{ screens: { login: { unknownKey: true } } }, /unknown key screens\.login\.unknownKey/],
    [{ screens: { login: { entry: './src/screens/Missing.tsx' } } }, /cannot find/],
    [{ screens: { login: { entry: '../outside.tsx' } } }, /must stay inside/],
    [{ screens: { login: { entry: '/abs/Login.tsx' } } }, /must be relative/],
    [{ screens: { login: { entry: './src/screens/dir' } } }, /must be a relative component file/],
    [{ screens: 'login' }, /non-empty array of screen names or an object/],
  ];

  for (const [cfg, pattern] of badConfigs) {
    assert.throws(
      () => validateConfig(cfg, cfgFile),
      (err: unknown) => err instanceof ConfigError && pattern.test(err.message),
      `expected ConfigError matching ${pattern} for ${JSON.stringify(cfg)}`,
    );
  }
});

test('bundleFilesCheck validates binary .baked multi-screen bundles, per-screen baked: false opt-out, and terminal notFound', () => {
  const dir = makeTempApp({});
  const hbcA = Buffer.alloc(64, 0xaa);
  const hbcB = Buffer.alloc(64, 0xbb);
  writeFileSync(join(dir, 'app.hbc'), hbcA);
  writeFileSync(join(dir, 'app.css'), '.x{color:red}');
  mkdirSync(join(dir, 'frames'), { recursive: true });

  const makeBaked = (hbcBytes: Buffer, label: string) => {
    const bn = createMockHost();
    const t = bn.create(TAG_ID.Text);
    bn.style(t, STYLE_KEY.width, 100, UNIT_POINT);
    bn.text(t, label);
    bn.insert(bn.root(), t, null);
    return Buffer.from(encodeBaked(bn.root(), { hbcIdentity: computeHbcIdentity(hbcBytes) }));
  };

  const loginBaked = makeBaked(hbcA, 'Login');
  const mainBaked = makeBaked(hbcA, 'Main');
  const notFoundBaked = makeBaked(hbcA, '404');
  assert.equal(bakedHbcHash(loginBaked), computeHbcIdentity(hbcA));

  writeFileSync(join(dir, 'frame.baked'), loginBaked);
  writeFileSync(join(dir, 'frames/login.baked'), loginBaked);
  writeFileSync(join(dir, 'frames/main.baked'), mainBaked);
  writeFileSync(join(dir, 'frames/__notFound.baked'), notFoundBaked);

  const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
  const manifest: any = {
    hostProtocol: 4,
    defaultScreen: 'login',
    defaultGroup: 'guest',
    groups: {
      guest: { default: 'login' },
      auth: { default: 'main' },
    },
    frame: { file: 'frame.baked', format: 'baked' },
    notFound: { file: 'frames/__notFound.baked', format: 'baked' },
    screens: {
      login: { file: 'frames/login.baked', group: 'guest', format: 'baked' },
      main: { file: 'frames/main.baked', group: 'auth', format: 'baked' },
      live: { baked: false },
    },
    files: {
      'app.hbc': sha(hbcA),
      'app.css': sha('.x{color:red}'),
      'frame.baked': sha(loginBaked),
      'frames/login.baked': sha(loginBaked),
      'frames/main.baked': sha(mainBaked),
      'frames/__notFound.baked': sha(notFoundBaked),
    },
  };

  assert.deepEqual(bundleFilesCheck(dir, manifest), []);

  // Invalid defaultGroup
  assert.match(bundleFilesCheck(dir, { ...manifest, defaultGroup: 'ghost' })[0], /manifest\.json defaultGroup/);

  // Screen pointing to unknown group
  assert.match(
    bundleFilesCheck(dir, {
      ...manifest,
      screens: { ...manifest.screens, live: { baked: false, group: 'unknown' } },
    })[0],
    /unknown or invalid group/,
  );

  // Unbaked screen must NOT declare a file
  assert.match(
    bundleFilesCheck(dir, {
      ...manifest,
      screens: { ...manifest.screens, live: { baked: false, file: 'frames/live.baked' } },
    })[0],
    /unbaked screen \(baked: false\) must not declare a file/,
  );

  // Mismatched hbcIdentity in frames/main.baked
  const wrongHbcMain = makeBaked(hbcB, 'Wrong');
  writeFileSync(join(dir, 'frames/main.baked'), wrongHbcMain);
  manifest.files['frames/main.baked'] = sha(wrongHbcMain);
  assert.match(bundleFilesCheck(dir, manifest)[0], /^frames\/main\.baked was baked from another app\.hbc/);

  // Corrupt header in frames/__notFound.baked
  writeFileSync(join(dir, 'frames/main.baked'), mainBaked);
  manifest.files['frames/main.baked'] = sha(mainBaked);
  const corrupt = Buffer.from('not-a-baked-file');
  writeFileSync(join(dir, 'frames/__notFound.baked'), corrupt);
  manifest.files['frames/__notFound.baked'] = sha(corrupt);
  assert.match(bundleFilesCheck(dir, manifest)[0], /^frames\/__notFound\.baked has an invalid baked frame header/);

  // Invalid defaultScreen
  writeFileSync(join(dir, 'frames/__notFound.baked'), notFoundBaked);
  manifest.files['frames/__notFound.baked'] = sha(notFoundBaked);
  assert.match(bundleFilesCheck(dir, { ...manifest, defaultScreen: 'missing' })[0], /manifest\.json defaultScreen/);
});

test('bake build emits single app.hbc + frames/<screen>.baked for config screens array', async () => {
  const dir = mkdtempSync(join(repoRoot, 'examples', '.tmp-form-b-screens-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const write = (rel: string, content: string) => {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  };
  write(
    'package.json',
    JSON.stringify({
      name: 'form-b-screens-test',
      private: true,
      type: 'module',
      dependencies: {
        '@bake-native/core': 'workspace:*',
        '@bake-native/react': 'workspace:*',
        react: '*',
        'react-dom': '*',
      },
      devDependencies: { 'bake-native': 'workspace:*' },
    }),
  );
  write(
    'bake.config.ts',
    `import { defineConfig } from 'bake-native';
export default defineConfig({ targets: ['web', 'windows'], screens: ['login', 'main'] });
`,
  );
  write(
    'src/App.tsx',
    `import { Text, View, screen } from '@bake-native/react';
export default function App() {
  if (screen() === 'main') {
    return (
      <View>
        <Text>Main Screen</Text>
        <Text>Extra Node</Text>
      </View>
    );
  }
  return (
    <View>
      <Text>Login Screen</Text>
    </View>
  );
}
`,
  );

  const loaded = await loadBakeConfig(dir);
  assert.ok(loaded?.screens);
  const out = join(dir, 'dist');
  const hermesc = findHermesc();
  const report = await buildTargets({
    root: dir,
    out,
    targets: hermesc ? ['web', 'windows'] : ['web'],
    bake: true,
    hermesc,
    hermescFlags: '-O',
    locales: [],
    screens: loaded!.screens,
    aotCheck: false,
    viewport: '390x844',
  });
  assert.equal(report.ok, true, JSON.stringify(report));

  if (hermesc) {
    const winDir = join(out, 'windows');
    const manifest = JSON.parse(readFileSync(join(winDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.defaultScreen, 'login');
    assert.equal(manifest.frame.file, 'frame.baked');
    assert.equal(manifest.screens.login.file, 'frames/login.baked');
    assert.equal(manifest.screens.main.file, 'frames/main.baked');
    assert.equal(manifest.screens.login.hbcFnv, manifest.screens.main.hbcFnv);
    assert.ok(manifest.screens.main.nodes > manifest.screens.login.nodes, 'main has more nodes than login');
    assert.deepEqual(bundleFilesCheck(winDir, manifest), []);
  }
});

test('examples/scheme-auth discovers createRouter() without config, bakes login/main/photo/__notFound, omits frames/live.baked (bake: false), substitutes frame-0 image+text params before Hermes, and adopts with viewsCreatedOnAdopt === 0', async () => {
  const exampleRoot = join(repoRoot, 'examples/scheme-auth');
  const loaded = await loadBakeConfig(exampleRoot);
  assert.equal(
    loaded?.screens,
    undefined,
    'examples/scheme-auth uses code-first createRouter() without bake.config.ts screens',
  );

  const out = mkdtempSync(join(tmpdir(), 'bake-scheme-auth-dist-'));
  onTestFinished(() => rmSync(out, { recursive: true, force: true }));

  const hermesc = findHermesc();
  const targets = hermesc ? ['web', 'windows', 'ios', 'android'] : ['web'];
  const report = await buildTargets({
    root: exampleRoot,
    out,
    targets,
    bake: true,
    hermesc,
    hermescFlags: '-O',
    locales: [],
    screens: loaded?.screens,
    aotCheck: false,
    viewport: '393x852',
  });
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.ok(existsSync(join(out, 'web/index.html')), 'web build emitted index.html');

  if (!hermesc) return;

  const winDir = join(out, 'windows');
  const manifest = JSON.parse(readFileSync(join(winDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.defaultScreen, '/login');
  assert.equal(manifest.defaultGroup, 'guest');
  assert.deepEqual(manifest.groups, {
    guest: { default: '/login' },
    auth: { default: '/main' },
  });
  assert.equal(manifest.frame.file, 'frame.baked');
  assert.equal(manifest.notFound.file, 'frames/__notFound.baked');
  assert.equal(manifest.screens['/login'].file, 'frames/login.baked');
  assert.equal(manifest.screens['/login'].group, 'guest');
  assert.equal(manifest.screens['/main'].file, 'frames/main.baked');
  assert.equal(manifest.screens['/main'].group, 'auth');
  assert.equal(manifest.screens['/photo'].file, 'frames/photo.baked');
  assert.equal(manifest.screens['/photo'].group, undefined);
  assert.deepEqual(manifest.screens['/photo'].search, ['caption', 'imageUrl', 'title']);
  assert.equal(manifest.screens['/thread/$id'].file, 'frames/thread__param_id.baked');
  assert.deepEqual(manifest.screens['/thread/$id'].params, ['id']);
  assert.deepEqual(manifest.screens['/thread/$id'].search, ['tab']);
  assert.deepEqual(manifest.screens['/live'], { baked: false });
  assert.equal(existsSync(join(winDir, 'frames/live.baked')), false, 'bake: false screen must not emit .baked file');
  assert.equal(manifest.screens['/login'].hbcFnv, manifest.screens['/main'].hbcFnv);
  assert.equal(manifest.screens['/login'].hbcFnv, manifest.screens['/photo'].hbcFnv);
  assert.equal(manifest.screens['/login'].hbcFnv, manifest.screens['/thread/$id'].hbcFnv);
  assert.equal(manifest.screens['/login'].hbcFnv, manifest.notFound.hbcFnv);
  assert.deepEqual(bundleFilesCheck(winDir, manifest), []);

  const bin = findHeadlessBinary();
  if (!bin) return;

  const hbcPath = join(winDir, 'app.hbc');
  const runHeadless = (args: string[]) =>
    JSON.parse(execFileSync(bin, ['--bundle', hbcPath, ...args], { encoding: 'utf8', env: headlessEnv() }).trim());

  // 1. Default cold launch (group "guest") resolves `/login` on frame 0 with 0 views created on adopt
  const def = runHeadless([]);
  assert.equal(def.resolvedScreen, '/login');
  assert.equal(def.resolvedGroup, 'guest');
  assert.equal(def.bakedLoaded, true);
  assert.ok(def.viewsBeforeHermes > 0);
  assert.equal(def.viewsCreatedOnAdopt, 0);

  // 2. Saved group `--group auth` cold launch (NO `--screen`) opens `frames/main.baked` on frame 0 with 0 new views!
  const authCold = runHeadless(['--group', 'auth']);
  assert.equal(authCold.resolvedScreen, '/main');
  assert.equal(authCold.resolvedGroup, 'auth');
  assert.equal(authCold.bakedLoaded, true);
  assert.ok(authCold.viewsBeforeHermes > def.viewsBeforeHermes);
  assert.equal(authCold.viewsCreatedOnAdopt, 0);

  // 3. Inactive group deep link (`--screen /main` while default group is `guest`) -> terminal `__notFound` (404)
  const deniedMain = runHeadless(['--screen', '/main']);
  assert.equal(deniedMain.resolvedScreen, '__notFound');
  assert.equal(deniedMain.resolvedGroup, 'guest');
  assert.equal(deniedMain.bakedLoaded, true);
  assert.ok(deniedMain.frame0Texts.includes('404 — Screen unavailable'));
  assert.equal(deniedMain.viewsCreatedOnAdopt, 0);

  // 4. Dynamic path segment `/thread/42` + query `--params '{"tab":"files"}'` extracts `params.id=42` AND `search.tab=files` on Frame 0!
  const threadScreen = runHeadless(['--screen', '/thread/42', '--params', JSON.stringify({ tab: 'files' })]);
  assert.equal(threadScreen.resolvedScreen, '/thread/$id');
  assert.equal(threadScreen.bakedLoaded, true);
  assert.ok(threadScreen.viewsBeforeHermes > 0);
  assert.equal(threadScreen.viewsCreatedOnAdopt, 0);
  assert.ok(threadScreen.frame0Texts.includes('Thread #42'), JSON.stringify(threadScreen.frame0Texts));
  assert.ok(threadScreen.frame0Texts.includes('tab: files'), JSON.stringify(threadScreen.frame0Texts));

  // 5. Explicit `--screen /live` (`bake: false`, public) skips baked snapshot and boots Hermes directly!
  const liveScreen = runHeadless(['--screen', '/live']);
  assert.equal(liveScreen.resolvedScreen, '/live');
  assert.equal(liveScreen.bakedLoaded, false);
  assert.equal(liveScreen.viewsBeforeHermes, 0);
  assert.ok(liveScreen.viewsCreatedOnAdopt > 0, 'Hermes rendered the live screen directly');
  assert.ok(liveScreen.liveNodes > 1);

  // 6. Unknown route -> terminal `__notFound` on frame 0 with 0 views created on adopt
  const unknown = runHeadless(['--screen', '/does-not-exist']);
  assert.equal(unknown.resolvedScreen, '__notFound');
  assert.equal(unknown.bakedLoaded, true);
  assert.ok(unknown.frame0Texts.includes('404 — Screen unavailable'));
  assert.equal(unknown.viewsCreatedOnAdopt, 0);

  // 7. Public `/photo` with structured search `--params` JSON substitutes imageUrl & title BEFORE Hermes boots!
  const runtimeImage = 'https://cdn.bakenative.dev/kyoto-sunset.jpg';
  const photoWithParams = runHeadless([
    '--screen',
    '/photo',
    '--params',
    JSON.stringify({ title: 'Kyoto Sunset', caption: 'Zero JS Frame 0', imageUrl: runtimeImage }),
  ]);
  assert.equal(photoWithParams.resolvedScreen, '/photo');
  assert.equal(photoWithParams.resolvedGroup, 'guest');
  assert.equal(photoWithParams.bakedLoaded, true);
  assert.ok(photoWithParams.viewsBeforeHermes > 0);
  assert.equal(photoWithParams.viewsCreatedOnAdopt, 0);
  assert.ok(
    photoWithParams.frame0Images.includes(runtimeImage),
    `expected runtime imageUrl on frame 0 before Hermes, got: ${JSON.stringify(photoWithParams.frame0Images)}`,
  );
  assert.ok(photoWithParams.frame0Texts.includes('Kyoto Sunset'));
  assert.ok(photoWithParams.frame0Texts.includes('Zero JS Frame 0'));

  // 8. Parameterized `/photo` without search falls back cleanly to defaultSearch (no raw sentinels)
  const photoFallback = runHeadless(['--screen', '/photo']);
  assert.equal(photoFallback.resolvedScreen, '/photo');
  assert.equal(photoFallback.bakedLoaded, true);
  assert.equal(photoFallback.viewsCreatedOnAdopt, 0);
  assert.ok(photoFallback.frame0Texts.includes('Featured Photo'));
  assert.ok(photoFallback.frame0Images.some((s: string) => s.startsWith('data:image/svg+xml')));
  assert.ok(
    [...photoFallback.frame0Texts, ...photoFallback.frame0Images].every((s: string) => !s.includes('\u001E')),
    'fallback strings must never contain raw param sentinel bytes',
  );

  // 9. Fail-closed on mismatched/corrupt frame (tamper frames/main.baked with wrong hbcIdentity)
  const badBn = createMockHost();
  const badText = badBn.create(TAG_ID.Text);
  badBn.text(badText, 'Mismatched');
  badBn.insert(badBn.root(), badText, null);
  writeFileSync(join(winDir, 'frames/main.baked'), encodeBaked(badBn.root(), { hbcIdentity: 0x123456789abcdef0n }));
  const mismatched = runHeadless(['--group', 'auth']);
  assert.equal(mismatched.bakedLoaded, false);
  assert.equal(mismatched.viewsBeforeHermes, 0);
});
