// The app under test of the macos and windows targets: the stock GPUI host (`bakenative-app`,
// native/rust/crates/bake-host-gpui), built with cargo and staged under tests/e2e/.out/desktop.
//   windows  bakenative-app.exe, bakenative-win-probe.exe (the Windows engine's native half) and
//            the Hermes DLLs the host loads from its own directory
//   macos    `BakeNative E2E.app`: Info.plist and Contents/MacOS/bakenative-app, ad-hoc signed, as
//            `bake package desktop` lays an app out (packages/cli/cli/desktop-app.ts) but with no
//            embedded bundle: a test names its bundle through the host's --args-file
// The plan (commands, paths, the plist) is pure; `buildDesktopHost` runs it through injected I/O.
import type { PlatformPath } from 'node:path';
import type { Job, Outcome } from './run.ts';

export const DESKTOP_HOST_OS = {
  macos: { os: 'darwin', name: 'macOS' },
  windows: { os: 'win32', name: 'Windows' },
} as const;
export type DesktopPlatform = keyof typeof DESKTOP_HOST_OS;

export const DESKTOP_APP = {
  name: 'BakeNative E2E',
  id: 'com.bakenative.e2e.desktop',
  executable: 'bakenative-app',
  /** `bake package desktop`'s default (bake.config.ts `minimumSystemVersion`). */
  minimumSystemVersion: '14.0',
} as const;

/** The DLLs `bakenative-app.exe` loads from its own directory. */
export const WINDOWS_HERMES_DLLS = ['bakenative_hermes.dll', 'hermesvm.dll'] as const;
const PROBE_CRATE = 'bake-win-probe';
const FRAMEWORKS_RPATH = '@executable_path/../Frameworks';

export interface HostContext {
  repo: string;
  path: PlatformPath;
  env: Record<string, string | undefined>;
}

/** One thing the host directory needs: built (when it has a command), then copied into the stage. */
export interface HostItem {
  name: string;
  /** A file that has to exist before the item can be built, and what to say when it does not. */
  requires?: { path: string; message: string };
  build?: Job;
  copies: { from: string; to: string }[];
  /** What to say when a file to copy is not there. */
  missing: string;
}

export interface MacAppLayout {
  app: string;
  contents: string;
  macos: string;
  executable: string;
  infoPlist: string;
  frameworks: string;
}

export interface MacAppPlan {
  layout: MacAppLayout;
  infoPlist: string;
  /** The cargo-built host. */
  executable: string;
  /** Where Hermes is when the host links it as a framework (it is static when artifacts have libhermes.a). */
  hermesFramework: string;
  rpath: string;
  embedHermes: Job;
  addRpath: Job;
  codesign: Job;
}

export interface DesktopHostPlan {
  kind: 'desktop';
  platform: DesktopPlatform;
  stageDir: string;
  items: HostItem[];
  /** macOS: the app assembled once every item is there. */
  app?: MacAppPlan;
}

