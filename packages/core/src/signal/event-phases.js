// The listeners of one event in the order of the DOM, and what happens to their errors.
//
// An error of a listener does not stop the next one, and the event keeps its answer (DOM, "inner invoke"). So the
// dispatcher does all its work, and only then the first error leaves it. Each later one goes to the log of the host.
import { describeUncaught, logError } from '../uncaught-errors.js';

/** The first error of each event that runs now. An event in a listener of another one has its own. */
export function createEventErrors() {
  const first = [];
  let depth = 0;
  return {
    get open() {
      return depth > 0;
    },
    begin() {
      depth++;
    },
    /** `describe`: what the log gets when another error came first. A listener's error is uncaught, as in a browser. */
    add(error, describe = describeUncaught) {
      if (first[depth]) logError(describe(error));
      else first[depth] = { error };
    },
    /** Ends the event, and throws its first error. With `logs` the error goes to the log, and nothing is thrown. */
    end(logs = false) {
      const failed = first[depth];
      first[depth] = undefined;
      depth--;
      if (!failed) return;
      if (!logs) throw failed.error;
      logError(describeUncaught(failed.error));
    },
  };
}

/** `check` as an answer about any thrown value. One that has no text is no error of a renderer. */
export const safeCheck = (check) => (error) => {
  try {
    return check(error);
  } catch {
    return false;
  }
};

const NONE = [];

/** What the listeners of an event have asked for so far. */
export const createFlow = () => ({ stopped: false, immediate: false, prevented: false, handled: false });

/**
 * Runs the listeners on `path` (the target first): down in the capture phase, then the target and up.
 * `page`: { runElementListeners, isInactive, errors }. `isInactive` tells the error of a listener that
 * an earlier one has removed: in the DOM it does not run, so there is nothing to report.
 */
export function runListeners(page, root, elementFn, event, flow, path, matchTypes) {
  const { runElementListeners, isInactive, errors } = page;
  // The props of the current element that have run. Made for the first one: an earlier listener can have added it.
  let fired = null;

  function runProps(rec, phase) {
    if (!rec.listeners || !root) return;
    for (const type of matchTypes) {
      const ids = rec.listeners.get(type + phase);
      if (!ids) continue;
      for (const id of [...ids]) {
        if (flow.immediate) return;
        if (fired?.has(id)) continue;
        (fired ??= new Set()).add(id);
        flow.handled = true;
        try {
          root.dispatchEvent(id, event);
        } catch (error) {
          if (!isInactive?.(error)) errors.add(error);
        }
      }
    }
  }

  function runRefs(rec, phase) {
    if (!rec.refListeners && !runElementListeners) return;
    for (let t = 0; t < matchTypes.length; t++) {
      if (flow.immediate) return;
      if (matchTypes.indexOf(matchTypes[t]) < t) continue;
      const name = matchTypes[t] + phase;
      const own = rec.refListeners?.get(name);
      for (const listener of own ? [...own] : NONE) {
        if (flow.immediate) return;
        flow.handled = true;
        try {
          if (typeof listener === 'function') listener.call(event.currentTarget, event);
          else listener?.handleEvent?.(event);
        } catch (error) {
          errors.add(error);
        }
      }
      if (!runElementListeners || flow.immediate) continue;
      if (rec.refListenerKeys?.has(name)) flow.handled = true;
      try {
        runElementListeners(rec.id, name, event);
      } catch (error) {
        errors.add(error);
      }
    }
  }

  function enter(rec, eventPhase) {
    event.currentTarget = elementFn(rec.id);
    event.eventPhase = eventPhase;
    fired = null;
  }

  for (let i = path.length - 1; i >= 1 && !flow.stopped; i--) {
    enter(path[i], 1);
    runProps(path[i], 'capture');
    runRefs(path[i], 'capture');
  }
  for (let i = 0; i < path.length && !flow.stopped; i++) {
    const rec = path[i];
    enter(rec, i === 0 ? 2 : 3);
    if (i === 0) {
      runProps(rec, 'capture');
      runRefs(rec, 'capture');
      if (flow.stopped) return;
    }
    runProps(rec, '');
    runRefs(rec, '');
  }
}

/**
 * `__bnDispatch`: the host gets the answer also when a listener has thrown, as it reads one only from a call that
 * returns. So the event logs its error. `bake dev` opens its error view for a line that starts with `Uncaught `.
 */
export function createHostDispatch(session, root, elementFn, mediaApi) {
  session.logEventErrors();
  return (key, type, payload, extra) =>
    session.dispatchFromNative(root, elementFn, null, key, type, payload, extra, mediaApi);
}
