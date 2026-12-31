import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { isBundler, isTestTool } from '../../../tools/check-deps.ts';

const bin = fileURLToPath(new URL('../dist/bin.js', import.meta.url));
const pkgRoot = fileURLToPath(new URL('../', import.meta.url));
const repo = resolve(pkgRoot, '../..');
const bake = join(repo, 'packages/cli/dist/bake.js');

const BASE_FILES = [
  '.agents/skills/bakenative-app/SKILL.md',
  '.agents/skills/bakenative-native/SKILL.md',
  '.gitignore',
  'AGENTS.md',
  'README.md',
  'android/app/build.gradle.kts',
  'android/app/src/debug/AndroidManifest.xml',
  'android/app/src/debug/kotlin/DebugApplication.kt',
  'android/app/src/debug/kotlin/gestures/ShakeDetector.kt',
  'android/app/src/debug/kotlin/monitor/PerfMonitor.kt',
  'android/app/src/debug/kotlin/monitor/PerfOverlay.kt',
  'android/app/src/debug/kotlin/monitor/PerfPanel.kt',
  'android/app/src/debug/kotlin/monitor/PerfSamples.kt',
  'android/app/src/main/AndroidManifest.xml',
  'android/app/src/main/kotlin/MainActivity.kt',
  'android/app/src/main/res/values-night-v29/themes.xml',
  'android/app/src/main/res/values-night/themes.xml',
  'android/app/src/main/res/values-v29/themes.xml',
  'android/app/src/main/res/values/themes.xml',
  'android/build.gradle.kts',
  'android/gradle.properties',
  'android/gradle/libs.versions.toml',
  'android/gradle/wrapper/gradle-wrapper.jar',
  'android/gradle/wrapper/gradle-wrapper.properties',
  'android/gradlew',
  'android/gradlew.bat',
  'android/settings.gradle.kts',
  'assets/icon.icns',
  'assets/icon.ico',
  'assets/icon.png',
  'ios/App/App.swift',
  'ios/App/Performance/BakePerfWindow.swift',
  'ios/App/Performance/PerfOverlay.swift',
  'ios/App/Performance/PerfPanel.swift',
  'ios/App/Performance/PerfSamples.swift',
  'ios/build.sh',
  'ios/project.yml',
  'macos/Cargo.toml',
  'macos/build.rs',
  'macos/build.sh',
  'macos/src/main.rs',
  'native/bake-native-screen/BakeNativeScreen.native.ts',
  'bake.config.ts',
  'package.json',
  'pnpm-workspace.yaml',
  'src/styles.css',
  'windows/Cargo.toml',
  'windows/build.rs',
  'windows/src/main.rs',
];

const MODULE_FILES: Record<string, string[] | null> = {
  'native/clipboard/Clipboard.native.ts': null,
  'native/clipboard/Clipboard.web.ts': ['web'],
  'native/clipboard/Clipboard.ios.swift': ['ios'],
  'native/clipboard/Clipboard.mac.swift': ['mac'],
  'native/clipboard/ClipboardTests.swift': ['ios', 'mac'],
  'native/clipboard/Clipboard.kt': ['android'],
  'native/clipboard/ClipboardTest.kt': ['android'],
  'native/clipboard/clipboard.rs': ['windows'],
  'native/haptics/Haptics.native.ts': null,
  'native/haptics/Haptics.web.ts': ['web'],
  'native/haptics/Haptics.ios.swift': ['ios'],
  'native/haptics/Haptics.mac.swift': ['mac'],
  'native/haptics/HapticsTests.swift': ['ios', 'mac'],
  'native/haptics/Haptics.kt': ['android'],
  'native/haptics/HapticsTest.kt': ['android'],
  'native/linking/Linking.native.ts': null,
  'native/linking/Linking.web.ts': ['web'],
  'native/linking/Linking.ios.swift': ['ios'],
  'native/linking/Linking.mac.swift': ['mac'],
  'native/linking/LinkingTests.swift': ['ios', 'mac'],
  'native/linking/Linking.kt': ['android'],
  'native/linking/LinkingTest.kt': ['android'],
  'native/linking/linking.rs': ['windows'],
  'native/share/Share.native.ts': null,
  'native/share/Share.web.ts': ['web'],
  'native/share/Share.ios.swift': ['ios'],
  'native/share/Share.mac.swift': ['mac'],
  'native/share/ShareTests.swift': ['ios', 'mac'],
  'native/share/Share.kt': ['android'],
  'native/share/ShareTest.kt': ['android'],
  'native/share/share.rs': ['windows'],
};

