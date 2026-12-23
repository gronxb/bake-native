const REPORTS = new Set(['focus', 'blur', 'input', 'change']);

/**
 * Work that waits for the end of the running commit. A host can send an event in the middle of one: iOS
 * reports the blur of a field while the commit takes its row off the screen. A renderer takes no new state
 * there. A microtask alone is too early, as JSI empties their queue after each event, also after that one.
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
    try {
      for (let left = queue.length; left > 0; left--) queue.shift()();
    } finally {
      running = false;
      schedule();
    }
  }

  return {
    enter() {
      depth++;
    },
    leave() {
      depth--;
      schedule();
    },
    /** Whether an event of now would overtake work that waits, or arrive in a commit. */
    get waits() {
      return depth > 0 || queue.length > 0;
    },
    push(work) {
      queue.push(work);
      schedule();
    },
    dispose() {
      queue.length = 0;
    },
  };
}

/** `dispatch`, with the host's reports of a commit after that commit and in the order of the host. */
export function deferReports(later, byKey, dispatch) {
  return (root, elementFn, closeRequestFn, key, type, payload, extra, mediaApi) => {
    if (!later.waits || !REPORTS.has(type))
      return dispatch(root, elementFn, closeRequestFn, key, type, payload, extra, mediaApi);
    const rec = byKey.get(key);
    // The commit has removed the node: as in Chromium with React, its handlers hear nothing.
    if (!rec) return 0;
    later.push(() => {
      if (byKey.get(key) === rec) dispatch(root, elementFn, closeRequestFn, key, type, payload, extra, mediaApi);
    });
    return 0;
  };
}
