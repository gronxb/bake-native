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

// These are no closures, and the set is made only when a prop runs, as every event comes through here.

/** Runs the props of `rec` but for those in `fired`, and returns the set with them. */
function runProps(page, root, event, flow, rec, types, phase, fired) {
  if (!rec.listeners || !root) return fired;
  for (const type of types) {
    const ids = rec.listeners.get(type + phase);
    if (!ids) continue;
    for (const id of [...ids]) {
      if (flow.immediate) return fired;
      if (fired?.has(id)) continue;
      (fired ??= new Set()).add(id);
      flow.handled = true;
      try {
        root.dispatchEvent(id, event);
      } catch (error) {
        if (!page.isInactive?.(error)) page.errors.add(error);
      }
    }
  }
  return fired;
}

/** Runs the listeners that `addEventListener` has added to `rec`. */
function runRefs(page, event, flow, rec, types, phase) {
  const { runElementListeners, errors } = page;
  if (!rec.refListeners && !runElementListeners) return;
  for (let t = 0; t < types.length; t++) {
    if (flow.immediate) return;
    if (types.indexOf(types[t]) < t) continue;
    const name = types[t] + phase;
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

/**
 * Runs the listeners on `path` (the target first): down in the capture phase, then the target and up.
 * `page`: { runElementListeners, isInactive, errors }. `isInactive` tells the error of a listener that
 * an earlier one has removed: in the DOM it does not run, so there is nothing to report.
 */
export function runListeners(page, root, elementFn, event, flow, path, types) {
  for (let i = path.length - 1; i >= 1 && !flow.stopped; i--) {
    event.currentTarget = elementFn(path[i].id);
    event.eventPhase = 1;
    runProps(page, root, event, flow, path[i], types, 'capture', null);
    runRefs(page, event, flow, path[i], types, 'capture');
  }
  for (let i = 0; i < path.length && !flow.stopped; i++) {
    const rec = path[i];
    event.currentTarget = elementFn(rec.id);
    event.eventPhase = i === 0 ? 2 : 3;
    let fired = null;
    if (i === 0) {
      fired = runProps(page, root, event, flow, rec, types, 'capture', null);
      runRefs(page, event, flow, rec, types, 'capture');
      if (flow.stopped) return;
    }
    runProps(page, root, event, flow, rec, types, '', fired);
    runRefs(page, event, flow, rec, types, '');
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
