#!/usr/bin/env node
// Which classes of a minified app name an Android API above MIN_SDK. Lint checks the source, but the app
// that uses the AAR runs R8 over it, and R8 moves code: a cast it had moved in front of a version check
// crashed every text on Android 9. It also checks that what the host looks up by name is still there.
//   node tools/check-android-dex.ts            package the AAR, build tools/android-api/consumer, check it
//     --agp <version> --gradle <gradle> --compile-sdk <level>   with other build tools
//   node tools/check-android-dex.ts --apk <apk> --mapping <mapping.txt>   check an app that is built
//     --verbose   also print what is allowed, and why
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { hasAppCompat, missingByName } from './android-api/by-name.ts';
import {
  allowedBecause,
  hasKeepRule,
  KEEP_RULE,
  isJudged,
  newerApis,
  OTHER_LIBRARY,
  parseApiLevels,
  parseMapping,
  type NewerApi,
} from './android-api/dex.ts';
import { testLibrariesIn } from './android-api/published.ts';
import { zipEntries } from './release/stage-toolchain.ts';

/** Android 9, as in check-android-api.ts. */
const MIN_SDK = 28;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = join(root, '.bake-check/android-dex');
const consumer = join(root, 'tools/android-api/consumer');
const version = '0.0.0-dex-check';

const { values: options } = parseArgs({
  options: {
    apk: { type: 'string' },
    mapping: { type: 'string' },
    agp: { type: 'string' },
    gradle: { type: 'string' },
    'compile-sdk': { type: 'string' },
    verbose: { type: 'boolean' },
  },
});

