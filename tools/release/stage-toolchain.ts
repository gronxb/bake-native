#!/usr/bin/env node
// Puts a host's tools into its npm package (packages/toolchain-<key>/bin) and checks them:
//   node tools/release/stage-toolchain.ts <key> <dir>      copy <dir>'s files, then verify <key>
//   node tools/release/stage-toolchain.ts --verify [key...] verify staged packages (default: all)
// <key> is <platform>-<arch> as in packages/core/compat.json "toolchain"; <dir> holds the
// host's hermesc (tools/build-hermes/hermesc.ts) and Rust tools and libraries
// (tools/release/build-toolchain.ts) and, for a key with "apple", the prebuilt Apple runtime
// (tools/release/build-apple-runtime.ts): flat, or as bin/ and apple/ (a staged package's
// folders, as the release workflow passes them between jobs). Every package: bin/ holds exactly the table's tools and
// libraries; each binary's format and CPU match the key (Mach-O / ELF / PE header); the package
// version equals @bake-native/core's; THIRD_PARTY_NOTICES.txt was made from this table, the Cargo
// lock files and tools/release/third-party.ts (its inputs digest). Staging copies the notices from
// <dir> (a staged package's artifact) or writes them (tools/release/third-party.ts: on the job that
// built the binaries, which has the crate sources, vendor/hermes and the compiler). Windows: hermesc.exe and bake-css-lint.exe link the C runtime
// statically, and every VC++ runtime DLL (or hermesvm.dll) a binary imports is in bin/ (app-local).
// apple/ holds exactly the table's files: runtime.json names this version table and the
// archive's SHA-256, and BakeNative.xcframework.zip has every slice's framework as an arm64 Mach-O
// library of this version (read from the zip: checked on any host).
// The host's own package also runs: `hermesc -version` and a compiled file carry the table's HBC
// bytecode version, and each Rust tool's `--version` names the table's version and schema digests.
// A failed check exits 1 (the release workflow publishes nothing).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { frameworkBundleVersions } from '../../packages/compiler/src/bundle-compat.ts';
import { inputsDigest, NOTICES, noticesDigest, writeNotices } from './third-party.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const compat = JSON.parse(readFileSync(join(repo, 'packages/core/compat.json'), 'utf8'));
const hostKey = `${process.platform}-${process.arch}`;

export const packageDir = (key) => join(repo, 'packages', `toolchain-${key}`);
const exe = (key, name) => (key.startsWith('win32') ? `${name}.exe` : name);
/** The files bin/ must hold for a key: its tools, its apps, then its libraries. */
export const expectedFiles = (key) => {
  const entry = compat.toolchain[key];
  return [
    ...entry.tools.map((t) => exe(key, t)),
    ...(entry.apps ?? []).map((a) => exe(key, a)),
    ...(entry.libraries ?? []),
  ];
};

/** The files apple/ must hold for a key: the Apple runtime's archive and its runtime.json. */
export const appleFiles = (key) => compat.toolchain[key].apple ?? [];
/** package.json "files" of a key: the third-party notices, bin/, then apple/. */
export const packageFiles = (key) => [NOTICES, 'bin', ...(appleFiles(key).length ? ['apple'] : [])];

const stagedFiles = (key) => [
  NOTICES,
  ...expectedFiles(key).map((f) => `bin/${f}`),
  ...appleFiles(key).map((f) => `apple/${f}`),
];

/** The slices of the Apple runtime and the framework each holds (src/apple-runtime.ts). */
export const APPLE_SLICES = { 'ios-arm64': 'BakeNativeKit', 'ios-arm64-simulator': 'BakeNativeKit' };

/** The files of a zip, from its central directory: name -> () => Buffer (no zip64: under 4 GB). */
export function zipEntries(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip archive');
  const entries = new Map();
  let off = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('a damaged zip directory');
    const method = buf.readUInt16LE(off + 10);
    const size = buf.readUInt32LE(off + 20);
    const nameLength = buf.readUInt16LE(off + 28);
    const local = buf.readUInt32LE(off + 42);
    entries.set(buf.toString('utf8', off + 46, off + 46 + nameLength), () => {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return method === 0 ? data : inflateRawSync(data);
    });
    off += 46 + nameLength + buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32);
  }
  return entries;
}

