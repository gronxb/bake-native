// The notice of the Rust standard library, which every Rust binary links: the compiler's own
// COPYRIGHT-library.html. third-party.ts uses it for BakeNative's builds, formatjs-notices.ts for the
// FormatJS libraries, which another Rust version builds.
//
// That file does not name every crate inside the library: the ones it uses for backtraces are missing
// (addr2line, object, miniz_oxide, adler2), and memchr has another version there. Each of those crates gets an entry
// for the files that link it. No list of crates is kept here:
//   which crates: the library files (.rlib) the compiler links for each target, lib/rustlib/<target>/lib;
//   their versions and license files: rust-src, a component of the same toolchain.
// A binary can hold less than that: the linker leaves out code that nothing calls, or merges it into another crate's.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { licenseFiles, type NoticeComponent } from '../../packages/cli/src/notices.ts';
import { stdSource } from './crates.ts';
import { read, run } from './licenses.ts';

/** Readable text of an HTML notice (the Rust standard library's COPYRIGHT-library.html). */
export function htmlToText(html) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return html
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|h\d|li|summary|div|pre|ul|details)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Rust's own notice. `version`: of the compiler that built the binary. `html`: its COPYRIGHT-library.html, empty when it has none. */
function stdNotice(version: string, html: string, where: string[]): NoticeComponent {
  const text = htmlToText(html);
  // Every license the notice names (its in-tree files and the crates the library is built from).
  const licenses = [...new Set([...text.matchAll(/^\s*License: (.+)$/gm)].map((m) => m[1].trim()))];
  const source = stdSource(text);
  return {
    name: 'Rust standard library',
    version,
    license: licenses.length ? licenses.map((l) => (/\s/.test(l) ? `(${l})` : l)).join(' AND ') : 'Apache-2.0 OR MIT',
    url: 'https://github.com/rust-lang/rust',
    ...(source ? { source } : {}),
    where,
    texts: text ? [{ title: 'COPYRIGHT-library.html of the Rust toolchain that built it', text }] : [],
  };
}

/** The packages in a Cargo.lock: name -> its versions, with the names it depends on. */
function lockPackages(lock: string): Map<string, { version: string; deps: string[] }[]> {
  const out = new Map<string, { version: string; deps: string[] }[]>();
  for (const block of lock.split('[[package]]').slice(1)) {
    const field = (key: string) => block.match(new RegExp(`^${key} = "([^"]*)"$`, 'm'))![1]!;
    const deps = block.match(/^dependencies = \[([^\]]*)\]/m)?.[1] ?? '';
    // A dependency is "name", or "name version" where the lock has several versions.
    const list = out.get(field('name')) ?? [];
    list.push({ version: field('version'), deps: [...deps.matchAll(/"([^" ]+)/g)].map((m) => m[1]!) });
    out.set(field('name'), list);
  }
  return out;
}

/** A file or files of ours, and the Rust targets they are built for. */
export interface StdBuild {
  where: string | string[];
  triples: string[];
}

/** The crates of the library files in lib/rustlib/<target>/lib, or null when that target is not installed. */
export function targetCrates(rustlib: string, triple: string): Set<string> | null {
  const dir = join(rustlib, triple, 'lib');
  const files = existsSync(dir) ? readdirSync(dir) : [];
  const crates = new Set(files.flatMap((file) => file.match(/^lib(\w+)-[0-9a-f]+\.rlib$/)?.[1] ?? []));
  return crates.has('std') ? crates : null;
}

/** A crate as rustc names its file. */
export const crateName = (name: string) => name.replaceAll('-', '_');

/**
 * The crates.io crates that std links into `builds` and that `notice` (the text of COPYRIGHT-library.html) does not
 * name in their version. `library`: the folder library/ of rust-src, with its Cargo.lock (for every target Rust has)
 * and vendor/. `linked`: the crates of a target's library files.
 */
export function unnamedStdCrates(
  library: string,
  notice: string,
  builds: StdBuild[],
  linked: (triple: string) => Set<string>,
): NoticeComponent[] {
  const targets = builds.flatMap(({ where, triples }) =>
    triples.map((t) => ({ where: [where].flat(), has: linked(t) })),
  );
  const packages = lockPackages(read(join(library, 'Cargo.lock')));
  const vendored = new Set(readdirSync(join(library, 'vendor')));
  const out: NoticeComponent[] = [];
  const seen = new Set<string>();
  const known = new Set([...packages.keys()].map(crateName));
  const unknown = [...new Set(targets.flatMap(({ has }) => [...has]))].filter((name) => !known.has(name));
  if (unknown.length) throw new Error(`${join(library, 'Cargo.lock')} does not list ${unknown.join(', ')}`);
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const where = [...new Set(targets.filter((t) => t.has.has(crateName(name))).flatMap((t) => t.where))].sort();
    if (!where.length) return;
    for (const { version, deps } of packages.get(name) ?? []) {
      deps.forEach(visit);
      const id = `${name}-${version}`;
      // Rust's own crates are not in vendor/: the notice covers the whole source tree.
      if (!vendored.has(id) || notice.includes(`📦 ${id}\n`)) continue;
      const dir = join(library, 'vendor', id);
      out.push({
        name,
        version,
        license: read(join(dir, 'Cargo.toml')).match(/^license = "([^"]+)"$/m)?.[1] ?? null,
        url: `https://crates.io/crates/${name}/${version}`,
        where,
        texts: licenseFiles(dir),
      });
    }
  };
  if (!packages.has('std')) throw new Error(`${join(library, 'Cargo.lock')} does not list std`);
  visit('std');
  return out;
}

export interface StdOptions {
  /** The compiler that built the binary. */
  rustc?: string[];
  /** false: a missing rust-src or target is a note (a check on a machine that writes no notices), not an error. */
  strict?: boolean;
  notes?: string[];
}

/** The entries of the Rust standard library: Rust's own notice, and each crate linked from it that the notice leaves out. */
export function rustStd(builds: StdBuild[], { rustc = ['rustc'], strict = true, notes }: StdOptions = {}) {
  const ask = (...args: string[]) => run(rustc[0], [...rustc.slice(1), ...args]).trim();
  const sysroot = ask('--print', 'sysroot');
  const where = [...new Set(builds.flatMap((b) => b.where))].sort();
  const html = join(sysroot, 'share/doc/rust/COPYRIGHT-library.html');
  const std = stdNotice(ask('--version').replace(/^rustc /, ''), existsSync(html) ? read(html) : '', where);
  const rustlib = join(sysroot, 'lib/rustlib');
  const library = join(rustlib, 'src/rust/library');
  const absent = [...new Set(builds.flatMap((b) => b.triples))].filter((t) => !targetCrates(rustlib, t));
  const missing = [
    ...(existsSync(join(library, 'vendor')) ? [] : ['rust-src (rustup component add rust-src)']),
    ...(absent.length ? [`${absent.join(', ')} (rustup target add ${absent.join(' ')})`] : []),
  ];
  if (!missing.length)
    return [std, ...unnamedStdCrates(library, std.texts[0]?.text ?? '', builds, (t) => targetCrates(rustlib, t)!)];
  const why = `the crates inside the Rust standard library cannot be listed: this toolchain has no ${missing.join(' and no ')}`;
  if (strict) throw new Error(why);
  notes?.push(why);
  return [std];
}
