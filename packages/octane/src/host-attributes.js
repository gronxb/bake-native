import { mapAriaFlag, mapRole, wrapPressHandler } from './style.js';

const hostEvents = new Set([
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
]);

// Only standard host props cross the template spread. Component props such as
// style, ref, onLayout and onPress have their own conversions.
export function hostAttributes(props) {
  const host = {};
  const role = mapRole(props.accessibilityRole ?? props.role);
  if (role != null) host.role = role;
  if (Number.isInteger(props.tabIndex)) host.tabIndex = props.tabIndex;
  if (props.accessibilityLabel != null) host['aria-label'] = props.accessibilityLabel;
  if (props.accessibilityHint != null) host['aria-description'] = props.accessibilityHint;
  const state = props.accessibilityState;
  if (state != null) {
    for (const key of ['busy', 'checked', 'disabled', 'expanded', 'selected']) {
      const flag = mapAriaFlag(state, key);
      if (flag != null) host['aria-' + key] = flag;
    }
  }
  const value = props.accessibilityValue;
  if (value != null) {
    for (const key of ['min', 'max', 'now', 'text']) {
      if (value[key] != null) host['aria-value' + key] = String(value[key]);
    }
  }
  if (props.accessibilityLiveRegion && props.accessibilityLiveRegion !== 'none')
    host['aria-live'] = props.accessibilityLiveRegion;
  for (const key of Object.keys(props)) {
    if (key.startsWith('aria-') || key.startsWith('data-')) {
      if (props[key] != null) host[key] = String(props[key]);
    } else if (hostEvents.has(key) && typeof props[key] === 'function') {
      host[key] = props[key];
    }
  }
  if (props.accessibilityElementsHidden || props.importantForAccessibility === 'no-hide-descendants')
    host['aria-hidden'] = 'true';
  if ((props.nativeID ?? props.id) != null) host.id = props.nativeID ?? props.id;
  if (props.testID != null) host['data-testid'] = props.testID;
  return host;
}

export function textAttributes(props) {
  const host = hostAttributes(props);
  const press = wrapPressHandler(props.onPress, false);
  if (press) {
    const click = host.onClick;
    host.onClick = click
      ? (event) => {
          click(event);
          press(event);
        }
      : press;
  }
  return host;
}
