import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { ANDROID_MIN_SDK } from '@bake-native/codegen';
import { mergeComponents, NOTICES_JSON, placedAt, readNoticesJson, writeOutputNotices } from './notices.ts';
import {
  buildAppXCFramework,
  buildPackageXCFramework,
  packageSwift,
  productName,
  run as runTool,
  runtimeNoticeFiles,
  TARGET_SLICES,
  zipForSwiftPM,
} from './xcframework.ts';
import { buildPackageAar } from './build-android-package.ts';
import type { IntlUse } from './build-checks.ts';
import { missingIntlMessage } from './missing-intl-library.ts';
import { packageRoot as here } from './toolchain.js';
import { packageManifest } from './package.js';
import { COMPAT } from './compat.js';
import { materializeAppleRuntime } from './apple-runtime.ts';
import type { PackageConfig } from './package.js';

export interface AppPackageOutput {
  target: string;
  ms: number;
  product: string;
  id: string;
  xcframework?: string;
  aar?: string;
  pom?: string;
  swiftPackage?: string;
  androidPackage?: string;
  manifest: string;
  runtime?: string;
  nativeMembers: number;
  nativeBuild: number;
}

export async function applePackageRuntime(opts: Record<string, any>): Promise<string> {
  if (opts.runtime) return opts.runtime;
  if (!existsSync(join(here, '../../tools/build-xcframework/build.ts')))
    return join(materializeAppleRuntime(opts.root).dir, 'BakeNative.xcframework');
  return (await runtimeTools('bake package ios')).buildRuntime({
    log: opts.json ? () => {} : console.log,
    slices: ['ios', 'ios-sim'],
  });
}

export async function writeAppPackages(
  opts: Record<string, any>,
  packages: Record<string, PackageConfig>,
  report: { targets: Record<string, { ok: boolean; intlUses?: IntlUse[] }> },
): Promise<Record<string, AppPackageOutput>> {
  const outputs: Record<string, AppPackageOutput> = {};
  for (const target of opts.targets) {
    const pkg = packages[target];
    const t0 = performance.now();
    const bundleDir = join(opts.out, target);
    const bundleManifest = JSON.parse(readFileSync(join(bundleDir, 'manifest.json'), 'utf8'));
    const manifest = packageManifest(pkg, bundleManifest, opts.permissions?.declared);
    const outDir = join(opts.out, `${target}-package`);
    rmSync(outDir, { recursive: true, force: true });
    // A feature package has no place for the app's Intl library yet, and the host cannot supply it.
    // The package of an earlier build is gone by now, so nobody ships that one by mistake.
    if (target === 'android' && bundleManifest.intl)
      throw new Error(
        missingIntlMessage(
          { apis: bundleManifest.intl.apis, library: 'libbakeapp-intl.so' },
          report.targets[target].intlUses,
        ),
      );
    mkdirSync(outDir, { recursive: true });
    const manifestPath = join(outDir, 'BakeNativePackage.json');
    if (target === 'android') {
      const { aar, pom } = buildPackageAar({
        pkg,
        bundleDir,
        manifest,
        minSdk: opts.androidMinSdk ?? ANDROID_MIN_SDK,
        permissions: opts.permissions,
        work: join(opts.root, '.bake/package', target),
        outDir,
      });
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
      outputs[target] = {
        target,
        ms: performance.now() - t0,
        product: pkg.name,
        id: manifest.id,
        aar,
        pom,
        androidPackage: pkg.android.package,
        manifest: manifestPath,
        nativeMembers: Object.keys(manifest.provides.native).length,
        nativeBuild: manifest.provides.nativeBuild,
      };
      continue;
    }
    const views = Object.keys(bundleManifest.requires?.views ?? {});
    // The view's JSI glue calls the core's C ABI and JSI, which the separate runtime framework a
    // package links against keeps hidden (docs/design/native-views.md §6): refuse, do not ship a
    // package whose views would be missing at run time.
    if (views.length)
      throw new Error(
        `bake package ios: native views (${views.join(', ')}) are not packaged yet: the runtime framework does not export the C ABI their JSI glue calls. Instead: bake package spm --embed-runtime`,
      );
    const runtime = await applePackageRuntime(opts);
    const xcf = await buildPackageXCFramework({
      product: pkg.name,
      target,
      bundleDir,
      runtime,
      manifest,
      modulesDir: pkg.modulesDir,
      specs: pkg.specs,
      assetsDir: existsSync(join(opts.root, 'assets')) ? join(opts.root, 'assets') : null,
      work: join(opts.root, '.bake/package', target),
      outDir,
      version: pkg.version,
      modules: manifest.provides.modules,
    });
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    const swiftPackage = join(outDir, 'Package.swift');
    await runTool('ditto', [runtime, join(outDir, 'BakeNative.xcframework')]);
    writeFileSync(swiftPackage, packageSwift({ product: pkg.name, target, names: [pkg.name, 'BakeNative'] }));
    outputs[target] = {
      target,
      swiftPackage,
      ms: performance.now() - t0,
      product: pkg.name,
      id: manifest.id,
      xcframework: xcf,
      manifest: manifestPath,
      runtime,
      nativeMembers: Object.keys(manifest.provides.native).length,
      nativeBuild: manifest.provides.nativeBuild,
    };
  }
  return outputs;
}

