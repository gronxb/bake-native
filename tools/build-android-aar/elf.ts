#!/usr/bin/env node
// The runtime AAR's libbakenative.so exports only JNI_OnLoad and needs only system libraries: no
// Hermes, JSI, C++ runtime or Rust symbol is visible to the app or to another library in the
// process (React Native's Hermes and libc++_shared.so live next to it without a clash).
//
//   node tools/build-android-aar/elf.ts <libbakenative.so>...   checks the given libraries
//   node tools/build-android-aar/elf.ts --built              checks build/android-runtime/<abi>/libbakenative.so
//                                                             (pnpm check; none built: says so)
//
// Reads with the NDK's llvm-readelf (ANDROID_NDK_ROOT, or the SDK's ndk/28.2.13676358).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANDROID_NATIVE_API, androidAbi } from '../../packages/codegen/src/link/android-abis.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const BUILT = join(root, 'build/android-runtime');

/** The only symbols libbakenative.so may define in its dynamic symbol table. */
export const ALLOWED_EXPORTS = ['JNI_OnLoad'];
/** The only libraries it may need: the platform's, present on every device. */
export const ALLOWED_NEEDED = ['libandroid.so', 'libc.so', 'libdl.so', 'liblog.so', 'libm.so'];

/** Defined global / weak symbols of `llvm-readelf --dyn-syms --wide` output. */
export function definedSymbols(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    // Num: Value Size Type Bind Vis Ndx Name
    const m = line.match(/^\s*\d+:\s+[0-9a-f]+\s+\d+\s+(\w+)\s+(\w+)\s+(\w+)\s+(\S+)\s+(\S+)/);
    if (!m) continue;
    const [, , bind, , ndx, name] = m;
    if (ndx === 'UND' || (bind !== 'GLOBAL' && bind !== 'WEAK')) continue;
    out.push(name.replace(/@.*$/, ''));
  }
  return out;
}

/** `NEEDED` entries of `llvm-readelf --dynamic-table` output. */
export function neededLibraries(text) {
  return [...text.matchAll(/\(NEEDED\)\s+Shared library:\s+\[([^\]]+)\]/g)].map((m) => m[1]);
}

/** Class, machine and Android API level of `llvm-readelf --file-header --notes` output. */
export function identity(text) {
  const note = text.match(/NT_ANDROID_TYPE_IDENT[\s\S]*?description data: (\w\w) (\w\w) (\w\w) (\w\w)/);
  return {
    class: text.match(/^\s*Class:\s+(\S+)/m)?.[1],
    machine: text.match(/^\s*Machine:\s+(.+?)\s*$/m)?.[1],
    // NT_ANDROID_TYPE_IDENT starts with the API level, a little-endian 32-bit number.
    api: note ? parseInt(note.slice(1, 5).reverse().join(''), 16) : undefined,
  };
}

/** Problems with the CPU or the API level of a library built for `abi`. */
export function identityProblems(text, abi) {
  const { elf } = androidAbi(abi);
  const found = identity(text);
  const errors = [];
  if (found.class !== elf.class || found.machine !== elf.machine)
    errors.push(`is ${found.class} ${found.machine}, but ${abi} needs ${elf.class} ${elf.machine}`);
  if (found.api !== ANDROID_NATIVE_API) errors.push(`is linked for API ${found.api}, not ${ANDROID_NATIVE_API}`);
  return errors;
}

/** Problems with one library's dynamic symbols and dependencies (empty: it passes). */
export function problems({ dynSyms, dynamic }) {
  const errors = [];
  const extra = definedSymbols(dynSyms).filter((s) => !ALLOWED_EXPORTS.includes(s));
  if (extra.length)
    errors.push(
      `exports ${extra.length} symbol(s) beyond ${ALLOWED_EXPORTS.join(', ')}: ${extra.slice(0, 12).join(', ')}${extra.length > 12 ? ', ...' : ''}`,
    );
  const exported = definedSymbols(dynSyms);
  for (const s of ALLOWED_EXPORTS) if (!exported.includes(s)) errors.push(`does not export ${s}`);
  const needed = neededLibraries(dynamic).filter((l) => !ALLOWED_NEEDED.includes(l));
  if (needed.length) errors.push(`needs non-system libraries: ${needed.join(', ')}`);
  return errors;
}

/** The NDK's llvm-readelf. */
export function readelfPath() {
  const sdk =
    process.env.ANDROID_SDK_ROOT ??
    process.env.ANDROID_HOME ??
    (process.platform === 'win32'
      ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'Android/Sdk')
      : process.platform === 'darwin'
        ? join(homedir(), 'Library/Android/sdk')
        : join(homedir(), 'Android/Sdk'));
  const ndk = process.env.ANDROID_NDK_ROOT ?? process.env.ANDROID_NDK_HOME ?? join(sdk, 'ndk/28.2.13676358');
  const prebuilt = join(ndk, 'toolchains/llvm/prebuilt');
  if (!existsSync(prebuilt)) return null;
  for (const host of readdirSync(prebuilt)) {
    const exe = join(prebuilt, host, 'bin', process.platform === 'win32' ? 'llvm-readelf.exe' : 'llvm-readelf');
    if (existsSync(exe)) return exe;
  }
  return null;
}

/** Checks one library built for `abi`; returns its problems. */
export function checkLibrary(so, readelf = readelfPath(), abi = basename(dirname(so))) {
  if (!readelf) throw new Error('llvm-readelf not found: set ANDROID_NDK_ROOT (NDK 28.2.13676358)');
  const dynSyms = execFileSync(readelf, ['--dyn-syms', '--wide', so], { encoding: 'utf8' });
  const dynamic = execFileSync(readelf, ['--dynamic-table', so], { encoding: 'utf8' });
  const header = execFileSync(readelf, ['--file-header', '--notes', so], { encoding: 'utf8' });
  return [...identityProblems(header, abi), ...problems({ dynSyms, dynamic })];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let libs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (process.argv.includes('--built')) {
    libs = existsSync(BUILT)
      ? readdirSync(BUILT)
          .map((abi) => join(BUILT, abi, 'libbakenative.so'))
          .filter((p) => existsSync(p))
      : [];
    if (!libs.length) {
      console.log('no runtime AAR library built (node tools/build-android-aar/build.ts): nothing to check');
      process.exit(0);
    }
  }
  let failed = false;
  for (const so of libs) {
    const errors = checkLibrary(so);
    if (errors.length) {
      failed = true;
      for (const e of errors) console.error(`${so}: ${e}`);
    } else {
      console.log(`${so}: exports ${ALLOWED_EXPORTS.join(', ')} only, needs system libraries only`);
    }
  }
  process.exit(failed ? 1 : 0);
}
