import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { object, or } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { map, multiple, optional, withDefault } from '@optique/core/modifiers';
import type { InferValue } from '@optique/core/parser';
import { command, constant, flag, option } from '@optique/core/primitives';
import { integer, string } from '@optique/core/valueparser';
import type { BakeTarget } from '../src/config.js';
import { defaultHermesc } from '../src/toolchain.js';
import { desktopDisplayName } from '../src/desktop-launch.ts';
import {
  configBuildFields,
  loadBakeConfig,
  resolveStyleArg,
  resolveTargets,
  strictAotFlag,
  targetList,
} from './config.js';

const path = string({ metavar: 'PATH' });
type Metavar = NonNullable<Parameters<typeof string>[0]>['metavar'];
const nonEmpty = (metavar: Metavar, label: string) =>
  string({
    metavar,
    pattern: /\S/,
    errors: { patternMismatch: message`${label} cannot be empty.` },
  });
const APPLE_ID = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/;
const ANDROID_ID = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const DEFAULT_IOS_BUNDLE_ID = 'com.bakenative.examples.brownfield';
const DEFAULT_ANDROID_PACKAGE = 'com.bakenative.example';

function resolvePathOrCommand(value: string): string {
  return value.includes('/') || value.includes('\\') || existsSync(value) ? resolve(value) : value;
}

/** DevTools flags shared by `bake dev` and `bake run`, so both accept and resolve them alike. */
export const devtoolsOptions = {
  // Not `devtools`: build options already carry bake.config.ts's `devtools` object under that key.
  devtoolsServer: optional(
    or(
      map(
        flag('--devtools', {
          description: message`Enable Chrome DevTools (CDP) server (on by default).`,
        }),
        () => true as const,
      ),
      map(
        flag('--no-devtools', {
          description: message`Disable the Chrome DevTools (CDP) server.`,
        }),
        () => false as const,
      ),
    ),
  ),
  openDevtools: optional(
    or(
      map(
        flag('--open-devtools', {
          description: message`Open Chrome DevTools automatically on startup (default in interactive dev mode).`,
        }),
        () => true as const,
      ),
      map(
        flag('--no-open-devtools', {
          description: message`Do not auto-open Chrome DevTools on startup (press j in the terminal to open it later).`,
        }),
        () => false as const,
      ),
    ),
  ),
  devtoolsPort: optional(
    option('--devtools-port', integer({ min: 0, max: 65535, metavar: 'PORT' }), {
      description: message`Port of the Chrome DevTools (CDP) server (default: 8097; 0: any free port).`,
    }),
  ),
};