/** Problems with a staged Apple runtime (`dir`: the package's apple/); [] when it is this table's. */
export function verifyAppleRuntime(name, dir, [archiveName, stampName], table = compat) {
  const problems = [];
  let stamp;
  try {
    stamp = JSON.parse(readFileSync(join(dir, stampName), 'utf8'));
  } catch (e) {
    return [`${name}: apple/${stampName} cannot be read (${e.message})`];
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const field of ['@bake-native/core', 'runtime', 'hostProtocol', 'hermes', 'schemaDigest', 'batchDigest'])
    if (!same(stamp[field], table[field]))
      problems.push(
        `${name}: apple/${stampName} says ${field} ${JSON.stringify(stamp[field])}, compat.json ${JSON.stringify(table[field])}`,
      );
  if (stamp.archive !== archiveName)
    problems.push(`${name}: apple/${stampName} names the archive ${stamp.archive}, not ${archiveName}`);
  if (!same(stamp.slices, APPLE_SLICES))
    problems.push(
      `${name}: apple/${stampName} lists the slices ${JSON.stringify(stamp.slices)}, not ${JSON.stringify(APPLE_SLICES)}`,
    );
  const zip = readFileSync(join(dir, archiveName));
  const digest = createHash('sha256').update(zip).digest('hex');
  if (digest !== stamp.sha256)
    problems.push(`${name}: apple/${archiveName} has SHA-256 ${digest}, apple/${stampName} says ${stamp.sha256}`);
  let entries;
  try {
    entries = zipEntries(zip);
  } catch (e) {
    return [...problems, `${name}: apple/${archiveName} is ${e.message}`];
  }
  if (!entries.has('BakeNative.xcframework/Info.plist'))
    problems.push(`${name}: apple/${archiveName} has no BakeNative.xcframework/Info.plist at its root`);
  const expectedVersions = frameworkBundleVersions(table['@bake-native/core']);
  for (const [slice, module] of Object.entries(APPLE_SLICES)) {
    // macOS: the versioned bundle layout (the top-level names are symlinks into Versions/A).
    const framework = `BakeNative.xcframework/${slice}/${module}.framework/${slice.startsWith('macos') ? 'Versions/A/' : ''}`;
    const binary = entries.get(`${framework}${module}`);
    const info = entries.get(`${framework}${slice.startsWith('macos') ? 'Resources/' : ''}Info.plist`);
    if (!binary || !info) {
      problems.push(`${name}: apple/${archiveName} has no ${slice} ${module}.framework (its binary and Info.plist)`);
      continue;
    }
    const kind = executableKind(binary());
    if (kind?.format !== 'mach-o' || kind.cpu !== 'arm64')
      problems.push(
        `${name}: the ${slice} ${module} is ${kind ? `a ${kind.format} ${kind.cpu} binary` : 'not a binary'}, not Mach-O arm64`,
      );
    const plist = info().toString('utf8');
    for (const [field, expected] of Object.entries(expectedVersions)) {
      const version = plist.match(new RegExp(`<key>${field}</key>\\s*<string>([^<]*)</string>`))?.[1];
      if (version !== expected)
        problems.push(`${name}: the ${slice} ${module}.framework has ${field} ${version}, expected ${expected}`);
    }
    if (
      !entries.has(
        `${framework}Modules/${module}.swiftmodule/${{ 'ios-arm64': 'arm64-apple-ios', 'ios-arm64-simulator': 'arm64-apple-ios-simulator', 'macos-arm64': 'arm64-apple-macos' }[slice]}.swiftinterface`,
      )
    )
      problems.push(`${name}: the ${slice} ${module}.framework has no .swiftinterface (apps could not import it)`);
    // The third-party notices every app that embeds the framework carries (tools/build-xcframework).
    const res = `${framework}${slice.startsWith('macos') ? 'Resources/' : ''}`;
    for (const file of ['THIRD_PARTY_NOTICES.txt', 'THIRD_PARTY_NOTICES.json']) {
      const entry = entries.get(`${res}${file}`);
      if (!entry)
        problems.push(
          `${name}: the ${slice} ${module}.framework has no ${file} (build it with tools/build-xcframework)`,
        );
      else if (file.endsWith('.json')) {
        let names = [];
        try {
          names = JSON.parse(entry().toString('utf8')).components.map((c) => c.name);
        } catch {}
        for (const required of ['BakeNative', 'Hermes JavaScript engine (with JSI)', 'Rust standard library'])
          if (!names.includes(required))
            problems.push(`${name}: the ${slice} ${module}.framework's ${file} does not list ${required}`);
      }
    }
  }
  return problems;
}

