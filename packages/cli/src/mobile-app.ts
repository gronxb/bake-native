// The scaffold's native build consumes the already published dist/<target> bundle.
// Both bake run and bake package use this path, including the exact same runtime and assets.
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, cpSync } from 'node:fs';
import { basename, join } from 'node:path';
import { buildAndroidApp } from './mobile-android-build.js';
import { buildIosApp } from './mobile-ios-build.js';
import type { IntlUse } from './build-checks.ts';
import type { ResolvedPermissions } from '@bake-native/codegen';
import { execTool, ToolError } from './tool-run.js';

export type MobileBuildOptions = {
  root: string;
  out: string;
  target: 'ios' | 'android';
  run?: boolean;
  hermesc?: string;
  release?: boolean;
  bakenative?: string;
  device?: boolean;
  deviceId?: string;
  team?: string;
  ipa?: boolean;
  exportOptions?: string;
  authKeyPath?: string;
  authKeyId?: string;
  authKeyIssuerId?: string;
  aab?: boolean;
  abi?: string;
  iosMinimumOSVersion?: string;
  permissions?: ResolvedPermissions;
  artifacts?: Record<string, string>;
  /** Where the app reads the APIs of its Intl library, for the error when the package lacks it. */
  intlUses?: IntlUse[];
};

export type MobileBuildTools = {
  exec: typeof execTool;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
};

const tools: MobileBuildTools = {
  env: process.env,
  platform: process.platform,
  exec(tool, args, options) {
    try {
      const key = basename(tool, '.exe').toUpperCase();
      const configured = process.env[`BAKE_TOOL_TIMEOUT_${key}`] || process.env.BAKE_TOOL_TIMEOUT;
      return execTool(tool, args, { timeoutSec: configured ? undefined : 30 * 60, ...options });
    } catch (error) {
      // Xcode writes compiler diagnostics to stdout even with -quiet.
      if (error instanceof ToolError && error.stdout.trim())
        throw new Error(`${error.message}\n${error.stdout.trim().slice(-8192)}`, { cause: error });
      throw error;
    }
  },
};

export function buildMobileApp(opts: MobileBuildOptions, deps = tools): { output: string } {
  const { root, target, out } = opts;
  const host = join(root, target);
  const project = join(host, target === 'ios' ? 'project.yml' : 'settings.gradle.kts');
  if (!existsSync(project))
    throw new Error(`Missing ${project}. Generate the native host with pnpm create bake-app --targets ${target}.`);
  const bundle = join(root, 'dist', target);
  if (!existsSync(join(bundle, 'app.hbc')))
    throw new Error(`Missing ${bundle}/app.hbc. Building a standalone app requires Hermes bytecode.`);
  const dest = join(
    out,
    'standalone',
    target === 'android' ? 'android' : opts.device || opts.ipa ? 'ios-device' : 'ios-simulator',
  );
  mkdirSync(dest, { recursive: true });
  const work = mkdtempSync(join(dest, '.build-'));
  try {
    const source = target === 'ios' ? buildIosApp(opts, deps, work, dest) : buildAndroidApp(opts, deps);
    if (!existsSync(source)) throw new Error(`Native build succeeded but did not produce ${source}.`);
    const output = join(dest, basename(source));
    // A failed native build or copy must not destroy a previous successful product.
    const staged = join(work, 'product');
    cpSync(source, staged, { recursive: true, verbatimSymlinks: true });
    const old = join(work, 'previous');
    if (existsSync(output)) renameSync(output, old);
    try {
      renameSync(staged, output);
    } catch (error) {
      if (existsSync(old)) renameSync(old, output);
      throw error;
    }
    return { output };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
