// The version table (compat.json): the runtime, host protocol, Hermes bytecode, schemas and Octane
// this @bake-native/core release builds for, and the toolchain package each host installs. `bake build`
// checks the toolchain it is about to use against it and fails closed, naming the mismatch,
// before it writes a bundle the runtime would refuse.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { missingLinter } from './missing-linter.ts';
import { execTool } from './tool-run.js';
import { readCoreJson } from './package-root.ts';

export interface Compat {
  '@bake-native/core': string;
  runtime: { version: string; series: string };
  hostProtocol: number;
  minHostProtocol: number;
  hermes: { commit: string; bytecode: number };
  schemaDigest: string;
  /** The renderer batch stream (batch.oschema) a bundle writes and bake-frame reads. */
  batchDigest: string;
  octane: string;
  /** `<platform>-<arch>` → that host's toolchain package (an optional dependency of bake-native). */
  toolchain: Record<string, ToolchainPackage>;
}

/** One host's toolchain package: the tools in its bin/ (hermesc and the Rust tools `bake` runs),
 *  the apps `bake dev` launches (Windows: the bakenative-app host), and the libraries they load from
 *  the same directory; in its apple/, the prebuilt Apple runtime iOS and macOS hosts link
 *  (src/apple-runtime.ts). */
export interface ToolchainPackage {
  package: string;
  tools: string[];
  apps?: string[];
  libraries?: string[];
  apple?: string[];
}

/** What a Rust tool says it was built for (`<tool> --version`, bake-runtime's tool_info.rs). */
export interface ToolVersion {
  tool: string;
  version: string;
  schemaDigest: string;
  batchDigest: string;
}

export const COMPAT: Compat = readCoreJson('compat.json');

/** What the build is about to use; every field is optional (only what is known is checked). */
export interface ToolchainFacts {
  /** @bake-native/core's own package.json version. */
  packageVersion?: string;
  /** The hermesc path and the bytecode version it reports (`hermesc -version`), null if unreadable. */
  hermesc?: { path: string; bytecode: number | null; package?: { name: string; version: string } | null };
  /** The Rust tools the build runs: their path and `--version` line (null when it prints none). */
  tools?: { name: string; path: string; version: ToolVersion | null }[];
  /** The host protocol the bundle will declare. */
  hostProtocol?: number;
  /** The app's octane version. */
  octane?: string;
}

const executable = (name: string) => (process.platform === 'win32' ? name + '.exe' : name);
const hostKey = () => `${process.platform}-${process.arch}`;

/** The environment variable that names a tool's binary: BAKE_HERMESC, BAKE_CSS_LINT, BAKE_FRAME, … */
export const toolEnv = (name: string) =>
  `BAKE_${name
    .replace(/^bake-/, '')
    .replaceAll('-', '_')
    .toUpperCase()}`;

/** A host's toolchain package in the table (this host by default), or undefined. */
export const toolchainFor = (table: Compat = COMPAT, key = hostKey()): ToolchainPackage | undefined =>
  table.toolchain[key];

/** The reasons a toolchain does not match the table; [] when it does. */
export function compatIssues(table: Compat, facts: ToolchainFacts): string[] {
  const v = table['@bake-native/core'];
  const issues: string[] = [];
  const packages = Object.values(table.toolchain).map((t) => t.package);
  if (facts.packageVersion !== undefined && facts.packageVersion !== v)
    issues.push(
      `@bake-native/core ${facts.packageVersion} carries the version table of ${v} (compat.json): ` +
        `the install is mixed. Reinstall @bake-native/core.`,
    );
  if (facts.hermesc) {
    const { path, bytecode, package: pkg } = facts.hermesc;
    const want = table.hermes.bytecode;
    const fix =
      `Use the hermesc of bake-native ${v} (the optional dependency ` +
      `${packages.join(' / ')} @${v}), or one built from Hermes ` +
      `${table.hermes.commit.slice(0, 12)} (pnpm hermes), via --hermesc or BAKE_HERMESC.`;
    if (bytecode === null)
      issues.push(
        `hermesc ${path} does not report an HBC bytecode version (hermesc -version): not a Hermes compiler? ${fix}`,
      );
    else if (bytecode !== want)
      issues.push(
        `hermesc ${path} emits Hermes bytecode v${bytecode}; runtime ${table.runtime.version} runs only ` +
          `v${want}, so the app would refuse app.hbc. ${fix}`,
      );
    if (pkg && pkg.version !== v)
      issues.push(
        `hermesc comes from ${pkg.name} ${pkg.version}, but @bake-native/core is ${v}: the two are released together. ` +
          `Install ${pkg.name}@${v}.`,
      );
  }
  for (const { name, path, version } of facts.tools ?? []) {
    const fix =
      `Use the ${name} of bake-native ${v} (the optional dependency ` +
      `${toolchainFor(table)?.package ?? packages.join(' / ')}@${v}) or one built from the same ` +
      `BakeNative release, via ${toolEnv(name)}.`;
    if (!version) {
      issues.push(
        `${name} ${path} does not report what it was built for (${name} --version): built before the version table, or not ${name}? ${fix}`,
      );
      continue;
    }
    if (version.version !== v)
      issues.push(
        `${name} ${path} was built for @bake-native/core ${version.version}, not ${v}: the two are released together. ${fix}`,
      );
    if (version.schemaDigest !== table.schemaDigest)
      issues.push(
        `${name} ${path} has host schema ${version.schemaDigest}; @bake-native/core ${v} has ${table.schemaDigest}. ${fix}`,
      );
    if (version.batchDigest !== table.batchDigest)
      issues.push(
        `${name} ${path} reads renderer batch schema ${version.batchDigest}; @bake-native/core ${v} writes ${table.batchDigest}. ${fix}`,
      );
  }
  if (facts.hostProtocol !== undefined && facts.hostProtocol < table.minHostProtocol)
    issues.push(
      `the bundle would declare host protocol ${facts.hostProtocol}; rebuild the bundle with \`bake build\` for host protocol ${table.minHostProtocol} or later.`,
    );
  if (facts.hostProtocol !== undefined && facts.hostProtocol > table.hostProtocol)
    issues.push(
      `the bundle would declare host protocol ${facts.hostProtocol}; runtime ${table.runtime.version} ` +
        `understands up to ${table.hostProtocol}.`,
    );
  if (facts.octane !== undefined && facts.octane !== table.octane)
    issues.push(
      `the app has octane ${facts.octane}; @bake-native/core ${v} builds for octane ${table.octane} ` +
        `(its compiler integration and renderer target that version). Install octane@${table.octane}.`,
    );
  return issues;
}

