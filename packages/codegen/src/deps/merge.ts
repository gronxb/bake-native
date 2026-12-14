import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEPS_RULE,
  NativeDepsError,
  packageIdentity,
  type AndroidJniLibs,
  type AndroidMaven,
  type AppleBinaryTarget,
  type ApplePackage,
  type MergedAndroidDeps,
  type MergedAppleDeps,
  type MergedWindowsDeps,
  type NativeDepFinding,
  type NativeDepLibrary,
  type NativeDeps,
  type WindowsCrate,
} from './types.ts';

/**
 * The dependencies of several modules (and views) on one host family as one set, each once.
 * Two that name the same library differently (an SPM package at two versions, a Maven artifact at
 * two versions, a binary target or a crate from two places) are a NativeDepsError at the second.
 * `deps`: readNativeDeps results (nulls skipped).
 */
export function mergeNativeDeps(deps: (NativeDeps | null | undefined)[], family: 'apple'): MergedAppleDeps;
export function mergeNativeDeps(deps: (NativeDeps | null | undefined)[], family: 'android'): MergedAndroidDeps;
export function mergeNativeDeps(deps: (NativeDeps | null | undefined)[], family: 'windows'): MergedWindowsDeps;
export function mergeNativeDeps(deps: (NativeDeps | null | undefined)[], family: string): any;
export function mergeNativeDeps(deps: (NativeDeps | null | undefined)[], family: string): any {
  const findings: NativeDepFinding[] = [];
  const out: any =
    family === 'apple'
      ? { packages: [], binaryTargets: [], frameworks: [] }
      : family === 'android'
        ? { maven: [], jniLibs: [], sources: [] }
        : { crates: [] };
  const seen = new Map<string, { item: any; file: string }>();
  const add = (
    list: string,
    key: string,
    item: any,
    d: NativeDeps,
    same: (a: any, b: any) => boolean,
    what: string,
  ): void => {
    const prev = seen.get(`${list}:${key}`);
    if (!prev) {
      seen.set(`${list}:${key}`, { item, file: d.file });
      out[list].push(item);
      return;
    }
    if (!same(prev.item, item))
      findings.push({
        file: d.file,
        line: 1,
        message: `${what} is declared differently in ${prev.file}. Instead: declare it the same in both, so the host links one copy (${DEPS_RULE})`,
      });
  };
  for (const d of deps.filter((x): x is NativeDeps => Boolean(x))) {
    const f = (d as Record<string, any>)[family];
    if (family === 'apple') {
      for (const p of f.packages as ApplePackage[])
        add(
          'packages',
          p.identity,
          p,
          d,
          (a, b) => a.url === b.url && a.exact === b.exact && a.from === b.from,
          `the Swift package ${p.identity}`,
        );
      // The union of the products a package gives the modules.
      for (const p of f.packages as ApplePackage[]) {
        const have = (out.packages as ApplePackage[]).find((x) => x.identity === p.identity)!;
        for (const pr of p.products) if (!have.products.includes(pr)) have.products = [...have.products, pr];
      }
      for (const b of f.binaryTargets as AppleBinaryTarget[])
        add(
          'binaryTargets',
          b.name,
          b,
          d,
          (a, c) => a.path === c.path && a.url === c.url && a.checksum === c.checksum,
          `the binary target ${b.name}`,
        );
      for (const fw of f.frameworks as string[]) if (!out.frameworks.includes(fw)) out.frameworks.push(fw);
    } else if (family === 'android') {
      for (const m of f.maven as AndroidMaven[])
        add(
          'maven',
          m.key,
          m,
          d,
          (a, b) => a.version === b.version && a.type === b.type,
          `the Maven artifact ${m.key}`,
        );
      if (f.jniLibs)
        add('jniLibs', f.jniLibs.path ?? f.jniLibs.name, f.jniLibs, d, () => true, `the jniLibs ${f.jniLibs.name}`);
      for (const s of f.sources as string[]) if (!out.sources.includes(s)) out.sources.push(s);
    } else {
      for (const c of f.crates as WindowsCrate[])
        add(
          'crates',
          c.name,
          c,
          d,
          (a, b) =>
            a.version === b.version &&
            a.path === b.path &&
            JSON.stringify(a.features) === JSON.stringify(b.features) &&
            a.defaultFeatures === b.defaultFeatures,
          `the crate ${c.name}`,
        );
    }
  }
  if (findings.length) throw new NativeDepsError(findings);
  return out;
}

/**
 * SwiftPM `from` versions are reproducible only through a Package.resolved: the one in the
 * generated package `dir` (`.bake/native/<target>`) must pin every `from`
 * package of the merged dependencies to a version in [from, next major). `label`: how messages
 * name `dir`. Returns NativeDepsError findings ([] when every one is pinned or none uses `from`).
 */
