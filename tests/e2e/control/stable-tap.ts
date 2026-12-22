// Control-layer engine wrapper that enforces stable target bounds before coordinate-sensitive
// native actions (tap, doubleTap, multiTap, secondaryTap, longPress, hover, focus, check,
// uncheck, fill, clear, dragTo). Mirrors Playwright's web actionability stability check across
// native control drivers (iOS, Android, macOS, Windows) without touching specs or retries.
import {
  EngineError,
  type LocatorAction,
  type LocatorExpression,
  type NodeRef,
  type OperationContext,
  type SemanticNode,
  type TextPattern,
} from '@e2e-dev/core/engine';
import {
  type BoundsRect,
  DEFAULT_SETTLE_INTERVAL_MS,
  DEFAULT_STABLE_TIMEOUT_MS,
  DEFAULT_TOLERANCE_PX,
  formatRect,
  hasValidBounds,
  StableBoundsError,
  waitForStableBounds,
} from './stable-bounds.ts';

const ROOT_ID = 'root';
const MAX_TRACKED_REFS = 2048;

/**
 * Node actions that resolve and interact with a target's screen coordinates on native hosts.
 * Waiting for two consecutive matching bounds readings prevents stale-coordinate taps onto
 * moving bottom sheets, dialogs, pushed screens, and keyboard-avoidance animations.
 */
export const STABLE_BOUNDS_ACTIONS: ReadonlySet<string> = new Set([
  'tap',
  'doubleTap',
  'multiTap',
  'secondaryTap',
  'longPress',
  'hover',
  'focus',
  'check',
  'uncheck',
  'fill',
  'clear',
  'dragTo',
]);

export type StableTapBypassReason = 'untracked-ref' | 'missing-rect' | 'invalid-rect';

export interface StableTapBypassInfo {
  readonly reason: StableTapBypassReason;
  readonly action: LocatorAction['kind'];
  readonly ref: NodeRef;
  readonly label?: string;
  readonly query?: string;
  readonly rect?: BoundsRect;
  readonly message: string;
}

export interface StableTapOptions {
  /** Minimum pause between consecutive bounds readings in milliseconds (default: 50). */
  readonly settleIntervalMs?: number;
  /** Maximum allowed drift per edge/dimension in px/dp (default: 1). */
  readonly tolerancePx?: number;
  /** Maximum time to wait for bounds to stabilize in milliseconds (default: 5000). */
  readonly timeoutMs?: number;
  /** Injectable monotonic clock for unit tests. */
  readonly now?: () => number;
  /** Injectable sleep function for unit tests. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /**
   * Diagnostic sink invoked whenever stability waiting is bypassed (e.g., missing/invalid rect or
   * untracked ref). Defaults to `console.warn(info.message)` so bypasses are never silent.
   */
  readonly onBypass?: (info: StableTapBypassInfo) => void;
}

interface TrackedNode {
  readonly expression: LocatorExpression;
  /** Defined only when `locate()` returned multiple matches and tracked each match by position. */
  readonly matchIndex: number | undefined;
  readonly node: SemanticNode;
  readonly label: string;
}

interface WrappableEngine {
  readonly locate?: (expression: LocatorExpression, operation: OperationContext) => Promise<readonly SemanticNode[]>;
  readonly perform?: (ref: NodeRef, action: LocatorAction, operation: OperationContext) => Promise<void>;
  readonly startAttempt?: (...args: any[]) => any;
  readonly endAttempt?: (...args: any[]) => any;
  readonly dispose?: (...args: any[]) => any;
  readonly session?: {
    readonly open?: (...args: any[]) => any;
    readonly openLink?: (...args: any[]) => any;
    readonly restart?: (...args: any[]) => any;
    readonly reset?: (...args: any[]) => any;
    readonly [key: string]: any;
  };
  readonly [key: string]: any;
}

/** Human-readable description of a semantic node for stability diagnostics. */
export function describeNodeLabel(node: SemanticNode): string {
  const parts: string[] = [];
  if (node.role) parts.push(node.role);
  const label = node.name ?? node.text;
  if (label) parts.push(JSON.stringify(label));
  if (node.testId) parts.push(`#${node.testId}`);
  return parts.length > 0 ? parts.join(' ') : node.ref.id;
}

function formatPattern(pattern: TextPattern): string {
  return pattern.kind === 'regexp' ? `/${pattern.source}/${pattern.flags}` : JSON.stringify(pattern.value);
}

