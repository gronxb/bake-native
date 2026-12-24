// Third-party libraries in app packages: the declaration in package.json, version ranges, and the
// host integration check (guides/packaging.mdx, "Third-party libraries").
//
// Two app packages that each carry the same third-party library break one host: duplicate symbols
// or ObjC classes on iOS, resource / manifest merge conflicts and mismatched libc++_shared.so on
// Android. Every library a package uses is declared, one of two ways:
//
//   shared    the host links one copy; every package states the version range it accepts and the
//             host integration check picks a version all of them accept (or fails).
//   isolated  the package carries its own copy under a renamed identity (relocated Java/Kotlin
//             packages, renamed .so files, prefixed C symbols). Not possible for Swift modules or
//             ObjC classes: the process has one namespace for them.
//
// Third-party code a package carries without declaring it is a packaging error either way.

import { ANDROID_ABIS } from '@bake-native/codegen';

/** How the host gets a library: one copy for every package, or the package's own renamed copy. */
export type ThirdPartyMode = 'shared' | 'isolated';
export type ThirdPartyPlatform = 'android' | 'ios';
export const THIRD_PARTY_PLATFORMS: readonly ThirdPartyPlatform[] = ['android', 'ios'];

/** The code a library consists of on Android: Java/Kotlin packages and .so files (original names). */
export interface AndroidIdentity {
  packages: string[];
  so: string[];
  /** Maven coordinate the host adds for a shared library (group:artifact), informational. */
  maven?: string;
}

/** The code a library consists of on iOS (checked by the Mac lane; see guides/packaging.mdx). */
export interface IOSIdentity {
  language: 'swift' | 'objc' | 'c';
  /** Swift / clang module names (Lottie). */
  modules: string[];
  /** ObjC class name prefixes (LOT). */
  classes: string[];
  /** C symbol prefixes (sqlite3_). */
  symbols: string[];
}

export interface ThirdPartyDecl {
  name: string;
  /** The versions the package works with, e.g. ">=6.4.0 <7.0.0" or "^6.4.0". */
  version: string;
  mode: ThirdPartyMode;
  platforms: ThirdPartyPlatform[];
  android?: AndroidIdentity;
  ios?: IOSIdentity;
}

/** Where a package's own code and resources live on Android: everything else is third-party. */
export interface AndroidPackageIdentity {
  /** Java/Kotlin package prefix of the package's classes (and its manifest namespace). */
  package: string;
  /** Prefix every Android resource name starts with (AGP's `resourcePrefix`). */
  resourcePrefix: string;
  /** .so files of the package start with this (libnorrow.so, libnorrow_sqlite3.so). */
  soPrefix: string;
}

/**
 * What the shared runtime (bakenative-runtime.aar) fixes for every package on Android. The NDK range
 * is the series the runtime's Hermes is built with (tools/build-hermes/android.sh): the runtime
 * links libc++ statically, so a package's libc++_shared.so only meets the package's own .so files,
 * but every package in one host gets the same single libc++_shared.so, so all of them must come
 * from one NDK series.
 */
export const ANDROID_RUNTIME = {
  ndk: '>=28.0.0 <29.0.0',
  ndkPinned: '28.2.13676358',
  abis: ANDROID_ABIS.filter(({ phone }) => phone).map(({ abi }) => abi),
  javaPackages: ['com.bakenative'],
  so: ['libbakenative.so', 'libbakehermes.so', 'libhermesvm.so'],
} as const;

export type AndroidRuntime = {
  ndk: string;
  abis: readonly string[];
  javaPackages: readonly string[];
  so: readonly string[];
};

const NAME = /^[A-Za-z0-9][A-Za-z0-9._@/-]*$/;
const JAVA_PACKAGE = /^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)*$/;
const SO_NAME = /^lib[\w.+-]+\.so$/;

