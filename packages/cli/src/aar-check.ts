// The Android package check: what an app package AAR carries, against what it declares
// (guides/packaging.mdx, "Third-party libraries"). Reads the AAR directly (zip, ELF, manifest XML),
// with no Android tools, so it runs anywhere `bake` does.
import { inflateRawSync } from 'node:zlib';
import { INTL_EXPORTS, intlLibraryName } from './intl-library-files.ts';
import { intlInstead, missingIntlLibrary } from './missing-intl-library.ts';
import {
  ANDROID_RUNTIME,
  type AndroidPackageIdentity,
  type AndroidRuntime,
  type ThirdPartyDecl,
  formatRange,
  parseRange,
  rangeAccepts,
} from './third-party.js';

// ---------------------------------------------------------------- zip

export interface ZipEntry {
  name: string;
  data(): Buffer;
}

/** The entries of a zip (an AAR or a jar); stored and deflated entries, no zip64. */
export function readZip(buf: Buffer): ZipEntry[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error('not a zip file (no end of central directory)');
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  if (at === 0xffffffff) throw new Error('zip64 archives are not supported');
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('corrupt zip central directory');
    const method = buf.readUInt16LE(at + 10);
    const compressed = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    entries.push({
      name,
      data() {
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(start, start + compressed);
        if (method === 0) return Buffer.from(raw);
        if (method === 8) return inflateRawSync(raw);
        throw new Error(`${name}: unsupported zip compression method ${method}`);
      },
    });
  }
  return entries;
}

// ---------------------------------------------------------------- ELF

export interface ElfInfo {
  soname: string | null;
  needed: string[];
  /** Defined global / weak dynamic symbols. */
  exports: string[];
  /** The NDK note (.note.android.ident) the NDK's crt objects put into every .so it links. */
  android: { api: number; ndk: string | null; build: string | null } | null;
}

/** The dynamic section, exported symbols and Android NDK note of a shared object. */
export function readElf(buf: Buffer): ElfInfo {
  if (buf.length < 52 || buf.readUInt32BE(0) !== 0x7f454c46) throw new Error('not an ELF file');
  const is64 = buf[4] === 2;
  const le = buf[5] === 1;
  const u16 = (o: number) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o: number) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const addr = (o: number) => (is64 ? Number(le ? buf.readBigUInt64LE(o) : buf.readBigUInt64BE(o)) : u32(o));
  const shoff = addr(is64 ? 0x28 : 0x20);
  const shentsize = u16(is64 ? 0x3a : 0x2e);
  const shnum = u16(is64 ? 0x3c : 0x30);
  const sections: { type: number; offset: number; size: number; link: number; entsize: number }[] = [];
  for (let i = 0; i < shnum; i++) {
    const o = shoff + i * shentsize;
    sections.push({
      type: u32(o + 4),
      offset: addr(is64 ? o + 0x18 : o + 0x10),
      size: addr(is64 ? o + 0x20 : o + 0x14),
      link: u32(is64 ? o + 0x28 : o + 0x18),
      entsize: addr(is64 ? o + 0x38 : o + 0x24),
    });
  }
  const str = (table: number, off: number) => {
    const s = sections[table];
    if (!s) return '';
    const start = s.offset + off;
    const end = buf.indexOf(0, start);
    return buf.toString('utf8', start, end < 0 ? s.offset + s.size : end);
  };
  const out: ElfInfo = { soname: null, needed: [], exports: [], android: null };
  for (const s of sections) {
    if (s.type === 7 /* SHT_NOTE */) {
      let o = s.offset;
      while (o + 12 <= s.offset + s.size) {
        const namesz = u32(o),
          descsz = u32(o + 4),
          type = u32(o + 8);
        const name = buf.toString('latin1', o + 12, o + 12 + Math.max(0, namesz - 1));
        const desc = o + 12 + ((namesz + 3) & ~3);
        if (name === 'Android' && type === 1 && descsz >= 4) {
          const cstr = (from: number) => {
            const raw = buf.toString('latin1', from, from + 64);
            const z = raw.indexOf('\0');
            return z < 0 ? raw : raw.slice(0, z);
          };
          out.android = {
            api: u32(desc),
            ndk: descsz >= 68 ? cstr(desc + 4) || null : null,
            build: descsz >= 132 ? cstr(desc + 68) || null : null,
          };
        }
        o = desc + ((descsz + 3) & ~3);
      }
    } else if (s.type === 6 /* SHT_DYNAMIC */) {
      const ent = is64 ? 16 : 8;
      for (let o = s.offset; o + ent <= s.offset + s.size; o += ent) {
        const tag = addr(o);
        const val = addr(o + (is64 ? 8 : 4));
        if (tag === 0) break;
        if (tag === 1) out.needed.push(str(s.link, val));
        if (tag === 14) out.soname = str(s.link, val);
      }
    } else if (s.type === 11 /* SHT_DYNSYM */) {
      const ent = s.entsize || (is64 ? 24 : 16);
      for (let o = s.offset + ent; o + ent <= s.offset + s.size; o += ent) {
        const name = u32(o);
        const info = buf[is64 ? o + 4 : o + 12];
        const shndx = u16(is64 ? o + 6 : o + 14);
        const bind = info >> 4;
        if (shndx !== 0 && (bind === 1 || bind === 2)) out.exports.push(str(s.link, name));
      }
    }
  }
  return out;
}

