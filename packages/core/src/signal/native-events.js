// Which events a host reports by itself, and how each one enters the page.
import { deferReports } from './commit-reports.js';
import { EVENT_TO_MASK } from './event-types.js';
import { isControlLabel, isDisabledRec, standsForButton } from './focus-tree.js';
import { isCheckableRec, isTextFieldRec } from './input-props.js';
import { HANDLER_BLUR, HANDLER_BUTTON, HANDLER_FOCUS, HANDLER_PRESS, HANDLER_PRESS_STATE } from './style-keys.js';
import { svgLoadHandlers, watchSvgLoads } from './svg-text-notice.js';

// Text fields report focus and blur for ancestor listeners and document.activeElement
// even when the field has no handler of its own.
const TEXT_FIELD_MASK = HANDLER_FOCUS | HANDLER_BLUR;

// A host sends a press to the nearest listener. A disabled button takes its own, or a button around it would run.
// The core then sends it to no one.
const DISABLED_BUTTON_MASK = HANDLER_BUTTON | HANDLER_PRESS | HANDLER_PRESS_STATE;

// Only a `bake dev` bundle downloads an SVG again, not a test or a tool that runs this module.
const IS_DEV_BUNDLE = typeof __BAKE_DEV__ !== 'undefined' && __BAKE_DEV__;

/** The handlers a node has on the host without one of the app. */
export function defaultHandlers(rec) {
  if (IS_DEV_BUNDLE && svgLoadHandlers(rec)) return svgLoadHandlers(rec);
  const button = standsForButton(rec) ? (isDisabledRec(rec) ? DISABLED_BUTTON_MASK : HANDLER_BUTTON) : 0;
  if (isControlLabel(rec) || isCheckableRec(rec)) return EVENT_TO_MASK.click | button;
  return isTextFieldRec(rec) ? TEXT_FIELD_MASK : button;
}

/**
 * `dispatch` as the host calls it. A report of a running commit waits for its end. The check of an SVG file
 * must not: it compares the load with the source the image has now, and a later commit can replace that source.
 */
export function nativeDispatch(later, byKey, dispatch) {
  const deferred = deferReports(later, byKey, dispatch);
  return IS_DEV_BUNDLE ? watchSvgLoads(deferred, (key) => byKey.get(key)) : deferred;
}
