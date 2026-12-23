import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseAndroidAbis } from '@bake-native/codegen';
import { readZip } from './aar-check.ts';
import { androidRuntime } from './android-runtime.ts';
import { missingIntlLibrary, missingIntlMessage } from './missing-intl-library.ts';
import { androidSdk } from './mobile-android.js';
import type { MobileBuildOptions, MobileBuildTools } from './mobile-app.js';

function sourceRuntime(
  checkout: string,
  opts: MobileBuildOptions,
  tools: MobileBuildTools,
  env: NodeJS.ProcessEnv,
  abis: string,
) {
  const ndkDir = join(env.ANDROID_HOME!, 'ndk');
  const ndk =
    env.ANDROID_NDK_ROOT ||
    env.ANDROID_NDK_HOME ||
    (existsSync(ndkDir) &&
      readdirSync(ndkDir)
        .filter((name) => /^\d/.test(name) && existsSync(join(ndkDir, name, 'toolchains')))
        .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0]);
  if (!ndk)
    throw new Error('Android source builds need an NDK. Install it via the SDK Manager or set ANDROID_NDK_ROOT.');
  const artifacts = resolve(env.BAKE_HERMES_ARTIFACTS || join(checkout, 'native/hermes/artifacts'));
  const nativeEnv = {
    ...env,
    BAKE_ANDROID_ABIS: abis,
    ...(opts.hermesc ? { BAKE_HERMESC: resolve(opts.hermesc) } : {}),
    BAKE_HERMES_ARTIFACTS: artifacts,
    ANDROID_NDK_ROOT: resolve(ndkDir, ndk),
  };
  if (
    !env.BAKE_HERMES_ARTIFACTS &&
    abis.split(',').some((abi) => !existsSync(join(artifacts, 'android', abi, 'libbakehermes.so')))
  ) {
    tools.exec('bash', ['tools/build-hermes/android.sh'], {
      cwd: checkout,
      env: { ...nativeEnv, HERMES_ANDROID_ABIS: abis },
    });
  }
  tools.exec('sh', ['native/android/bakenative/build-rust.sh'], { cwd: checkout, env: nativeEnv });
  return checkout;
}

function apkPath(dir: string) {
  // Output metadata identifies the new APK even when a previous build left an
  // unsigned (or signed) APK in the same directory.
  const metadata = join(dir, 'output-metadata.json');
  if (existsSync(metadata)) {
    const entries = JSON.parse(readFileSync(metadata, 'utf8')).elements;
    const file = Array.isArray(entries) && entries.length === 1 && entries[0].outputFile;
    if (typeof file === 'string' && file === basename(file) && file.endsWith('.apk')) return file;
  } else {
    const files = readdirSync(dir).filter((file) => file.endsWith('.apk'));
    if (files.length === 1) return files[0];
  }
  throw new Error(`Expected a single APK in ${dir}. Split APKs are unsupported.`);
}

export function buildAndroidApp(opts: MobileBuildOptions, tools: MobileBuildTools) {
  const host = join(opts.root, 'android');
  const sdk = androidSdk(tools.env, tools.platform);
  const env: NodeJS.ProcessEnv = { ...tools.env, ANDROID_HOME: sdk };
  const selected = parseAndroidAbis(opts.abi || env.BAKE_ANDROID_ABIS || 'arm64-v8a,x86_64').map(({ abi }) => abi);
  const abis = selected.join(',');
  const { repository, checkout, version } = androidRuntime(host, env, opts.bakenative);
  const runtime =
    repository !== undefined
      ? `-Pbakenative.maven=${/^(?:https?|file):\/\//.test(repository) ? repository : resolve(repository)}`
      : `-Pbakenative.checkout=${sourceRuntime(checkout, opts, tools, env, abis)}`;
  const config = opts.release || opts.aab ? 'Release' : 'Debug';
  const variant = config.toLowerCase();
  const args = [`:app:${opts.aab ? 'bundle' : 'assemble'}${config}`, runtime, `-Pbakenative.abis=${abis}`];
  if (version) args.push(`-Pbakenative.version=${version}`);
  if (opts.run && opts.release && !opts.aab) args.push('-Pbakenative.run=true');
  if (tools.platform === 'win32') {
    const java = env.JAVA_HOME ? join(env.JAVA_HOME, 'bin/java.exe') : 'java.exe';
    tools.exec(
      java,
      ['-classpath', 'gradle/wrapper/gradle-wrapper.jar', 'org.gradle.wrapper.GradleWrapperMain', ...args],
      { cwd: host, env },
    );
  } else {
    tools.exec('sh', ['gradlew', ...args], { cwd: host, env });
  }
  const dir = join(host, 'app/build/outputs', opts.aab ? 'bundle' : 'apk', variant);
  const file = opts.aab ? `app-${variant}.aab` : apkPath(dir);
  if (opts.run && file.endsWith('-unsigned.apk'))
    throw new Error('Cannot install an unsigned APK. Configure release signing in android/app/build.gradle.kts.');
  const product = join(dir, file);
  // Gradle accepts ABI filters even when the AAR has no native libraries for
  // that ABI. Fail here instead of crashing on the first System.loadLibrary.
  const entries = readZip(readFileSync(product));
  const files = new Set(entries.map(({ name }) => name));
  for (const abi of selected) {
    const lib = `${opts.aab ? 'base/' : ''}lib/${abi}/libbakenative.so`;
    if (!files.has(lib)) throw new Error(`${file} is missing ${lib}. Use a BakeNative runtime built for ${abi}.`);
  }
  const intl = missingIntlLibrary(entries, `${opts.aab ? 'base/' : ''}lib/`, selected);
  if (intl) throw new Error(missingIntlMessage(intl, 'Android', opts.intlUses));
  return product;
}
