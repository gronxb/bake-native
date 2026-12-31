import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import {
  FIRST_PARTY_MODULES,
  hostMembers,
  RUNTIME_PROVIDES,
  defaultRuntimeRange,
  heldIntl,
  memberSignatures,
  satisfies,
  type IntlPlan,
} from '@bake-native/compiler';
import { defaultAppId } from './app-id.ts';
import { productName } from './xcframework.ts';
import { readCoreJson } from './package-root.ts';
import { appModuleSpecs, specsSchema, type NativeSchema, type ResolvedPermissions } from '@bake-native/codegen';
import { declaredPermissions } from './installed-permissions.ts';
import {
  type AndroidPackageIdentity,
  type ThirdPartyDecl,
  androidIdentity,
  thirdPartyDeclarations,
} from './third-party.js';

export interface PackageConfig {
  name: string;
  id: string;
  version: string;
  /** The folders whose Swift `bake package ios` compiles in. */
  modulesDirs: string[];
  /** The parsed specs of its own modules (native/<name>/<Name>.native.ts). */
  specs: any[];
  schemaPath: string;
  schema: NativeSchema;
  requires: string[];
  /** The runtime range the package runs on (default: the series it is built with). */
  runtime: string;
  /** Whether the app declared `runtime` itself (then its OTA bundles require it too). */
  runtimeDeclared: boolean;
  /** The package's native build number: raise it when native behavior changes behind the same signatures. */
  nativeBuild: number;
  thirdParty: ThirdPartyDecl[];
  android: AndroidPackageIdentity;
}

export interface BundleABI {
  hostProtocol: number;
  batchDigest: string;
  hermesBytecode: number;
  /** The bundle's requirements; `modules`: the first-party modules it uses (compiled into the package). */
  requires?: { modules?: string[]; views?: Record<string, string>; permissions?: string[] };
  /** The `Intl` APIs and languages it takes from the package's own library, `library`. */
  intl?: IntlPlan;
}

/** The runtime version: this toolchain's version (BakeNativeRuntime.version in native/apple). */
export const RUNTIME_VERSION: string = readCoreJson('package.json').version;

/**
 * The app's package declaration, `package.json` "bakenative": { "package": { ... } }:
 *   name         Swift product (default: from the package name)    id   package id (default com.bakenative.app.<name>)
 *   modules      the folder, or a list of folders such as native/<name>, whose Swift the iOS package compiles in
 *   schema       signatures of modules without a spec (native-modules.json a host wrote); the
 *                specs in native/<name>/<Name>.native.ts give the rest
 *   requires     host capabilities the app may use (native modules the host injects)
 *   runtime      the runtime range it runs on (default: the series it is built with); when
 *                declared, its OTA bundles require it too
 *   nativeBuild  an integer (default 0) to raise when native behavior changes behind unchanged
 *                signatures: bundles built from then on refuse packages below it
 *   thirdParty   third-party libraries it uses, each "shared" or "isolated" (src/third-party.ts)
 *   android      { package, resourcePrefix, soPrefix }: where its own Android code lives
 */
export function packageConfig(root: string, unavailable = new Set<string>()): PackageConfig | null {
  const file = join(root, 'package.json');
  if (!existsSync(file)) return null;
  const json = JSON.parse(readFileSync(file, 'utf8'));
  const p = json.bakenative?.package;
  if (!p) return null;
  const name = productName(p.name ?? json.name?.split('/').pop() ?? basename(root));
  const schemaPath = resolve(root, p.schema ?? 'native-modules.json');
  // The package's own modules: their specs (native/<name>/<Name>.native.ts) give the signatures
  // it provides; a native-modules.json a host wrote is read for modules without one.
  const specs = [...appModuleSpecs(root).values()].filter((spec) => !unavailable.has(spec.name));
  const written = existsSync(schemaPath) ? JSON.parse(readFileSync(schemaPath, 'utf8')) : { version: 1, modules: [] };
  const fromSpecs = specsSchema(specs);
  const schema = {
    ...written,
    modules: [
      ...fromSpecs.modules,
      ...(written.modules ?? []).filter(
        (m: { name: string }) => !unavailable.has(m.name) && !specs.some((s) => s.name === m.name),
      ),
    ].sort((a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1)),
  };
  const runtime = p.runtime ?? defaultRuntimeRange(RUNTIME_VERSION);
  if (!satisfies(RUNTIME_VERSION, runtime))
    throw new Error(`${name}: runtime range "${runtime}" excludes this toolchain's runtime ${RUNTIME_VERSION}`);
  const nativeBuild = p.nativeBuild ?? 0;
  if (!Number.isInteger(nativeBuild) || nativeBuild < 0)
    throw new Error(`${name}: "nativeBuild" must be a non-negative integer, not ${JSON.stringify(nativeBuild)}`);
  const id = p.id ?? `com.bakenative.app.${name}`;
  return {
    name,
    id,
    version: p.version ?? json.version ?? '0.0.0',
    modulesDirs: [p.modules ?? []].flat().map((dir: string) => resolve(root, dir)),
    schemaPath,
    schema,
    specs,
    requires: p.requires ?? [],
    runtime,
    runtimeDeclared: p.runtime !== undefined,
    nativeBuild,
    thirdParty: thirdPartyDeclarations(p.thirdParty, name),
    android: androidIdentity(p.android, { name, id }),
  };
}