const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** An XML property list of strings and booleans, in the given key order. */
export function plist(entries: Record<string, string | boolean>): string {
  const body = Object.entries(entries)
    .map(
      ([key, value]) =>
        `  <key>${xml(key)}</key>\n  ${typeof value === 'boolean' ? `<${value}/>` : `<string>${xml(value)}</string>`}`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}
</dict>
</plist>
`;
}

/** Contents/Info.plist of the macOS host app. */
export function infoPlist(app: typeof DESKTOP_APP = DESKTOP_APP): string {
  return plist({
    CFBundleIdentifier: app.id,
    CFBundleName: app.name,
    CFBundleDisplayName: app.name,
    CFBundleExecutable: app.executable,
    CFBundlePackageType: 'APPL',
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleShortVersionString: '1.0.0',
    CFBundleVersion: '1',
    LSMinimumSystemVersion: app.minimumSystemVersion,
    NSHighResolutionCapable: true,
  });
}

export function macAppLayout(
  stageDir: string,
  path: PlatformPath,
  app: typeof DESKTOP_APP = DESKTOP_APP,
): MacAppLayout {
  const bundle = path.join(stageDir, `${app.name}.app`);
  const contents = path.join(bundle, 'Contents');
  const macos = path.join(contents, 'MacOS');
  return {
    app: bundle,
    contents,
    macos,
    executable: path.join(macos, app.executable),
    infoPlist: path.join(contents, 'Info.plist'),
    frameworks: path.join(contents, 'Frameworks'),
  };
}

/** Where cargo puts the binaries: $CARGO_TARGET_DIR (read from the repository, as cargo run there does), else native/rust/target. */
export function cargoTargetDir({ repo, path, env }: HostContext): string {
  return env.CARGO_TARGET_DIR ? path.resolve(repo, env.CARGO_TARGET_DIR) : path.join(repo, 'native', 'rust', 'target');
}

/** The Hermes build the host links: $BAKE_HERMES_ARTIFACTS, else native/hermes/artifacts. */
export function hermesArtifacts({ repo, path, env }: HostContext): string {
  return env.BAKE_HERMES_ARTIFACTS
    ? path.resolve(repo, env.BAKE_HERMES_ARTIFACTS)
    : path.join(repo, 'native', 'hermes', 'artifacts');
}

/** `cargo build --release` of one workspace package. Run in the repository: its .cargo/config.toml
 *  keeps each checkout's build files apart when CARGO_TARGET_DIR is shared, and cargo reads it
 *  from the working directory. `--locked`, as every cargo build of this repository: a build never
 *  rewrites Cargo.lock, and a crate missing from it is reported by cargo. */
export function cargoBuild(ctx: HostContext, pkg: string, bin?: string): Job {
  const { repo, path } = ctx;
  return {
    id: `cargo build -p ${pkg}`,
    command: 'cargo',
    args: [
      'build',
      '--locked',
      '--release',
      '--manifest-path',
      path.join(repo, 'native', 'rust', 'Cargo.toml'),
      '--target-dir',
      cargoTargetDir(ctx),
      '-p',
      pkg,
      ...(bin ? ['--bin', bin] : []),
    ],
    cwd: repo,
  };
}

export function desktopHostPlan(platform: DesktopPlatform, ctx: HostContext): DesktopHostPlan {
  const { repo, path } = ctx;
  const release = path.join(cargoTargetDir(ctx), 'release');
  const host = cargoBuild(ctx, 'bake-host-gpui', DESKTOP_APP.executable);
  const built = (file: string) => `cargo did not write ${path.join(release, file)}`;

  if (platform === 'macos') {
    const stageDir = path.join(repo, 'tests', 'e2e', '.out', 'desktop', 'mac');
    const layout = macAppLayout(stageDir, path);
    const hermesFramework = path.join(
      hermesArtifacts(ctx),
      'hermesvm.xcframework',
      'macos-arm64',
      'hermesvm.framework',
    );
    return {
      kind: 'desktop',
      platform,
      stageDir,
      items: [{ name: 'host', build: host, copies: [], missing: built(DESKTOP_APP.executable) }],
      app: {
        layout,
        infoPlist: infoPlist(),
        executable: path.join(release, DESKTOP_APP.executable),
        hermesFramework,
        rpath: FRAMEWORKS_RPATH,
        embedHermes: {
          id: 'embed hermesvm.framework',
          command: 'ditto',
          args: [hermesFramework, path.join(layout.frameworks, 'hermesvm.framework')],
        },
        addRpath: {
          id: 'add the Frameworks rpath',
          command: 'install_name_tool',
          args: ['-add_rpath', FRAMEWORKS_RPATH, layout.executable],
        },
        // Ad hoc, as `bake package desktop` signs an app that has no signing identity.
        codesign: { id: 'codesign', command: 'codesign', args: ['--force', '--deep', '--sign', '-', layout.app] },
      },
    };
  }

  const stageDir = path.join(repo, 'tests', 'e2e', '.out', 'desktop', 'windows');
  const hermes = path.join(hermesArtifacts(ctx), 'windows', 'x64');
  const probeCrate = path.join(repo, 'native', 'rust', 'crates', PROBE_CRATE);
  const copy = (dir: string, file: string) => ({ from: path.join(dir, file), to: path.join(stageDir, file) });
  return {
    kind: 'desktop',
    platform,
    stageDir,
    items: [
      {
        name: 'host',
        build: host,
        copies: [copy(release, 'bakenative-app.exe')],
        missing: built('bakenative-app.exe'),
      },
      {
        name: 'probe',
        requires: {
          path: path.join(probeCrate, 'Cargo.toml'),
          message: `${probeCrate} is not in this checkout: bakenative-win-probe.exe (the Windows engine's native half) cannot be built or staged`,
        },
        build: cargoBuild(ctx, PROBE_CRATE),
        copies: [copy(release, 'bakenative-win-probe.exe')],
        missing: built('bakenative-win-probe.exe'),
      },
      {
        name: 'hermes',
        copies: WINDOWS_HERMES_DLLS.map((file) => copy(hermes, file)),
        missing: `the Hermes DLLs are not in ${hermes}: set BAKE_HERMES_ARTIFACTS to a Hermes build (or run pnpm hermes)`,
      },
    ],
  };
}

