import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { Readable } from 'node:stream';
import { DEV_EVENT_PREFIX } from '../dev-native-bridge.ts';
import type { DevTiming, EmitFn } from '../dev-native-session.ts';
import type { ShownWatch, ShownWatchExtra } from './types.ts';

export const SHOWN_TIMEOUT_MS = 30000;

export type HostReportKind = 'shown' | 'failed' | 'console' | 'error';

export interface ParsedHostReportLine {
  kind: HostReportKind;
  rest: string;
}

export interface ParsedShownPayload {
  phase: string;
  appMs: number | undefined;
  shownDir: string;
}

export interface ShownWatchDeps {
  timeoutMs?: number;
  now?: () => number;
}

/** Parses one `bake-dev` or Android `BakeNativeDev(pid):` report line. */
export function parseHostReportLine(text: string): ParsedHostReportLine | null {
  const m =
    text.match(/bake-dev (shown|failed|console|error) ?(.*)$/) ??
    text.match(/BakeNativeDev\(\s*\d+\): (shown|failed|console|error) ?(.*)$/);
  if (!m) return null;
  return { kind: m[1] as HostReportKind, rest: m[2] };
}

/** Parses the payload after `shown ` (`<phase> <ms> <dir>`), falling back to raw dir when malformed. */
export function parseShownPayload(rest: string): ParsedShownPayload {
  const m = rest.match(/^(\S+) (-?\d+) (.*)$/);
  if (!m) return { phase: '', appMs: undefined, shownDir: rest };
  return { phase: m[1], appMs: Number(m[2]), shownDir: m[3] };
}

/** Checks whether the directory reported by the host matches this build's host or device directory. */
export function matchesExpectedBuildDir(shownDir: string, dir: string, deviceDir?: string): boolean {
  return shownDir === deviceDir || resolve(shownDir) === resolve(dir);
}

/** Splits an incoming stream chunk into complete non-empty lines plus the trailing partial remainder. */
export function consumeLines(rest: string, chunk: string): { lines: string[]; rest: string } {
  const parts = (rest + chunk).split(/\r?\n/);
  const nextRest = parts.pop()!;
  return { lines: parts.filter(Boolean), rest: nextRest };
}

/** Calls `fn` with each non-empty line of `stream`. */
export function eachLine(stream: Readable, fn: (line: string) => void): void {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    const consumed = consumeLines(rest, chunk);
    rest = consumed.rest;
    for (const l of consumed.lines) fn(l);
  });
}

/**
 * Reads a host's report lines (`bake-dev shown|failed|console|error …`, BakeNativeDev) for one build.
 * `line(text)` feeds it (true when the line was a report line); `promise` settles once the build's
 * first screen is shown (true), the launch failed or timed out (false), or `cancel()` is called.
 * A `shown` line for another directory than this build's (`dir`, or `deviceDir` on a device)
 * means the host ignored the bundle bake dev passed: that fails too. `shown(build, …)` is the same
 * report over the control connection, which names the build.
 */
export function createShownWatch(
  target: string,
  dir: string,
  timing: DevTiming,
  startAt: number,
  emit: EmitFn,
  extra: ShownWatchExtra = {},
  deps: ShownWatchDeps = {},
): ShownWatch {
  const timeoutMs = deps.timeoutMs ?? SHOWN_TIMEOUT_MS;
  const nowFn = deps.now ?? (() => performance.now());
  let settle!: (ok: boolean) => void;
  const promise = new Promise<boolean>((resolvePromise) => (settle = resolvePromise));
  let done = false;
  const finish = (ok: boolean) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    settle(ok);
  };
  const timer = setTimeout(() => {
    emit({
      event: 'notice',
      message: `${target}  build ${timing.build} started but did not report its first screen within ${timeoutMs / 1000} s (a debug build whose host calls BakeNativeDev?)`,
    });
    finish(false);
  }, timeoutMs);
  const shown = (phase: string, appMs: number | undefined) => {
    const now = nowFn();
    emit({
      event: 'shown',
      target,
      build: timing.build,
      ms: now - timing.saveAt,
      buildMs: timing.buildMs,
      launchMs: now - startAt,
      restart: extra.restart,
      reason: timing.reason,
      phase,
      appMs,
      ...extra.event,
    });
    finish(true);
  };
  return {
    promise,
    get done() {
      return done;
    },
    cancel: () => finish(false),
    shown(build, phase, appMs) {
      if (!done && build === timing.build) shown(phase, appMs);
    },
    line(text: string): boolean {
      const parsed = parseHostReportLine(text);
      if (!parsed) return false;
      const { kind, rest } = parsed;
      if (kind === 'console' || kind === 'error') {
        if (rest.includes(DEV_EVENT_PREFIX)) return true;
        emit({ event: 'log', target, line: kind === 'error' ? `error: ${rest}` : rest });
        return true;
      }
      if (done) return true;
      if (kind === 'shown') {
        const { phase, appMs, shownDir } = parseShownPayload(rest);
        if (!matchesExpectedBuildDir(shownDir, dir, extra.deviceDir)) {
          emit({
            event: 'notice',
            message: `${target}  the app shows ${shownDir}, not build ${timing.build}: it did not load the bundle bake dev passed`,
          });
          finish(false);
          return true;
        }
        shown(phase, appMs);
      } else {
        emit({ event: 'notice', message: `${target}  build ${timing.build} failed to launch: ${rest}` });
        finish(false);
      }
      return true;
    },
  };
}
