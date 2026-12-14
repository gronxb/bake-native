import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import {
  DEPS_RULE,
  NativeDepsError,
  depsFile,
  isObject,
  packageIdentity,
  type NativeDepFinding,
  type NativeDepLocation,
  type NativeDeps,
} from './types.ts';

const FAMILIES = ['apple', 'android', 'windows'];
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
/** A Maven version without ranges or dynamic parts (`1.+`, `[1,2)`, `latest.release`). */
const MAVEN_VERSION = /^[0-9][0-9A-Za-z._-]*$/;
/** A Gradle dependency notation: group:artifact:version, an optional :classifier and @type (`@aar`). */
const MAVEN = /^([^:@\s]+):([^:@\s]+):([^:@\s]+)(?::([^:@\s]+))?(?:@([A-Za-z0-9_-]+))?$/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const CRATE = /^[A-Za-z0-9_-]+$/;
/** An SPDX license expression: ids, LicenseRef-*, WITH / AND / OR and parentheses. */
const SPDX = /^[A-Za-z0-9.+()\- ]+$/;

function unknownKeys(
  o: Record<string, unknown>,
  allowed: string[],
  prefix: string,
  fail: (key: string | null | undefined, message: string, after?: number) => unknown,
  hint?: string,
): void {
  for (const k of Object.keys(o)) {
    if (k === '$schema' || allowed.includes(k)) continue;
    fail(
      k,
      `unknown key ${prefix}${k} (${allowed.map((a) => prefix + a).join(', ')})${/pod/i.test(k) && hint ? `. ${hint}` : ''}`,
    );
  }
}

/**
 * Reads and checks the native dependencies next to `specFile` (absolute), or null when there is
 * no `<Name>.native.json`. Paths resolve from its folder and must stay in the app (`root`).
 * `registry`: a registry item holds text only, so local binaries (binary targets, jniLibs) and
 * path crates are refused. `family` (apple, android, windows): only that family's paths must
 * exist (another family's may be a build output of another machine); all are checked otherwise.
 * Throws a NativeDepsError listing every problem.
 */
