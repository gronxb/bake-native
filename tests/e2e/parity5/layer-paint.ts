// Which part of a text node a layer over it takes away from the text anti-aliasing allowance
// (compare.ts textAA). A layer (`layers` in the web dump) is the outermost box over the text; its
// subtree may hold a transparent dismiss backdrop beside an opaque menu (#449). Only the boxes that
// paint nothing on BOTH sides leave the text under them its allowance.

export type Rect = [number, number, number, number];
/** `paints`: what the box draws, `[]` for nothing. Absent: the dump did not record it. */
export type PaintNode = { path: string; rect: Rect; background?: string; paints?: string[] };
/** `paints`: hit testing found a painting box between the text and the layer. */
export type Layer = { path: string | null; rect: Rect; paints: boolean };

/** Paint that stays inside the box. Any other kind (a shadow, an outline, a filter, a
 *  backdrop-filter, a name this file does not know) may reach further: the whole layer cuts. */
const INSIDE = new Set(['background', 'image', 'border', 'content', 'text']);

/** `paints`, plus the background colour every dump records: any alpha above 0 is a tint. */
function kindsOf(n: PaintNode): string[] {
  const tint = /^#[0-9a-f]{8}$/i.test(n.background ?? '') && !/00$/.test(n.background!);
  return [...(n.paints ?? []), ...(tint ? ['background'] : [])];
}

/**
 * The rects (document CSS px) `layer` takes from the text under it.
 * A layer that paints on the web: the whole layer, unless both dumps say what every box in it
 * paints; then only the painting boxes. Not recorded counts as painting.
 * A layer that paints nothing on the web took nothing before and still does not, except the boxes
 * the native dump says it paints there.
 */
export function layerCuts(layer: Layer, web: PaintNode[], native: PaintNode[]): Rect[] {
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
  for (const n of [...webIn, ...nativeIn.values()]) {
    const kinds = kindsOf(n);
    if (!n.paints || kinds.some((k) => !INSIDE.has(k))) return whole;
    if (kinds.length) cuts.push(n.rect);
  }
  // A box the native dump does not have (inline content of a native text or SVG view): what
  // native paints for it is not recorded.
  for (const w of webIn) if (!nativeIn.has(w.path)) cuts.push(w.rect);
  return cuts;
}
