// Pure logic for desktop code signing, notarization, entitlements, and Windows MSIX packaging.
// All command argument assembly, validation, and manifest/plist generation live here so they are
// 100% unit-testable without certificates, Apple credentials, or Windows SDK tools.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const xml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

// --------------------------------------------------------------------------- macOS signing & notarization

export interface ResolvedMacSigning {
  /** Signing identity (e.g. `Developer ID Application: Acme (TEAMID)`). Omit to read from env or fall back to ad-hoc `-`. */
  identity?: string;
  /** Path to a custom entitlements `.plist` file. */
  entitlements?: string;
  /** Enable Hardened Runtime (`--options runtime`). Defaults to `true` for non-ad-hoc signing. */
  hardenedRuntime: boolean;
  /** Include a secure Apple timestamp (`--timestamp`). Defaults to `true` for non-ad-hoc signing. */
  timestamp: boolean;
}

export interface ResolvedMacNotarize {
  /** Keychain profile created via `xcrun notarytool store-credentials`. */
  keychainProfile?: string;
  /** Apple ID email (paired with `teamId` and password env var). */
  appleId?: string;
  /** 10-character Apple Developer Team ID. */
  teamId?: string;
  /** Environment variable holding the app-specific password (default: `BAKE_APPLE_PASSWORD`). */
  passwordEnv: string;
  /** Path to App Store Connect API `.p8` key file. */
  apiKey?: string;
  /** App Store Connect API Key ID. */
  apiKeyId?: string;
  /** App Store Connect API Issuer UUID. */
  apiIssuer?: string;
}

export interface MacSigningPlan {
  identity: string;
  adHoc: boolean;
  hardenedRuntime: boolean;
  timestamp: boolean;
  entitlementsPath?: string;
}

export type MacNotarizeAuth =
  | { mode: 'keychain-profile'; profile: string }
  | { mode: 'apple-id'; appleId: string; teamId: string; password: string }
  | { mode: 'api-key'; keyPath: string; keyId: string; issuer: string };

/**
 * Default hardened-runtime entitlements for a macOS BakeNative GPUI + Hermes app.
 * Grants JIT / unsigned executable memory only when explicitly requested; by default enables
 * hardened runtime cleanly with network client access for `fetch` / `WebSocket`.
 */
export function renderDefaultMacEntitlementsPlist(
  /** More keys to set to true: those of the app's permissions. */
  extra: readonly string[] = [],
): string {
  const entries: Record<string, boolean | string | readonly string[]> = {
    'com.apple.security.cs.allow-jit': true,
    'com.apple.security.cs.allow-unsigned-executable-memory': true,
    'com.apple.security.network.client': true,
    ...Object.fromEntries(extra.map((key) => [key, true])),
  };
  const body = Object.entries(entries)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, val]) => {
      if (typeof val === 'boolean') return `  <key>${xml(key)}</key>\n  <${val ? 'true' : 'false'}/>`;
      if (typeof val === 'string') return `  <key>${xml(key)}</key>\n  <string>${xml(val)}</string>`;
      return `  <key>${xml(key)}</key>\n  <array>\n${val.map((item) => `    <string>${xml(item)}</string>`).join('\n')}\n  </array>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}
</dict>
</plist>
`;
}

/**
 * Resolve the effective macOS signing plan from config + environment.
 * - No `signing` config and no `notarize`: defaults to ad-hoc (`-`), unless `BAKE_MAC_SIGN_IDENTITY` / `APPLE_SIGNING_IDENTITY` is set.
 * - Explicit `signing` config or `notarize`: requires a non-ad-hoc Developer ID identity (fails closed if missing).
 */