/** "r28b" → 28.1.0, "r27-beta1" → 27.0.0 (the NDK's version letters: none = 0, b = 1, c = 2). */
export function ndkVersion(release: string): string | null {
  const m = /^r(\d+)([a-z])?/.exec(release.trim());
  if (!m) return null;
  return `${m[1]}.${m[2] ? m[2].charCodeAt(0) - 'a'.charCodeAt(0) : 0}.0`;
}

// ---------------------------------------------------------------- the check

export interface AarIssue {
  code: string;
  message: string;
  fix: string;
}

export interface AarReport {
  ok: boolean;
  errors: AarIssue[];
  warnings: AarIssue[];
  contents: {
    classes: number;
    ownClasses: number;
    so: { abi: string; name: string; soname: string | null; ndk: string | null }[];
    resources: number;
    namespace: string | null;
    authorities: string[];
    kotlinModules: string[];
    /** The lowest Android version the package runs on, or 0 when its manifest names none. */
    minSdk: number;
  };
}

export interface AarCheckPackage {
  name: string;
  id: string;
  android: AndroidPackageIdentity;
  thirdParty: ThirdPartyDecl[];
}

/** System libraries every Android device has (the NDK's stable APIs): .so files may need them. */
const SYSTEM_SO = new Set(
  'libc.so libm.so libdl.so liblog.so libz.so libandroid.so libjnigraphics.so libEGL.so libGLESv1_CM.so libGLESv2.so libGLESv3.so libvulkan.so libOpenSLES.so libOpenMAXAL.so libaaudio.so libamidi.so libmediandk.so libnativewindow.so libcamera2ndk.so libneuralnetworks.so libbinder_ndk.so libsync.so libicu.so libstdc++.so'.split(
    ' ',
  ),
);

const APP_ATTRIBUTES = [
  'name',
  'theme',
  'icon',
  'roundIcon',
  'label',
  'allowBackup',
  'supportsRtl',
  'appComponentFactory',
  'networkSecurityConfig',
  'usesCleartextTraffic',
  'dataExtractionRules',
  'fullBackupContent',
  'largeHeap',
  'hardwareAccelerated',
  'extractNativeLibs',
  'backupAgent',
  'debuggable',
  'taskAffinity',
];
const GLOBAL_PROGUARD =
  /^\s*-(dontobfuscate|dontoptimize|dontshrink|ignorewarnings|allowaccessmodification|repackageclasses|flattenpackagehierarchy|dontpreverify|overloadaggressively)\b/m;

