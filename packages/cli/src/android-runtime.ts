import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { COMPAT } from './compat.ts';
import { cliRoot } from './package-root.ts';

export function androidRuntime(host: string, env: NodeJS.ProcessEnv, bakenative?: string) {
  const repository = env.BAKE_ANDROID_MAVEN?.trim();
  if (repository && bakenative) throw new Error('Choose either BAKE_ANDROID_MAVEN or --bakenative.');
  if (repository) return { repository };

  const settingsFile = join(host, 'settings.gradle.kts');
  const settings = existsSync(settingsFile) ? readFileSync(settingsFile, 'utf8') : '';
  const path = /\bval bakenative = file\("([^"]+)"\)/.exec(settings)?.[1];
  const checkout = bakenative ? resolve(bakenative) : path && resolve(host, path);
  if (checkout && existsSync(join(checkout, 'native/android/bakenative/build-rust.sh'))) return { checkout };

  const bundled = join(cliRoot, 'android');
  const version = COMPAT['@bake-native/core'];
  if (!bakenative && existsSync(join(bundled, 'com/bakenative/bakenative', version, `bakenative-${version}.aar`)))
    return { repository: bundled, version };
  throw new Error(
    'Android runtime missing. Set BAKE_ANDROID_MAVEN to a runtime Maven repository or pass --bakenative <checkout>.',
  );
}
