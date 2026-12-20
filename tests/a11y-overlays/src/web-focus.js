export const activateButton = (e) => {
  if (e.defaultPrevented || (e.key !== 'Enter' && e.key !== ' ')) return;
  const node = e.target;
  if (
    !node?.matches?.('[role="button"], [role="tab"], [role="radio"]') ||
    node.getAttribute('aria-disabled') === 'true'
  )
    return;
  e.preventDefault();
  node.click();
};
export function dialogButtons(el) {
  return el ? [...el.querySelectorAll('[role="button"]:not([aria-disabled="true"])')] : [];
}
