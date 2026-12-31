// Seamless dynamic native module plugin builder for the prebuilt GPUI desktop host.
// Compiles only the app's own macOS Swift modules (`libBakeAppModules.dylib` via `xcrun swiftc`)
// or Windows Rust modules (`bake_app_modules.dll` via a standalone zero-GPUI Cargo `cdylib`)
// without requiring `--bakenative`, Hermes source builds, or recompiling `bakenative-app`.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  appModuleSources,
  appModuleSpecs,
  appModules,
  appUnits,
  desktopPluginFiles,
  specsSchema,
  targetFiles,
  targetNativeDeps,
  type AppModuleUnit,
  type AppleBinaryTarget,
  type ModuleSpec,
  type WindowsCrate,
} from '@bake-native/codegen';
import { memberSignatures } from '@bake-native/compiler';
import { type DesktopTarget, hostHasModule } from './desktop-host-plan.ts';
import { execTool } from './tool-run.ts';
import { swiftArchitecture } from './desktop-xcframework-slice.ts';
import { archiveFingerprint, resolveMacArchive, type MacArchive } from './desktop-xcframework.ts';

export const MAC_DESKTOP_PLUGIN_FILE = 'libBakeAppModules.dylib';
export const WINDOWS_DESKTOP_PLUGIN_FILE = 'bake_app_modules.dll';

export type PluginToolRunner = (
  cmd: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutSec?: number },
) => string;

export interface DesktopPluginBuildResult {
  /** Absolute path to the compiled `.dylib` (macOS) or `.dll` (Windows). */
  pluginPath: string;
  /** Basename staged into `.app/Contents/Frameworks/` or beside `<Product>.exe`. */
  fileName: string;
  /** Module names linked into this plugin (sorted). */
  modules: string[];
  /** SHA-256 fingerprint of inputs and compiler settings. */
  fingerprint: string;
  /** True when an up-to-date cached binary was reused without invoking the compiler. */
  cached: boolean;
}

export interface UnsupportedDesktopPluginModule {
  module: string;
  reason: string;
}

/** Deterministic SHA-256 content hash over generated plugin files and build parameters. */
export function pluginFingerprint(
  target: DesktopTarget,
  files: readonly { path: string; text: string }[],
  meta: Record<string, string | readonly string[]>,
): string {
  const hash = createHash('sha256');
  hash.update(`bake-desktop-plugin-v1\0${target}\0`);
  for (const key of Object.keys(meta).sort()) {
    const val = meta[key];
    hash.update(key).update('\0');
    hash.update(Array.isArray(val) ? val.join('\x1f') : String(val)).update('\0');
  }
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    hash.update(file.path).update('\0').update(file.text).update('\0');
  }
  return hash.digest('hex');
}

/** Build `xcrun swiftc` arguments for compiling `libBakeAppModules.dylib` on macOS. */
export function macSwiftPluginArgs({
  arch = 'arm64',
  minOs = '14.0',
  outPath,
  swiftFiles,
  frameworks = [],
  archives = [],
}: {
  arch?: string;
  minOs?: string;
  outPath: string;
  swiftFiles: readonly string[];
  frameworks?: readonly string[];
  archives?: readonly MacArchive[];
}): string[] {
  const swiftArch = swiftArchitecture(arch);
  const args = [
    '--sdk',
    'macosx',
    'swiftc',
    '-target',
    `${swiftArch}-apple-macosx${minOs}`,
    '-module-name',
    'BakeAppModules',
    '-emit-library',
    '-O',
    '-whole-module-optimization',
    '-DBAKE_GPUI',
    '-Xlinker',
    '-install_name',
    '-Xlinker',
    `@rpath/${MAC_DESKTOP_PLUGIN_FILE}`,
  ];
  for (const fw of [...new Set(frameworks)].sort()) {
    args.push('-framework', fw);
  }
  args.push('-o', outPath, ...swiftFiles);
  for (const { headers, moduleMaps, archive } of archives) {
    args.push('-I', headers);
    for (const map of moduleMaps) args.push('-Xcc', `-fmodule-map-file=${map}`);
    args.push(archive);
  }
  return args;
}

/** Build `cargo` arguments for compiling standalone `bake_app_modules.dll` on Windows. */
export function windowsCargoPluginArgs({
  manifestPath,
  targetDir,
}: {
  manifestPath: string;
  targetDir: string;
}): string[] {
  return ['build', '--release', '--manifest-path', manifestPath, '--target-dir', targetDir];
}

