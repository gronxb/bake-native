// Single source of truth for BakeNative native permissions: maps standard permission names
// declared in bake.config.ts to iOS Info.plist keys and AndroidManifest.xml entries, renders
// deterministic platform manifest fragments, and checks host Info.plist / bundle declarations.

import {
  type BakeDesktopPermissionsTarget,
  resolveDesktopPermissions,
  type ResolvedDesktopPermissions,
} from './desktop-permissions.ts';

/** A platform a BakeNative app builds for. */
export type BakeTarget = 'web' | 'ios' | 'android' | 'mac' | 'windows';

/** Standard BakeNative native permission names. */
export type BakePermissionName =
  | 'camera'
  | 'photos'
  | 'microphone'
  | 'location'
  | 'locationAlways'
  | 'notifications'
  | 'biometrics'
  | 'contacts'
  | 'calendars'
  | 'bluetooth';

/** Configuration value for one permission in `bake.config.ts`. */
export type BakePermissionValue =
  | boolean
  | string
  | {
      /** Human-readable usage description (used for Info.plist when `ios` or `mac` is not set). */
      usage?: string;
      /** iOS Info.plist usage string, or `false` to omit the permission on iOS. */
      ios?: string | false;
      /** Android permission name(s), or `false` to omit the permission on Android. */
      android?: string | readonly string[] | false;
      /** macOS Info.plist usage string, or `false` to omit the permission on macOS. */
      mac?: string | false;
      /** `false` to omit the permission on Windows, which shows no text. */
      windows?: false;
    };

/** Map of standard permission names to their configuration. */
export type BakePermissionsConfig = Readonly<Partial<Record<BakePermissionName, BakePermissionValue>>>;

/** Supported value types for iOS `Info.plist` entries in `bake.config.ts`. */
export type BakeIosInfoPlistValue =
  | string
  | boolean
  | number
  | readonly BakeIosInfoPlistValue[]
  | { readonly [key: string]: BakeIosInfoPlistValue };

/** One `<uses-feature>` entry inside an Android target configuration. */
export interface BakeAndroidFeature {
  name: string;
  required?: boolean;
}

/** Permission-relevant subset of an iOS target configuration. */
export interface BakeIosPermissionsTarget {
  permissions?: BakePermissionsConfig;
  infoPlist?: Readonly<Record<string, BakeIosInfoPlistValue>>;
}

/** Permission-relevant subset of an Android target configuration. */
export interface BakeAndroidPermissionsTarget {
  permissions?: BakePermissionsConfig;
  usesPermissions?: readonly string[];
  usesFeatures?: readonly BakeAndroidFeature[];
}

export interface ResolvedAndroidFeature {
  name: string;
  required: boolean;
}

export interface BakePermissionSpec {
  readonly iosInfoPlistKey?: string;
  readonly androidPermissions: readonly string[];
  readonly androidFeatures?: readonly ResolvedAndroidFeature[];
}

export interface ResolvedPermissions {
  /** The permissions that at least one platform declares. Compare a bundle with `declaredOn`. */
  declared: BakePermissionName[];
  /** Per platform: a target can set a shared permission to `false`, or declare one alone. */
  declaredOn: { ios: BakePermissionName[]; android: BakePermissionName[] };
  iosInfoPlist: Record<string, BakeIosInfoPlistValue>;
  androidUsesPermissions: string[];
  androidUsesFeatures: ResolvedAndroidFeature[];
  /** Permissions the config sets to `false`, per platform. Absent when there are none. */
  refused?: { ios?: BakePermissionName[]; android?: BakePermissionName[] };
  /** The desktop targets of the app. */
  mac?: ResolvedDesktopPermissions;
  windows?: ResolvedDesktopPermissions;
}

export const BAKE_PERMISSION_NAMES = [
  'camera',
  'photos',
  'microphone',
  'location',
  'locationAlways',
  'notifications',
  'biometrics',
  'contacts',
  'calendars',
  'bluetooth',
] as const satisfies readonly BakePermissionName[];

