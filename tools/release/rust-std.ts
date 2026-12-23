// The notice of the Rust standard library, which every Rust binary links: the compiler's own
// COPYRIGHT-library.html. third-party.ts uses it for BakeNative's builds, formatjs-notices.ts for the
// FormatJS libraries, which another Rust version builds.
//
// That file does not name every crate inside the library: the ones it uses for backtraces are missing
// (addr2line, object, miniz_oxide, adler2), and memchr has another version there. rust-src, a component of the
// same toolchain, has their sources with their license files, so those crates get an entry each.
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

/**
 * The crates.io crates the library is built from that `notice` (the text of COPYRIGHT-library.html) does not name
 * in their version. `library`: the folder library/ of rust-src, with its Cargo.lock and vendor/.
 */
export function unnamedStdCrates(library: string, notice: string, where: string[]): NoticeComponent[] {
  const packages = lockPackages(read(join(library, 'Cargo.lock')));
  const vendored = new Set(readdirSync(join(library, 'vendor')));
  const out: NoticeComponent[] = [];
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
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
  /** false: a missing rust-src is a note (a check on a machine that writes no notices), not an error. */
  strict?: boolean;
  notes?: string[];
}

/** The entries of the Rust standard library: Rust's own notice, and each crate in it that the notice leaves out. */
export function rustStd(where: string[], { rustc = ['rustc'], strict = true, notes }: StdOptions = {}) {
  const ask = (...args: string[]) => run(rustc[0], [...rustc.slice(1), ...args]).trim();
  const sysroot = ask('--print', 'sysroot');
  const html = join(sysroot, 'share/doc/rust/COPYRIGHT-library.html');
  const std = stdNotice(ask('--version').replace(/^rustc /, ''), existsSync(html) ? read(html) : '', where);
  const library = join(sysroot, 'lib/rustlib/src/rust/library');
  if (existsSync(join(library, 'vendor'))) return [std, ...unnamedStdCrates(library, std.texts[0]?.text ?? '', where)];
  const why =
    'the crates inside the Rust standard library cannot be listed: this toolchain has no rust-src (rustup component add rust-src)';
  if (strict) throw new Error(why);
  notes?.push(why);
  return [std];
}
