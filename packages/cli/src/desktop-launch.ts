// How bake dev starts a desktop host (the GPUI `bakenative-app` on Windows and macOS): the bundle
// to run, bake dev's control server, and the window title, which is the app's name as in a
// packaged app.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * The name a desktop app's window and installer show: `app.name`, else the package name's last
 * segment in Title Case (`@acme/receipts-app` → `Receipts App`). Undefined when neither gives one.
 */
export function desktopDisplayName(appName: string | undefined, packageName: string | undefined): string | undefined {
  if (appName?.trim()) return appName;
  const words = (packageName?.split('/').at(-1) ?? '').split('-').filter(Boolean);
  return words.length ? words.map((word) => word[0].toUpperCase() + word.slice(1)).join(' ') : undefined;
}

export interface DesktopLaunchInput {
  /** The build directory holding `app.hbc` or `app.js`. */
  dir: string;
  build: number;
  /** bake dev's control server (`127.0.0.1:<port>`), or undefined without one. */
  address: string | undefined;
  /** The window title; undefined keeps the host's own. */
  title: string | undefined;
  env: NodeJS.ProcessEnv;
  extraEnv?: Record<string, string | undefined>;
}

/** The arguments and environment a desktop host is started with. */
export function desktopLaunch({ dir, build, address, title, env: base, extraEnv }: DesktopLaunchInput) {
  const bundle = [join(dir, 'app.hbc'), join(dir, 'app.js')].find((p) => existsSync(p)) ?? join(dir, 'app.hbc');
  const env: NodeJS.ProcessEnv = {
    ...base,
    BAKE_BUNDLE: resolve(dir),
    ...(address && { BAKE_DEV_SERVER: address, BAKE_DEV_BUILD: String(build) }),
  };
  for (const [key, value] of Object.entries(extraEnv ?? {})) if (value !== undefined) env[key] = value;
  return {
    args: ['--bundle', bundle, ...(address ? ['--dev-server', address] : []), ...(title ? ['--title', title] : [])],
    env,
  };
}
