/**
 * What `bake release check` cannot judge: permissions that a call of the bundle may need, although it does not name
 * the native member (`unclearPermissions` in manifest.json), and that the installed app does not have.
 */
export function releaseWarnings(
  bundle: { unclearPermissions?: unknown },
  pkg: { provides?: { permissions?: unknown } },
): string[] {
  const list = (value: unknown) =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  const have = list(pkg.provides?.permissions);
  return list(bundle.unclearPermissions)
    .filter((permission) => !have.includes(permission))
    .map(
      (permission) =>
        `cannot judge the permission \`${permission}\`: the bundle has a call that does not name its native member, ` +
        `and the package does not declare this permission. If the call needs it, it fails in the installed app`,
    );
}
