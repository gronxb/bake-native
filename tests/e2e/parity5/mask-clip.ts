// A mask over a field or a control ends where the element does on the screen: what an overflow
// ancestor hides of it is not drawn, and whatever lies there instead (the text below a scroller)
// is judged as anywhere else. Pure functions over the rects of the dumps.

type Rect = number[];
/** `exact`: the sides [left, top, right, bottom] that end where `rect` says; the others get the
 *  2 device px `comparePixels` adds around a mask. */
export interface Mask {
  id: string;
  rect: Rect;
  exact?: boolean[];
}
interface WebNode {
  path: string;
  /** The part of the page its overflow ancestors leave visible, when that cuts the element (web.ts). */
  clip?: Rect;
}

export const EVERY_SIDE = [true, true, true, true];

const edges = (r: Rect) => [r[0], r[1], r[0] + r[2], r[1] + r[3]];

/** `mask` inside `clip`, or null when nothing of it is left. A side that was cut gets no margin. */
export function clipMask(mask: Mask, clip: Rect | undefined): Mask | null {
  if (!clip) return mask;
  const from = edges(mask.rect),
    to = edges(clip);
  const cut = [to[0] > from[0], to[1] > from[1], to[2] < from[2], to[3] < from[3]];
  if (!cut.some(Boolean)) return mask;
  const [x0, y0, x1, y1] = from.map((edge, i) => (cut[i] ? to[i] : edge));
  if (!(x1 > x0 && y1 > y0)) return null;
  const exact = cut.map((side, i) => side || !!mask.exact?.[i]);
  return { ...mask, rect: [x0, y0, x1 - x0, y1 - y0], exact };
}

/** The masks of native nodes, each inside what Chromium shows of the element with the same path. */
export function clipMasks(masks: (Mask & { path: string })[], web?: { nodes: WebNode[] }): Mask[] {
  const clips = new Map((web?.nodes ?? []).filter((w) => w.clip).map((w) => [w.path, w.clip]));
  return masks.flatMap(({ path, ...mask }) => clipMask(mask, clips.get(path)) ?? []);
}

/** `rect` drawn in on the exact sides by the `margin` that is added around it later. */
export function withoutMargin(mask: Mask, margin: number): Mask {
  if (!mask.exact) return mask;
  const [left, top, right, bottom] = mask.exact.map((side) => (side ? margin : 0));
  const [x, y, width, height] = mask.rect;
  return { ...mask, rect: [x + left, y + top, width - left - right, height - top - bottom] };
}
