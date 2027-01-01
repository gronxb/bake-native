import type { EmitFn } from '../dev-native-session.ts';
import { type DevErrorPayload, formatSymbolicatedError } from '../dev-symbolicate.ts';

/** The first count comes this long after the first repeat, and each later one after twice the time before it. */
const FIRST_COUNT_MS = 1000;
const LONGEST_COUNT_MS = 60_000;
/** Errors whose text is always new must not fill the memory. */
const MOST_ERRORS = 100;

interface SeenError {
  id: number;
  payload: DevErrorPayload;
  count: number;
  /** The count that is printed already. */
  told: number;
  wait: number;
  cancel: (() => void) | null;
}

export interface WebErrors {
  report(payload: DevErrorPayload): void;
  /** Prints the counts that still wait. */
  flush(): void;
}

/** Calls `run` after `ms`. Returns what takes it back. */
export type Later = (run: () => void, ms: number) => () => void;

const later: Later = (run, ms) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

/** The same error at the same place in the same build of the page. */
const keyOf = (payload: DevErrorPayload) =>
  JSON.stringify([
    payload.build,
    payload.kind,
    payload.title,
    payload.message,
    payload.frames.map((f) => [f.functionName, f.file, f.line, f.column]),
  ]);

/**
 * Prints an error of the page in full when it is new, and then only how often it came. With `--json` the error is one
 * `error` record with an `id`, and each count is an `errorCount` record with that `id`.
 */
export function createWebErrors(emit: EmitFn, json: boolean, wait: Later = later): WebErrors {
  const seen = new Map<string, SeenError>();
  let lastId = 0;

  const tell = (error: SeenError) => {
    error.cancel?.();
    error.cancel = null;
    if (error.count === error.told) return;
    error.told = error.count;
    const { id, count, payload } = error;
    if (json) emit({ event: 'errorCount', target: 'web', id, count });
    else
      emit({
        event: 'notice',
        message: `web      the same error, ${count} times so far: ${payload.title.split('\n')[0]}`,
      });
  };

  return {
    report(payload) {
      const key = keyOf(payload);
      const error = seen.get(key);
      if (!error) {
        if (seen.size === MOST_ERRORS) {
          const [oldest, old] = seen.entries().next().value!;
          tell(old);
          seen.delete(oldest);
        }
        const id = ++lastId;
        seen.set(key, { id, payload, count: 1, told: 1, wait: FIRST_COUNT_MS, cancel: null });
        emit({
          event: 'error',
          target: 'web',
          kind: payload.kind,
          title: payload.title,
          formatted: formatSymbolicatedError(payload),
          payload,
          id,
        });
        return;
      }
      error.count++;
      error.cancel ??= wait(() => {
        error.cancel = null;
        tell(error);
        error.wait = Math.min(error.wait * 2, LONGEST_COUNT_MS);
      }, error.wait);
    },
    flush: () => seen.forEach(tell),
  };
}
