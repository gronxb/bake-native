import type { BakeDesktopPermissionsTarget } from '@bake-native/codegen';
import type { BakeAndroidTarget, BakeIosTarget, BakeTarget } from '../../src/config.js';
import { validateDmg, validateMsix, validateNsis, validateResources } from './desktop-packaging.ts';
import {
  validateDesktopUpdates,
  validateMacNotarize,
  validateMacSigning,
  validateWindowsSigning,
} from './desktop-signing.ts';
import {
  validateAndroidUsesFeatures,
  validateAndroidUsesPermissions,
  validateIosInfoPlist,
  validatePermissionsConfig,
} from './mobile-permissions.ts';
import { type ConfigFs, defaultConfigFs } from './fs.ts';
import { locate, position } from './source.ts';
import {
  ANDROID_MAX_SDK,
  ANDROID_MIN_SDK,
  DEFAULT_CONFIG_TARGETS,
  type DesktopTargetPackages,
  type FailFn,
  IOS_MIN_OS_VERSION,
  type ResolvedAndroidTarget,
  type ResolvedIosTarget,
  TARGETS,
} from './types.ts';

const WRONG_HOME_KEYS: Record<string, (target: string) => string> = {
  appId: (t) => `app.${t}.appId`,
  icon: (t) => `app.${t}.icon`,
  splash: (t) => `app.${t}.splash`,
  adaptiveIcon: () => 'app.android.adaptiveIcon',
  name: () => 'app.name',
  publisher: () => 'app.publisher',
  copyright: () => 'app.copyright',
  window: () => 'app.desktop.window',
  tray: () => 'app.desktop.tray',
};

const ALLOWED_BY_TARGET: Record<Exclude<BakeTarget, 'web'>, string[]> = {
  ios: ['target', 'minimumOSVersion', 'permissions', 'infoPlist'],
  android: ['target', 'minSdk', 'permissions', 'usesPermissions', 'usesFeatures'],
  mac: ['target', 'dmg', 'minimumSystemVersion', 'permissions', 'resources', 'signing', 'notarize', 'updates'],
  windows: ['target', 'nsis', 'msix', 'permissions', 'resources', 'signing', 'updates'],
};

export interface ValidatedTargetsResult {
  targets: BakeTarget[];
  desktopPackages: DesktopTargetPackages;
  iosTarget?: ResolvedIosTarget;
  androidTarget?: ResolvedAndroidTarget;
  iosConfig?: BakeIosTarget;
  androidConfig?: BakeAndroidTarget;
  /** The permissions of the `mac` and `windows` entries. */
  desktopPermissions?: { mac?: BakeDesktopPermissionsTarget; windows?: BakeDesktopPermissionsTarget };
}