const nFiles = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
const under = (name: string, prefix: string) => name === prefix || name.startsWith(prefix + '.');
/** com.airbnb.lottie.model.Foo → com.airbnb.lottie: the unit an undeclared group is reported in. */
const group = (pkg: string) => pkg.split('.').slice(0, 3).join('.') || '(default package)';

function declare(pkg: AarCheckPackage, what: string, android: string) {
  return (
    `declare it in package.json "bakenative.package.thirdParty" ` +
    `({ "name": "<library>", "version": "<range>", "mode": "shared" | "isolated", "android": { ${android} } }). ` +
    `shared: drop ${what} from the AAR (compileOnly / no jniLibs copy) so the host links one copy. ` +
    `isolated: rename it into ${pkg.name}'s namespace (Java/Kotlin: relocate under ${pkg.android.package}.; .so: ${pkg.android.soPrefix}_<name>.so)`
  );
}

/**
 * Checks an app package AAR: every class, .so, resource, manifest entry and Java resource must be
 * the package's own or a declared third-party library in its declared form (shared: absent;
 * isolated: renamed). Undeclared third-party code is an error with the cause and the fix.
 */
export function checkAar(aar: Buffer, pkg: AarCheckPackage, runtime: AndroidRuntime = ANDROID_RUNTIME): AarReport {
  const errors: AarIssue[] = [];
  const warnings: AarIssue[] = [];
  const own = pkg.android;
  const stem = own.resourcePrefix.replace(/_+$/, '');
  const entries = readZip(aar);
  const shared = pkg.thirdParty.filter((d) => d.mode === 'shared' && d.platforms.includes('android'));
  const isolated = pkg.thirdParty.filter((d) => d.mode === 'isolated' && d.platforms.includes('android'));
  const libOf = (decls: ThirdPartyDecl[], javaPkg: string) =>
    decls.find((d) => d.android?.packages.some((p) => under(javaPkg, p)));
  const contents: AarReport['contents'] = {
    classes: 0,
    ownClasses: 0,
    so: [],
    resources: 0,
    namespace: null,
    authorities: [],
    kotlinModules: [],
    minSdk: 0,
  };

  // ---- classes and Java resources (classes.jar, libs/*.jar)
  const undeclared = new Map<string, { jar: string; count: number; sample: string }>();
  const misplaced = new Map<string, { code: string; message: string; fix: string; count: number }>();
  const jars = entries.filter((e) => e.name === 'classes.jar' || /^libs\/[^/]+\.jar$/.test(e.name));
  for (const jar of jars) {
    let files: ZipEntry[];
    try {
      files = readZip(jar.data());
    } catch (e) {
      errors.push({ code: 'unreadable-jar', message: `${jar.name}: ${(e as Error).message}`, fix: 'rebuild the AAR' });
      continue;
    }
    if (jar.name !== 'classes.jar' && files.some((f) => f.name.endsWith('.class')))
      warnings.push({
        code: 'bundled-jar',
        message: `${jar.name}: a jar packed into the AAR (implementation files(...)); its classes are checked like classes.jar`,
        fix: 'depend on the library through Gradle (compileOnly for shared) instead of packing the jar',
      });
    for (const f of files) {
      let path = f.name.replace(/^META-INF\/versions\/\d+\//, '');
      if (path.startsWith('META-INF/')) {
        const km = /^META-INF\/([^/]+\.kotlin_module)$/.exec(path);
        if (km) {
          contents.kotlinModules.push(km[1]);
          if (!km[1].toLowerCase().includes(stem))
            errors.push({
              code: 'kotlin-module',
              message: `${jar.name}: META-INF/${km[1]}: the Kotlin module name does not name ${pkg.name}; two packages with the same module name (app_release, …) fail the host build on the duplicate file`,
              fix: `kotlin { compilerOptions { moduleName.set("${stem}") } }`,
            });
        }
        continue;
      }
      if (path === 'module-info.class') continue;
      const isClass = path.endsWith('.class');
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      const javaPkg = dir.replace(/\//g, '.');
      if (isClass) contents.classes++;
      if (under(javaPkg, own.package)) {
        if (isClass) contents.ownClasses++;
        continue;
      }
      const runtimePkg = runtime.javaPackages.find((p) => under(javaPkg, p));
      const sharedLib = libOf(shared, javaPkg);
      const isolatedLib = libOf(isolated, javaPkg);
      let key: string, issue: { code: string; message: string; fix: string };
      if (runtimePkg) {
        key = `runtime:${runtimePkg}`;
        issue = {
          code: 'runtime-bundled',
          message: `${jar.name}: classes of the BakeNative runtime (${runtimePkg}.*) are inside the package`,
          fix: 'depend on bakenative-runtime with compileOnly: the host adds the runtime once for every package',
        };
      } else if (sharedLib) {
        key = `shared:${sharedLib.name}`;
        issue = {
          code: 'shared-bundled',
          message: `${jar.name}: ${sharedLib.name} is declared "shared" but its classes (${sharedLib.android!.packages.join(', ')}) are inside the package`,
          fix: `make the dependency compileOnly${sharedLib.android!.maven ? ` (${sharedLib.android!.maven})` : ''}: the host links one copy for every package`,
        };
      } else if (isolatedLib) {
        key = `isolated:${isolatedLib.name}`;
        issue = {
          code: 'isolated-not-renamed',
          message: `${jar.name}: ${isolatedLib.name} is declared "isolated" but its classes keep their original packages (${isolatedLib.android!.packages.join(', ')}); a second copy in the host would clash`,
          fix: `relocate them under ${own.package}. (Shadow / jarjar: relocate "${isolatedLib.android!.packages[0]}" to "${own.package}.isolated.${isolatedLib.android!.packages[0]}")`,
        };
      } else {
        const g = group(javaPkg);
        const u = undeclared.get(g) ?? { jar: jar.name, count: 0, sample: path };
        u.count++;
        undeclared.set(g, u);
        continue;
      }
      const m = misplaced.get(key) ?? { ...issue, count: 0 };
      m.count++;
      misplaced.set(key, m);
    }
  }
  for (const m of misplaced.values())
    errors.push({ code: m.code, message: `${m.message} (${nFiles(m.count)})`, fix: m.fix });
  for (const [g, u] of [...undeclared].sort())
    errors.push({
      code: 'undeclared-classes',
      message: `${u.jar}: ${g}.* (${nFiles(u.count)}, e.g. ${u.sample}) is not ${pkg.name}'s code (${own.package}.*) and no thirdParty entry claims it`,
      fix: declare(pkg, 'its classes', `"packages": ["${g}"]`),
    });

  const intl = missingIntlLibrary(entries, 'jni/');
  if (intl)
    errors.push({
      code: 'intl-library-missing',
      message: `${intl.apis.map((api) => `Intl.${api}`).join(', ')} would throw at the first use on the phone: the package has no ${intl.library}`,
      fix: intlInstead(intl.apis),
    });

  // ---- native libraries
  const soEntries = entries.filter((e) => /^jni\/[^/]+\/[^/]+\.so$/.test(e.name));
  const soFiles = new Set(soEntries.map((e) => e.name.split('/').pop()!));
  // Exports of a .so another .so in the package links against are its interface, not a leak.
  const linkedAgainst = new Set<string>();
  for (const e of soEntries) {
    try {
      for (const n of readElf(e.data()).needed) linkedAgainst.add(n);
    } catch {}
  }
  for (const e of soEntries) {
    const m = /^jni\/([^/]+)\/([^/]+\.so)$/.exec(e.name);
    if (!m) continue;
    const [, abi, file] = m;
    let elf: ElfInfo;
    try {
      elf = readElf(e.data());
    } catch (err) {
      errors.push({
        code: 'unreadable-so',
        message: `${e.name}: ${(err as Error).message}`,
        fix: 'rebuild the .so with the NDK',
      });
      continue;
    }
    const ndk = elf.android?.ndk ? ndkVersion(elf.android.ndk) : null;
    contents.so.push({ abi, name: file, soname: elf.soname, ndk: elf.android?.ndk ?? null });
    if (!runtime.abis.includes(abi))
      warnings.push({
        code: 'abi',
        message: `${e.name}: the runtime ships ${runtime.abis.join(', ')} only, so the host never loads ${abi}`,
        fix: `ndk { abiFilters += listOf(${runtime.abis.map((a) => `"${a}"`).join(', ')}) }`,
      });
    const sharedLib = shared.find((d) => d.android?.so.includes(file));
    const isolatedLib = isolated.find((d) => d.android?.so.includes(file));
    if (file === 'libc++_shared.so') {
      if (!ndk)
        errors.push({
          code: 'cxx-shared-ndk',
          message: `${e.name}: no NDK version note (.note.android.ident), so it cannot be matched to the runtime's NDK ${runtime.ndk}`,
          fix: 'use the libc++_shared.so of an NDK in the runtime range, unmodified',
        });
      else if (!rangeAccepts(runtime.ndk, ndk))
        errors.push({
          code: 'cxx-shared-ndk',
          message: `${e.name} comes from NDK ${elf.android!.ndk} (${ndk}); the shared runtime fixes NDK ${formatRange(parseRange(runtime.ndk))}. The host keeps one libc++_shared.so for every package, so a different NDK series breaks some of them at run time`,
          fix: `build ${pkg.name}'s native code with an NDK in ${runtime.ndk} (android { ndkVersion = "${ANDROID_RUNTIME.ndkPinned}" })`,
        });
      continue;
    }
    if (runtime.so.includes(file)) {
      errors.push({
        code: 'runtime-bundled',
        message: `${e.name}: a runtime library is inside the package`,
        fix: 'remove it: bakenative-runtime.aar carries it once for every package',
      });
      continue;
    }
    if (sharedLib) {
      errors.push({
        code: 'shared-bundled',
        message: `${e.name}: ${sharedLib.name} is declared "shared" but its .so is inside the package`,
        fix: 'remove it from jniLibs: the host links one copy for every package',
      });
      continue;
    }
    if (isolatedLib) {
      errors.push({
        code: 'isolated-not-renamed',
        message: `${e.name}: ${isolatedLib.name} is declared "isolated" but keeps its original file name; another package's or the host's ${file} would replace it`,
        fix: `rename it to ${own.soPrefix}_${file.replace(/^lib/, '')} and set the same SONAME (-Wl,-soname,${own.soPrefix}_${file.replace(/^lib/, '')} or patchelf --set-soname)`,
      });
      continue;
    }
    if (!file.startsWith(own.soPrefix)) {
      errors.push({
        code: 'undeclared-so',
        message: `${e.name} is not ${pkg.name}'s (its .so files start with ${own.soPrefix}) and no thirdParty entry claims it`,
        fix: declare(pkg, 'the .so', `"so": ["${file}"]`),
      });
      continue;
    }
    // The package's own .so: its SONAME is what other libraries and the loader look it up by.
    if (elf.soname && elf.soname !== file)
      errors.push({
        code: 'soname',
        message: `${e.name}: SONAME is ${elf.soname}, not its file name; a library that needs ${elf.soname} would find another package's copy`,
        fix: `link it with -Wl,-soname,${file}`,
      });
    const isIntl = file === intlLibraryName(own);
    const lacks = isIntl ? INTL_EXPORTS.filter((name) => !elf.exports.includes(name)) : [];
    if (lacks.length)
      errors.push({
        code: 'intl-library-exports',
        message: `${e.name} does not export ${lacks.join(' and ')}, so the runtime cannot use it as the feature's Intl library`,
        fix: 'build the package with `bake package android`, which writes this file',
      });
    if (isIntl && elf.needed.includes('libc++_shared.so'))
      errors.push({
        code: 'intl-library-cxx',
        message: `${e.name} needs libc++_shared.so, which the runtime AAR does not have: it would not load`,
        fix: 'link its C++ runtime statically (-static-libstdc++), as `bake package android` does',
      });
    for (const need of elf.needed) {
      if (
        SYSTEM_SO.has(need) ||
        need === 'libc++_shared.so' ||
        runtime.so.includes(need) ||
        need.startsWith(own.soPrefix)
      )
        continue;
      if (soFiles.has(need)) continue; // in the package: reported as a file of its own above or below
      const lib = pkg.thirdParty.find((d) => d.android?.so.includes(need));
      if (lib?.mode === 'shared') continue;
      errors.push({
        code: lib ? 'isolated-not-renamed' : 'undeclared-so',
        message: lib
          ? `${e.name} needs ${need}, the original name of "isolated" ${lib.name}: it would load whichever copy is first`
          : `${e.name} needs ${need}, which is neither ${pkg.name}'s, the runtime's, a system library nor a declared shared library`,
        fix: lib
          ? `link against the renamed ${own.soPrefix}_${need.replace(/^lib/, '')}`
          : declare(pkg, need, `"so": ["${need}"]`),
      });
    }
    const foreign = elf.exports.filter(
      (s) =>
        !s.startsWith('Java_') &&
        !/^JNI_On(Load|Unload)$/.test(s) &&
        !s.toLowerCase().startsWith(stem) &&
        !(isIntl && INTL_EXPORTS.includes(s)),
    );
    if (foreign.length && !linkedAgainst.has(file))
      warnings.push({
        code: 'exports',
        message: `${e.name} exports ${foreign.length} symbols besides JNI (${foreign.slice(0, 4).join(', ')}${foreign.length > 4 ? ', …' : ''}); statically linked third-party C code shows up here`,
        fix: 'build with -fvisibility=hidden (and a version script) so only the JNI entry points are exported',
      });
  }

  // ---- resources: every name carries the package's prefix (AGP resourcePrefix)
  const badRes: string[] = [];
  const checkName = (type: string, name: string) => {
    contents.resources++;
    const norm = name.replace(/[.:]/g, '_').toLowerCase();
    if (!norm.startsWith(own.resourcePrefix)) badRes.push(`${type}/${name}`);
  };
  for (const e of entries) {
    const m = /^res\/([^/]+)\/([^/]+)$/.exec(e.name);
    if (!m) continue;
    const type = m[1].split('-')[0];
    if (type === 'values') {
      for (const r of valuesResources(e.data().toString('utf8'))) checkName(r.type, r.name);
    } else {
      checkName(type, m[2].replace(/(\.9)?\.[^.]+$/, ''));
    }
  }
  if (badRes.length)
    errors.push({
      code: 'resource-prefix',
      message: `${badRes.length} resources do not start with "${own.resourcePrefix}" (${badRes.slice(0, 6).join(', ')}${badRes.length > 6 ? ', …' : ''}); the host merges every package's resources into one table and a name two packages share is silently overridden`,
      fix: `rename them to ${own.resourcePrefix}…, and set android { resourcePrefix = "${own.resourcePrefix}" } so lint flags new ones`,
    });

  // ---- assets: namespaced per package
  const strayAssets = entries
    .map((e) => e.name)
    .filter((n) => n.startsWith('assets/') && !n.startsWith(`assets/bakenative/${pkg.id}/`));
  if (strayAssets.length)
    errors.push({
      code: 'asset-path',
      message: `${strayAssets.length} assets outside assets/bakenative/${pkg.id}/ (${strayAssets.slice(0, 3).join(', ')}); two packages with the same asset path collide in the host APK`,
      fix: `put them under assets/bakenative/${pkg.id}/`,
    });

  // ---- manifest
  const manifestEntry = entries.find((e) => e.name === 'AndroidManifest.xml');
  if (!manifestEntry)
    errors.push({
      code: 'manifest',
      message: 'no AndroidManifest.xml: not an AAR',
      fix: 'pass the AAR the package build produced',
    });
  else checkManifest(manifestEntry.data().toString('utf8'), pkg, runtime, shared, contents, errors, warnings);

  // ---- consumer ProGuard rules apply to the whole host app
  const proguard = entries.find((e) => e.name === 'proguard.txt');
  if (proguard) {
    const g = GLOBAL_PROGUARD.exec(proguard.data().toString('utf8'));
    if (g)
      errors.push({
        code: 'proguard-global',
        message: `proguard.txt: -${g[1]} changes shrinking for the whole host app and every other package`,
        fix: "keep consumer rules to -keep rules for the package's own classes",
      });
  }

  return { ok: errors.length === 0, errors, warnings, contents };
}

/** Resources a res/values*.xml defines: top-level entries and the attrs of declare-styleable. */
export function valuesResources(xml: string): { type: string; name: string }[] {
  const out: { type: string; name: string }[] = [];
  const text = xml.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  let depth = 0;
  let parent = '';
  for (const m of text.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g)) {
    const [, close, tag, attrs, selfClose] = m;
    if (tag.startsWith('?') || tag === 'xml') continue;
    if (close) {
      depth--;
      continue;
    }
    const name = /\bname\s*=\s*"([^"]*)"/.exec(attrs)?.[1];
    if (depth === 1 && name && !['eat-comment', 'public', 'overlayable', 'skip', 'java-symbol'].includes(tag)) {
      const type = tag === 'item' ? (/\btype\s*=\s*"([^"]*)"/.exec(attrs)?.[1] ?? 'item') : tag;
      out.push({ type, name });
    } else if (depth === 2 && parent === 'declare-styleable' && tag === 'attr' && name && !name.includes(':')) {
      out.push({ type: 'attr', name });
    }
    if (depth === 1) parent = tag;
    if (!selfClose) depth++;
  }
  return out;
}

