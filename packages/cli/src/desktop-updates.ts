// Desktop update contracts:
//   1. `BakeNativePackage.json` embedded in packaged desktop apps so `bake release check --against`
//      verifies OTA bundle compatibility against shipped macOS `.app` and Windows folders.
//   2. Versioned desktop update feed manifest (`latest-mac.json` / `latest-windows.json`) covering
//      both OTA bundle updates (compatible with the installed native binary) and full native
//      installer updates (`.dmg`, `-setup.exe`, `.msix`) when the native shell or runtime changes.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import {
  FIRST_PARTY_MODULES,
  RUNTIME_PROVIDES,
  defaultRuntimeRange,
  heldIntl,
  type IntlPlan,
} from '@bake-native/compiler';
import type { ResolvedPermissions } from '@bake-native/codegen';
import { COMPAT } from './compat.js';
import type { DesktopTarget } from './desktop-host-plan.ts';
import { declaredPermissions } from './installed-permissions.ts';
import { RUNTIME_VERSION } from './package.js';

export interface ResolvedDesktopUpdates {
  /** HTTPS base URL where release artifacts and update manifests are published (trailing slash trimmed). */
  url: string;
  /** Release channel (default: `'stable'`). */
  channel: string;
  /** Optional public key or key fingerprint used by the app's updater to verify signatures. */
  pubKey?: string;
  /** Output filename for the emitted update manifest (default: `latest-mac.json` or `latest-windows.json`). */
  manifest: string;
}

export interface DesktopBundleManifestInput {
  hostProtocol?: number;
  batchDigest?: string;
  hermesBytecode?: number;
  intl?: IntlPlan;
  requires?: {
    modules?: string[];
    nativeModules?: string[];
    native?: Record<string, string>;
    views?: Record<string, string>;
    permissions?: string[];
  };
}

export interface DesktopPackageManifest {
  format: 2;
  name: string;
  id: string;
  version: string;
  platform: DesktopTarget;
  arch: string;
  runtime: { built: string; range: string };
  requires: string[];
  provides: {
    package: string;
    nativeBuild: number;
    native: Record<string, string>;
    hermesBytecode: number;
    modules: string[];
    views: Record<string, string>;
    registryViews: readonly string[];
    permissions?: string[];
    intl: IntlPlan;
    runtime: typeof RUNTIME_PROVIDES;
  };
}

/**
 * Build the `BakeNativePackage.json` embedded inside a packaged desktop app
 * (`Contents/Resources/BakeNativePackage.json` on macOS, `BakeNativePackage.json` on Windows).
 * Compatible with `bake release check <bundle> --against <MyApp.app | windows-dir>`.
 */
