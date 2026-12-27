// The `hidden` prop of a primitive, for every renderer. The sheet of the target hides the element:
// `[hidden] { display: none }` of bake-css on native, and the same line in primitives.css on the web.

/** The `hidden` attribute for a prop: `true`, `""` and `"hidden"` hide. Anything else leaves it out. */
export const hiddenAttribute = (value) => (value === true || value === '' || value === 'hidden' ? true : undefined);

/** Why this value of `hidden` is refused, or undefined. */
export function hiddenValueError(value) {
  if (value == null || typeof value === 'boolean' || value === '' || value === 'hidden') return undefined;
  return value === 'until-found'
    ? 'hidden="until-found" needs the find in page of a browser, which native targets do not have. Use hidden={true}.'
    : 'hidden must be a boolean. Use hidden={true} or hidden={false}.';
}
