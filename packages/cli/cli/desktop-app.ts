import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMPAT, toolchainDir } from '../src/compat.js';
import {
  decideDesktopBuildMode,
  inspectDesktopCustomRequirements,
  loadPrebuiltDesktopNotices,
  resolvePrebuiltDesktopHost,
  WINDOWS_HERMES_DLLS,
  WINDOWS_VC_DLLS,
  type DesktopManifestSummary,
} from '../src/desktop-host-plan.ts';
import {
  buildDesktopIntlPlugin,
  resolveDesktopJsiInclude,
  type DesktopIntlBuildResult,
} from '../src/desktop-intl-build.ts';
import {
  buildDesktopModulePlugin,
  resolveDesktopPluginUnits,
  WINDOWS_DESKTOP_PLUGIN_FILE,
  type DesktopPluginBuildResult,
} from '../src/desktop-plugin-build.ts';
import {
  expandWindowsSignCommand,
  generateAppxManifestXml,
  macCodesignArgs,
  macNestedSignTargets,
  macNotarytoolSubmitArgs,
  macStaplerArgs,
  redactSigningArgs,
  renderDefaultMacEntitlementsPlist,
  resolveMacNotarizeAuth,
  resolveMacSigningPlan,
  resolveWindowsSigningPlan,
  windowsMakeAppxArgs,
  windowsSigntoolArgs,
  type WindowsSigningPlan,
} from '../src/desktop-signing.ts';
import {
  buildDesktopPackageManifest,
  buildDesktopUpdateManifest,
  fileSha256,
  type DesktopBundleManifestInput,
  type DesktopNativeArtifactFormat,
} from '../src/desktop-updates.ts';
import {
  mergeComponents,
  NOTICES_JSON,
  readNoticesJson,
  writeOutputNotices,
  type NoticeComponent,
} from '../src/notices.ts';
import { packageRoot } from '../src/package-root.js';
import { appModules, appViewModules } from '@bake-native/codegen';
import { execTool } from '../src/tool-run.js';
import { repo } from '../src/toolchain.js';
import type { ResolvedDmgInstaller, ResolvedMacPackage, ResolvedResource, ResolvedWindowsPackage } from './config.js';
import { nativeLink } from './native.js';
import type { standaloneApp } from './standalone-app.js';

type Target = 'mac' | 'windows';
type App = ReturnType<NonNullable<ReturnType<typeof standaloneApp>>['resolveDesktop']>;

export type DesktopPackageResult = {
  output: string;
  installer?: string;
  installers?: string[];
  updateManifest?: string;
  mode?: 'prebuilt' | 'source';
};

export interface DesktopPackagerDeps {
  exec?: typeof execTool;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: NodeJS.ProcessEnv;
  toolchainDir?: () => string | null;
  repoCheckout?: string | null;
  now?: () => string;
}

const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const nsisPath = (text: string) => text.replaceAll('$', '$$');

function cargoBinaryName(cargoTomlPath: string): string | undefined {
  if (!existsSync(cargoTomlPath)) return undefined;
  const toml = readFileSync(cargoTomlPath, 'utf8');
  const binMatch = /\[\[bin\]\][\s\S]*?^name\s*=\s*"([^"]+)"/m.exec(toml);
  if (binMatch?.[1]) return binMatch[1];
  const pkgMatch = /^\[package\][\s\S]*?^name\s*=\s*"([^"]+)"/m.exec(toml);
  return pkgMatch?.[1];
}

function validateInstallerVersion(version: string | undefined): string {
  const v = (version ?? '').trim();
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m || [m[1], m[2], m[3]].some((part) => Number(part) > 65535)) {
    throw new Error(
      `Desktop installer packaging requires package.json "version" to be N.N.N with each number <= 65535 (got ${JSON.stringify(version ?? '')}).`,
    );
  }
  return v;
}

function stageResources(resources: ResolvedResource[], destRoot: string, forbiddenTopNames: Set<string>) {
  for (const res of resources) {
    const top = res.dest.split('/')[0].toLowerCase();
    if (forbiddenTopNames.has(top)) {
      throw new Error(`Resource destination "${res.dest}" collides with generated file "${res.dest.split('/')[0]}".`);
    }
    const targetPath = join(destRoot, ...res.dest.split('/'));
    mkdirSync(dirname(targetPath), { recursive: true });
    cpSync(res.src, targetPath, { recursive: true });
  }
}

function findMakeNsis(runTool: typeof execTool, env: NodeJS.ProcessEnv): string {
  const candidates = [
    env.MAKENSIS,
    'makensis',
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
  ].filter((c): c is string => Boolean(c));
  for (const candidate of candidates) {
    try {
      if (candidate !== 'makensis' && !existsSync(candidate)) continue;
      const out = runTool(candidate, ['/VERSION'], { timeoutSec: 15 });
      const major = /^v?(\d+)/i.exec(out.trim())?.[1];
      if (!major || Number(major) < 3) {
        throw new Error(`NSIS 3 or newer is required (found ${out.trim()} at ${candidate}).`);
      }
      return candidate;
    } catch (e: any) {
      if (e?.message?.includes('NSIS 3 or newer')) throw e;
    }
  }
  throw new Error(
    'Windows NSIS installer packaging requires makensis (NSIS 3+). Install NSIS or set MAKENSIS to makensis.exe.',
  );
}