export function resolveMacSigningPlan({
  signing,
  notarize,
  env = process.env,
}: {
  signing?: ResolvedMacSigning;
  notarize?: ResolvedMacNotarize;
  env?: NodeJS.ProcessEnv;
}): MacSigningPlan {
  const envIdentity = env.BAKE_MAC_SIGN_IDENTITY?.trim() || env.APPLE_SIGNING_IDENTITY?.trim() || undefined;
  const rawIdentity = signing?.identity?.trim() || envIdentity;

  if (!rawIdentity) {
    if (signing || notarize) {
      throw new Error(
        'macOS code signing requires a signing identity. Set `signing.identity` in bake.config.ts ' +
          'or export BAKE_MAC_SIGN_IDENTITY (or APPLE_SIGNING_IDENTITY), e.g. "Developer ID Application: Acme Inc (TEAMID)".',
      );
    }
    return {
      identity: '-',
      adHoc: true,
      hardenedRuntime: false,
      timestamp: false,
    };
  }

  const adHoc = rawIdentity === '-';
  if (adHoc && notarize) {
    throw new Error(
      'macOS notarization cannot be used with ad-hoc signing (`identity: "-"`). ' +
        'Configure a Developer ID Application signing identity.',
    );
  }

  const hardenedRuntime = adHoc ? false : (signing?.hardenedRuntime ?? true);
  if (notarize && !hardenedRuntime) {
    throw new Error('macOS notarization requires Hardened Runtime (`signing.hardenedRuntime: true`).');
  }
  const timestamp = adHoc ? false : (signing?.timestamp ?? true);
  if (notarize && !timestamp) {
    throw new Error('macOS notarization requires a secure timestamp (`signing.timestamp: true`).');
  }

  return {
    identity: rawIdentity,
    adHoc,
    hardenedRuntime,
    timestamp,
    entitlementsPath: signing?.entitlements,
  };
}

/** Build `codesign` arguments for a single macOS Mach-O binary, framework, `.app`, or `.dmg`. */
export function macCodesignArgs({
  targetPath,
  plan,
  includeEntitlements = false,
  entitlementsFile,
  deep = false,
}: {
  targetPath: string;
  plan: MacSigningPlan;
  includeEntitlements?: boolean;
  entitlementsFile?: string;
  deep?: boolean;
}): string[] {
  const args = ['--force'];
  if (deep && plan.adHoc) args.push('--deep');
  if (!plan.adHoc) {
    if (plan.hardenedRuntime) args.push('--options', 'runtime');
    if (plan.timestamp) args.push('--timestamp');
    const ent = entitlementsFile ?? plan.entitlementsPath;
    if (includeEntitlements && ent) args.push('--entitlements', ent);
  }
  args.push('--sign', plan.identity, targetPath);
  return args;
}

/**
 * List nested binaries inside `Contents/Frameworks` (`.dylib` and `.framework` bundles) that must be
 * signed before the outer `.app` bundle (Apple's recommended inside-out signing order).
 */
export function macNestedSignTargets(appBundlePath: string): string[] {
  const frameworksDir = join(appBundlePath, 'Contents', 'Frameworks');
  if (!existsSync(frameworksDir)) return [];
  const targets: string[] = [];
  for (const entry of readdirSync(frameworksDir).sort()) {
    const full = join(frameworksDir, entry);
    const st = statSync(full);
    if (entry.endsWith('.framework') && st.isDirectory()) {
      targets.push(full);
    } else if ((entry.endsWith('.dylib') || entry.endsWith('.so')) && st.isFile()) {
      targets.push(full);
    }
  }
  return targets;
}

