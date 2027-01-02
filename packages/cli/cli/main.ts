import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { object, or } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { map, multiple, optional, withDefault } from '@optique/core/modifiers';
import type { InferValue } from '@optique/core/parser';
import { command, constant, flag, option } from '@optique/core/primitives';
import { choice, integer, string, type ValueParser } from '@optique/core/valueparser';
import { run } from '@optique/run';
import { longFolder } from '../src/file-lookup.ts';
import { reporter } from '../src/terminal.ts';
import { defaultHermesc, packageRoot } from '../src/toolchain.js';
import { productName } from '../src/xcframework.ts';
import {
  androidOptions,
  devices,
  doctor,
  featureOptions,
  iosOptions,
  mobileTarget,
  packageArgs,
  runOptions,
} from './mobile.js';
import { modulesCommand, modulesParser } from './modules.js';
import type { GreenfieldAppleDeps } from '../src/ios-greenfield-deps.js';
import { writeMobileApp } from './standalone-app.js';
import { desktopPackager } from './desktop-app.js';
import { native, view, nativeLink, nativeGen, nativeNew, nativeTypes, nativeViewGen } from './native.js';
import { createView } from './views.js';
import { dev, devtoolsOptions, resolveDevOptions, runDesktopDev, runMobileDev, runWebDev } from './dev.js';
import { defaultRunViewport, resolveRunTarget, validateRunOptions } from '../src/run-options.ts';
import { release, releaseCommand } from './release.js';
import { packageCheck, packageCheckCommand, packageHostCheck, packageHostCheckCommand } from './package.js';
import { inspectParsed } from './client.ts';
import { inspectParser, inspectRequest } from './inspect.js';
import { symbolicate, symbolicateCommand } from './symbolicate.js';
import { cdpCommand, cdpParser } from './cdp.ts';
import {
  TARGETS,
  configBuildFields,
  loadBakeConfig,
  resolveStyleArg,
  resolveTargets,
  strictAotFlag,
  targetList,
  viewportParser,
} from './config.js';

const path = string({ metavar: 'PATH' });
const json = withDefault(flag('--json', { description: message`Print the build report as JSON.` }), false);
const platforms = TARGETS;
type Target = (typeof platforms)[number];
const DESKTOP_TARGETS = ['mac', 'windows'] as const;

const remoteUrlParser: ValueParser<'sync', string> = {
  mode: 'sync',
  metavar: 'URL',
  placeholder: 'https://example.com/App/1.0.0',
  parse(input) {
    const trimmed = input.trim();
    if (!trimmed || /[\s"'\\]/.test(trimmed))
      return { success: false, error: message`Expected an https:// base URL without spaces or quotes.` };
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { success: false, error: message`Expected a valid https:// base URL.` };
    }
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.search || parsed.hash) {
      return {
        success: false,
        error: message`Expected an https:// base URL with a host and no query or fragment (SwiftPM binaryTarget requirement).`,
      };
    }
    return { success: true, value: trimmed.replace(/\/+$/, '') };
  },
  format: (value) => value,
};

/** --target: optional, so a missing one can fall back to bake.config.ts (then to `fallback`). */
function targetOption(fallback: string) {
  return optional(
    option('-t', '--target', targetList, {
      description: message`Comma-separated targets: web, ios, android, mac, windows. Default: the targets in bake.config.ts, else ${fallback}. A target the config does not list is an error.`,
    }),
  );
}

function commonBundleOptions(viewport = '800x600') {
  return {
    root: withDefault(
      option('--root', path, {
        description: message`App directory (containing bake.config.ts or src/App.tsx / src/App.tsrx).`,
      }),
      '.',
    ),
    out: withDefault(
      option('--out', path, { description: message`Output directory, relative to the project root.` }),
      'dist',
    ),
    hermesc: optional(option('--hermesc', path, { description: message`Path to the Hermes compiler.` })),
    hermescFlags: withDefault(
      option('--hermesc-flags', string({ metavar: 'FLAGS' }), {
        description: message`Space-separated flags passed to hermesc.`,
      }),
      '-O',
    ),
    json,
    styles: multiple(
      option('--style', string({ metavar: 'STYLESHEET' }), {
        description: message`A global stylesheet loaded before the app's src/styles.css, so the app's rules win (repeatable): a local CSS file (relative to --root) or a package stylesheet.`,
      }),
    ),
    noAotCheck: withDefault(flag('--no-aot-check', { hidden: true }), false),
    strictAot: strictAotFlag(
      message`Fail the build on AOT fast-path findings (the default; overrides "bakenative": { "strictAot": false }).`,
    ),
    sourcemap: optional(
      or(
        map(
          flag('--sourcemap', {
            description: message`Emit composed production Hermes source maps into dist/symbols/<target>/ (default).`,
          }),
          () => true as const,
        ),
        map(
          flag('--no-sourcemap', {
            description: message`Skip production source map composition and keep inline Hermes debug info.`,
          }),
          () => false as const,
        ),
      ),
    ),
    viewport: withDefault(
      option('--viewport', viewportParser, {
        description: message`Reference size (WxH) recorded in frame.baked.`,
      }),
      viewport,
    ),
  };
}

