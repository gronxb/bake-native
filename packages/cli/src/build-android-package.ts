// Android brownfield / Micro-Native feature AAR packager (`bake package android`).
//
// Produces a lightweight, runtime-free Android Library Archive (`dist/android-package/<name>.aar`)
// plus a Maven POM and `BakeNativePackage.json` from the same project that builds as a greenfield app:
//   - AndroidManifest.xml      namespaced to pkg.android.package, minSdk, declared permissions/features
//   - classes.jar              compiled `<android.package>.<Product>` feature entry class calling
//                              `com.bakenative.BakeNativeRootView` (compileOnly; never bundled)
//   - assets/bakenative/<id>/  app.hbc, frame.baked, app.css, manifest.json, BakeNativePackage.json,
//                              chunks/, frames/, assets/, fonts/, THIRD_PARTY_NOTICES.*
//   - proguard.txt             package-scoped keep rule only
//   - R.txt                    empty resource symbol table (standard AGP AAR)
//
// Every written AAR passes `checkAar` (`bake package check`) fail-closed before returning.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { checkAar } from './aar-check.ts';
import type { ResolvedAndroidFeature, ResolvedPermissions } from '@bake-native/codegen';
import type { PackageConfig } from './package.ts';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Deterministic ZIP writer (stored/deflated entries, sorted by path, fixed DOS timestamp). */
export function writeZip(entries: Record<string, Buffer | string>): Buffer {
  const names = Object.keys(entries).sort();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const name of names) {
    const raw = entries[name];
    const data = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : raw;
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const deflated = deflateRawSync(data);
    const useDeflate = deflated.length < data.length;
    const payload = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10); // mod time (fixed for reproducibility)
    local.writeUInt16LE(0x0021, 12); // mod date 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    locals.push(local, payload);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);

    offset += local.length + payload.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function xmlEscape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function javaString(value: string): string {
  return JSON.stringify(value);
}

/** BakeNativeRootView is part of this feature's public API. Maven consumers need it at compile time. */
export function androidFeaturePom(pkg: Pick<PackageConfig, 'android' | 'name' | 'version'>, runtime: string): string {
  for (const version of [pkg.version, runtime]) {
    if (typeof version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\+[A-Za-z0-9._-]+)?$/.test(version))
      throw new Error(`bake package android: invalid Maven version ${JSON.stringify(version)}`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>${xmlEscape(pkg.android.package)}</groupId>
  <artifactId>${kebab(pkg.name)}</artifactId>
  <version>${pkg.version}</version>
  <packaging>aar</packaging>
  <dependencies>
    <dependency>
      <groupId>com.bakenative</groupId>
      <artifactId>bakenative</artifactId>
      <version>${runtime}</version>
      <scope>compile</scope>
    </dependency>
  </dependencies>
</project>
`;
}

/** Generates `AndroidManifest.xml` for a Micro-Native Android feature AAR. */
export function androidFeatureManifestXml(
  androidPackage: string,
  minSdk: number,
  permissions?: Pick<ResolvedPermissions, 'androidUsesPermissions' | 'androidUsesFeatures'>,
): string {
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android"`,
    `    package="${xmlEscape(androidPackage)}">`,
    `    <uses-sdk android:minSdkVersion="${minSdk}" />`,
  ];
  for (const perm of permissions?.androidUsesPermissions ?? []) {
    lines.push(`    <uses-permission android:name="${xmlEscape(perm)}" />`);
  }
  for (const feat of permissions?.androidUsesFeatures ?? ([] as ResolvedAndroidFeature[])) {
    lines.push(
      `    <uses-feature android:name="${xmlEscape(feat.name)}" android:required="${feat.required ? 'true' : 'false'}" />`,
    );
  }
  lines.push('</manifest>', '');
  return lines.join('\n');
}

/**
 * Generates the Java feature entry class (`<androidPackage>.<product>`) compiled into `classes.jar`.
 * Callable cleanly from both Kotlin and Java in host apps, supporting full-screen and inline
 * (`fitsContent = true`) `BakeNativeRootView` mounting plus OTA bundle switching (`useUpdate`).
 */