/** The directory of this host's installed toolchain package (`<dir>/bin/<tool>`), or null when
 *  the table has none for this host or the package manager did not install it. */
export function toolchainDir(): string | null {
  const entry = toolchainFor();
  if (!entry) return null;
  try {
    return dirname(fileURLToPath(import.meta.resolve(`${entry.package}/package.json`)));
  } catch {
    return null;
  }
}

/** A tool from this host's installed toolchain package, or null. */
export function packagedTool(name: string): string | null {
  const dir = toolchainDir();
  if (!dir) return null;
  const bin = join(dir, 'bin', executable(name));
  return existsSync(bin) ? bin : null;
}

/** The hermesc of this host's toolchain package, or null. */
export const packagedHermesc = () => packagedTool('hermesc');

/** Why this host's toolchain package does not supply a tool, and what to do instead. */
export function missingToolReason(name: string, platform = hostKey()): string {
  const v = COMPAT['@bake-native/core'];
  const entry = toolchainFor(COMPAT, platform);
  const env = toolEnv(name);
  const instead = `set ${env} to the path of ${executable(name)} built from the same BakeNative release`;
  const supported = Object.keys(COMPAT.toolchain);
  if (!entry && name === 'bake-css-lint') return missingLinter(platform, supported, v);
  if (!entry)
    return `bake-native ${v} has no toolchain package for ${platform} (only ${supported.join(', ')}): ${instead}.`;
  if (!entry.tools.includes(name)) {
    const hosts = Object.entries(COMPAT.toolchain)
      .filter(([, t]) => t.tools.includes(name))
      .map(([key]) => key);
    return (
      `${entry.package} does not include ${name} (it links the Hermes VM, built for ${hosts.join(' and ') || 'no host'} only): ` +
      (name === 'bake-frame'
        ? `use one of those toolchains or ${instead}. For an unbaked native build, disable app-wide Octane Strong mode (compiler.strong in bake.config.ts) and set bake: false in bake.config.ts.`
        : `${instead}.`)
    );
  }
  if (!toolchainDir())
    return (
      `${entry.package}@${v} is not installed: bake-native brings it as an optional dependency, which ` +
      `--no-optional / --omit=optional or a lockfile made on another platform leaves out. Reinstall ` +
      `bake-native with optional dependencies (npm install --include=optional), or ${instead}.`
    );
  return `${entry.package} is installed without bin/${executable(name)} (a broken install): reinstall bake-native, or ${instead}.`;
}

/** A version probe answers at once; 60 s covers a cold disk and a busy machine. */
const PROBE_TIMEOUT = 60;

const versionCache = new Map<string, ToolVersion | null>();

/** What a Rust tool says it was built for (`<tool> --version`), null when it does not say. */
export function toolVersion(path: string, env: NodeJS.ProcessEnv = process.env): ToolVersion | null {
  if (!versionCache.has(path)) {
    let parsed: ToolVersion | null = null;
    try {
      const out = execTool(path, ['--version'], { env, timeoutSec: PROBE_TIMEOUT });
      const v = JSON.parse(out.trim().split('\n').pop() ?? '');
      if (v && typeof v.version === 'string') parsed = v;
    } catch {}
    versionCache.set(path, parsed);
  }
  return versionCache.get(path)!;
}

const bytecodeCache = new Map<string, number | null>();

/** The HBC bytecode version a hermesc emits (`hermesc -version`), null when it does not say. */
export function hermescBytecode(path: string): number | null {
  if (!bytecodeCache.has(path)) {
    let out = '';
    try {
      out = execTool(path, ['-version'], { timeoutSec: PROBE_TIMEOUT });
    } catch (e: any) {
      out = String(e.stdout ?? '');
    }
    const m = out.match(/HBC bytecode version:\s*(\d+)/);
    bytecodeCache.set(path, m ? Number(m[1]) : null);
  }
  return bytecodeCache.get(path)!;
}

/** The @bake-native/toolchain-* package a binary lives in (`<pkg>/bin/<tool>`), or null. */
export function hermescPackage(path: string): { name: string; version: string } | null {
  const manifest = join(dirname(dirname(path)), 'package.json');
  if (!existsSync(manifest)) return null;
  try {
    const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'));
    return typeof name === 'string' && Object.values(COMPAT.toolchain).some((t) => t.package === name)
      ? { name, version }
      : null;
  } catch {
    return null;
  }
}

/** Throws one error naming every mismatch between the toolchain and the version table. */
export function assertCompatible(facts: ToolchainFacts) {
  const issues = compatIssues(COMPAT, facts);
  if (issues.length)
    throw new Error(
      `toolchain does not match @bake-native/core ${COMPAT['@bake-native/core']}'s version table ` +
        `(@bake-native/core/compat.json):\n  ${issues.join('\n  ')}`,
    );
}
