// The capture contract is checked before filtering by visibility, element role or path.
export const requiredFields = ['rect', 'fontSize', 'fontWeight', 'color', 'background', 'lines'] as const;
type NodeFields = Record<string, unknown>;
/** What a text field shows: its value, else its placeholder. */
export interface FieldText {
  shows: 'value' | 'placeholder' | 'none';
  text: string;
  /** Web: the colour of the placeholder it shows, with its opacity in the alpha. */
  color?: string;
}
export interface MeasuredNode {
  path: string;
  tag: string;
  role?: string;
  sel?: string;
  rect: number[];
  text?: string;
  ownText?: string;
  color: string;
  background: string;
  fontSize: number;
  fontWeight: number;
  lineHeight?: string;
  lines?: number | null;
  /** The lines a native host that breaks lines itself really drew, from the layout it drew with. */
  drawnLines?: number;
  /** A box with several texts drawn apart: for each, the lines drawn and the lines the core laid out. */
  drawnTexts?: [number | null, number | null][];
  /** The host says that it drew this text from the lines the core laid out. */
  coreLines?: boolean;
  /** The host says that it did not draw this text, and why. */
  notDrawn?: string;
  /** Web: `opacity: 0` or `visibility: hidden`, its own or around it. */
  unseen?: boolean;
  /** Web: the part of the document that overflow ancestors leave visible. */
  clipRect?: number[] | null;
  /** Lines of each text run beside flex items or blocks (native: the `#k` children). */
  anonymousLines?: number[];
  /** An inline box that a clamp left on no line: it has text and `lines` is null. */
  noLine?: boolean;
  field?: FieldText;
  fonts?: string[];
}

function invalid(field: string): never {
  throw new Error('Invalid parity measurement: ' + field);
}
export function finite(value: number, field: string) {
  if (!Number.isFinite(value)) invalid(field);
  return value;
}
export function vector(value: unknown, label: string, lengths = [4]) {
  if (!Array.isArray(value) || !lengths.includes(value.length)) invalid(label);
  for (let i = 0; i < value.length; i++) finite(value[i], label + '[' + i + ']');
}
function color(value: unknown, label: string) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{8}$/i.test(value)) invalid(label);
}

export function validateGeometry(tree: { nodes: NodeFields[]; scroll?: unknown; document?: unknown }, side: string) {
  if (!Array.isArray(tree?.nodes)) invalid(side + '.nodes');
  for (const field of ['scroll', 'document'] as const)
    if (tree[field] !== undefined) vector(tree[field], side + '.' + field, [2]);
  for (const node of tree.nodes) {
    const label = side + ' ' + node?.path + '.';
    vector(node?.rect, label + 'rect');
    // Clips and transforms are sparse. UIKit alone supplies the visible box.
    for (const key of ['clip', 'clipRect', 'visibleRect']) if (node[key] != null) vector(node[key], label + key);
    if (node.occluders !== undefined) {
      if (!Array.isArray(node.occluders)) invalid(label + 'occluders');
      for (const rect of node.occluders) vector(rect, label + 'occluders');
    }
    if (node.layers !== undefined) {
      if (!Array.isArray(node.layers)) invalid(label + 'layers');
      for (const layer of node.layers) vector(layer?.rect, label + 'layers');
    }
    if (node.transform != null) vector(node.transform, label + 'transform', [6, 16]);
  }
}

const FORM_FIELDS = new Set(['textarea', 'input', 'bake-textinput']);
/** A form field of an old capture, which could not count its lines. A DOM range does not see the text
 *  a field draws, so its 0 was never a measurement either. */
export function unmeasuredField(n: { tag?: unknown; text?: unknown; lines?: unknown; field?: unknown }) {
  return FORM_FIELDS.has(String(n.tag)) && !n.field && !!n.text && (n.lines === null || n.lines === 0);
}

/** 0 lines is right only for a box that cannot show half a line: a hidden element (0 x 0) or
 *  `.sr-only` (1 x 1, clipped). Anywhere else the text is there and was not counted. The rule reads
 *  one side's measured height and line height, never the other side or a name; the sizes of the two
 *  boxes are compared as for every node. Without a line height in px, the font size stands for it. */
function showsNoLine(n: NodeFields) {
  const height = (n.rect as number[])[3];
  const line = parseFloat(String(n.lineHeight));
  return height <= (line > 0 ? line : Number(n.fontSize)) / 2;
}

