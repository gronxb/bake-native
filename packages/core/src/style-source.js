// A signal is a source of values, not a style value. Only a renderer that binds signals takes one
// in `style`; for every other caller it is an error in release builds too, never a lost style.
export function refuseStyleSource(value, name) {
  if (value !== null && value !== undefined && typeof value.subscribe === 'function') {
    throw new Error(
      `${name === undefined ? 'style' : `Style "${name}"`} is a signal, which this renderer does not bind. Pass its current value and render again when it changes.`,
    );
  }
}