/** The package's Android identity from `bakenative.package.android`, with defaults from the package. */
export function androidIdentity(
  raw: Partial<AndroidPackageIdentity> | undefined,
  pkg: { name: string; id: string },
): AndroidPackageIdentity {
  const stem = pkg.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const identity = {
    package: raw?.package ?? pkg.id,
    resourcePrefix: raw?.resourcePrefix ?? `${stem}_`,
    soPrefix: raw?.soPrefix ?? `lib${stem}`,
  };
  if (!JAVA_PACKAGE.test(identity.package))
    throw new Error(`${pkg.name}: android.package "${identity.package}" is not a Java package name`);
  if (!/^[a-z][a-z0-9_]*$/.test(identity.resourcePrefix))
    throw new Error(
      `${pkg.name}: android.resourcePrefix "${identity.resourcePrefix}" must be lowercase letters, digits and _`,
    );
  if (!/^lib[\w+-]+$/.test(identity.soPrefix))
    throw new Error(`${pkg.name}: android.soPrefix "${identity.soPrefix}" must start with "lib"`);
  return identity;
}

/**
 * Why a library cannot be isolated on `platform` (default: every platform it is declared for), or
 * null when it can. Android code (Java/Kotlin, .so) can always be renamed.
 */
export function isolatable(
  decl: Pick<ThirdPartyDecl, 'platforms' | 'ios'>,
  platform?: ThirdPartyPlatform,
): string | null {
  if ((platform ?? 'ios') === 'ios' && decl.platforms.includes('ios') && decl.ios && decl.ios.language !== 'c')
    return decl.ios.language === 'swift'
      ? `Swift modules (${decl.ios.modules.join(', ')}) cannot be renamed: a process has one module of each name`
      : `ObjC classes (${decl.ios.classes.join(', ')}*) cannot be renamed: a process has one class of each name`;
  return null;
}

function strings(value: unknown, where: string, errors: string[]): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
    errors.push(`${where} must be a list of strings`);
    return [];
  }
  return value;
}

/**
 * `bakenative.package.thirdParty` read and checked. Throws one error listing every problem: a
 * declaration the checks cannot use would let undeclared code through.
 */
export function thirdPartyDeclarations(raw: unknown, pkgName: string): ThirdPartyDecl[] {
  if (raw === undefined) return [];
  const errors: string[] = [];
  if (!Array.isArray(raw)) throw new Error(`${pkgName}: thirdParty must be a list`);
  const out: ThirdPartyDecl[] = [];
  const seen = new Map<string, Set<string>>();
  raw.forEach((entry: any, i) => {
    const at = `thirdParty[${i}]${typeof entry?.name === 'string' ? ` (${entry.name})` : ''}`;
    if (!entry || typeof entry !== 'object') return errors.push(`${at} must be an object`);
    const name = entry.name;
    if (typeof name !== 'string' || !NAME.test(name))
      errors.push(`${at}: name is required (letters, digits, . _ - / @)`);
    const version = entry.version;
    if (typeof version !== 'string') errors.push(`${at}: version (a range such as ">=1.2.0 <2.0.0") is required`);
    else {
      try {
        parseRange(version);
      } catch (e) {
        errors.push(`${at}: ${(e as Error).message}`);
      }
    }
    const mode = entry.mode ?? 'shared';
    if (mode !== 'shared' && mode !== 'isolated')
      errors.push(`${at}: mode must be "shared" or "isolated", not "${mode}"`);
    let android: AndroidIdentity | undefined;
    if (entry.android !== undefined) {
      const packages = strings(entry.android.packages, `${at}: android.packages`, errors);
      const so = strings(entry.android.so, `${at}: android.so`, errors);
      for (const p of packages)
        if (!JAVA_PACKAGE.test(p)) errors.push(`${at}: android.packages: "${p}" is not a Java package`);
      for (const s of so)
        if (!SO_NAME.test(s)) errors.push(`${at}: android.so: "${s}" is not a lib<name>.so file name`);
      if (!packages.length && !so.length)
        errors.push(
          `${at}: android needs packages (Java/Kotlin) or so (.so files): the check recognizes the library by them`,
        );
      android = { packages, so, ...(typeof entry.android.maven === 'string' ? { maven: entry.android.maven } : {}) };
    }
    let ios: IOSIdentity | undefined;
    if (entry.ios !== undefined) {
      const language = entry.ios.language;
      if (!['swift', 'objc', 'c'].includes(language)) errors.push(`${at}: ios.language must be "swift", "objc" or "c"`);
      const modules = strings(entry.ios.modules, `${at}: ios.modules`, errors);
      const classes = strings(entry.ios.classes, `${at}: ios.classes`, errors);
      const symbols = strings(entry.ios.symbols, `${at}: ios.symbols`, errors);
      if (language === 'swift' && !modules.length)
        errors.push(`${at}: ios.modules (the Swift module names) is required for a Swift library`);
      if (language === 'objc' && !classes.length)
        errors.push(`${at}: ios.classes (the ObjC class prefixes) is required for an ObjC library`);
      if (language === 'c' && !symbols.length)
        errors.push(`${at}: ios.symbols (the C symbol prefixes) is required for a C library`);
      ios = { language, modules, classes, symbols };
    }
    const platforms: ThirdPartyPlatform[] =
      entry.platforms === undefined
        ? THIRD_PARTY_PLATFORMS.filter((p) => entry[p] !== undefined)
        : strings(entry.platforms, `${at}: platforms`, errors).filter((p): p is ThirdPartyPlatform => {
            if ((THIRD_PARTY_PLATFORMS as readonly string[]).includes(p)) return true;
            errors.push(`${at}: platforms: unknown platform "${p}" (android, ios)`);
            return false;
          });
    if (!platforms.length) errors.push(`${at}: no platform: add platforms and an android / ios block`);
    for (const p of platforms)
      if ((p === 'android' ? android : ios) === undefined)
        errors.push(`${at}: platform ${p} needs an "${p}" block naming the library's code there`);
    // One entry per library and platform: a library may be shared on one platform and isolated on another.
    if (typeof name === 'string') {
      const taken = seen.get(name) ?? new Set();
      for (const p of platforms)
        if (taken.has(p)) errors.push(`${at}: ${name} is declared twice for ${p}`);
        else taken.add(p);
      seen.set(name, taken);
    }
    const decl = { name, version, mode, platforms, android, ios } as ThirdPartyDecl;
    if (mode === 'isolated') {
      const why = isolatable(decl);
      if (why) errors.push(`${at}: cannot be "isolated": ${why}. Use "shared" (the host links one copy)`);
    }
    out.push(decl);
  });
  if (errors.length)
    throw new Error(`${pkgName}: package.json "bakenative.package.thirdParty":\n  ${errors.join('\n  ')}`);
  return out;
}

