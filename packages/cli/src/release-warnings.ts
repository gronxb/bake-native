const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/**
 * The native modules and views the bundle uses that the host app brings (`requires` of the package manifest). The
 * package only promises them, so the host team has to know which ones this update needs.
 */
export function hostSupplied(
  bundle: { requires?: { native?: object; nativeModules?: unknown }; registryViews?: unknown },
  pkg: { requires?: unknown },
): string[] {
  const { native, nativeModules } = bundle.requires ?? {};
  const used = new Set([
    ...Object.keys(native ?? {}).map((key) => key.split('.')[0]!),
    ...list(nativeModules),
    ...list(bundle.registryViews),
  ]);
  return list(pkg.requires)
    .filter((name) => used.has(name))
    .sort();
}

/** The views of `native/<name>` that the bundle shows, and neither the package nor its host has. */
export function missingViews(
  bundle: { registryViews?: unknown },
  pkg: { requires?: unknown; provides?: { registryViews?: unknown } },
): string[] {
  // An older package does not say which views it has: `releaseWarnings`.
  if (!Array.isArray(pkg.provides?.registryViews)) return [];
  const have = [...list(pkg.provides.registryViews), ...list(pkg.requires)];
  return list(bundle.registryViews)
    .filter((name) => !have.includes(name))
    .map((name) => `view \`${name}\`: the installed app does not have it (ship a new app with this view)`);
}

/**
 * What `bake release check` cannot judge: permissions that a call of the bundle may need, although it does not name
 * the native member (`unclearPermissions` in manifest.json), and that the installed app does not have.
 */
export function releaseWarnings(
  bundle: { unclearPermissions?: unknown; registryViews?: unknown; requires?: { permissions?: unknown } },
  pkg: { platform?: unknown; provides?: { permissions?: unknown; registryViews?: unknown } },
): string[] {
  const have = list(pkg.provides?.permissions);
  // A desktop package from 0.13.0 repeats what its first bundle used, whatever the app has.
  const desktop = pkg.platform === 'mac' || pkg.platform === 'windows';
  const claimed =
    desktop && !Array.isArray(pkg.provides?.registryViews)
      ? list(bundle.requires?.permissions).filter((permission) => have.includes(permission))
      : [];
  const views = Array.isArray(pkg.provides?.registryViews) ? [] : list(bundle.registryViews);
  const permissions = list(bundle.unclearPermissions)
    .filter((permission) => !have.includes(permission))
    .map(
      (permission) =>
        `cannot judge the permission \`${permission}\`: the bundle has a call that does not name its native member, ` +
        `and the package does not declare this permission. If the call needs it, it fails in the installed app`,
    );
  return [
    ...(claimed.length
      ? [
          `cannot judge the permissions ${claimed.map((name) => `\`${name}\``).join(', ')}: the package is from an older version, ` +
            `which lists what its first bundle used, not what the app has. If the app lacks one, the call fails there`,
        ]
      : []),
    ...permissions,
    ...views.map(
      (name) =>
        `cannot judge the view \`${name}\`: the package is from an older version, which does not list its views. ` +
        `If the installed app lacks it, the view does not work there`,
    ),
  ];
}
