// @bake-native/testing: e2e.com engines and fixtures for BakeNative apps. See index.ts.
import type { EngineHandle } from '@e2e-dev/core/engine';

export type UntilCondition = { text: string } | { noText: string } | 'idle' | 'netIdle';

export interface Clock {
  /** Runs timers due within `ms` virtual ms, then moves time to now + ms. */
  advance(ms: number): Promise<void>;
  /** Runs every timer due within `maxMs` (default 10 000). */
  settle(options?: { maxMs?: number }): Promise<void>;
  /** Advances a frame (or `stepMs`) at a time until `cond` holds; throws after `maxMs` (default 10 000). */
  until(cond: UntilCondition, options?: { stepMs?: number; maxMs?: number }): Promise<{ met: true; elapsedMs: number }>;
}

export type RouteAction =
  | { fulfill: { status?: number; headers?: Record<string, string>; json?: unknown; body?: string } }
  | 'abort'
  | { abort: true | string }
  | 'continue';

export interface NetRequest {
  method: string;
  url: string;
  body: string | null;
  /** A route answered it (fulfill, abort or continue). */
  routed: boolean;
}

export interface Net {
  /** `url`: a glob where `*` matches any run of characters, `/` included. */
  route(
    url: string,
    action: RouteAction,
    options?: { method?: string; delayMs?: number; times?: number },
  ): Promise<void>;
  unroute(url?: string): Promise<void>;
  requests(options?: { clear?: boolean }): Promise<NetRequest[]>;
}

export interface Perf {
  snapshot(): Promise<{ platform: string; [key: string]: unknown }>;
}

/** `bake inspect errors` (debug cores): the root's error records and what the red error overlay shows. */
export interface Errors {
  list(): Promise<{
    count: number;
    errors: { id: number; kind: string; message: string; stack: string; [key: string]: unknown }[];
    /** Windows: the overlay's state (shown, count, kind, title, message, meta, stack, id, buttons). */
    overlay?: {
      shown: boolean;
      count: number;
      kind?: string;
      title?: string;
      message?: string;
      meta?: string;
      stack?: string;
      id?: number;
      buttons: string[];
    };
    [key: string]: unknown;
  }>;
}

/**
 * The app as drawn at the clock. Apple debug apps answer `bake inspect capture`: the root view's
 * presentation layers rendered at the screen scale, FNV-1a 64 `hash` of the RGBA bytes, a PNG at
 * `path` when given. Web: every CSS animation moved to the clock, `hash: null` (take
 * `app.screenshot()` next).
 */
export interface Capture {
  shot(options?: { path?: string }): Promise<{
    hash: string | null;
    path?: string;
    width?: number;
    height?: number;
    clock_ns?: number;
    driven?: boolean;
  }>;
}

export interface BakeFixtures {
  clock: Clock;
  net: Net;
  perf: Perf;
  capture: Capture;
}

/** How the root took over its first screen (`bake inspect tree` `adoption`). */
export interface Launch {
  adoption(): Promise<{
    phase: string;
    matched: number;
    views_created: number;
    mismatch: string;
    [key: string]: unknown;
  } | null>;
}

/** The Windows fixtures: the shared ones plus `errors` and `launch`. */
export interface BakeWindowsFixtures extends BakeFixtures {
  errors: Errors;
  launch: Launch;
}

/** `web()` from @e2e-dev/web plus a fake clock and the `clock` / `net` / `perf` fixtures. */
export function bakeWeb<F extends object>(
  web: (options: any) => EngineHandle<F>,
  options?: Record<string, unknown>,
): EngineHandle<F & BakeFixtures>;

/** A Windows debug BakeNative app driven through `bake inspect` (fresh process per attempt, driven clock). */
export function bakeWindows(options: {
  exe: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  launchTimeoutMs?: number;
  /** BAKE_CLOCK=driven (default true). */
  driven?: boolean;
}): EngineHandle<BakeWindowsFixtures>;

/** An iOS simulator debug BakeNative app driven through `bake inspect` over its localhost transport
 *  (launched fresh per attempt with `simctl launch`, driven clock). */
export function bakeIosSim(options: {
  udid: string;
  bundleId: string;
  args?: string[];
  env?: Record<string, string>;
  launchTimeoutMs?: number;
  /** BAKE_CLOCK=driven (default true). */
  driven?: boolean;
}): EngineHandle<BakeWindowsFixtures>;

/** A macOS debug BakeNative app driven through `bake inspect` over its localhost transport (fresh
 *  process per attempt, driven clock): a host that stays up with a bundle (Parity5Mac --serve). */
export function bakeMac(options: {
  exe: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  launchTimeoutMs?: number;
  /** BAKE_CLOCK=driven (default true). */
  driven?: boolean;
  /** The ScreenCaptureKit recorder for screenshots and `app.startRecording()` (default: BAKE_MAC_CAPTURE_TOOL or tools/bake-mac/.build/release/bake-mac-capture). */
  captureTool?: string;
  /** Wait for `bake inspect` views at launch (default true; false for a host that opens its screen later). */
  waitForInspect?: boolean;
  /** How a tap reaches the app: 'core' (default, `bake inspect act`: the core gets the click) or 'host'
   *  (`bake inspect host_tap`: the host's own hit test and mouse handling, in its process; `screen.tapAt` too). */
  input?: 'core' | 'host';
}): EngineHandle<BakeWindowsFixtures>;
