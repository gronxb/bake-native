// The Rust crates a build links, with their license texts (third-party.ts): `cargo tree` for the build's
// package, features and target, and `cargo metadata` for where each crate comes from.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { licenseFiles, type NoticeComponent } from '../../packages/cli/src/notices.ts';
import { canonical, chosenLicenses, LICENSES, read, repo, run, SCOPED } from './licenses.ts';

const metadataCache = new Map<string, Map<string, any>>();
const lockCache = new Map<string, Map<string, string>>();
/** A build's Cargo.toml: repository-relative, or absolute (an app's own host). */
const manifestPath = (manifest) => (isAbsolute(manifest) ? manifest : join(repo, manifest));
function cargoMetadata(manifest: string): Map<string, any> {
  if (!metadataCache.has(manifest)) {
    const out = run(
      'cargo',
      ['metadata', '--locked', '--format-version', '1', '--manifest-path', manifestPath(manifest)],
      { cwd: dirname(manifestPath(manifest)) },
    );
    const meta = JSON.parse(out);
    metadataCache.set(manifest, new Map(meta.packages.map((p) => [`${p.name}@${p.version}`, p])));
    lockCache.set(manifest, lockChecksums(read(join(meta.workspace_root, 'Cargo.lock'))));
  }
  return metadataCache.get(manifest);
}

/** The packages one build links: `cargo tree` with the build's package, features and target. */
function cargoTree({ manifest, pkg, features }, triple) {
  const args = [
    'tree',
    '--locked',
    '--manifest-path',
    manifestPath(manifest),
    '-p',
    pkg,
    '-e',
    'normal',
    '--target',
    triple,
    '--prefix',
    'none',
    '--format',
    '{p}',
  ];
  if (features.length) args.push('--features', features.join(','));
  const ids = new Set<string>();
  for (const line of run('cargo', args, { cwd: dirname(manifestPath(manifest)) }).split('\n')) {
    const m = line.trim().match(/^(\S+) v(\S+)/);
    if (m) ids.add(`${m[1]}@${m[2]}`);
  }
  return ids;
}

/**
 * This package's own code: a path crate inside this repository, not under a vendor/ directory. A
 * crate from a registry or git never is (on Windows the cargo home can be on another drive, where
 * relative() returns an absolute path).
 */
export const firstParty = (p, roots = [repo]) => {
  if (p.source != null) return false;
  return roots.some((root) => {
    const path = relative(root, p.manifest_path);
    return !isAbsolute(path) && !path.startsWith('..') && !path.split(sep).includes('vendor');
  });
};

const CRATES_IO = 'registry+https://github.com/rust-lang/crates.io-index';

/** The crates.io checksums in a Cargo.lock: `name@version` -> SHA-256 of the crate's archive. */
export function lockChecksums(lock: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const block of lock.split('[[package]]')) {
    const field = (key: string) => block.match(new RegExp(`^${key} = "([^"]*)"$`, 'm'))?.[1];
    if (field('source') === CRATES_IO && field('checksum'))
      out.set(`${field('name')}@${field('version')}`, field('checksum'));
  }
  return out;
}

/**
 * Where the source of a crate is, when it is proven to be the one that was built: it comes from crates.io (not from
 * git, a [patch] or a vendored copy), and the archive cargo unpacked has the checksum of Cargo.lock.
 */
export function crateSource(
  p: { name: string; version: string; source: string | null; manifest_path: string },
  checksums: Map<string, string>,
): { source: string } | { why: string } {
  const id = `${p.name}@${p.version}`;
  if (p.source !== CRATES_IO)
    return {
      why: `it does not come from crates.io (${p.source ?? 'a path or a [patch]'}), so it may be changed: publish the changed source and say where`,
    };
  const expected = checksums.get(id);
  if (!expected) return { why: 'Cargo.lock has no checksum for it' };
  const dir = dirname(p.manifest_path);
  const archive = join(dirname(dirname(dirname(dir))), 'cache', basename(dirname(dir)), `${basename(dir)}.crate`);
  if (!existsSync(archive))
    return { why: `its archive ${basename(archive)} is not in cargo's cache, so nothing proves it unchanged` };
  if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== expected)
    return { why: `its archive ${basename(archive)} does not have the checksum in Cargo.lock` };
  return {
    source: `The source of this version, unchanged, is at https://static.crates.io/crates/${p.name}/${p.name}-${p.version}.crate`,
  };
}

const unproven = new Map<string, string>();
/** Why a crate's notice has no `source`. */
export const sourceMissing = (c: { name: string; version: string | null }) => unproven.get(`${c.name}@${c.version}`);

