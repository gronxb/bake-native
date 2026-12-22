// Host teardown has no later microtask checkpoint. Finish every cleanup even
// when one throws, then surface the first thrown value (including undefined).
export function runCleanups(tasks) {
  let failed = false;
  let first;
  for (const task of tasks) {
    try {
      task();
    } catch (error) {
      if (!failed) first = error;
      failed = true;
    }
  }
  if (failed) throw first;
}