/** The format and CPU of an executable's header: { format, os, cpu } or null. */
export function executableKind(buf) {
  if (buf.length >= 64 && buf.toString('latin1', 0, 2) === 'MZ') {
    const pe = buf.readUInt32LE(0x3c);
    if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') return null;
    const machine = buf.readUInt16LE(pe + 4);
    return {
      format: 'pe',
      os: 'win32',
      cpu: { 0x8664: 'x64', 0xaa64: 'arm64', 0x14c: 'ia32' }[machine] ?? `0x${machine.toString(16)}`,
    };
  }
  if (buf.length >= 8 && buf.readUInt32LE(0) === 0xfeedfacf) {
    const cputype = buf.readUInt32LE(4);
    return {
      format: 'mach-o',
      os: 'darwin',
      cpu: { 0x0100000c: 'arm64', 0x01000007: 'x64' }[cputype] ?? `0x${cputype.toString(16)}`,
    };
  }
  if (buf.length >= 20 && buf.readUInt32BE(0) === 0x7f454c46) {
    if (buf[4] !== 2) return { format: 'elf', os: 'linux', cpu: '32-bit' };
    const machine = buf.readUInt16LE(18);
    return { format: 'elf', os: 'linux', cpu: { 0x3e: 'x64', 0xb7: 'arm64' }[machine] ?? `0x${machine.toString(16)}` };
  }
  return null;
}

/** The DLLs a PE file imports (its import directory), lower case. */
export function peImports(buf) {
  const pe = buf.readUInt32LE(0x3c);
  const optional = pe + 24;
  const magic = buf.readUInt16LE(optional);
  const dirs = optional + (magic === 0x20b ? 112 : 96);
  const importRva = buf.readUInt32LE(dirs + 8);
  if (!importRva) return [];
  const sections = optional + buf.readUInt16LE(pe + 20);
  const count = buf.readUInt16LE(pe + 6);
  const offset = (rva) => {
    for (let i = 0; i < count; i++) {
      const s = sections + i * 40;
      const va = buf.readUInt32LE(s + 12);
      const size = Math.max(buf.readUInt32LE(s + 8), buf.readUInt32LE(s + 16));
      if (rva >= va && rva < va + size) return rva - va + buf.readUInt32LE(s + 20);
    }
    return -1;
  };
  const names = [];
  for (let d = offset(importRva); d >= 0 && d + 20 <= buf.length; d += 20) {
    const nameRva = buf.readUInt32LE(d + 12);
    if (!nameRva) break;
    const at = offset(nameRva);
    if (at < 0) break;
    names.push(buf.toString('latin1', at, buf.indexOf(0, at)).toLowerCase());
  }
  return names;
}

/** DLLs a PE imports that are not part of Windows (the VC++ redistributable's). */
export const redistributableImports = (buf) =>
  peImports(buf).filter((n) => /^(msvcp|vcruntime|concrt|vcomp)\d/i.test(n));