export function androidFeatureEntryJava(androidPackage: string, product: string, packageId: string): string {
  return `// Generated by \`bake package android\`. Do not edit.
package ${androidPackage};

import android.content.Context;
import android.util.DisplayMetrics;
import android.view.ViewGroup;
import com.bakenative.BakeNativeRootView;
import java.io.File;
import java.util.Map;

/**
 * ${product}: BakeNative Micro-Native feature package (${packageId}).
 * Mount full-screen or inline (fitsContent = true) inside any Activity, Fragment, ScrollView,
 * RecyclerView, or Jetpack Compose AndroidView.
 */
public final class ${product} {
    public static final String PACKAGE_ID = ${javaString(packageId)};
    public static final String ASSET_PREFIX = ${javaString(`bakenative/${packageId}`)};

    private static volatile File updateDirectory = null;

    @FunctionalInterface
    public interface Configurator {
        void configure(BakeNativeRootView rootView);
    }

    private ${product}() {}

    public static File getUpdateDirectory() {
        return updateDirectory;
    }

    /** Switches future mounts to a staged OTA bundle directory (pass null to revert to APK assets). */
    public static void useUpdate(File directory) {
        updateDirectory = directory;
    }

    /** Fills an existing container without taking over the host's navigation. */
    public static BakeNativeRootView mount(ViewGroup container) {
        return mount(container, null);
    }

    public static BakeNativeRootView mount(ViewGroup container, Configurator configure) {
        return mount(container, null, null, null, configure);
    }

    public static BakeNativeRootView mount(
        ViewGroup container,
        Map<String, Object> initialProps,
        String screen,
        Map<String, String> params,
        Configurator configure
    ) {
        BakeNativeRootView rootView = configuredView(container.getContext(), false, initialProps, configure);
        File directory = updateDirectory;
        rootView.mount(container, (root, width, height) -> load(root, width, height, screen, params, directory));
        return rootView;
    }

    /** Creates a full-screen BakeNativeRootView and loads this feature bundle. */
    public static BakeNativeRootView createView(Context context) {
        return createView(context, false, null, null, null, null);
    }

    /** Creates a full-screen or inline (fitsContent = true) BakeNativeRootView. */
    public static BakeNativeRootView createView(
        Context context,
        boolean fitsContent,
        Map<String, Object> initialProps,
        String screen,
        Map<String, String> params,
        Configurator configure
    ) {
        BakeNativeRootView rootView = configuredView(context, fitsContent, initialProps, configure);
        DisplayMetrics dm = context.getResources().getDisplayMetrics();
        float widthDp = dm.widthPixels / dm.density;
        float heightDp = fitsContent ? 1f : (dm.heightPixels / dm.density);
        load(rootView, widthDp, heightDp, screen, params);
        return rootView;
    }

    private static BakeNativeRootView configuredView(
        Context context, boolean fitsContent, Map<String, Object> initialProps, Configurator configure
    ) {
        BakeNativeRootView rootView = new BakeNativeRootView(context);
        rootView.setFitsContent(fitsContent);
        if (initialProps != null) {
            rootView.setInitialProps(initialProps);
        }
        if (configure != null) {
            configure.configure(rootView);
        }
        return rootView;
    }

    /** Loads this feature's bundle (or active OTA update directory) into an existing BakeNativeRootView. */
    public static void load(
        BakeNativeRootView rootView,
        float widthDp,
        float heightDp,
        String screen,
        Map<String, String> params
    ) {
        load(rootView, widthDp, heightDp, screen, params, updateDirectory);
    }

    private static void load(
        BakeNativeRootView rootView, float widthDp, float heightDp,
        String screen, Map<String, String> params, File overrideDir
    ) {
        // A host may reuse a view after switching between an OTA update and APK assets.
        // Clear the previous source so that CSS, fonts and images match the loaded bundle.
        if (overrideDir != null && overrideDir.isDirectory()) {
            rootView.setBundleAssetPrefix(null);
            rootView.loadBundle(overrideDir, widthDp, heightDp, screen, params);
        } else {
            rootView.setBundleDir(null);
            rootView.loadBundleFromAssets(ASSET_PREFIX, widthDp, heightDp, screen, params);
        }
    }
}
`;
}

