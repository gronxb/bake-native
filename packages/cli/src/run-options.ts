import type { BakeTarget } from './config.js';

export const RUN_PLATFORMS = ['ios', 'android', 'mac', 'macos', 'windows', 'web'] as const;
export type RunPlatform = (typeof RUN_PLATFORMS)[number];

export interface RunTargetInput {
  platform?: RunPlatform;
  target?: RunPlatform;
}

export interface RunOptionValidationInput {
  device?: boolean;
  team?: string;
  simulator?: string;
  udid?: string;
  emulator?: string;
  serial?: string;
  session?: string;
  bakenative?: string;
  host?: string;
  release?: boolean;
  port?: number;
  hermesc?: string;
  hermescFlags?: string;
  json?: boolean;
  noDev?: boolean;
  devtoolsServer?: boolean;
  openDevtools?: boolean;
  devtoolsPort?: number;
}

/**
 * The DevTools flag the user typed that asks for DevTools, for error messages.
 * `--no-devtools` / `--no-open-devtools` ask for nothing, so scripts may pass them to every run.
 */
function devtoolsFlag(input: RunOptionValidationInput): string | undefined {
  if (input.openDevtools) return '--open-devtools';
  if (input.devtoolsServer) return '--devtools';
  if (input.devtoolsPort !== undefined) return '--devtools-port';
  return undefined;
}

/** Normalize CLI platform aliases (`macos` -> `mac`) to BakeNative's canonical target name. */
export function normalizeRunTarget(platform: RunPlatform | undefined): BakeTarget | undefined {
  if (!platform) return undefined;
  return platform === 'macos' ? 'mac' : platform;
}

/** Resolve the single target for `bake run`, rejecting missing or duplicate platform arguments. */
export function resolveRunTarget(input: RunTargetInput): BakeTarget {
  if (input.platform && input.target) throw new Error('Specify the platform once, by name or --target.');
  const target = normalizeRunTarget(input.platform ?? input.target);
  if (!target) throw new Error('Choose a platform with bake run <ios|android|mac|windows|web>.');
  return target;
}

/** Validate target-specific `bake run` flags before running any build or device lookup. */
export function validateRunOptions(target: BakeTarget, input: RunOptionValidationInput): void {
  const isMobile = target === 'ios' || target === 'android';
  const isDesktop = target === 'mac' || target === 'windows';
  const isWeb = target === 'web';

  if (!isWeb) {
    if (input.port !== undefined) throw new Error('--port only applies when targeting web.');
  } else {
    if (input.bakenative !== undefined) throw new Error('--bakenative only applies to native targets.');
    if (input.hermesc !== undefined) throw new Error('--hermesc only applies to native targets.');
    if (input.hermescFlags !== undefined) throw new Error('--hermesc-flags only applies to native targets.');
  }

  if (!isDesktop && input.host !== undefined) {
    throw new Error('--host only applies when targeting mac or windows.');
  }
  if (input.host !== undefined && input.release) {
    throw new Error('Cannot combine --host with --release.');
  }

  if (!isMobile) {
    if (input.device) throw new Error('--device only applies to ios and android.');
    if (input.session !== undefined) throw new Error('--session only applies to ios and android.');
  }

  if (target !== 'ios') {
    if (input.team !== undefined) throw new Error('--team applies only to iOS.');
    if (input.simulator !== undefined) throw new Error('--simulator applies only to iOS.');
    if (input.udid !== undefined) throw new Error('--udid applies only to iOS.');
  } else if (input.team && !input.device && !input.udid) {
    throw new Error('--team requires --device or a physical --udid.');
  }

  // DevTools runs only beside the HMR dev runner; one-shot launches never start it.
  const devtools = devtoolsFlag(input);
  const oneShot = input.release ? '--release' : input.noDev ? '--no-dev' : input.session !== undefined ? '--session' : undefined;
  if (devtools && oneShot) throw new Error(`${devtools} only applies in dev mode, not with ${oneShot}.`);

  if (target !== 'android') {
    if (input.emulator !== undefined) throw new Error('--emulator applies only to Android.');
    if (input.serial !== undefined) throw new Error('--serial applies only to Android.');
  }
}

/** Default reference viewport for `bake run` when `--viewport` is omitted. */
export function defaultRunViewport(target: BakeTarget): string {
  return target === 'ios' || target === 'android' ? '393x852' : '800x600';
}
