import { isAbsolute, resolve } from 'node:path';
import { or } from '@optique/core/constructs';
import { type Message, message } from '@optique/core/message';
import { map, optional } from '@optique/core/modifiers';
import { flag } from '@optique/core/primitives';
import type { AppIds } from '../../src/app-id.ts';
import type { ValueParser } from '@optique/core/valueparser';
import type { BakeTarget } from '../../src/config.js';
import { webIconPath } from '../../src/web-favicon.ts';
import { type ConfigFs, defaultConfigFs } from './fs.ts';
import { ANDROID_MIN_SDK, ConfigError, type LoadedConfig, TARGETS } from './types.ts';

/** `--target web,ios`: a list of targets, each once. */
export const targetList: ValueParser<'sync', BakeTarget[]> = {
  mode: 'sync',
  metavar: 'TARGETS',
  placeholder: ['web'],
  parse(input) {
    const targets: BakeTarget[] = [];
    // PowerShell passes `--target web,windows` to a .ps1 shim (pnpm.ps1, npm's bake.ps1) as an array,
    // which the shim joins with spaces: "web windows". Commas and spaces both separate targets.
    for (const token of input.split(/[\s,]+/).filter(Boolean)) {
      const target = TARGETS.find((platform) => platform === token.trim());
      if (!target)
        return { success: false, error: message`Unknown target ${token}. Choose from ${TARGETS.join(', ')}.` };
      if (!targets.includes(target)) targets.push(target);
    }
    if (!targets.length)
      return { success: false, error: message`Specify at least one target from ${TARGETS.join(', ')}.` };
    return { success: true, value: targets };
  },
  format: (targets) => targets.join(','),
};

/** --strict-aot / --no-strict-aot: true / false; undefined when neither is given (then
 *  "bakenative": { "strictAot" } in package.json decides, and strict is the default). */
export function strictAotFlag(on: Message) {
  return optional(
    or(
      map(flag('--strict-aot', { description: on }), () => true as const),
      map(
        flag('--no-strict-aot', {
          description: message`Turn strict AOT off: findings are warnings (also "bakenative": { "strictAot": false } in package.json).`,
        }),
        () => false as const,
      ),
    ),
  );
}

/** `--viewport WIDTHxHEIGHT`: positive finite dimensions (e.g. 800x600). */
export const viewportParser: ValueParser<'sync', string> = {
  mode: 'sync',
  metavar: 'WIDTHxHEIGHT',
  placeholder: '800x600',
  parse(input) {
    const match = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(input);
    if (!match)
      return { success: false, error: message`Expected WIDTHxHEIGHT with positive numbers, such as 800x600.` };
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0)
      return { success: false, error: message`Expected WIDTHxHEIGHT with positive numbers, such as 800x600.` };
    return { success: true, value: input };
  },
  format: (value) => value,
};

function isExistingFile(file: string, fs: Pick<ConfigFs, 'statSync'>): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Resolve a `--style` value: relative to `--root` first, else cwd for non-relative paths, else package specifier. */
export function resolveStyleArg(
  root: string,
  style: string,
  fs: Pick<ConfigFs, 'existsSync' | 'statSync' | 'cwd'> = defaultConfigFs,
): string {
  if (!style.trim()) throw new Error('--style: stylesheet path cannot be empty.');
  const inRoot = resolve(root, style);
  if (isExistingFile(inRoot, fs)) return inRoot;
  const inCwd = resolve(fs.cwd?.() ?? process.cwd(), style);
  const looksLikePath =
    style === '.' ||
    style === '..' ||
    style.startsWith('./') ||
    style.startsWith('../') ||
    style.startsWith('.\\') ||
    style.startsWith('..\\') ||
    isAbsolute(style);
  if (looksLikePath) {
    if (isExistingFile(inCwd, fs)) return inCwd;
    if (fs.existsSync(inRoot) || fs.existsSync(inCwd)) {
      throw new Error(`--style: expected a CSS file, not a directory: ${style}`);
    }
    throw new Error(`--style: stylesheet not found: ${style}`);
  }
  return isExistingFile(inCwd, fs) ? inCwd : style;
}

/** Shared `bake.config.ts` fields forwarded into `buildTargets` / `buildNative` / `preflight`. */
export function configBuildFields(config: LoadedConfig | null) {
  return {
    appIds: config?.config.app as AppIds | undefined,
    androidMinSdk: config?.androidMinSdk ?? ANDROID_MIN_SDK,
    iosMinimumOSVersion: config?.iosTarget?.minimumOSVersion,
    permissions: config?.permissions,
    renderer: config?.config.renderer,
    vite: config?.config.vite,
    fontSettings: config?.fontSettings,
    compiler: config?.compiler,
    direct: config?.direct ?? { on: true, exclude: [] },
    css: config?.css ?? { webOnly: [] },
    notices: config?.notices ?? [],
    locales: config?.locales ?? [],
    intl: config?.intl ?? [],
    screens: config?.screens,
    unbaked: config ? !config.bake : false,
    allowEmptyFirstScreen: config?.config.allowEmptyFirstScreen,
    prefetch: config?.prefetch ?? true,
    ...(config?.prefetchTokenRefresh ? { prefetchTokenRefresh: config.prefetchTokenRefresh } : {}),
    resumable: config?.resumable.enabled ?? true,
    resumableWake: config?.resumable.wake ?? 'frame',
    sourcemap: config?.sourcemap ?? true,
    devtools: config?.devtools,
    plugins: config?.plugins ?? [],
    webIcon: webIconPath(config),
    viewportFit: config?.config.viewportFit,
  };
}

/**
 * The targets a command runs on: `--target` when given (each must be declared by the config, if
 * there is one), else the config's targets (`fromConfig` narrows them per command), else
 * `fallback`, the command's default without a config (unchanged from before bake.config.ts).
 */
export function resolveTargets<T extends string>(
  requested: T[] | undefined,
  config: LoadedConfig | null,
  fallback: T[],
  fromConfig: (declared: BakeTarget[]) => T[] = (declared) => declared as T[],
): T[] {
  if (requested) {
    if (config) {
      const missing = requested.filter((t) => !(config.targets as string[]).includes(t));
      if (missing.length)
        throw new ConfigError(
          `this app does not target ${missing.join(', ')}; add ${missing.length === 1 ? 'it' : 'them'} to targets in ${config.name} (declared: ${config.targets.join(', ')})`,
        );
    }
    return requested;
  }
  return config ? fromConfig(config.targets) : fallback;
}
