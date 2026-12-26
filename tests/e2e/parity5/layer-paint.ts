// Which part of a text node a layer over it takes away from the text anti-aliasing allowance
// (compare.ts textAA). A layer (`layers` in the web dump) is the outermost box over the text; its
// subtree may hold a transparent dismiss backdrop beside an opaque menu (#449). Only the boxes that
// paint nothing on BOTH sides leave the text under them its allowance.

export type Rect = [number, number, number, number];
/** `paints`: what the box draws, `[]` for nothing. Absent: the dump did not record it. */
export type PaintNode = {
  path: string;
  rect: Rect;
  background?: string;
  paints?: string[];
  transformed?: boolean;
};
/** `paints`: hit testing found a painting box between the text and the layer. `dims`: the colour of a layer
 *  whose own box does nothing but dim what is under it (web.ts `dimmingOf`). */
export type Layer = { path: string | null; rect: Rect; paints: boolean; dims?: string };
/** The text under the layer. `overlays`: the translucent colours its glyphs are judged with. */
export type TextUnder = { rect: Rect; overlays?: string[] };

/** Paint that stays inside the box. Any other kind (a shadow, an outline, a filter, a
 *  backdrop-filter, a name this file does not know) may reach further: the whole layer cuts. */
const INSIDE = new Set(['background', 'image', 'border', 'content', 'text']);

/** `paints`, plus the background colour every dump records: any alpha above 0 is a tint. */
function kindsOf(n: PaintNode): string[] {
  const tint = /^#[0-9a-f]{8}$/i.test(n.background ?? '') && !/00$/.test(n.background!);
  return [...(n.paints ?? []), ...(tint ? ['background'] : [])];
}

const holds = ([x, y, w, h]: Rect, t: Rect) => x <= t[0] && y <= t[1] && x + w >= t[0] + t[2] && y + h >= t[1] + t[3];

/**
 * Whether the layer's own box only dims the text: one plain translucent colour over the whole text box,
 * the same in both dumps. The glyphs are then judged in the dimmed colour, so the box hides nothing.
 * The native dump has no radius and no opacity: a wrong one there is a wrong colour in the picture.
 */
function onlyDims(layer: Layer, web?: PaintNode, native?: PaintNode, text?: TextUnder) {
  const color = layer.dims;
  if (!color || !web || !native || !text?.overlays?.includes(color)) return false;
  const plain = (n: PaintNode) =>
    n.background === color && n.paints?.join() === 'background' && !n.transformed && holds(n.rect, text.rect);
  return plain(web) && plain(native) && web.rect.every((v, i) => Math.abs(v - native.rect[i]) <= 0.5);
}

/**
 * The rects (document CSS px) `layer` takes from the text under it.
 * A layer that paints on the web: the whole layer, unless both dumps say what every box in it
 * paints; then only the painting boxes, without the layer's own when it only dims `text` (#449).
 * Not recorded counts as painting.
 * A layer that paints nothing on the web took nothing before and still does not, except the boxes
 * the native dump says it paints there.
 */
export function layerCuts(layer: Layer, web: PaintNode[], native: PaintNode[], text?: TextUnder): Rect[] {
  const whole = [layer.rect];
  if (layer.path === null) return layer.paints ? whole : [];
  const inLayer = (n: PaintNode) => n.path === layer.path || n.path.startsWith(layer.path + '/');
  const webIn = web.filter(inLayer);
  const nativeIn = new Map(native.filter(inLayer).map((n) => [n.path, n]));
  const cuts: Rect[] = [];
  if (!layer.paints) {
    for (const n of nativeIn.values()) {
      const kinds = kindsOf(n).filter((k) => k !== 'text');
      if (kinds.some((k) => !INSIDE.has(k))) return whole;
      if (kinds.length) cuts.push(n.rect);
    }
    return cuts;
  }
  if (!webIn.length) return whole;
  const own = webIn.find((n) => n.path === layer.path);
  const dims = onlyDims(layer, own, nativeIn.get(layer.path), text);
  for (const n of [...webIn, ...nativeIn.values()]) {
    const kinds = kindsOf(n);
    if (!n.paints || kinds.some((k) => !INSIDE.has(k))) return whole;
    if (kinds.length && !(dims && n.path === layer.path)) cuts.push(n.rect);
  }
  // A box the native dump does not have (inline content of a native text or SVG view): what
  // native paints for it is not recorded.
  for (const w of webIn) if (!nativeIn.has(w.path)) cuts.push(w.rect);
  return cuts;
}