/** Resolve macOS notarization credentials from config and environment variables (fails closed if incomplete). */
export function resolveMacNotarizeAuth(
  config: ResolvedMacNotarize,
  env: NodeJS.ProcessEnv = process.env,
): MacNotarizeAuth {
  const profile = config.keychainProfile?.trim() || env.BAKE_NOTARY_PROFILE?.trim();
  if (profile) {
    return { mode: 'keychain-profile', profile };
  }

  const keyPath = config.apiKey?.trim() || env.BAKE_APPLE_API_KEY?.trim();
  const keyId = config.apiKeyId?.trim() || env.BAKE_APPLE_API_KEY_ID?.trim();
  const issuer = config.apiIssuer?.trim() || env.BAKE_APPLE_API_ISSUER?.trim();
  if (keyPath || keyId || issuer) {
    const missing = [
      !keyPath && 'apiKey (or BAKE_APPLE_API_KEY)',
      !keyId && 'apiKeyId (or BAKE_APPLE_API_KEY_ID)',
      !issuer && 'apiIssuer (or BAKE_APPLE_API_ISSUER)',
    ].filter(Boolean);
    if (missing.length) {
      throw new Error(`macOS notarization with App Store Connect API key is missing: ${missing.join(', ')}.`);
    }
    return { mode: 'api-key', keyPath: keyPath!, keyId: keyId!, issuer: issuer! };
  }

  const appleId = config.appleId?.trim() || env.BAKE_APPLE_ID?.trim();
  const teamId = config.teamId?.trim() || env.BAKE_APPLE_TEAM_ID?.trim();
  const passwordEnv = config.passwordEnv || 'BAKE_APPLE_PASSWORD';
  const password = env[passwordEnv]?.trim();
  if (appleId || teamId || password) {
    const missing = [
      !appleId && 'appleId (or BAKE_APPLE_ID)',
      !teamId && 'teamId (or BAKE_APPLE_TEAM_ID)',
      !password && `app-specific password in $${passwordEnv}`,
    ].filter(Boolean);
    if (missing.length) {
      throw new Error(`macOS notarization with Apple ID is missing: ${missing.join(', ')}.`);
    }
    return { mode: 'apple-id', appleId: appleId!, teamId: teamId!, password: password! };
  }

  throw new Error(
    'macOS notarization requires credentials. Configure `notarize.keychainProfile` (or BAKE_NOTARY_PROFILE), ' +
      'Apple ID credentials (`appleId`, `teamId`, and $BAKE_APPLE_PASSWORD), ' +
      'or App Store Connect API key credentials (`apiKey`, `apiKeyId`, `apiIssuer`).',
  );
}

/** Build `xcrun notarytool submit ... --wait` arguments. */
export function macNotarytoolSubmitArgs(artifactPath: string, auth: MacNotarizeAuth): string[] {
  const args = ['notarytool', 'submit', artifactPath, '--wait'];
  if (auth.mode === 'keychain-profile') {
    args.push('--keychain-profile', auth.profile);
  } else if (auth.mode === 'api-key') {
    args.push('--key', auth.keyPath, '--key-id', auth.keyId, '--issuer', auth.issuer);
  } else {
    args.push('--apple-id', auth.appleId, '--team-id', auth.teamId, '--password', auth.password);
  }
  return args;
}

/** Build `xcrun stapler staple <artifact>` arguments. */
export function macStaplerArgs(artifactPath: string, action: 'staple' | 'validate' = 'staple'): string[] {
  return ['stapler', action, artifactPath];
}

// --------------------------------------------------------------------------- Windows Authenticode signing

export type WindowsDigestAlgorithm = 'sha256' | 'sha384' | 'sha512';

export interface ResolvedWindowsSigning {
  certificateFile?: string;
  certificatePasswordEnv: string;
  certificateSha1?: string;
  certificateSubjectName?: string;
  digestAlgorithm: WindowsDigestAlgorithm;
  timestampUrl?: string;
  description?: string;
  descriptionUrl?: string;
  /** Custom signing command template (e.g. `['azuresigntool', 'sign', ..., '{file}']`) for cloud HSM / Trusted Signing. */
  signCommand?: string[];
}

export type WindowsSigningPlan =
  | {
      mode: 'custom';
      command: string[];
    }
  | {
      mode: 'signtool';
      auth:
        | { kind: 'pfx'; file: string; password?: string }
        | { kind: 'sha1'; thumbprint: string }
        | { kind: 'subject'; subjectName: string };
      digestAlgorithm: WindowsDigestAlgorithm;
      timestampUrl?: string;
      description?: string;
      descriptionUrl?: string;
    };