const build = object({
  command: constant('build'),
  targets: targetOption('web,mac'),
  ...commonBundleOptions(),
});

const appRun = command(
  'run',
  object({
    command: constant('run'),
    ...commonBundleOptions(),
    viewport: optional(
      option('--viewport', viewportParser, {
        description: message`Reference size (WxH) recorded in frame.baked (default: 393x852 for mobile, 800x600 for desktop/web).`,
      }),
    ),
    hermescFlags: optional(
      option('--hermesc-flags', string({ metavar: 'FLAGS' }), {
        description: message`Hermes compiler flags. Defaults to -O0 for debug and -O for release.`,
      }),
    ),
    ...runOptions,
    ...devtoolsOptions,
  }),
  {
    brief: message`Build and launch an app on web, iOS, Android, macOS or Windows. Watches with HMR unless --no-dev or --release is set.`,
  },
);

const packageBoth = command(
  'ios,android',
  object({
    command: constant('package ios,android'),
    ...commonBundleOptions(),
    ...featureOptions,
    runtime: optional(option('--runtime', path)),
  }),
  { brief: message`Export the iOS XCFramework and Android AAR together.` },
);

const packageIos = command(
  'ios',
  object({
    command: constant('package ios'),
    ...commonBundleOptions(),
    ...iosOptions,
    runtime: optional(option('--runtime', path, { description: message`Use an existing BakeNative.xcframework.` })),
  }),
  {
    brief: message`Export an iOS XCFramework or build a standalone .app or .ipa.`,
  },
);

const packageAndroid = command(
  'android',
  object({
    command: constant('package android'),
    ...commonBundleOptions(),
    ...androidOptions,
  }),
  {
    brief: message`Export an Android feature AAR or build a standalone APK or AAB.`,
  },
);

const packageSpm = command(
  'spm',
  object({
    command: constant('package spm'),
    ...commonBundleOptions(),
    name: optional(
      option('--name', string({ metavar: 'PRODUCT' }), {
        description: message`Swift product name for the generated XCFramework.`,
      }),
    ),
    embedRuntime: withDefault(
      flag('--embed-runtime', { description: message`Embed the runtime in the generated XCFramework.` }),
      false,
    ),
    runtime: optional(option('--runtime', path, { description: message`Use an existing BakeNative.xcframework.` })),
    remoteURL: optional(
      option('--remote-url', remoteUrlParser, {
        description: message`Base https:// URL of the zipped XCFrameworks written to Package.remote.swift.`,
      }),
    ),
  }),
  {
    brief: message`Package an iOS app as a SwiftPM binary package (Package.swift + XCFramework zips in dist/ios-spm/).`,
  },
);

const packageDesktop = command(
  'desktop',
  object({
    command: constant('package desktop'),
    target: optional(
      option('-t', '--target', choice(DESKTOP_TARGETS, { metavar: 'TARGET' }), {
        description: message`Desktop target: mac or windows. Default: the single desktop target in bake.config.ts.`,
      }),
    ),
    ...commonBundleOptions(),
    host: optional(
      option('--host', path, {
        description: message`Path to a prebuilt bakenative-app host binary (overrides @bake-native/toolchain-*).`,
      }),
    ),
    bakenative: optional(
      option('--bakenative', path, {
        description: message`BakeNative source checkout (only needed for custom Rust desktop views or source builds).`,
      }),
    ),
    noSign: withDefault(
      flag('--no-sign', {
        description: message`Skip Developer ID / Authenticode signing configured in bake.config.ts (uses ad-hoc signing on macOS).`,
      }),
      false,
    ),
    noNotarize: withDefault(
      flag('--no-notarize', {
        description: message`Skip Apple notarization configured in bake.config.ts.`,
      }),
      false,
    ),
  }),
  {
    brief: message`Package a standalone macOS or Windows desktop app using the prebuilt GPUI host (or Cargo when needed).`,
  },
);