// ---------------------------------------------------------------- version ranges

type V = [number, number, number];
interface Bound {
  v: V;
  incl: boolean;
}
/** One interval of versions; null bounds are open. A range is a union of intervals (`||`). */
export interface Interval {
  lo: Bound | null;
  hi: Bound | null;
}

function cmp(a: V, b: V) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/** "6", "6.4", "6.4.1", "6.4.x", "6.4.1-beta" (pre-release tags are ignored). */
function partial(text: string): { v: V; given: number } {
  const m = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:[-+][\w.-]*)?$/.exec(text);
  if (!m) throw new Error(`"${text}" is not a version`);
  const parts = [m[1], m[2], m[3]];
  let given = 0;
  let wild = false;
  const v: number[] = [];
  for (const p of parts) {
    wild ||= p === undefined || /[xX*]/.test(p);
    v.push(wild ? 0 : Number(p));
    if (!wild) given++;
  }
  return { v: v as V, given };
}

function bump(v: V, at: number): V {
  const out = [...v] as V;
  out[at]++;
  for (let i = at + 1; i < 3; i++) out[i] = 0;
  return out;
}

function comparator(token: string): Interval {
  const m = /^(\^|~|>=|<=|>|<|=)?(.+)$/.exec(token)!;
  const op = m[1] ?? '';
  const { v, given } = partial(m[2]);
  switch (op) {
    case '>=':
      return { lo: { v, incl: true }, hi: null };
    case '>':
      return given < 3
        ? { lo: { v: bump(v, Math.max(given - 1, 0)), incl: true }, hi: null }
        : { lo: { v, incl: false }, hi: null };
    case '<=':
      return given < 3
        ? { lo: null, hi: { v: bump(v, Math.max(given - 1, 0)), incl: false } }
        : { lo: null, hi: { v, incl: true } };
    case '<':
      return { lo: null, hi: { v, incl: false } };
    case '^': {
      const at = v[0] > 0 || given === 1 ? 0 : v[1] > 0 || given === 2 ? 1 : 2;
      return { lo: { v, incl: true }, hi: { v: bump(v, at), incl: false } };
    }
    case '~':
      return { lo: { v, incl: true }, hi: { v: bump(v, given >= 2 ? 1 : 0), incl: false } };
    default:
      if (given === 0) return { lo: null, hi: null };
      if (given < 3) return { lo: { v, incl: true }, hi: { v: bump(v, given - 1), incl: false } };
      return { lo: { v, incl: true }, hi: { v, incl: true } };
  }
}

