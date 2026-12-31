/** The `display` of a style object, or the last one of a style text. */
const displayOf = (style) =>
  typeof style === 'string'
    ? [...style.matchAll(/(?:^|;)\s*display\s*:\s*([\w-]+)/gi)].at(-1)?.[1].toLowerCase()
    : style?.display;

/**
 * The style of a Text with `numberOfLines`: `style` with the CSS that ends its last line in "…". `text-overflow` does
 * it for a word that is wider than the box, where no further line is hidden; the app's own value wins.
 * `hostClamps`: the element also gets `numberOfLines` itself, so the clamp needs no `display`, which would show a
 * text that a class hides. An app's own `display: none` stays in both cases.
 * `hidden`: the element has the attribute. Our `display` would show it, so it gets none without one of the app.
 */
export function lineClampStyle(style, numberOfLines, hostClamps = false, hidden = false) {
  if (!Number.isInteger(numberOfLines) || numberOfLines <= 0) return style;
  const display = displayOf(style);
  if (hidden && display == null) return style;
  if (typeof style === 'string') {
    const box =
      hostClamps || display === 'none'
        ? ''
        : `;display:-webkit-box;-webkit-line-clamp:${numberOfLines};-webkit-box-orient:vertical`;
    return `text-overflow:ellipsis;${style};overflow:hidden${box}`;
  }
  const clamped = { ...style, overflow: 'hidden' };
  clamped.textOverflow ??= 'ellipsis';
  if (!hostClamps) {
    if (display !== 'none') clamped.display = '-webkit-box';
    clamped.WebkitLineClamp = numberOfLines;
    clamped.WebkitBoxOrient = 'vertical';
  }
  return clamped;
}
