import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { cliRoot, coreSource, packageRoot } from './package-root.ts';
import {
  assertCompatible,
  missingToolReason,
  packagedHermesc,
  packagedTool,
  toolEnv,
  toolVersion,
  toolchainDir,
} from './compat.js';

export { cliRoot, coreSource, packageRoot };
export const repo = resolve(packageRoot, '../..');
const executable = (name: string) => (process.platform === 'win32' ? name + '.exe' : name);

/** The universal renderer every native target compiles against. */
export const NATIVE_RENDERER = {
  module: 'bake:renderer',
  target: 'universal',
  text: 'host',
  capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
};

/** Compiles a file for a native target, without the bundler. */
export const nativePlan = (compile: (...args: any[]) => any) => (code: string, id: string) =>
  compile(code, id, { mode: 'client', hmr: false, renderer: { id: 'native', ...NATIVE_RENDERER } });

/** hermesc: $BAKE_HERMESC, else this host's @bake-native/toolchain-<platform>-<arch> package (the optional
 *  dependency an npm install brings), else bin/hermesc (`pnpm hermes` on macOS) or windows/x64/hermesc.exe
 *  (`pnpm hermes` on Windows) under $BAKE_HERMES_ARTIFACTS, then under the monorepo's
 *  native/hermes/artifacts (a worktree without its own Hermes build points BAKE_HERMES_ARTIFACTS at
 *  another checkout's, as the bake's DLL lookup in bakeEnv does). */
export function defaultHermesc() {
  if (process.env.BAKE_HERMESC) return process.env.BAKE_HERMESC;
  const packaged = packagedHermesc();
  if (packaged) return packaged;
  const dirs = [process.env.BAKE_HERMES_ARTIFACTS, join(repo, 'native/hermes/artifacts')].filter(
    (dir): dir is string => !!dir,
  );
  const candidates = dirs.flatMap((d) => [
    join(d, 'bin', executable('hermesc')),
    ...(process.platform === 'win32' ? [join(d, 'windows/x64/hermesc.exe')] : []),
  ]);
  return candidates.find((p) => existsSync(p)) ?? null;
}

const toolBins = new Map<string, string>();

/** Cargo re-links ("uplifts") a binary into target/<profile>/ on every `cargo build`, even a
 *  fresh one, so with several `bake build` processes running at once one can execute a tool while
 *  another replaces it (a failed bake-css-lint / ENOENT). Run a copy keyed by size and mtime
 *  instead: cargo never touches it, and the copy is made once per distinct binary. */
function privateToolCopy(bin: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      const st = statSync(bin);
      const ext = bin.endsWith('.exe') ? '.exe' : '';
      const dir = join(dirname(bin), '.bake-tools');
      const copy = join(dir, `${basename(bin, ext)}-${st.size}-${Math.floor(st.mtimeMs)}${ext}`);
      if (!existsSync(copy)) {
        mkdirSync(dir, { recursive: true });
        const tmp = `${copy}.${process.pid}.tmp`;
        copyFileSync(bin, tmp);
        chmodSync(tmp, 0o755);
        renameSync(tmp, copy);
      }
      return copy;
    } catch (e) {
      if (attempt >= 20) throw e;
      execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 50)']);
    }
  }
}

/** A source checkout: @bake-native/core is packages/core of a repository with the Rust core. */
const checkout = () => existsSync(join(repo, 'native/rust/Cargo.toml'));

/** A Rust tool `bake` runs (bake-css-lint, bake-frame, bake-snap), resolved in this order:
 *  1. the environment variable naming it (BAKE_CSS_LINT, BAKE_FRAME, BAKE_SNAP)
 *  2. this host's @bake-native/toolchain-<platform>-<arch> package (the optional dependency an npm
 *     install brings). In a source checkout the workspace's own packages/toolchain-* directory is
 *     release staging, not an install, and is skipped (it would shadow the code being edited).
 *  3. in a source checkout only: `cargo build` of the tool
 *  The binary must report the version and schema digests of compat.json (`<tool> --version`). */
export function nativeTool(name: string): string {
  return nativeTools([name])[0];
}