export function validateTargets(
  rawTargets: unknown,
  rootDir: string,
  text: string,
  fail: FailFn,
  fs: ConfigFs = defaultConfigFs,
): ValidatedTargetsResult {
  if (rawTargets === undefined) {
    return { targets: [...DEFAULT_CONFIG_TARGETS], desktopPackages: {} };
  }
  let cursor = Math.max(0, text.indexOf('targets'));
  if (!Array.isArray(rawTargets)) {
    fail(
      locate(text, 'targets'),
      `targets must be an array of ${TARGETS.join(', ')}, not ${JSON.stringify(rawTargets)}`,
    );
  }
  if (!rawTargets.length) {
    fail(locate(text, 'targets'), `targets is empty; list the platforms the app ships on: ${TARGETS.join(', ')}`);
  }

  const seen = new Set<BakeTarget>();
  const targets: BakeTarget[] = [];
  const desktopPackages: DesktopTargetPackages = {};
  let iosTarget: ResolvedIosTarget | undefined;
  let androidTarget: ResolvedAndroidTarget | undefined;
  let iosConfig: BakeIosTarget | undefined;
  let androidConfig: BakeAndroidTarget | undefined;
  const desktopPermissions: NonNullable<ValidatedTargetsResult['desktopPermissions']> = {};

  rawTargets.forEach((entry, i) => {
    const locateEntry = (needle: string) => {
      const found = [`'${needle}'`, `"${needle}"`, needle]
        .map((n) => text.indexOf(n, cursor))
        .filter((pos) => pos >= 0);
      const at = found.length ? Math.min(...found) : -1;
      if (at >= 0) cursor = at + needle.length;
      return position(text, at) || locate(text, 'targets');
    };

    if (typeof entry === 'string') {
      const where = locateEntry(entry);
      if (!(TARGETS as readonly string[]).includes(entry)) {
        fail(where, `targets[${i}]: ${JSON.stringify(entry)} is not a target; use ${TARGETS.join(', ')}`);
      }
      const target = entry as BakeTarget;
      if (seen.has(target)) fail(where, `targets[${i}]: "${target}" is listed twice`);
      seen.add(target);
      targets.push(target);
      return;
    }

    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      const where = locateEntry(JSON.stringify(entry));
      fail(where, `targets[${i}]: ${JSON.stringify(entry)} is not a target; use ${TARGETS.join(', ')}`);
    }

    const obj = entry as Record<string, unknown>;
    const rawName = obj.target;
    const where = typeof rawName === 'string' ? locateEntry(rawName) : locateEntry('target');
    if (typeof rawName !== 'string' || !(TARGETS as readonly string[]).includes(rawName)) {
      fail(where, `targets[${i}].target: ${JSON.stringify(rawName)} is not a target; use ${TARGETS.join(', ')}`);
    }
    const target = rawName as BakeTarget;
    if (seen.has(target)) fail(where, `targets[${i}]: "${target}" is listed twice`);
    seen.add(target);
    targets.push(target);

    if (target === 'web') {
      fail(where, `targets[${i}]: "${target}" does not accept target-level options; use the string '${target}'`);
    }

    const allowed = ALLOWED_BY_TARGET[target];
    for (const key of Object.keys(obj)) {
      if (allowed.includes(key)) continue;
      if (Object.hasOwn(WRONG_HOME_KEYS, key)) {
        fail(where, `targets[${i}].${key} belongs in ${WRONG_HOME_KEYS[key](target)}`);
      }
      if (key === 'nsis' || key === 'msix') {
        fail(where, `targets[${i}].${key} only applies to the 'windows' target`);
      }
      if (key === 'dmg' || key === 'minimumSystemVersion' || key === 'notarize') {
        fail(where, `targets[${i}].${key} only applies to the 'mac' target`);
      }
      if (key === 'signing' || key === 'updates') {
        fail(where, `targets[${i}].${key} only applies to desktop targets ('mac', 'windows')`);
      }
      if (key === 'minimumOSVersion' || key === 'infoPlist') {
        fail(where, `targets[${i}].${key} only applies to the 'ios' target`);
      }
      if (key === 'minSdk' || key === 'usesPermissions' || key === 'usesFeatures') {
        fail(where, `targets[${i}].${key} only applies to the 'android' target`);
      }
      fail(where, `unknown key targets[${i}].${key}; allowed for '${target}': ${allowed.join(', ')}`);
    }

    const prefix = `targets[${i}]`;
    if (target === 'mac' || target === 'windows')
      desktopPermissions[target] = {
        permissions: validatePermissionsConfig(obj.permissions, `${prefix}.permissions`, text, fail, where),
      };
    if (target === 'ios') {
      let minimumOSVersion = IOS_MIN_OS_VERSION;
      let minimumOSVersionExplicit = false;
      if (obj.minimumOSVersion !== undefined) {
        if (typeof obj.minimumOSVersion !== 'string' || !/^\d+\.\d+(?:\.\d+)?$/.test(obj.minimumOSVersion)) {
          fail(where, `${prefix}.minimumOSVersion must be an iOS version such as '16.0'`);
        }
        const major = Number(obj.minimumOSVersion.split('.')[0]);
        if (!Number.isSafeInteger(major) || major < 16) {
          fail(where, `${prefix}.minimumOSVersion must be 16.0 or later (got '${obj.minimumOSVersion}')`);
        }
        minimumOSVersion = obj.minimumOSVersion;
        minimumOSVersionExplicit = true;
      }
      const targetPerms = validatePermissionsConfig(obj.permissions, `${prefix}.permissions`, text, fail, where);
      const infoPlist = validateIosInfoPlist(obj.infoPlist, prefix, where, fail);
      iosTarget = { minimumOSVersion, minimumOSVersionExplicit, infoPlist };
      iosConfig = {
        target: 'ios',
        ...(minimumOSVersionExplicit ? { minimumOSVersion } : {}),
        ...(targetPerms ? { permissions: targetPerms } : {}),
        ...(Object.keys(infoPlist).length ? { infoPlist } : {}),
      };
    } else if (target === 'android') {
      let minSdk = ANDROID_MIN_SDK;
      let minSdkExplicit = false;
      if (obj.minSdk !== undefined) {
        const sdk = obj.minSdk;
        if (typeof sdk !== 'number' || !Number.isInteger(sdk) || sdk < ANDROID_MIN_SDK || sdk > ANDROID_MAX_SDK) {
          fail(
            locate(text, 'minSdk') || where,
            `${prefix}.minSdk must be an API level from ${ANDROID_MIN_SDK} (the BakeNative host's minimum) to ${ANDROID_MAX_SDK}, not ${JSON.stringify(sdk)}`,
          );
        }
        minSdk = sdk;
        minSdkExplicit = true;
      }
      const targetPerms = validatePermissionsConfig(obj.permissions, `${prefix}.permissions`, text, fail, where);
      const usesPermissions = validateAndroidUsesPermissions(obj.usesPermissions, prefix, where, fail);
      const usesFeatures = validateAndroidUsesFeatures(obj.usesFeatures, prefix, where, fail);
      androidTarget = { minSdk, minSdkExplicit, usesPermissions, usesFeatures };
      androidConfig = {
        target: 'android',
        ...(minSdkExplicit ? { minSdk } : {}),
        ...(targetPerms ? { permissions: targetPerms } : {}),
        ...(usesPermissions.length ? { usesPermissions } : {}),
        ...(usesFeatures.length ? { usesFeatures } : {}),
      };
    } else if (target === 'mac') {
      let minimumSystemVersion = '14.0';
      let minimumSystemVersionExplicit = false;
      if (obj.minimumSystemVersion !== undefined) {
        if (typeof obj.minimumSystemVersion !== 'string' || !/^\d+\.\d+(?:\.\d+)?$/.test(obj.minimumSystemVersion)) {
          fail(where, `${prefix}.minimumSystemVersion must be a macOS version such as '14.0'`);
        }
        const major = Number(obj.minimumSystemVersion.split('.')[0]);
        if (!Number.isSafeInteger(major) || major < 14) {
          fail(where, `${prefix}.minimumSystemVersion must be 14.0 or later (got '${obj.minimumSystemVersion}')`);
        }
        minimumSystemVersion = obj.minimumSystemVersion;
        minimumSystemVersionExplicit = true;
      }
      desktopPackages.mac = {
        dmg: validateDmg(obj.dmg, prefix, rootDir, where, fail, fs),
        minimumSystemVersion,
        minimumSystemVersionExplicit,
        resources: validateResources(obj.resources, 'mac', prefix, rootDir, where, fail, fs),
        signing: validateMacSigning(obj.signing, prefix, rootDir, where, fail, fs),
        notarize: validateMacNotarize(obj.notarize, prefix, rootDir, where, fail, fs),
        updates: validateDesktopUpdates(obj.updates, 'mac', prefix, where, fail),
      };
    } else {
      desktopPackages.windows = {
        nsis: validateNsis(obj.nsis, prefix, rootDir, where, fail, fs),
        msix: validateMsix(obj.msix, prefix, rootDir, where, fail, fs),
        resources: validateResources(obj.resources, 'windows', prefix, rootDir, where, fail, fs),
        signing: validateWindowsSigning(obj.signing, prefix, rootDir, where, fail, fs),
        updates: validateDesktopUpdates(obj.updates, 'windows', prefix, where, fail),
      };
    }
  });

  return { targets, desktopPackages, iosTarget, androidTarget, iosConfig, androidConfig, desktopPermissions };
}
