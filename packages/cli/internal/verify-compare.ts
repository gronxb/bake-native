// Shared by app verification and the parity suites. The caller supplies its PNG codec.
import { readFileSync, writeFileSync } from 'node:fs';

export const DEFAULTS = {
  /** Max |Δ| (CSS px) of x, y, width, height per element path. */
  rectTolerance: 0.5,
  /** Max |Δ| (CSS px) of the document size (web scrollHeight is an integer). */
  documentTolerance: 1,
  /** A pixel differs when an RGB channel differs by more than this (0–255), unless it is
   *  tolerated as an edge: */
  channelThreshold: 12,
  /** (a) a pixel within this many device px in the other image matches it (glyph AA,
   *  sub-pixel edge placement), or */
  neighborRadius: 1,
  /** (b) the box-averaged colours (radius in device px) agree: same ink, distributed
   *  differently (fractional vs pixel-snapped borders, glyph weight). Flat areas are unaffected,
   *  so a wrong colour still counts; a 2 CSS px shift is ≥ 4 device px and still counts. */
  blurRadius: 1,
  /** Max share of differing pixels over the whole document. */
  maxDiffRatio: 0.001,
  /** Max share of differing pixels in any tile (a small, local change). */
  tileSize: 32, // CSS px
  maxTileDiffRatio: 0.04,
  /** Denominator floor as a share of a full tile when evaluating mostly-masked tiles so a 1-2 px
   *  sliver beside a mask cannot false-fail on a single edge pixel, while no tile is ever skipped. */
  minTileAreaRatio: 1 / 16,
  /** Where (a) and (b) apply: 'all' (default), 'blur' (only (b)), or 'none' (exact within
   *  channelThreshold everywhere except `textAllow`). parity5 judges glyph pixels with its own text allowance
   *  (`textAllow(x, y)`: true = a glyph anti-aliasing pixel already judged) and keeps every other
   *  pixel exact. */
  edges: 'all',
  /** `imageAllow(x, y)`: true inside an image's box. There a pixel that differs is
   *  tolerated when it matches a neighbour or the box-blurred colours agree within
   *  `imageThreshold`: decoders resample differently (Skia's mipmaps vs WIC / ImageIO / Android
   *  scalers) at hard edges inside the image; a wrong colour in a flat area still counts. */
  imageThreshold: 32,
};

const rectDelta = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const ROLES_WITHOUT_CHILD_VIEWS = new Set(['text', 'styledButton', 'button', 'svg', 'input']);

/** Rects: every native rendered node must exist on the web at the same element path, and every
 *  web element with a box must be drawn by native unless it is inline content of a native
 *  text / SVG / button node. */
export function compareRects(native: any, web: any, o: any) {
  const byPath = new Map<string, any>(web.nodes.map((n: any) => [n.path, n]));
  const nativeByPath = new Map<string, any>(native.nodes.map((n: any) => [n.path, n]));
  const rows: any[] = [];
  for (const n of native.nodes) {
    if (n.path.includes('#')) continue; // anonymous text block: no element on the web
    const w = byPath.get(n.path);
    const delta = w ? rectDelta(n.rect, w.rect) : Infinity;
    rows.push({
      path: n.path,
      tag: n.tag,
      webTag: w?.tag ?? null,
      native: n.rect,
      web: w?.rect ?? null,
      delta,
      ok: !!w && w.tag === n.tag && delta <= o.rectTolerance,
    });
  }
  const webOnly: string[] = [],
    missing: any[] = [];
  for (const w of web.nodes) {
    if (nativeByPath.has(w.path)) continue;
    let p = w.path,
      owner: any = null;
    while (p.includes('/') && !owner) {
      p = p.slice(0, p.lastIndexOf('/'));
      owner = nativeByPath.get(p);
    }
    const sized = w.rect[2] > 0 && w.rect[3] > 0;
    if (owner && ROLES_WITHOUT_CHILD_VIEWS.has(owner.role)) webOnly.push(`${w.path}:${w.tag}`);
    else if (sized) missing.push({ path: w.path, tag: w.tag, web: w.rect, native: null, delta: Infinity, ok: false });
  }
  const docDelta = rectDelta(native.document, web.document);
  const failed = [...rows.filter((r) => !r.ok), ...missing];
  const worst = rows.reduce<any>((m, r) => (r.delta > (m?.delta ?? -1) ? r : m), null);
  return {
    ok: failed.length === 0 && docDelta <= o.documentTolerance,
    compared: rows.length + missing.length,
    failed,
    worst,
    maxDelta: worst?.delta ?? 0,
    documentDelta: docDelta,
    webOnly,
  };
}

