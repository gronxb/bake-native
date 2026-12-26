// What a reader does to scroll a web List. The browser does not say who scrolled.
const INPUTS = ['wheel', 'pointerdown', 'touchstart', 'keydown'];
const KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

/** Calls `run` when the reader does something that can scroll `node`. Returns how to stop. */
export function onReaderInput(node, run) {
  const heard = (event) => {
    if (event.type !== 'keydown' || KEYS.has(event.key)) run();
  };
  for (const type of INPUTS) node.addEventListener(type, heard, { passive: true });
  return () => {
    for (const type of INPUTS) node.removeEventListener(type, heard);
  };
}
