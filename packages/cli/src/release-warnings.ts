const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/**
 * The native modules and views the bundle uses that the host app brings (`requires` of the package manifest). The
 * package only promises them, so the host team has to know which ones this update needs.
 */
export function hostSupplied(
  bundle: { requires?: { native?: object; nativeModules?: unknown; views?: object } },
  pkg: { requires?: unknown },
): string[] {
  const { native, nativeModules, views } = bundle.requires ?? {};
  const used = new Set([
    ...Object.keys(native ?? {}).map((key) => key.split('.')[0]!),
    ...list(nativeModules),
    ...Object.keys(views ?? {}),
  ]);
  return list(pkg.requires)
    .filter((name) => used.has(name))
    .sort();
}

/**
 * What `bake release check` cannot judge: permissions that a call of the bundle may need, although it does not name
 * the native member (`unclearPermissions` in manifest.json), and that the installed app does not have.
 */
export function releaseWarnings(
  bundle: { unclearPermissions?: unknown },
  pkg: { provides?: { permissions?: unknown } },
): string[] {
  const have = list(pkg.provides?.permissions);
  return list(bundle.unclearPermissions)
    .filter((permission) => !have.includes(permission))
    .map(
      (permission) =>
        `cannot judge the permission \`${permission}\`: the bundle has a call that does not name its native member, ` +
        `and the package does not declare this permission. If the call needs it, it fails in the installed app`,
    );
}