export const BAKE_PERMISSIONS: Readonly<Record<BakePermissionName, BakePermissionSpec>> = {
  camera: {
    iosInfoPlistKey: 'NSCameraUsageDescription',
    androidPermissions: ['android.permission.CAMERA'],
    androidFeatures: [{ name: 'android.hardware.camera', required: false }],
  },
  photos: {
    iosInfoPlistKey: 'NSPhotoLibraryUsageDescription',
    androidPermissions: ['android.permission.READ_MEDIA_IMAGES', 'android.permission.READ_MEDIA_VIDEO'],
  },
  microphone: {
    iosInfoPlistKey: 'NSMicrophoneUsageDescription',
    androidPermissions: ['android.permission.RECORD_AUDIO'],
  },
  location: {
    iosInfoPlistKey: 'NSLocationWhenInUseUsageDescription',
    androidPermissions: ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'],
  },
  locationAlways: {
    iosInfoPlistKey: 'NSLocationAlwaysAndWhenInUseUsageDescription',
    androidPermissions: ['android.permission.ACCESS_BACKGROUND_LOCATION'],
  },
  notifications: {
    androidPermissions: ['android.permission.POST_NOTIFICATIONS'],
  },
  biometrics: {
    iosInfoPlistKey: 'NSFaceIDUsageDescription',
    androidPermissions: ['android.permission.USE_BIOMETRIC'],
  },
  contacts: {
    iosInfoPlistKey: 'NSContactsUsageDescription',
    androidPermissions: ['android.permission.READ_CONTACTS'],
  },
  calendars: {
    iosInfoPlistKey: 'NSCalendarsUsageDescription',
    androidPermissions: ['android.permission.READ_CALENDAR'],
  },
  bluetooth: {
    iosInfoPlistKey: 'NSBluetoothAlwaysUsageDescription',
    androidPermissions: ['android.permission.BLUETOOTH_CONNECT', 'android.permission.BLUETOOTH_SCAN'],
  },
};

/** Android permissions without a prompt that a registry module's code needs, by module name. */
const MODULE_ANDROID_PERMISSIONS: Readonly<Record<string, readonly string[]>> = {
  Network: ['android.permission.ACCESS_NETWORK_STATE'],
};

/** The app's Android permissions with the ones its installed modules bring themselves. */
export function androidPermissionsWith(modules: Iterable<string>, declared: readonly string[] = []): string[] {
  return sortStrings([...declared, ...[...modules].flatMap((name) => MODULE_ANDROID_PERMISSIONS[name] ?? [])]);
}

export function isBakePermissionName(name: string): name is BakePermissionName {
  return Object.hasOwn(BAKE_PERMISSIONS, name);
}

function sortStrings(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function isEnabledOnPlatform(value: BakePermissionValue | undefined, platform: 'ios' | 'android'): boolean {
  if (value === undefined || value === false) return false;
  if (value === true || typeof value === 'string') return true;
  return platform === 'ios' ? value.ios !== false : value.android !== false;
}

function isRefusedOnPlatform(value: BakePermissionValue | undefined, platform: 'ios' | 'android'): boolean {
  return value === false || (typeof value === 'object' && value !== null && value[platform] === false);
}

function resolveIosUsage(name: BakePermissionName, value: BakePermissionValue): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) throw new Error(`permissions.${name}: iOS usage description must be a non-empty string`);
    return trimmed;
  }
  if (typeof value === 'object' && value !== null) {
    if (value.ios === false) return undefined;
    const raw = value.ios ?? value.usage;
    if (raw !== undefined) {
      const trimmed = raw.trim();
      if (!trimmed) throw new Error(`permissions.${name}: iOS usage description must be a non-empty string`);
      return trimmed;
    }
  }
  return undefined;
}

function resolveAndroidPermissionsList(spec: BakePermissionSpec, value: BakePermissionValue): string[] {
  if (typeof value === 'object' && value !== null) {
    if (value.android === false) return [];
    if (typeof value.android === 'string') return [value.android];
    if (Array.isArray(value.android)) return [...value.android];
  }
  return [...spec.androidPermissions];
}

function normalizePlistValue(value: BakeIosInfoPlistValue): BakeIosInfoPlistValue {
  if (Array.isArray(value)) return value.map((item) => normalizePlistValue(item));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, BakeIosInfoPlistValue> = {};
    for (const key of sortStrings(Object.keys(value))) {
      out[key] = normalizePlistValue((value as Record<string, BakeIosInfoPlistValue>)[key]);
    }
    return out;
  }
  return value;
}

/**
 * Resolves top-level `permissions` plus optional per-target `ios` and `android` settings into a
 * single deterministic permission summary (declared names, iOS Info.plist keys, Android
 * `<uses-permission>` and `<uses-feature>` entries). Fails closed if `ios` or `mac` is targeted and a
 * permission requiring an Info.plist usage string does not provide one (unless set to `false` there).
 */
