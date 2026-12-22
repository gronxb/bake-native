import { isDataOrAriaAttr } from '@bake-native/core/host';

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

const roleNames = { header: 'heading', image: 'img', adjustable: 'slider' };
const eventNames = new Set(hostEvents);

export function applyA11yProps(host, props, standard = false) {
  let value;
  if (typeof (value = props.accessibilityLabel) === 'string') host['aria-label'] = value;
  if (typeof (value = props.accessibilityHint) === 'string') host['aria-description'] = value;
  if (typeof (value = props.accessibilityRole) === 'string') host.role = roleNames[value] ?? value;
  else if (typeof (value = props.role) === 'string') host.role = roleNames[value] ?? value;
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
    if (!isDataOrAriaAttr(key)) continue;
    const v = props[key];
    if (v != null) host[key] = String(v);
  }
  if (props.accessibilityElementsHidden === true || props.importantForAccessibility === 'no-hide-descendants')
    host['aria-hidden'] = 'true';
  if (typeof (value = props.nativeID ?? props.id) === 'string') host.id = value;
  if (typeof (value = props.testID) === 'string') host['data-testid'] = value;
}

export function applyHostProps(host, props) {
  applyA11yProps(host, props, true);
  if (Number.isInteger(props.tabIndex)) host.tabIndex = props.tabIndex;
}
