// Where each desktop target's host comes from. `node tests/e2e/prepare.ts macos|windows` builds the
// default; a run that brings its own build (a CI artifact, a second build under test) names it.
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Env } from './types.ts';

const e2eRoot = fileURLToPath(new URL('..', import.meta.url));

/** What prepare.ts stages, from tests/e2e. */
export const DEFAULT_DESKTOP_HOST = {
  macos: '.out/desktop/mac/BakeNative E2E.app',
  windows: '.out/desktop/windows',
} as const;

const HOST_EXE = 'bakenative-app.exe';

function given(env: Env, name: string, base: string): string | undefined {
  const value = env[name]?.trim();
  if (!value) return undefined;
  return isAbsolute(value) ? value : resolve(base, value);
}

/** The macOS app bundle: E2E_MACOS_APP (absolute, or from the working directory), else the staged one. */
export function macosApp(env: Env = process.env, cwd: string = process.cwd()): string {
  return given(env, 'E2E_MACOS_APP', cwd) ?? resolve(e2eRoot, DEFAULT_DESKTOP_HOST.macos);
}

/**
 * The Windows host executable. E2E_WINDOWS_HOST_DIR names the directory that holds it with its
 * probe and the Hermes DLLs (absolute, or from the working directory), else the staged one.
 */
export function windowsHostExe(env: Env = process.env, cwd: string = process.cwd()): string {
  const dir = given(env, 'E2E_WINDOWS_HOST_DIR', cwd) ?? resolve(e2eRoot, DEFAULT_DESKTOP_HOST.windows);
  return resolve(dir, HOST_EXE);
}
