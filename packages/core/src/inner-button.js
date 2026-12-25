// A Pressable inside another one on the web. HTML allows no <button> in a <button>: the parser closes the
// outer one early and React reports it. This element does what a <button> does there and may be nested.
// It is form-associated, so the browser itself gives it `:disabled`, and a disabled one swallows the click.
// It has no value: it appears in no form data, and it never submits or resets a form.

/** Its tag, without the `bake-` of a native host element. The renderer gives it `role="button"`, and `tabindex="0"` unless it is disabled. */
export const INNER_BUTTON = 'bakenative-button';

/**
 * Whether a disabled button inside the button that hears the pointer event takes the press. The browser then
 * shows no `:active` and sends no click, but its pointer events still come.
 */
export function pressIsTaken(event) {
  const outer = event.currentTarget;
  const off = event.target?.closest?.(':disabled');
  return off != null && off !== outer && outer.contains(off);
}

/** Defines the element, once per page also when two copies of this package load. */
export function defineInnerButton() {
  if (typeof customElements === 'undefined' || customElements.get(INNER_BUTTON)) return;
  customElements.define(
    INNER_BUTTON,
    class extends HTMLElement {
      static formAssociated = true;
      #space = false;

      constructor() {
        super();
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
