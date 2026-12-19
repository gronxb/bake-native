// The focus of a modal (Dialog, Sheet), as Radix's FocusScope does it on the web: opening moves
// the focus to the first focusable element inside, Tab loops inside, closing returns the focus to
// where it was. On native targets the core does the same for every role="dialog" with
// aria-modal="true" (and <dialog>), so this runs on the web only.
const WEB = import.meta.env.BAKE_TARGET === 'web';
const TABBABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Run from a layout effect while the modal is open (`el`: its content); returns the cleanup. */
export function modalFocus(label) {
  {
    if (!WEB) return undefined;
    const el =
      document.getElementById(label ? label + '-surface' : 'command-surface') ??
      document.getElementById('command-surface');
    if (!el) return undefined;
    const back = document.activeElement;
    const all = () => Array.from(el.querySelectorAll(TABBABLE));
    if (!el.contains(document.activeElement)) all()[0]?.focus();
    const onKey = (e) => {
      if (e.key !== 'Tab') return;
      const list = all();
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    el.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('keydown', onKey);
      if (back && back.isConnected) back.focus();
    };
  }
}
