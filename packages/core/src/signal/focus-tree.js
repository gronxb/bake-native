// Pure focusability, connection, label-control, and element lookup queries over signal node trees.

import { TAG_ID } from './tags.js';
import { isValueControl } from './input-props.js';

export function isControlLabel(rec) {
  return rec.props?.htmlFor != null || rec.props?.for != null || rec.props?.['data-bake-label'] === true;
}

// A renderer marks the View it mounts where the web has a `<button>`, whatever its role.
export function standsForButton(rec) {
  return rec.kind === TAG_ID.View && rec.props?.['data-bake-button'] != null;
}

function isButton(rec) {
  if (rec.type === 'swiftui-button' || standsForButton(rec)) return true;
  return rec.props?.role === 'button' || rec.props?.accessibilityRole === 'button';
}

function isControl(rec) {
  return isButton(rec) || rec.kind === TAG_ID.Switch || isValueControl(rec);
}

// The mark can say it too, for a template that sends no `disabled` with each View.
export function isDisabledRec(rec) {
  const p = rec?.props;
  return p?.disabled === true || p?.disabled === 'true' || p?.['data-bake-button'] === 'disabled';
}

/**
 * The disabled button that `rec` is or is in. A press goes no further out than the elements inside it, as with
 * `<button disabled>` in a browser, so a button around it does not run.
 */
export function disabledButtonAround(rec) {
  while (rec && !(standsForButton(rec) && isDisabledRec(rec))) rec = rec.parent;
  return rec;
}

export function isFocusableRec(rec) {
  if (!rec || rec.destroyed || rec.hiddenState) return false;
  const p = rec.props || {};
  if (p.disabled === true || p.disabled === 'true' || p['aria-disabled'] === 'true') return false;
  const ti = p.tabIndex ?? p.tabindex;
  if (isControl(rec) || p.role === 'link') {
    if (ti !== undefined && ti !== null && ti !== '' && Number(ti) < 0) return false;
    return true;
  }
  if (ti !== undefined && ti !== null && ti !== '' && Number(ti) >= 0) return true;
  return false;
}

export function isRecConnectedToRoot(rec, rootRec) {
  let cur = rec;
  while (cur) {
    if (cur === rootRec) return true;
    if (cur.destroyed || cur.hiddenState) return false;
    cur = cur.parent;
  }
  return false;
}

export function isAriaModalActive(rec, rootRec) {
  if (!rec || rec.destroyed || rec.hiddenState) return false;
  const am = rec.props?.['aria-modal'];
  if (am !== true && am !== 'true') return false;
  return isRecConnectedToRoot(rec, rootRec);
}

// A newly opened modal limits mount focus to its own subtree.
export function findAutoFocus(fields, scope) {
  return fields.find(
    (rec) => rec.handle && rec.props.autoFocus === true && !isDisabledRec(rec) && isRecConnectedToRoot(rec, scope),
  );
}

export function findFirstFocusable(rec) {
  if (!rec || rec.destroyed || rec.hiddenState) return null;
  for (let i = 0; i < rec.children.length; i++) {
    const c = rec.children[i];
    if (c.destroyed || c.hiddenState) continue;
    if (isFocusableRec(c)) return c;
    const nested = findFirstFocusable(c);
    if (nested) return nested;
  }
  return null;
}

export function labelable(rec) {
  return isControl(rec);
}

// Resolve the live association after listeners run. A press on an interactive descendant
// already has its own default action (including the click forwarded by the label).
export function labelControl(path, rootRec) {
  for (const rec of path) {
    if (isControlLabel(rec)) {
      const id = rec.props.htmlFor ?? rec.props.for;
      const find = (parent) => {
        for (const child of parent.children) {
          if (id != null ? child.props.id === id : labelable(child)) return child;
          const nested = find(child);
          if (nested) return nested;
        }
      };
      const control = find(id == null ? rec : rootRec);
      if (control && labelable(control) && isRecConnectedToRoot(control, rootRec) && !control.props.disabled) {
        return control;
      }
      return;
    }
    if (labelable(rec) || rec.props.role === 'link') return;
  }
}
