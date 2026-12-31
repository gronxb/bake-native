// The notices of one FormatJS SDK (formatjs-build.sh): every component inside its libraries, in the version that
// was built. An app with the library takes them into its own notices (packages/cli/src/build-native.ts).
//
//   node tools/release/formatjs-notices.ts <android|apple|windows> <work> <formatjs checkout> <sdk> <rust version>
//
// Upstream's THIRD_PARTY_NOTICES.html is written by hand: it names other versions than the ones that are built and
// leaves out crates of the Rust standard library, the NDK's libc++ and the language data. So the list comes from
// the build: <work> has deps.txt (Bazel's dependencies of the SDK, without the tools of the build), all-deps.txt
// (with them), members-<target>.txt (the files in each library) and, for Android, libcxx.txt (those of the NDK's
// libc++). A file in a library that no component accounts for stops the release.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  licenseFiles,
  mergeComponents,
  NOTICES_JSON,
  REQUIRED,
  writeOutputNotices,
  type NoticeComponent,
} from '../../packages/cli/src/notices.ts';
import { lockChecksums } from './crates.ts';
import { canonical, chosenLicenses, componentProblems, read } from './licenses.ts';
import { rustStd } from './rust-std.ts';

export type Platform = 'android' | 'apple' | 'windows';
const WHERE = ['lib/'];