const sdk =
  process.env.ANDROID_HOME ??
  process.env.ANDROID_SDK_ROOT ??
  (process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk')
    : join(homedir(), process.platform === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk'));

function sdkFile(...path: string[]): string {
  const file = join(sdk, ...path);
  if (!existsSync(file)) throw new Error(`${file} is missing: install it with the Android SDK manager`);
  return file;
}

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const problems: string[] = [];

type App = { name: string; apk: string; mapping: string };

function timed<T>(what: string, work: () => T): T {
  const start = performance.now();
  const result = work();
  console.log(`${what}: ${((performance.now() - start) / 1000).toFixed(1)} s`);
  return result;
}

/** The app without AppCompat, and the one with it. */
function buildConsumer(): App[] {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const maven = join(work, 'maven');
  const published = [`-Pbakenative.maven=${maven}`, `-Pbakenative.version=${version}`];
  // The AAR as we ship it, without its native library.
  run('sh', [
    'native/android/gradlew',
    '--project-dir',
    'native/android',
    '-Pbakenative.runtimeAar=true',
    ...published,
    ':bakenative:publishReleasePublicationToBakenativeRepository',
  ]);
  const library = join(maven, 'com/bakenative/bakenative', version);
  const read = (extension: string) => readFileSync(join(library, `bakenative-${version}.${extension}`));
  const aar = read('aar');
  problems.push(
    ...testLibrariesIn(aar, { 'the POM': read('pom').toString(), 'the Gradle module': read('module').toString() }),
  );
  const rules = zipEntries(aar).get('proguard.txt');
  if (!rules || !hasKeepRule(rules().toString())) {
    problems.push(`The AAR's proguard.txt lacks ${KEEP_RULE}`);
  }
  const consumerArgs = [
    // The daemon of another Gradle would keep the folder open, and Windows could not empty it for the next run.
    ...(options.gradle ? [options.gradle, '--no-daemon'] : ['native/android/gradlew']),
    '--project-dir',
    consumer,
    '--project-cache-dir',
    join(work, 'gradle'),
    ...published,
    `-Pout=${join(work, 'consumer')}`,
    ...(options.agp ? [`-Pagp=${options.agp}`] : []),
    ...(options['compile-sdk'] ? [`-PcompileSdk=${options['compile-sdk']}`] : []),
  ];
  timed('both consumer apps', () => run('sh', [...consumerArgs, 'checkRuntimeKotlin', 'assembleRelease']));
  // Android's own rule: an app for an older version than the AAR needs does not build.
  const below = spawnSync('sh', [...consumerArgs, `-Pbelow=${MIN_SDK - 1}`, 'processPlainReleaseMainManifest'], {
    cwd: root,
    encoding: 'utf8',
  });
  const refused = `uses-sdk:minSdkVersion ${MIN_SDK - 1} cannot be smaller than version ${MIN_SDK} declared in library`;
  if (below.status === 0 || !`${below.stdout}${below.stderr}`.includes(refused)) {
    problems.push(`An app with minSdk ${MIN_SDK - 1} was not refused with "${refused}"`);
  }
  const outputs = join(work, 'consumer/outputs');
  return ['plain', 'appcompat'].map((name) => {
    const folder = join(outputs, 'apk', name, 'release');
    const apk = readdirSync(folder).find((file) => file.endsWith('.apk'));
    if (!apk) throw new Error(`The ${name} consumer app has no APK`);
    return { name, apk: join(folder, apk), mapping: join(outputs, 'mapping', `${name}Release`, 'mapping.txt') };
  });
}

if (!options.apk !== !options.mapping) throw new Error('--apk and --mapping go together');
const apps: App[] = options.apk
  ? [{ name: 'app', apk: resolve(options.apk), mapping: resolve(options.mapping!) }]
  : buildConsumer();

const levels = parseApiLevels(readFileSync(sdkFile('platforms/android-37.0/data/api-versions.xml'), 'utf8'));
const lost: string[] = [];
const hidden = new Set(
  Object.keys(
    (
      JSON.parse(readFileSync(join(root, 'tools/android-api/android-9-hidden.json'), 'utf8')) as {
        methods: Record<string, string>;
      }
    ).methods,
  ),
);
const line = (use: NewerApi) =>
  `${use.owner}${use.method ? ` (${use.method})` : ''}: ${use.use} ${use.api}, API ${use.since}`;

function checkApp(app: App): void {
  // Unpacked first: dexdump cannot read an APK on Windows.
  const dexDir = join(work, 'dex');
  rmSync(dexDir, { recursive: true, force: true });
  mkdirSync(dexDir, { recursive: true });
  const dexFiles = [...zipEntries(readFileSync(app.apk))]
    .filter(([name]) => /^classes\d*\.dex$/.test(name))
    .map(([name, data]) => {
      writeFileSync(join(dexDir, name), data());
      return join(dexDir, name);
    });
  const dump = spawnSync(
    sdkFile('build-tools/37.0.0', process.platform === 'win32' ? 'dexdump.exe' : 'dexdump'),
    ['-d', ...dexFiles],
    { encoding: 'latin1', maxBuffer: 2 ** 30 },
  );
  if (dump.error) throw dump.error;
  if (dump.status !== 0) throw new Error(`dexdump: ${dump.stderr}`);
  const mappingLines = readFileSync(app.mapping, 'utf8').split(/\r?\n/);
  const names = parseMapping(mappingLines);
  const dumpLines = dump.stdout.split(/\r?\n/);
  const report = newerApis(dumpLines, levels, names, MIN_SDK);

  if (app.name === 'appcompat' || hasAppCompat(names)) lost.push(...missingByName(dumpLines, names));
  else console.log('not checked: members of AppCompat, which this app does not have');
  // Else both apps are the same one, and the app of a company without AppCompat was not checked.
  if (app.name === 'plain' && hasAppCompat(names)) problems.push('The plain consumer app contains AppCompat');

  if (!options.apk) {
    // A class that is not in the app was not checked.
    const guarded = join(root, 'native/android/bakenative/src/main/kotlin/com/bakenative/newer');
    if (!existsSync(guarded)) problems.push(`${guarded} is missing: the guarded package`);
    for (const file of existsSync(guarded) ? readdirSync(guarded) : []) {
      const name = `com.bakenative.newer.${file.replace(/\.kt$/, '')}`;
      if (!names.classes.has(name))
        problems.push(`${name} is not in the ${app.name} consumer app, so nothing checked its use`);
    }
  }

  const allowed = new Map<string, NewerApi[]>();
  let libraries = 0;
  for (const use of report.found) {
    if (!isJudged(use)) {
      libraries++;
      continue;
    }
    const why = allowedBecause(use, report, hidden);
    if (!why) problems.push(`${app.name}: ${line(use)}`);
    else (allowed.get(why) ?? allowed.set(why, []).get(why)!).push(use);
  }

  console.log(`${app.name}: ${mappingLines.slice(0, 3).join(', ')}`);
  for (const [why, uses] of allowed) {
    console.log(`allowed, ${why}: ${uses.length} uses in ${new Set(uses.map((use) => use.owner)).size} classes`);
    if (options.verbose)
      for (const use of uses) {
        const from = why === OTHER_LIBRARY ? `, called by ${[...report.callers.get(use.at)!.keys()].join(', ')}` : '';
        console.log(`  ${line(use)}${from}`);
      }
  }
  console.log(`not checked: ${libraries} uses in other libraries`);
}

for (const app of apps) timed(`dex of ${app.name}`, () => checkApp(app));
if (problems.length) {
  for (const problem of problems) console.error(problem);
  console.error(
    `\n${problems.length} problems. Android ${MIN_SDK} runs these classes and does not have these APIs. Move the call into a class of ` +
      'com.bakenative.newer, named with its API level, and pass values of newer types as Any.',
  );
}
if (lost.length) {
  for (const member of lost) console.error(member);
  console.error(
    `\n${lost.length} members of AppCompat that the host looks up by name are not in the shrunk app. The header then has no ` +
      'app bar, or the lookup throws in the app. consumer-rules.pro has to keep them.',
  );
}
if (problems.length || lost.length) process.exit(1);
console.log(`Android dex: only guarded classes name an API above ${MIN_SDK}`);
