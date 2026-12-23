import { inSourceOrder, mergeStyle, unmarked } from './style-order.js';
import { NO_DIRECT } from './direct-style.js';

const sides = ['top', 'right', 'bottom', 'left'];
const padding = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
const length = /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:[a-z]+|%))$/i;
const nonAdditive = /^(?:0|inherit|initial|unset|revert|revert-layer)$/i;

export function isSafeAreaEdge(edge) {
  return sides.includes(edge);
}

export const safeAreaEdgesGuide =
  'Use an edges array containing only "top", "right", "bottom", or "left", or omit it for all four edges.';

/** Compose after the adapter has normalized its View style. */
export function safeAreaStyle(style, edges = sides) {
  if (!Array.isArray(edges)) throw new Error(safeAreaEdgesGuide);
  for (const edge of edges) if (!isSafeAreaEdge(edge)) throw new Error(safeAreaEdgesGuide);
  if (edges.length === 0) return style;
  const cssText = typeof style === 'string';
  const result = {};
  if (!cssText) for (const name in style) result[name] = unmarked(style[name]);
  // A side has the padding that was written last for it.
  const written = cssText ? null : inSourceOrder({ ...result });
  const shorthand = written?.padding;
  const scalar = typeof shorthand === 'number' || (typeof shorthand === 'string' && length.test(shorthand.trim()));
  let declarations = '';
  for (let i = 0; i < sides.length; i++) {
    const side = sides[i];
    if (!edges.includes(side)) continue;
    const inset = `env(safe-area-inset-${side})`;
    const hyphenated = 'padding-' + side;
    if (cssText) {
      declarations += `;${hyphenated}:${inset}`;
      continue;
    }
    const key = padding[i];
    const value = written[key] ?? written[hyphenated] ?? (scalar ? shorthand : undefined);
    delete result[key];
    delete result[hyphenated];
    const amount =
      typeof value === 'number' && value !== 0
        ? value + 'px'
        : typeof value === 'string' && !nonAdditive.test(value.trim())
          ? value.trim()
          : '';
    result[key] = amount ? `calc(${inset} + ${amount})` : inset;
  }
  if (cssText) return style + declarations;
  // The shorthand of the app can stand in front of a side with an inset.
  const ordered = mergeStyle(result);
  if (style?.[NO_DIRECT] === true) Object.defineProperty(ordered, NO_DIRECT, { value: true });
  return ordered;
}