/** The crates.io crates in Bazel's labels (`@@rules_rs++crate+crates__serde-1.0.229//:serde`): `name@version`. */
export function crateLabels(labels: string): Set<string> {
  const found = [...labels.matchAll(/\+crates__([\w-]+?)-(\d+\.\d+\.\d+[^/\s]*)\/\//g)];
  return new Set(found.map(([, name, version]) => `${name}@${version}`));
}

export interface Members {
  /** Library names of crates that Bazel built. */
  crates: Set<string>;
  /** Library names of crates of the Rust standard library. */
  std: Set<string>;
  /** Files of the NDK's libc++. */
  libcxx: boolean;
}

/**
 * What the files of a static library belong to. rustc names an object after its crate, with the crate's hash: 16
 * hexadecimal digits for the standard library, a decimal number for a crate that Bazel built. `libcxx`: the files
 * of the NDK's libc++. Throws for a file that is none of these.
 */
export function classify(members: string[], libcxx: ReadonlySet<string> = new Set()): Members {
  const out: Members = { crates: new Set(), std: new Set(), libcxx: false };
  const unknown: string[] = [];
  for (const member of members) {
    const [, name, hash] = member.match(/(?:^|\.)(\w+)-([0-9a-f]+)\.\1\.[0-9a-f]+-cgu\.\d+(?:\.rcgu\.o)+$/) ?? [];
    if (name) out[/^[0-9a-f]{16}$/.test(hash!) ? 'std' : 'crates'].add(name);
    // The library's own crate, and rustc's allocator functions.
    else if (
      /^formatjs_intl_hermes_uncompiled(\.formatjs_intl_hermes_uncompiled)?\.\w+(-cgu\.\d+)?\.rcgu\.o$/.test(member)
    )
      out.crates.add('formatjs_intl_hermes');
    // LLVM's compiler-rt inside Rust's compiler_builtins.
    else if (/^[0-9a-f]{16}-\w+\.o$/.test(member)) out.std.add('compiler_builtins');
    else if (libcxx.has(member)) out.libcxx = true;
    // Windows: the import record of a system DLL has no code of its own.
    else if (!/^[\w-]+\.dll$/i.test(member)) unknown.push(member);
  }
  if (unknown.length) throw new Error(`Files in the library that no component accounts for: ${unknown.join(', ')}`);
  return out;
}

/** The packages of the lock that are FormatJS's own: they have no source. */
const ownPackages = (lock: string) =>
  lock
    .split('[[package]]')
    .slice(1)
    .filter((block) => !/^source = /m.test(block))
    .map((block) => block.match(/^name = "([^"]+)"/m)![1]!);

const libName = (name: string) => name.replaceAll('-', '_');

/** One crate from its unpacked archive. */
export function crateComponent(dir: string, name: string, version: string): NoticeComponent & { lib: string } {
  const manifest = read(join(dir, 'Cargo.toml'));
  const field = (key: string) => manifest.match(new RegExp(`^${key} = "([^"]+)"$`, 'm'))?.[1];
  const license = field('license') ?? null;
  let texts = licenseFiles(dir, [field('license-file') ?? '']);
  if (!texts.length && license) texts = chosenLicenses(license).map(canonical);
  const source = license && chosenLicenses(license).includes('MPL-2.0');
  return {
    name,
    version,
    license,
    url: `https://crates.io/crates/${name}/${version}`,
    // The archive has the checksum of the lock file, so it is the source that was built.
    ...(source
      ? {
          source: `The source of this version, unchanged, is at https://static.crates.io/crates/${name}/${name}-${version}.crate`,
        }
      : {}),
    where: WHERE,
    texts,
    lib: manifest.match(/^\[lib\]\n(?:(?!\[).*\n)*?name = "([^"]+)"/m)?.[1] ?? libName(name),
  };
}

/** The LLVM project's license: the first one in the notices of the NDK that has the libc++. */
export function llvmLicense(notice: string): string {
  const title = 'The LLVM Project is under the Apache License v2.0 with LLVM Exceptions:';
  const [, first] = notice.replace(/\r\n/g, '\n').split(title);
  if (!first?.includes('---- LLVM Exceptions to the Apache 2.0 License ----'))
    throw new Error("The NDK's NOTICE does not have the license of the LLVM project");
  return title + first.replace(/\n=+\n\s*$/, '\n');
}

export interface Library {
  platform: Platform;
  /** deps.txt. */
  deps: string;
  /** Target -> the files of its library. */
  members: Record<string, string[]>;
  /** FormatJS's Cargo.lock. */
  lock: string;
  /** The unpacked archive of a crates.io crate. */
  unpack(name: string, version: string, checksum: string): Promise<string>;
  /** The Rust standard library's entries. */
  std: NoticeComponent[];
  /** FormatJS itself and the language data. */
  own: NoticeComponent[];
  libcxx?: { ndk: string; notice: string; members: string[] };
}

/** Everything inside the libraries of one SDK. Throws with every problem. */
export async function libraryComponents(library: Library): Promise<NoticeComponent[]> {
  const { platform, lock, std, own, libcxx } = library;
  const problems: string[] = [];
  const checksums = lockChecksums(lock);
  const ids = [...crateLabels(library.deps)].sort();
  if (!ids.length) problems.push('Bazel names no crate');
  const crates: (NoticeComponent & { lib: string })[] = [];
  // Eight downloads at a time.
  for (let i = 0; i < ids.length; i += 8) {
    crates.push(
      ...(await Promise.all(
        ids.slice(i, i + 8).map(async (id) => {
          const [name, version] = id.split('@') as [string, string];
          const checksum = checksums.get(id);
          if (!checksum) throw new Error(`${id} is not a crates.io crate of FormatJS's Cargo.lock`);
          return crateComponent(await library.unpack(name, version, checksum), name, version);
        }),
      )),
    );
  }
  const built = new Set([...crates.map((c) => c.lib), ...ownPackages(lock).map(libName)]);
  // Rust's own notice names a crate as "📦 gimli-0.32.3"; the others have an entry.
  const notice = std[0]?.texts[0]?.text ?? '';
  const inStd = new Set(
    [...std.map((c) => c.name), ...[...notice.matchAll(/📦 (\S+?)-\d+\.\d+\.\d+/g)].map((m) => m[1]!)].map(libName),
  );
  const targets = Object.entries(library.members);
  if (!targets.length) problems.push('No library');
  let withLibcxx = false;
  for (const [target, members] of targets) {
    try {
      const found = classify(members, new Set(platform === 'android' ? libcxx?.members : []));
      if (!found.crates.has('formatjs_intl_hermes')) problems.push(`${target}: the library has no FormatJS code`);
      for (const name of found.crates)
        if (!built.has(name)) problems.push(`${target}: the crate ${name} is in the library and not in Bazel's list`);
      for (const name of found.std)
        if (!RUST.test(name) && !inStd.has(name))
          problems.push(`${target}: ${name} of the Rust standard library has no notice`);
      withLibcxx ||= found.libcxx;
    } catch (error: any) {
      problems.push(`${target}: ${error.message}`);
    }
  }
  const components = mergeComponents(
    own,
    std,
    crates.map(({ lib: _, ...c }) => c),
    withLibcxx
      ? [
          {
            name: REQUIRED.libcxx,
            version: `(Android NDK ${libcxx!.ndk})`,
            license: 'Apache-2.0 WITH LLVM-exception',
            url: 'https://libcxx.llvm.org',
            where: WHERE,
            texts: [{ title: 'The LLVM project license (NOTICE of the NDK)', text: llvmLicense(libcxx!.notice) }],
          },
        ]
      : [],
  );
  problems.push(...componentProblems(components));
  if (problems.length)
    throw new Error(
      `third-party notices of the FormatJS ${platform} SDK:\n${problems.map((p) => `  ✗ ${p}`).join('\n')}`,
    );
  return components;
}
/** Rust's own crates: its notice covers its whole source tree. */
const RUST =
  /^(alloc|compiler_builtins|core|panic_\w+|proc_macro|profiler_builtins|rustc_std_workspace_\w+|std|std_detect|sysroot|test|unwind|windows_link)$/;

/**
 * FormatJS itself. Its SDK comes with an MIT license, and the Cargo.toml of most of its Rust crates names
 * BSD-3-Clause, without a text. Both are named as written, and a note says that there is no text: we add none of
 * our own. `crates`: the Cargo.toml files of its crates.
 */
export function formatjsComponent(version: string, mit: string, crates: string[]): NoticeComponent {
  const field = (toml: string, key: string) => toml.match(new RegExp(`^${key} = "([^"]+)"$`, 'm'))?.[1];
  const licenseOf = (toml: string) => field(toml, 'license') ?? 'MIT';
  const others = [...new Set(crates.map(licenseOf))].filter((id) => id !== 'MIT').sort();
  return {
    name: REQUIRED.formatjs,
    version,
    license: ['MIT', ...others].join(' AND '),
    url: 'https://github.com/formatjs/formatjs',
    where: WHERE,
    texts: [
      { title: 'LICENSE.md of the FormatJS Hermes SDK', text: mit },
      ...others.map((id) => ({
        title: `Note on ${id}`,
        text: `The Cargo.toml of these Rust crates of FormatJS names ${id}. FormatJS ships no text of that license with them, so none is given here: ${crates
          .filter((toml) => licenseOf(toml) === id)
          .map((toml) => field(toml, 'name'))
          .sort()
          .join(', ')}`,
      })),
    ],
  };
}

/** The language data that a build takes from @bake-native/formatjs-data, and the tables made from it in the library. */
export const cldrComponent = (version: string, text: string): NoticeComponent => ({
  name: REQUIRED.cldr,
  version,
  license: 'Unicode-3.0',
  url: 'https://cldr.unicode.org',
  where: WHERE,
  texts: [{ title: `LICENSE of cldr-core ${version}`, text }],
});

/** The licenses of `components` as one SPDX expression, for a package.json: the choice made where there is one. */
export function packageLicense(components: NoticeComponent[]): string {
  const ids = components
    // Rust's notice covers its whole source tree, with parts for other systems. The library itself has these two.
    .flatMap((c) =>
      c.name === REQUIRED.rustStd ? ['MIT', 'Apache-2.0 WITH LLVM-exception'] : (chosenLicenses(c.license) as string[]),
    );
  return [...new Set(ids)]
    .sort((a, b) => Number(b === 'MIT') - Number(a === 'MIT') || a.localeCompare(b))
    .join(' AND ');
}

/** Downloads `url`, checks its hash and unpacks it into `dir`; returns `dir`. */
async function unpackArchive(
  url: string,
  algorithm: string,
  expected: string,
  encoding: 'hex' | 'base64',
  dir: string,
) {
  if (existsSync(dir)) return dir;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash(algorithm).update(bytes).digest(encoding) !== expected) throw new Error(`${url} has another checksum`);
  const parent = `${dir}.unpacking`;
  mkdirSync(parent, { recursive: true });
  execFileSync('tar', ['-xzf', '-', '--strip-components=1', '-C', parent], { input: bytes });
  renameSync(parent, dir);
  return dir;
}

async function main(platform: Platform, work: string, checkout: string, sdk: string, rust: string) {
  const at = (file: string) => read(join(work, file));
  const lines = (file: string) => at(file).split('\n').filter(Boolean);
  const version = read(join(sdk, 'version.txt')).trim();
  const cldr = JSON.parse(read(join(checkout, 'package.json'))).devDependencies['cldr-core'];
  const integrity = read(join(checkout, 'pnpm-lock.yaml')).match(
    new RegExp(`^  cldr-core@${cldr.replaceAll('.', '\\.')}:\\n    resolution: \\{integrity: sha512-([^}]+)\\}`, 'm'),
  )?.[1];
  if (!integrity) throw new Error(`pnpm-lock.yaml of FormatJS does not have cldr-core ${cldr}`);
  const cldrDir = await unpackArchive(
    `https://registry.npmjs.org/cldr-core/-/cldr-core-${cldr}.tgz`,
    'sha512',
    integrity,
    'base64',
    join(work, 'archives', `cldr-core-${cldr}`),
  );
  const ndk = process.env.ANDROID_NDK_HOME;
  if (platform === 'android' && !ndk) throw new Error('ANDROID_NDK_HOME is not set');
  const crates = readdirSync(join(checkout, 'crates')).map((name) => join(checkout, 'crates', name, 'Cargo.toml'));
  const deps = at('deps.txt');
  const members = Object.fromEntries(
    readdirSync(work).flatMap((file) => {
      const target = file.match(/^members-(.+)\.txt$/)?.[1];
      return target ? [[target, lines(file)]] : [];
    }),
  );
  // Every file that is checked, before the check: the log of a stopped release shows them too.
  for (const [target, files] of Object.entries(members)) {
    console.log(`Checking ${target}: ${files.length} files`);
    for (const file of files) console.log(`  ${target}: ${file}`);
  }
  const components = await libraryComponents({
    platform,
    deps,
    members,
    lock: read(join(checkout, 'Cargo.lock')),
    unpack: (name, v, checksum) =>
      unpackArchive(
        `https://static.crates.io/crates/${name}/${name}-${v}.crate`,
        'sha256',
        checksum,
        'hex',
        join(work, 'archives', `${name}-${v}`),
      ),
    std: rustStd([{ where: WHERE, triples: Object.keys(members) }], { rustc: ['rustup', 'run', rust, 'rustc'] }),
    own: [
      formatjsComponent(version, read(join(sdk, 'LICENSE.md')), crates.filter((f) => existsSync(f)).map(read)),
      cldrComponent(cldr, read(join(cldrDir, 'LICENSE'))),
    ],
    libcxx:
      platform === 'android'
        ? {
            ndk: read(join(ndk!, 'source.properties')).match(/^Pkg\.Revision = (\S+)$/m)![1]!,
            notice: read(
              join(ndk!, 'toolchains/llvm/prebuilt', readdirSync(join(ndk!, 'toolchains/llvm/prebuilt'))[0]!, 'NOTICE'),
            ),
            members: lines('libcxx.txt'),
          }
        : undefined,
  });
  writeOutputNotices(sdk, {
    title: `FormatJS ${version} for ${platform}`,
    generator: 'tools/release/formatjs-notices.ts (https://github.com/gronxb/bake-native)',
    components,
  });
  const compiled = crateLabels(deps);
  const tools = [...crateLabels(at('all-deps.txt'))].filter((id) => !compiled.has(id)).sort();
  console.log(`✓ ${join(sdk, NOTICES_JSON)}: ${components.length} components, ${packageLicense(components)}`);
  for (const c of components) console.log(`  ${c.name} ${c.version ?? ''} [${c.license}]`);
  console.log(`  Not in the library, only used to build it: ${tools.join(', ') || 'none'}`);
}

if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
  const [platform, work, checkout, sdk, rust] = process.argv.slice(2);
  await main(platform as Platform, resolve(work!), resolve(checkout!), resolve(sdk!), rust!);
}