/** `otool -L`: the host loads Hermes as a framework (not linked statically). */
export const linksHermesFramework = (otoolLibraries: string) => otoolLibraries.includes('hermesvm.framework/');

/** `otool -l`: the executable already searches `rpath`. */
export const hasRpath = (otoolLoadCommands: string, rpath: string) => otoolLoadCommands.includes(`path ${rpath} (`);

export interface HostDeps {
  /** Runs a command with the terminal. */
  run: (job: Job) => Promise<Outcome>;
  /** A command's stdout. */
  capture: (command: string, args: string[]) => string;
  exists: (path: string) => boolean;
  mkdir: (path: string) => void;
  remove: (path: string) => void;
  copy: (from: string, to: string) => void;
  write: (path: string, text: string) => void;
  makeExecutable: (path: string) => void;
  dirname: (path: string) => string;
}

export interface HostItemResult {
  name: string;
  ok: boolean;
  /** What is now in the stage directory because of this item. */
  staged: string[];
  error?: string;
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Why a job failed, in one line. A command that is not installed says so, not `spawn cargo ENOENT`. */
export function failed(job: Job, outcome: Outcome): string {
  if (outcome.code === null && outcome.error?.includes('ENOENT')) {
    const hint = job.command === 'cargo' ? ' (install Rust with rustup, or add ~/.cargo/bin to PATH)' : '';
    return `${job.command} is not on PATH, so ${job.id} did not start${hint}`;
  }
  return `${job.command} ${job.args.join(' ')} failed (${outcome.error ?? `exit ${outcome.code}`})`;
}

async function stageItem(item: HostItem, deps: HostDeps): Promise<HostItemResult> {
  const result = (error?: string, staged: string[] = []): HostItemResult => ({
    name: item.name,
    ok: !error,
    staged,
    ...(error ? { error } : {}),
  });
  if (item.requires && !deps.exists(item.requires.path)) return result(item.requires.message);
  if (item.build) {
    const outcome = await deps.run(item.build);
    if (outcome.code !== 0) return result(failed(item.build, outcome));
  }
  const staged: string[] = [];
  for (const { from, to } of item.copies) {
    if (!deps.exists(from)) return result(item.missing, staged);
    try {
      deps.mkdir(deps.dirname(to));
      deps.copy(from, to);
    } catch (error) {
      return result(`could not write ${to} (is the app still running?): ${describe(error)}`, staged);
    }
    staged.push(to);
  }
  return result(undefined, staged);
}

/** The app from scratch: executable, Info.plist, Hermes when the host loads it as a framework, signature. */
async function assembleMacApp(app: MacAppPlan, deps: HostDeps): Promise<HostItemResult> {
  const { layout } = app;
  const result = (error?: string): HostItemResult => ({
    name: 'app',
    ok: !error,
    staged: error ? [] : [layout.app],
    ...(error ? { error } : {}),
  });
  if (!deps.exists(app.executable)) return result(`cargo did not write ${app.executable}`);
  try {
    deps.remove(layout.app);
    deps.mkdir(layout.macos);
    deps.copy(app.executable, layout.executable);
    deps.makeExecutable(layout.executable);
    deps.write(layout.infoPlist, app.infoPlist);
    const steps: Job[] = [];
    if (linksHermesFramework(deps.capture('otool', ['-L', layout.executable]))) {
      // The build's own rpath names the artifacts directory, so a host without the copy still
      // starts on this machine; the copy keeps the app whole, as `bake package desktop` makes it.
      if (!deps.exists(app.hermesFramework))
        return result(`the host loads hermesvm.framework, which is not at ${app.hermesFramework}`);
      deps.mkdir(layout.frameworks);
      steps.push(app.embedHermes);
      if (!hasRpath(deps.capture('otool', ['-l', layout.executable]), app.rpath)) steps.push(app.addRpath);
    }
    for (const job of [...steps, app.codesign]) {
      const outcome = await deps.run(job);
      if (outcome.code !== 0) return result(failed(job, outcome));
    }
  } catch (error) {
    return result(describe(error));
  }
  return result();
}

/**
 * Builds and stages every item. One item's failure does not stop the others (a missing probe crate
 * still leaves the host and the DLLs staged); the macOS app is assembled only when all of them are there.
 */
export async function buildDesktopHost(plan: DesktopHostPlan, deps: HostDeps): Promise<HostItemResult[]> {
  const results: HostItemResult[] = [];
  for (const item of plan.items) results.push(await stageItem(item, deps));
  if (plan.app && results.every((r) => r.ok)) results.push(await assembleMacApp(plan.app, deps));
  return results;
}