/** Minimal compile-only stubs so `javac` compiles the feature entry class without bundling Android/BakeNative runtime classes. */
const COMPILE_ONLY_STUBS: Record<string, string> = {
  'android/util/DisplayMetrics.java': `package android.util;
public class DisplayMetrics {
    public float density;
    public int widthPixels;
    public int heightPixels;
}
`,
  'android/content/res/Resources.java': `package android.content.res;
import android.util.DisplayMetrics;
public class Resources {
    public DisplayMetrics getDisplayMetrics() { return null; }
}
`,
  'android/content/Context.java': `package android.content;
import android.content.res.Resources;
public class Context {
    public Resources getResources() { return null; }
}
`,
  'android/view/ViewGroup.java': `package android.view;
import android.content.Context;
public class ViewGroup {
    public Context getContext() { return null; }
}
`,
  'com/bakenative/BakeNativeRootView.java': `package com.bakenative;
import android.content.Context;
import java.io.File;
import java.util.Map;
public class BakeNativeRootView {
    public interface MountLoader {
        void load(BakeNativeRootView root, float widthDp, float heightDp);
    }
    public BakeNativeRootView(Context context) {}
    public final void mount(android.view.ViewGroup container, MountLoader load) {}
    public final void setFitsContent(boolean value) {}
    public final void setInitialProps(Map<String, ?> value) {}
    public final void setBundleDir(File value) {}
    public final void setBundleAssetPrefix(String value) {}
    public final void loadBundle(File directory, float initialWidthDp, float initialHeightDp, String screen, Map<String, String> params) {}
    public final void loadBundleFromAssets(String assetPrefix, float initialWidthDp, float initialHeightDp, String screen, Map<String, String> params) {}
}
`,
};

function findJavac(): string {
  const candidates: string[] = [];
  if (process.env.JAVA_HOME) {
    candidates.push(join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac'));
  }
  candidates.push('javac');
  for (const bin of candidates) {
    const probe = spawnSync(bin, ['-version'], { encoding: 'utf8' });
    if (probe.status === 0) return bin;
  }
  throw new Error(
    'bake package android requires javac (JDK 11+) on PATH or JAVA_HOME to compile the feature entry class into classes.jar.',
  );
}

function collectFiles(root: string, base = root): string[] {
  const out: string[] = [];
  if (!existsSync(root)) return out;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full, base));
    else out.push(relative(base, full).replaceAll('\\', '/'));
  }
  return out.sort();
}