// ---------------------------------------------------------------- xcframework

/** The runtime builder lives in the monorepo (it compiles native/); published CLIs take --runtime. */
export async function runtimeTools(command = 'bake package spm'): Promise<any> {
  const builder = join(here, '../../tools/build-xcframework/build.ts');
  if (!existsSync(builder)) {
    throw new Error(`${command} needs BakeNative.xcframework: pass --runtime <path> or set BAKE_RUNTIME_XCFRAMEWORK`);
  }
  return import(builder);
}

/** The notices of the runtime --embed-runtime compiles into `product` (one part per slice). */
async function embeddedRuntimeNotices(slices: string[], product: string): Promise<any[]> {
  const tool = join(here, '../../tools/release/third-party.ts');
  if (!existsSync(tool)) throw new Error('--embed-runtime needs a BakeNative checkout (tools/release/third-party.ts)');
  const { runtimeComponents, RUNTIME_TRIPLES } = await import(pathToFileURL(tool).href);
  const triple: Record<string, string> = {
    ios: 'aarch64-apple-ios',
    'ios-sim': 'aarch64-apple-ios-sim',
  };
  return [
    runtimeComponents('apple', {
      triples: slices.map((s) => triple[s]).filter((t) => RUNTIME_TRIPLES.apple.includes(t)),
      where: `${product}.xcframework`,
    }),
  ];
}

/** dist/<target>-spm for one built native target. */
export async function packageXCFramework(opts: Record<string, any>, target: string, runtime: string) {
  const t0 = performance.now();
  let raw = opts.name;
  if (!raw) {
    const pkg = join(opts.root, 'package.json');
    raw = (existsSync(pkg) && JSON.parse(readFileSync(pkg, 'utf8')).name?.split('/').pop()) || basename(opts.root);
  }
  const product = productName(raw);
  const spm = join(opts.out, `${target}-spm`);
  rmSync(spm, { recursive: true, force: true });
  mkdirSync(spm, { recursive: true });
  const version = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).version;
  const tools = opts.embedRuntime ? await runtimeTools() : null;
  const bundleManifest = JSON.parse(readFileSync(join(opts.out, target, 'manifest.json'), 'utf8'));
  await buildAppXCFramework({
    product,
    target,
    bundleDir: join(opts.out, target),
    runtime,
    version,
    modules: bundleManifest.requires?.modules ?? [],
    views: Object.keys(bundleManifest.requires?.views ?? {}),
    embedRuntime: tools?.stageRuntime,
    work: join(opts.root, '.bake/xcframework', target),
    outDir: spm,
  });
  const names = [product];
  if (!opts.embedRuntime) {
    await runTool('ditto', [runtime, join(spm, 'BakeNative.xcframework')]);
    names.push('BakeNative');
  }
  // The package's third-party notices (the bundle's and the runtime's), at its root: the runtime
  // xcframework carries its own in each framework; an embedded runtime is staged from this
  // checkout's sources, whose inventory tools/release/third-party.ts makes the same way.
  const slices = (TARGET_SLICES as Record<string, string[]>)[target];
  const runtimeParts = opts.embedRuntime
    ? await embeddedRuntimeNotices(slices, product)
    : runtimeNoticeFiles(runtime, slices).map(({ framework, file }: { framework: string; file: string }) =>
        placedAt(readNoticesJson(file), `BakeNative.xcframework (${framework})`),
      );
  writeOutputNotices(spm, {
    title: `${product} Swift package (${target})`,
    generator: `bake package spm (@bake-native/core ${COMPAT['@bake-native/core']})`,
    components: mergeComponents(readNoticesJson(join(opts.out, target, NOTICES_JSON)), ...runtimeParts),
  });
  writeFileSync(join(spm, 'Package.swift'), packageSwift({ product, target, names }));
  const checksums: Record<string, string> = {};
  for (const name of names) {
    if (name === 'BakeNative') {
      // Zipped once next to the cached runtime: one runtime zip (one checksum) for every package.
      const { zip, checksum } = await zipForSwiftPM(runtime, { reuse: true });
      cpSync(zip, join(spm, 'BakeNative.xcframework.zip'));
      checksums[name] = checksum;
    } else {
      checksums[name] = (await zipForSwiftPM(join(spm, `${name}.xcframework`))).checksum;
    }
  }
  const baseURL = opts.remoteURL ?? `https://example.com/${product}/${version}`;
  writeFileSync(
    join(spm, 'Package.remote.swift'),
    packageSwift({ product, target, names, remote: { baseURL, checksums } }),
  );
  return { dir: spm, product, names, checksums, baseURL, ms: performance.now() - t0 };
}
