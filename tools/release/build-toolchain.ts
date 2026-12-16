#!/usr/bin/env node
// Builds the Rust tools of this host's toolchain package (packages/core/compat.json
// "toolchain"[<platform>-<arch>].tools, all but hermesc) and gathers the libraries they load:
//   node tools/release/build-toolchain.ts [--out <dir>] [--target-dir <dir>] [--crt <dir>]
// Writes <out>/<tool>[.exe] for bake-css-lint, bake-frame, bake-snap (as the table lists them for this
// host), the table's "apps" (Windows: bakenative-app, the examples/windows host `bake dev` launches)
// and, on Windows, the table's "libraries" next to them. hermesc comes from
// tools/build-hermes/hermesc.ts (the release workflow writes both into the same <out>); then
// tools/release/stage-toolchain.ts <key> <out> copies the set into packages/toolchain-<key>.
// - bake-frame / bake-snap link the Hermes VM (`--features host-hermes`): the Hermes artifacts of
//   `pnpm hermes` (macOS: static/macosx/libhermes.a; Windows: windows/x64/hermesvm.dll + import
//   lib) under BAKE_HERMES_ARTIFACTS or native/hermes/artifacts.
// - Windows: bake-css-lint links the C runtime statically (+crt-static). bake-frame cannot: its
//   Hermes bridge and hermesvm.dll use the DLL CRT and exchange C++ objects, so the package ships
//   hermesvm.dll and the VC++ runtime DLLs beside it (app-local; --crt <dir> or the MSVC
//   environment's %VCToolsRedistDir%\x64\Microsoft.VC*.CRT).
// - macOS: MACOSX_DEPLOYMENT_TARGET 13.0 (as hermesc). Linux: build on the oldest glibc the
//   package supports (the release workflow uses ubuntu-22.04).
// Each tool must answer `--version` with this table's version and schema digests.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { HERMES_TOOLS, windowsAppFeatures } from './third-party.ts';
import { assertWindowsGuiApp } from './windows-subsystem.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const compat = JSON.parse(readFileSync(join(repo, 'packages/core/compat.json'), 'utf8'));
const key = `${process.platform}-${process.arch}`;
const entry = compat.toolchain[key];
if (!entry) throw new Error(`compat.json has no toolchain package for ${key}`);
const { values } = parseArgs({
  options: {
    out: { type: 'string', default: join(repo, 'out/toolchain', key) },
    'target-dir': { type: 'string', default: process.env.CARGO_TARGET_DIR || join(repo, 'native/rust/target') },
    crt: { type: 'string' },
  },
});
const win = process.platform === 'win32';
const exe = (name) => (win ? `${name}.exe` : name);
const artifacts = resolve(process.env.BAKE_HERMES_ARTIFACTS || join(repo, 'native/hermes/artifacts'));
const out = resolve(values.out);
mkdirSync(out, { recursive: true });

