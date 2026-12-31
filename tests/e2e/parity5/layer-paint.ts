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
  /** The width and the offset of the outline or focus ring it draws, in CSS px. */
  outline?: [number, number];
};
/** `paints`: hit testing found a painting box between the text and the layer. `dims`: the colour of a layer
 *  whose own box does nothing but dim what is under it (web.ts `dimmingOf`). `dimsPath`: the layer paints
 *  nothing itself and this child of the same size does the dimming (web.ts `dimmingChildOf`). */
export type Layer = { path: string | null; rect: Rect; paints: boolean; dims?: string; dimsPath?: string };
/** The text under the layer. `overlays`: the translucent colours its glyphs are judged with. */
export type TextUnder = { rect: Rect; overlays?: string[] };

/** Paint that stays inside the box. An outline reaches as far as both dumps say (`outlineReach`). Any other
 *  kind (a shadow, a filter, a backdrop-filter, a name this file does not know) may reach further: the whole
 *  layer cuts. */
const INSIDE = new Set(['background', 'image', 'border', 'content', 'text']);

/** `paints`, plus the background colour every dump records: any alpha above 0 is a tint. */
function kindsOf(n: PaintNode): string[] {
  const tint = /^#[0-9a-f]{8}$/i.test(n.background ?? '') && !/00$/.test(n.background!);
  return [...(n.paints ?? []), ...(tint ? ['background'] : [])];
}

const holds = ([x, y, w, h]: Rect, t: Rect) => x <= t[0] && y <= t[1] && x + w >= t[0] + t[2] && y + h >= t[1] + t[3];

const sameRect = (a: Rect, b: Rect) => a.every((v, i) => Math.abs(v - b[i]) <= 0.5);

/** How far an outline reaches out of its box: the larger of the two sides. Null: a side does not say. */
function outlineReach(web?: PaintNode, native?: PaintNode): number | null {
  if (!web?.outline || !native?.outline || web.transformed || native.transformed) return null;
  const reach = Math.max(...[web, native].map((n) => n.outline![0] + n.outline![1]));
  return Number.isFinite(reach) ? Math.max(0, reach) : null;
}

const grown = ([x, y, w, h]: Rect, by: number): Rect => [x - by, y - by, w + 2 * by, h + 2 * by];

/** Whether `child` alone dims the layer: the layer draws nothing, the child has its size, and no box of the
 *  layer that comes before the child draws anything (it would lie under the dimming, not on it). */
function childFillsClearLayer(nodes: PaintNode[], layer: string, child: string) {
  const own = nodes.find((n) => n.path === layer);
  const at = nodes.findIndex((n) => n.path === child);
  if (!own?.paints || kindsOf(own).length || own.transformed || at < 0) return false;
  return sameRect(own.rect, nodes[at].rect) && nodes.slice(0, at).every((n) => n.paints && !kindsOf(n).length);
}

/**
 * Whether one box of the layer (its own, or `dimsPath`) only dims the text: one plain translucent colour over
 * the whole text box, the same in both dumps. The glyphs are then judged in the dimmed colour, so the box
 * hides nothing.
 * The native dump has no radius and no opacity: a wrong one there is a wrong colour in the picture.
 */
function onlyDims(layer: Layer, web?: PaintNode, native?: PaintNode, text?: TextUnder) {
  const color = layer.dims;
  if (!color || !web || !native || !text?.overlays?.includes(color)) return false;
  const plain = (n: PaintNode) =>
    n.background === color && n.paints?.join() === 'background' && !n.transformed && holds(n.rect, text.rect);
  return plain(web) && plain(native) && sameRect(web.rect, native.rect);
}

/**
 * The rects (document CSS px) `layer` takes from the text under it.
 * A layer that paints on the web: the whole layer, unless both dumps say what every box in it
 * paints; then only the painting boxes, without the one that only dims `text` (#449). A box with an
 * outline takes the outline's room too.
 * Not recorded counts as painting.
 * A layer that paints nothing on the web took nothing before and still does not, except the boxes
 * the native dump says it paints there.
 */
export function layerCuts(layer: Layer, web: PaintNode[], native: PaintNode[], text?: TextUnder): Rect[] {
  const whole = [layer.rect];
  if (layer.path === null) return layer.paints ? whole : [];
  const inLayer = (n: PaintNode) => n.path === layer.path || n.path.startsWith(layer.path + '/');
  const webIn = web.filter(inLayer);
  const nativeNodes = native.filter(inLayer);
  const nativeIn = new Map(nativeNodes.map((n) => [n.path, n]));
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
  const webAt = new Map(webIn.map((n) => [n.path, n]));
  const dimmer = layer.dimsPath ?? layer.path;
  const dims =
    onlyDims(layer, webAt.get(dimmer), nativeIn.get(dimmer), text) &&
    (dimmer === layer.path || [webIn, nativeNodes].every((nodes) => childFillsClearLayer(nodes, layer.path!, dimmer)));
  for (const n of [...webIn, ...nativeNodes]) {
    const kinds = kindsOf(n);
    const reach = kinds.includes('outline') ? outlineReach(webAt.get(n.path), nativeIn.get(n.path)) : 0;
    if (!n.paints || reach === null || kinds.some((k) => k !== 'outline' && !INSIDE.has(k))) return whole;
    if (kinds.length && !(dims && n.path === dimmer)) cuts.push(reach ? grown(n.rect, reach) : n.rect);
  }
  // A box the native dump does not have (inline content of a native text or SVG view): what
  // native paints for it is not recorded.
  for (const w of webIn) if (!nativeIn.has(w.path)) cuts.push(w.rect);
  return cuts;
}