/** Problems with one staged package; [] when it is ready to publish. */
export function verify(key) {
  const problems = [];
  const entry = compat.toolchain[key];
  if (!entry) return [`${key}: not in compat.json "toolchain"`];
  const name = entry.package;
  const dir = packageDir(key);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (pkg.name !== name) problems.push(`${key}: package name ${pkg.name}, compat.json says ${name}`);
  if (pkg.version !== compat['@bake-native/core'])
    problems.push(`${name}: version ${pkg.version}, @bake-native/core is ${compat['@bake-native/core']}`);
  const want = expectedFiles(key);
  const files = JSON.stringify([...(pkg.files ?? [])].sort());
  if (files !== JSON.stringify(packageFiles(key).sort()))
    problems.push(`${name}: package.json "files" is ${files}, compat.json gives ${JSON.stringify(packageFiles(key))}`);
  const bin = join(dir, 'bin');
  const present = existsSync(bin) ? readdirSync(bin) : [];
  const missing = want.filter((f) => !present.includes(f));
  if (missing.length)
    return [
      ...problems,
      `${name}: bin/ is missing ${missing.join(', ')} (stage it: node tools/release/stage-toolchain.ts ${key} <dir>)`,
    ];
  const extra = present.filter((f) => !want.includes(f));
  if (extra.length) problems.push(`${name}: bin/ has files compat.json does not list: ${extra.join(', ')}`);
  const [os, cpu] = key.split('-');
  for (const file of want) {
    const buf = readFileSync(join(bin, file));
    const kind = executableKind(buf);
    if (!kind) {
      problems.push(`${name}: bin/${file} is not an executable`);
      continue;
    }
    if (kind.os !== os || kind.cpu !== cpu)
      problems.push(`${name}: bin/${file} is a ${kind.format} ${kind.cpu} binary, not ${key}`);
    if (kind.format !== 'pe') continue;
    const imports = peImports(buf);
    const crt = imports.filter((n) => /^(msvcp|vcruntime|concrt|vcomp)\d/i.test(n));
    if ((file === 'hermesc.exe' || file === 'bake-css-lint.exe') && crt.length)
      problems.push(
        `${name}: ${file} imports ${crt.join(', ')} (the VC++ runtime): build it with a static CRT (tools/build-hermes/hermesc.ts, tools/release/build-toolchain.ts)`,
      );
    const local = [...crt, ...imports.filter((n) => n === 'hermesvm.dll')];
    const absent = local.filter((n) => !present.some((p) => p.toLowerCase() === n));
    if (absent.length)
      problems.push(
        `${name}: ${file} imports ${absent.join(', ')}, which bin/ does not carry (add it to compat.json "libraries")`,
      );
  }
  // The prebuilt Apple runtime: apple/ holds exactly the table's files, built for this table.
  const apple = appleFiles(key);
  const appleDir = join(dir, 'apple');
  const staged = existsSync(appleDir) ? readdirSync(appleDir) : [];
  const absent = apple.filter((f) => !staged.includes(f));
  if (absent.length)
    problems.push(
      `${name}: apple/ is missing ${absent.join(', ')} (build it: node tools/release/build-apple-runtime.ts --out <dir>, then stage <dir>)`,
    );
  const unlisted = staged.filter((f) => !apple.includes(f));
  if (unlisted.length) problems.push(`${name}: apple/ has files compat.json does not list: ${unlisted.join(', ')}`);
  if (apple.length && !absent.length) problems.push(...verifyAppleRuntime(name, appleDir, apple));
  // The third-party notices, made from this table, the lock files and the notices tool.
  const notices = join(dir, NOTICES);
  if (!existsSync(notices))
    problems.push(
      `${name}: ${NOTICES} is missing (stage the package, or node tools/release/third-party.ts --write ${key})`,
    );
  else {
    const text = readFileSync(notices, 'utf8');
    if (!text.startsWith(`THIRD-PARTY NOTICES: ${name} ${compat['@bake-native/core']}\n`))
      problems.push(`${name}: ${NOTICES} is not this package's at ${compat['@bake-native/core']}`);
    else if (noticesDigest(text) !== inputsDigest(key))
      problems.push(
        `${name}: ${NOTICES} was made from other inputs (compat.json, a Cargo.lock or tools/release/third-party.ts changed): node tools/release/third-party.ts --write ${key}`,
      );
  }
  if (key === hostKey && !problems.length) problems.push(...run(key, name, bin));
  return problems;
}

