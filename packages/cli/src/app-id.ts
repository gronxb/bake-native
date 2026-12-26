// The id of an app: what its files are kept under on a desktop, and the default of a packaged app.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

/** The `app` of bake.config.ts, as far as it names an id. */
export interface AppIds {
  appId?: string;
  mac?: { appId?: string };
  windows?: { appId?: string };
}

/** package.json `name`, else the project folder's name (what `bake package desktop` falls back to). */
export function packageName(root: string): string {
  const file = join(root, 'package.json');
  try {
    const name = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).name : undefined;
    if (typeof name === 'string' && name) return name;
  } catch {}
  return basename(resolve(root));
}

/** The id of an app that names none: `@acme/my-app` is `com.bakenative.app.myapp`. */
export function defaultAppId(name: string): string {
  const word = (name.split('/').at(-1) ?? '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
  // A folder may have a name without any such letter.
  return `com.bakenative.app.${word || `x${createHash('sha256').update(name).digest('hex').slice(0, 12)}`}`;
}

/**
 * The id the desktop app in `root` keeps its files under. `bake dev` also runs an app without `app.appId`;
 * two of those with one package name share their files. `bake package desktop` refuses one.
 */
export function desktopAppId(target: 'mac' | 'windows', app: AppIds | undefined, root: string): string {
  return app?.[target]?.appId ?? app?.appId ?? defaultAppId(packageName(root));
}
