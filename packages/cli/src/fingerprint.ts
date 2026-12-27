// The OTA compatibility fingerprint: one hash of the native shell interface a bundle runs against,
// for over-the-air update servers that match a bundle to the native binaries it can run in by hash.
// Two shells with the same fingerprint run the same bundles.
//
// It hashes the interface, never the implementation. A bundle talks to the shell through:
//
//   - the runtime contract: the host protocol range, the renderer batch stream (encoding, seed
//     strings, ops by name and shape), the events, CSS properties and web globals the core provides,
//     and the Hermes bytecode version (runtime-provides.json, compat.json);
//   - the first-party runtime modules it links (`requires.modules`), which ship with the runtime;
//   - the app and registry modules it calls (`requires.nativeModules`, `requires.optionalNativeModules`,
//     and owned modules in `requires.native`), each by its spec (`<Name>.native.ts`): member names,
//     kinds, parameter and return types, records, enums, unions and error codes;
//   - the native views it renders, by their spec signature (`requires.views`).
//
// Swift, Kotlin, Rust and web implementation files, native dependencies (`<Name>.native.json`),
// docs and parameter names are not part of it: changing them needs a native build to ship the new
// native code, but bundles built for the old shell still run in the new one, and the other way
// round. Editing a registry module (bake status: `<version>+dirty.<hash>`) changes the OTA
// fingerprint only when it edits the spec interface. The runtime's own version is left out too;
// only what it provides is in.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { heldIntl, RUNTIME_PROVIDES } from '@bake-native/compiler';
import type { ModuleSpec, ModuleSpecField, ModuleSpecType } from '@bake-native/codegen';
import { readCoreJson } from './package-root.ts';

/** The version table (compat.json; src/compat.ts reads the same file). */
const COMPAT: { runtime: { version: string }; hermes: { bytecode: number } } = readCoreJson('compat.json');

/**
 * What computed the OTA fingerprint hash. Change it with any change to what is hashed or how, so
 * saved fingerprints can distinguish an engine change from a native interface change.
 */
export const FINGERPRINT_ENGINE = 'bakenative/ota-interface@1';

/** A native target that runs a baked bundle inside a native shell. */
export type NativeTarget = 'ios' | 'android' | 'mac' | 'windows';

/** One input of an OTA fingerprint, listed so tooling can show what changed between two hashes. */
export type FingerprintSource =
  | { type: 'contents'; id: string; contents: string; reasons: string[]; hash: string }
  | { type: 'file'; filePath: string; reasons: string[]; hash: string };

/** The OTA compatibility fingerprint computed for one native target. */
export interface OtaFingerprint {
  engine: string;
  hash: string;
  sources: FingerprintSource[];
}

/** Optional extra inputs that also affect the OTA fingerprint. */
export interface FingerprintOptions {
  /** Files (globs, relative to the app) whose bytes also go in, per target or for every target. */
  extraSources?: string[] | Partial<Record<NativeTarget, string[]>>;
  /** Globs left out of `extraSources`. */
  ignorePaths?: string[];
  /** A number or string the app bumps to force a new OTA fingerprint. */
  nativeVersion?: string | number;
}

/** Options for computing one target's OTA fingerprint from an app directory (`otaFingerprint`). */
export interface OtaFingerprintOptions extends FingerprintOptions {
  target: NativeTarget;
  /** Path to the `bake` CLI script. Defaults to this package's CLI. */
  bin?: string;
}

/** Options for computing OTA fingerprints for one or more targets (`otaFingerprints`). */
export interface OtaFingerprintsOptions extends FingerprintOptions {
  /** Native targets to fingerprint. Defaults to the native targets declared in `bake.config.ts`. */
  targets?: NativeTarget[];
  /** Path to the `bake` CLI script. Defaults to this package's CLI. */
  bin?: string;
}

/**
 * What a bundle requires of the native shell, as manifest.json `requires` writes it (and
 * `bake check` computes it without writing a bundle).
 */
export interface NativeSurface {
  intl?: import('@bake-native/compiler').IntlPlan;
  modules?: string[];
  nativeModules?: string[];
  optionalNativeModules?: string[];
  /** Member names seen at call sites with no generated contract. */
  runtimeCalls?: Record<string, string[]>;
  native?: Record<string, string>;
  views?: Record<string, string>;
  permissions?: string[];
}

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
const byName = <T extends { name: string }>(a: T, b: T): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The runtime contract a bundle runs against: what runtime-provides.json lists, without versions. */
export function runtimeContract(
  provides: any = RUNTIME_PROVIDES,
  hermesBytecode: number = COMPAT.hermes.bytecode,
): string {
  return stableStringify({
    hostProtocol: provides.hostProtocol,
    minHostProtocol: provides.minHostProtocol,
    hermesBytecode,
    batch: { stream: provides.batch?.stream, seed: provides.batch?.seed, ops: provides.batch?.ops },
    events: [...(provides.events ?? [])].sort(),
    style: [...(provides.style ?? [])].sort(),
    globals: [...(provides.globals ?? [])].sort(),
  });
}

