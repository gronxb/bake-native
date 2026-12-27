// What a permission of bake.config.ts is in a macOS and a Windows app. Both parts are fixed when the app is packaged:
// an over-the-air update cannot add them.
import type { BakePermissionName, BakePermissionsConfig, BakePermissionValue } from './permissions.ts';

export type BakeDesktopTarget = 'mac' | 'windows';

/** Permission-relevant subset of a macOS or Windows target configuration. */
export interface BakeDesktopPermissionsTarget {
  permissions?: BakePermissionsConfig;
}

interface DesktopPermissionSpec {
  /** The key of Info.plist with the text that macOS shows. */
  macUsageKey?: string;
  /** The entitlement that the Hardened Runtime of a signed app wants. */
  macEntitlement?: string;
  /** The `<DeviceCapability>` of an MSIX package. */
  windowsCapability?: string;
}

const ENTITLEMENT = 'com.apple.security.';

/**
 * A name without a key on a target needs nothing there. The pages:
 * - macUsageKey: https://developer.apple.com/documentation/bundleresources/information-property-list/<key>
 * - macEntitlement: https://developer.apple.com/documentation/bundleresources/entitlements/<key>
 * - windowsCapability: https://learn.microsoft.com/windows/apps/package-and-deploy/app-capability-declarations
 */
export const DESKTOP_PERMISSIONS: Readonly<Record<BakePermissionName, DesktopPermissionSpec>> = {
  camera: {
    macUsageKey: 'NSCameraUsageDescription',
    macEntitlement: `${ENTITLEMENT}device.camera`,
    windowsCapability: 'webcam',
  },
  photos: {
    macUsageKey: 'NSPhotoLibraryUsageDescription',
    macEntitlement: `${ENTITLEMENT}personal-information.photos-library`,
  },
  microphone: {
    macUsageKey: 'NSMicrophoneUsageDescription',
    macEntitlement: `${ENTITLEMENT}device.audio-input`,
    windowsCapability: 'microphone',
  },
  location: {
    macUsageKey: 'NSLocationUsageDescription',
    macEntitlement: `${ENTITLEMENT}personal-information.location`,
    windowsCapability: 'location',
  },
  // macOS has one text for the location, whenever the app reads it. Its page names this key for macOS apps.
  locationAlways: {
    macUsageKey: 'NSLocationUsageDescription',
    macEntitlement: `${ENTITLEMENT}personal-information.location`,
    windowsCapability: 'location',
  },
  notifications: {},
  // Only iOS has a text for Face ID.
  biometrics: {},
  contacts: {
    macUsageKey: 'NSContactsUsageDescription',
    macEntitlement: `${ENTITLEMENT}personal-information.addressbook`,
  },
  // The key from macOS 14, the oldest that an app can run on. NSCalendarsUsageDescription is the one before it.
  calendars: {
    macUsageKey: 'NSCalendarsFullAccessUsageDescription',
    macEntitlement: `${ENTITLEMENT}personal-information.calendars`,
  },
  // The Bluetooth entitlement belongs to the App Sandbox, not to the Hardened Runtime.
  bluetooth: { macUsageKey: 'NSBluetoothAlwaysUsageDescription' },
};

/** What a packaged app must have for `name` on `target`; undefined when it needs nothing there. */
export const desktopPermissionKey = (target: BakeDesktopTarget, name: BakePermissionName): string | undefined =>
  DESKTOP_PERMISSIONS[name][target === 'mac' ? 'macUsageKey' : 'windowsCapability'];

export interface ResolvedDesktopPermissions {
  declared: BakePermissionName[];
  /** Set to `false` for this target. */
  refused: BakePermissionName[];
  /** macOS: by key, the texts of Info.plist. */
  infoPlist: Record<string, string>;
  /** macOS: the entitlements of a signed app. */
  entitlements: string[];
  /** Windows: the names of the device capabilities of an MSIX package. */
  capabilities: string[];
  /** What the config says and the app cannot show: one line each for the build. */
  notes: string[];
}

const ownText = (value: BakePermissionValue): string => {
  const own = typeof value === 'object' ? (value.mac ?? value.usage) : value;
  return typeof own === 'string' ? own.trim() : '';
};

function usageOf(name: BakePermissionName, value: BakePermissionValue, key: string): string {
  const text = ownText(value);
  if (text) return text;
  throw new Error(
    `permissions.${name}: macOS requires a usage description string for ${key} (set a string, { usage: "..." }, or { mac: false })`,
  );
}

/** `names`: sorted, those of the whole config. An entry of the target replaces the shared one. */
export function resolveDesktopPermissions(
  target: BakeDesktopTarget,
  names: readonly BakePermissionName[],
  shared: BakePermissionsConfig = {},
  own: BakePermissionsConfig = {},
): ResolvedDesktopPermissions {
  const found: ResolvedDesktopPermissions = {
    declared: [],
    refused: [],
    infoPlist: {},
    entitlements: [],
    capabilities: [],
    notes: [],
  };
  for (const name of names) {
    const value = Object.hasOwn(own, name) ? own[name] : shared[name];
    if (value === undefined) continue;
    if (value === false || (typeof value === 'object' && value[target] === false)) {
      found.refused.push(name);
      continue;
    }
    found.declared.push(name);
    const spec = DESKTOP_PERMISSIONS[name];
    if (target === 'windows') {
      if (spec.windowsCapability) found.capabilities.push(spec.windowsCapability);
      continue;
    }
    // `location` comes before `locationAlways`, so its text stays when both are there.
    if (spec.macUsageKey) {
      const shown = (found.infoPlist[spec.macUsageKey] ??= usageOf(name, value, spec.macUsageKey));
      const text = ownText(value);
      if (text && text !== shown)
        found.notes.push(
          `macOS has one text for the location: it shows that of \`permissions.location\` ("${shown}"), ` +
            `and never that of \`permissions.${name}\` ("${text}").`,
        );
    }
    if (spec.macEntitlement) found.entitlements.push(spec.macEntitlement);
  }
  found.entitlements = [...new Set(found.entitlements)].sort();
  found.capabilities = [...new Set(found.capabilities)].sort();
  return found;
}
