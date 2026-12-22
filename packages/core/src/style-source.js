// A signal is a source of values, not a style value. Only a renderer that binds signals takes one
// in `style`; for every other caller it is an error in release builds too, never a lost style.
export function refuseStyleSource(value, name, depth = 0) {
  if (value === null || typeof value !== 'object') return;
  if (typeof value.subscribe === 'function') {
    throw new Error(
      `${name === undefined ? 'style' : `Style "${name}"`} is a signal, which this renderer does not bind. Pass its current value and render again when it changes.`,
    );
  }
  // The parts of an offset, or of each step of a transform.
  if (name !== undefined && depth < 2) for (const key in value) refuseStyleSource(value[key], name, depth + 1);
}