function boxBlur(img: any, r: number) {
  const { width: W, height: H, data } = img;
  const tmp = new Float32Array(W * H * 3),
    out = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      for (let c = 0; c < 3; c++) {
        let s = 0,
          n = 0;
        for (let d = -r; d <= r; d++) {
          const xx = x + d;
          if (xx >= 0 && xx < W) {
            s += data[(y * W + xx) * 4 + c];
            n++;
          }
        }
        tmp[(y * W + x) * 3 + c] = s / n;
      }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      for (let c = 0; c < 3; c++) {
        let s = 0,
          n = 0;
        for (let d = -r; d <= r; d++) {
          const yy = y + d;
          if (yy >= 0 && yy < H) {
            s += tmp[(yy * W + x) * 3 + c];
            n++;
          }
        }
        out[(y * W + x) * 3 + c] = s / n;
      }
  return out;
}

/**
 * Pixels: classification per device pixel, then global + per-tile ratios.
 * `masks`: [{ rect: [x, y, w, h] (CSS px), id }] excluded from the ratios (known issues);
 * differing pixels inside each mask are counted separately so a fixed issue can be noticed.
 */
export function comparePixels(
  PNG: any,
  nativePNG: string,
  webPNG: string,
  diffPNG: string | null | undefined,
  scale: number,
  o: any,
  masks: any[] = [],
) {
  const a = PNG.sync.read(readFileSync(nativePNG)),
    b = PNG.sync.read(readFileSync(webPNG));
  // The web document height is an integer (scrollHeight); a native height within the document
  // tolerance is cropped to the common area (the rect check covers the document size).
  const slack = Math.ceil(o.documentTolerance * scale);
  const crop = (m: number, n: number) => (Math.abs(m - n) <= slack ? Math.min(m, n) : Math.max(m, n));
  const W = crop(a.width, b.width),
    H = crop(a.height, b.height);
  const w = Math.min(a.width, b.width),
    h = Math.min(a.height, b.height);
  const t = o.channelThreshold,
    R = o.neighborRadius;
  const ba = boxBlur(a, o.blurRadius),
    bb = boxBlur(b, o.blurRadius);
  const out = new PNG({ width: W, height: H });
  const tilePx = Math.max(1, Math.round(o.tileSize * scale));
  const tilesX = Math.ceil(W / tilePx),
    tilesY = Math.ceil(H / tilePx);
  const tileDiff = new Uint32Array(tilesX * tilesY),
    tileArea = new Uint32Array(tilesX * tilesY);
  const maskOf = new Int16Array(W * H).fill(-1);
  const maskDiff = masks.map(() => 0);
  masks.forEach((m, k) => {
    const x0 = Math.max(0, Math.floor(m.rect[0] * scale) - 2),
      y0 = Math.max(0, Math.floor(m.rect[1] * scale) - 2);
    const x1 = Math.min(W, Math.ceil((m.rect[0] + m.rect[2]) * scale) + 2),
      y1 = Math.min(H, Math.ceil((m.rect[1] + m.rect[3]) * scale) + 2);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) maskOf[y * W + x] = k;
  });
  let diff = 0,
    aa = 0,
    text = 0,
    image = 0,
    exact = 0,
    masked = 0,
    maxDelta = 0,
    maxDiffDelta = 0;
  const ti = o.imageThreshold ?? 32;

  const px = (img: any, x: number, y: number) => (y * img.width + x) * 4;
  const delta = (p: any, i: number, q: any, j: number) =>
    Math.max(
      Math.abs(p.data[i] - q.data[j]),
      Math.abs(p.data[i + 1] - q.data[j + 1]),
      Math.abs(p.data[i + 2] - q.data[j + 2]),
    );
  const near = (p: any, i: number, q: any, x: number, y: number, t = o.channelThreshold) => {
    for (let dy = -R; dy <= R; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= q.height) continue;
      for (let dx = -R; dx <= R; dx++) {
        const xx = x + dx;
        if (xx >= 0 && xx < q.width && delta(p, i, q, px(q, xx, yy)) <= t) return true;
      }
    }
    return false;
  };
  const blurDelta = (x: number, y: number) => {
    const i = (y * a.width + x) * 3,
      j = (y * b.width + x) * 3;
    return Math.max(Math.abs(ba[i] - bb[j]), Math.abs(ba[i + 1] - bb[j + 1]), Math.abs(ba[i + 2] - bb[j + 2]));
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      let kind: string,
        d = 255;
      if (x < w && y < h) {
        const i = px(a, x, y),
          j = px(b, x, y);
        d = delta(a, i, b, j);
        maxDelta = Math.max(maxDelta, d);
        if (d === 0) {
          kind = 'same';
          exact++;
        } else if (d <= t) kind = 'same';
        else if (o.textAllow?.(x, y)) kind = 'text';
        else if (
          o.imageAllow?.(x, y) &&
          ((near(a, i, b, x, y, ti) && near(b, j, a, x, y, ti)) || blurDelta(x, y) <= ti)
        )
          kind = 'image';
        else if ((o.edges ?? 'all') === 'all' && near(a, i, b, x, y) && near(b, j, a, x, y)) kind = 'aa';
        else if ((o.edges ?? 'all') !== 'none' && blurDelta(x, y) <= t) kind = 'aa';
        else kind = 'diff';
      } else {
        kind = 'diff'; // outside the other image
      }
      const m = maskOf[y * W + x];
      const tile = Math.floor(y / tilePx) * tilesX + Math.floor(x / tilePx);
      if (m >= 0) {
        masked++;
        if (kind === 'diff') maskDiff[m]++;
        kind = kind === 'diff' ? 'masked-diff' : 'masked';
      } else {
        tileArea[tile]++;
        if (kind === 'aa') aa++;
        if (kind === 'text') text++;
        if (kind === 'image') image++;
        if (kind === 'diff') {
          diff++;
          maxDiffDelta = Math.max(maxDiffDelta, d);
          tileDiff[tile]++;
        }
      }
      // Diff image: native faded to gray; tolerated edges yellow, glyph anti-aliasing within the
      // text allowance green, differing pixels red, known issues (masked) blue.
      const src = x < a.width && y < a.height ? px(a, x, y) : -1;
      const g =
        src >= 0 ? 255 - (255 - (a.data[src] * 0.3 + a.data[src + 1] * 0.59 + a.data[src + 2] * 0.11)) * 0.25 : 255;
      const palette: Record<string, number[]> = {
        diff: [230, 0, 40],
        aa: [255, 200, 0],
        text: [60, 200, 90],
        image: [170, 90, 230],
        'masked-diff': [40, 90, 255],
        masked: [g * 0.9, g * 0.93, 255],
      };
      const c = palette[kind] ?? [g, g, g];
      out.data[k] = c[0];
      out.data[k + 1] = c[1];
      out.data[k + 2] = c[2];
      out.data[k + 3] = 255;
    }
  }
  if (diffPNG) writeFileSync(diffPNG, PNG.sync.write(out));
  const counted = W * H - masked;
  const fullTileArea = tilePx * tilePx;
  const minTileArea = Math.max(1, Math.round(fullTileArea * (o.minTileAreaRatio ?? DEFAULTS.minTileAreaRatio)));
  const tiles: { ratio: number; x: number; y: number }[] = [];
  for (let k = 0; k < tileDiff.length; k++) {
    // Never skip mostly-masked tiles: score against the unmasked area (floored at minTileArea so
    // tiny border slivers cannot hide real defects or silently zero out tile checks).
    if (tileDiff[k] === 0 || tileArea[k] === 0) continue;
    tiles.push({
      ratio: tileDiff[k] / Math.max(tileArea[k], minTileArea),
      x: ((k % tilesX) * tilePx) / scale,
      y: (Math.floor(k / tilesX) * tilePx) / scale,
    });
  }
  tiles.sort((p, q) => q.ratio - p.ratio);
  const worstTile = tiles[0] ?? { ratio: 0, x: 0, y: 0 };
  const diffRatio = diff / counted;
  return {
    ok: diffRatio <= o.maxDiffRatio && worstTile.ratio <= o.maxTileDiffRatio,
    size: { native: [a.width, a.height], web: [b.width, b.height] },
    pixels: counted,
    masked,
    exactRatio: exact / (W * H),
    aaRatio: aa / counted,
    textRatio: text / counted,
    imageRatio: image / counted,
    diffPixels: diff,
    diffRatio,
    maxDelta,
    maxDiffDelta,
    worstTile,
    topTiles: tiles.slice(0, 8),
    masks: masks.map((m, k) => ({ id: m.id, diffPixels: maskDiff[k] })),
  };
}
