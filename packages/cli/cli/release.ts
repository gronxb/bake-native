import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { object, or } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { withDefault } from '@optique/core/modifiers';
import type { InferValue } from '@optique/core/parser';
import { argument, command, constant, flag, option } from '@optique/core/primitives';
import { string } from '@optique/core/valueparser';
import { bundleFilesCheck } from '../src/bundle-files.ts';
import { releaseCheck } from '@bake-native/compiler';
import { aarPackageManifest } from '../src/aar-check.js';
import { hostSupplied, missingViews, packagedTarget, releaseWarnings } from '../src/release-warnings.ts';
import { releaseFingerprint, releaseFingerprintCommand } from './fingerprint.ts';

const releaseCheckCmd = command(
  'check',
  object({
    command: constant('release check'),
    bundle: argument(string({ metavar: 'BUNDLE' }), {
      description: message`Built bundle directory (also verifies file hashes and .baked/.hbc pairing) or a manifest.json file.`,
    }),
    against: option('--against', string({ metavar: 'PACKAGE' }), {
      description: message`Installed app package (.xcframework, .framework, .app, .aar, .apk, directory, or BakeNativePackage.json) to check against.`,
    }),
    json: withDefault(flag('--json', { description: message`Print the compatibility report as JSON.` }), false),
  }),
  { brief: message`Check a bundle against the installed app package.` },
);

export const release = command('release', or(releaseCheckCmd, releaseFingerprint), {
  brief: message`Verify OTA release compatibility and compute OTA fingerprints.`,
});

function parseJsonObject(text: string, label: string): Record<string, any> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e: any) {
    throw new Error(`bake release check: invalid JSON in ${label}: ${e.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`bake release check: expected a JSON object in ${label}`);
  }
  return parsed as Record<string, any>;
}

/**
 * A package manifest from an xcframework, a framework, a resource directory, an Android package
 * AAR or app APK (assets/bakenative/<id>/BakeNativePackage.json) or the file itself.
 */
function readPackageManifest(path: string, packageId?: string): Record<string, any> {
  const abs = resolve(path);
  if (!existsSync(abs)) throw new Error(`bake release check: package not found: ${path}`);
  const st = statSync(abs);
  if (/\.(aar|apk)$/i.test(abs)) {
    if (!st.isFile()) throw new Error(`bake release check: expected an .aar or .apk file at ${path}`);
    let m: unknown;
    try {
      m = aarPackageManifest(readFileSync(abs), packageId);
    } catch (e: any) {
      throw new Error(`bake release check: failed to read ${path}: ${e.message}`);
    }
    if (!m) {
      throw new Error(`bake release check: no assets/bakenative/<id>/BakeNativePackage.json in ${path}`);
    }
    if (typeof m !== 'object' || Array.isArray(m))
      throw new Error(`bake release check: invalid BakeNativePackage.json inside ${path}`);
    return m as Record<string, any>;
  }
  const candidates = [
    abs,
    join(abs, 'BakeNativePackage.json'),
    join(abs, 'Contents/Resources/BakeNativePackage.json'),
    join(abs, 'BakeNativeApp/BakeNativePackage.json'),
    join(abs, 'Resources/BakeNativeApp/BakeNativePackage.json'),
    join(abs, 'Versions/Current/Resources/BakeNativeApp/BakeNativePackage.json'),
  ];
  if (/\.xcframework$/i.test(abs) && st.isDirectory()) {
    for (const slice of readdirSync(abs)) {
      const sliceDir = join(abs, slice);
      if (!statSync(sliceDir).isDirectory()) continue;
      for (const entry of readdirSync(sliceDir)) {
        if (!entry.endsWith('.framework')) continue;
        const fw = join(sliceDir, entry);
        candidates.push(
          join(fw, 'BakeNativeApp/BakeNativePackage.json'),
          join(fw, 'Resources/BakeNativeApp/BakeNativePackage.json'),
          join(fw, 'Versions/Current/Resources/BakeNativeApp/BakeNativePackage.json'),
        );
      }
    }
  }
  const file = candidates.find((c) => existsSync(c) && statSync(c).isFile());
  if (!file) throw new Error(`bake release check: no BakeNativePackage.json in ${path}`);
  return parseJsonObject(readFileSync(file, 'utf8'), file);
}

/**
 * bake release check <bundle dir> --against <package>: the CI gate before an OTA release. The
 * bundle's `requires` against the package's `provides` (its native modules and the runtime it
 * was packaged with; the rules are in bundle-compat.ts of the compiler). Given
 * the bundle directory, also that its files are one build's (bundle-files.ts): app.hbc, app.baked
 * and app.css as manifest.json lists them, and app.baked baked from this app.hbc.
 */
export function releaseCommand(o: InferValue<typeof release>) {
  if (o.command === 'release fingerprint') return releaseFingerprintCommand(o);
  const bundlePath = resolve(o.bundle);
  if (!existsSync(bundlePath)) throw new Error(`bake release check: bundle not found: ${o.bundle}`);
  const isDir = statSync(bundlePath).isDirectory();
  const manifestFile = isDir ? join(bundlePath, 'manifest.json') : bundlePath;
  if (!existsSync(manifestFile)) throw new Error(`bake release check: manifest.json not found in ${o.bundle}`);
  const bundle = parseJsonObject(readFileSync(manifestFile, 'utf8'), manifestFile);
  const installed = readPackageManifest(
    o.against,
    typeof bundle.requires?.package === 'string' ? bundle.requires.package : undefined,
  );
  const platform = packagedTarget(o.against, installed);
  const pkg: Record<string, any> = { ...installed, platform };
  const compat = releaseCheck(bundle, pkg);
  const files = isDir ? bundleFilesCheck(bundlePath, bundle) : [];
  const reasons = [...compat.reasons, ...missingViews(bundle, pkg), ...files];
  const warnings = releaseWarnings(bundle, pkg);
  if (bundle.target && !platform)
    warnings.push(
      `cannot compare the target: ${o.against} does not say which one it is for. Check that it is the ${bundle.target} app`,
    );
  const fromHost = hostSupplied(bundle, pkg);
  const result = {
    ok: reasons.length === 0,
    reasons,
    ...(warnings.length ? { warnings } : {}),
    ...(fromHost.length ? { hostSupplied: fromHost } : {}),
  };
  const pkgLabel = [pkg.name ?? pkg.id ?? '(unknown package)', pkg.version ?? ''].filter(Boolean).join(' ');
  if (o.json) {
    process.stdout.write(
      JSON.stringify({ ...result, package: pkg.id ?? null, packageVersion: pkg.version ?? null }) + '\n',
    );
  } else if (result.ok) {
    console.log(
      `✓ ${relative(process.cwd(), manifestFile)} runs in ${pkgLabel}${pkg.id ? ` (${pkg.id})` : ''}: everything it requires is provided`,
    );
  } else {
    console.log(
      `✗ ${relative(process.cwd(), manifestFile)} must not ship to ${pkgLabel} (it could call something that this app does not have):`,
    );
    for (const r of result.reasons) console.log(`    ${r}`);
  }
  if (!o.json && fromHost.length)
    console.log(
      `  The host app must have registered ${fromHost.join(', ')}. The package does not hold their native code.`,
    );
  if (!o.json) for (const w of warnings) console.log(`  ! ${w}`);
  process.exitCode = result.ok ? 0 : 1;
}
