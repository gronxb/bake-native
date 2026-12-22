import { STYLE_KEY, UNIT_POINT } from './style-keys.js';
import { isCheckableRec, isValueControl } from './input-props.js';

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;

// What `bn.insert` returns when it changes nothing. 0 or undefined: the node is in its place.
export const INSERT_REFUSED = {
  parent: 1,
  child: 2,
  before: 3,
  cycle: 4,
};

const REASONS = [
  '',
  'the parent was removed',
  'the node was removed',
  'the next sibling is not in this parent',
  'the parent is inside the node',
];

/** Puts a native node in its place. A refusal would lose the view, so development builds report it. */
export function insertNative(bn, parent, child, before) {
  const refused = bn.insert(parent, child, before);
  if (IS_DEV && refused) {
    throw new Error('BakeNative: a view could not be inserted: ' + (REASONS[refused] ?? refused));
  }
}

/** A node that was removed and is shown again has a new view. Gives it what its props do not say. */
export function restoreViewState(bn, rec) {
  if (rec.hiddenState) bn.style(rec.handle, STYLE_KEY.display, 3, UNIT_POINT); // Display::None
  if (!isValueControl(rec)) return;
  const { controlValue, lastChecked, props } = rec;
  if (isCheckableRec(rec)) {
    if (lastChecked !== undefined && props.checked == null) {
      bn.attr(rec.handle, 'checked', lastChecked ? 'true' : null);
    }
  } else if (controlValue !== undefined && props.value === undefined && props.text === undefined) {
    bn.attr(rec.handle, 'value', controlValue);
    rec.lastValue = controlValue;
  }
}