export const DEFAULT_WINDOWS_TIMESTAMP_URL = 'http://timestamp.digicert.com';

/** Resolve a Windows Authenticode signing plan from config + environment variables (fails closed if misconfigured). */
export function resolveWindowsSigningPlan(
  config: ResolvedWindowsSigning,
  env: NodeJS.ProcessEnv = process.env,
): WindowsSigningPlan {
  if (config.signCommand?.length) {
    if (!config.signCommand.some((part) => part.includes('{file}'))) {
      throw new Error('windows signing.signCommand must include the "{file}" placeholder.');
    }
    return { mode: 'custom', command: [...config.signCommand] };
  }

  const pfxFile = config.certificateFile?.trim() || env.BAKE_WINDOWS_CERT_FILE?.trim();
  const sha1 = config.certificateSha1?.trim() || env.BAKE_WINDOWS_CERT_SHA1?.trim();
  const subject = config.certificateSubjectName?.trim() || env.BAKE_WINDOWS_CERT_SUBJECT?.trim();
  const selected = [pfxFile && 'certificateFile', sha1 && 'certificateSha1', subject && 'certificateSubjectName'].filter(
    Boolean,
  );
  if (selected.length > 1) {
    throw new Error(
      `Windows signing accepts one certificate source at a time (got ${selected.join(', ')}).`,
    );
  }
  if (selected.length === 0) {
    throw new Error(
      'Windows code signing requires a certificate source: set `signing.certificateFile` (or BAKE_WINDOWS_CERT_FILE), ' +
        '`signing.certificateSha1` (or BAKE_WINDOWS_CERT_SHA1), `signing.certificateSubjectName`, or `signing.signCommand`.',
    );
  }

  const digestAlgorithm = config.digestAlgorithm ?? 'sha256';
  const timestampUrl = config.timestampUrl;

  if (pfxFile) {
    const passwordEnv = config.certificatePasswordEnv || 'BAKE_WINDOWS_CERT_PASSWORD';
    const password = env[passwordEnv];
    return {
      mode: 'signtool',
      auth: { kind: 'pfx', file: pfxFile, ...(password ? { password } : {}) },
      digestAlgorithm,
      timestampUrl,
      description: config.description,
      descriptionUrl: config.descriptionUrl,
    };
  }
  if (sha1) {
    return {
      mode: 'signtool',
      auth: { kind: 'sha1', thumbprint: sha1 },
      digestAlgorithm,
      timestampUrl,
      description: config.description,
      descriptionUrl: config.descriptionUrl,
    };
  }
  return {
    mode: 'signtool',
    auth: { kind: 'subject', subjectName: subject! },
    digestAlgorithm,
    timestampUrl,
    description: config.description,
    descriptionUrl: config.descriptionUrl,
  };
}

/** Build `signtool.exe sign` arguments for a PE executable or MSIX package. */
export function windowsSigntoolArgs(filePath: string, plan: Extract<WindowsSigningPlan, { mode: 'signtool' }>): string[] {
  const args = ['sign', '/fd', plan.digestAlgorithm];
  if (plan.auth.kind === 'pfx') {
    args.push('/f', plan.auth.file);
    if (plan.auth.password) args.push('/p', plan.auth.password);
  } else if (plan.auth.kind === 'sha1') {
    args.push('/sha1', plan.auth.thumbprint);
  } else {
    args.push('/n', plan.auth.subjectName);
  }
  if (plan.timestampUrl) {
    args.push('/tr', plan.timestampUrl, '/td', plan.digestAlgorithm);
  }
  if (plan.description) args.push('/d', plan.description);
  if (plan.descriptionUrl) args.push('/du', plan.descriptionUrl);
  args.push(filePath);
  return args;
}

