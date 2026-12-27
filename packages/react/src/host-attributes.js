import { boxRole, hiddenAttribute, hiddenValueError, mapRole } from '@bake-native/core/host';
import { checked } from './checked.js';

export const hostEvents = [
  'onPointerDown',
  'onPointerMove',
  'onPointerUp',
  'onPointerCancel',
  'onPointerEnter',
  'onPointerLeave',
  'onAnimationStart',
  'onAnimationEnd',
  'onTransitionEnd',
  'onScroll',
  'onWheel',
  'onKeyDown',
  'onKeyUp',
  'onFocus',
  'onBlur',
  'onClick',
];

const eventNames = new Set(hostEvents);

export function applyA11yProps(host, props, standard = false, box = standard) {
  // Only a box or an image can leave the tree: a control keeps its role.
  let value = box ? boxRole(props) : mapRole(props.accessibilityRole ?? props.role);
  if (value !== undefined) host.role = value;
  if (typeof (value = props.accessibilityLabel) === 'string') host['aria-label'] = value;
  if (typeof (value = props.accessibilityHint) === 'string') host['aria-description'] = value;
  if ((value = props.accessibilityState) != null && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      const flag = value[key];
      if (typeof flag === 'boolean' || flag === 'mixed') host['aria-' + key] = String(flag);
    }
  }
  if ((value = props.accessibilityValue) != null && typeof value === 'object') {
    if (typeof value.min === 'number') host['aria-valuemin'] = String(value.min);
    if (typeof value.max === 'number') host['aria-valuemax'] = String(value.max);
    if (typeof value.now === 'number') host['aria-valuenow'] = String(value.now);
    if (typeof value.text === 'string') host['aria-valuetext'] = value.text;
  }
  if (typeof (value = props.accessibilityLiveRegion) === 'string' && value !== 'none') {
    host['aria-live'] = value;
  }
  for (const key in props) {
    if (!Object.hasOwn(props, key)) continue;
    if (standard && eventNames.has(key) && typeof props[key] === 'function') host[key] = props[key];
    if (!key.startsWith('aria-') && !key.startsWith('data-')) continue;
    const v = props[key];
    if (v != null) host[key] = String(v);
  }
  if (props.accessibilityElementsHidden === true || props.importantForAccessibility === 'no-hide-descendants')
    host['aria-hidden'] = 'true';
  if (typeof (value = props.nativeID ?? props.id) === 'string') host.id = value;
  if (typeof (value = props.testID) === 'string') host['data-testid'] = value;
}

/** The sheet of the target hides the element. */
export function applyHidden(host, props) {
  if (props.hidden == null) return;
  const refused = checked ? hiddenValueError(props.hidden) : undefined;
  if (refused) throw new Error(refused);
  if (hiddenAttribute(props.hidden)) host.hidden = true;
}

export function applyHostProps(host, props) {
  applyA11yProps(host, props, true);
  applyHidden(host, props);
  if (Number.isInteger(props.tabIndex)) host.tabIndex = props.tabIndex;
}