function maxLo(a: Bound | null, b: Bound | null) {
  if (!a) return b;
  if (!b) return a;
  const c = cmp(a.v, b.v);
  return c > 0 || (c === 0 && !a.incl) ? a : b;
}
function minHi(a: Bound | null, b: Bound | null) {
  if (!a) return b;
  if (!b) return a;
  const c = cmp(a.v, b.v);
  return c < 0 || (c === 0 && !a.incl) ? a : b;
}
function nonEmpty(i: Interval) {
  if (!i.lo || !i.hi) return true;
  const c = cmp(i.lo.v, i.hi.v);
  return c < 0 || (c === 0 && i.lo.incl && i.hi.incl);
}

/** A range: `||`-separated sets of space-separated comparators (>=, >, <=, <, =, ^, ~, x-ranges). */
export function parseRange(range: string): Interval[] {
  const sets = String(range)
    .split('||')
    .map((s) => s.trim());
  if (sets.some((s) => !s)) throw new Error(`version range "${range}" is empty`);
  return sets
    .map((set) => {
      const tokens = set.replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1').split(/\s+/);
      let acc: Interval = { lo: null, hi: null };
      for (const token of tokens) {
        let one: Interval;
        try {
          one = comparator(token);
        } catch {
          throw new Error(`version range "${range}": cannot read "${token}" (use >=1.2.0 <2.0.0, ^1.2.0 or 1.2.3)`);
        }
        acc = { lo: maxLo(acc.lo, one.lo), hi: minHi(acc.hi, one.hi) };
      }
      return acc;
    })
    .filter(nonEmpty);
}

/** The versions every range accepts, or [] when they do not overlap. */
export function intersectRanges(ranges: Interval[][]): Interval[] {
  let acc: Interval[] = [{ lo: null, hi: null }];
  for (const r of ranges) {
    const next: Interval[] = [];
    for (const a of acc)
      for (const b of r) {
        const i = { lo: maxLo(a.lo, b.lo), hi: minHi(a.hi, b.hi) };
        if (nonEmpty(i)) next.push(i);
      }
    acc = next;
  }
  return acc;
}

const fmt = (v: V) => v.join('.');
export function formatRange(intervals: Interval[]): string {
  if (!intervals.length) return '(none)';
  return intervals
    .map((i) => {
      if (i.lo && i.hi && i.lo.incl && i.hi.incl && cmp(i.lo.v, i.hi.v) === 0) return fmt(i.lo.v);
      const parts = [];
      if (i.lo) parts.push(`${i.lo.incl ? '>=' : '>'}${fmt(i.lo.v)}`);
      if (i.hi) parts.push(`${i.hi.incl ? '<=' : '<'}${fmt(i.hi.v)}`);
      return parts.join(' ') || '*';
    })
    .join(' || ');
}

export function rangeAccepts(range: string | Interval[], version: string): boolean {
  const { v } = partial(version.trim());
  const intervals = typeof range === 'string' ? parseRange(range) : range;
  return intervals.some(
    (i) =>
      (!i.lo || cmp(v, i.lo.v) > 0 || (cmp(v, i.lo.v) === 0 && i.lo.incl)) &&
      (!i.hi || cmp(v, i.hi.v) < 0 || (cmp(v, i.hi.v) === 0 && i.hi.incl)),
  );
}

// ---------------------------------------------------------------- host integration

const verb = (names: string[], one: string, many: string) => `${names.join(', ')} ${names.length === 1 ? one : many}`;