export const dev = command(
  'dev',
  object({
    command: constant('dev'),
    targets: optional(
      option('-t', '--target', targetList, {
        description: message`Comma-separated targets to rebuild and reload: web, ios, android, mac, windows. Default: web, or the first target in bake.config.ts when it does not list web. A target the config does not list is an error.`,
      }),
    ),
    root: withDefault(
      option('--root', path, {
        description: message`App directory (containing bake.config.ts or src/App.tsx / src/App.tsrx).`,
      }),
      '.',
    ),
    port: optional(
      option('--port', integer({ min: 0, max: 65535, metavar: 'PORT' }), {
        description: message`Port of the web target's server (default: 5180; 0: any free port).`,
      }),
    ),
    open: withDefault(flag('--open', { description: message`Open the web target in the default browser.` }), false),
    host: optional(
      option('--host', nonEmpty('PATH', '--host'), {
        description: message`Desktop host that runs the bundle from $BAKE_BUNDLE: windows, an exe ($BAKE_WINDOWS_HOST, staged examples/windows, or @bake-native/toolchain-win32-x64); mac, a binary or .app ($BAKE_MAC_HOST, checkout bakenative-app, or @bake-native/toolchain-darwin-arm64).`,
      }),
    ),
    udid: optional(
      option('--udid', nonEmpty('UDID', '--udid'), {
        description: message`iOS: the booted simulator (default: the only booted one; bake dev never boots one).`,
      }),
    ),
    bundleId: optional(
      option('--bundle-id', nonEmpty('ID', '--bundle-id'), {
        description: message`iOS: the host app's bundle identifier (default: app.ios.appId / app.appId in bake.config.ts, else ${DEFAULT_IOS_BUNDLE_ID}).`,
      }),
    ),
    iosHost: optional(
      option('--ios-host', nonEmpty('PATH', '--ios-host'), {
        description: message`iOS: a debug simulator .app to install before the first launch.`,
      }),
    ),
    serial: optional(
      option('--serial', nonEmpty('SERIAL', '--serial'), {
        description: message`Android: the device (default: $ANDROID_SERIAL, else the only one adb lists).`,
      }),
    ),
    package: optional(
      option('--package', nonEmpty('NAME', '--package'), {
        description: message`Android: the host app's package name (default: app.android.appId / app.appId in bake.config.ts, else ${DEFAULT_ANDROID_PACKAGE}).`,
      }),
    ),
    debounce: withDefault(option('--debounce', integer({ min: 0, max: 5000 }), { hidden: true }), 20),
    hermesc: optional(
      option('--hermesc', nonEmpty('PATH', '--hermesc'), { description: message`Path to the Hermes compiler.` }),
    ),
    hermescFlags: optional(
      option('--hermesc-flags', string({ metavar: 'FLAGS' }), {
        description: message`Space-separated flags passed to hermesc (default: -O0, about 3x faster than bake build's -O).`,
      }),
    ),
    styles: multiple(
      option('--style', nonEmpty('STYLESHEET', '--style'), {
        description: message`Global stylesheet loaded before src/styles.css (repeatable; matches bake build --style).`,
      }),
    ),
    json: withDefault(
      flag('--json', { description: message`Print one JSON event per line instead of the console log.` }),
      false,
    ),
    once: withDefault(
      flag('--once', { description: message`Build, launch and report the first screen, then exit.` }),
      false,
    ),
    strictAot: strictAotFlag(
      message`Fail rebuilds on AOT fast-path findings (the default; overrides "bakenative": { "strictAot": false }).`,
    ),
    ...devtoolsOptions,
  }),
  { brief: message`Rebuild and reload the app on every saved change.` },
);