export function resolvePermissions(input: {
  shared?: BakePermissionsConfig;
  ios?: BakeIosPermissionsTarget;
  android?: BakeAndroidPermissionsTarget;
  mac?: BakeDesktopPermissionsTarget;
  windows?: BakeDesktopPermissionsTarget;
  targets: readonly BakeTarget[];
}): ResolvedPermissions {
  const { shared, ios, android, mac, windows, targets } = input;
  const hasIos = targets.includes('ios');
  const hasAndroid = targets.includes('android');

  const names = new Set<BakePermissionName>();
  for (const map of [shared, ios?.permissions, android?.permissions, mac?.permissions, windows?.permissions]) {
    if (!map) continue;
    for (const key of Object.keys(map)) {
      if (!isBakePermissionName(key)) {
        throw new Error(`unknown permission "${key}"; allowed: ${BAKE_PERMISSION_NAMES.join(', ')}`);
      }
      names.add(key);
    }
  }

  const declared = new Set<BakePermissionName>();
  const declaredOn: ResolvedPermissions['declaredOn'] = { ios: [], android: [] };
  const rawIosPlist: Record<string, BakeIosInfoPlistValue> = {};
  const androidPerms = new Set<string>();
  const androidFeatureMap = new Map<string, boolean>();
  const refused: NonNullable<ResolvedPermissions['refused']> = {};

  const sorted = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const desktop = {
    ...(targets.includes('mac') && { mac: resolveDesktopPermissions('mac', sorted, shared, mac?.permissions) }),
    ...(targets.includes('windows') && {
      windows: resolveDesktopPermissions('windows', sorted, shared, windows?.permissions),
    }),
  };
  for (const name of [...(desktop.mac?.declared ?? []), ...(desktop.windows?.declared ?? [])]) declared.add(name);

  for (const name of sorted) {
    const spec = BAKE_PERMISSIONS[name];
    const sharedVal = shared?.[name];
    const iosVal = ios?.permissions && Object.hasOwn(ios.permissions, name) ? ios.permissions[name] : sharedVal;
    const androidVal =
      android?.permissions && Object.hasOwn(android.permissions, name) ? android.permissions[name] : sharedVal;

    let enabled = false;
    if (hasIos && isRefusedOnPlatform(iosVal, 'ios')) (refused.ios ??= []).push(name);
    if (hasAndroid && isRefusedOnPlatform(androidVal, 'android')) (refused.android ??= []).push(name);

    if (hasIos && isEnabledOnPlatform(iosVal, 'ios') && iosVal !== undefined) {
      enabled = true;
      declaredOn.ios.push(name);
      if (spec.iosInfoPlistKey) {
        const usage = resolveIosUsage(name, iosVal);
        if (!usage) {
          throw new Error(
            `permissions.${name}: iOS requires a usage description string for ${spec.iosInfoPlistKey} (set a string, { usage: "..." }, or { ios: false })`,
          );
        }
        rawIosPlist[spec.iosInfoPlistKey] = usage;
      }
    }

    if (hasAndroid && isEnabledOnPlatform(androidVal, 'android') && androidVal !== undefined) {
      enabled = true;
      declaredOn.android.push(name);
      for (const perm of resolveAndroidPermissionsList(spec, androidVal)) {
        androidPerms.add(perm);
      }
      for (const feat of spec.androidFeatures ?? []) {
        if (!androidFeatureMap.has(feat.name)) androidFeatureMap.set(feat.name, feat.required);
      }
    }

    if (!hasIos && !hasAndroid && !desktop.mac && !desktop.windows && sharedVal !== undefined && sharedVal !== false) {
      if (typeof sharedVal !== 'object' || sharedVal.ios !== false || sharedVal.android !== false) {
        enabled = true;
      }
    }

    if (enabled) declared.add(name);
  }

  if (hasIos && ios?.infoPlist) {
    for (const [key, val] of Object.entries(ios.infoPlist)) {
      rawIosPlist[key] = normalizePlistValue(val);
    }
  }

  if (hasAndroid) {
    for (const perm of android?.usesPermissions ?? []) {
      androidPerms.add(perm);
    }
    for (const feat of android?.usesFeatures ?? []) {
      androidFeatureMap.set(feat.name, feat.required ?? false);
    }
  }

  const iosInfoPlist: Record<string, BakeIosInfoPlistValue> = {};
  for (const key of sortStrings(Object.keys(rawIosPlist))) {
    iosInfoPlist[key] = rawIosPlist[key];
  }

  const androidUsesFeatures: ResolvedAndroidFeature[] = [...androidFeatureMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, required]) => ({ name, required }));

  return {
    declared: [...declared].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    declaredOn,
    iosInfoPlist,
    androidUsesPermissions: sortStrings(androidPerms),
    androidUsesFeatures,
    ...(refused.ios || refused.android ? { refused } : {}),
    ...desktop,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
  return value
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function renderPlistValue(val: BakeIosInfoPlistValue, indent: string, lines: string[]): void {
  if (typeof val === 'string') {
    lines.push(`${indent}<string>${escapeXml(val)}</string>`);
  } else if (typeof val === 'boolean') {
    lines.push(val ? `${indent}<true/>` : `${indent}<false/>`);
  } else if (typeof val === 'number') {
    lines.push(Number.isInteger(val) ? `${indent}<integer>${val}</integer>` : `${indent}<real>${val}</real>`);
  } else if (Array.isArray(val)) {
    if (!val.length) {
      lines.push(`${indent}<array/>`);
    } else {
      lines.push(`${indent}<array>`);
      for (const item of val) {
        renderPlistValue(item, `${indent}  `, lines);
      }
      lines.push(`${indent}</array>`);
    }
  } else if (typeof val === 'object' && val !== null) {
    const entries = sortStrings(Object.keys(val));
    if (!entries.length) {
      lines.push(`${indent}<dict/>`);
    } else {
      lines.push(`${indent}<dict>`);
      for (const k of entries) {
        lines.push(`${indent}  <key>${escapeXml(k)}</key>`);
        renderPlistValue((val as Record<string, BakeIosInfoPlistValue>)[k], `${indent}  `, lines);
      }
      lines.push(`${indent}</dict>`);
    }
  }
}

/**
 * Renders a deterministic XML Info.plist `<dict>` body fragment (sorted keys, XML-escaped).
 * Returns an empty string when `iosInfoPlist` has no entries.
 */
export function renderIosInfoPlistFragment(iosInfoPlist: Readonly<Record<string, BakeIosInfoPlistValue>>): string {
  const keys = sortStrings(Object.keys(iosInfoPlist));
  if (!keys.length) return '';
  const lines: string[] = [];
  for (const key of keys) {
    lines.push(`  <key>${escapeXml(key)}</key>`);
    renderPlistValue(iosInfoPlist[key], '  ', lines);
  }
  return lines.join('\n') + '\n';
}

/**
 * Renders a deterministic AndroidManifest.xml `<manifest>` fragment with `<uses-permission>` and
 * `<uses-feature>` entries suitable for Android manifest merging.
 */
export function renderAndroidPermissionsManifest(
  androidUsesPermissions: readonly string[],
  androidUsesFeatures: readonly ResolvedAndroidFeature[] = [],
): string {
  const perms = sortStrings(androidUsesPermissions);
  const featMap = new Map<string, boolean>();
  for (const feat of androidUsesFeatures) {
    featMap.set(feat.name, feat.required);
  }
  const features = [...featMap.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
  ];
  for (const perm of perms) {
    lines.push(`  <uses-permission android:name="${escapeXml(perm)}" />`);
  }
  for (const [name, required] of features) {
    lines.push(
      `  <uses-feature android:name="${escapeXml(name)}" android:required="${required ? 'true' : 'false'}" />`,
    );
  }
  lines.push('</manifest>');
  return lines.join('\n') + '\n';
}

/**
 * Checks a host app's `Info.plist` XML text against required Info.plist keys (for static iOS
 * XCFramework integration checks). Returns the sorted list of missing top-level keys.
 */
export function checkHostInfoPlist(
  hostPlistXml: string,
  requiredPlist: Readonly<Record<string, BakeIosInfoPlistValue>>,
): string[] {
  const requiredKeys = sortStrings(Object.keys(requiredPlist));
  if (!requiredKeys.length) return [];

  const stripped = hostPlistXml.replace(/<!--[\s\S]*?-->/g, '');
  const hasDict = /<dict\b[^>]*>/i.test(stripped);
  const present = new Set<string>();

  const tokenRe = /<dict\s*\/>|<dict\b[^>]*>|<\/dict>|<key\b[^>]*>([\s\S]*?)<\/key>/gi;
  let dictDepth = 0;
  for (const match of stripped.matchAll(tokenRe)) {
    const token = match[0];
    if (/^<dict\s*\/>$/i.test(token)) continue;
    if (/^<dict\b/i.test(token)) {
      dictDepth++;
    } else if (/^<\/dict>/i.test(token)) {
      dictDepth = Math.max(0, dictDepth - 1);
    } else if (match[1] !== undefined) {
      if (!hasDict || dictDepth === 1) {
        present.add(unescapeXml(match[1].trim()));
      }
    }
  }

  return requiredKeys.filter((key) => !present.has(key));
}

/** Returns sorted permission names present in `required` but absent from `declared`. */
export function missingPermissions(required: Iterable<string>, declared: Iterable<string>): string[] {
  const have = new Set(declared);
  return sortStrings([...required].filter((p) => !have.has(p)));
}