/** One package as the host integration check sees it (from BakeNativePackage.json or package.json). */
export interface IntegrationPackage {
  name: string;
  id: string;
  /** Where it was read from, for messages. */
  source: string;
  thirdParty: ThirdPartyDecl[];
  android?: AndroidPackageIdentity;
  /** From an AAR scan: what the package actually carries (so names, provider authorities, ...). */
  aar?: {
    so: string[];
    authorities: string[];
    namespace: string | null;
    kotlinModules: string[];
    minSdk: number;
  };
}

export interface IntegrationLibrary {
  name: string;
  platform: ThirdPartyPlatform;
  /** Packages that want the host's one copy, with their ranges. */
  shared: { package: string; version: string }[];
  /** Packages that carry their own renamed copy. */
  isolated: { package: string; version: string }[];
  /** What the host must link: the intersection of the shared ranges. */
  range: string | null;
  provided: string | null;
}

export interface IntegrationResult {
  ok: boolean;
  libraries: IntegrationLibrary[];
  errors: string[];
  notes: string[];
}

/**
 * The host integration check: every package's thirdParty declarations together. For each library
 * and platform, the `shared` ranges must overlap (the host links one version inside all of them);
 * when they do not, the message says which packages could switch to `isolated` instead, or why
 * none can (Swift / ObjC). `provide` pins versions the host already links.
 */
