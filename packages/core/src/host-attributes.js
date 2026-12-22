// All primitives accept data attributes. Only the standard primitive contract
// accepts arbitrary ARIA names in addition to its explicitly listed attributes.
export function isDataOrAriaAttr(key, allowAria = true) {
  const first = key.charCodeAt(0);
  return (first === 100 && key.startsWith('data-')) || (allowAria && first === 97 && key.startsWith('aria-'));
}
