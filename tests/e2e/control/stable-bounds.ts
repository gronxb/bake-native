// Pure bounds-stability logic: waits until a target's bounding box stands still across two
// consecutive readings separated by a short settle interval (mirroring Playwright's actionability
// stability check). Zero dependency on engines, OS APIs, or global timers so unit tests run in
// milliseconds with injected clocks and readers.

export interface BoundsRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BoundsPoint {
  readonly x: number;
  readonly y: number;
}

export interface BoundsSample<T> {
  readonly rect: BoundsRect;
  readonly value: T;
}

export type StableBoundsFailureReason = 'disappeared' | 'unstable' | 'aborted';

/** Short pause between consecutive readings (~3 frames at 60 Hz): fast when still, wide enough to catch motion. */
export const DEFAULT_SETTLE_INTERVAL_MS = 50;

/** Maximum allowed drift per edge/dimension (px/dp) between consecutive stable readings. */
export const DEFAULT_TOLERANCE_PX = 1;

/** Default upper bound for a moving target to come to rest before failing closed. */
export const DEFAULT_STABLE_TIMEOUT_MS = 5_000;

export class StableBoundsError extends Error {
  readonly reason: StableBoundsFailureReason;
  readonly reads: number;
  readonly elapsedMs: number;
  readonly previousRect?: BoundsRect;
  readonly lastRect?: BoundsRect;

  constructor(
    reason: StableBoundsFailureReason,
    message: string,
    details: {
      readonly reads: number;
      readonly elapsedMs: number;
      readonly previousRect?: BoundsRect;
      readonly lastRect?: BoundsRect;
    },
  ) {
    super(message);
    this.name = 'StableBoundsError';
    this.reason = reason;
    this.reads = details.reads;
    this.elapsedMs = details.elapsedMs;
    this.previousRect = details.previousRect;
    this.lastRect = details.lastRect;
  }
}

