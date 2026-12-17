import {
  DEFAULT_WINDOWS_TIMESTAMP_URL,
  type ResolvedMacNotarize,
  type ResolvedMacSigning,
  type ResolvedWindowsSigning,
  type WindowsDigestAlgorithm,
} from '../../src/desktop-signing.ts';
import type { ResolvedDesktopUpdates } from '../../src/desktop-updates.ts';
import { type ConfigFs, defaultConfigFs } from './fs.ts';
import { resolveContainedRelativePath } from './source.ts';
import type { FailFn } from './types.ts';

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function validateMacSigning(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: FailFn,
  fs: ConfigFs = defaultConfigFs,
): ResolvedMacSigning | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.signing must be an object { identity?, entitlements?, hardenedRuntime?, timestamp? }`);
  }
  const allowed = ['identity', 'entitlements', 'hardenedRuntime', 'timestamp'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.signing.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  let identity: string | undefined;
  if (obj.identity !== undefined) {
    if (typeof obj.identity !== 'string' || !obj.identity.trim() || /[\u0000-\u001f]/.test(obj.identity)) {
      fail(where, `${fieldPrefix}.signing.identity must be a non-empty single-line signing identity`);
    }
    identity = obj.identity.trim();
  }
  const entitlements =
    obj.entitlements === undefined
      ? undefined
      : resolveContainedRelativePath(
          obj.entitlements,
          `${fieldPrefix}.signing.entitlements`,
          rootDir,
          where,
          fail,
          /\.plist$/i,
          'a relative .plist entitlements file path',
          fs,
        );
  if (obj.hardenedRuntime !== undefined && typeof obj.hardenedRuntime !== 'boolean') {
    fail(where, `${fieldPrefix}.signing.hardenedRuntime must be a boolean`);
  }
  if (obj.timestamp !== undefined && typeof obj.timestamp !== 'boolean') {
    fail(where, `${fieldPrefix}.signing.timestamp must be a boolean`);
  }
  return {
    identity,
    entitlements,
    hardenedRuntime: obj.hardenedRuntime ?? true,
    timestamp: obj.timestamp ?? true,
  };
}

export function validateMacNotarize(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: FailFn,
  fs: ConfigFs = defaultConfigFs,
): ResolvedMacNotarize | undefined {
  if (raw === undefined || raw === false) return undefined;
  if (raw === true) return { passwordEnv: 'BAKE_APPLE_PASSWORD' };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.notarize must be true, false, or an options object`);
  }
  const allowed = ['keychainProfile', 'appleId', 'teamId', 'passwordEnv', 'apiKey', 'apiKeyId', 'apiIssuer'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.notarize.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  const strOpt = (key: string): string | undefined => {
    const v = obj[key];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !v.trim() || /[\u0000-\u001f]/.test(v)) {
      fail(where, `${fieldPrefix}.notarize.${key} must be a non-empty single-line string`);
    }
    return v.trim();
  };
  const keychainProfile = strOpt('keychainProfile');
  const appleId = strOpt('appleId');
  const teamId = strOpt('teamId');
  const passwordEnv = strOpt('passwordEnv') ?? 'BAKE_APPLE_PASSWORD';
  if (!ENV_NAME_RE.test(passwordEnv)) {
    fail(where, `${fieldPrefix}.notarize.passwordEnv must be a valid environment variable name`);
  }
  const apiKey =
    obj.apiKey === undefined
      ? undefined
      : resolveContainedRelativePath(
          obj.apiKey,
          `${fieldPrefix}.notarize.apiKey`,
          rootDir,
          where,
          fail,
          /\.p8$/i,
          'a relative .p8 App Store Connect API key path',
          fs,
        );
  const apiKeyId = strOpt('apiKeyId');
  const apiIssuer = strOpt('apiIssuer');
  return { keychainProfile, appleId, teamId, passwordEnv, apiKey, apiKeyId, apiIssuer };
}

