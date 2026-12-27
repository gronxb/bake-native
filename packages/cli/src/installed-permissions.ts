// The permissions of the native modules and views in the binary, used by the bundle or not. An over-the-air
// update can call them, but it cannot add the text iOS shows or an Android permission.
import {
  BAKE_PERMISSIONS,
  BAKE_PERMISSION_NAMES,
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

const list = (labels: readonly string[]) => labels.join(', ');

/**
 * The permissions that the app has on `target`: declared for it, or added by hand with `infoPlist` or
 * `usesPermissions`. One that only another target declares is none of them. One that iOS wants no text for is there
 * unless the config refuses it.
 */
export function declaredPermissions(target?: string, resolved?: ResolvedPermissions): string[] {
  if (target !== 'ios' && target !== 'android') return [];
  const granted = new Set(resolved?.androidUsesPermissions);
  return BAKE_PERMISSION_NAMES.filter((name) => {
    if (resolved?.refused?.[target]?.includes(name)) return false;
    if (resolved?.declaredOn[target].includes(name)) return true;
    const { iosInfoPlistKey: key, androidPermissions } = BAKE_PERMISSIONS[name];
    if (target === 'ios') return key === undefined || Object.hasOwn(resolved?.iosInfoPlist ?? {}, key);
    return androidPermissions.every((permission) => granted.has(permission));
  });
}

/**
 * What the app has to decide for its installed native parts. On iOS a missing usage text is an error,
 * because App Review rejects an app whose code uses a protected resource without one. On Android it is a warning.
 * `false` for a permission in bake.config.ts settles it on both. `used`: permissions of the parts in use, which
 * `permission-missing` checks already.
 */
export function installedPermissionProblems(
  target: string,
  parts: readonly InstalledNativePart[],
  used: readonly string[],
  resolved?: ResolvedPermissions,
): InstalledPermissionProblem[] {
  if (target !== 'ios' && target !== 'android') return [];
  const byPermission = new Map<string, string[]>();
  for (const part of parts)
    for (const permission of part.permissions)
      byPermission.set(permission, [...(byPermission.get(permission) ?? []), part.label]);
  const refused = new Set<string>(resolved?.refused?.[target] ?? []);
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
      if (resolved?.declaredOn.android.includes(permission) || spec.androidPermissions.some((p) => granted.has(p)))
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