export function integrateThirdParty(
  packages: IntegrationPackage[],
  options: { provide?: Record<string, string>; platforms?: ThirdPartyPlatform[]; minSdk?: number } = {},
): IntegrationResult {
  const errors: string[] = [];
  const notes: string[] = [];
  const libraries: IntegrationLibrary[] = [];
  const provide = options.provide ?? {};
  const platforms = options.platforms ?? [...THIRD_PARTY_PLATFORMS];

  // Package identities: two packages with one id, one Java package or one resource prefix collide.
  const byId = new Map<string, string>();
  for (const p of packages) {
    const other = byId.get(p.id);
    if (other)
      errors.push(`package id ${p.id} is used by both ${other} and ${p.source}: every package needs its own id`);
    else byId.set(p.id, p.source);
  }
  if (platforms.includes('android')) {
    // A library may not need more than the app: Android's own rule, which only an app's minSdk can decide.
    for (const { name, aar } of packages) {
      if (!aar?.minSdk) continue;
      if (options.minSdk === undefined) notes.push(`${name} needs a host app with minSdk ${aar.minSdk} or higher`);
      else if (aar.minSdk > options.minSdk)
        errors.push(
          `${name} needs Android API ${aar.minSdk}, but the host app's minSdk is ${options.minSdk}: Android's manifest merger refuses it. Raise the host's minSdk or build ${name} with minSdk ${options.minSdk}`,
        );
    }
    const androidPkgs = packages.filter((p) => p.android);
    for (let i = 0; i < androidPkgs.length; i++)
      for (let j = i + 1; j < androidPkgs.length; j++) {
        const a = androidPkgs[i],
          b = androidPkgs[j];
        const pa = a.android!,
          pb = b.android!;
        if (
          pa.package === pb.package ||
          pa.package.startsWith(pb.package + '.') ||
          pb.package.startsWith(pa.package + '.')
        )
          errors.push(
            `${a.name} (${pa.package}) and ${b.name} (${pb.package}): Java packages overlap; their classes and R classes would collide. Give each package its own android.package`,
          );
        if (pa.resourcePrefix === pb.resourcePrefix)
          errors.push(
            `${a.name} and ${b.name} share the resource prefix "${pa.resourcePrefix}": a resource both define is silently overridden in the host. Set android.resourcePrefix per package`,
          );
        if (pa.soPrefix === pb.soPrefix)
          errors.push(
            `${a.name} and ${b.name} share the .so prefix "${pa.soPrefix}": set android.soPrefix per package`,
          );
        if (a.aar && b.aar) {
          for (const so of a.aar.so)
            if (so !== 'libc++_shared.so' && b.aar.so.includes(so))
              errors.push(`${a.name} and ${b.name} both contain ${so}: the host APK has one lib/<abi>/${so}`);
          for (const auth of a.aar.authorities)
            if (b.aar.authorities.includes(auth))
              errors.push(`${a.name} and ${b.name} both declare provider authority ${auth}: the host fails to install`);
          for (const km of a.aar.kotlinModules)
            if (b.aar.kotlinModules.includes(km))
              errors.push(
                `${a.name} and ${b.name} both contain META-INF/${km}: the host build fails on the duplicate file`,
              );
          if (a.aar.namespace && a.aar.namespace === b.aar.namespace)
            errors.push(
              `${a.name} and ${b.name} have the manifest namespace ${a.aar.namespace}: their R classes collide`,
            );
        }
      }
  }

  // Two library names claiming the same code: one would be checked as the other.
  const claims = new Map<string, string>();
  for (const p of packages)
    for (const d of p.thirdParty)
      for (const key of [
        ...(d.android?.packages ?? []).map((x) => `android package ${x}`),
        ...(d.android?.so ?? []).map((x) => `android ${x}`),
        ...(d.ios?.modules ?? []).map((x) => `ios module ${x}`),
      ]) {
        const prev = claims.get(key);
        if (prev && prev !== d.name)
          errors.push(
            `${key} is declared as library "${prev}" and as "${d.name}" (${p.source}): use one name for one library`,
          );
        else claims.set(key, d.name);
      }

  for (const platform of platforms) {
    const names = new Set<string>();
    for (const p of packages) for (const d of p.thirdParty) if (d.platforms.includes(platform)) names.add(d.name);
    for (const name of [...names].sort()) {
      const users = packages.flatMap((p) =>
        p.thirdParty.filter((d) => d.name === name && d.platforms.includes(platform)).map((d) => ({ p, d })),
      );
      const shared = users.filter((u) => u.d.mode === 'shared');
      const isolated = users.filter((u) => u.d.mode === 'isolated');
      const lib: IntegrationLibrary = {
        name,
        platform,
        shared: shared.map((u) => ({ package: u.p.name, version: u.d.version })),
        isolated: isolated.map((u) => ({ package: u.p.name, version: u.d.version })),
        range: null,
        provided: provide[name] ?? null,
      };
      libraries.push(lib);
      if (!shared.length) {
        notes.push(
          `${platform} ${name}: no shared users; ${verb(
            isolated.map((u) => u.p.name),
            'carries',
            'carry',
          )} its own renamed copy`,
        );
        continue;
      }
      const together = intersectRanges(shared.map((u) => parseRange(u.d.version)));
      if (!together.length) {
        const lines = shared.map((u) => `      ${u.p.name}: ${u.d.version}`).join('\n');
        const movable = shared.filter((u) => !isolatable(u.d, platform));
        const blocked = shared.filter((u) => isolatable(u.d, platform));
        // Isolated on this platform only: the entry is split by platform when it also covers one where it cannot be.
        const split = movable.filter((u) => isolatable(u.d)).map((u) => u.p.name);
        const splitHint = split.length
          ? ` (${verb(split, 'declares', 'declare')} it for more platforms: split the entry and set "platforms": ["${platform}"] on the isolated one)`
          : '';
        let advice: string;
        if (!blocked.length)
          advice = `Align the ranges, or make all but one of them "mode": "isolated" (the package carries a renamed copy: relocated Java/Kotlin packages, renamed .so, prefixed C symbols)${splitHint}`;
        else if (movable.length)
          advice = `Align the ranges, or make ${movable.map((u) => u.p.name).join(', ')} "isolated"${splitHint}. ${blocked
            .map((u) => `${u.p.name} cannot be isolated: ${isolatable(u.d, platform)}`)
            .join('; ')}`;
        else advice = `Align the ranges: ${isolatable(blocked[0].d, platform)}, so "isolated" is not possible here`;
        errors.push(
          `${platform} ${name}: the shared version ranges do not overlap, so the host cannot link one copy:\n${lines}\n    ${advice}`,
        );
        continue;
      }
      lib.range = formatRange(together);
      if (lib.provided && !rangeAccepts(together, lib.provided))
        errors.push(
          `${platform} ${name}: the host provides ${lib.provided}, outside ${lib.range} (what ${verb(
            shared.map((u) => u.p.name),
            'accepts',
            'accept',
          )})`,
        );
      if (isolated.length)
        notes.push(
          `${platform} ${name}: ${verb(
            isolated.map((u) => u.p.name),
            'carries',
            'carry',
          )} its own renamed copy next to the host's`,
        );
    }
  }
  return { ok: errors.length === 0, libraries, errors, notes };
}