export function readNativeDeps(
  root: string,
  specFile: string,
  { registry = false, family = null }: { registry?: boolean; family?: string | null } = {},
): NativeDeps | null {
  const file = depsFile(specFile);
  if (!existsSync(file)) return null;
  const rel = relative(root, file).replaceAll('\\', '/');
  const text = readFileSync(file, 'utf8');
  const findings: NativeDepFinding[] = [];
  // The line of a key's first occurrence after `after` (JSON has no positions of its own).
  const lineOf = (key: string | null | undefined, after = 0): number => {
    const at = key ? text.indexOf(`"${key}"`, after) : -1;
    return at < 0 ? 1 : text.slice(0, at).split('\n').length;
  };
  const fail = (key: string | null | undefined, message: string, after?: number): number =>
    findings.push({ file: rel, line: lineOf(key, after), message: `${message} (${DEPS_RULE})` });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new NativeDepsError([
      {
        file: rel,
        line: 1,
        message: `not valid JSON: ${(e as Error).message}. Instead: an object with apple, android and windows (${DEPS_RULE})`,
      },
    ]);
  }
  const dir = dirname(file);
  const out: NativeDeps = {
    file: rel,
    dir,
    apple: { packages: [], binaryTargets: [], frameworks: [] },
    android: { maven: [], jniLibs: null, sources: [] },
    windows: { crates: [] },
  };
  if (!isObject(raw)) {
    fail(null, 'must be an object with apple, android and windows');
    throw new NativeDepsError(findings);
  }
  unknownKeys(raw, FAMILIES, '', fail);

  const str = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
  // The family whose block is being read: its paths must exist when it is the one built.
  let current: string | null = null;
  const local = (): boolean => !family || current === family;
  const license = (o: Record<string, any>, at: string, name: string): string => {
    if (!str(o.license))
      fail(
        at,
        `${name}: "license" is required: the SPDX id of its license, e.g. "MIT", "Apache-2.0" or "LicenseRef-Proprietary" for your own code. The build lists it in THIRD_PARTY_NOTICES`,
      );
    else if (!SPDX.test(o.license))
      fail(
        at,
        `${name}: "license" ${JSON.stringify(o.license)} is not an SPDX expression ("MIT", "Apache-2.0 OR MIT")`,
      );
    if (o.licenseFile !== undefined) {
      const p = localPath(o.licenseFile, at, `${name}: "licenseFile"`, { kind: 'file' });
      return p && local() ? readFileSync(p, 'utf8') : '';
    }
    return '';
  };
  // A path in the app, relative to the manifest; null after reporting a problem.
  const localPath = (
    p: unknown,
    at: string,
    what: string,
    { kind = 'any', ext }: { kind?: 'any' | 'dir' | 'file'; ext?: string } = {},
  ): string | null => {
    if (!str(p) || isAbsolute(p)) {
      fail(at, `${what} must be a path relative to ${rel}`);
      return null;
    }
    const abs = resolve(dir, p);
    if (relative(resolve(root), abs).startsWith('..')) {
      fail(
        at,
        `${what} ${p} is outside the app; keep native dependencies in the app (for example native/<name>/frameworks/)`,
      );
      return null;
    }
    if (ext && !p.endsWith(ext)) {
      fail(at, `${what} ${p} is not a ${ext}`);
      return null;
    }
    if (!local()) return abs;
    if (!existsSync(abs)) {
      fail(at, `${what} ${p} does not exist`);
      return null;
    }
    const isDir = statSync(abs).isDirectory();
    if ((kind === 'dir' && !isDir) || (kind === 'file' && isDir)) {
      fail(at, `${what} ${p} is not a ${kind === 'dir' ? 'folder' : 'file'}`);
      return null;
    }
    return abs;
  };
  const noRegistry = (at: string, what: string): boolean => {
    if (registry)
      fail(
        at,
        `${what}: a registry item holds text only. Instead: publish the binary and declare it by URL (an SPM package or a binary target with "url" and "checksum", a Maven artifact or a crate version)`,
      );
    return !registry;
  };
  const list = (v: unknown, at: string, what: string): any[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v)) {
      fail(at, `${what} must be a list`);
      return [];
    }
    return v;
  };

  // ---------------------------------------------------------------- apple
  current = 'apple';
  if (raw.apple !== undefined) {
    const a = raw.apple;
    if (!isObject(a)) fail('apple', 'apple must be an object with packages, binaryTargets and frameworks');
    else {
      unknownKeys(
        a,
        ['packages', 'binaryTargets', 'frameworks'],
        'apple.',
        fail,
        'CocoaPods is not supported: use a Swift package or a binary target',
      );
      for (const [i, p] of list(a.packages, 'packages', 'apple.packages').entries()) {
        const name = `apple.packages[${i}]`;
        if (!isObject(p)) {
          fail('packages', `${name} must be an object`);
          continue;
        }
        unknownKeys(p, ['url', 'exact', 'from', 'products', 'license', 'licenseFile'], `${name}.`, fail);
        if (!str(p.url) || !/^(https:\/\/|git@)/.test(p.url))
          fail('url', `${name}: "url" must be the package's https:// or git@ URL`, text.indexOf('"packages"'));
        if ((p.exact === undefined) === (p.from === undefined))
          fail(
            'packages',
            `${name}: give exactly one of "exact" (a version, reproducible by itself) or "from" (the lowest version; Package.resolved pins it)`,
          );
        for (const k of ['exact', 'from'])
          if (p[k] !== undefined && !(typeof p[k] === 'string' && SEMVER.test(p[k])))
            fail(k, `${name}: "${k}" must be a version x.y.z, not ${JSON.stringify(p[k])}`);
        if (!Array.isArray(p.products) || !p.products.length || !p.products.every(str))
          fail('packages', `${name}: "products" lists the package's products the module imports, e.g. ["RevenueCat"]`);
        const identity = packageIdentity(p.url ?? '');
        const texts = license(p, 'packages', name);
        out.apple.packages.push({
          url: p.url,
          exact: p.exact,
          from: p.from,
          products: p.products ?? [],
          identity,
          name: identity,
          version: p.exact ?? p.from,
          license: p.license,
          licenseText: texts,
        });
      }
      for (const [i, b] of list(a.binaryTargets, 'binaryTargets', 'apple.binaryTargets').entries()) {
        const name = `apple.binaryTargets[${i}]`;
        if (!isObject(b)) {
          fail('binaryTargets', `${name} must be an object`);
          continue;
        }
        unknownKeys(b, ['name', 'path', 'url', 'checksum', 'version', 'license', 'licenseFile'], `${name}.`, fail);
        if (!(typeof b.name === 'string' && IDENT.test(b.name)))
          fail(
            'binaryTargets',
            `${name}: "name" is the module the xcframework provides (an identifier, e.g. "CoreClient")`,
          );
        let path: string | null = null;
        if ((b.path === undefined) === (b.url === undefined))
          fail('binaryTargets', `${name}: give "path" (a local .xcframework) or "url" with "checksum" (a .zip of it)`);
        else if (b.path !== undefined) {
          if (noRegistry('binaryTargets', name))
            path = localPath(b.path, 'binaryTargets', `${name}: "path"`, { kind: 'dir', ext: '.xcframework' });
        } else {
          if (!(typeof b.url === 'string' && /^https:\/\/.+\.zip$/.test(b.url)))
            fail('binaryTargets', `${name}: "url" must be an https:// URL of a .zip`);
          if (!(typeof b.checksum === 'string' && /^[0-9a-f]{64}$/.test(b.checksum)))
            fail(
              'binaryTargets',
              `${name}: a remote binary target needs its "checksum" (swift package compute-checksum <zip>)`,
            );
        }
        const texts = license(b, 'binaryTargets', name);
        out.apple.binaryTargets.push({
          name: b.name,
          path,
          url: b.url,
          checksum: b.checksum,
          version: b.version ?? null,
          license: b.license,
          licenseText: texts,
        });
      }
      for (const [i, f] of list(a.frameworks, 'frameworks', 'apple.frameworks').entries()) {
        if (!(typeof f === 'string' && IDENT.test(f)))
          fail('frameworks', `apple.frameworks[${i}] must be a system framework name, e.g. "AVFoundation"`);
        else out.apple.frameworks.push(f);
      }
    }
  }

  // ---------------------------------------------------------------- android
  current = 'android';
  if (raw.android !== undefined) {
    const a = raw.android;
    if (!isObject(a)) fail('android', 'android must be an object with maven, jniLibs and sources');
    else {
      unknownKeys(a, ['maven', 'jniLibs', 'sources'], 'android.', fail);
      for (const [i, m] of list(a.maven, 'maven', 'android.maven').entries()) {
        const name = `android.maven[${i}]`;
        if (!isObject(m)) {
          fail('maven', `${name} must be an object { "coordinate": "group:artifact:version", "license" }`);
          continue;
        }
        unknownKeys(m, ['coordinate', 'license', 'licenseFile'], `${name}.`, fail);
        const parts = (typeof m.coordinate === 'string' && MAVEN.exec(m.coordinate)?.slice(1)) || [];
        if (!parts.length)
          fail(
            'coordinate',
            `${name}: "coordinate" is group:artifact:version, with an optional :classifier and @type (net.java.dev.jna:jna:5.17.0@aar)`,
            text.indexOf('"maven"'),
          );
        else if (!MAVEN_VERSION.test(parts[2] ?? '') || /latest|\+/i.test(parts[2] ?? ''))
          fail(
            'coordinate',
            `${name}: ${m.coordinate} is not an exact version. Instead: pin one version (com.example:sdk:1.2.3); ranges, "+" and latest.* change the build without a change to the app`,
            text.indexOf('"maven"'),
          );
        const texts = license(m, 'maven', name);
        // One library per group:artifact[:classifier]; the @type picks its file (an AAR, a JAR).
        const [group = '', artifact = '', version = '', classifier, type] = parts;
        out.android.maven.push({
          coordinate: m.coordinate,
          group,
          artifact,
          classifier: classifier ?? null,
          type: type ?? null,
          key: [group, artifact, classifier].filter(Boolean).join(':'),
          name: artifact,
          version,
          license: m.license,
          licenseText: texts,
        });
      }
      if (a.jniLibs !== undefined) {
        const j = a.jniLibs;
        if (!isObject(j))
          fail(
            'jniLibs',
            'android.jniLibs must be an object { "name", "path", "license" }: path is a folder of <abi>/lib*.so',
          );
        else {
          unknownKeys(j, ['name', 'path', 'version', 'license', 'licenseFile'], 'android.jniLibs.', fail);
          if (!str(j.name))
            fail('jniLibs', 'android.jniLibs: "name" names the native libraries (their THIRD_PARTY_NOTICES entry)');
          const path = noRegistry('jniLibs', 'android.jniLibs')
            ? localPath(j.path, 'jniLibs', 'android.jniLibs: "path"', { kind: 'dir' })
            : null;
          const texts = license(j, 'jniLibs', 'android.jniLibs');
          out.android.jniLibs = {
            name: j.name,
            path,
            version: j.version ?? null,
            license: j.license,
            licenseText: texts,
          };
        }
      }
      for (const [i, s] of list(a.sources, 'sources', 'android.sources').entries()) {
        const p = localPath(s, 'sources', `android.sources[${i}]`, { kind: 'dir' });
        if (p) out.android.sources.push(p);
      }
    }
  }

  // ---------------------------------------------------------------- windows
  current = 'windows';
  if (raw.windows !== undefined) {
    const w = raw.windows;
    if (!isObject(w)) fail('windows', 'windows must be an object with crates');
    else {
      unknownKeys(w, ['crates'], 'windows.', fail);
      const crates = w.crates ?? {};
      if (!isObject(crates))
        fail('crates', 'windows.crates maps a crate name to { "version" | "path", "features"?, "license" }');
      else
        for (const [crate, c] of Object.entries(crates)) {
          const name = `windows.crates.${crate}`;
          if (!CRATE.test(crate)) fail(crate, `${name}: not a crate name`);
          if (!isObject(c)) {
            fail(crate, `${name} must be an object { "version" | "path", "features"?, "license" }`);
            continue;
          }
          unknownKeys(
            c,
            ['version', 'path', 'features', 'defaultFeatures', 'license', 'licenseFile'],
            `${name}.`,
            fail,
          );
          let path: string | null = null;
          if ((c.version === undefined) === (c.path === undefined))
            fail(crate, `${name}: give "version" (an exact x.y.z from crates.io) or "path" (a crate in the app)`);
          else if (c.version !== undefined) {
            if (!(typeof c.version === 'string' && SEMVER.test(c.version)))
              fail(
                crate,
                `${name}: "version" must be an exact x.y.z, not ${JSON.stringify(c.version)}; the build pins it (=x.y.z)`,
              );
          } else if (noRegistry(crate, name)) path = localPath(c.path, crate, `${name}: "path"`, { kind: 'dir' });
          if (c.features !== undefined && !(Array.isArray(c.features) && c.features.every(str)))
            fail(crate, `${name}: "features" is a list of feature names`);
          if (c.defaultFeatures !== undefined && typeof c.defaultFeatures !== 'boolean')
            fail(crate, `${name}: "defaultFeatures" is true or false`);
          const texts = license(c, crate, name);
          out.windows.crates.push({
            name: crate,
            version: c.version ?? null,
            path,
            features: c.features ?? [],
            defaultFeatures: c.defaultFeatures,
            license: c.license,
            licenseText: texts,
          });
        }
    }
  }
  if (findings.length) throw new NativeDepsError(findings);
  // Where each library is declared, for the findings of later checks (bake package).
  const at = (needle: string): NativeDepLocation => ({ file: rel, line: lineOf(needle) });
  for (const p of out.apple.packages) p.at = at(p.url);
  for (const b of out.apple.binaryTargets) b.at = at(b.name);
  for (const m of out.android.maven) m.at = at(m.coordinate);
  if (out.android.jniLibs) out.android.jniLibs.at = at('jniLibs');
  for (const c of out.windows.crates) c.at = at(c.name);
  return out;
}