export async function resolveDevOptions(input: InferValue<typeof dev>) {
  const root = resolve(input.root);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`Project directory not found: ${root}`);
  }
  // One target by default even when the config declares several: each one runs a device or a
  // host window. web when declared, else the first declared target.
  const config = await loadBakeConfig(root, { command: 'dev' });
  const targets = resolveTargets<BakeTarget>(input.targets, config, ['web'], (declared) => [
    declared.includes('web') ? 'web' : declared[0],
  ]);

  const hasWeb = targets.includes('web');
  const hasDesktop = targets.includes('windows') || targets.includes('mac');
  const hasIos = targets.includes('ios');
  const hasAndroid = targets.includes('android');
  const hasNative = targets.some((t) => t !== 'web');

  if (!hasWeb && input.port !== undefined) throw new Error('--port only applies when targeting web.');
  if (!hasWeb && input.open) throw new Error('--open only applies when targeting web.');
  if (!hasDesktop && input.host !== undefined) {
    throw new Error(
      hasIos
        ? '--host is for desktop targets (mac, windows); for iOS pass --ios-host <App.app>.'
        : '--host only applies when targeting mac or windows.',
    );
  }
  if (!hasIos && input.udid !== undefined) throw new Error('--udid only applies when targeting ios.');
  if (!hasIos && input.bundleId !== undefined) throw new Error('--bundle-id only applies when targeting ios.');
  if (!hasIos && input.iosHost !== undefined) throw new Error('--ios-host only applies when targeting ios.');
  if (!hasAndroid && input.serial !== undefined) throw new Error('--serial only applies when targeting android.');
  if (!hasAndroid && input.package !== undefined) throw new Error('--package only applies when targeting android.');
  if (!hasNative && input.hermesc !== undefined) throw new Error('--hermesc only applies to native targets.');
  if (!hasNative && input.hermescFlags !== undefined)
    throw new Error('--hermesc-flags only applies to native targets.');

  const iosHost = input.iosHost ? resolve(input.iosHost) : undefined;
  if (iosHost && !existsSync(iosHost)) throw new Error(`--ios-host: simulator .app not found at ${iosHost}`);

  const envHost = targets.includes('windows')
    ? process.env.BAKE_WINDOWS_HOST?.trim() || undefined
    : targets.includes('mac')
      ? process.env.BAKE_MAC_HOST?.trim() || undefined
      : undefined;
  const host = input.host ? resolve(input.host) : envHost ? resolve(envHost) : undefined;
  if (input.host && !existsSync(host!)) throw new Error(`--host: desktop host not found at ${host}`);
  if (!input.host && envHost && !existsSync(host!)) {
    const envName = targets.includes('windows') ? 'BAKE_WINDOWS_HOST' : 'BAKE_MAC_HOST';
    throw new Error(`${envName}: desktop host not found at ${host}`);
  }

  const appConfig = config?.config.app;
  const bundleId = input.bundleId ?? appConfig?.ios?.appId ?? appConfig?.appId ?? DEFAULT_IOS_BUNDLE_ID;
  const bundleIdSource = input.bundleId ? '--bundle-id' : (config?.name ?? 'default');
  if (hasIos && !APPLE_ID.test(bundleId)) {
    throw new Error(`${bundleIdSource}: ${bundleId} is not a valid iOS bundle identifier (e.g. com.example.app)`);
  }
  const androidPackage = input.package ?? appConfig?.android?.appId ?? appConfig?.appId ?? DEFAULT_ANDROID_PACKAGE;
  const packageSource = input.package ? '--package' : (config?.name ?? 'default');
  if (hasAndroid && !ANDROID_ID.test(androidPackage)) {
    throw new Error(`${packageSource}: ${androidPackage} is not a valid Android package name (e.g. com.example.app)`);
  }

  const rawHermesc = input.hermesc ?? defaultHermesc();
  const cfgDevtools = config?.devtools;
  const envNoDevtools = process.env.BAKE_NO_DEVTOOLS === '1' || process.env.BAKE_NO_DEVTOOLS === 'true';
  const devtoolsEnabled =
    input.devtoolsServer !== undefined ? input.devtoolsServer : envNoDevtools ? false : (cfgDevtools?.enabled ?? true);
  const openDevtools =
    input.openDevtools !== undefined ? input.openDevtools : devtoolsEnabled && (cfgDevtools?.open ?? true);
  const devtoolsPort = input.devtoolsPort ?? cfgDevtools?.port ?? 8097;
  const devtoolsPortExplicit = input.devtoolsPort !== undefined || cfgDevtools?.port !== undefined;
  return {
    ...input,
    ...configBuildFields(config),
    targets,
    root,
    port: input.port ?? 5180,
    portExplicit: input.port !== undefined,
    bundleId,
    package: androidPackage,
    /** The desktop window title, as `bake package desktop` names the app. */
    appName: desktopDisplayName(appConfig?.name, packageName(root)),
    styles: input.styles.map((s) => resolveStyleArg(root, s)),
    // Two build slots: a rebuild never deletes the files the running app has open.
    out: resolve(root, '.bake/dev'),
    hermesc: rawHermesc ? resolvePathOrCommand(rawHermesc) : null,
    hermescFlags: input.hermescFlags ?? '-O0',
    // Every rebuild runs the AOT fast-path check, strict by default, as bake build does.
    aotCheck: true,
    host,
    iosHost,
    devtoolsEnabled,
    openDevtools,
    devtoolsPort,
    devtoolsPortExplicit,
  };
}

/** package.json `name`, else the project folder's name (what `bake package desktop` falls back to). */
function packageName(root: string): string {
  try {
    const name = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name;
    if (typeof name === 'string') return name;
  } catch {}
  return basename(root);
}

export type DevOptions = Awaited<ReturnType<typeof resolveDevOptions>> & {
  iosDevice?: string;
  viewport?: string;
  managedPlugins?: boolean;
};