function typeText(t: ModuleSpecType): string {
  switch (t.t) {
    case 'nullable':
      return `${typeText(t.of)}|null`;
    case 'array':
      return `${typeText(t.of)}[]`;
    case 'map':
      return `{[key:string]:${typeText(t.of)}}`;
    case 'record':
    case 'enum':
    case 'union':
      return t.name;
    default:
      return t.t;
  }
}

const fieldText = (f: ModuleSpecField): string => `${f.name}${f.optional ? '?' : ''}:${typeText(f.type)}`;

/**
 * A module spec's interface, one canonical line per member and declared type: what crosses
 * between JavaScript and the shell. Docs and parameter names are left out; members and types are
 * sorted by name, fields, cases and enum values kept in the spec's order.
 */
export function moduleInterface(spec: ModuleSpec): string {
  const lines = [`module ${spec.name}${spec.throws.length ? ` throws ${[...spec.throws].sort().join(',')}` : ''}`];
  for (const m of [...spec.members].sort(byName)) {
    const params = m.params.map((p) => `${typeText(p.type)}${p.optional ? '?' : ''}`).join(',');
    const throws = m.throws.length ? ` throws ${[...m.throws].sort().join(',')}` : '';
    lines.push(`member ${m.name}:${m.kind}(${params})->${typeText(m.returns)}${throws}`);
  }
  for (const r of [...spec.records].sort(byName)) lines.push(`record ${r.name}{${r.fields.map(fieldText).join(',')}}`);
  for (const e of [...spec.enums].sort(byName))
    lines.push(`enum ${e.name}=${e.values.map((v) => JSON.stringify(v)).join('|')}`);
  for (const u of [...spec.unions].sort(byName))
    lines.push(
      `union ${u.name}[${u.tag}]=${u.cases.map((c) => `${JSON.stringify(c.value)}{${c.fields.map(fieldText).join(',')}}`).join('|')}`,
    );
  return lines.join('\n') + '\n';
}

/**
 * The OTA fingerprint of `surface` on `target`. `specs`: the app's module specs by module name
 * (every app module the surface names must have one). `labels`: module name -> where it came from
 * (`clipboard@2.0.0+dirty.1a2b3c4d`), recorded in the source's reasons only, never hashed.
 */
export function interfaceFingerprint({
  root,
  target,
  surface,
  specs,
  labels = new Map(),
  options = {},
  provides = RUNTIME_PROVIDES,
  hermesBytecode = COMPAT.hermes.bytecode,
  runtimeVersion = COMPAT.runtime.version,
}: {
  root: string;
  target: string;
  surface: NativeSurface;
  specs: Map<string, ModuleSpec>;
  labels?: Map<string, string>;
  options?: FingerprintOptions;
  provides?: any;
  hermesBytecode?: number;
  runtimeVersion?: string;
}): OtaFingerprint {
  const sources = new Map<string, FingerprintSource>();
  const contents = (id: string, text: string, reasons: string[]) =>
    sources.set(`contents:${id}`, { type: 'contents', id, contents: text, reasons, hash: sha256(text) });

  contents('target', target, ['target']);
  if (surface.intl) contents('intl', JSON.stringify(heldIntl(surface.intl)), ['native-intl']);
  contents('runtime', runtimeContract(provides, hermesBytecode), ['runtime-contract']);
  // A first-party module's interface is the runtime's: it changes with the runtime's version. One
  // the app has its own copy of (bake add clipboard: native/clipboard) is the app's, by its spec.
  const firstParty = [...new Set(surface.modules ?? [])].filter((name) => !specs.has(name)).sort();
  for (const name of firstParty)
    contents(`module:${name}`, `${name}@runtime ${runtimeVersion}\n`, ['first-party-module']);
  const optional = new Set(surface.optionalNativeModules ?? []);
  const owned = [
    ...(surface.modules ?? []).filter((name) => specs.has(name)),
    ...Object.keys(surface.native ?? {})
      .map((key) => key.split('.')[0]!)
      .filter((name) => specs.has(name)),
  ];
  for (const name of [...new Set([...(surface.nativeModules ?? []), ...owned, ...optional])].sort()) {
    const spec = specs.get(name);
    const calls = surface.runtimeCalls?.[name];
    if (!spec && calls) {
      contents(`module:${name}`, JSON.stringify([name, optional.has(name), calls]), ['runtime-calls']);
      continue;
    }
    if (!spec)
      throw new Error(
        `native.${name}: the bundle calls this module and the app has no spec for it (native/<name>/${name}.native.ts)`,
      );
    const from = labels.get(name);
    contents(`module:${name}`, moduleInterface(spec), [
      optional.has(name) ? 'app-module-optional' : 'app-module',
      ...(from ? [from] : []),
    ]);
  }
  for (const [name, signature] of Object.entries(surface.views ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    contents(`view:${name}`, `${name}:${signature}\n`, ['native-view']);
  if (surface.permissions?.length)
    contents('permissions', [...new Set(surface.permissions)].sort().join('\n') + '\n', ['native-permission']);
  if (options.nativeVersion !== undefined) contents('nativeVersion', String(options.nativeVersion), ['config']);

  const extra = Array.isArray(options.extraSources)
    ? options.extraSources
    : (options.extraSources?.[target as NativeTarget] ?? []);
  for (const file of globFiles(root, extra, options.ignorePaths ?? [])) {
    sources.set(`file:${file}`, {
      type: 'file',
      filePath: file,
      reasons: ['extra-source'],
      hash: sha256(readFileSync(join(root, file))),
    });
  }

  const sorted = [...sources.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, s]) => s);
  const digest = createHash('sha256').update(`${FINGERPRINT_ENGINE}\0`);
  for (const s of sorted) digest.update(`${s.type}\0${s.type === 'contents' ? s.id : s.filePath}\0${s.hash}\0`);
  return { engine: FINGERPRINT_ENGINE, hash: digest.digest('hex'), sources: sorted };
}

