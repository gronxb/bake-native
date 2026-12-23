// The manifest's `app`: the name that keeps two apps in one process apart. A native host saves the
// choice of `setLocale` under it, so a build that has a choice to save needs a name.

/**
 * `name` of the project's own package.json (`packageJson`: its text, or null without the file).
 * Throws when the app has more than one language and no name.
 */
export function appName(packageJson: string | null, locales: readonly string[] = []): string | undefined {
  const { name } = JSON.parse(packageJson ?? '{}') as { name?: unknown };
  if (typeof name === 'string' && name.trim()) return name.trim();
  if (locales.length > 1)
    throw new Error(
      `package.json needs a "name": locales has ${locales.length} languages (${locales.join(', ')}), and the app ` +
        `saves the language that setLocale() chooses under this name. Add a name that no other app in the same host uses.`,
    );
  return undefined;
}