/** The nodes a tree may give 0 lines although they have text, by name and with their size. */
export function zeroLineNodes(tree: { nodes: NodeFields[] }) {
  return tree.nodes
    .filter((n) => n.lines === 0 && n.text && !unmeasuredField(n))
    .map((n) => `${n.sel ?? n.path} ${(n.rect as number[]).slice(2).join(' x ')}`);
}

const isCount = (v: unknown) => Number.isInteger(v) && Number(v) >= 0;

export function validateTree(tree: { nodes: NodeFields[] }, side: string) {
  validateGeometry(tree, side);
  for (const n of tree.nodes) {
    const label = side + ' ' + n.path + '.';
    if (typeof n.path !== 'string' || !n.path) invalid(label + 'path');
    // The core says why it could not count. It never leaves the count out silently.
    if (n.linesError !== undefined) invalid(label + 'lines (' + n.linesError + ')');
    if (n.drawnLines !== undefined && !isCount(n.drawnLines)) invalid(label + 'drawnLines');
    const texts = n.drawnTexts;
    const isPair = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every((v) => v === null || isCount(v));
    if (texts !== undefined && !(Array.isArray(texts) && texts.length > 0 && texts.every(isPair)))
      invalid(label + 'drawnTexts');
    if (n.notDrawn !== undefined && !(typeof n.notDrawn === 'string' && n.notDrawn)) invalid(label + 'notDrawn');
    const runs = n.anonymousLines;
    if (runs !== undefined && !(Array.isArray(runs) && runs.length > 0 && runs.every((v) => isCount(v) && v > 0)))
      invalid(label + 'anonymousLines');
    const field = n.field as NodeFields | undefined;
    if (field !== undefined) {
      if (typeof field?.text !== 'string') invalid(label + 'field.text');
      if (!['value', 'placeholder', 'none'].includes(String(field.shows))) invalid(label + 'field.shows');
      if ((field.shows === 'none') !== (field.text === '')) invalid(label + 'field.shows');
      if (field.text ? !(isCount(n.lines) && Number(n.lines) > 0) : n.lines !== null) invalid(label + 'lines');
    }
    for (const key of requiredFields) {
      const v = n[key];
      switch (key) {
        case 'rect':
          break;
        case 'color':
        case 'background':
          color(v, label + key);
          break;
        case 'lines':
          // `null` says "does not apply": a node without text of its own, text in anonymous boxes, or
          // an inline box on no line. An old form field is "not compared" (see above).
          if (v === null && ((!n.text && !n.ownText) || runs || n.noLine === true || field || unmeasuredField(n)))
            break;
          if (v === undefined && !n.text) break;
          if (!isCount(v)) invalid(label + key);
          if (v === 0 && n.text && !unmeasuredField(n) && !showsNoLine(n))
            invalid(label + key + ' (0 with visible text)');
          break;
        default:
          if (!Number.isFinite(v)) invalid(label + key);
      }
    }
    for (const key of ['overlays', 'pseudoColors', 'textShadowColors']) {
      const colors = n[key];
      if (colors === undefined) continue;
      if (!Array.isArray(colors)) invalid(label + key);
      colors.forEach((c, i) => color(c, label + key + '[' + i + ']'));
    }
  }
}

/** Texts whose host drew another number of lines than the core laid out: a wrong break inside the
 *  native dump, whatever Chromium has. Without a line or a count of the core there is nothing to compare. */
export function drawnLineDifferences(nodes: MeasuredNode[]) {
  const sum = (counts: (number | null)[]) => counts.map((v) => v ?? 'not known').join(' + ');
  return nodes.flatMap((n) => {
    if (n.lines && n.drawnLines !== undefined && n.drawnLines !== n.lines)
      return [{ node: n, drawn: String(n.drawnLines), core: String(n.lines) }];
    const texts = n.drawnTexts ?? [];
    if (!texts.some(([drawn, core]) => drawn !== null && core !== null && drawn !== core)) return [];
    return [{ node: n, drawn: sum(texts.map((t) => t[0])), core: sum(texts.map((t) => t[1])) }];
  });
}

/** Texts whose lines a host broke again without saying how many it drew: "lines not compared", which is
 *  no pass of the line check and no failure of the cell. A host that draws the core's lines, or leaves the
 *  text out, says so. Inline boxes are drawn with the paragraph around them, so its comparison is theirs.
 *  Without a platform no host drew the tree. */
