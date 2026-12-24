import { join, resolve } from 'node:path';

export type CargoDirs = {
  /** A program the workspace build of the Rust tests makes. */
  debugBinary: (name: string) => string;
  /** Env for the short release builds (the CSS linter, the Studio WASM, the docs' demo builds), and
   *  for every step that runs `bake`: its build of the linter finds the one of native-tools here and
   *  waits for no lock another stage holds. */
  toolsCargo: { CARGO_TARGET_DIR: string; CARGO_BUILD_BUILD_DIR: string };
  /** Env for all steps of a stage. */
  stageEnv: Record<string, Record<string, string>>;
};

/** Which cargo folder each part of the check builds in, below `target`. */
export function cargoDirs(target: string, platform: string = process.platform): CargoDirs {
  // .cargo/config.toml keeps build files in {workspace-root}/target whatever CARGO_TARGET_DIR says, and
  // cargo locks that directory: the tools get a build directory of their own as well.
  const tools = join(target, 'tools');
  const toolsCargo = { CARGO_TARGET_DIR: tools, CARGO_BUILD_BUILD_DIR: join(tools, 'build') };
  return {
    debugBinary: (name) => resolve(target, 'debug', platform === 'win32' ? name + '.exe' : name),
    toolsCargo,
    // The Apple slices share no artifacts with the workspace build of the Rust tests.
    stageEnv: {
      'rust-apple': { CARGO_TARGET_DIR: join(target, 'apple-xcframework') },
      'native-tools': toolsCargo,
    },
  };
}
