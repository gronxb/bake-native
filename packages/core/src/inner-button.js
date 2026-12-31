// A Pressable inside another one on the web. HTML allows no <button> in a <button>: the parser closes the
// outer one early and React reports it. This element does what a <button> does there and may be nested.
// It is form-associated, so the browser itself gives it `:disabled`, and a disabled one swallows the click.
// It has no value: it appears in no form data, and it never submits or resets a form.

/** Its tag, without the `bake-` of a native host element. The renderer gives it `role="button"`, and `tabindex="0"` unless it is disabled. */
export const INNER_BUTTON = 'bakenative-button';

const inDisabledButton = (element) => element.parentElement?.closest(`:is(button, ${INNER_BUTTON}):disabled`) != null;

/**
 * Whether a disabled button takes the press from the button that hears the pointer event: one inside it, or one
 * around it. The browser then sends no click out of the disabled one, but its pointer events still come.
 */
export function pressIsTaken(event) {
  const button = event?.currentTarget;
  if (!button) return false;
  const off = event.target?.closest?.(':disabled');
  return (off != null && off !== button && button.contains(off)) || inDisabledButton(button);
}

/** Defines the element, once per page also when two copies of this package load. */
export function defineInnerButton() {
  if (typeof HTMLElement === 'undefined' || typeof customElements === 'undefined') return;
  if (customElements.get(INNER_BUTTON)) return;
  customElements.define(
    INNER_BUTTON,
    class extends HTMLElement {
      static formAssociated = true;
      #space = false;

      constructor() {
        super();
        // A disabled button keeps a pointer's click inside, but not the click of a key or of a screen reader.
        this.addEventListener('click', (event) => {
          if (inDisabledButton(this)) event.stopImmediatePropagation();
        });
        // Like a <button>: Enter clicks when the key goes down, Space when it comes up. `keypress` follows a
        // `keydown` at once, but only if no handler prevented it. Its default action for Space is a scroll.
        this.addEventListener('keypress', (event) => {
          if (event.target !== this || (event.key !== 'Enter' && event.key !== ' ')) return;
          event.preventDefault();
          if (event.key === ' ') this.#space = true;
          else this.click();
        });
        this.addEventListener('keyup', (event) => {
          if (event.target !== this || event.key !== ' ' || !this.#space) return;
          this.#space = false;
          this.click();
        });
        this.addEventListener('blur', () => {
          this.#space = false;
        });
      }
    },
  );
}