/**
 * What changed between two OTA fingerprints, by source: [{ id, change: 'added' | 'removed' | 'changed' }]
 * sorted by id. Empty when they are equal.
 */
export function fingerprintDiff(
  before: OtaFingerprint,
  after: OtaFingerprint,
): { id: string; change: 'added' | 'removed' | 'changed' }[] {
  const key = (s: FingerprintSource) => `${s.type}:${s.type === 'contents' ? s.id : s.filePath}`;
  const label = (s: FingerprintSource) => (s.type === 'contents' ? s.id : s.filePath);
  const a = new Map(before.sources.map((s) => [key(s), { id: label(s), hash: s.hash }]));
  const b = new Map(after.sources.map((s) => [key(s), { id: label(s), hash: s.hash }]));
  const out: { id: string; change: 'added' | 'removed' | 'changed' }[] = [];
  for (const [k, entry] of b) {
    const prev = a.get(k);
    if (!prev) out.push({ id: entry.id, change: 'added' });
    else if (prev.hash !== entry.hash) out.push({ id: entry.id, change: 'changed' });
  }
  for (const [k, entry] of a) if (!b.has(k)) out.push({ id: entry.id, change: 'removed' });
  return out.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

// ---------------------------------------------------------------- programmatic CLI runner

const defaultBakeBin = (): string => {
  const sibling = fileURLToPath(new URL('./bake.js', import.meta.url));
  return existsSync(sibling) ? sibling : resolve(dirname(sibling), '..', 'dist', 'bake.js');
};

function runBake(bin: string, args: string[], cwd: string): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((done) => {
    execFile(process.execPath, [bin, ...args], { cwd, maxBuffer: 256 << 20 }, (error, stdout, stderr) =>
      done({
        stdout: String(stdout),
        stderr: String(stderr),
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
      }),
    );
  });
}

/** CLI arguments for `bake release fingerprint` from `FingerprintOptions`. */
export function fingerprintCliArgs(
  root: string,
  {
    targets,
    extraSources,
    ignorePaths,
    nativeVersion,
  }: FingerprintOptions & { targets?: readonly NativeTarget[] } = {},
): string[] {
  if (targets !== undefined && targets.length === 0) {
    throw new Error('fingerprintCliArgs: targets cannot be empty; omit targets to use bake.config.ts defaults.');
  }
  if (extraSources && !Array.isArray(extraSources) && targets?.length !== 1) {
    throw new Error(
      'fingerprintCliArgs: per-target extraSources requires a single target; use otaFingerprints() for multiple targets.',
    );
  }
  const extra = Array.isArray(extraSources) ? extraSources : (extraSources?.[targets![0]!] ?? []);
  return [
    'release',
    'fingerprint',
    '--root',
    root,
    ...(targets?.length ? ['--target', targets.join(',')] : []),
    '--json',
    ...extra.flatMap((g) => ['--extra-source', g]),
    ...(ignorePaths ?? []).flatMap((g) => ['--ignore-path', g]),
    ...(nativeVersion !== undefined ? ['--native-version', String(nativeVersion)] : []),
  ];
}

/**
 * Computes the OTA compatibility fingerprint of the BakeNative app in `root` for one native
 * target. External OTA tooling and CI scripts can call this directly without depending on
 * BakeNative's internal build pipeline.
 */