/** Third-party data inside one of our own crates: a table made from it is in every build that links the crate. */
export function crateData(crate: string, where: string[]): NoticeComponent[] {
  if (crate !== 'bake-text') return [];
  return [
    {
      name: 'Unicode Character Database: grapheme marks (in bake-text)',
      // The one of tools/codegen/letter-marks.ts, written here: this file is part of the digest of the notices.
      version: '17.0.0',
      license: 'Unicode-3.0',
      url: 'https://www.unicode.org/copyright.html',
      where,
      texts: [canonical('Unicode-3.0')],
    },
  ];
}

/**
 * The third-party crates `builds` link (first-party: inside one of `roots`, not under vendor/), and the third-party data
 * in our own ones.
 */
export function crateComponents(builds: any[], roots = [repo]): NoticeComponent[] {
  const crates = new Map<string, { p: any; manifest: string; where: Set<string> }>();
  const own = new Map<string, Set<string>>();
  for (const build of builds) {
    const meta = cargoMetadata(build.manifest);
    for (const triple of build.triples) {
      for (const id of cargoTree(build, triple)) {
        const p = meta.get(id);
        if (!p) throw new Error(`cargo tree lists ${id}, cargo metadata does not (${build.manifest})`);
        if (firstParty(p, roots)) {
          (own.get(p.name) ?? own.set(p.name, new Set()).get(p.name)).add(build.where);
          continue;
        }
        const c = crates.get(id) ?? crates.set(id, { p, manifest: build.manifest, where: new Set() }).get(id);
        c.where.add(build.where);
      }
    }
  }
  const data = [...own].flatMap(([name, where]) => crateData(name, [...where].sort()));
  const linked = [...crates.values()].map(({ p, manifest, where }) => {
    const dir = dirname(p.manifest_path);
    const vendored =
      p.source == null
        ? ` (vendored: ${relative(repo, dir).split(sep).join('/')}, with this repository's patches)`
        : '';
    let texts = licenseFiles(dir, [p.license_file]);
    // A crate published without its license files (a proc-macro split out of its repository, such
    // as jni-sys-macros): the files of the crate of the same repository, version and license that
    // has them.
    if (!texts.length && p.repository) {
      for (const meta of new Set<any>(builds.map((b) => cargoMetadata(b.manifest)))) {
        const sibling = [...meta.values()].find(
          (q) =>
            q !== p &&
            q.repository === p.repository &&
            q.version === p.version &&
            q.license === p.license &&
            licenseFiles(dirname(q.manifest_path), [q.license_file]).length,
        );
        if (!sibling) continue;
        texts = licenseFiles(dirname(sibling.manifest_path), [sibling.license_file]).map((t) => ({
          ...t,
          title: `${t.title} of ${sibling.name} ${sibling.version} (${p.name} is published from the same repository without license files)`,
        }));
        break;
      }
    }
    // Crates published on crates.io without a bundled LICENSE file (e.g. lyon, stacksafe, taffy):
    // reproduce the canonical SPDX license text for the chosen allowed license(s).
    if (!texts.length && p.license) {
      for (const id of chosenLicenses(p.license, SCOPED[p.name]?.license)) {
        if (existsSync(join(repo, 'packages/cli/licenses', `${id}.txt`)) || existsSync(join(LICENSES, `${id}.txt`))) {
          texts.push(canonical(id));
        }
      }
    }
    const mpl = p.license && chosenLicenses(p.license).includes('MPL-2.0');
    const origin: { source?: string; why?: string } = mpl ? crateSource(p, lockCache.get(manifest)) : {};
    if (origin.why) unproven.set(`${p.name}@${p.version}`, origin.why);
    return {
      name: p.name,
      version: p.version,
      license: p.license ?? (p.license_file ? `LicenseRef-file:${p.license_file}` : null),
      url:
        (p.source?.startsWith('registry+')
          ? `https://crates.io/crates/${p.name}/${p.version}`
          : (p.repository ?? p.homepage ?? '')) + vendored,
      ...(origin.source ? { source: origin.source } : {}),
      where: [...where].sort(),
      texts,
    };
  });
  return [...linked, ...data];
}

/**
 * The same for the Rust standard library, from the text of its own notice. Its one MPL-2.0 crate is linked for Intel
 * SGX only (library/std/Cargo.toml), which no build of ours targets. Another one needs a look: no sentence, so the check fails.
 */
export function stdSource(notice: string): string | undefined {
  const mpl = notice
    .split('📦 ')
    .slice(1)
    .filter((block) => /^\s*License: .*MPL-2\.0/m.test(block))
    .map((block) => block.match(/^\S+/)?.[0]);
  const [, version] = mpl.length === 1 ? (mpl[0]?.match(/^fortanix-sgx-abi-([\d.]+)$/) ?? []) : [];
  return version
    ? `MPL-2.0 is the license of fortanix-sgx-abi ${version} alone, which Rust links for Intel SGX only: it is not in this build. Its source is at https://static.crates.io/crates/fortanix-sgx-abi/fortanix-sgx-abi-${version}.crate`
    : undefined;
}