export interface PackageFallbackOptions {
  /** Fallback reverse-DNS app/package id (e.g. from `bake.config.ts` `app.appId`). */
  appId?: string;
  /** Explicit product name override (e.g. `--name`). */
  name?: string;
}

/**
 * Resolves the package configuration for `bake package ios|android`.
 * Uses `package.json` `"bakenative": { "package": ... }` when declared, otherwise synthesizes a
 * default package identity from `package.json` (`name`, `version`) and `bake.config.ts` (`app.appId`)
 * so any scaffolded greenfield project can immediately be packaged as a brownfield XCFramework or AAR.
 */
export function resolveAppPackageConfig(
  root: string,
  unavailable = new Set<string>(),
  fallback: PackageFallbackOptions = {},
): PackageConfig {
  const existing = packageConfig(root, unavailable);
  if (existing) {
    if (!fallback.name) return existing;
    const name = productName(fallback.name);
    return { ...existing, name };
  }
  const file = join(root, 'package.json');
  const json = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const rawName = fallback.name ?? json.name?.split('/').pop() ?? basename(root);
  const name = productName(rawName);
  const id = fallback.appId ?? defaultAppId(name);
  const schemaPath = resolve(root, 'native-modules.json');
  const specs = [...appModuleSpecs(root).values()].filter((spec) => !unavailable.has(spec.name));
  const written = existsSync(schemaPath) ? JSON.parse(readFileSync(schemaPath, 'utf8')) : { version: 1, modules: [] };
  const fromSpecs = specsSchema(specs);
  const schema = {
    ...written,
    modules: [
      ...fromSpecs.modules,
      ...(written.modules ?? []).filter(
        (m: { name: string }) => !unavailable.has(m.name) && !specs.some((s) => s.name === m.name),
      ),
    ].sort((a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1)),
  };
  const androidPkgFallback = id
    .split('.')
    .map((seg) => seg.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^[0-9]/, '_$&'))
    .join('.');
  return {
    name,
    id,
    version: json.version ?? '0.0.0',
    modulesDirs: [],
    schemaPath,
    schema,
    specs,
    requires: [],
    runtime: defaultRuntimeRange(RUNTIME_VERSION),
    runtimeDeclared: false,
    nativeBuild: 0,
    thirdParty: [],
    android: androidIdentity(androidPkgFallback === id ? undefined : { package: androidPkgFallback }, { name, id }),
  };
}

/**
 * The package half of the provides (what `bake release check` compares): the package id,
 * its native build number and the signature of every member of its own native modules.
 */
export function packageProvides(pkg: PackageConfig) {
  const owned = (pkg.specs ?? []).map((s) => s.name);
  return { package: pkg.id, nativeBuild: pkg.nativeBuild, native: memberSignatures(pkg.schema, owned) };
}

// A host that replaces a built-in module supplies its own member list, not the runtime's.
function packageMembers(target: string, schema: NativeSchema) {
  const members = hostMembers(target);
  for (const mod of schema.modules ?? []) {
    if (Object.hasOwn(members, mod.name)) {
      members[mod.name] = [...new Set((mod.members ?? []).map((member) => member.name))].sort();
    }
  }
  return members;
}

/** BakeNativePackage.json: what a package provides (`bake release check` reads it). */
export function packageManifest(
  pkg: PackageConfig,
  bundleManifest: BundleABI,
  /** What the config declares; the package gets the part of its own target. */
  config?: { target: string; permissions?: ResolvedPermissions },
  /** Every view in the binary (binaryViews). */
  {
    linkedViews = {},
    registryViews = [],
  }: { linkedViews?: Readonly<Record<string, string>>; registryViews?: readonly string[] } = {},
) {
  const perms = [
    ...new Set([
      ...declaredPermissions(config?.target, config?.permissions),
      ...(bundleManifest.requires?.permissions ?? []),
    ]),
  ].sort();
  return {
    format: 2,
    name: pkg.name,
    id: pkg.id,
    version: pkg.version,
    ...(config ? { platform: config.target } : {}),
    runtime: { built: RUNTIME_VERSION, range: pkg.runtime },
    requires: pkg.requires,
    // The package's half, plus the runtime it was packaged with (`bake release check` compares
    // against this; on device the core compares against the runtime the host links).
    provides: {
      ...packageProvides(pkg),
      hermesBytecode: bundleManifest.hermesBytecode,
      // The built-in modules: every host has all of them.
      modules: [...FIRST_PARTY_MODULES],
      ...(config ? { moduleMembers: packageMembers(config.target, pkg.schema) } : {}),
      // The native views the binary has (name -> spec signature), rendered by its bundle or not.
      views: Object.fromEntries(
        Object.entries({ ...linkedViews, ...bundleManifest.requires?.views }).sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0,
        ),
      ),
      // The views of `native/<name>`, for `bake release check` alone: they have no signature.
      registryViews,
      ...(perms.length ? { permissions: perms } : {}),
      // The Intl APIs and languages compiled into the package, also when there are none.
      intl: heldIntl(bundleManifest.intl),
      runtime: RUNTIME_PROVIDES,
    },
    thirdParty: pkg.thirdParty,
    android: pkg.android,
  };
}