/** Concise human-readable formatting of a LocatorExpression for diagnostics. */
export function describeLocatorExpression(expression: LocatorExpression): string {
  switch (expression.kind) {
    case 'query': {
      const q = expression.query;
      const args = [formatPattern(q.value)];
      if (q.name) args.push(`name=${formatPattern(q.name)}`);
      const call = `${q.kind}(${args.join(', ')})`;
      return expression.scope ? `${describeLocatorExpression(expression.scope)} >> ${call}` : call;
    }
    case 'index': {
      const suffix =
        expression.index === 'first'
          ? '.first()'
          : expression.index === 'last'
            ? '.last()'
            : `.nth(${expression.index})`;
      return `${describeLocatorExpression(expression.source)}${suffix}`;
    }
    case 'filter': {
      const parts: string[] = [];
      if (expression.hasText) parts.push(`hasText=${formatPattern(expression.hasText)}`);
      if (expression.hasNotText) parts.push(`hasNotText=${formatPattern(expression.hasNotText)}`);
      if (expression.has) parts.push(`has=${describeLocatorExpression(expression.has)}`);
      if (expression.hasNot) parts.push(`hasNot=${describeLocatorExpression(expression.hasNot)}`);
      return `${describeLocatorExpression(expression.source)}.filter(${parts.join(', ')})`;
    }
    case 'union':
      return `${describeLocatorExpression(expression.left)}.or(${describeLocatorExpression(expression.right)})`;
    case 'selector':
      return `selector(${JSON.stringify(expression.selector)})`;
    case 'frame':
      return `frame(${JSON.stringify(expression.selector)}) >> ${describeLocatorExpression(expression.source)}`;
  }
}

function remainingOperation(
  operation: OperationContext | undefined,
  budgetMs: number,
  startedAt: number,
  now: () => number,
): OperationContext {
  const elapsed = Math.max(0, now() - startedAt);
  const remaining = Math.max(1, budgetMs - elapsed);
  return operation ? { ...operation, timeoutMs: remaining } : ({ timeoutMs: remaining } as OperationContext);
}

/**
 * Wraps a native `e2e` engine handle so that coordinate-sensitive node actions first confirm the
 * target's bounding box is stationary across two consecutive readings separated by `settleIntervalMs`,
 * then dispatch the underlying action using the freshest settled `NodeRef`.
 *
 * Tracks single-match queries (including `.first()`, `.last()`, and `.nth(k)`, which `@e2e-dev/core`
 * encodes as `{ kind: 'index', source, index }` expressions returning 1 match) as well as every node
 * of multi-match `locate()` results by `(expression, index)`. Any remaining bypass (missing/invalid
 * rect or untracked ref) emits an explicit diagnostic warning via `onBypass` (default `console.warn`).
 *
 * Preserves all own properties of the wrapped engine handle (including its `e2e` engine brand,
 * `capabilities`, `workers`, `fixtures`, and lifecycle hooks).
 */
