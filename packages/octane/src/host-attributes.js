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

export const NATIVE_BOX_EXPLICIT_ATTRS = new Set([
  'aria-label',
  'aria-labelledby',
  'aria-describedby',
  'aria-description',
  'aria-hidden',
  'aria-live',
  'aria-atomic',
  'aria-busy',
  'aria-checked',
  'aria-disabled',
  'aria-pressed',
  'aria-expanded',
  'aria-selected',
  'aria-current',
  'aria-invalid',
  'aria-required',
  'aria-readonly',
  'aria-haspopup',
  'aria-modal',
  'aria-level',
  'aria-valuemin',
  'aria-valuemax',
  'aria-valuenow',
  'aria-valuetext',
  'aria-controls',
  'aria-orientation',
  'aria-activedescendant',
  'aria-errormessage',
  'aria-roledescription',
  'data-testid',
  'data-bake-ime',
  'data-state',
  'data-slot',
  'data-side',
  'data-orientation',
  'data-active',
  'data-align',
  'data-disabled',
  'data-variant',
  'data-size',
  'data-inset',
  'data-highlighted',
  'data-placeholder',
  'data-selected',
  'data-checked',
  'data-expanded',
  'data-open',
  'data-closed',
  'data-focus',
  'data-visible',
  'data-type',
]);

export const NATIVE_MINIMAL_EXPLICIT_ATTRS = new Set(['data-testid', 'aria-label', 'aria-description', 'aria-hidden']);

// Collect any `data-*` or `aria-*` attribute not already forwarded as a dedicated template prop
// into a single plain object (`data-bake-attrs`). Returns `undefined` in the common case so
// hot-path `<View>` / `<Text>` renders allocate nothing extra while preserving arbitrary attributes
// (such as `data-n`, `data-foo`) without triggering host-spread AOT/fail-closed deopts.
export function extraHostAttrs(source, explicit = NATIVE_BOX_EXPLICIT_ATTRS) {
  let extra;
  for (const key in source) {
    if (!Object.hasOwn(source, key)) continue;
    if (key === 'data-bake-attrs' || explicit.has(key)) continue;
    if (!key.startsWith('data-') && !key.startsWith('aria-')) continue;
    const val = source[key];
    if (val == null || val === false) continue;
    if (extra === undefined) extra = {};
    extra[key] = val === true ? 'true' : String(val);
  }
  return extra;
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
