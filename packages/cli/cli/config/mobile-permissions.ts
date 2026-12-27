import { BAKE_PERMISSION_NAMES, isBakePermissionName, type ResolvedAndroidFeature } from '@bake-native/codegen';
import type { BakeIosInfoPlistValue, BakePermissionsConfig } from '../../src/config.js';
import { locate } from './source.ts';
import { ANDROID_MAX_SDK, ANDROID_MIN_SDK, type FailFn } from './types.ts';

const IDENTIFIER_KEY_RE = /^[A-Za-z0-9._-]+$/;
const IOS_INFO_PLIST_KEY_RE = /^[A-Za-z0-9._~-]+$/;

export function validatePermissionsConfig(
  raw: unknown,
  fieldPrefix: string,
  text: string,
  fail: FailFn,
  fallbackWhere?: string,
): BakePermissionsConfig | undefined {
  if (raw === undefined) return undefined;
  const at = fallbackWhere || locate(text, 'permissions');
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(
      at,
      `${fieldPrefix} must be an object mapping permission names (${BAKE_PERMISSION_NAMES.join(', ')}) to usage strings, booleans, or { usage, ios, android, mac, windows }`,
    );
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const where = locate(text, key) || at;
    if (!isBakePermissionName(key)) {
      fail(where, `unknown permission "${key}" in ${fieldPrefix}; allowed: ${BAKE_PERMISSION_NAMES.join(', ')}`);
    }
    if (typeof val === 'boolean') {
      out[key] = val;
      continue;
    }
    if (typeof val === 'string') {
      if (!val.trim()) {
        fail(where, `${fieldPrefix}.${key} usage description must be a non-empty string`);
      }
      out[key] = val;
      continue;
    }
    if (val === null || typeof val !== 'object' || Array.isArray(val)) {
      fail(
        where,
        `${fieldPrefix}.${key} must be a boolean, a usage string, or { usage?, ios?, android?, mac?, windows? }`,
      );
    }
    const obj = val as Record<string, unknown>;
    const allowed = ['usage', 'ios', 'android', 'mac', 'windows'];
    for (const k of Object.keys(obj)) {
      if (!allowed.includes(k)) {
        fail(locate(text, k) || where, `unknown key ${fieldPrefix}.${key}.${k}; allowed: ${allowed.join(', ')}`);
      }
    }
    if (obj.usage !== undefined && (typeof obj.usage !== 'string' || !obj.usage.trim())) {
      fail(locate(text, 'usage') || where, `${fieldPrefix}.${key}.usage must be a non-empty string`);
    }
    for (const os of ['ios', 'mac']) {
      const own = obj[os];
      if (own !== undefined && own !== false && (typeof own !== 'string' || !own.trim())) {
        fail(locate(text, os) || where, `${fieldPrefix}.${key}.${os} must be a non-empty string or false`);
      }
    }
    if (obj.windows !== undefined && obj.windows !== false) {
      fail(locate(text, 'windows') || where, `${fieldPrefix}.${key}.windows can only be false: Windows shows no text`);
    }
    if (obj.android !== undefined && obj.android !== false) {
      if (typeof obj.android === 'string') {
        if (!IDENTIFIER_KEY_RE.test(obj.android)) {
          fail(
            locate(text, 'android') || where,
            `${fieldPrefix}.${key}.android must be a valid Android permission name (e.g. 'android.permission.CAMERA')`,
          );
        }
      } else if (Array.isArray(obj.android)) {
        if (!obj.android.length || obj.android.some((p) => typeof p !== 'string' || !IDENTIFIER_KEY_RE.test(p))) {
          fail(
            locate(text, 'android') || where,
            `${fieldPrefix}.${key}.android must be a non-empty array of valid Android permission names`,
          );
        }
      } else {
        fail(
          locate(text, 'android') || where,
          `${fieldPrefix}.${key}.android must be a permission name, an array of permission names, or false`,
        );
      }
    }
    out[key] = obj;
  }
  return out as BakePermissionsConfig;
}

