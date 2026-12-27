/** Whether the last `display` of a style text is `none`. */
const hides = (style) => [...style.matchAll(/(?:^|;)\s*display\s*:\s*([\w-]+)/gi)].at(-1)?.[1].toLowerCase() === 'none';

/**
 * The style of a Text with `numberOfLines`: `style` with the CSS that ends its last line in "…". `text-overflow` does
 * it for a word that is wider than the box, where no further line is hidden; the app's own value wins.
 * `hostClamps`: the element also gets `numberOfLines` itself, so the clamp needs no `display`, which would show a
 * text that a class hides. An app's own `display: none` stays in both cases.
 */
export function lineClampStyle(style, numberOfLines, hostClamps = false) {
  if (!Number.isInteger(numberOfLines) || numberOfLines <= 0) return style;
  if (typeof style === 'string') {
    const box =
      hostClamps || hides(style)
        ? ''
        : `;display:-webkit-box;-webkit-line-clamp:${numberOfLines};-webkit-box-orient:vertical`;
    return `text-overflow:ellipsis;${style};overflow:hidden${box}`;
  }
  const clamped = { ...style, overflow: 'hidden' };
  clamped.textOverflow ??= 'ellipsis';
  if (!hostClamps) {
    if (clamped.display !== 'none') clamped.display = '-webkit-box';
    clamped.WebkitLineClamp = numberOfLines;
    clamped.WebkitBoxOrient = 'vertical';
  }
  return clamped;
}
