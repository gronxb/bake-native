// React binds no signal. `ui/*` and, on the web, `<svg>` and the shapes in it give their `style` to
// the element without the style engine, which refuses a signal. They pass it through here first (the
// compile step adds the call for SVG, intrinsics.ts), so a signal throws in release builds too.
import { refuseStyleSource } from '@bake-native/core/host';

/** `style`, unless it is or holds a signal. */
export function plainStyle(style) {
  if (style === null || typeof style !== 'object') return style;
  refuseStyleSource(style);
  for (const name in style) refuseStyleSource(style[name], name);
  return style;
}

/** `props`, unless their `style` is or holds a signal. */
export function plainProps(props) {
  plainStyle(props?.style);
  return props;
}
