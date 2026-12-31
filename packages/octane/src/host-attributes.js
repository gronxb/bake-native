import { boxRole, hiddenAttribute, hiddenValueError } from '@bake-native/core/host';
import { checked, mapAriaFlag, mapAriaHidden, wrapPressHandler } from './style.js';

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
export const NATIVE_SCROLL_EXPLICIT_ATTRS = new Set([
  'data-testid',
  'aria-hidden',
  'data-bake-refreshing',
  'data-bake-paging',
  'data-bake-snap-interval',
  'data-bake-scroll-horizontal',
  'data-bake-scroll-drag',
]);
export const NATIVE_CONTROL_EXPLICIT_ATTRS = new Set(['data-testid', 'aria-label']);
export const NATIVE_MODAL_EXPLICIT_ATTRS = new Set([
  'data-testid',
  'aria-modal',
  'data-bake-pass',
  'data-bake-level',
  'data-bake-listen',
]);
export const NATIVE_CHART_EXPLICIT_ATTRS = new Set(['data-testid', 'aria-label', 'aria-description', 'aria-hidden']);
export const NATIVE_CUSTOM_EXPLICIT_ATTRS = new Set(['data-testid']);

const STATES = ['busy', 'checked', 'disabled', 'expanded', 'selected'].map((key) => [key, 'aria-' + key]);
const VALUES = ['min', 'max', 'now', 'text'].map((key) => [key, 'aria-value' + key]);

function put(out, skip, name, value) {
  if (value == null || skip?.has(name)) return out;
  out ??= {};
  out[name] = value;
  return out;
}

/**
 * Writes the `aria-*` attributes that the `accessibility*` props stand for into `out` and returns it, without the
 * names in `skip`. An absent `out` is made with the first attribute, so a component without such a prop costs no
 * allocation. The caller writes its `aria-*` props afterwards: they win. `ariaHidden` is the one exception.
 */
function mappedAttributes(props, out, skip) {
  out = put(out, skip, 'aria-label', props.accessibilityLabel);
  out = put(out, skip, 'aria-description', props.accessibilityHint);
  const state = props.accessibilityState;
  if (state != null) for (const [key, name] of STATES) out = put(out, skip, name, mapAriaFlag(state, key));
  const value = props.accessibilityValue;
  if (value != null)
    for (const [key, name] of VALUES) if (value[key] != null) out = put(out, skip, name, String(value[key]));
  const live = props.accessibilityLiveRegion;
  return live && live !== 'none' ? put(out, skip, 'aria-live', live) : out;
}

/** Whether a prop hides the element from assistive technology, whatever `aria-hidden` says. */
const hides = (props) => props.accessibilityElementsHidden || props.importantForAccessibility === 'no-hide-descendants';

/** The `aria-hidden` of a template that writes this attribute itself. */
export const ariaHidden = (props) => (hides(props) ? 'true' : mapAriaHidden(props['aria-hidden']));

/** The `hidden` attribute, checked where the renderer checks styles: in development and while a build bakes. */
function hiddenOf(props) {
  const refused = checked ? hiddenValueError(props.hidden) : undefined;
  if (refused) throw new Error(refused);
  return hiddenAttribute(props.hidden);
}

// Only standard host props cross the template spread. Component props such as
// style, ref, onLayout and onPress have their own conversions.
// When `explicit` is supplied (native templates), `data-*`/`aria-*` props not forwarded
// directly by the template, and `hidden`, are folded into `host['data-bake-attrs']` in this single pass
// (zero extra loop and zero allocation when no extra attributes are present).
export function hostAttributes(props, explicit) {
  const host = {};
  const role = boxRole(props);
  if (role != null) host.role = role;
  if (Number.isInteger(props.tabIndex)) host.tabIndex = props.tabIndex;
  mappedAttributes(props, host);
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
  if (hiddenOf(props)) {
    if (explicit === undefined) host.hidden = true;
    else (extra ??= {}).hidden = true;
  }
  if (extra !== undefined) host['data-bake-attrs'] = extra;
  if (hides(props)) host['aria-hidden'] = 'true';
  if ((props.nativeID ?? props.id) != null) host.id = props.nativeID ?? props.id;
  if (props.testID != null) host['data-testid'] = props.testID;
  return host;
}

// Collects what the template does not forward itself into one plain object: every `data-*` or `aria-*` attribute,
// and what the `accessibility*` props stand for. It is `data-bake-attrs` on native and a spread on the web.
// Preserves `false` as `"false"` (matching React DOM) and returns `undefined` when there is no such prop.
export function extraHostAttrs(source, explicit) {
  let extra = mappedAttributes(source, undefined, explicit);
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
  return hides(source) ? put(extra, explicit, 'aria-hidden', 'true') : extra;
}

/** `extraHostAttrs` of a component that takes `hidden`. The sheet of the target hides the element. */
export const hideableAttrs = (source, explicit) =>
  put(extraHostAttrs(source, explicit), undefined, 'hidden', hiddenOf(source));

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