export interface WaitForStableBoundsOptions<T> {
  /** Reads the target's latest bounds + payload, or returns null/undefined when absent or unmeasurable. */
  readonly read: () => Promise<BoundsSample<T> | null | undefined>;
  /** Optional first sample already obtained (for example from locate), avoiding a redundant initial read. */
  readonly initial?: BoundsSample<T>;
  /** Human-readable target label included in failure diagnostics. */
  readonly label?: string;
  /** Minimum pause between consecutive readings in milliseconds (default: 50). */
  readonly settleIntervalMs?: number;
  /** Maximum allowed delta in px/dp on x, y, width, and height (default: 1). */
  readonly tolerancePx?: number;
  /** Maximum wall-clock time to wait for stability in milliseconds (default: 5000). */
  readonly timeoutMs?: number;
  /** Optional abort signal cancelling the wait immediately. */
  readonly signal?: AbortSignal;
  /** Injectable monotonic clock in milliseconds (default: Date.now). */
  readonly now?: () => number;
  /** Injectable sleep function (default: timer promise respecting signal). */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface StableBoundsResult<T> {
  readonly value: T;
  readonly rect: BoundsRect;
  readonly center: BoundsPoint;
  readonly reads: number;
  readonly elapsedMs: number;
}

/** Whether `rect` has finite coordinates and strictly positive area. */
export function hasValidBounds(rect: BoundsRect | null | undefined): rect is BoundsRect {
  return (
    rect !== null &&
    rect !== undefined &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

/** Whether two valid bounding boxes agree within `tolerancePx` on x, y, width, and height. */
export function rectsMatch(
  a: BoundsRect | null | undefined,
  b: BoundsRect | null | undefined,
  tolerancePx = DEFAULT_TOLERANCE_PX,
): boolean {
  if (!hasValidBounds(a) || !hasValidBounds(b)) return false;
  if (!Number.isFinite(tolerancePx) || tolerancePx < 0) return false;
  return (
    Math.abs(a.x - b.x) <= tolerancePx &&
    Math.abs(a.y - b.y) <= tolerancePx &&
    Math.abs(a.width - b.width) <= tolerancePx &&
    Math.abs(a.height - b.height) <= tolerancePx
  );
}

/** Center coordinate of a bounding box. */
export function boundsCenter(rect: BoundsRect): BoundsPoint {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function formatCoord(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/** Concise diagnostic representation of a bounding box, e.g. `(x=20, y=1040, w=350, h=44)`. */
export function formatRect(rect: BoundsRect): string {
  return `(x=${formatCoord(rect.x)}, y=${formatCoord(rect.y)}, w=${formatCoord(rect.width)}, h=${formatCoord(rect.height)})`;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function assertNonNegativeFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative finite number, got ${String(value)}`);
  }
}

/**
 * Polls `read` until two consecutive readings separated by `settleIntervalMs` match within
 * `tolerancePx` on `x`, `y`, `width`, and `height`, then returns the latest reading and its
 * center coordinate.
 *
 * - Stationary targets confirm on the second reading with only one `settleIntervalMs` pause.
 * - Moving targets wait until the final rect repeats consecutively, never returning stale bounds.
 * - Targets that disappear or lose valid bounds fail immediately with `reason: 'disappeared'`.
 * - Targets that never stabilize within `timeoutMs` fail closed with `reason: 'unstable'` naming
 *   the last two observed rects.
 */
export async function waitForStableBounds<T>(options: WaitForStableBoundsOptions<T>): Promise<StableBoundsResult<T>> {
  const label = options.label?.trim() || 'target';
  const settleIntervalMs = options.settleIntervalMs ?? DEFAULT_SETTLE_INTERVAL_MS;
  const tolerancePx = options.tolerancePx ?? DEFAULT_TOLERANCE_PX;
  const timeoutMs = options.timeoutMs ?? DEFAULT_STABLE_TIMEOUT_MS;
  const signal = options.signal;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;

  assertNonNegativeFinite('settleIntervalMs', settleIntervalMs);
  assertNonNegativeFinite('tolerancePx', tolerancePx);
  assertNonNegativeFinite('timeoutMs', timeoutMs);

  const startedAt = now();
  const elapsed = () => Math.max(0, now() - startedAt);

  const makeAbortedError = (reads: number, previousRect?: BoundsRect, lastRect?: BoundsRect) =>
    new StableBoundsError('aborted', `Waiting for stable bounds of "${label}" was cancelled`, {
      reads,
      elapsedMs: elapsed(),
      previousRect,
      lastRect,
    });

  const makeDisappearedError = (reads: number, previousRect?: BoundsRect) => {
    const detail = previousRect ? ` (last rect: ${formatRect(previousRect)})` : '';
    return new StableBoundsError(
      'disappeared',
      `Target "${label}" disappeared before its bounds stabilized after ${reads} reads (${elapsed()}ms)${detail}`,
      { reads, elapsedMs: elapsed(), previousRect },
    );
  };

  const makeUnstableError = (previousRect: BoundsRect, lastRect: BoundsRect, reads: number) =>
    new StableBoundsError(
      'unstable',
      `Target "${label}" bounds did not stabilize within ${timeoutMs}ms after ${reads} reads ` +
        `(last two rects: ${formatRect(previousRect)} -> ${formatRect(lastRect)}, tolerance <= ${formatCoord(tolerancePx)}px)`,
      { reads, elapsedMs: elapsed(), previousRect, lastRect },
    );

  if (signal?.aborted) throw makeAbortedError(0);

  let previous: BoundsSample<T>;
  let reads: number;

  if (options.initial !== undefined) {
    if (!hasValidBounds(options.initial.rect)) throw makeDisappearedError(1);
    previous = options.initial;
    reads = 1;
  } else {
    const first = await options.read();
    reads = 1;
    if (signal?.aborted) throw makeAbortedError(reads, first?.rect);
    if (!first || !hasValidBounds(first.rect)) throw makeDisappearedError(reads);
    previous = first;
  }

  let lastDifferentRect: BoundsRect | undefined;

  for (;;) {
    if (signal?.aborted) throw makeAbortedError(reads, lastDifferentRect ?? previous.rect, previous.rect);

    const remaining = timeoutMs - elapsed();
    if (reads >= 2 && remaining <= 0) {
      throw makeUnstableError(lastDifferentRect ?? previous.rect, previous.rect, reads);
    }

    const waitMs = remaining > 0 ? Math.min(settleIntervalMs, remaining) : 0;
    if (waitMs > 0) {
      await sleep(waitMs, signal);
      if (signal?.aborted) throw makeAbortedError(reads, lastDifferentRect ?? previous.rect, previous.rect);
    }

    const next = await options.read();
    reads += 1;

    if (signal?.aborted) throw makeAbortedError(reads, previous.rect, next?.rect);
    if (!next || !hasValidBounds(next.rect)) {
      throw makeDisappearedError(reads, previous.rect);
    }

    if (rectsMatch(previous.rect, next.rect, tolerancePx)) {
      return {
        value: next.value,
        rect: next.rect,
        center: boundsCenter(next.rect),
        reads,
        elapsedMs: elapsed(),
      };
    }

    if (elapsed() >= timeoutMs) {
      throw makeUnstableError(previous.rect, next.rect, reads);
    }

    lastDifferentRect = previous.rect;
    previous = next;
  }
}