export function buildDesktopPackageManifest({
  id,
  name,
  version,
  target,
  arch,
  bundleManifest,
  permissions,
  linkedNative = {},
  linkedViews = {},
  registryViews = [],
  nativeBuild = 0,
}: {
  id: string;
  name: string;
  version: string;
  target: DesktopTarget;
  arch: string;
  bundleManifest?: DesktopBundleManifestInput | null;
  /** What bake.config.ts names. An update can use that later; what today's bundle uses gives the app nothing. */
  permissions?: ResolvedPermissions;
  /** The member signatures of every module in the binary, called by the bundle or not. */
  linkedNative?: Readonly<Record<string, string>>;
  /** The spec signatures of every view in the binary, rendered by the bundle or not. */
  linkedViews?: Readonly<Record<string, string>>;
  /** The views of `native/<name>` in the binary. */
  registryViews?: readonly string[];
  nativeBuild?: number;
}): DesktopPackageManifest {
  const perms = declaredPermissions(target, permissions);
  return {
    format: 2,
    name,
    id,
    version,
    platform: target,
    arch,
    runtime: {
      built: RUNTIME_VERSION,
      range: defaultRuntimeRange(RUNTIME_VERSION),
    },
    requires: [],
    provides: {
      package: id,
      nativeBuild,
      native: Object.fromEntries(
        Object.entries({ ...linkedNative, ...bundleManifest?.requires?.native }).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
      hermesBytecode: bundleManifest?.hermesBytecode ?? COMPAT.hermes.bytecode,
      modules: [...FIRST_PARTY_MODULES],
      views: Object.fromEntries(
        Object.entries({ ...linkedViews, ...bundleManifest?.requires?.views }).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
      registryViews,
      ...(perms.length ? { permissions: perms } : {}),
      // The Intl APIs and languages compiled into the app, also when there are none.
      intl: heldIntl(bundleManifest?.intl),
      runtime: RUNTIME_PROVIDES,
    },
  };
}

export type DesktopNativeArtifactFormat = 'dmg' | 'app' | 'nsis' | 'msix' | 'zip';

export interface DesktopUpdateNativeArtifact {
  fileName: string;
  format: DesktopNativeArtifactFormat;
  sha256: string;
  size: number;
  url: string;
}

export interface DesktopUpdateManifest {
  schemaVersion: 1;
  appId: string;
  name: string;
  version: string;
  channel: string;
  target: DesktopTarget;
  arch: string;
  pubDate: string;
  minimumSystemVersion?: string;
  pubKey?: string;
  ota: {
    runtimeVersion: string;
    hostProtocol: number;
    hermesBytecode: number;
    bundleSha256?: string;
    manifestSha256?: string;
    manifestUrl: string;
  };
  native?: DesktopUpdateNativeArtifact;
  artifacts?: DesktopUpdateNativeArtifact[];
}

export function fileSha256(filePath: string): { sha256: string; size: number } {
  const buf = readFileSync(filePath);
  return {
    sha256: createHash('sha256').update(buf).digest('hex'),
    size: statSync(filePath).size,
  };
}

/**
 * Construct the versioned desktop release update feed manifest (`latest-mac.json` / `latest-windows.json`).
 * Pure function so tests can verify exact contract fields without touching the network or disk.
 */
export function buildDesktopUpdateManifest({
  appId,
  name,
  version,
  target,
  arch,
  updates,
  minimumSystemVersion,
  bundleManifest,
  bundleSha256,
  manifestSha256,
  nativeArtifacts = [],
  pubDate = new Date().toISOString(),
}: {
  appId: string;
  name: string;
  version: string;
  target: DesktopTarget;
  arch: string;
  updates: ResolvedDesktopUpdates;
  minimumSystemVersion?: string;
  bundleManifest?: DesktopBundleManifestInput | null;
  bundleSha256?: string;
  manifestSha256?: string;
  nativeArtifacts?: readonly { filePath: string; format: DesktopNativeArtifactFormat; sha256: string; size: number }[];
  pubDate?: string;
}): DesktopUpdateManifest {
  const base = updates.url.replace(/\/+$/, '');
  const artifacts: DesktopUpdateNativeArtifact[] = nativeArtifacts.map((a) => {
    const fileName = basename(a.filePath);
    return {
      fileName,
      format: a.format,
      sha256: a.sha256,
      size: a.size,
      url: `${base}/${encodeURIComponent(fileName)}`,
    };
  });
  return {
    schemaVersion: 1,
    appId,
    name,
    version,
    channel: updates.channel,
    target,
    arch,
    pubDate,
    ...(minimumSystemVersion ? { minimumSystemVersion } : {}),
    ...(updates.pubKey ? { pubKey: updates.pubKey } : {}),
    ota: {
      runtimeVersion: RUNTIME_VERSION,
      hostProtocol: bundleManifest?.hostProtocol ?? COMPAT.hostProtocol,
      hermesBytecode: bundleManifest?.hermesBytecode ?? COMPAT.hermes.bytecode,
      ...(bundleSha256 ? { bundleSha256 } : {}),
      ...(manifestSha256 ? { manifestSha256 } : {}),
      manifestUrl: `${base}/ota/${target}/${encodeURIComponent(version)}/manifest.json`,
    },
    ...(artifacts[0] ? { native: artifacts[0] } : {}),
    ...(artifacts.length > 1 ? { artifacts } : {}),
  };
}
