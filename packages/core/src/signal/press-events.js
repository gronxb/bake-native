// `pressin` and `pressout`: a press began or ended to show. The core decides both, with `:active`,
// and a host sends each to the nearest listening node after the commit that changed the look.
//
// Each node around the pressed one hears them for itself, as with `mouseenter`, because `:active`
// matches all of them. A node that heard `pressin` hears one `pressout` as long as it exists, also
// if it was disabled in between or if what was pressed inside it is gone. No other node hears it.
//
// A disabled button takes the press: neither it, nor what is in it or around it, hears the press or its click.
//
// In a List the press belongs to the row. Another row in its slot ends it at once. By then the slot can
// already have the new row's handlers, so a `pressin` handler leaves its own end in `event.rowEnd`.
//
// A `pressin` handler can use the press up with `event.useUp()`, as a long press does (../press.js). The
// click that a host sends at the lift then reaches no one, if that node hears clicks. If it does not, the
// click goes to a node around it, and there it could also be a later tap. `useUp()` answers false, and does
// nothing, if a disabled button takes the press by now. `event.press` is the same object for every node that
// hears one press.
import { disabledButtonAround, isDisabledRec } from './focus-tree.js';
import { isToggleableRec } from './input-props.js';

/** Counts how often new data put another row in a slot. The core ends the touch there when it changes. */
const ROW_CHANGE = 'data-bake-row-change';

/**
 * How long after `pressout` the click of that lift can still come, in ms: Android posts it. The core waits as
 * long for a click in a slot with another row (MIN_SHOWN_MS in press_intent.rs). After a lift outside the
 * button no click comes, and the next one can be of a key or a screen reader, without a `pressin`.
 */
const CLICK_AFTER_PRESSOUT = 150;

const listens = (rec) =>
  ['pressin', 'pressout'].some(
    (type) => rec.listeners?.has(type) || rec.refListeners?.has(type) || rec.refListenerKeys?.has(type),
  );

/**
 * `send(root, elementFn, node, type, fields)` runs the listeners of one node, and `scope(root, fn)`
 * runs `fn` as one event of the renderer, so what it changes is rendered at once.
 */
export function createPressEvents(send, scope) {
  // { path, nodes, rowEnds, end }: the nodes from the pressed one to the root, and who heard it.
  let pressed = null;
  // The node that used the press up, until the click comes or another press begins.
  let used = null;
  // A timer, not a time: it stands behind a click that a slow frame holds back.
  let forgets;

  function setUsed(rec) {
    if (forgets !== undefined) clearTimeout(forgets);
    forgets = undefined;
    used = rec;
  }

  function tell(rec, type, fields, root, elementFn) {
    if (rec.destroyed) return undefined;
    return send(root, elementFn, rec, type, { ...fields, bubbles: false, cancelable: false });
  }

  /** `inside`: how many nodes of the path are in a slot that shows another row. */
  function end(fields, root, elementFn, inside = 0) {
    if (!pressed) return 0;
    const { path, nodes, rowEnds } = pressed;
    pressed = null;
    nodes.forEach((rec, index) => {
      if (rowEnds[index] && path.indexOf(rec) < inside) rowEnds[index]({ ...fields, type: 'pressout' });
      else tell(rec, 'pressout', fields, root, elementFn);
    });
    return nodes.length ? 1 : 0;
  }

  function endRow(press, slot) {
    if (pressed === press) scope(press.root, () => press.end(press.path.indexOf(slot) + 1));
  }

  return {
    dispatch(type, target, fields, root, elementFn) {
      const ended = end(fields, root, elementFn);
      if (type === 'pressout') {
        if (used && forgets === undefined) forgets = setTimeout(() => setUsed(null), CLICK_AFTER_PRESSOUT);
        return ended;
      }
      setUsed(null);
      const path = [];
      for (let rec = target; rec; rec = rec.parent) path.push(rec);
      const nodes = disabledButtonAround(target) ? [] : path.filter((rec) => listens(rec) && !isDisabledRec(rec));
      if (!nodes.length) return ended;
      const rowEnds = [];
      pressed = { root, path, nodes, rowEnds, end: (inside) => end(fields, root, elementFn, inside) };
      for (const rec of nodes) {
        const useUp = () => {
          if (isDisabledRec(rec) || disabledButtonAround(target)) return false;
          setUsed(rec);
          return true;
        };
        const start = { ...fields, press: path, useUp };
        rowEnds.push(tell(rec, 'pressin', start, root, elementFn)?.rowEnd);
      }
      return 1;
    },

    /**
     * Whether a click at `target` goes to no one: a disabled button takes it, or the press is used up. A checkbox
     * in a disabled button still gets its own, which toggles it as in a browser.
     */
    takesClick(target) {
      if (disabledButtonAround(target) && !isToggleableRec(target)) return true;
      if (!used) return false;
      let rec = target;
      while (rec && rec !== used) rec = rec.parent;
      if (!rec) return false;
      setUsed(null);
      return true;
    },

    /** Ends the press in slot `id` of `list`, for the case that another row comes there. No press there: undefined. */
    endInSlot(list, id) {
      if (!pressed) return undefined;
      const press = pressed;
      const slot = press.path[press.path.indexOf(list) - 1];
      if (!slot || Number(slot.props?.['data-bake-slot'] ?? list.children.indexOf(slot)) !== id) return undefined;
      return () => endRow(press, slot);
    },

    /** What to do after a commit that puts another row in `slot`, or undefined where no press ends. */
    rowReplaced(slot, props) {
      const press = pressed;
      if (!press || slot.props?.[ROW_CHANGE] === props[ROW_CHANGE]) return undefined;
      return press.path.includes(slot) ? () => endRow(press, slot) : undefined;
    },
  };
}
