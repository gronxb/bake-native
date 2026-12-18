// Pure focusability, connection, label-control, and element lookup queries over signal node trees.

export const FOCUSABLE_TAGS = new Set([
  'button',
  'input',
  'textarea',
  'select',
  'a',
  'TextInput',
  'bake-textinput',
  'Switch',
  'bake-switch',
]);

export function isDisabledRec(rec) {
  return rec?.props?.disabled === true || rec?.props?.disabled === 'true';
}

export function isFocusableRec(rec) {
  if (!rec || rec.destroyed || rec.hiddenState) return false;
  const p = rec.props || {};
  if (p.disabled === true || p.disabled === 'true' || p['aria-disabled'] === 'true') return false;
  const ti = p.tabIndex ?? p.tabindex;
  if (FOCUSABLE_TAGS.has(rec.type)) {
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
  const pop = rec.props?.popover;
  if (pop !== undefined && pop !== false && pop !== null && !rec.popoverOpen) return false;
  return isRecConnectedToRoot(rec, rootRec);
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
  return rec.type !== 'a' && FOCUSABLE_TAGS.has(rec.type) && rec.props.type !== 'hidden';
}

// Resolve the live association after listeners run. A press on an interactive descendant
// already has its own default action (including the click forwarded by the label).
export function labelControl(path, rootRec) {
  for (const rec of path) {
    if (rec.type === 'label') {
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
    if (labelable(rec) || (rec.type === 'a' && rec.props.href != null)) return;
  }
}

// The connected element with this `id` attribute, first in tree order.
export function findElementById(rootRec, id) {
  const find = (parent) => {
    for (const child of parent.children) {
      if (child.destroyed) continue;
      if (child.props?.id === id) return child;
      const nested = find(child);
      if (nested) return nested;
    }
  };
  return find(rootRec);
}