/** Expand a custom Windows signing command template by replacing `{file}` with the target path. */
export function expandWindowsSignCommand(template: readonly string[], filePath: string): { cmd: string; args: string[] } {
  if (!template.length) throw new Error('windows signing.signCommand cannot be empty.');
  const expanded = template.map((part) => part.replaceAll('{file}', filePath));
  return { cmd: expanded[0], args: expanded.slice(1) };
}

/** Redact sensitive signing flags (`/p <password>`, `--password <password>`) before logging errors. */
export function redactSigningArgs(args: readonly string[]): string[] {
  const out = [...args];
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i] === '/p' || out[i] === '--password') {
      out[i + 1] = '***';
    }
  }
  return out;
}

// --------------------------------------------------------------------------- Windows MSIX packaging

export interface ResolvedMsixInstaller {
  identityName?: string;
  publisher: string;
  publisherDisplayName?: string;
  logo?: string;
  minVersion: string;
  maxVersionTested: string;
}

const MSIX_PUBLISHER_RE = /^(?:CN|O|OU|L|S|C)=[^,]+(?:\s*,\s*(?:CN|O|OU|L|S|C)=[^,]+)*$/;
const MSIX_IDENTITY_NAME_RE = /^[A-Za-z0-9.-]{3,50}$/;

/** Validate an X.500 distinguished name required by Windows MSIX `Identity/@Publisher` (e.g. `CN=Example Studio`). */
export function isValidMsixPublisher(publisher: string): boolean {
  return MSIX_PUBLISHER_RE.test(publisher.trim());
}

/** Validate a Windows MSIX `Identity/@Name` (3-50 ASCII letters, digits, dots, hyphens). */
export function isValidMsixIdentityName(name: string): boolean {
  return MSIX_IDENTITY_NAME_RE.test(name);
}

/** Generate `AppxManifest.xml` for a Windows x64 full-trust MSIX desktop package. */
export function generateAppxManifestXml({
  identityName,
  publisher,
  publisherDisplayName,
  version,
  displayName,
  description,
  executable,
  logoRelativePath = 'Assets\\StoreLogo.png',
  minVersion = '10.0.19041.0',
  maxVersionTested = '10.0.26100.0',
  deviceCapabilities = [],
}: {
  identityName: string;
  publisher: string;
  publisherDisplayName: string;
  version: string;
  displayName: string;
  description?: string;
  executable: string;
  logoRelativePath?: string;
  minVersion?: string;
  maxVersionTested?: string;
  deviceCapabilities?: readonly string[];
}): string {
  const quadVersion = /^\d+\.\d+\.\d+$/.test(version) ? `${version}.0` : version;
  const appIdAttr = identityName.replace(/[^A-Za-z0-9]/g, '').slice(0, 48) || 'App';
  return `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">
  <Identity
    Name="${xml(identityName)}"
    Publisher="${xml(publisher)}"
    Version="${xml(quadVersion)}"
    ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>${xml(displayName)}</DisplayName>
    <PublisherDisplayName>${xml(publisherDisplayName)}</PublisherDisplayName>
    <Logo>${xml(logoRelativePath)}</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="${xml(minVersion)}" MaxVersionTested="${xml(maxVersionTested)}" />
  </Dependencies>
  <Resources>
    <Resource Language="en-us" />
  </Resources>
  <Applications>
    <Application Id="${xml(appIdAttr)}" Executable="${xml(executable)}" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="${xml(displayName)}"
        Description="${xml(description ?? displayName)}"
        BackgroundColor="transparent"
        Square150x150Logo="${xml(logoRelativePath)}"
        Square44x44Logo="${xml(logoRelativePath)}" />
    </Application>
  </Applications>
  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
${deviceCapabilities.map((name) => `    <DeviceCapability Name="${xml(name)}" />\n`).join('')}  </Capabilities>
</Package>
`;
}

/** Build `makeappx.exe pack` arguments. */
export function windowsMakeAppxArgs({ stageDir, outMsix }: { stageDir: string; outMsix: string }): string[] {
  return ['pack', '/d', stageDir, '/p', outMsix, '/o'];
}
