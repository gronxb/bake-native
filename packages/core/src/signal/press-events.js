// `pressin` and `pressout`: a press began or ended to show. The core decides both, with `:active`,
// and a host sends each to the nearest listening node after the commit that changed the look.
//
// Each node around the pressed one hears them for itself, as with `mouseenter`, because `:active`
// matches all of them. A node that heard `pressin` hears one `pressout` as long as it exists, also
// if it was disabled in between or if what was pressed inside it is gone. No other node hears it.
import { isDisabledRec } from './focus-tree.js';

const listens = (rec) =>
  ['pressin', 'pressout'].some(
    (type) => rec.listeners?.has(type) || rec.refListeners?.has(type) || rec.refListenerKeys?.has(type),
  );

/** `send(root, elementFn, node, type, fields)` runs the listeners of one node. */
export function createPressEvents(send) {
  let pressed = [];

  function tell(type, nodes, fields, root, elementFn) {
    for (const rec of nodes) {
      if (!rec.destroyed) send(root, elementFn, rec, type, { ...fields, bubbles: false, cancelable: false });
    }
    return nodes.length ? 1 : 0;
  }

  return function press(type, target, fields, root, elementFn) {
    const before = pressed;
    pressed = [];
    const ended = tell('pressout', before, fields, root, elementFn);
    if (type === 'pressout') return ended;
    const nodes = [];
    for (let rec = target; rec; rec = rec.parent) if (listens(rec) && !isDisabledRec(rec)) nodes.push(rec);
    pressed = nodes;
    return tell('pressin', nodes, fields, root, elementFn);
  };
}