const moduleFiles = (targets: string[]) => [
  'bake-modules.json',
  ...Object.entries(MODULE_FILES)
    .filter(([, t]) => !t || t.some((x) => targets.includes(x)))
    .map(([f]) => f),
];

function tree(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? tree(path, base) : [relative(base, path).replaceAll('\\', '/')];
  });
}

function runCreate(args: string[], cwd: string, env?: Record<string, string>) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd,
    encoding: 'utf8',
    env: withEnv(env),
  });
}

// Windows matches variable names without case, so an override must replace the inherited name in
// any case (pnpm sets NPM_CONFIG_USER_AGENT); otherwise the child may see the inherited value.
function withEnv(env: Record<string, string> = {}) {
  const out: Record<string, string | undefined> = { ...process.env };
  for (const name of Object.keys(env)) {
    for (const key of Object.keys(out)) if (key.toLowerCase() === name.toLowerCase()) delete out[key];
  }
  return { ...out, ...env };
}

function registryEnv(parent: string) {
  const windows = process.platform === 'win32';
  const npm = join(parent, windows ? 'npm.cmd' : 'npm');
  const script = windows
    ? '@echo off\nif "%2"=="@bake-native/screens@latest" (echo 0.2.3) else (echo 0.4.5)\n'
    : '#!/bin/sh\nif [ "$2" = "@bake-native/screens@latest" ]; then echo 0.2.3; else echo 0.4.5; fi\n';
  writeFileSync(npm, script, { mode: 0o755 });
  return withEnv({ NODE_PATH: '', PATH: parent + (windows ? ';' : ':') + process.env.PATH });
}

function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

function assertNoUnfilledPlaceholders(app: string, files: string[]) {
  for (const file of files.filter((f) => !/\.(jar|png|icns|ico)$/.test(f))) {
    const text = readFileSync(join(app, file), 'utf8');
    // Bundler annotations in copied module specs are not template variables.
    assert.doesNotMatch(
      text.replaceAll('/* @__PURE__ */', ''),
      /__[A-Z][A-Z_]*__/,
      `${file} has an unfilled placeholder`,
    );
  }
}

function assertCleanDependencies(app: string) {
  const pkg = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'));
  assert.ok(pkg.dependencies['@bake-native/core'], 'generated modules import core directly');
  for (const field of ['dependencies', 'devDependencies']) {
    for (const [dep, range] of Object.entries<string>(pkg[field] ?? {})) {
      assert.doesNotMatch(range, /^(workspace|catalog):/, `${field}.${dep} has unresolved range ${range}`);
    }
  }
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    assert.equal(isTestTool(dep), false, `runtime dependency ${dep} is a test tool`);
    assert.equal(isBundler(dep), false, `runtime dependency ${dep} is a bundler`);
  }
}

test('the standalone create-bake-app bundle scaffolds native hosts before core is installed', () => {
  const parent = tempDir('create-bake-standalone-');
  const tool = join(parent, 'create-bake-app');
  for (const path of ['dist', 'templates', 'package.json'])
    cpSync(join(pkgRoot, path), join(tool, path), { recursive: true });
  const result = spawnSync(
    process.execPath,
    [
      '--no-global-search-paths',
      join(tool, 'dist/bin.js'),
      'sample',
      '--template',
      'router',
      '-y',
      '--registry',
      join(repo, 'registry/r'),
    ],
    { cwd: parent, encoding: 'utf8', env: registryEnv(parent) },
  );
  assert.equal(result.status, 0, result.stderr);
  const { dependencies } = JSON.parse(readFileSync(join(parent, 'sample/package.json'), 'utf8'));
  assert.equal(dependencies['@bake-native/screens'], '0.2.3');
  assert.equal(dependencies['@bake-native/react-router'], '0.4.5');
  assert.match(readFileSync(join(parent, 'sample/ios/App/App.swift'), 'utf8'), /registerBakeViews/);
  assertCleanDependencies(join(parent, 'sample'));
});