type BuildLikeInput = InferValue<
  | typeof build
  | typeof appRun
  | typeof packageBoth
  | typeof packageIos
  | typeof packageAndroid
  | typeof packageSpm
  | typeof packageDesktop
>;

async function resolveBuildOptions(input: BuildLikeInput) {
  const root = resolve(input.root);
  const config = await loadBakeConfig(root);
  const app = config?.app;

  const standalone = input.command === 'run' || ('standalone' in input && input.standalone);
  if ('standalone' in input) {
    if (standalone && (input.embedded || input.name !== undefined))
      throw new Error('--embedded and --name apply only to feature packages.');
    if (!standalone && (input.release || input.bakenative !== undefined))
      throw new Error('--release and --bakenative require --standalone.');
    if (input.command === 'package ios') {
      if (!standalone && (input.ipa || input.device || input.simulator || input.team || input.exportOptions))
        throw new Error('Use --standalone to build an iOS app.');
      if (standalone && (input.runtime || input.embedRuntime))
        throw new Error('--runtime and --embed-runtime apply only to feature packages.');
      if (input.simulator && (input.device || input.ipa || input.team))
        throw new Error('--simulator conflicts with --device, --ipa and --team.');
      if (input.team && !(input.ipa || input.device)) throw new Error('--team requires --device or --ipa.');
      if (input.exportOptions && !input.ipa) throw new Error('--export-options requires --ipa.');
    } else {
      if (!standalone && (input.apk || input.aab)) throw new Error('Use --standalone to build an Android app.');
      if (input.apk && input.aab) throw new Error('Choose one of --apk and --aab.');
    }
  }
  if ('embedRuntime' in input && input.embedRuntime && input.runtime !== undefined) {
    throw new Error(
      'Cannot combine --embed-runtime with --runtime: --embed-runtime compiles the runtime into the app XCFramework instead of linking an external BakeNative.xcframework.',
    );
  }
  if ('name' in input && input.name !== undefined) {
    if (!input.name.trim()) throw new Error('--name must be a non-empty product name.');
    productName(input.name);
  }

  let targets: Target[];
  let desktopTarget: 'mac' | 'windows' | undefined;
  if (input.command === 'build') {
    targets = resolveTargets(input.targets, config, ['web', 'mac']);
  } else if (input.command === 'run') {
    const target = resolveRunTarget(input);
    validateRunOptions(target, input);
    targets = resolveTargets([target], config, [target]);
    if (target === 'mac' || target === 'windows') desktopTarget = target;
  } else if (input.command === 'package ios,android') {
    targets = resolveTargets(['ios', 'android'], config, ['ios', 'android']);
  } else if (input.command === 'package ios') {
    targets = resolveTargets(['ios'], config, ['ios']);
  } else if (input.command === 'package android') {
    targets = resolveTargets(['android'], config, ['android']);
  } else if (input.command === 'package spm') {
    if (config && !config.targets.includes('ios')) {
      const hint = config.targets.includes('mac') ? ' (for macOS, use `bake package desktop --target mac`)' : '';
      throw new Error(
        `bake package spm packages ios only, and ${config.name} declares ${config.targets.join(', ')}${hint}.`,
      );
    }
    targets = ['ios'];
  } else {
    // package desktop
    if (input.target) {
      targets = resolveTargets([input.target], config, [input.target]);
      desktopTarget = input.target;
    } else if (config) {
      const desktop = config.targets.filter((t): t is 'mac' | 'windows' => t === 'mac' || t === 'windows');
      if (desktop.length === 1) {
        targets = desktop;
        desktopTarget = desktop[0];
      } else if (desktop.length > 1) {
        throw new Error(
          `bake package desktop packages one target at a time, and ${config.name} declares ${desktop.join(', ')}. Pass --target mac or --target windows.`,
        );
      } else {
        throw new Error(
          `bake package desktop packages mac or windows only, and ${config.name} declares ${config.targets.join(', ')}.`,
        );
      }
    } else {
      throw new Error('Pass --target mac or --target windows to bake package desktop.');
    }
    if (!app) {
      throw new Error('Set app (with a desktop app ID) in bake.config.ts for standalone packaging.');
    }
  }

  const out = resolve(root, input.out);
  const viewport = input.viewport ?? defaultRunViewport(targets[0]);
  const desktop =
    desktopTarget && app
      ? {
          app: app.resolveDesktop(desktopTarget),
          macPackage: config?.desktopPackages.mac,
          windowsPackage: config?.desktopPackages.windows,
        }
      : undefined;
  let packageDesktopRunner: ReturnType<typeof desktopPackager> | undefined;
  if (input.command === 'package desktop' && desktopTarget) {
    packageDesktopRunner = desktopPackager({
      root,
      out,
      target: desktopTarget,
      app: app!.resolveDesktop(desktopTarget),
      macPackage: config?.desktopPackages.mac,
      windowsPackage: config?.desktopPackages.windows,
      bakenative: input.bakenative,
      host: input.host,
      skipSigning: input.noSign,
      skipNotarize: input.noNotarize || input.noSign,
      viewport,
    });
  }

  const configFields = configBuildFields(config);
  const { resumable, resumableWake } = configFields;
  if (resumable && configFields.unbaked && targets.some((t) => t !== 'web')) {
    throw new Error('resumable in bake.config.ts requires a baked first screen and conflicts with bake: false.');
  }

  const embedRuntime = 'embedRuntime' in input && input.embedRuntime;
  const usesRuntime = 'runtime' in input && !standalone && !embedRuntime;
  const runtimeInput = 'runtime' in input ? input.runtime : undefined;
  if (runtimeInput !== undefined && !runtimeInput.trim()) {
    throw new Error('--runtime must be a path to BakeNative.xcframework.');
  }
  const envRuntime = usesRuntime ? process.env.BAKE_RUNTIME_XCFRAMEWORK?.trim() || undefined : undefined;
  const runtime = usesRuntime
    ? runtimeInput !== undefined
      ? resolve(runtimeInput)
      : envRuntime
        ? resolve(envRuntime)
        : undefined
    : undefined;
  if (runtime && !existsSync(runtime)) {
    const source = runtimeInput !== undefined ? '--runtime' : 'BAKE_RUNTIME_XCFRAMEWORK';
    throw new Error(`${source}: BakeNative.xcframework not found at ${runtime}`);
  }

  const appIds = (target: 'ios' | 'android') =>
    app && targets.includes(target) ? app.resolveTarget(target).appId : undefined;
  const defaultAppId =
    standalone && (targets[0] === 'ios' || targets[0] === 'android') ? appIds(targets[0]) : undefined;

  return {
    ...input,
    viewport,
    desktop,
    hermescFlags: input.hermescFlags ?? (input.command === 'run' && !input.release ? '-O0' : '-O'),
    ...configFields,
    sourcemap: input.sourcemap ?? configFields.sourcemap,
    targets,
    root,
    packageStandalone: packageDesktopRunner,
    xcframework: input.command === 'package spm' || embedRuntime,
    name: 'name' in input ? input.name : undefined,
    appIds,
    defaultAppId,
    embedRuntime,
    // Standalone app branding (`native-app/`) only applies to greenfield host builds, never embedded packages.
    writeNativeApp:
      (input.command === 'build' || standalone) && app
        ? (dir: string, target: Target, appleDeps: GreenfieldAppleDeps | null) => {
            if (target === 'ios' || target === 'android')
              writeMobileApp(dir, target, app.resolveTarget(target), configFields.permissions, root, appleDeps);
          }
        : undefined,
    out,
    styles: input.styles.map((s) => resolveStyleArg(root, s)),
    // Native builds always bake frame 0 unless bake.config.ts sets bake: false.
    bake: true,
    resumable,
    resumableWake,
    aotCheck: !input.noAotCheck,
    strictAot: input.strictAot,
    hermesc: input.hermesc ?? defaultHermesc(),
    runtime,
    remoteURL: input.command === 'package spm' ? input.remoteURL : undefined,
  };
}

