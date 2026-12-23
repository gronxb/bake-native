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
  let pressed = null; // { path, nodes, end }: from the pressed node to the root, and who heard it

  function tell(type, nodes, fields, root, elementFn) {
    for (const rec of nodes) {
      if (!rec.destroyed) send(root, elementFn, rec, type, { ...fields, bubbles: false, cancelable: false });
    }
    return nodes.length ? 1 : 0;
  }

  function end(fields, root, elementFn) {
    const nodes = pressed?.nodes ?? [];
    pressed = null;
    return tell('pressout', nodes, fields, root, elementFn);
  }

  return {
    dispatch(type, target, fields, root, elementFn) {
      const ended = end(fields, root, elementFn);
      if (type === 'pressout') return ended;
      const path = [];
      for (let rec = target; rec; rec = rec.parent) path.push(rec);
      const nodes = path.filter((rec) => listens(rec) && !isDisabledRec(rec));
      if (nodes.length) pressed = { path, nodes, end: () => end(fields, root, elementFn) };
      return tell('pressin', nodes, fields, root, elementFn);
    },

    /** Ends the press in slot `id` of `list`, for the case that another row comes there. No press there: undefined. */
    endInSlot(list, id) {
      if (!pressed) return undefined;
      const press = pressed;
      const slot = press.path[press.path.indexOf(list) - 1];
      if (!slot || Number(slot.props?.['data-bake-slot'] ?? list.children.indexOf(slot)) !== id) return undefined;
      return () => (pressed === press ? press.end() : 0);
    },
  };
}