/** Several tools at once (`nativeTool` each): the ones a source checkout has to build come from
 *  one `cargo build` per feature set (the linter without Hermes, the Hermes tools together), not
 *  one per tool. */
export function nativeTools(names: string[]): string[] {
  const found = new Map<string, string>();
  const build: string[] = [];
  for (const name of names) {
    let bin = toolBins.get(name) ?? (process.env[toolEnv(name)] || undefined);
    if (!bin) {
      const dir = toolchainDir();
      const staging =
        dir !== null && checkout() && resolve(dir).toLowerCase().startsWith(join(repo, 'packages').toLowerCase());
      if (!staging) bin = packagedTool(name) ?? undefined;
    }
    if (bin) found.set(name, bin);
    else build.push(name);
  }
  if (build.length) {
    if (!checkout())
      throw new Error(
        `${build[0]} is not available: ${missingToolReason(build[0])} ` +
          `(Inside an BakeNative source checkout, bake builds it with cargo instead.)`,
      );
    // One cargo run per feature set. Features unify across the packages of one run, so building
    // bake-css-lint together with bake-frame would link Hermes (the `host-hermes` feature) into the
    // linter too, and on Windows it then fails to start without hermesvm.dll.
    const plain = build.filter((name) => !hermesFeature(name));
    const hermes = build.filter(hermesFeature);
    for (const group of [plain, hermes]) {
      if (group.length) for (const [name, bin] of cargoBuildTools(group)) found.set(name, bin);
    }
  }
  return names.map((name) => {
    const bin = found.get(name)!;
    if (toolBins.get(name) !== bin) {
      assertCompatible({ tools: [{ name, path: bin, version: toolVersion(bin, toolProcessEnv()) }] });
      toolBins.set(name, bin);
    }
    return bin;
  });
}

/** The tools that embed Hermes, built with their `host-hermes` feature (everything but the linter). */
const hermesFeature = (name: string) => name !== 'bake-css-lint';

/** `cargo build` of the tools `names` (one feature set) in one run, in the checkout (so its .cargo/config.toml,
 *  which keeps each checkout's build files apart under a shared CARGO_TARGET_DIR, applies):
 *  name -> a private copy of the binary. */
function cargoBuildTools(names: string[]): Map<string, string> {
  const args = [
    'build',
    '--locked',
    '--release',
    '--manifest-path',
    join(repo, 'native/rust/Cargo.toml'),
    '--target',
    'host-tuple',
    '--message-format=json-render-diagnostics',
  ];
  for (const name of names) {
    args.push('-p', name, '--bin', name);
    if (hermesFeature(name)) args.push('--features', `${name}/host-hermes`);
  }
  let output: string;
  try {
    output = execFileSync('cargo', args, { encoding: 'utf8', maxBuffer: 16 << 20, cwd: repo });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        `${names.join(', ')}: cargo is not on PATH, and a source checkout builds these tools with it. ` +
          `Put the Rust toolchain on PATH (rustup), or name a built binary with ${names.map(toolEnv).join(' / ')}.`,
      );
    }
    throw e;
  }
  const messages = output
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const bins = new Map<string, string>();
  for (const name of names) {
    const artifact = messages.find((m) => m.reason === 'compiler-artifact' && m.target.name === name && m.executable);
    if (!artifact) throw new Error(`cargo did not produce ${executable(name)}`);
    bins.set(name, privateToolCopy(artifact.executable));
  }
  return bins;
}

/** The environment to run a native tool in. On Windows bake-frame links hermesvm.dll (import
 *  library): the toolchain package ships it next to bake-frame.exe; a cargo-built or BAKE_FRAME
 *  bake-frame finds it through the Hermes artifacts (BAKE_HERMES_ARTIFACTS, else a source checkout's
 *  native/hermes/artifacts) put first on PATH here. */
export function toolProcessEnv(): NodeJS.ProcessEnv {
  if (process.platform !== 'win32') return process.env;
  const artifacts = process.env.BAKE_HERMES_ARTIFACTS ?? (checkout() ? join(repo, 'native/hermes/artifacts') : null);
  if (!artifacts) return process.env;
  const dir = join(artifacts, 'windows/x64');
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  return { ...process.env, [key]: `${dir};${process.env[key] ?? ''}` };
}
