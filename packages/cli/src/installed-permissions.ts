// The permissions of the native modules and views in the binary, used by the bundle or not. An over-the-air
// update can call them, but it cannot add the text iOS shows or an Android permission.
import {
  BAKE_PERMISSIONS,
  BAKE_PERMISSION_NAMES,
  desktopPermissionKey,
  isBakePermissionName,
  type ResolvedPermissions,
} from '@bake-native/codegen';

/** A module or view of the app with the `@permission` names of its spec. */
export interface InstalledNativePart {
  /** `native.Audio` or `the view MapView`: how a message names it. */
  label: string;
  permissions: readonly string[];
}

export interface InstalledPermissionProblem {
  permission: string;
  message: string;
}

type PermissionSpec = {
  permissions?: readonly string[];
  members: readonly { permissions?: readonly string[] }[];
};

/** Every `@permission` of a module spec: the module's own and its members'. */
export function specPermissions(spec: PermissionSpec): string[] {
  return [...new Set([...(spec.permissions ?? []), ...spec.members.flatMap((m) => m.permissions ?? [])])].sort();
}

/** The targets of apps that have to name their permissions. */
export type PermissionTarget = 'ios' | 'android' | 'mac' | 'windows';
export const isPermissionTarget = (target?: string): target is PermissionTarget =>
  target === 'ios' || target === 'android' || target === 'mac' || target === 'windows';

/** The permissions that the config sets to `false` for `target`. */
export const refusedPermissions = (target: PermissionTarget, resolved?: ResolvedPermissions): readonly string[] =>
  (target === 'mac' || target === 'windows' ? resolved?.[target]?.refused : resolved?.refused?.[target]) ?? [];

const list = (labels: readonly string[]) => labels.join(', ');

/**
 * The permissions that the app has on `target`: declared for it, or added by hand with `infoPlist` or
 * `usesPermissions`. One that only another target declares is none of them. One that needs nothing in the app on iOS,
 * macOS or Windows is there unless the config refuses it.
 */
export function declaredPermissions(target?: string, resolved?: ResolvedPermissions): string[] {
  if (!isPermissionTarget(target)) return [];
  const refused = refusedPermissions(target, resolved);
  if (target === 'mac' || target === 'windows')
    return BAKE_PERMISSION_NAMES.filter(
      (name) =>
        !refused.includes(name) &&
        (resolved?.[target]?.declared.includes(name) || desktopPermissionKey(target, name) === undefined),
    ).sort();
  const granted = new Set(resolved?.androidUsesPermissions);
  return BAKE_PERMISSION_NAMES.filter((name) => {
    if (refused.includes(name)) return false;
    if (resolved?.declaredOn[target].includes(name)) return true;
    const { iosInfoPlistKey: key, androidPermissions } = BAKE_PERMISSIONS[name];
    if (target === 'ios') return key === undefined || Object.hasOwn(resolved?.iosInfoPlist ?? {}, key);
    return androidPermissions.every((permission) => granted.has(permission));
  });
}

/**
 * What the app has to decide for its installed native parts. On iOS a missing usage text is an error,
 * because App Review rejects an app whose code uses a protected resource without one. Elsewhere it is a warning.
 * `false` for a permission in bake.config.ts settles it on every target. `used`: permissions of the parts in use, which
 * `permission-missing` checks already.
 */
export function installedPermissionProblems(
  target: string,
  parts: readonly InstalledNativePart[],
  used: readonly string[],
  resolved?: ResolvedPermissions,
): InstalledPermissionProblem[] {
  if (!isPermissionTarget(target)) return [];
  const byPermission = new Map<string, string[]>();
  for (const part of parts)
    for (const permission of part.permissions)
      byPermission.set(permission, [...(byPermission.get(permission) ?? []), part.label]);
  const refused = new Set(refusedPermissions(target, resolved));
  const problems: InstalledPermissionProblem[] = [];
  for (const permission of [...byPermission.keys()].sort()) {
    if (used.includes(permission) || refused.has(permission) || !isBakePermissionName(permission)) continue;
    const spec = BAKE_PERMISSIONS[permission];
    const labels = byPermission.get(permission)!;
    const [are, them] = labels.length === 1 ? ['is', 'it'] : ['are', 'them'];
    const installed = `${list(labels)} ${are} installed`;
    if (target === 'ios') {
      const key = spec.iosInfoPlistKey;
      if (!key || Object.hasOwn(resolved?.iosInfoPlist ?? {}, key)) continue;
      problems.push({
        permission,
        message:
          `${installed}, and the iOS app has no ${key} text for ${them}. The native code is in the app, used or not, ` +
          `so that an update can use it. App Review rejects an app with such code and no text. ` +
          `Add \`permissions: { ${permission}: 'Explain why the app needs ${permission}.' }\` to bake.config.ts, ` +
          `or \`permissions: { ${permission}: false }\` when the app will not ask for it.`,
      });
    } else {
      const granted = new Set(resolved?.androidUsesPermissions ?? []);
      if (
        target === 'android'
          ? resolved?.declaredOn.android.includes(permission) || spec.androidPermissions.some((p) => granted.has(p))
          : declaredPermissions(target, resolved).includes(permission)
      )
        continue;
      problems.push({
        permission,
        message:
          `${installed}, and bake.config.ts does not declare the permission "${permission}". ` +
          `An update that uses ${them} cannot add it to the installed app. ` +
          `Add \`permissions: { ${permission}: 'Explain why the app needs ${permission}.' }\`, ` +
          `or \`permissions: { ${permission}: false }\` to end this warning.`,
      });
    }
  }
  return problems;
}