export function validateIosInfoPlistValue(
  val: unknown,
  path: string,
  where: string,
  fail: FailFn,
): BakeIosInfoPlistValue {
  if (typeof val === 'string' || typeof val === 'boolean') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (Array.isArray(val)) {
    return val.map((item, idx) => validateIosInfoPlistValue(item, `${path}[${idx}]`, where, fail));
  }
  if (val !== null && typeof val === 'object') {
    const out: Record<string, BakeIosInfoPlistValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (!IOS_INFO_PLIST_KEY_RE.test(k)) {
        fail(where, `${path}: invalid Info.plist key "${k}"`);
      }
      out[k] = validateIosInfoPlistValue(v, `${path}.${k}`, where, fail);
    }
    return out;
  }
  fail(where, `${path} must be a string, boolean, finite number, array, or dictionary`);
}

export function validateIosInfoPlist(
  raw: unknown,
  fieldPrefix: string,
  where: string,
  fail: FailFn,
): Record<string, BakeIosInfoPlistValue> {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.infoPlist must be an object mapping Info.plist keys to plist values`);
  }
  const out: Record<string, BakeIosInfoPlistValue> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!IOS_INFO_PLIST_KEY_RE.test(key)) {
      fail(where, `${fieldPrefix}.infoPlist: invalid Info.plist key "${key}"`);
    }
    out[key] = validateIosInfoPlistValue(val, `${fieldPrefix}.infoPlist.${key}`, where, fail);
  }
  return out;
}

export function validateAndroidUsesPermissions(
  raw: unknown,
  fieldPrefix: string,
  where: string,
  fail: FailFn,
): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.usesPermissions must be an array of Android permission names`);
  }
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (typeof entry !== 'string' || !IDENTIFIER_KEY_RE.test(entry)) {
      fail(
        where,
        `${fieldPrefix}.usesPermissions[${i}] must be a valid Android permission name (e.g. 'android.permission.CAMERA'), not ${JSON.stringify(entry)}`,
      );
    }
    out.push(entry);
  }
  return out;
}

export function validateAndroidUsesFeatures(
  raw: unknown,
  fieldPrefix: string,
  where: string,
  fail: FailFn,
): ResolvedAndroidFeature[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.usesFeatures must be an array of { name, required? } objects`);
  }
  const out: ResolvedAndroidFeature[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(where, `${fieldPrefix}.usesFeatures[${i}] must be an object { name, required? }`);
    }
    const obj = entry as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (k !== 'name' && k !== 'required') {
        fail(where, `unknown key ${fieldPrefix}.usesFeatures[${i}].${k}; allowed: name, required`);
      }
    }
    if (typeof obj.name !== 'string' || !IDENTIFIER_KEY_RE.test(obj.name)) {
      fail(
        where,
        `${fieldPrefix}.usesFeatures[${i}].name must be a valid Android feature name (e.g. 'android.hardware.camera')`,
      );
    }
    if (obj.required !== undefined && typeof obj.required !== 'boolean') {
      fail(where, `${fieldPrefix}.usesFeatures[${i}].required must be a boolean`);
    }
    out.push({ name: obj.name, required: obj.required ?? false });
  }
  return out;
}

/** `android`: an object with `minSdk`, an integer from ANDROID_MIN_SDK to ANDROID_MAX_SDK. Returns the minSdk and whether it was set explicitly. */
export function validateAndroid(android: unknown, text: string, fail: FailFn): { minSdk: number; explicit: boolean } {
  if (android === undefined) return { minSdk: ANDROID_MIN_SDK, explicit: false };
  const at = locate(text, 'android');
  if (android === null || typeof android !== 'object' || Array.isArray(android))
    fail(at, `android must be an object, such as android: { minSdk: 31 }, not ${JSON.stringify(android)}`);
  const a = android as Record<string, unknown>;
  for (const key of Object.keys(a)) {
    if (key !== 'minSdk') fail(locate(text, key), `unknown key "android.${key}"; android has: minSdk`);
  }
  if (a.minSdk === undefined) return { minSdk: ANDROID_MIN_SDK, explicit: false };
  const sdk = a.minSdk;
  if (typeof sdk !== 'number' || !Number.isInteger(sdk) || sdk < ANDROID_MIN_SDK || sdk > ANDROID_MAX_SDK)
    fail(
      locate(text, 'minSdk') || at,
      `android.minSdk must be an API level from ${ANDROID_MIN_SDK} (the BakeNative host's minimum) to ${ANDROID_MAX_SDK}, not ${JSON.stringify(sdk)}`,
    );
  return { minSdk: sdk as number, explicit: true };
}