function findWindowsSdkTool(toolName: string, envVar: string, env: NodeJS.ProcessEnv): string {
  const explicit = env[envVar]?.trim();
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`${envVar}: ${toolName} not found at ${explicit}`);
    return explicit;
  }
  const kitsRoots = [
    'C:\\Program Files (x86)\\Windows Kits\\10\\bin',
    'C:\\Program Files\\Windows Kits\\10\\bin',
  ];
  for (const kitsRoot of kitsRoots) {
    if (!existsSync(kitsRoot)) continue;
    const versions = readdirSync(kitsRoot)
      .filter((d) => /^\d+\.\d+\.\d+\.\d+$/.test(d))
      .sort()
      .reverse();
    for (const ver of versions) {
      const candidate = join(kitsRoot, ver, 'x64', `${toolName}.exe`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return toolName;
}

function generateNsisScript({
  installMode,
  hooks,
  stagedFiles,
  resources,
}: {
  installMode: 'perUser' | 'perMachine';
  hooks?: string;
  stagedFiles: string[];
  resources: ResolvedResource[];
}): string {
  const isMachine = installMode === 'perMachine';
  const reqLevel = isMachine ? 'admin' : 'user';
  const regRoot = isMachine ? 'HKLM' : 'HKCU';
  const installDir = isMachine ? '$PROGRAMFILES64\\${PRODUCTNAME}' : '$LOCALAPPDATA\\${PRODUCTNAME}';
  const shellCtx = isMachine ? 'all' : 'current';

  const hooksInclude = hooks ? `!include "${nsisPath(hooks)}"` : '';
  const deleteResourcePre = resources
    .map((r) => {
      const winDest = nsisPath(r.dest.replaceAll('/', '\\'));
      return r.isDir ? `  RMDir /r "$INSTDIR\\${winDest}"` : `  Delete "$INSTDIR\\${winDest}"`;
    })
    .join('\n');
  const deleteStagedFiles = stagedFiles.map((f) => `  Delete "$INSTDIR\\${nsisPath(f)}"`).join('\n');

  const template = readFileSync(join(packageRoot, 'templates/windows-installer.nsi'), 'utf8');
  return template
    .replaceAll('__HOOKS_INCLUDE__', hooksInclude)
    .replaceAll('__INSTALL_DIR__', installDir)
    .replaceAll('__REG_ROOT__', regRoot)
    .replaceAll('__REQ_LEVEL__', reqLevel)
    .replaceAll('__SHELL_CTX__', shellCtx)
    .replaceAll('__DELETE_RESOURCES__', deleteResourcePre)
    .replaceAll('__DELETE_STAGED_FILES__', deleteStagedFiles);
}

function buildMacDmg({
  appDir,
  appLeaf,
  work,
  dmg,
  volumeName,
  outDmgPath,
  runTool,
}: {
  appDir: string;
  appLeaf: string;
  work: string;
  dmg: ResolvedDmgInstaller;
  volumeName: string;
  outDmgPath: string;
  runTool: typeof execTool;
}) {
  const dmgStage = join(work, 'dmg-stage');
  mkdirSync(dmgStage, { recursive: true });
  runTool('ditto', [appDir, join(dmgStage, appLeaf)]);
  symlinkSync('/Applications', join(dmgStage, 'Applications'));

  if (!dmg.styled) {
    runTool(
      'hdiutil',
      ['create', '-volname', volumeName, '-srcfolder', dmgStage, '-ov', '-format', 'UDZO', outDmgPath],
      { timeoutSec: 300 },
    );
    return;
  }

  let bgFileName: string | undefined;
  if (dmg.background) {
    const bgDir = join(dmgStage, '.background');
    mkdirSync(bgDir, { recursive: true });
    bgFileName = basename(dmg.background);
    cpSync(dmg.background, join(bgDir, bgFileName));
  }

  const rwDmg = join(work, 'rw.dmg');
  runTool('hdiutil', ['create', '-volname', volumeName, '-srcfolder', dmgStage, '-ov', '-format', 'UDRW', rwDmg], {
    timeoutSec: 300,
  });

  const mountRoot = join(work, 'dmg-mount');
  mkdirSync(mountRoot, { recursive: true });
  const attachOut = runTool(
    'hdiutil',
    ['attach', '-readwrite', '-noverify', '-noautoopen', '-nobrowse', '-mountpoint', mountRoot, rwDmg],
    { timeoutSec: 120 },
  );
  const devMatch = /^(\/dev\/disk\d+)/m.exec(attachOut);
  const device = devMatch?.[1];

  try {
    const w = dmg.window ?? { x: 200, y: 120, width: 600, height: 400 };
    const iconSize = dmg.iconSize ?? 128;
    const textSize = dmg.textSize ?? 13;
    const appPos = dmg.appPosition ?? [Math.round(w.width * 0.28), Math.round(w.height * 0.48)];
    const appsPos = dmg.applicationsPosition ?? [Math.round(w.width * 0.72), Math.round(w.height * 0.48)];
    const script = [
      'on run argv',
      '  set mountPath to item 1 of argv',
      '  set appLeaf to item 2 of argv',
      '  set bgName to item 3 of argv',
      '  set winL to (item 4 of argv) as integer',
      '  set winT to (item 5 of argv) as integer',
      '  set winR to (item 6 of argv) as integer',
      '  set winB to (item 7 of argv) as integer',
      '  set icoSz to (item 8 of argv) as integer',
      '  set txtSz to (item 9 of argv) as integer',
      '  set appX to (item 10 of argv) as integer',
      '  set appY to (item 11 of argv) as integer',
      '  set appsX to (item 12 of argv) as integer',
      '  set appsY to (item 13 of argv) as integer',
      '  tell application "Finder"',
      '    set diskRef to (POSIX file mountPath) as alias',
      '    open diskRef',
      '    set w to container window of diskRef',
      '    set current view of w to icon view',
      '    set toolbar visible of w to false',
      '    set statusbar visible of w to false',
      '    set bounds of w to {winL, winT, winR, winB}',
      '    set opts to icon view options of w',
      '    set arrangement of opts to not arranged',
      '    set icon size of opts to icoSz',
      '    set text size of opts to txtSz',
      '    if bgName is not "" then',
      '      set background picture of opts to file (".background:" & bgName) of diskRef',
      '    end if',
      '    set position of item appLeaf of diskRef to {appX, appY}',
      '    set position of item "Applications" of diskRef to {appsX, appsY}',
      '    close w',
      '    open diskRef',
      '    delay 1',
      '    close w',
      '  end tell',
      'end run',
    ].join('\n');
    const scriptPath = join(work, 'layout.applescript');
    writeFileSync(scriptPath, script);
    runTool(
      'osascript',
      [
        scriptPath,
        mountRoot,
        appLeaf,
        bgFileName ?? '',
        String(w.x),
        String(w.y),
        String(w.x + w.width),
        String(w.y + w.height),
        String(iconSize),
        String(textSize),
        String(appPos[0]),
        String(appPos[1]),
        String(appsPos[0]),
        String(appsPos[1]),
      ],
      { timeoutSec: 60 },
    );
  } finally {
    if (device) {
      try {
        runTool('hdiutil', ['detach', device], { timeoutSec: 60 });
      } catch {
        runTool('hdiutil', ['detach', '-force', device], { timeoutSec: 60 });
      }
    }
  }

  runTool('hdiutil', ['convert', rwDmg, '-format', 'UDZO', '-imagekey', 'zlib-level=9', '-ov', '-o', outDmgPath], {
    timeoutSec: 300,
  });
}

function readBundleManifest(artifacts: Record<string, string>): (DesktopManifestSummary & DesktopBundleManifestInput) | null {
  const file = artifacts['manifest.json'];
  if (!file || !existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function signWindowsFile(
  filePath: string,
  plan: WindowsSigningPlan,
  runTool: typeof execTool,
  env: NodeJS.ProcessEnv,
) {
  if (plan.mode === 'custom') {
    const { cmd, args } = expandWindowsSignCommand(plan.command, filePath);
    try {
      runTool(cmd, args, { env, timeoutSec: 180 });
    } catch (e: any) {
      throw new Error(`Windows signing failed (${cmd} ${redactSigningArgs(args).join(' ')}): ${e.message}`);
    }
    return;
  }
  const signtool = findWindowsSdkTool('signtool', 'SIGNTOOL', env);
  const args = windowsSigntoolArgs(filePath, plan);
  try {
    runTool(signtool, args, { env, timeoutSec: 180 });
  } catch (e: any) {
    throw new Error(`Windows signtool failed (${signtool} ${redactSigningArgs(args).join(' ')}): ${e.message}`);
  }
}

export function desktopPackager(
  {
    root,
    out,
    bundleOut = out,
    target,
    app,
    macPackage,
    windowsPackage,
    bakenative,
    host: explicitHost,
    viewport,
    release = true,
    skipInstaller = false,
    skipSigning = false,
    skipNotarize = false,
  }: {
    root: string;
    out: string;
    bundleOut?: string;
    target: Target;
    app: App;
    macPackage?: ResolvedMacPackage;
    windowsPackage?: ResolvedWindowsPackage;
    bakenative?: string;
    host?: string;
    viewport: string;
    release?: boolean;
    skipInstaller?: boolean;
    skipSigning?: boolean;
    skipNotarize?: boolean;
  },
  deps: DesktopPackagerDeps = {},
): (artifacts: Record<string, string>) => Promise<DesktopPackageResult> {
  const runTool = deps.exec ?? execTool;
  const platform = deps.platform ?? process.platform;
  const arch = deps.arch ?? process.arch;
  const env = deps.env ?? process.env;
  const getToolchainDir = deps.toolchainDir ?? toolchainDir;
  const repoCheckout =
    deps.repoCheckout !== undefined
      ? deps.repoCheckout
      : existsSync(join(repo, 'native/rust/Cargo.toml'))
        ? repo
        : null;

  if (target === 'mac' ? platform !== 'darwin' : platform !== 'win32' || arch !== 'x64') {
    throw new Error(`Run standalone ${target} packaging on ${target === 'mac' ? 'macOS' : 'Windows x64'}.`);
  }

  const hostDir = join(root, target === 'mac' ? 'macos' : 'windows');
  const hostDirHasCargo = existsSync(join(hostDir, 'Cargo.toml'));

  // Validate --bakenative syntax early before bundling.
  if (bakenative !== undefined && !bakenative.trim()) {
    throw new Error('--bakenative must be a path to a BakeNative source checkout.');
  }
  if (bakenative) {
    const abs = resolve(bakenative);
    if (!existsSync(join(abs, 'native/rust/Cargo.toml'))) {
      throw new Error(`--bakenative ${abs}: not a BakeNative checkout (missing native/rust/Cargo.toml).`);
    }
    if (!hostDirHasCargo) {
      throw new Error(
        `Missing the standalone GPUI host at ${hostDir}. Generate one with pnpm create bake-app --targets ${target}.`,
      );
    }
  }

  const pkg: { name: string; version?: string } = existsSync(join(root, 'package.json'))
    ? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    : { name: basename(root) };
  const words = (pkg.name?.split('/').at(-1) ?? '').split('-').filter(Boolean);
  const derivedProduct = words.map((word) => word[0].toUpperCase() + word.slice(1)).join('');
  const cargoBin = cargoBinaryName(join(hostDir, 'Cargo.toml'));
  const product = cargoBin && /^[A-Za-z][A-Za-z0-9_-]*$/.test(cargoBin) ? cargoBin : derivedProduct;
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(product)) {
    throw new Error(
      'Keep the project name generated by create-bake-app in package.json or set [[bin]] name in Cargo.toml.',
    );
  }
  const name = app.name ?? words.map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');
  const [width, height] = viewport.split('x').map(Number);
  if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 16384)) {
    throw new Error('Desktop standalone viewport requires a whole-number width and height from 1 to 16384.');
  }

  const activeUpdates = !skipInstaller ? (target === 'mac' ? macPackage?.updates : windowsPackage?.updates) : undefined;
  const shell = {
    name,
    appId: app.appId,
    width,
    height,
    window: app.window,
    tray: app.tray,
    ...(activeUpdates
      ? {
          updates: {
            url: activeUpdates.url,
            channel: activeUpdates.channel,
            ...(activeUpdates.pubKey ? { pubKey: activeUpdates.pubKey } : {}),
            manifest: activeUpdates.manifest,
          },
        }
      : {}),
  };

  const wantsInstaller =
    !skipInstaller &&
    (target === 'mac'
      ? Boolean(macPackage?.dmg)
      : Boolean(windowsPackage?.nsis || windowsPackage?.msix));
  const installerVersion = wantsInstaller || activeUpdates ? validateInstallerVersion(pkg.version) : undefined;
  const makensisBin =
    !skipInstaller && target === 'windows' && windowsPackage?.nsis ? findMakeNsis(runTool, env) : undefined;

  // Validate signing & notarization plans up front (fail-closed before bundling/compiling).
  const macSigningPlan =
    target === 'mac'
      ? resolveMacSigningPlan({
          signing: skipSigning ? undefined : macPackage?.signing,
          notarize: skipNotarize ? undefined : macPackage?.notarize,
          env,
        })
      : undefined;
  const macNotarizeAuth =
    target === 'mac' && !skipNotarize && macPackage?.notarize
      ? resolveMacNotarizeAuth(macPackage.notarize, env)
      : undefined;
  const windowsSigningPlan =
    target === 'windows' && !skipSigning && windowsPackage?.signing
      ? resolveWindowsSigningPlan(windowsPackage.signing, env)
      : undefined;

  // Pre-resolve prebuilt host before building so obvious missing-toolchain errors fail fast
  // when neither --bakenative nor a usable local checkout + host project is available.
  const prebuiltHost = bakenative
    ? null
    : resolvePrebuiltDesktopHost({
        target,
        explicitHost,
        env,
        toolchainDir: getToolchainDir(),
        repoCheckout,
      });
  if (!bakenative && !prebuiltHost && !(repoCheckout && hostDirHasCargo)) {
    // Delegate to decideDesktopBuildMode so the exact fail-closed diagnostic is produced up front.
    decideDesktopBuildMode({
      target,
      bakenative,
      hostDir,
      hostDirHasCargo,
      customRequirements: {
        needsSourceBuild: false,
        reasons: [],
        customModules: [],
        pluginModules: [],
        unimplementedModules: [],
        customViews: [],
        hasIntl: false,
        dynamicIntl: false,
      },
      prebuiltHost: null,
      repoCheckout,
    });
  }

  /**
   * Third-party notices for the runtime binary:
   * - Prebuilt mode: read directly from `@bake-native/toolchain-*`'s `THIRD_PARTY_NOTICES.{json,txt}`.
   * - Source mode (or checkout fallback): compute via `checkout/tools/release/third-party.ts`.
   */
  const resolveRuntimeNotices = async (
    kind: 'apple' | 'windows',
    opts: Record<string, unknown>,
    {
      prebuiltToolchainDir,
      sourceCheckout,
      packagedWhere,
      vcDlls = [],
    }: {
      prebuiltToolchainDir?: string;
      sourceCheckout?: string | null;
      packagedWhere: string[];
      vcDlls?: readonly string[];
    },
  ): Promise<NoticeComponent[]> => {
    const prebuiltNotices = loadPrebuiltDesktopNotices({
      toolchainDir: prebuiltToolchainDir ?? getToolchainDir() ?? undefined,
      target,
      packagedWhere,
      vcDlls,
    });
    if (prebuiltNotices) return prebuiltNotices;

    const checkoutForNotices = sourceCheckout ?? repoCheckout;
    const tool = checkoutForNotices && join(checkoutForNotices, 'tools/release/third-party.ts');
    if (tool && existsSync(tool)) {
      const { runtimeComponents } = await import(pathToFileURL(tool).href);
      return runtimeComponents(kind, opts);
    }
    if (skipInstaller) {
      // Local dev preview (`bake run --host <custom binary>`) without toolchain notices: keep going.
      return [];
    }
    throw new Error(
      `Cannot generate THIRD_PARTY_NOTICES for the ${kind} desktop runtime: ` +
        `no THIRD_PARTY_NOTICES.txt in the installed @bake-native/toolchain-* package and no BakeNative source checkout.`,
    );
  };

  /** THIRD_PARTY_NOTICES.txt / .json of the output in `dir`: the bundle's (artifacts) and the runtime's. */
  const writeNotices = (dir: string, title: string, artifacts: Record<string, string>, runtime: NoticeComponent[]) => {
    const bundle = artifacts[NOTICES_JSON];
    if (!bundle || !existsSync(bundle)) {
      throw new Error(`the ${target} bundle has no ${NOTICES_JSON}: rebuild it with this bake`);
    }
    writeOutputNotices(dir, {
      title,
      generator: `bake package desktop (@bake-native/core ${COMPAT['@bake-native/core']})`,
      components: mergeComponents(readNoticesJson(bundle), runtime),
    });
  };

  return async (artifacts: Record<string, string>) => {
    const bundleManifest = readBundleManifest(artifacts);
    const customViewCandidates = appViewModules(root).map((v) => ({
      name: v.name,
      viewName: v.module ?? v.name,
      files: v.files.map((f) => ({ path: f.path, text: readFileSync(join(v.dir, f.path), 'utf8') })),
    }));
    const pluginResolution = resolveDesktopPluginUnits(root, target);
    const availablePluginModules = pluginResolution.units.map((u) => u.module);
    const jsiInclude =
      target === 'mac' && arch === 'arm64'
        ? resolveDesktopJsiInclude({
            env,
            toolchainDir: prebuiltHost?.toolchainDir ?? getToolchainDir(),
            repoCheckout,
          })
        : null;
    const customRequirements = inspectDesktopCustomRequirements({
      target,
      manifest: bundleManifest,
      appModules: appModules(root),
      availablePluginModules,
      unsupportedPluginModules: pluginResolution.unsupported,
      customViews: customViewCandidates,
      supportsDynamicIntl: Boolean(jsiInclude),
    });

    const buildPlan = decideDesktopBuildMode({
      target,
      bakenative,
      hostDir,
      hostDirHasCargo,
      customRequirements,
      prebuiltHost,
      repoCheckout,
    });

    const dest = join(out, 'standalone');
    mkdirSync(dest, { recursive: true });
    const work = mkdtempSync(join(dest, '.desktop-'));
    try {
      let intl: string | undefined;
      let modulePlugin: DesktopPluginBuildResult | null = null;
      let intlPlugin: DesktopIntlBuildResult | null = null;
      if (buildPlan.mode === 'source') {
        await nativeLink(
          {
            command: 'native link',
            target,
            root,
            bundle: [join(bundleOut, target)],
            bakenative: buildPlan.checkout,
            out: undefined,
          },
          undefined,
          () => {},
        );
        const intlDir = join(root, '.bake/native', target, 'gpui-intl');
        intl = existsSync(join(intlDir, 'sources.txt')) ? intlDir : undefined;
      } else {
        if (buildPlan.pluginModules.length > 0) {
          modulePlugin = buildDesktopModulePlugin({
            root,
            target,
            selectedModules: buildPlan.pluginModules,
            minOs: target === 'mac' ? (macPackage?.minimumSystemVersion ?? '14.0') : undefined,
            arch,
            env,
            runTool,
          });
        }
        if (buildPlan.dynamicIntl && bundleManifest?.intl && jsiInclude) {
          intlPlugin = await buildDesktopIntlPlugin({
            root,
            target,
            plan: bundleManifest.intl as any,
            jsiInclude,
            minOs: target === 'mac' ? (macPackage?.minimumSystemVersion ?? '14.0') : undefined,
            arch,
            env,
            runTool,
          });
        }
      }
      const intlNotices = intl || intlPlugin ? ['FormatJS_NOTICES.html'] : [];
      const bundle =
        target === 'mac' ? join(work, `${product}.app/Contents/Resources/Bundle`) : join(work, 'windows/bundle');
      rmSync(bundle, { recursive: true, force: true });
      mkdirSync(bundle, { recursive: true });
      if (intl) cpSync(join(intl, 'FormatJS_NOTICES.html'), join(dirname(bundle), 'FormatJS_NOTICES.html'));
      else if (intlPlugin) cpSync(intlPlugin.noticesPath, join(dirname(bundle), 'FormatJS_NOTICES.html'));
      for (const [file, source] of Object.entries(artifacts)) cpSync(source, join(bundle, file), { recursive: true });

      const appVersion = pkg.version ?? '0.0.0';
      const desktopArch = target === 'mac' ? (arch === 'arm64' ? 'arm64' : arch) : 'x64';
      const packageManifestObj = buildDesktopPackageManifest({
        id: app.appId,
        name,
        version: appVersion,
        target,
        arch: desktopArch,
        bundleManifest,
      });

      const bundleFilePath = artifacts['app.hbc'] ?? artifacts['app.js'];
      const bundleHash = bundleFilePath && existsSync(bundleFilePath) ? fileSha256(bundleFilePath).sha256 : undefined;
      const manifestFilePath = artifacts['manifest.json'];
      const manifestHash =
        manifestFilePath && existsSync(manifestFilePath) ? fileSha256(manifestFilePath).sha256 : undefined;

      if (target === 'mac') {
        const minOs = macPackage?.minimumSystemVersion ?? '14.0';
        const leaf = `${product}.app`;
        const appBundlePath = join(work, leaf);
        const contents = join(appBundlePath, 'Contents');
        const resources = join(contents, 'Resources');
        mkdirSync(join(contents, 'MacOS'), { recursive: true });
        mkdirSync(resources, { recursive: true });

        const exe = join(contents, 'MacOS', product);
        const where = [`Contents/MacOS/${product}`];

        if (buildPlan.mode === 'prebuilt') {
          cpSync(buildPlan.host.binary, exe);
          chmodSync(exe, 0o755);
          if (modulePlugin || intlPlugin) {
            const frameworksDir = join(contents, 'Frameworks');
            mkdirSync(frameworksDir, { recursive: true });
            if (modulePlugin) {
              cpSync(modulePlugin.pluginPath, join(frameworksDir, modulePlugin.fileName));
              where.push(`Contents/Frameworks/${modulePlugin.fileName}`);
            }
            if (intlPlugin) {
              cpSync(intlPlugin.libPath, join(frameworksDir, intlPlugin.fileName));
              where.push(`Contents/Frameworks/${intlPlugin.fileName}`);
            }
            const rpath = '@executable_path/../Frameworks';
            if (!runTool('otool', ['-l', exe]).includes(`path ${rpath} (`)) {
              runTool('install_name_tool', ['-add_rpath', rpath, exe]);
            }
          }
        } else {
          const targetDir = join(root, '.bake', 'desktop-cargo');
          const profileArgs = release ? ['--release'] : [];
          const profileDir = release ? 'release' : 'debug';
          runTool('cargo', ['build', ...profileArgs, '--target-dir', targetDir], {
            cwd: hostDir,
            env: {
              ...env,
              BAKE_APP_INTL_DIR: intl,
              MACOSX_DEPLOYMENT_TARGET: minOs,
            },
            timeoutSec: 1800,
          });
          const builtExe = join(targetDir, profileDir, product);
          cpSync(builtExe, exe);
          chmodSync(exe, 0o755);

          const hermesFramework = join(
            buildPlan.checkout,
            'native/hermes/artifacts/hermesvm.xcframework/macos-arm64/hermesvm.framework',
          );
          if (existsSync(hermesFramework)) {
            mkdirSync(join(contents, 'Frameworks'), { recursive: true });
            runTool('ditto', [hermesFramework, join(contents, 'Frameworks', basename(hermesFramework))]);
            where.push(`Contents/Frameworks/${basename(hermesFramework)}`);
          }
          const rpath = '@executable_path/../Frameworks';
          if (!runTool('otool', ['-l', exe]).includes(`path ${rpath} (`)) {
            runTool('install_name_tool', ['-add_rpath', rpath, exe]);
          }
        }

        writeFileSync(join(resources, 'Shell.json'), JSON.stringify(shell));
        writeFileSync(join(resources, 'BakeNativePackage.json'), JSON.stringify(packageManifestObj, null, 2) + '\n');
        if (app.icon) writeFileSync(join(resources, 'AppIcon.icns'), app.icon);
        const strings = {
          CFBundleIdentifier: app.appId,
          CFBundleName: name,
          CFBundleDisplayName: name,
          CFBundleExecutable: product,
          CFBundlePackageType: 'APPL',
          CFBundleShortVersionString: appVersion,
          LSMinimumSystemVersion: minOs,
          ...(app.copyright && { NSHumanReadableCopyright: app.copyright }),
          ...(app.icon && { CFBundleIconFile: 'AppIcon.icns' }),
        };
        writeFileSync(
          join(contents, 'Info.plist'),
          `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${Object.entries(strings)
            .map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`)
            .join('')}${app.window.showInTaskbar ? '' : '<key>LSUIElement</key><true/>'}</dict></plist>
`,
        );

        if (macPackage?.resources.length) {
          stageResources(
            macPackage.resources,
            resources,
            new Set([
              'bundle',
              'shell.json',
              'bakenativepackage.json',
              'appicon.icns',
              'third_party_notices.txt',
              'third_party_notices.json',
              ...intlNotices.map((n) => n.toLowerCase()),
            ]),
          );
        }

        const runtime = await resolveRuntimeNotices(
          'apple',
          { triples: ['aarch64-apple-darwin'], where },
          {
            prebuiltToolchainDir: buildPlan.mode === 'prebuilt' ? buildPlan.host.toolchainDir : undefined,
            sourceCheckout: buildPlan.mode === 'source' ? buildPlan.checkout : null,
            packagedWhere: where,
          },
        );
        writeNotices(resources, `${name} ${pkg.version ?? ''}`.trim() + ' (macOS)', artifacts, runtime);

        // Code sign the `.app` (inside-out for Developer ID + hardened runtime + entitlements; ad-hoc locally).
        const signPlan = macSigningPlan!;
        if (signPlan.adHoc) {
          runTool('codesign', macCodesignArgs({ targetPath: appBundlePath, plan: signPlan, deep: true }));
        } else {
          let entitlementsFile = signPlan.entitlementsPath;
          if (!entitlementsFile) {
            entitlementsFile = join(work, 'entitlements.plist');
            writeFileSync(entitlementsFile, renderDefaultMacEntitlementsPlist(), 'utf8');
          }
          for (const nested of macNestedSignTargets(appBundlePath)) {
            runTool('codesign', macCodesignArgs({ targetPath: nested, plan: signPlan }));
          }
          runTool(
            'codesign',
            macCodesignArgs({
              targetPath: appBundlePath,
              plan: signPlan,
              includeEntitlements: true,
              entitlementsFile,
            }),
          );
        }

        let installer: string | undefined;
        const publishedInstallers: string[] = [];
        const nativeUpdateArtifacts: {
          filePath: string;
          format: DesktopNativeArtifactFormat;
          sha256: string;
          size: number;
        }[] = [];

        if (!skipInstaller && macPackage?.dmg) {
          const dmgArch = arch === 'arm64' ? 'aarch64' : arch;
          const dmgLeaf = `${product}_${installerVersion}_${dmgArch}.dmg`;
          const tmpDmg = join(work, dmgLeaf);
          buildMacDmg({
            appDir: appBundlePath,
            appLeaf: leaf,
            work,
            dmg: macPackage.dmg,
            volumeName: macPackage.dmg.volumeName ?? name,
            outDmgPath: tmpDmg,
            runTool,
          });
          if (!existsSync(tmpDmg)) throw new Error(`Failed to produce macOS DMG at ${tmpDmg}.`);
          if (!signPlan.adHoc) {
            runTool('codesign', macCodesignArgs({ targetPath: tmpDmg, plan: signPlan }));
          }
          if (macNotarizeAuth) {
            runTool('xcrun', macNotarytoolSubmitArgs(tmpDmg, macNotarizeAuth), { timeoutSec: 1800 });
            runTool('xcrun', macStaplerArgs(tmpDmg, 'staple'), { timeoutSec: 120 });
            runTool('xcrun', macStaplerArgs(tmpDmg, 'validate'), { timeoutSec: 60 });
          }
          installer = publish(work, dest, dmgLeaf);
          publishedInstallers.push(installer);
          nativeUpdateArtifacts.push({ filePath: installer, format: 'dmg', ...fileSha256(installer) });
        } else if (macNotarizeAuth) {
          // Notarize `.app` directly via temporary zip archive, then staple the `.app` bundle.
          const zipPath = join(work, `${product}.zip`);
          runTool('ditto', ['-c', '-k', '--keepParent', appBundlePath, zipPath], { timeoutSec: 300 });
          runTool('xcrun', macNotarytoolSubmitArgs(zipPath, macNotarizeAuth), { timeoutSec: 1800 });
          runTool('xcrun', macStaplerArgs(appBundlePath, 'staple'), { timeoutSec: 120 });
          runTool('xcrun', macStaplerArgs(appBundlePath, 'validate'), { timeoutSec: 60 });
        }

        const output = publish(work, dest, leaf);
        let updateManifest: string | undefined;
        if (activeUpdates) {
          const manifestObj = buildDesktopUpdateManifest({
            appId: app.appId,
            name,
            version: installerVersion ?? appVersion,
            target: 'mac',
            arch: desktopArch,
            updates: activeUpdates,
            minimumSystemVersion: minOs,
            bundleManifest,
            bundleSha256: bundleHash,
            manifestSha256: manifestHash,
            nativeArtifacts: nativeUpdateArtifacts,
            pubDate: deps.now?.(),
          });
          const tmpManifest = join(work, activeUpdates.manifest);
          writeFileSync(tmpManifest, JSON.stringify(manifestObj, null, 2) + '\n', 'utf8');
          updateManifest = publish(work, dest, activeUpdates.manifest);
        }

        return {
          output,
          installer,
          ...(publishedInstallers.length ? { installers: publishedInstallers } : {}),
          ...(updateManifest ? { updateManifest } : {}),
          mode: buildPlan.mode,
        };
      }

      // ----------------------------------------------------------------------- Windows packaging
      const stage = join(work, 'windows');
      mkdirSync(stage, { recursive: true });
      writeFileSync(join(stage, 'Shell.json'), JSON.stringify(shell));
      writeFileSync(join(stage, 'BakeNativePackage.json'), JSON.stringify(packageManifestObj, null, 2) + '\n');
      if (app.icon) writeFileSync(join(work, 'app.ico'), app.icon);

      const installed = getToolchainDir();
      const dlls = [...WINDOWS_HERMES_DLLS];
      const vc: string[] = [];
      let dllDir: string;

        if (buildPlan.mode === 'prebuilt') {
          cpSync(buildPlan.host.binary, join(stage, `${product}.exe`));
          dllDir = buildPlan.host.dllDir!;
          for (const file of dlls) cpSync(join(dllDir, file), join(stage, file));
          for (const file of WINDOWS_VC_DLLS) {
            const from = [
              join(dllDir, file),
              ...(buildPlan.host.toolchainDir ? [join(buildPlan.host.toolchainDir, 'bin', file)] : []),
              ...(installed ? [join(installed, 'bin', file)] : []),
            ].find((p) => existsSync(p));
            if (from) {
              cpSync(from, join(stage, file));
              vc.push(file);
            }
          }
          if (modulePlugin) {
            cpSync(modulePlugin.pluginPath, join(stage, modulePlugin.fileName));
          }
        } else {
        writeFileSync(join(work, 'Shell.json'), JSON.stringify(shell));
        const resource = (file: string) => join(work, file).replaceAll('\\', '/');
        writeFileSync(
          resource('app.manifest'),
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0" xmlns:asmv3="urn:schemas-microsoft-com:asm.v3">
  <assemblyIdentity type="win32" name="${app.appId}" version="1.0.0.0" processorArchitecture="amd64"/>
  <description>${xml(name)}</description>
  <asmv3:application>
    <asmv3:windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
    </asmv3:windowsSettings>
  </asmv3:application>
  <dependency>
    <dependentAssembly>
      <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df"/>
    </dependentAssembly>
  </dependency>
</assembly>
`,
        );
        writeFileSync(
          resource('app.rc'),
          `#pragma code_page(65001)\n1 24 "${resource('app.manifest')}"\n${app.icon ? `1 ICON "${resource('app.ico')}"\n` : ''}`,
        );
        const sourceArtifacts = env.BAKE_HERMES_ARTIFACTS ?? join(buildPlan.checkout, 'native/hermes/artifacts');
        const foundDllDir = [
          join(sourceArtifacts, 'windows/x64'),
          sourceArtifacts,
          ...(installed ? [join(installed, 'bin')] : []),
        ].find((dir) => dlls.every((file) => existsSync(join(dir, file))));
        if (!foundDllDir) {
          throw new Error(
            'Missing the Windows Hermes DLLs. Install the Windows toolchain package or build Hermes with pnpm hermes.',
          );
        }
        dllDir = foundDllDir;
        const targetDir = join(root, '.bake', 'desktop-cargo');
        const profileArgs = release ? ['--release'] : [];
        const profileDir = release ? 'release' : 'debug';
        runTool('cargo', ['build', ...profileArgs, '--target', 'x86_64-pc-windows-msvc', '--target-dir', targetDir], {
          cwd: hostDir,
          env: {
            ...env,
            BAKE_APP_INTL_DIR: intl,
            BAKE_HERMES_ARTIFACTS: dllDir,
            BAKE_DESKTOP_RC: resource('app.rc'),
            BAKE_DESKTOP_CONFIG: join(work, 'Shell.json'),
          },
          timeoutSec: 1800,
        });
        cpSync(join(targetDir, 'x86_64-pc-windows-msvc', profileDir, `${product}.exe`), join(stage, `${product}.exe`));
        for (const file of dlls) cpSync(join(dllDir, file), join(stage, file));
        if (installed) {
          for (const file of WINDOWS_VC_DLLS) {
            const dll = join(installed, 'bin', file);
            if (existsSync(dll)) {
              cpSync(dll, join(stage, file));
              vc.push(file);
            }
          }
        }
      }

      const pluginDlls = modulePlugin ? [modulePlugin.fileName] : [];
      const where = [`${product}.exe`, ...dlls, ...vc, ...pluginDlls];
      const sourceCrate =
        buildPlan.mode === 'source'
          ? readFileSync(join(hostDir, 'Cargo.toml'), 'utf8').match(/^\[package\][^[]*?^name\s*=\s*"([^"]+)"/m)?.[1]
          : undefined;
      if (buildPlan.mode === 'source' && !sourceCrate) {
        throw new Error(`${join(hostDir, 'Cargo.toml')} has no [package] name`);
      }

      const runtime = await resolveRuntimeNotices(
        'windows',
        {
          manifest: buildPlan.mode === 'source' ? join(hostDir, 'Cargo.toml') : undefined,
          pkg: sourceCrate,
          roots: buildPlan.mode === 'source' ? [buildPlan.checkout, root] : [root],
          dlls: vc,
          where,
        },
        {
          prebuiltToolchainDir: buildPlan.mode === 'prebuilt' ? buildPlan.host.toolchainDir : undefined,
          sourceCheckout: buildPlan.mode === 'source' ? buildPlan.checkout : null,
          packagedWhere: where,
          vcDlls: vc,
        },
      );

      if (windowsPackage?.resources.length) {
        stageResources(
          windowsPackage.resources,
          stage,
          new Set([
            `${product.toLowerCase()}.exe`,
            'bundle',
            'shell.json',
            'bakenativepackage.json',
            'uninstall.exe',
            'hermesvm.dll',
            'bakenative_hermes.dll',
            'msvcp140.dll',
            'vcruntime140.dll',
            'vcruntime140_1.dll',
            WINDOWS_DESKTOP_PLUGIN_FILE.toLowerCase(),
            'third_party_notices.txt',
            'third_party_notices.json',
            ...intlNotices.map((n) => n.toLowerCase()),
          ]),
        );
      }
      writeNotices(stage, `${name} ${pkg.version ?? ''}`.trim() + ' (Windows)', artifacts, runtime);

      // Sign staged main executable (and any compiled plugin DLL) BEFORE packaging NSIS or MSIX.
      if (windowsSigningPlan) {
        if (modulePlugin) {
          signWindowsFile(join(stage, modulePlugin.fileName), windowsSigningPlan, runTool, env);
        }
        signWindowsFile(join(stage, `${product}.exe`), windowsSigningPlan, runTool, env);
      }

      let installer: string | undefined;
      const publishedInstallers: string[] = [];
      const nativeUpdateArtifacts: {
        filePath: string;
        format: DesktopNativeArtifactFormat;
        sha256: string;
        size: number;
      }[] = [];

      if (!skipInstaller && windowsPackage?.nsis && makensisBin) {
        const setupLeaf = `${product}_${installerVersion}_x64-setup.exe`;
        const tmpSetup = join(work, setupLeaf);
        const nsisDir = join(work, 'nsis');
        mkdirSync(nsisDir, { recursive: true });
        const iconPath = app.icon ? join(work, 'app.ico') : undefined;
        const definesLines = [
          `!define PRODUCTNAME "${name}"`,
          `!define MAINBINARYNAME "${product}"`,
          `!define VERSION "${installerVersion}"`,
          `!define STAGE_DIR "${nsisPath(stage)}"`,
          `!define OUT_FILE "${nsisPath(tmpSetup)}"`,
          ...(app.publisher ? [`!define PUBLISHER "${app.publisher}"`] : []),
          ...(app.copyright ? [`!define COPYRIGHT "${app.copyright}"`] : []),
          ...(iconPath ? [`!define ICON_PATH "${nsisPath(iconPath)}"`] : []),
        ];
        writeFileSync(join(nsisDir, 'defines.nsh'), definesLines.join('\n') + '\n', 'utf8');

        if (windowsPackage.nsis.mode === 'script') {
          const args = [
            '/INPUTCHARSET',
            'UTF8',
            '/NOCD',
            `/DPRODUCTNAME=${name}`,
            `/DMAINBINARYNAME=${product}`,
            `/DVERSION=${installerVersion}`,
            `/DSTAGE_DIR=${stage}`,
            `/DOUT_FILE=${tmpSetup}`,
            ...(app.publisher ? [`/DPUBLISHER=${app.publisher}`] : []),
            ...(app.copyright ? [`/DCOPYRIGHT=${app.copyright}`] : []),
            ...(iconPath ? [`/DICON_PATH=${iconPath}`] : []),
            windowsPackage.nsis.script,
          ];
          runTool(makensisBin, args, { cwd: dirname(windowsPackage.nsis.script), timeoutSec: 300 });
        } else {
          const stagedFiles = [
            `${product}.exe`,
            'Shell.json',
            'BakeNativePackage.json',
            ...dlls,
            ...vc,
            ...pluginDlls,
            'THIRD_PARTY_NOTICES.txt',
            'THIRD_PARTY_NOTICES.json',
            ...intlNotices,
          ];
          const scriptPath = join(nsisDir, 'installer.nsi');
          writeFileSync(
            scriptPath,
            generateNsisScript({
              installMode: windowsPackage.nsis.installMode,
              hooks: windowsPackage.nsis.hooks,
              stagedFiles,
              resources: windowsPackage.resources,
            }),
            'utf8',
          );
          runTool(makensisBin, ['/INPUTCHARSET', 'UTF8', '/NOCD', scriptPath], {
            cwd: nsisDir,
            timeoutSec: 300,
          });
        }
        if (!existsSync(tmpSetup)) throw new Error(`Failed to produce Windows NSIS installer at ${tmpSetup}.`);
        if (windowsSigningPlan) {
          signWindowsFile(tmpSetup, windowsSigningPlan, runTool, env);
        }
        installer = publish(work, dest, setupLeaf);
        publishedInstallers.push(installer);
        nativeUpdateArtifacts.push({ filePath: installer, format: 'nsis', ...fileSha256(installer) });
      }

      if (!skipInstaller && windowsPackage?.msix) {
        const msix = windowsPackage.msix;
        const msixLeaf = `${product}_${installerVersion}_x64.msix`;
        const tmpMsix = join(work, msixLeaf);
        const msixStage = join(work, 'msix-stage');
        cpSync(stage, msixStage, { recursive: true });
        const assetsDir = join(msixStage, 'Assets');
        mkdirSync(assetsDir, { recursive: true });
        if (msix.logo) {
          cpSync(msix.logo, join(assetsDir, 'StoreLogo.png'));
        }
        writeFileSync(
          join(msixStage, 'AppxManifest.xml'),
          generateAppxManifestXml({
            identityName: msix.identityName ?? app.appId,
            publisher: msix.publisher,
            publisherDisplayName: msix.publisherDisplayName ?? app.publisher ?? name,
            version: installerVersion!,
            displayName: name,
            executable: `${product}.exe`,
            minVersion: msix.minVersion,
            maxVersionTested: msix.maxVersionTested,
          }),
          'utf8',
        );
        const makeappx = findWindowsSdkTool('makeappx', 'MAKEAPPX', env);
        runTool(makeappx, windowsMakeAppxArgs({ stageDir: msixStage, outMsix: tmpMsix }), { env, timeoutSec: 300 });
        if (!existsSync(tmpMsix)) throw new Error(`Failed to produce Windows MSIX package at ${tmpMsix}.`);
        if (windowsSigningPlan) {
          signWindowsFile(tmpMsix, windowsSigningPlan, runTool, env);
        }
        const publishedMsix = publish(work, dest, msixLeaf);
        if (!installer) installer = publishedMsix;
        publishedInstallers.push(publishedMsix);
        nativeUpdateArtifacts.push({ filePath: publishedMsix, format: 'msix', ...fileSha256(publishedMsix) });
      }

      const output = publish(work, dest, 'windows');
      let updateManifest: string | undefined;
      if (activeUpdates) {
        const manifestObj = buildDesktopUpdateManifest({
          appId: app.appId,
          name,
          version: installerVersion ?? appVersion,
          target: 'windows',
          arch: desktopArch,
          updates: activeUpdates,
          bundleManifest,
          bundleSha256: bundleHash,
          manifestSha256: manifestHash,
          nativeArtifacts: nativeUpdateArtifacts,
          pubDate: deps.now?.(),
        });
        const tmpManifest = join(work, activeUpdates.manifest);
        writeFileSync(tmpManifest, JSON.stringify(manifestObj, null, 2) + '\n', 'utf8');
        updateManifest = publish(work, dest, activeUpdates.manifest);
      }

      return {
        output,
        installer,
        ...(publishedInstallers.length ? { installers: publishedInstallers } : {}),
        ...(updateManifest ? { updateManifest } : {}),
        mode: buildPlan.mode,
      };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  };
}

function publish(work: string, dest: string, leaf: string) {
  const output = join(dest, leaf);
  const previous = join(work, 'previous');
  if (existsSync(output)) renameSync(output, previous);
  try {
    renameSync(join(work, leaf), output);
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, output);
    throw error;
  }
  return output;
}