export type BuildOptions = Awaited<ReturnType<typeof resolveBuildOptions>>;

const parser = or(
  command('build', build, { brief: message`Build the app for web and native targets.` }),
  appRun,
  devices,
  doctor,
  command(
    'migrate-primitives',
    object({
      command: constant('migrate-primitives'),
      root: withDefault(option('--root', path, { description: message`File or directory to scan recursively.` }), '.'),
      write: withDefault(
        flag('--write', { description: message`Write safe conversions in place. Defaults to a dry run.` }),
        false,
      ),
    }),
    { brief: message`Convert HTML and imported primitives to lowercase tags and report manual migration steps.` },
  ),
  command(
    'package',
    or(packageIos, packageAndroid, packageBoth, packageSpm, packageDesktop, packageCheck, packageHostCheck),
    {
      brief: message`Build standalone apps, export XCFrameworks, Swift packages and Android AARs, or verify packages.`,
    },
  ),
  command(
    'check',
    object({
      command: constant('check'),
      targets: targetOption('every target'),
      root: withDefault(
        option('--root', path, {
          description: message`App directory (containing bake.config.ts or src/App.tsx / src/App.tsrx).`,
        }),
        '.',
      ),
      styles: multiple(
        option('--style', string({ metavar: 'STYLESHEET' }), {
          description: message`Global stylesheet loaded before src/styles.css (repeatable; matches bake build --style).`,
        }),
      ),
      aot: withDefault(
        flag('--aot', {
          description: message`Run only the Octane .tsrx AOT fast-path check (strict by default; cannot be combined with --target or --style).`,
        }),
        false,
      ),
      direct: withDefault(flag('--direct', { hidden: true }), false),
      listRules: withDefault(
        flag('--list-rules', {
          description: message`Print the fail-closed rule catalog grouped by category and exit.`,
        }),
        false,
      ),
      explain: optional(
        option('--explain', string({ metavar: 'RULE' }), {
          description: message`Explain a fail-closed rule ID, including its why, fix, and supported allow-list.`,
        }),
      ),
      category: optional(
        option('--category', string({ metavar: 'CATEGORY' }), {
          description: message`Filter --list-rules output to a single category (e.g. globals, global-members, dom-elements).`,
        }),
      ),
      verbose: withDefault(
        flag('-v', '--verbose', {
          description: message`Include source code frames with carets for fail-closed findings.`,
        }),
        false,
      ),
      typecheck: withDefault(
        flag('--typecheck', {
          description: message`Run TypeScript (--noEmit) on app source files (excluding node_modules) alongside fail-closed checks.`,
        }),
        false,
      ),
      json: withDefault(flag('--json', { description: message`Print the report as JSON.` }), false),
      strictAot: strictAotFlag(
        message`Fail on AOT fast-path findings (the default; overrides "bakenative": { "strictAot": false }).`,
      ),
    }),
    {
      brief: message`Run fail-closed checks (AOT, modules, markup, CSS) for declared targets without writing bundles.`,
    },
  ),
  dev,
  release,
  symbolicate,
  modulesParser,
  view,
  native,
  command('inspect', object({ command: constant('inspect'), request: inspectParser }), {
    brief: message`Query a running debug app or inspect offline .baked snapshots.`,
  }),
  command('cdp', object({ command: constant('cdp'), request: cdpParser }), {
    brief: message`Inspect live app state (network, console, eval, sources, memory, profile, raw CDP) via Chrome DevTools Protocol.`,
  }),
);