/** DevTools flags `bake run` takes from its command line; undefined falls back to bake.config.ts and env. */
export interface RunDevtools {
  devtoolsServer?: boolean;
  openDevtools?: boolean;
  devtoolsPort?: number;
}

/** The `bake dev` input for one `bake run` target in HMR mode: dev's defaults plus the flags run accepts. */
export function runDevInput(
  input: RunDevtools & {
    root: string;
    targets: readonly BakeTarget[];
    json: boolean;
    port?: number;
    open?: boolean;
    host?: string;
    bundleId?: string;
    udid?: string;
    package?: string;
    serial?: string;
    hermesc?: string;
    hermescFlags?: string;
    strictAot?: boolean;
    styles?: readonly string[];
  },
): InferValue<typeof dev> {
  return {
    command: 'dev',
    root: input.root,
    targets: [...input.targets],
    bundleId: input.bundleId,
    udid: input.udid,
    package: input.package,
    serial: input.serial,
    json: input.json,
    once: false,
    port: input.port,
    host: input.host,
    iosHost: undefined,
    open: input.open ?? false,
    debounce: 20,
    hermesc: input.hermesc,
    hermescFlags: input.hermescFlags,
    strictAot: input.strictAot,
    styles: [...(input.styles ?? [])],
    devtoolsServer: input.devtoolsServer,
    openDevtools: input.openDevtools,
    devtoolsPort: input.devtoolsPort,
  };
}

/** `bake run` has already selected the device and installed this app. The dev runner owns
 *  the first launch so it can supply the HMR bundle and transport before Hermes starts. */
export async function runMobileDev(
  input: RunDevtools & {
    root: string;
    target: 'ios' | 'android';
    id: string;
    appId: string;
    physical: boolean;
    json: boolean;
    hermesc?: string;
    hermescFlags?: string;
    strictAot?: boolean;
    styles?: readonly string[];
    viewport?: string;
  },
) {
  const ios = input.target === 'ios';
  const opts = await resolveDevOptions(
    runDevInput({
      ...input,
      targets: [input.target],
      bundleId: ios ? input.appId : undefined,
      udid: ios && !input.physical ? input.id : undefined,
      package: ios ? undefined : input.appId,
      serial: ios ? undefined : input.id,
    }),
  );
  const { devCommand } = await import('../src/dev.ts');
  // Each watcher cleans its output on startup. Keep other devices' running bundles alive.
  const device = createHash('sha256').update(input.id).digest('hex').slice(0, 16);
  const out = resolve(opts.root, '.bake/run', input.target, device);
  return devCommand({
    ...opts,
    out,
    iosDevice: ios && input.physical ? input.id : undefined,
    viewport: input.viewport,
  });
}

/** `bake run web` in HMR dev mode. */
export async function runWebDev(
  input: RunDevtools & {
    root: string;
    port?: number;
    open: boolean;
    json: boolean;
    strictAot?: boolean;
    styles?: readonly string[];
  },
) {
  const opts = await resolveDevOptions(runDevInput({ ...input, targets: ['web'] }));
  const { devCommand } = await import('../src/dev.ts');
  return devCommand({
    ...opts,
    out: resolve(opts.root, '.bake/run/web'),
  });
}

/** `bake run mac|windows` in HMR dev mode against the freshly built (or `--host`) desktop binary. */
export async function runDesktopDev(
  input: RunDevtools & {
    root: string;
    target: 'mac' | 'windows';
    host: string;
    managedPlugins?: boolean;
    json: boolean;
    hermesc?: string;
    hermescFlags?: string;
    strictAot?: boolean;
    styles?: readonly string[];
    viewport?: string;
  },
) {
  const opts = await resolveDevOptions(runDevInput({ ...input, targets: [input.target] }));
  const { devCommand } = await import('../src/dev.ts');
  return devCommand({
    ...opts,
    out: resolve(opts.root, '.bake/run', input.target),
    viewport: input.viewport,
    managedPlugins: input.managedPlugins,
  });
}