/** cargo build of one tool; returns the built executable. */
function cargo(
  name,
  {
    features = [],
    rustflags,
    targetDir,
    manifest = 'native/rust/Cargo.toml',
    pkg = name,
  }: { features?: any[]; rustflags?: any; targetDir: any; manifest?: string; pkg?: any },
) {
  const args = [
    'build',
    '--locked',
    '--release',
    '--manifest-path',
    join(repo, manifest),
    '-p',
    pkg,
    '--bin',
    name,
    '--target-dir',
    targetDir,
    '--message-format=json-render-diagnostics',
  ];
  if (features.length) args.push('--features', features.join(','));
  const env: Record<string, any> = { ...process.env, BAKE_HERMES_ARTIFACTS: artifacts };
  if (rustflags) env.RUSTFLAGS = rustflags;
  else delete env.RUSTFLAGS;
  if (process.platform === 'darwin') env.MACOSX_DEPLOYMENT_TARGET ??= '13.0';
  console.log(`+ cargo ${args.join(' ')}${rustflags ? ` (RUSTFLAGS=${rustflags})` : ''}`);
  const r = spawnSync('cargo', args, {
    env,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  if (r.status !== 0) throw new Error(`cargo build of ${name} failed (${r.error?.message ?? `exit ${r.status}`})`);
  const artifact = r.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .find((m) => m.reason === 'compiler-artifact' && m.target.name === name && m.executable);
  if (!artifact) throw new Error(`cargo did not produce ${exe(name)}`);
  return artifact.executable;
}

const copy = (from, name) => {
  const to = join(out, name);
  copyFileSync(from, to);
  chmodSync(to, 0o755);
  console.log(`  ${name} (${statSync(to).size} bytes) <- ${from}`);
};

// 1. The Rust tools.
for (const name of entry.tools.filter((t) => t !== 'hermesc')) {
  const hermes = HERMES_TOOLS.includes(name);
  // A separate target directory for the static-CRT build: RUSTFLAGS would otherwise rebuild (and
  // replace) every dependency the dynamic-CRT build of bake-frame shares.
  const staticCrt = win && !hermes;
  const built = cargo(name, {
    features: hermes ? ['host-hermes'] : [],
    rustflags: staticCrt ? '-Ctarget-feature=+crt-static' : undefined,
    targetDir: staticCrt ? join(values['target-dir'], 'crt-static') : values['target-dir'],
  });
  copy(built, exe(name));
}

// 1b. The apps: unified Rust GPUI desktop host (`bake-host-gpui`, binary `bakenative-app`).
for (const name of entry.apps ?? []) {
  const built = cargo(name, {
    features: windowsAppFeatures(),
    targetDir: values['target-dir'],
    manifest: 'native/rust/Cargo.toml',
    pkg: 'bake-host-gpui',
  });
  // A packaged app is this exe renamed: a console-subsystem build opens a console window beside it.
  if (win) assertWindowsGuiApp(name, readFileSync(built));
  copy(built, exe(name));
}

// 2. Windows: the Hermes DLLs and the VC++ runtime bake-frame, bakenative-app and hermesvm.dll load (app-local).
if (entry.libraries?.length) {
  const crtDir = () => {
    if (values.crt) return resolve(values.crt);
    const redist = process.env.VCToolsRedistDir;
    if (!redist)
      throw new Error('the VC++ runtime DLLs: pass --crt <dir> or run in an MSVC environment (VCToolsRedistDir)');
    const x64 = join(redist, 'x64');
    const crt = readdirSync(x64)
      .filter((d) => /^Microsoft\.VC\d+\.CRT$/.test(d))
      .sort()
      .pop();
    if (!crt) throw new Error(`no Microsoft.VC*.CRT under ${x64}`);
    return join(x64, crt);
  };
  for (const lib of entry.libraries) {
    const from =
      lib === 'hermesvm.dll' || lib === 'bakenative_hermes.dll'
        ? join(artifacts, 'windows/x64', lib)
        : join(crtDir(), lib);
    if (!existsSync(from)) throw new Error(`${lib}: ${from} is missing`);
    copy(from, lib);
  }
}

// 3. Each tool reports this table's version and digests.
const env = win ? { ...process.env, PATH: `${out};${process.env.PATH}` } : process.env;
for (const name of entry.tools.filter((t) => t !== 'hermesc')) {
  const line = execFileSync(join(out, exe(name)), ['--version'], { encoding: 'utf8', env }).trim();
  const v = JSON.parse(line);
  if (
    v.version !== compat['@bake-native/core'] ||
    v.schemaDigest !== compat.schemaDigest ||
    v.batchDigest !== compat.batchDigest
  )
    throw new Error(
      `${name} --version: ${line}; compat.json: ${compat['@bake-native/core']} ${compat.schemaDigest} ${compat.batchDigest}`,
    );
  console.log(`✓ ${name}: ${line}`);
}
