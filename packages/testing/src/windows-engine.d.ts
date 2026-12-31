import type { EngineHandle, EngineTransport } from '@e2e-dev/core/engine';

/** The platform label of a Windows target: `windows`, or `windows-<leg>` in lower case. */
export type WindowsPlatform = 'windows' | `windows-${string}`;

/** Options of the Windows engine (JSON: they cross the protocol's `initialize`). */
export interface WindowsEngineOptions<P extends WindowsPlatform = WindowsPlatform> {
  /** The host's exe (`bakenative-app.exe`); a relative path is against the project root. */
  exe: string;
  /** `bakenative-win-probe.exe`; default: next to `exe`. */
  probe?: string;
  /**
   * The arguments of every launch, such as `['--args-file', file]`. On a target with
   * `app.linkBase`, `app.open(path)` adds the link's query after them ({@link linkArguments}).
   */
  args?: string[];
  /** Environment of the app, over the worker's own. */
  env?: Record<string, string>;
  /**
   * When a launch is done. `content` (default): the window lists something of the app's in its
   * accessibility tree. `window`: the window is up, for a host with no accessibility tree, which
   * a test then only captures.
   */
  ready?: 'content' | 'window';
  /**
   * The platform label of the target, which a test's `platforms` names (default `windows`). A
   * target that runs only the tests written for it takes a label of its own, such as
   * `windows-parity5`: the tests of the E2E suite, which name `windows`, then skip it.
   */
  platform?: P;
  /** How long a launch may take until it is ready (default 30000). */
  launchTimeoutMs?: number;
}

/** {@link WindowsEngineOptions} with the defaults filled in. */
export interface CheckedWindowsEngineOptions {
  exe: string;
  probe?: string;
  args: string[];
  env: Record<string, string>;
  ready: 'content' | 'window';
  platform: WindowsPlatform;
  launchTimeoutMs: number;
}

/** What a launch runs: absolute paths, the arguments, and the app's whole environment. */
export interface WindowsLaunchPlan {
  exe: string;
  probe: string;
  args: string[];
  env: Record<string, string>;
  ready: 'content' | 'window';
  launchTimeoutMs: number;
}

/** What a session on a Windows target holds beside `screen` and `app`. */
export interface WindowsDesktopFixtures {
  readonly desktop: {
    readonly keyboard: {
      /** Types text into the field that has the focus; fails when no field has it. */
      type(text: string): Promise<void>;
    };
  };
}

/**
 * The target's engine: `connectEngine` to the server, which `transport` starts (by default this
 * file in a Node process of its own). The platform is `windows` unless the options name another label; one worker.
 */
export function windowsEngine<P extends WindowsPlatform = 'windows'>(
  options: WindowsEngineOptions<P>,
  connection?: { transport?: EngineTransport },
): EngineHandle<WindowsDesktopFixtures, P>;

/** The engine the server serves (`serveEngine(bakeWindowsHost)`), also usable in this process. */
export function bakeWindowsHost<P extends WindowsPlatform = 'windows'>(
  options: WindowsEngineOptions<P>,
): EngineHandle<{}, P>;

/** The options as the engine uses them; a wrong or unknown one is a TypeError. */
export function checkOptions(options: WindowsEngineOptions): CheckedWindowsEngineOptions;

/**
 * What a launch runs: `exe` and `probe` against `projectRoot` (the probe next to the exe by
 * default), `args` as given, and `env` under the options' `env`.
 */
export function launchPlan(
  options: WindowsEngineOptions,
  projectRoot: string,
  env?: Record<string, string | undefined>,
): WindowsLaunchPlan;

/**
 * A link's query as the arguments `app.open(path)` adds to a launch, in the link's order:
 * `bake-parity5://cell?size=390x844&hold` is `['--size', '390x844', '--hold']`. What comes
 * before the query names the launch and is not passed.
 */
export function linkArguments(link: string): string[];

/** Starts the native probe: one JSON request per line, answered by id. A failure rejects with an EngineError carrying the probe's `probeCode`. */
export function startProbe(path: string): {
  call(cmd: string, args?: Record<string, unknown>): Promise<any>;
  close(): void;
};
