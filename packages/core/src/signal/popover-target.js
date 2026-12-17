// Declarative popover invokers: a button with `popovertarget` shows, hides or toggles the popover
// with that id when it is activated (HTML's popover target attribute activation behavior), and
// is that show's source, so a press on it toggles the popover instead of light-dismissing it.
// Pure: records are `{ id, type, props, popoverOpen }`.

const BUTTON_INPUTS = new Set(['button', 'submit', 'reset', 'image']);

function isButton(rec) {
  return (
    rec.type === 'button' || (rec.type === 'input' && BUTTON_INPUTS.has(String(rec.props?.type ?? '').toLowerCase()))
  );
}

function targetOf(rec) {
  const id = rec.props?.popoverTarget ?? rec.props?.popovertarget;
  return id == null || id === '' ? null : String(id);
}

/** Whether `rec` is a button that names a popover to invoke (it needs to hear presses). */
export function isPopoverInvoker(rec) {
  return isButton(rec) && targetOf(rec) !== null;
}

/**
 * What activating the click `path` (target first, then its ancestors) does to a popover, if
 * anything: `{ target, source, force }`, `force` being the open state to toggle to. `byId(id)`
 * finds the connected element with that id.
 */
export function popoverInvocation(path, byId) {
  const at = path.findIndex(isButton);
  const invoker = path[at];
  if (!invoker) return null;
  const id = targetOf(invoker);
  const props = invoker.props;
  if (id === null || props.disabled === true || props.disabled === 'true') return null;
  // A submit button with a form owner submits the form instead.
  const type = String(props.type ?? '').toLowerCase();
  const submits =
    invoker.type === 'button' ? type !== 'button' && type !== 'reset' : type === 'submit' || type === 'image';
  if (submits && (props.form != null || path.slice(at + 1).some((rec) => rec.type === 'form'))) return null;
  const target = byId(id);
  if (!target || target.props?.popover == null || target.props.popover === false) return null;
  const open = Boolean(target.popoverOpen);
  const action = String(props.popoverTargetAction ?? props.popovertargetaction ?? 'toggle').toLowerCase();
  if ((action === 'show' && open) || (action === 'hide' && !open)) return null;
  return { target, source: invoker, force: !open };
}