/**
 * Inspect which of the app's modules in `native/` have desktop implementations eligible for
 * dynamic plugin compilation on `target`.
 *
 * Skips view entries (`kind === 'view'`), copies of modules the host has (`hostHasModule`), modules without an implementation for `target`
 * (e.g. mobile-only locked modules like `haptics` on Windows), and macOS modules requiring
 * SwiftPM or binary dependencies other than local static C archives.
 */
export function resolveDesktopPluginUnits(
  root: string,
  target: DesktopTarget,
  selectedModules?: readonly string[],
  {
    arch = process.arch,
    runTool = execTool,
    env = process.env,
  }: {
    arch?: string;
    runTool?: PluginToolRunner;
    env?: NodeJS.ProcessEnv;
  } = {},
): {
  units: AppModuleUnit[];
  unsupported: UnsupportedDesktopPluginModule[];
  specs: Map<string, ModuleSpec>;
  frameworks: string[];
  archives: MacArchive[];
  crates: WindowsCrate[];
} {
  const filter = selectedModules ? new Set(selectedModules) : null;
  const specs = appModuleSpecs(root);
  const own = appModules(root).filter(
    (m) =>
      m.kind !== 'view' &&
      specs.has(m.module!) &&
      !hostHasModule(specs.get(m.module!)!) &&
      (!filter || filter.has(m.module!)),
  );
  const sources = appModuleSources(own, root, target).filter((m) => targetFiles(m.files, target).length > 0);
  const allUnits = appUnits(target, sources);

  const units: AppModuleUnit[] = [];
  const unsupported: UnsupportedDesktopPluginModule[] = [];
  const archives = new Map<string, MacArchive>();
  for (const unit of allUnits) {
    if (target === 'mac' && unit.deps) {
      const pkgs = unit.deps.apple?.packages ?? [];
      const bins: AppleBinaryTarget[] = unit.deps.apple?.binaryTargets ?? [];
      if (pkgs.length > 0 || bins.some((bin) => !bin.path)) {
        const names = [...pkgs.map((p: { name: string }) => p.name), ...bins.map((b: { name: string }) => b.name)].join(
          ', ',
        );
        unsupported.push({
          module: unit.module,
          reason: `requires Apple SwiftPM/XCFramework dependencies (${names})`,
        });
        continue;
      }
      const inputs: MacArchive[] = [];
      for (const bin of bins) {
        try {
          inputs.push(
            resolveMacArchive(root, bin.path!, arch, (path) =>
              JSON.parse(runTool('plutil', ['-convert', 'json', '-o', '-', path], { env })),
            ),
          );
        } catch (error) {
          unsupported.push({
            module: unit.module,
            reason: `${bin.name}: ${error instanceof Error ? error.message : error}`,
          });
          break;
        }
      }
      if (inputs.length !== bins.length) continue;
      for (const input of inputs) archives.set(input.archive, input);
    }
    units.push(unit);
  }
  units.sort((a, b) => (a.module < b.module ? -1 : a.module > b.module ? 1 : 0));
  const deps = targetNativeDeps(target, units, []);
  return {
    units,
    unsupported,
    specs,
    frameworks: (deps.all.apple?.frameworks ?? []) as string[],
    archives: [...archives.values()],
    crates: (deps.all.windows?.crates ?? []) as WindowsCrate[],
  };
}

/** The member signatures of the modules a desktop host of this app has: `provides.native` of its package. */
export function linkedMemberSignatures(root: string, target: DesktopTarget): Record<string, string> {
  const specs = appModuleSpecs(root);
  const linked = appModules(root)
    .filter((m) => m.kind !== 'view' && m.platforms.includes(target))
    .flatMap((m) => specs.get(m.module!) ?? []);
  return memberSignatures(
    specsSchema(linked),
    linked.map((spec) => spec.name),
  );
}

interface PluginInputs {
  root: string;
  target: DesktopTarget;
  appId: string;
  selectedModules?: readonly string[];
  minOs?: string;
  arch?: string;
  env?: NodeJS.ProcessEnv;
  runTool?: PluginToolRunner;
}

