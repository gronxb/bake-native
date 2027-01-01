import { describeUncaught, logError, textOf } from '../uncaught-errors.js';

// The events that a commit does not hold back, as the host waits for the answer: handled, or default prevented.
// That answer cannot wait for the end of the commit, so such an event may come before a report of the same commit
// that waits. A row that a list binds does wait, as Octane takes no new state in a commit. It runs in the same turn.
const AT_ONCE = new Set(['closerequest', 'press', 'pointerdown', 'wheel', 'keydown', 'keyup', 'beforeinput']);

/**
 * Work that waits for the end of the running commit. A host can send an event in the middle of one: iOS
 * reports the blur of a field while the commit takes its row off the screen, and an image from the cache
 * can load there. A renderer takes no new state then. A microtask alone is too early: JSI empties their queue
 * when a call of the host returns, so also after that event.
 */
export function createLater() {
  const queue = [];
  let depth = 0;
  let scheduled = false;
  let running = false;

  function schedule() {
    if (scheduled || running || depth > 0 || queue.length === 0) return;
    scheduled = true;
    queueMicrotask(run);
  }

  function run() {
    scheduled = false;
    // Another commit has started. Its end schedules the queue again.
    if (depth > 0) return;
    running = true;
    // Hermes stops emptying its queue at the first job that throws. Whatever waits here must still run now.
    const errors = [];
    for (let left = queue.length; left > 0 && queue.length > 0; left--) {
      try {
        queue.shift()();
      } catch (error) {
        errors.push(error);
      }
    }
    running = false;
    schedule();
    if (errors.length > 1) throw new Error(errors.map(textOf).join('\n'), { cause: errors[0] });
    if (errors.length === 1) throw errors[0];
  }

  return {
    /** Whether an error goes to the log, so that the host gets the answer of its event. */
    logsErrors: false,
    enter() {
      depth++;
    },
    leave() {
      depth--;
      schedule();
    },
    /** Whether a commit runs, or the work that waited for one. */
    get busy() {
      return depth > 0 || running;
    },
    /** Whether an event of now would overtake work that waits, or arrive in a commit. */
    get waits() {
      return depth > 0 || queue.length > 0;
    },
    run,
    push(work) {
      queue.push(work);
      schedule();
    },
    /** Runs `work` now, or after the commit that runs. */
    idle(work) {
      if (depth > 0) queue.push(work);
      else work();
    },
    dispose() {
      queue.length = 0;
    },
  };
}

/** `dispatch`, with the events of a commit after that commit and in the order of the host. */
export function deferReports(later, byKey, dispatch) {
  return (root, elementFn, closeRequestFn, key, type, payload, extra, mediaApi) => {
    if (!later.waits || (later.busy && (AT_ONCE.has(type) || (type === 'dismiss' && key === 0))))
      return dispatch(root, elementFn, closeRequestFn, key, type, payload, extra, mediaApi);
    const rec = byKey.get(key);
    let result = 0;
    later.push(() => {
      // No handler hears an event of a removed node, as in Chromium with React. `dispatch` finds none for its
      // key, unless a new node has got it. Key 0 is the root's own.
      const now = byKey.get(key);
      if (!now || now === rec) result = dispatch(root, elementFn, closeRequestFn, key, type, payload, extra, mediaApi);
    });
    // Outside a commit work still waits only when a job of someone else threw before it. Then it runs now, this
    // event last: a press that submits a form must see the text that was typed before it.
    if (!later.busy) {
      try {
        later.run();
      } catch (error) {
        if (!later.logsErrors) throw error;
        logError(describeUncaught(error));
      }
    }
    return result;
  };
}