/** The host's package runs: hermesc compiles to the table's bytecode, each Rust tool's --version. */
function run(key, name, bin) {
  const problems = [];
  const hermesc = join(bin, exe(key, 'hermesc'));
  const version = execFileSync(hermesc, ['-version'], { encoding: 'utf8' });
  const reported = Number(version.match(/HBC bytecode version:\s*(\d+)/)?.[1]);
  if (reported !== compat.hermes.bytecode)
    problems.push(`${name}: hermesc -version says HBC v${reported}, compat.json v${compat.hermes.bytecode}`);
  const dir = mkdtempSync(join(tmpdir(), 'bake-hermesc-'));
  try {
    writeFileSync(join(dir, 'a.js'), 'const f = (xs) => xs.map((x) => x * 2); print(f([1, 2, 3]).join(","));\n');
    execFileSync(
      hermesc,
      ['-O', '-Xes6-block-scoping', '-emit-binary', '-out', join(dir, 'a.hbc'), join(dir, 'a.js')],
      { stdio: 'pipe' },
    );
    const hbc = readFileSync(join(dir, 'a.hbc'));
    if (hbc.readUInt32LE(8) !== compat.hermes.bytecode)
      problems.push(`${name}: compiled bytecode is v${hbc.readUInt32LE(8)}, compat.json v${compat.hermes.bytecode}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // A clean PATH on Windows: the tools must load their DLLs from bin/, not from a Hermes build.
  const env =
    process.platform === 'win32'
      ? { ...process.env, PATH: `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` }
      : process.env;
  for (const tool of compat.toolchain[key].tools.filter((t) => t !== 'hermesc')) {
    let line = '';
    try {
      line = execFileSync(join(bin, exe(key, tool)), ['--version'], {
        encoding: 'utf8',
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      const v = JSON.parse(line);
      for (const [field, wanted] of [
        ['tool', tool],
        ['version', compat['@bake-native/core']],
        ['schemaDigest', compat.schemaDigest],
        ['batchDigest', compat.batchDigest],
      ])
        if (v[field] !== wanted)
          problems.push(`${name}: ${tool} --version says ${field} ${v[field]}, compat.json ${wanted}`);
    } catch (e) {
      problems.push(`${name}: ${tool} --version failed: ${String(e.stderr || e.message).trim() || line}`);
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let keys;
  if (args[0] === '--verify') keys = args.length > 1 ? args.slice(1) : Object.keys(compat.toolchain);
  else if (args.length === 2) {
    const [key, from] = args;
    if (!compat.toolchain[key])
      throw new Error(`unknown key ${key}: one of ${Object.keys(compat.toolchain).join(', ')}`);
    // <dir> is flat (the build scripts' --out) or has the package's folders (bin/, apple/).
    const stage = (folder, files, mode) => {
      const to = join(packageDir(key), folder);
      rmSync(to, { recursive: true, force: true });
      if (!files.length) return;
      mkdirSync(to, { recursive: true });
      for (const file of files) {
        const src = [join(resolve(from), file), join(resolve(from), folder, file)].find((p) => existsSync(p));
        if (!src)
          throw new Error(
            `${join(resolve(from), file)} is missing (${compat.toolchain[key].package} needs ${folder}/: ${files.join(', ')})`,
          );
        copyFileSync(src, join(to, file));
        chmodSync(join(to, file), mode);
      }
    };
    stage('bin', expectedFiles(key), 0o755);
    stage('apple', appleFiles(key), 0o644);
    // The notices: from <dir> when a staged package's artifact carries them, else made here.
    const notices = join(resolve(from), NOTICES);
    if (existsSync(notices)) copyFileSync(notices, join(packageDir(key), NOTICES));
    else console.log(`✓ ${relative(repo, writeNotices(key).file)}`);
    keys = [key];
  } else {
    console.error('usage: stage-toolchain.ts <key> <dir> | --verify [key...]');
    process.exit(2);
  }
  let failed = false;
  for (const key of keys) {
    const problems = verify(key);
    const { package: name } = compat.toolchain[key];
    if (problems.length) {
      failed = true;
      for (const p of problems) console.error(`✗ ${p}`);
    } else {
      const size = stagedFiles(key).reduce((n, f) => n + statSync(join(packageDir(key), f)).size, 0);
      const ran = key === hostKey ? ', ran hermesc + each tool --version' : '';
      const apple = appleFiles(key).length ? `, Apple runtime ${Object.keys(APPLE_SLICES).join(' + ')}` : '';
      console.log(
        `✓ ${name} ${compat['@bake-native/core']}: ${[...expectedFiles(key), ...appleFiles(key)].join(', ')} (${size} bytes), HBC v${compat.hermes.bytecode}${apple}${ran}`,
      );
    }
  }
  if (failed) process.exit(1);
}
