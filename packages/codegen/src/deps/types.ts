import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

export const DEPS_RULE = 'native-deps';

export interface NativeDepFinding {
  file: string;
  line: number;
  message: string;
}

export interface NativeDepLocation {
  file: string;
  line: number;
}

export interface ApplePackage {
  url: string;
  exact?: string;
  from?: string;
  products: string[];
  identity: string;
  name: string;
  version: string;
  license: string;
  licenseText: string;
  at?: NativeDepLocation;
}

export interface AppleBinaryTarget {
  name: string;
  path: string | null;
  url?: string;
  checksum?: string;
  version: string | null;
  license: string;
  licenseText: string;
  at?: NativeDepLocation;
}

export interface AndroidMaven {
  coordinate: string;
  group: string;
  artifact: string;
  classifier: string | null;
  type: string | null;
  key: string;
  name: string;
  version: string;
  license: string;
  licenseText: string;
  at?: NativeDepLocation;
}

export interface AndroidJniLibs {
  name: string;
  path: string | null;
  version: string | null;
  license: string;
  licenseText: string;
  at?: NativeDepLocation;
}

export interface WindowsCrate {
  name: string;
  version: string | null;
  path: string | null;
  features: string[];
  defaultFeatures?: boolean;
  license: string;
  licenseText: string;
  at?: NativeDepLocation;
}

export interface NativeDeps {
  file: string;
  dir: string;
  apple: {
    packages: ApplePackage[];
    binaryTargets: AppleBinaryTarget[];
    frameworks: string[];
  };
  android: {
    maven: AndroidMaven[];
    jniLibs: AndroidJniLibs | null;
    sources: string[];
  };
  windows: {
    crates: WindowsCrate[];
  };
}

export interface MergedAppleDeps {
  packages: ApplePackage[];
  binaryTargets: AppleBinaryTarget[];
  frameworks: string[];
}

export interface MergedAndroidDeps {
  maven: AndroidMaven[];
  jniLibs: AndroidJniLibs[];
  sources: string[];
}

export interface MergedWindowsDeps {
  crates: WindowsCrate[];
}

export interface NativeDepLibrary {
  name: string;
  version: string | null;
  license: string;
  text: string;
  url: string;
  kind: string;
  at?: NativeDepLocation;
}

export class NativeDepsError extends Error {
  code: string;
  findings: NativeDepFinding[];

  constructor(findings: NativeDepFinding[]) {
    super(findings.map((f) => `${f.file}:${f.line}: ${f.message}`).join('\n'));
    this.code = DEPS_RULE;
    this.findings = findings;
  }
}

export const isObject = (v: unknown): v is Record<string, any> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The manifest of the spec `<dir>/<Name>.native.ts`: `<dir>/<Name>.native.json`. */
export const depsFile = (specFile: string): string => specFile.replace(/\.native\.ts$/, '.native.json');

/** SwiftPM's identity of a package URL: its last path component without .git, lowercased. */
export function packageIdentity(url: string): string {
  return url
    .replace(/\/+$/, '')
    .split(/[/:]/)
    .pop()!
    .replace(/\.git$/, '')
    .toLowerCase();
}

/**
 * The local paths `<dir>/<module>.native.json` declares (binary targets, jniLibs, Kotlin source
 * folders, path crates), relative to `dir` with forward slashes: they are dependencies, not the
 * module's implementation files, so its file list leaves them out. Lenient: a manifest that does
 * not read gives [] (readNativeDeps reports it).
 */
export function declaredPaths(dir: string, module: string): string[] {
  let raw: any;
  try {
    raw = JSON.parse(readFileSync(join(dir, `${module}.native.json`), 'utf8'));
  } catch {
    return [];
  }
  const paths: unknown[] = [
    ...(Array.isArray(raw?.apple?.binaryTargets) ? raw.apple.binaryTargets.map((b: any) => b?.path) : []),
    raw?.android?.jniLibs?.path,
    ...(Array.isArray(raw?.android?.sources) ? raw.android.sources : []),
    ...(isObject(raw?.windows?.crates) ? Object.values(raw.windows.crates).map((c: any) => c?.path) : []),
  ];
  return paths
    .filter((p): p is string => typeof p === 'string' && Boolean(p.trim()) && !isAbsolute(p))
    .map((p) => relative(dir, resolve(dir, p)).replaceAll('\\', '/'))
    .filter((p) => Boolean(p) && !p.startsWith('..'));
}

/**
 * `abs` as a generated unit in `from` (a directory, which need not exist yet) references it:
 * relative, forward slashes. Taken between real paths, as SwiftPM and Gradle resolve `..` from
 * the unit's real directory (/var -> /private/var, a home directory on another volume).
 */
export function unitPath(from: string, abs: string): string {
  return (relative(realish(from), realish(abs)) || '.').replaceAll('\\', '/');
}

/** The real path of `p`'s nearest existing ancestor, with the rest of `p` after it. */
function realish(p: string): string {
  const rest: string[] = [];
  let at = resolve(p);
  while (!existsSync(at)) {
    const up = dirname(at);
    if (up === at) return resolve(p);
    rest.unshift(basename(at));
    at = up;
  }
  return join(realpathSync(at), ...rest);
}
