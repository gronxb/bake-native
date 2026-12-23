// Which events a host reports by itself, and how each one enters the page.
import { EVENT_TO_MASK } from './events.js';
import { isControlLabel } from './focus-tree.js';
import { isCheckableRec, isTextFieldRec } from './input-props.js';
import { HANDLER_BLUR, HANDLER_FOCUS } from './style-keys.js';
import { svgLoadHandlers, watchSvgLoads } from './svg-text-notice.js';

// Text fields report focus and blur for ancestor listeners and document.activeElement
// even when the field has no handler of its own.
const TEXT_FIELD_MASK = HANDLER_FOCUS | HANDLER_BLUR;

// Only a `bake dev` bundle downloads an SVG again, not a test or a tool that runs this module.
const IS_DEV_BUNDLE = typeof __BAKE_DEV__ !== 'undefined' && __BAKE_DEV__;

/** The handlers a node has on the host without one of the app. */
export function defaultHandlers(rec) {
  if (IS_DEV_BUNDLE && svgLoadHandlers(rec)) return svgLoadHandlers(rec);
  if (rec.type === 'swiftui-button' || isControlLabel(rec) || isCheckableRec(rec)) return EVENT_TO_MASK.click;
  return isTextFieldRec(rec) ? TEXT_FIELD_MASK : 0;
}

/** `dispatch` as the host calls it. */
export function nativeDispatch(byKey, dispatch) {
  return IS_DEV_BUNDLE ? watchSvgLoads(dispatch, (key) => byKey.get(key)) : dispatch;
}
