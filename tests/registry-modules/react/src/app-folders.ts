/** `app.mac.appId` and `app.windows.appId` of bake.config.ts: the desktop builds put it into the folders of this app. */
export const APP_ID = 'com.bakenative.tests.registrymodules';

/**
 * Why this app may not write yet, or null. A desktop has no container for an app, so a wrong folder there
 * is one of the user or of another app.
 */
export function folderProblem(os: string, folders: Record<string, unknown>): string | null {
  for (const [name, uri] of Object.entries(folders)) {
    if (typeof uri !== 'string' || !uri.endsWith('/')) return `invalid ${name}: ${String(uri)}`;
    if ((os === 'macos' || os === 'windows') && !uri.split('/').includes(APP_ID))
      return `${name} is no folder of this app: ${uri}`;
  }
  return null;
}
