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

// Exact per-template sets of `aria-*` and `data-*` attributes explicitly forwarded on each
// native host element in `view.tsrx` and `components.tsrx`. Verified for exact set equality by
// `host-attributes.test.ts` (AST-parsed against the `.tsrx` templates) so no template can drift.
const COMMON_TEXT_EXPLICIT = [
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
];

export const NATIVE_TEXT_EXPLICIT_ATTRS = new Set(COMMON_TEXT_EXPLICIT);
export const NATIVE_BOX_EXPLICIT_ATTRS = new Set([...COMMON_TEXT_EXPLICIT, 'data-bake-ime', 'data-bake-button']);
export const NATIVE_IMAGE_EXPLICIT_ATTRS = new Set(['data-testid', 'aria-label', 'aria-description']);
export const NATIVE_SVG_EXPLICIT_ATTRS = new Set(['data-testid', 'aria-label', 'aria-hidden']);
export const NATIVE_SCROLL_EXPLICIT_ATTRS = new Set(['data-testid', 'aria-label', 'aria-hidden']);
export const NATIVE_CONTROL_EXPLICIT_ATTRS = new Set(['data-testid', 'aria-label']);
export const NATIVE_MODAL_EXPLICIT_ATTRS = new Set([
  'data-testid',
  'aria-label',
  'aria-modal',
  'data-bake-pass',
  'data-bake-level',
  'data-bake-listen',
]);
export const NATIVE_CHART_EXPLICIT_ATTRS = new Set([
  'data-testid',
  'aria-label',
  'aria-description',
  'aria-hidden',
  'aria-busy',
  'aria-disabled',
]);
export const NATIVE_CUSTOM_EXPLICIT_ATTRS = new Set(['data-testid']);

// Only standard host props cross the template spread. Component props such as
// style, ref, onLayout and onPress have their own conversions.
// When `explicit` is supplied (native templates), `data-*`/`aria-*` props not forwarded
// directly by the template are folded into `host['data-bake-attrs']` in this single pass
// (zero extra loop and zero allocation when no extra attributes are present).
export function hostAttributes(props, explicit) {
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
  let extra;
  const keys = Object.keys(props);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const c0 = key.charCodeAt(0);
    if ((c0 === 97 && key.startsWith('aria-')) || (c0 === 100 && key.startsWith('data-'))) {
      if (key === 'data-bake-attrs') continue;
      const val = props[key];
      if (val != null) {
        const str = String(val);
        if (explicit !== undefined && !explicit.has(key)) {
          if (extra === undefined) extra = {};
          extra[key] = str;
        } else {
          host[key] = str;
        }
      }
    } else if (c0 === 111 && hostEvents.has(key) && typeof props[key] === 'function') {
      host[key] = props[key];
    }
  }
  if (extra !== undefined) host['data-bake-attrs'] = extra;
  if (props.accessibilityElementsHidden || props.importantForAccessibility === 'no-hide-descendants')
    host['aria-hidden'] = 'true';
  if ((props.nativeID ?? props.id) != null) host.id = props.nativeID ?? props.id;
  if (props.testID != null) host['data-testid'] = props.testID;
  return host;
}

// Collect any `data-*` or `aria-*` attribute not already forwarded as a dedicated template prop
// into a single plain object (`data-bake-attrs`). Preserves `false` as `"false"` (matching React DOM)
// and returns `undefined` when no extra attributes are present.
export function extraHostAttrs(source, explicit) {
  let extra;
  for (const key in source) {
    if (!Object.hasOwn(source, key)) continue;
    if (key === 'data-bake-attrs' || explicit.has(key)) continue;
    const c0 = key.charCodeAt(0);
    if (!((c0 === 100 && key.startsWith('data-')) || (c0 === 97 && key.startsWith('aria-')))) continue;
    const val = source[key];
    if (val == null) continue;
    if (extra === undefined) extra = {};
    extra[key] = String(val);
  }
  return extra;
}

export function textAttributes(props, explicit) {
  const host = hostAttributes(props, explicit);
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