export function linesNotCompared(nodes: MeasuredNode[], platform?: string | null) {
  if (!platform) return [];
  const texts = new Map(nodes.filter((n) => n.tag === 'bake-text').map((n) => [n.path, n]));
  const parentOf = (n: MeasuredNode) => texts.get(n.path.slice(0, Math.max(0, n.path.lastIndexOf('/'))));
  return nodes
    .filter((n) => {
      if (!n.lines || n.drawnLines !== undefined || n.coreLines || n.notDrawn) return false;
      if (n.drawnTexts) return n.drawnTexts.flat().includes(null);
      let paragraph = n;
      for (let up = parentOf(n); up; up = parentOf(up)) paragraph = up;
      return !paragraph.coreLines && (!paragraph.lines || paragraph.drawnLines === undefined);
    })
    .map((n) => n.path);
}

/** Texts of Chromium's side whose weight the host does not report, by path: a header title without a node of
 *  its own, an inline child folded into its paragraph. "weight not compared" is no pass of the weight check
 *  and no failure of the cell. Under platform UI (`roles`) nothing is compared, so it is left out. */
export function weightsNotCompared(native: MeasuredNode[], web: MeasuredNode[], roles: Set<string>) {
  const byPath = new Map(native.map((n) => [n.path, n]));
  const inPlatformUI = (path: string) => {
    for (let p = path; p; p = p.slice(0, Math.max(0, p.lastIndexOf('/'))))
      if (roles.has(byPath.get(p)?.role ?? '')) return true;
    return false;
  };
  return web
    .filter((w) => (w.text || w.ownText) && !w.unseen && w.rect[2] > 0 && w.rect[3] > 0)
    .filter((w) => byPath.get(w.path)?.fontWeight == null && !inPlatformUI(w.path))
    .map((w) => w.path);
}

/**
 * Which texts no pixel of the capture shows, by path:
 * - `clipped`: the host left it out, and Chromium does not show it either (an overflow ancestor, opacity);
 * - `outside`: the host left it out, and it lies beside or below the captured window. No proof that it is right;
 * - `missing`: the host left it out, and Chromium shows it in the window. This fails the cell;
 * - `outsidePicture`: every text beside or below the window, drawn or not;
 * - `hidden`: every text Chromium clips or makes invisible, drawn or not, such as the rest of an inner scroller.
 */
export function textCoverage(
  native: MeasuredNode[],
  web: { nodes: MeasuredNode[]; viewport?: number[]; scroll?: number[] },
) {
  const byPath = new Map(web.nodes.map((n) => [n.path, n]));
  const [sx, sy] = web.scroll ?? [0, 0];
  const window = web.viewport && [sx, sy, web.viewport[0], web.viewport[1]];
  const found = { clipped: [], outside: [], missing: [], outsidePicture: [], hidden: [] } as Record<
    'clipped' | 'outside' | 'missing' | 'outsidePicture' | 'hidden',
    string[]
  >;
  for (const n of native) {
    if (!n.lines) continue;
    // A text run (`#0`) has no element on the web: the one around it stands for it, at the run's place.
    const own = byPath.get(n.path);
    const w = own ?? byPath.get(n.path.slice(0, Math.max(0, n.path.lastIndexOf('/'))));
    const visible = w && !w.unseen ? cut(own ? w.rect : n.rect, w.clipRect ?? undefined) : null;
    const inPicture = visible && cut(visible, window);
    if (!inPicture) found[visible ? 'outsidePicture' : 'hidden'].push(n.path);
    if (n.notDrawn) found[inPicture ? 'missing' : visible ? 'outside' : 'clipped'].push(n.path);
  }
  return found;
}

/** The part of `rect` inside `by`, null when there is none. */
function cut(rect: number[], by?: number[]) {
  const [x, y] = [0, 1].map((i) => Math.max(rect[i], by?.[i] ?? -Infinity));
  const width = Math.min(rect[0] + rect[2], by ? by[0] + by[2] : Infinity) - x;
  const height = Math.min(rect[1] + rect[3], by ? by[1] + by[3] : Infinity) - y;
  return width > 0.01 && height > 0.01 ? [x, y, width, height] : null;
}

// Coverage is independent of the verdict. A missing measurement cannot erase a known difference.
export function cellOutcome(
  structure: { ok: boolean; different?: boolean; notCompared?: string[] },
  otherFailure = false,
) {
  const notCompared = !!structure.notCompared?.length;
  const failed = otherFailure || (structure.different ?? !structure.ok);
  return { passed: !failed && !notCompared, failed, notCompared };
}