export function withStableTap<E extends WrappableEngine>(engine: E, options: StableTapOptions = {}): E {
  const baseLocate = engine.locate;
  const basePerform = engine.perform;
  if (typeof baseLocate !== 'function' || typeof basePerform !== 'function') return engine;

  const settleIntervalMs = options.settleIntervalMs ?? DEFAULT_SETTLE_INTERVAL_MS;
  const tolerancePx = options.tolerancePx ?? DEFAULT_TOLERANCE_PX;
  const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_STABLE_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const sleep = options.sleep;
  const onBypass = options.onBypass ?? ((info: StableTapBypassInfo) => console.warn(info.message));

  const tracked = new Map<string, TrackedNode>();

  const remember = (expression: LocatorExpression, node: SemanticNode, matchIndex: number | undefined): TrackedNode => {
    const entry: TrackedNode = { expression, matchIndex, node, label: describeNodeLabel(node) };
    tracked.delete(node.ref.id);
    tracked.set(node.ref.id, entry);
    for (const oldest of tracked.keys()) {
      if (tracked.size <= MAX_TRACKED_REFS) break;
      tracked.delete(oldest);
    }
    return entry;
  };

  const clearTracked = () => {
    tracked.clear();
  };

  const locate = async (
    expression: LocatorExpression,
    operation: OperationContext,
  ): Promise<readonly SemanticNode[]> => {
    const matches = await baseLocate(expression, operation);
    if (matches.length === 1) {
      remember(expression, matches[0], undefined);
    } else if (matches.length > 1) {
      for (let index = 0; index < matches.length; index += 1) {
        remember(expression, matches[index], index);
      }
    }
    return matches;
  };

  const reportBypass = (
    reason: StableTapBypassReason,
    action: LocatorAction['kind'],
    ref: NodeRef,
    entry?: TrackedNode,
  ): void => {
    const query = entry
      ? `${describeLocatorExpression(entry.expression)}${entry.matchIndex !== undefined ? `[${entry.matchIndex}]` : ''}`
      : undefined;
    const targetDetail = entry ? ` (${entry.label}, query: ${query})` : '';
    const rectDetail =
      reason === 'untracked-ref'
        ? 'untracked ref (not resolved via locate)'
        : reason === 'missing-rect'
          ? 'missing bounds rect'
          : `invalid bounds rect ${entry?.node.rect ? formatRect(entry.node.rect) : String(entry?.node.rect)}`;
    const message = `[stable-tap] bypassing bounds stability wait before "${action}" on ref "${ref.id}"${targetDetail}: ${rectDetail}`;
    onBypass({
      reason,
      action,
      ref,
      ...(entry ? { label: entry.label, query } : {}),
      ...(entry?.node.rect ? { rect: entry.node.rect } : {}),
      message,
    });
  };

  const stabilizeRef = async (
    ref: NodeRef,
    actionKind: LocatorAction['kind'],
    operation: OperationContext | undefined,
    startedAt: number,
    opBudgetMs: number,
  ): Promise<NodeRef> => {
    if (ref.id === ROOT_ID) return ref;
    const entry = tracked.get(ref.id);
    if (!entry) {
      reportBypass('untracked-ref', actionKind, ref);
      return ref;
    }
    if (!hasValidBounds(entry.node.rect)) {
      reportBypass(entry.node.rect === undefined ? 'missing-rect' : 'invalid-rect', actionKind, ref, entry);
      return ref;
    }

    const remainingBudgetMs = Math.max(0, opBudgetMs - Math.max(0, now() - startedAt));
    const stabilityTimeoutMs = Math.min(defaultTimeoutMs, remainingBudgetMs);

    try {
      const settled = await waitForStableBounds<SemanticNode>({
        initial: { rect: entry.node.rect, value: entry.node },
        label: entry.label,
        settleIntervalMs,
        tolerancePx,
        timeoutMs: stabilityTimeoutMs,
        signal: operation?.signal,
        now,
        sleep,
        read: async () => {
          const readOp = remainingOperation(operation, opBudgetMs, startedAt, now);
          const matches = await baseLocate(entry.expression, readOp);
          let match: SemanticNode | undefined;
          if (entry.matchIndex !== undefined) {
            match = matches[entry.matchIndex];
          } else {
            if (matches.length === 0) return null;
            if (matches.length > 1) {
              throw new EngineError(
                'NODE_STALE',
                `Target "${entry.label}" became ambiguous (${matches.length} matches) while waiting for stable bounds; re-resolve`,
                { retryable: true },
              );
            }
            match = matches[0];
          }
          if (!match || !hasValidBounds(match.rect)) return null;
          return { rect: match.rect, value: match };
        },
      });
      remember(entry.expression, settled.value, entry.matchIndex);
      return settled.value.ref;
    } catch (error) {
      if (error instanceof StableBoundsError) {
        if (error.reason === 'aborted') {
          throw new EngineError('CANCELLED', error.message, { retryable: false, cause: error });
        }
        if (error.reason === 'disappeared') {
          throw new EngineError('NODE_STALE', error.message, { retryable: true, cause: error });
        }
        throw new EngineError('NOT_ACTIONABLE', error.message, { retryable: false, cause: error });
      }
      throw error;
    }
  };

  const perform = async (ref: NodeRef, action: LocatorAction, operation: OperationContext): Promise<void> => {
    if (ref.id === ROOT_ID || !STABLE_BOUNDS_ACTIONS.has(action.kind)) {
      return basePerform(ref, action, operation);
    }

    const startedAt = now();
    const opBudgetMs = Number.isFinite(operation?.timeoutMs) ? Math.max(0, operation.timeoutMs) : defaultTimeoutMs;

    if (action.kind === 'dragTo') {
      const settledSource = await stabilizeRef(ref, action.kind, operation, startedAt, opBudgetMs);
      const settledTarget = await stabilizeRef(action.target, action.kind, operation, startedAt, opBudgetMs);
      return basePerform(
        settledSource,
        { ...action, target: settledTarget },
        remainingOperation(operation, opBudgetMs, startedAt, now),
      );
    }

    const settledRef = await stabilizeRef(ref, action.kind, operation, startedAt, opBudgetMs);
    return basePerform(settledRef, action, remainingOperation(operation, opBudgetMs, startedAt, now));
  };

  const wrapReset = <F extends (...args: any[]) => any>(fn: F | undefined): F | undefined => {
    if (!fn) return undefined;
    return (async (...args: Parameters<F>) => {
      clearTracked();
      return fn(...args);
    }) as F;
  };

  const session = engine.session
    ? {
        ...engine.session,
        ...(engine.session.open ? { open: wrapReset(engine.session.open) } : {}),
        ...(engine.session.openLink ? { openLink: wrapReset(engine.session.openLink) } : {}),
        ...(engine.session.restart ? { restart: wrapReset(engine.session.restart) } : {}),
        ...(engine.session.reset ? { reset: wrapReset(engine.session.reset) } : {}),
      }
    : undefined;

  return Object.freeze({
    ...engine,
    locate,
    perform,
    ...(engine.startAttempt ? { startAttempt: wrapReset(engine.startAttempt) } : {}),
    ...(engine.endAttempt ? { endAttempt: wrapReset(engine.endAttempt) } : {}),
    ...(engine.dispose ? { dispose: wrapReset(engine.dispose) } : {}),
    ...(session ? { session } : {}),
  }) as E;
}

/** Wraps an E2E target definition's engine with `withStableTap`. */
export function withStableTapTarget<T extends { engine: WrappableEngine }>(
  target: T,
  options: StableTapOptions = {},
): T {
  return { ...target, engine: withStableTap(target.engine, options) };
}