export function unpinnedPackages(dir: string, merged: MergedAppleDeps, label = dir): NativeDepFinding[] {
  const loose = merged.packages.filter((p) => p.from);
  if (!loose.length) return [];
  const file = join(dir, 'Package.resolved');
  const resolveHint = `run \`swift package resolve --package-path ${label}\` and keep its Package.resolved (bake build in a BakeNative checkout and bake native link write the package), or declare "exact" instead`;
  let pins: { identity: string; version: string | null }[] = [];
  try {
    const raw: any = JSON.parse(readFileSync(file, 'utf8'));
    pins = (raw.pins ?? raw.object?.pins ?? []).map((p: any) => ({
      identity: (p.identity ?? p.package ?? packageIdentity(p.location ?? p.repositoryURL ?? '')).toLowerCase(),
      version: p.state?.version ?? null,
    }));
  } catch {
    return loose.map((p) => ({
      ...p.at!,
      message: `the Swift package ${p.identity} is declared from ${p.from}, and ${label}/Package.resolved does not pin it: ${resolveHint} (${DEPS_RULE})`,
    }));
  }
  const out: NativeDepFinding[] = [];
  for (const p of loose) {
    const pin = pins.find((x) => x.identity === p.identity);
    const [major] = p.from!.split('.').map(Number);
    if (!pin?.version)
      out.push({
        ...p.at!,
        message: `the Swift package ${p.identity} is declared from ${p.from}, and ${label}/Package.resolved does not pin a version of it: ${resolveHint} (${DEPS_RULE})`,
      });
    else if (compareSemver(pin.version, p.from!) < 0 || Number(pin.version.split('.')[0]) !== major)
      out.push({
        ...p.at!,
        message: `the Swift package ${p.identity} is declared from ${p.from}, and ${label}/Package.resolved pins ${pin.version}, outside ${p.from} up to the next major version: ${resolveHint} (${DEPS_RULE})`,
      });
  }
  return out;
}

/** -1, 0 or 1: x.y.z versions by their numbers (pre-release parts sort before the release). */
function compareSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const [core = '', pre] = v.split(/[-+]/, 2);
    return { n: core.split('.').map(Number), pre: v.includes('-') ? (pre ?? null) : null };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] ?? 0) !== (y.n[i] ?? 0)) return (x.n[i] ?? 0) < (y.n[i] ?? 0) ? -1 : 1;
  if (x.pre === y.pre) return 0;
  return x.pre === null ? 1 : y.pre === null ? -1 : x.pre < y.pre ? -1 : 1;
}

/** The third-party libraries of merged dependencies (mergeNativeDeps) with their notices data:
 *  [{ name, version, license, text, kind }]. System frameworks and the app's own sources are not. */
export function nativeDepLibraries(merged: any, family: string): NativeDepLibrary[] {
  if (family === 'apple') {
    return [
      ...(merged.packages as ApplePackage[]).map((p) => ({
        name: p.identity,
        version: p.version,
        license: p.license,
        text: p.licenseText,
        url: p.url,
        kind: 'Swift package',
        at: p.at,
      })),
      ...(merged.binaryTargets as AppleBinaryTarget[]).map((b) => ({
        name: b.name,
        version: b.version,
        license: b.license,
        text: b.licenseText,
        url: b.url ?? '',
        kind: 'binary target',
        at: b.at,
      })),
    ];
  }
  if (family === 'android') {
    return [
      ...(merged.maven as AndroidMaven[]).map((m) => ({
        name: `${m.group}:${m.artifact}`,
        version: m.version,
        license: m.license,
        text: m.licenseText,
        url: '',
        kind: 'Maven artifact',
        at: m.at,
      })),
      ...(merged.jniLibs as AndroidJniLibs[]).map((j) => ({
        name: j.name,
        version: j.version,
        license: j.license,
        text: j.licenseText,
        url: '',
        kind: 'jniLibs',
        at: j.at,
      })),
    ];
  }
  return (merged.crates as WindowsCrate[]).map((c) => ({
    name: c.name,
    version: c.version,
    license: c.license,
    text: c.licenseText,
    url: c.version ? `https://crates.io/crates/${c.name}` : '',
    kind: 'crate',
    at: c.at,
  }));
}

/**
 * `bake package`: every third-party native library of the package's modules is declared in
 * package.json "bakenative".package.thirdParty, "shared" (the host links one copy, which the
 * package uses), with a version range its version is in. A library matches the entry of its name
 * (a Swift package's identity, a binary target's or crate's name); a Maven artifact the entry
 * whose android.maven is its group:artifact, or whose name is its artifact. `accepts(range,
 * version)`: rangeAccepts. Returns NativeDepsError findings.
 */
export function packageDepIssues(
  libraries: NativeDepLibrary[],
  thirdParty: { name: string; version: string; mode?: string; android?: { maven?: string } }[],
  accepts: (range: string, version: string) => boolean,
): NativeDepFinding[] {
  const out: NativeDepFinding[] = [];
  for (const l of libraries) {
    const maven = l.kind === 'Maven artifact';
    const artifact = maven ? l.name.split(':')[1] : l.name;
    const decl = thirdParty.find((d) =>
      maven ? d.android?.maven === l.name || d.name === artifact : d.name === l.name,
    );
    const add = (message: string): number =>
      out.push({ ...(l.at ?? { file: 'package.json', line: 1 }), message: `${message} (${DEPS_RULE})` });
    const entry = `{ "name": ${JSON.stringify(artifact)}, "version": ${JSON.stringify(l.version ? `>=${l.version}` : '>=0.0.0')}, "mode": "shared"${maven ? `, "android": { "maven": ${JSON.stringify(l.name)}, "packages": [...] }` : ''} }`;
    if (!decl)
      add(
        `the ${l.kind} ${l.name} is not in package.json "bakenative".package.thirdParty: a package links it from the host. Add ${entry}`,
      );
    else if (decl.mode !== 'shared')
      add(
        `the ${l.kind} ${l.name} is thirdParty "${decl.mode}" in package.json: native dependencies of modules are linked "shared" (the host's copy)`,
      );
    else if (l.version && !accepts(decl.version, l.version))
      add(
        `the ${l.kind} ${l.name} is ${l.version}, outside its thirdParty range "${decl.version}" in package.json: widen the range or change the version`,
      );
  }
  return out;
}

/** The notices components of the libraries, each in `where`. */
export function nativeDepComponents(libraries: NativeDepLibrary[], where: string) {
  return libraries.map((l) => ({
    name: l.name,
    version: l.version ?? null,
    license: l.license,
    url: l.url ?? '',
    where: [where],
    texts: l.text ? [{ title: 'license', text: l.text }] : [],
  }));
}