test('create-bake-app scaffolds blank (default) with every placeholder filled', () => {
  const parent = tempDir('create-bake-blank-');
  const result = runCreate(['my-blank'], parent);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /react blank app/);
  const app = join(parent, 'my-blank');
  const expected = [
    ...BASE_FILES,
    'src/App.tsx',
    'tsconfig.json',
    ...moduleFiles(['web', 'ios', 'android', 'mac', 'windows']),
  ].sort();
  assert.deepEqual(tree(app).sort(), expected);
  assertNoUnfilledPlaceholders(app, expected);
  assertCleanDependencies(app);
  assert.match(readFileSync(join(app, 'README.md'), 'utf8'), /^# My Blank\n/);
  assert.match(
    readFileSync(join(app, 'android/app/build.gradle.kts'), 'utf8'),
    /applicationId = appBranding.getProperty\("appId", "com\.example\.myblank"\)/,
  );
  const macCargo = readFileSync(join(app, 'macos/Cargo.toml'), 'utf8');
  assert.match(
    macCargo,
    new RegExp(
      `path = "${repo.replaceAll('\\', '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/native/rust/crates/bake-host-gpui"`,
    ),
  );
});

test('Android checks the bundle before Gradle can skip an empty Sync task', () => {
  const parent = tempDir('create-bake-android-');
  const result = runCreate(['missing-bundle', '--targets', 'android'], parent);
  assert.equal(result.status, 0, result.stderr);
  const build = readFileSync(join(parent, 'missing-bundle/android/app/build.gradle.kts'), 'utf8');
  const checkBundle = build.match(/tasks\.register\("checkBakeNativeBundle"\) \{[\s\S]*?^\}/m)?.[0];
  assert.ok(checkBundle);
  assert.ok(checkBundle.includes('bundleDir.resolve("app.hbc")'));
  assert.match(checkBundle, /doLast \{[\s\S]*check\(hbc\.isFile\).*pnpm build:android.*project root/);
  assert.match(build, /tasks\.register<Sync>\("copyBakeNativeBundle"\) \{\s*dependsOn\(checkBundle\)/);
  assert.ok(build.includes('tasks.named("preBuild") { dependsOn(copyBundle) }'));
});

test('Android can resolve the pinned Maven runtime independently of the checkout', () => {
  const parent = tempDir('create-bake-android-');
  // Like the npm tarball, this copy has no workspace node_modules, core or native checkout.
  const isolated = join(parent, 'package');
  for (const path of ['dist', 'templates', 'package.json']) {
    cpSync(join(pkgRoot, path), join(isolated, path), { recursive: true });
  }
  chmodSync(join(isolated, 'templates/base/android/gradlew'), 0o644);
  const result = spawnSync(
    process.execPath,
    [join(isolated, 'dist/bin.js'), 'from-maven', '--targets', 'android', '--registry', join(repo, 'registry/r')],
    { cwd: parent, encoding: 'utf8', env: registryEnv(parent) },
  );
  assert.equal(result.status, 0, result.stderr);
  const android = join(parent, 'from-maven/android');
  if (process.platform !== 'win32') assert.ok(statSync(join(android, 'gradlew')).mode & 0o100);
  const settings = readFileSync(join(android, 'settings.gradle.kts'), 'utf8');
  const appBuild = readFileSync(join(android, 'app/build.gradle.kts'), 'utf8');
  const { version } = JSON.parse(readFileSync(join(repo, 'packages/core/package.json'), 'utf8'));
  for (const file of ['gradle/libs.versions.toml', 'gradlew.bat']) {
    assert.deepEqual(readFileSync(join(android, file)), readFileSync(join(repo, 'native/android', file)));
  }
  assert.doesNotMatch(settings, /native\/android\/gradle/);
  assert.match(settings, /environmentVariable\("BAKE_ANDROID_MAVEN"\)/);
  assert.match(settings, /if \(runtimeRepository == null\)[\s\S]+include\(":bakenative"\)/);
  assert.match(settings, /includeModule\("com\.bakenative", "bakenative"\)/);
  assert.ok(appBuild.includes(`getOrElse("${version}")`));
  assert.ok(appBuild.includes('implementation("com.bakenative:bakenative:$version")'));
  assert.ok(appBuild.includes('implementation(project(":bakenative"))'));
});

test('create-bake-app maps the legacy tabs flag to the router template for React and Octane', () => {
  const parent = tempDir('create-bake-tabs-');

  const reactRes = runCreate(['my-tabs', '--template', 'tabs', '--renderer', 'react'], parent);
  assert.equal(reactRes.status, 0, reactRes.stderr);
  assert.match(reactRes.stdout, /react router app/);
  const reactApp = join(parent, 'my-tabs');
  const reactFiles = tree(reactApp).sort();
  assert.ok(reactFiles.includes('src/App.tsx'));
  assert.ok(!reactFiles.includes('src/App.tsrx'));
  assertNoUnfilledPlaceholders(reactApp, reactFiles);
  assertCleanDependencies(reactApp);
  assert.ok(readFileSync(join(reactApp, 'README.md'), 'utf8').includes('@bake-native/react-router'));
  assert.match(readFileSync(join(reactApp, 'src/App.tsx'), 'utf8'), /tabs\(\[/);

  const octaneRes = runCreate(['my-octane-tabs', '--template', 'tabs', '--renderer', 'octane'], parent);
  assert.equal(octaneRes.status, 0, octaneRes.stderr);
  assert.match(octaneRes.stdout, /octane router app/);
  const octaneApp = join(parent, 'my-octane-tabs');
  const octaneFiles = tree(octaneApp).sort();
  assert.ok(octaneFiles.includes('src/App.tsrx'));
  assert.ok(!octaneFiles.includes('src/App.tsx'));
  assert.ok(!octaneFiles.includes('tsconfig.json'));
  assertNoUnfilledPlaceholders(octaneApp, octaneFiles);
  assert.ok(readFileSync(join(octaneApp, 'README.md'), 'utf8').includes('@bake-native/octane-router'));
  assertCleanDependencies(octaneApp);
  assert.match(readFileSync(join(octaneApp, 'bake.config.ts'), 'utf8'), /compiler: \{ strong: true \}/);
});

test('create-bake-app scaffolds shadcn template for React and Octane with Tailwind v4 config', () => {
  const parent = tempDir('create-bake-shadcn-');

  const reactRes = runCreate(
    ['ui-react', '--template', 'shadcn', '--theme', 'violet', '--renderer', 'react', '--targets', 'web,ios'],
    parent,
  );
  assert.equal(reactRes.status, 0, reactRes.stderr);
  const reactApp = join(parent, 'ui-react');
  const reactFiles = tree(reactApp).sort();
  for (const required of [
    'postcss.config.ts',
    'components.json',
    'src/App.tsx',
    'src/styles.css',
    'src/lib/utils.ts',
    'src/components/ui/button.tsx',
    'src/components/ui/card.tsx',
    'src/components/ui/badge.tsx',
  ]) {
    assert.ok(reactFiles.includes(required), `missing ${required}`);
  }
  assert.ok(!reactFiles.some((f) => f.endsWith('.tsrx')));
  assertNoUnfilledPlaceholders(reactApp, reactFiles);
  assertCleanDependencies(reactApp);
  const reactPkg = JSON.parse(readFileSync(join(reactApp, 'package.json'), 'utf8'));
  assert.ok(reactPkg.dependencies['@base-ui/react']);
  assert.ok(reactPkg.dependencies['lucide-react']);
  assert.equal(JSON.parse(readFileSync(join(reactApp, 'components.json'), 'utf8')).style, 'base-nova');
  assert.match(readFileSync(join(reactApp, 'src/styles.css'), 'utf8'), /--primary: #6d28d9/);
  assert.match(readFileSync(join(reactApp, 'src/components/ui/button.tsx'), 'utf8'), /@base-ui\/react\/button/);
  assert.doesNotMatch(readFileSync(join(reactApp, 'src/components/ui/button.native.tsx'), 'utf8'), /@base-ui/);
  assert.ok(reactPkg.dependencies['class-variance-authority']);
  assert.ok(reactPkg.dependencies.clsx);
  assert.ok(reactPkg.dependencies['tailwind-merge']);
  assert.ok(reactPkg.devDependencies.tailwindcss);
  assert.ok(reactPkg.devDependencies['@tailwindcss/postcss']);
  assert.ok(reactPkg.devDependencies.postcss);
  assert.match(readFileSync(join(reactApp, 'bake.config.ts'), 'utf8'), /fonts: \['geist'\]/);
  const reactTsconfig = JSON.parse(readFileSync(join(reactApp, 'tsconfig.json'), 'utf8'));
  assert.deepEqual(reactTsconfig.compilerOptions.paths, { '@/*': ['./src/*'] });

  const octaneRes = runCreate(
    ['ui-octane', '--template', 'shadcn', '--renderer', 'octane', '--targets', 'web'],
    parent,
  );
  assert.equal(octaneRes.status, 0, octaneRes.stderr);
  const octaneApp = join(parent, 'ui-octane');
  const octaneFiles = tree(octaneApp).sort();
  for (const required of [
    'postcss.config.ts',
    'src/App.tsrx',
    'src/styles.css',
    'src/lib/utils.ts',
    'src/components/ui/button.tsrx',
    'src/components/ui/card.tsrx',
    'src/components/ui/badge.tsrx',
  ]) {
    assert.ok(octaneFiles.includes(required), `missing ${required}`);
  }
  assert.ok(!octaneFiles.some((f) => f.endsWith('.tsx')));
  assert.ok(!octaneFiles.includes('components.json'));
  assertNoUnfilledPlaceholders(octaneApp, octaneFiles);
  assertCleanDependencies(octaneApp);
});

test('target filtering omits unselected native hosts, scripts, and screens package', () => {
  const parent = tempDir('create-bake-targets-');

  const webOnly = runCreate(['web-only', '--targets', 'web'], parent);
  assert.equal(webOnly.status, 0, webOnly.stderr);
  const webApp = join(parent, 'web-only');
  const webFiles = tree(webApp);
  for (const dir of ['ios/', 'macos/', 'android/', 'windows/']) {
    assert.ok(!webFiles.some((f) => f.startsWith(dir)), `unexpected ${dir}`);
  }
  assert.ok(!webFiles.includes('native/bake-native-screen/BakeNativeScreen.native.ts'));
  const webPkg = JSON.parse(readFileSync(join(webApp, 'package.json'), 'utf8'));
  assert.equal(webPkg.dependencies['@bake-native/screens'], undefined);
  assert.ok(webPkg.devDependencies['bake-native']);
  assert.equal(webPkg.devDependencies.vite, undefined);
  assert.ok(!webFiles.includes('vite.config.ts'));
  assert.deepEqual(webPkg.scripts, {
    build: 'bake build --target web',
    web: 'bake run web',
    'build:web': 'bake build --target web',
    dev: 'bake dev',
  });

  const allTargets = runCreate(['all-targets'], parent);
  assert.equal(allTargets.status, 0, allTargets.stderr);
  const allApp = join(parent, 'all-targets');
  const allPkg = JSON.parse(readFileSync(join(allApp, 'package.json'), 'utf8'));
  for (const target of ['web', 'ios', 'android', 'mac', 'windows']) {
    assert.equal(allPkg.scripts[target], `bake run ${target}`);
  }
  assert.equal(allPkg.scripts.dev, 'bake dev');
  for (const host of ['macos/src/main.rs', 'windows/src/main.rs']) {
    const source = readFileSync(join(allApp, host), 'utf8');
    assert.match(source, /#\[cfg\(debug_assertions\)\]/, host);
    assert.match(source, /BAKE_BUNDLE/, host);
    assert.match(source, /BAKE_DEV_SERVER/, host);
    assert.match(source, /show_titlebar: .*window\.title_bar.*!= Some\("hidden"\)/, host);
    assert.match(source, /titlebar_overlay: .*window\.title_bar.*== Some\("overlay"\)/, host);
  }

  const mobileOnly = runCreate(['mobile-only', '--targets', 'android,ios'], parent);
  assert.equal(mobileOnly.status, 0, mobileOnly.stderr);
  const mobileApp = join(parent, 'mobile-only');
  const mobileFiles = tree(mobileApp);
  assert.ok(mobileFiles.includes('ios/project.yml'));
  assert.ok(mobileFiles.includes('android/settings.gradle.kts'));
  assert.ok(mobileFiles.includes('native/bake-native-screen/BakeNativeScreen.native.ts'));
  assert.ok(!mobileFiles.some((f) => f.startsWith('macos/') || f.startsWith('windows/')));
  assert.match(readFileSync(join(mobileApp, 'bake.config.ts'), 'utf8'), /targets: \['ios', 'android'\],/);
  const spec = readFileSync(join(mobileApp, 'ios/project.yml'), 'utf8');
  assert.equal(spec.match(/OTHER_LDFLAGS:/g)?.length, 1);
  assert.match(spec, /product: BakeNativeKit/);
  for (const host of ['ios/App/App.swift', 'android/app/src/main/kotlin/MainActivity.kt']) {
    const source = readFileSync(join(mobileApp, host), 'utf8');
    const registration = source.indexOf('rootView.registerModule(module)');
    assert.ok(registration >= 0 && registration < source.indexOf('rootView.loadBundle'), host);
  }
  const appSwift = readFileSync(join(mobileApp, 'ios/App/App.swift'), 'utf8');
  assert.match(appSwift, /isNavigationBarHidden\s*=\s*true/);
  // Under a visible bar UIKit asks the navigation controller for the status bar style, not the screen.
  assert.match(appSwift, /childForStatusBarStyle: UIViewController\? \{ topViewController \}/);
  assert.doesNotMatch(appSwift, /[^\w]UINavigationController\(rootViewController/);
  // The framework from npm is a release build, so only the app can ask for the error panel, and only in debug.
  const panel = [...appSwift.matchAll(/^\s*#if DEBUG\n\s*rootView\.showsUncaughtErrors = true\n\s*#endif$/gm)];
  assert.equal(panel.length, 1);
  assert.equal(appSwift.match(/showsUncaughtErrors/g)?.length, 1);
  assert.ok(panel[0].index < appSwift.indexOf('rootView.loadBundle'));
  const mobilePkg = JSON.parse(readFileSync(join(mobileApp, 'package.json'), 'utf8'));
  for (const target of ['ios', 'android']) {
    assert.equal(mobilePkg.scripts[target], `bake run ${target}`);
    assert.equal(mobilePkg.scripts[`build:${target}`], `bake package ${target} --standalone`);
  }
  assert.equal(mobilePkg.scripts.dev, 'bake dev');
  assert.equal(mobilePkg.scripts['package:ios'], 'bake package ios');
  assert.equal(mobilePkg.scripts['package:android'], 'bake package android');
});

test('default registry modules are installed and match bake module diff', () => {
  const parent = tempDir('create-bake-modules-');
  const result = runCreate(['mod-app', '--targets', 'web,android,windows'], parent);
  assert.equal(result.status, 0, result.stderr);
  const index = JSON.parse(readFileSync(join(repo, 'registry/r/index.json'), 'utf8'));
  const summary = ['clipboard', 'linking', 'share', 'haptics']
    .map((name) => `${name}@${index.modules[name].latest}`)
    .join(', ');
  assert.ok(result.stdout.includes('modules  ' + summary));
  assert.match(result.stdout, /note {5}not every target has an implementation yet: haptics \(no windows\)/);
  const app = join(parent, 'mod-app');
  const lock = JSON.parse(readFileSync(join(app, 'bake-modules.json'), 'utf8'));
  assert.deepEqual(Object.keys(lock.modules), ['clipboard', 'haptics', 'linking', 'share']);
  mkdirSync(join(app, 'node_modules/@bake-native'), { recursive: true });
  symlinkSync(join(repo, 'packages/cli'), join(app, 'node_modules/bake-native'), 'junction');
  symlinkSync(join(repo, 'packages/core'), join(app, 'node_modules/@bake-native/core'), 'junction');
  const diff = spawnSync(process.execPath, [bake, 'module', 'diff', '--root', app, '--stat'], { encoding: 'utf8' });
  assert.equal(diff.status, 0, diff.stderr);
  assert.ok(diff.stdout.includes(`clipboard  ${index.modules.clipboard.latest}  (no local changes, up to date)`));
});

test('CLI flags: --yes, --app-id, --dir, non-TTY error, package manager detection, and bake create removed', () => {
  const parent = tempDir('create-bake-cli-');

  const noName = runCreate([], parent);
  assert.equal(noName.status, 2);
  assert.match(noName.stderr, /Missing project name/);

  const withYes = runCreate(['-y', '--targets', 'web'], parent, { npm_config_user_agent: 'npm/11.0.0 node/v24.0.0' });
  assert.equal(withYes.status, 0, withYes.stderr);
  assert.ok(existsSync(join(parent, 'my-bake-app/package.json')));
  assert.match(withYes.stdout, /npm install/);
  assert.match(withYes.stdout, /npm run web/);

  const custom = runCreate(
    ['demo-app', '--dir', 'custom-dir', '--app-id', 'com.acme.demo', '--targets', 'web,ios'],
    parent,
  );
  assert.equal(custom.status, 0, custom.stderr);
  assert.match(readFileSync(join(parent, 'custom-dir/bake.config.ts'), 'utf8'), /appId: 'com\.acme\.demo'/);

  // Refuses a non-empty destination directory.
  const clash = runCreate(['demo-app', '--dir', 'custom-dir', '--targets', 'web'], parent);
  assert.notEqual(clash.status, 0);

  // `bake create` is no longer a command in @bake-native/core.
  const removed = spawnSync(process.execPath, [bake, 'create', 'foo'], { cwd: parent, encoding: 'utf8' });
  assert.equal(removed.status, 2);
});

test('standalone create-bake-app scaffolds macOS and Windows for prebuilt execution without --bakenative', () => {
  const parent = tempDir('create-bake-desktop-prebuilt-');
  const isolated = join(parent, 'package');
  for (const path of ['dist', 'templates', 'package.json']) {
    cpSync(join(pkgRoot, path), join(isolated, path), { recursive: true });
  }
  const result = spawnSync(
    process.execPath,
    [
      join(isolated, 'dist/bin.js'),
      'desk-app',
      '--targets',
      'mac,windows',
      '--registry',
      join(repo, 'registry/r'),
    ],
    { cwd: parent, encoding: 'utf8', env: registryEnv(parent) },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /Clone BakeNative|does not exist yet/);

  const app = join(parent, 'desk-app');
  const pkg = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.mac, 'bake run mac');
  assert.equal(pkg.scripts.windows, 'bake run windows');
  assert.equal(pkg.scripts['build:mac'], 'bake package desktop --target mac --viewport 640x480');
  assert.equal(pkg.scripts['build:windows'], 'bake package desktop --target windows --viewport 640x480');
  const readme = readFileSync(join(app, 'README.md'), 'utf8');
  assert.match(readme, /prebuilt GPUI desktop host/);
  assert.doesNotMatch(readme, /Clone BakeNative there/);
});