function attr(attrs: string, name: string) {
  return new RegExp(`(?:^|\\s)${name.replace(/[.:]/g, '\\$&')}\\s*=\\s*"([^"]*)"`).exec(attrs)?.[1] ?? null;
}

function checkManifest(
  xml: string,
  pkg: AarCheckPackage,
  runtime: AndroidRuntime,
  shared: ThirdPartyDecl[],
  contents: AarReport['contents'],
  errors: AarIssue[],
  warnings: AarIssue[],
) {
  const own = pkg.android;
  const stem = own.resourcePrefix.replace(/_+$/, '');
  const text = xml.replace(/<!--[\s\S]*?-->/g, '');
  const tags = [...text.matchAll(/<([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>/g)].map((m) => ({
    tag: m[1],
    attrs: m[2],
  }));
  const manifest = tags.find((t) => t.tag === 'manifest');
  const namespace = manifest ? attr(manifest.attrs, 'package') : null;
  contents.namespace = namespace;
  if (namespace && !under(namespace, own.package))
    errors.push({
      code: 'manifest-namespace',
      message: `AndroidManifest.xml: package="${namespace}" is outside ${own.package}; R classes and component names resolve against it`,
      fix: `android { namespace = "${own.package}" }`,
    });
  const resolve = (name: string) => (name.startsWith('.') && namespace ? namespace + name : name);
  for (const t of tags) {
    if (/\btools:(replace|remove|node|selector)\s*=/.test(t.attrs))
      errors.push({
        code: 'manifest-override',
        message: `AndroidManifest.xml: <${t.tag}> uses tools:${/\btools:(replace|remove|node|selector)/.exec(t.attrs)![1]}; a package must not rewrite the host's or another package's manifest`,
        fix: 'remove the tools: merge rule; ask the host to make the change',
      });
    if (t.tag === 'uses-sdk')
      contents.minSdk = Math.max(contents.minSdk, Number(attr(t.attrs, 'android:minSdkVersion') ?? 0));
    if (t.tag === 'application') {
      const set = APP_ATTRIBUTES.filter((a) => attr(t.attrs, `android:${a}`) !== null);
      if (set.length)
        errors.push({
          code: 'manifest-application',
          message: `AndroidManifest.xml: <application> sets ${set.map((a) => `android:${a}`).join(', ')}; the host owns <application>, and two packages that set it differently fail the manifest merger`,
          fix: 'remove these attributes from the package manifest',
        });
    }
    if (['activity', 'activity-alias', 'service', 'receiver', 'provider'].includes(t.tag)) {
      const name = attr(t.attrs, 'android:name');
      if (name) {
        const full = resolve(name);
        if (!under(full.slice(0, full.lastIndexOf('.')), own.package)) {
          const lib = shared.find((d) => d.android?.packages.some((p) => under(full, p)));
          errors.push({
            code: lib ? 'shared-bundled' : 'manifest-component',
            message: lib
              ? `AndroidManifest.xml: <${t.tag} ${full}> belongs to shared ${lib.name}; the host's copy declares it`
              : `AndroidManifest.xml: <${t.tag} ${full}> is not ${pkg.name}'s class and no thirdParty entry claims it`,
            fix: lib
              ? 'remove it from the package manifest'
              : declare(pkg, 'the component', `"packages": ["${group(full)}"]`),
          });
        }
      }
      if (t.tag === 'provider') {
        for (const auth of (attr(t.attrs, 'android:authorities') ?? '').split(';').filter(Boolean)) {
          contents.authorities.push(auth);
          if (!auth.includes('${applicationId}') || !(auth.includes(own.package) || auth.toLowerCase().includes(stem)))
            errors.push({
              code: 'provider-authority',
              message: `AndroidManifest.xml: provider authority "${auth}" is not unique to ${pkg.name} in a host; two installs or two packages with it fail to install`,
              fix: `use "\${applicationId}.${own.package}.<name>"`,
            });
        }
      }
    }
    if (t.tag === 'permission') {
      const name = attr(t.attrs, 'android:name') ?? '';
      if (!name.includes(own.package))
        errors.push({
          code: 'manifest-permission',
          message: `AndroidManifest.xml: <permission ${name}> is not in ${own.package}; two definitions of one permission fail to install`,
          fix: `name it \${applicationId}.${own.package}.<NAME>`,
        });
    }
    if (t.tag === 'meta-data') {
      const name = attr(t.attrs, 'android:name') ?? '';
      if (!name.includes(own.package) && !name.toLowerCase().includes(stem))
        warnings.push({
          code: 'manifest-meta-data',
          message: `AndroidManifest.xml: <meta-data ${name}> is not namespaced to ${pkg.name}; another package's value for it wins or fails the merge`,
          fix: `name it ${own.package}.<key>`,
        });
    }
  }
}

/** The BakeNativePackage.json inside an AAR or APK (assets/bakenative/<id>/BakeNativePackage.json), if any. */
export function aarPackageManifest(aar: Buffer, packageId?: string): any | null {
  const entries = readZip(aar).filter((x) => /^assets\/bakenative\/[^/]+\/BakeNativePackage\.json$/.test(x.name));
  if (!entries.length) return null;
  if (entries.length === 1) return JSON.parse(entries[0].data().toString('utf8'));
  if (packageId) {
    const exact = entries.find((x) => x.name === `assets/bakenative/${packageId}/BakeNativePackage.json`);
    if (exact) return JSON.parse(exact.data().toString('utf8'));
    const ids = entries.map((x) => x.name.split('/')[2]).join(', ');
    throw new Error(`no assets/bakenative/${packageId}/BakeNativePackage.json (found: ${ids})`);
  }
  const ids = entries.map((x) => x.name.split('/')[2]).join(', ');
  throw new Error(
    `Archive contains multiple BakeNative packages (${ids}); bundle manifest must declare requires.package`,
  );
}