function prepareDesktopPlugin({
  root,
  target,
  appId,
  selectedModules,
  minOs = '14.0',
  arch = process.arch,
  runTool,
  env,
}: PluginInputs) {
  const { units, specs, frameworks, crates, archives, unsupported } = resolveDesktopPluginUnits(
    root,
    target,
    selectedModules,
    { arch, runTool, env },
  );
  if (selectedModules && unsupported.length) {
    throw new Error(unsupported.map(({ module, reason }) => `${module}: ${reason}`).join('\n'));
  }
  if (!units.length) return null;
  const crateDir = join(root, '.bake/native', target, 'plugin', 'crate');
  const files = desktopPluginFiles(target, units, specs, crates, target === 'windows' ? crateDir : undefined, appId);
  const fingerprint = pluginFingerprint(
    target,
    files,
    target === 'mac'
      ? { arch, minOs, frameworks, ...(archives.length ? { archives: archives.map(archiveFingerprint) } : {}) }
      : { arch, crates: crates.map((c) => `${c.name}@${c.version ?? c.path ?? ''}:${(c.features ?? []).join(',')}`) },
  );
  return { units, files, frameworks, archives, fingerprint, crateDir };
}

/** Compute the content fingerprint for the current desktop plugin modules without compiling. */
export function computeDesktopPluginFingerprint(options: PluginInputs): string | null {
  return prepareDesktopPlugin(options)?.fingerprint ?? null;
}

export function writeCleanTree(
  dir: string,
  files: readonly { path: string; text: string }[],
  preserve: readonly string[] = [],
): void {
  mkdirSync(dir, { recursive: true });
  const wanted = new Set([...files.map((f) => f.path.replaceAll('\\', '/')), ...preserve]);

  const prune = (cur: string, relBase: string) => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        prune(full, rel);
        if (readdirSync(full).length === 0) rmSync(full, { recursive: true, force: true });
      } else if (!wanted.has(rel)) {
        rmSync(full, { force: true });
      }
    }
  };
  prune(dir, '');

  for (const file of files) {
    const dest = join(dir, file.path);
    mkdirSync(dirname(dest), { recursive: true });
    if (!existsSync(dest) || readFileSync(dest, 'utf8') !== file.text) {
      writeFileSync(dest, file.text, 'utf8');
    }
  }
}

/**
 * Compile (or reuse from content-hashed cache) the app's dynamic desktop native module plugin
 * (`libBakeAppModules.dylib` on macOS, `bake_app_modules.dll` on Windows).
 *
 * Returns `null` when no plugin modules need to be compiled.
 */
export function buildDesktopModulePlugin({
  root,
  target,
  appId,
  selectedModules,
  minOs = '14.0',
  arch = process.arch,
  env = process.env,
  runTool = (cmd, args, opts) => execTool(cmd, args, opts),
}: PluginInputs): DesktopPluginBuildResult | null {
  const prepared = prepareDesktopPlugin({ root, target, appId, selectedModules, minOs, arch, env, runTool });
  if (!prepared) return null;
  const { units, files, frameworks, archives, fingerprint, crateDir } = prepared;

  const fileName = target === 'mac' ? MAC_DESKTOP_PLUGIN_FILE : WINDOWS_DESKTOP_PLUGIN_FILE;
  const pluginDir = join(root, '.bake/native', target, 'plugin');
  const pluginPath = join(pluginDir, fileName);
  const stampPath = join(pluginDir, '.fingerprint');
  const modules = units.map((u) => u.module);

  if (existsSync(pluginPath) && existsSync(stampPath) && readFileSync(stampPath, 'utf8').trim() === fingerprint) {
    return { pluginPath, fileName, modules, fingerprint, cached: true };
  }

  mkdirSync(pluginDir, { recursive: true });

  if (target === 'mac') {
    const srcDir = join(pluginDir, 'src');
    writeCleanTree(srcDir, files);
    const swiftFiles = files.filter((f) => f.path.endsWith('.swift')).map((f) => join(srcDir, f.path));
    const args = macSwiftPluginArgs({ arch, minOs, outPath: pluginPath, swiftFiles, frameworks, archives });
    runTool('xcrun', args, { cwd: pluginDir, env, timeoutSec: 300 });
    if (!existsSync(pluginPath)) {
      throw new Error(`Swift plugin compilation finished without producing ${pluginPath}.`);
    }
  } else {
    writeCleanTree(crateDir, files, ['Cargo.lock']);
    const targetDir = join(root, '.bake/desktop-plugin-cargo');
    const args = windowsCargoPluginArgs({ manifestPath: join(crateDir, 'Cargo.toml'), targetDir });
    runTool('cargo', args, { cwd: crateDir, env, timeoutSec: 600 });
    const builtDll = join(targetDir, 'release', WINDOWS_DESKTOP_PLUGIN_FILE);
    if (!existsSync(builtDll)) {
      throw new Error(`Cargo plugin build finished without producing ${builtDll}.`);
    }
    copyFileSync(builtDll, pluginPath);
  }

  writeFileSync(stampPath, fingerprint + '\n', 'utf8');
  return { pluginPath, fileName, modules, fingerprint, cached: false };
}