export async function otaFingerprint(root: string, options: OtaFingerprintOptions): Promise<OtaFingerprint> {
  if (!existsSync(root) || !statSync(root).isDirectory())
    throw new Error(`bake release fingerprint: project directory not found: ${root}`);
  const { target, bin = defaultBakeBin(), ...rest } = options;
  const r = await runBake(bin, fingerprintCliArgs(root, { ...rest, targets: [target] }), process.cwd());
  if (r.code !== 0) throw new Error(`bake release fingerprint failed (${target}):\n${(r.stderr || r.stdout).trim()}`);
  const prints = JSON.parse(r.stdout) as Record<string, OtaFingerprint>;
  const fp = prints[target];
  if (!fp?.hash) throw new Error(`bake release fingerprint printed no ${target} fingerprint`);
  return fp;
}

/** Computes the OTA compatibility fingerprints for `options.targets` (or all declared native targets). */
export async function otaFingerprints(
  root: string,
  options: OtaFingerprintsOptions = {},
): Promise<Record<string, OtaFingerprint>> {
  if (!existsSync(root) || !statSync(root).isDirectory())
    throw new Error(`bake release fingerprint: project directory not found: ${root}`);
  const { targets, bin = defaultBakeBin(), extraSources, ignorePaths, nativeVersion } = options;
  if (targets !== undefined && targets.length === 0) return {};
  // When per-target extraSources are given for multiple targets, compute each target with its own globs.
  if (extraSources && !Array.isArray(extraSources) && (!targets || targets.length !== 1)) {
    if (!targets?.length) {
      const base = await runBake(bin, fingerprintCliArgs(root, { ignorePaths, nativeVersion }), process.cwd());
      if (base.code !== 0) throw new Error(`bake release fingerprint failed:\n${(base.stderr || base.stdout).trim()}`);
      const basePrints = JSON.parse(base.stdout) as Record<string, OtaFingerprint>;
      const entries = await Promise.all(
        (Object.keys(basePrints) as NativeTarget[]).map(async (target) => [
          target,
          extraSources[target]?.length
            ? await otaFingerprint(root, { target, bin, extraSources, ignorePaths, nativeVersion })
            : basePrints[target]!,
        ]),
      );
      return Object.fromEntries(entries);
    }
    const entries = await Promise.all(
      targets.map(async (target) => [
        target,
        await otaFingerprint(root, { target, bin, extraSources, ignorePaths, nativeVersion }),
      ]),
    );
    return Object.fromEntries(entries);
  }
  const r = await runBake(
    bin,
    fingerprintCliArgs(root, { targets, extraSources, ignorePaths, nativeVersion }),
    process.cwd(),
  );
  if (r.code !== 0) throw new Error(`bake release fingerprint failed:\n${(r.stderr || r.stdout).trim()}`);
  return JSON.parse(r.stdout) as Record<string, OtaFingerprint>;
}

// ---------------------------------------------------------------- helpers

/** JSON with object keys sorted, so equal values hash equally. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .filter((k) => (value as any)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableStringify((value as any)[k])}`)
      .join(',')}}`;
  return JSON.stringify(value ?? null);
}

const GENERATED = ['node_modules', '.git', '.bake', 'dist'];

/** A glob (`*`, `**`, `?`, `{a,b}`) as a regular expression over a `/`-separated relative path. */
export function globRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // `**/` matches any number of folders, `**` at the end anything.
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end < 0) re += '\\{';
      else {
        re += `(?:${glob
          .slice(i + 1, end)
          .split(',')
          .map((p) => p.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*'))
          .join('|')})`;
        i = end;
      }
    } else re += c.replace(/[.+^$()|[\]\\/]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** The files under `root` matching `globs` and none of `ignore`, as sorted `/` paths. A glob
 *  naming a folder takes every file inside it. */
export function globFiles(root: string, globs: readonly string[], ignore: readonly string[] = []): string[] {
  if (!globs.length) return [];
  const want = globs.map((g) => globRegExp(g.replace(/^\.\//, '').replace(/\/$/, '')));
  const skip = ignore.map((g) => globRegExp(g.replace(/^\.\//, '')));
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir).sort()) {
      const abs = join(dir, e);
      const rel = relative(root, abs).split(sep).join('/');
      if (skip.some((r) => r.test(rel))) continue;
      if (statSync(abs).isDirectory()) {
        if (GENERATED.includes(e)) continue;
        if (want.some((r) => r.test(rel))) {
          // A folder that matches: all of it.
          for (const f of globFiles(abs, ['**/*'], [])) {
            const p = `${rel}/${f}`;
            if (!skip.some((r) => r.test(p))) out.push(p);
          }
          continue;
        }
        walk(abs);
      } else if (want.some((r) => r.test(rel))) out.push(rel);
    }
  };
  if (existsSync(root)) walk(root);
  return [...new Set(out)].sort();
}