function compileFeatureClassesJar(work: string, androidPackage: string, product: string, packageId: string): Buffer {
  const javac = findJavac();
  const stubSrc = join(work, 'stub-src');
  const stubOut = join(work, 'stub-classes');
  const featSrc = join(work, 'feature-src');
  const featOut = join(work, 'feature-classes');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(stubOut, { recursive: true });
  mkdirSync(featOut, { recursive: true });

  const stubFiles: string[] = [];
  for (const [rel, content] of Object.entries(COMPILE_ONLY_STUBS)) {
    const full = join(stubSrc, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
    stubFiles.push(full);
  }
  const stubCompile = spawnSync(javac, ['--release', '11', '-d', stubOut, ...stubFiles], { encoding: 'utf8' });
  if (stubCompile.status !== 0) {
    throw new Error(
      `bake package android: failed to compile runtime stubs:\n${stubCompile.stderr || stubCompile.stdout}`,
    );
  }

  const pkgPath = androidPackage.replaceAll('.', '/');
  const entryFile = join(featSrc, pkgPath, `${product}.java`);
  mkdirSync(dirname(entryFile), { recursive: true });
  writeFileSync(entryFile, androidFeatureEntryJava(androidPackage, product, packageId));

  const featCompile = spawnSync(javac, ['--release', '11', '-cp', stubOut, '-d', featOut, entryFile], {
    encoding: 'utf8',
  });
  if (featCompile.status !== 0) {
    throw new Error(
      `bake package android: failed to compile ${androidPackage}.${product}:\n${featCompile.stderr || featCompile.stdout}`,
    );
  }

  const jarEntries: Record<string, Buffer | string> = {
    'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\nCreated-By: bake package android\n',
  };
  for (const rel of collectFiles(featOut)) {
    jarEntries[rel] = readFileSync(join(featOut, rel));
  }
  return writeZip(jarEntries);
}

const BUNDLE_ASSET_FILES = [
  'app.hbc',
  'app.css',
  'frame.baked',
  'app.baked',
  'manifest.json',
  'THIRD_PARTY_NOTICES.txt',
  'THIRD_PARTY_NOTICES.json',
];

const BUNDLE_ASSET_DIRS = ['chunks', 'frames', 'assets', 'fonts'];

export interface BuildAndroidPackageOptions {
  pkg: PackageConfig;
  bundleDir: string;
  manifest: Record<string, any>;
  minSdk: number;
  permissions?: Pick<ResolvedPermissions, 'androidUsesPermissions' | 'androidUsesFeatures'>;
  work: string;
  outDir: string;
}

/**
 * Validate the feature before emitting the AAR and its matching POM.
 */
export function buildPackageAar({
  pkg,
  bundleDir,
  manifest,
  minSdk,
  permissions,
  work,
  outDir,
}: BuildAndroidPackageOptions): { aar: string; pom: string } {
  // The package ID is both a Java source literal and a single APK assets directory.
  if (!/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(pkg.id))
    throw new Error(`bake package android: invalid package id ${JSON.stringify(pkg.id)}`);
  const pomXml = androidFeaturePom(pkg, manifest.runtime.built);
  if (!existsSync(join(bundleDir, 'app.hbc'))) {
    throw new Error(`${bundleDir}/app.hbc is missing (hermesc did not run?)`);
  }
  const classesJar = compileFeatureClassesJar(work, pkg.android.package, pkg.name, pkg.id);
  const assetPrefix = `assets/bakenative/${pkg.id}`;
  const entries: Record<string, Buffer | string> = {
    'AndroidManifest.xml': androidFeatureManifestXml(pkg.android.package, minSdk, permissions),
    'R.txt': '',
    'proguard.txt': `-keep class ${pkg.android.package}.** { *; }\n`,
    'classes.jar': classesJar,
    [`${assetPrefix}/BakeNativePackage.json`]: JSON.stringify(manifest, null, 2) + '\n',
  };
  for (const file of BUNDLE_ASSET_FILES) {
    const full = join(bundleDir, file);
    if (existsSync(full)) entries[`${assetPrefix}/${file}`] = readFileSync(full);
  }
  // Include locale frames, including the legacy app.<locale>.baked spelling.
  for (const file of readdirSync(bundleDir)) {
    if (/^(?:frame|app)\.[a-zA-Z0-9-]+\.baked$/.test(file)) {
      entries[`${assetPrefix}/${file}`] = readFileSync(join(bundleDir, file));
    }
  }
  for (const dir of BUNDLE_ASSET_DIRS) {
    const fullDir = join(bundleDir, dir);
    for (const rel of collectFiles(fullDir)) {
      if (dir === 'chunks' && !rel.endsWith('.hbc')) continue;
      if (dir === 'frames' && !rel.endsWith('.baked')) continue;
      entries[`${assetPrefix}/${dir}/${rel}`] = readFileSync(join(fullDir, rel));
    }
  }

  const aarBuf = writeZip(entries);
  const check = checkAar(aarBuf, pkg);
  if (!check.ok) {
    const detail = check.errors.map((e) => `[${e.code}] ${e.message} (fix: ${e.fix})`).join('\n  ');
    throw new Error(`bake package android: generated AAR failed checkAar:\n  ${detail}`);
  }

  mkdirSync(outDir, { recursive: true });
  const base = join(outDir, kebab(pkg.name));
  const aar = `${base}.aar`;
  const pom = `${base}.pom`;
  writeFileSync(aar, aarBuf);
  writeFileSync(pom, pomXml);
  return { aar, pom };
}
