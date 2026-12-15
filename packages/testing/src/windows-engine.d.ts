import type { EngineHandle, EngineTransport, SemanticNode, ViewportSize } from '@e2e-dev/core/engine';

/** Options of the Windows engine (JSON: they cross the protocol's `initialize`). */
export interface WindowsEngineOptions {
  /** The desktop host's exe (`bakenative-app.exe`); a relative path is against the project root. */
  exe: string;
  /** `bakenative-win-probe.exe`; default: next to `exe`. */
  probe?: string;
  /** The arguments of every launch, such as `['--args-file', file]`. */
  args?: string[];
  /** Environment of the app, over the worker's own. */
  env?: Record<string, string>;
  /** How long a launch may take until the window lists content (default 30000). */
  launchTimeoutMs?: number;
}

/** {@link WindowsEngineOptions} with the defaults filled in. */
export interface CheckedWindowsEngineOptions {
  exe: string;
  probe?: string;
  args: string[];
  env: Record<string, string>;
  launchTimeoutMs: number;
}

/** What a launch runs: absolute paths, the arguments, and the app's whole environment. */
export interface WindowsLaunchPlan {
  exe: string;
  probe: string;
  args: string[];
  env: Record<string, string>;
  launchTimeoutMs: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What an action needs to reach a node of one observation again. */
export interface Binding {
  id: string;
  /** Control view child indexes from the window's element: how the probe finds the node again. */
  path: number[];
  /** The UI Automation runtime id the node had; the probe answers `stale` when it changed. */
  rid?: number[];
  parent?: string;
  role?: string;
  patterns: string[];
  rect?: Rect;
  disabled: boolean;
  focused: boolean;
  focusable: boolean;
  readonly: boolean;
  /** The number a RangeValue pattern reads. */
  range?: number;
}

/** The id of the observation root: the window, the same across observations and launches. */
export const ROOT_ID: 'root';

/**
 * The target's engine: `connectEngine` to the server, which `transport` starts (by default this
 * file in a Node process of its own). The platform is `windows`, with one worker.
 */
export function windowsEngine(
  options: WindowsEngineOptions,
  connection?: { transport?: EngineTransport },
): EngineHandle<{}, 'windows'>;

/** The engine the server serves (`serveEngine(bakeWindowsHost)`), also usable in this process. */
export function bakeWindowsHost(options: WindowsEngineOptions): EngineHandle<{}, 'windows'>;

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

/** Starts the native probe: one JSON request per line, answered by id. A failure rejects with an EngineError carrying the probe's `probeCode`. */
export function startProbe(path: string): {
  call(cmd: string, args?: Record<string, unknown>): Promise<any>;
  close(): void;
};

/**
 * A key of the contract grammar as the probe's `key` request: `vk` for a named key, `char` for a
 * character, and the modifiers held with it (`ControlOrMeta` is Control; `Meta` is refused).
 */
export function keyMessage(key: string): { vk?: number; char?: string; modifiers?: string[] };

/** Text as a person types it: runs of characters, with Enter for a line break and Tab for a tab. */
export function typedParts(text: string): ({ text: string } | { key: 'Enter' | 'Tab' })[];

/** The wheel turn (120 a notch) that scrolls `dips`, when a notch scrolls `linesPerNotch` lines of 24 DIPs. */
export function wheelUnits(dips: number, linesPerNotch?: number): number;

/** How far a swipe scrolls, in DIPs along each axis: `down` shows what is below, `right` what is to the right. */
export function swipeScroll(
  direction: 'up' | 'down' | 'left' | 'right',
  momentum: 'none' | 'slow' | 'fast' | undefined,
  box: { width: number; height: number },
): { x: number; y: number };

/**
 * The probe's `uia-tree` root as an observation: the SemanticNode tree, the bindings actions use,
 * and the viewport (the window's client area). `limits` cut names and text; `{}` keeps them whole.
 */
export function uiaToSemantic(
  uia: unknown,
  revision?: string,
  limits?: { name?: number; text?: number },
): { root: SemanticNode; bindings: Map<string, Binding>; viewport?: ViewportSize };

/** The point of `frame`, a little inside its edge, nearest the centre of `rect`. */
export function nearestPoint(frame: Rect, rect: Rect): { x: number; y: number };

/** The scroll, in DIPs along each axis, that brings the centre of `rect` to the centre of `frame`. */
export function scrollToward(frame: Rect, rect: Rect): { x: number; y: number };