export function validateWindowsSigning(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: FailFn,
  fs: ConfigFs = defaultConfigFs,
): ResolvedWindowsSigning | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.signing must be an object`);
  }
  const allowed = [
    'certificateFile',
    'certificatePasswordEnv',
    'certificateSha1',
    'certificateSubjectName',
    'digestAlgorithm',
    'timestampUrl',
    'description',
    'descriptionUrl',
    'signCommand',
  ];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.signing.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  const certificateFile =
    obj.certificateFile === undefined
      ? undefined
      : resolveContainedRelativePath(
          obj.certificateFile,
          `${fieldPrefix}.signing.certificateFile`,
          rootDir,
          where,
          fail,
          /\.(?:pfx|p12)$/i,
          'a relative .pfx or .p12 certificate path',
          fs,
        );
  const certificatePasswordEnv =
    obj.certificatePasswordEnv === undefined ? 'BAKE_WINDOWS_CERT_PASSWORD' : obj.certificatePasswordEnv;
  if (typeof certificatePasswordEnv !== 'string' || !ENV_NAME_RE.test(certificatePasswordEnv)) {
    fail(where, `${fieldPrefix}.signing.certificatePasswordEnv must be a valid environment variable name`);
  }
  let certificateSha1: string | undefined;
  if (obj.certificateSha1 !== undefined) {
    if (typeof obj.certificateSha1 !== 'string' || !/^[0-9a-f]{40}$/i.test(obj.certificateSha1.trim())) {
      fail(where, `${fieldPrefix}.signing.certificateSha1 must be a 40-character hex SHA-1 thumbprint`);
    }
    certificateSha1 = obj.certificateSha1.trim();
  }
  let certificateSubjectName: string | undefined;
  if (obj.certificateSubjectName !== undefined) {
    if (
      typeof obj.certificateSubjectName !== 'string' ||
      !obj.certificateSubjectName.trim() ||
      /[\u0000-\u001f]/.test(obj.certificateSubjectName)
    ) {
      fail(where, `${fieldPrefix}.signing.certificateSubjectName must be a non-empty single-line string`);
    }
    certificateSubjectName = obj.certificateSubjectName.trim();
  }
  const digestAlgorithm = (obj.digestAlgorithm ?? 'sha256') as WindowsDigestAlgorithm;
  if (digestAlgorithm !== 'sha256' && digestAlgorithm !== 'sha384' && digestAlgorithm !== 'sha512') {
    fail(where, `${fieldPrefix}.signing.digestAlgorithm must be 'sha256', 'sha384', or 'sha512'`);
  }
  let timestampUrl: string | undefined = DEFAULT_WINDOWS_TIMESTAMP_URL;
  if (obj.timestampUrl === false) {
    timestampUrl = undefined;
  } else if (obj.timestampUrl !== undefined) {
    if (typeof obj.timestampUrl !== 'string' || !/^https?:\/\/\S+$/i.test(obj.timestampUrl.trim())) {
      fail(where, `${fieldPrefix}.signing.timestampUrl must be an http:// or https:// URL, or false`);
    }
    timestampUrl = obj.timestampUrl.trim();
  }
  let description: string | undefined;
  if (obj.description !== undefined) {
    if (typeof obj.description !== 'string' || !obj.description.trim() || /[\u0000-\u001f]/.test(obj.description)) {
      fail(where, `${fieldPrefix}.signing.description must be a non-empty single-line string`);
    }
    description = obj.description.trim();
  }
  let descriptionUrl: string | undefined;
  if (obj.descriptionUrl !== undefined) {
    if (typeof obj.descriptionUrl !== 'string' || !/^https?:\/\/\S+$/i.test(obj.descriptionUrl.trim())) {
      fail(where, `${fieldPrefix}.signing.descriptionUrl must be an http:// or https:// URL`);
    }
    descriptionUrl = obj.descriptionUrl.trim();
  }
  let signCommand: string[] | undefined;
  if (obj.signCommand !== undefined) {
    if (
      !Array.isArray(obj.signCommand) ||
      !obj.signCommand.length ||
      !obj.signCommand.every((part) => typeof part === 'string' && part.length > 0)
    ) {
      fail(where, `${fieldPrefix}.signing.signCommand must be a non-empty array of strings containing "{file}"`);
    }
    if (!(obj.signCommand as string[]).some((part) => part.includes('{file}'))) {
      fail(where, `${fieldPrefix}.signing.signCommand must include the "{file}" placeholder`);
    }
    signCommand = [...(obj.signCommand as string[])];
  }
  const certSources = [certificateFile, certificateSha1, certificateSubjectName].filter(Boolean);
  if (certSources.length > 1) {
    fail(
      where,
      `${fieldPrefix}.signing accepts only one of certificateFile, certificateSha1, or certificateSubjectName`,
    );
  }
  return {
    certificateFile,
    certificatePasswordEnv,
    certificateSha1,
    certificateSubjectName,
    digestAlgorithm,
    timestampUrl,
    description,
    descriptionUrl,
    signCommand,
  };
}

export function validateDesktopUpdates(
  raw: unknown,
  target: 'mac' | 'windows',
  fieldPrefix: string,
  where: string,
  fail: FailFn,
): ResolvedDesktopUpdates | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.updates must be an object { url, channel?, pubKey?, manifest? }`);
  }
  const allowed = ['url', 'channel', 'pubKey', 'manifest'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.updates.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  if (typeof obj.url !== 'string' || !obj.url.trim()) {
    fail(where, `${fieldPrefix}.updates.url must be an https:// URL`);
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(obj.url.trim());
  } catch {
    fail(where, `${fieldPrefix}.updates.url must be a valid https:// URL`);
  }
  if (parsedUrl.protocol !== 'https:' || !parsedUrl.hostname || parsedUrl.search || parsedUrl.hash) {
    fail(where, `${fieldPrefix}.updates.url must be an https:// base URL without query or fragment`);
  }
  const channel = obj.channel === undefined ? 'stable' : obj.channel;
  if (typeof channel !== 'string' || !/^[a-z][a-z0-9._-]{0,31}$/i.test(channel)) {
    fail(where, `${fieldPrefix}.updates.channel must be a simple channel name such as 'stable' or 'beta'`);
  }
  let pubKey: string | undefined;
  if (obj.pubKey !== undefined) {
    if (typeof obj.pubKey !== 'string' || !obj.pubKey.trim() || /[\u0000-\u001f]/.test(obj.pubKey)) {
      fail(where, `${fieldPrefix}.updates.pubKey must be a non-empty single-line string`);
    }
    pubKey = obj.pubKey.trim();
  }
  const defaultManifest = target === 'mac' ? 'latest-mac.json' : 'latest-windows.json';
  const manifest = obj.manifest === undefined ? defaultManifest : obj.manifest;
  if (typeof manifest !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(manifest)) {
    fail(where, `${fieldPrefix}.updates.manifest must be a plain .json filename such as '${defaultManifest}'`);
  }
  return {
    url: obj.url.trim().replace(/\/+$/, ''),
    channel,
    pubKey,
    manifest,
  };
}