export async function main() {
  const cwd = process.cwd();
  if (longFolder(cwd) !== cwd) process.chdir(longFolder(cwd));
  const input = run(parser, {
    args: packageArgs(process.argv.slice(2)),
    programName: 'bake',
    help: { command: true, option: { names: ['-h', '--help'] } },
    // The CLI's version is @bake-native/core's, whichever renderer package's `bake` bin runs it.
    version: String(JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version),
    usageLine: [{ type: 'ellipsis' }],
    errorExitCode: 2,
    errorUsage: 'command',
    showDefault: true,
    commandList: 'top-level',
    helpSections: { commands: 'Commands', options: 'Options' },
  });
  if ('root' in input && input.root !== undefined) Object.assign(input, { root: longFolder(input.root) });
  switch (input.command) {
    case 'build':
    case 'package spm':
    case 'package desktop':
      return (await import('../src/build.ts')).buildCommand(await resolveBuildOptions(input));
    case 'migrate-primitives':
      return (await import('./migrate-primitives.ts')).migrateCommand(resolve(input.root), input.write);
    case 'devices':
    case 'doctor': {
      const target = mobileTarget(input);
      if (input.command === 'doctor')
        return (await import('../src/mobile-doctor.ts')).doctorCommand(resolve(input.root), target, input.json);
      const list = await (await import('../src/mobile-devices.ts')).listMobileDevices(target);
      if (input.json) console.log(JSON.stringify(list));
      else {
        const ui = reporter();
        if (!list.length) ui.line('info', 'No mobile devices found.');
        for (const d of list)
          ui.line(
            'step',
            [d.name, d.os, d.target, d.kind, d.state, d.id].filter(Boolean).join(' · '),
            `${d.target}  ${d.kind}  ${d.name}  ${d.os ?? ''}  ${d.state}  ${d.id}`,
          );
      }
      return;
    }
    case 'run': {
      const opts = await resolveBuildOptions(input);
      if (opts.command !== 'run') return;
      const target = opts.targets[0];
      if (target === 'web') return (await import('./run-command.ts')).runWebCommand(opts, runWebDev);
      if (target === 'mac' || target === 'windows')
        return (await import('./run-command.ts')).runDesktopCommand(opts, target, runDesktopDev);
      return (await import('./mobile-command.ts')).mobileCommand(opts, target, runMobileDev);
    }
    case 'package ios,android':
    case 'package ios':
    case 'package android': {
      const opts = await resolveBuildOptions(input);
      if ('standalone' in opts && opts.standalone)
        return (await import('./mobile-command.ts')).mobileCommand(
          opts,
          opts.targets[0] as 'ios' | 'android',
          runMobileDev,
        );
      const pipeline = await import('../src/build.ts');
      return opts.embedRuntime ? pipeline.buildCommand(opts) : pipeline.packageCommand(opts);
    }
    case 'check': {
      if (input.listRules) {
        const { formatRuleCatalog } = await import('@bake-native/compiler');
        console.log(formatRuleCatalog({ category: input.category, json: input.json }));
        return;
      }
      if (input.explain) {
        const { formatRuleExplanation } = await import('@bake-native/compiler');
        console.log(formatRuleExplanation(input.explain, { json: input.json }));
        return;
      }
      if (input.direct && !input.aot) throw new Error('bake check --direct requires --aot.');
      const root = resolve(input.root);
      const config = await loadBakeConfig(root);
      if (input.aot) {
        if (input.targets)
          throw new Error(
            'bake check --aot checks Octane .tsrx sources across all targets and does not take --target.',
          );
        if (input.styles.length)
          throw new Error('bake check --aot checks Octane .tsrx sources and does not take --style.');
        return (await import('../src/check-command.ts')).aotCommand({
          root,
          renderer: config?.config.renderer,
          screens: config?.screens,
          json: input.json,
          strictAot: input.strictAot,
          direct: input.direct,
        });
      }
      const targets = resolveTargets(input.targets, config, [...platforms]);
      return (await import('../src/check-command.ts')).checkCommand({
        root,
        targets,
        styles: input.styles.map((s) => resolveStyleArg(root, s)),
        json: input.json,
        verbose: input.verbose,
        typecheck: input.typecheck,
        strictAot: input.strictAot,
        ...configBuildFields(config),
        config: config ? config.name : null,
        from: input.targets ? '--target' : config ? `the targets in ${config.name}` : 'no bake.config.ts: every target',
      });
    }
    case 'dev':
      return (await import('../src/dev.ts')).devCommand(await resolveDevOptions(input));
    case 'add':
    case 'module add':
    case 'module diff':
    case 'module status':
    case 'module upgrade':
    case 'module remove':
    case 'registry build':
      return modulesCommand(input);
    case 'native new':
      return nativeNew(input);
    case 'native types':
      return nativeTypes(input);
    case 'native link': {
      // The bundles it links are this app's: a target the config does not declare is refused.
      const config = await loadBakeConfig(resolve(input.root));
      resolveTargets([input.target], config, [input.target]);
      return nativeLink(input, config?.androidMinSdk, console.log, {
        iosMinimumOSVersion: config?.iosTarget?.minimumOSVersion,
        permissions: config?.permissions,
        app: config?.config.app,
      });
    }
    case 'view new':
      return createView(input);
    case 'native view gen':
      return nativeViewGen(input);
    case 'native gen':
      return nativeGen(input);
    case 'package check':
      return packageCheckCommand(input);
    case 'package host-check':
      return packageHostCheckCommand(input);
    case 'release check':
    case 'release fingerprint':
      return releaseCommand(input);
    case 'symbolicate':
      return symbolicateCommand(input);
    case 'inspect':
      process.exitCode = await inspectParsed(inspectRequest(input.request));
      return;
    case 'cdp':
      process.exitCode = await cdpCommand(input.request);
      return;
  }
}
