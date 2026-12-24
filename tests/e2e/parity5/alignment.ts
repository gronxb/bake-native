// Where Chromium puts a box along one axis of its parent: at the start (0), in the center (0.5), at the
// end (1), or a share between them. A box that is another size on native has to stay at that position.

type Rect = number[];
export type Axis = 0 | 1;

/** The computed styles that place a box, as web.ts stores them. */
export interface Layout {
  display?: string;
  position?: string;
  float?: string;
  direction?: string;
  flexDirection?: string;
  flexWrap?: string;
  justifyContent?: string;
  alignItems?: string;
  alignSelf?: string;
  /** The sides with an `auto` margin, of `left top right bottom`. */
  autoMargins?: string[];
  /** Text of its own or a pseudo-element: a flex container lays these out as items without a box here. */
  looseItems?: boolean;
}

export interface WebBox {
  path: string;
  rect: Rect;
  layout?: Layout;
}

export interface Alignment {
  /** The box and its siblings follow each other along this axis. */
  inLine: boolean;
  /** The positions the box may have. More than one: Chromium's side does not say which. */
  parts: number[];
  /** Why there is more than one. */
  open?: string;
}

const ANY = [0, 0.5, 1];
const SIDES = [
  ['left', 'right'],
  ['top', 'bottom'],
] as const;

/** The position of `box`. `children`: all children of `parent`, `box` too. */
export function alignmentOf(
  axis: Axis,
  box: WebBox,
  parent: WebBox | null,
  children: WebBox[],
  tol: number,
): Alignment {
  const line = children.filter((b) => b.rect[2]! > 0 && b.rect[3]! > 0);
  const start = (b: WebBox) => b.rect[axis]!;
  const end = (b: WebBox) => b.rect[axis]! + b.rect[axis + 2]!;
  const others = line.filter((b) => b.path !== box.path);
  const apart = others.length > 0 && others.every((b) => end(b) <= start(box) + tol || start(b) >= end(box) - tol);
  if (!parent) return { inLine: apart, parts: ANY, open: 'no parent in the dump' };
  if (box.layout && parent.layout) {
    const known = fromStyle(axis, box, box.layout, parent.layout, children);
    if (known) return known;
    return { inLine: apart, parts: ANY, open: `${parent.layout.display}, ${box.layout.position}` };
  }
  // An older dump has no styles: the free space around the boxes says where they are.
  const group = apart ? line : [box];
  const before = Math.min(...group.map(start)) - start(parent);
  const after = end(parent) - Math.max(...group.map(end));
  if (before < after - tol) return { inLine: apart, parts: [0] };
  if (before > after + tol) return { inLine: apart, parts: [1] };
  // As much space on both sides: centered, or the box fills its parent up to the padding.
  if (!apart && others.some((b) => start(b) < start(box) - tol && end(b) > end(box) + tol))
    return { inLine: false, parts: [0.5] };
  return { inLine: apart, parts: ANY, open: 'no styles in the dump' };
}

function fromStyle(axis: Axis, box: WebBox, own: Layout, parent: Layout, children: WebBox[]): Alignment | null {
  if (own.position === 'absolute' || own.position === 'fixed' || (own.float && own.float !== 'none')) return null;
  const rtl = parent.direction === 'rtl';
  // An item without an area takes part too. At the same start it comes before the box it touches.
  const flow = children
    .filter((b) => b.layout?.display !== 'none' && !['absolute', 'fixed'].includes(b.layout?.position ?? ''))
    .sort((a, b) => a.rect[axis]! - b.rect[axis]! || a.rect[axis + 2]! - b.rect[axis + 2]!);
  const index = flow.findIndex((b) => b.path === box.path);
  const auto = (b: WebBox) => SIDES[axis].map((side) => !!b.layout?.autoMargins?.includes(side));

  if (/flex$/.test(parent.display ?? '')) {
    if (parent.flexWrap && parent.flexWrap !== 'nowrap') return null;
    const row = !parent.flexDirection?.startsWith('column');
    const reverse = !!parent.flexDirection?.endsWith('reverse');
    if ((axis === 0) === row) {
      // Auto margins take the free space before `justify-content` does.
      const margins = flow.flatMap((b) => auto(b).map((is, side) => ({ is, at: flow.indexOf(b) * 2 + side })));
      const autos = margins.filter((m) => m.is);
      if (autos.length) return { inLine: true, parts: [autos.filter((m) => m.at <= index * 2).length / autos.length] };
      const n = flow.length;
      const flipped = reverse !== (row && rtl);
      const value = (parent.justifyContent ?? 'normal').replace(/^(un)?safe /, '');
      if (parent.looseItems && /^space-/.test(value)) return null;
      const share: Record<string, number> = {
        normal: flipped ? 1 : 0,
        stretch: flipped ? 1 : 0,
        'flex-start': flipped ? 1 : 0,
        'flex-end': flipped ? 0 : 1,
        start: row && rtl ? 1 : 0,
        end: row && rtl ? 0 : 1,
        left: 0,
        right: row ? 1 : 0,
        center: 0.5,
        'space-between': n > 1 ? index / (n - 1) : flipped ? 1 : 0,
        'space-around': (index + 0.5) / n,
        'space-evenly': (index + 1) / (n + 1),
      };
      return value in share ? { inLine: true, parts: [share[value]!] } : null;
    }
    return cross(auto(box), own.alignSelf && own.alignSelf !== 'auto' ? own.alignSelf : parent.alignItems, !row && rtl);
  }

  if (!/^(block|flow-root|list-item|inline-block)$/.test(parent.display ?? '')) return null;
  // Blocks follow each other from the top. Inline boxes sit on lines, where the text decides too.
  if (/^inline/.test(own.display ?? '')) return null;
  if (axis === 1) return { inLine: true, parts: [0] };
  return cross(auto(box), 'normal', rtl);
}

/** One box alone on its axis. */
function cross([before, after]: boolean[], align = 'normal', flipped: boolean): Alignment | null {
  if (before || after) return { inLine: false, parts: [before && after ? 0.5 : before ? 1 : 0] };
  const value = align.replace(/^(un)?safe /, '');
  if (value === 'center') return { inLine: false, parts: [0.5] };
  if (['normal', 'stretch', 'start', 'flex-start', 'self-start'].includes(value))
    return { inLine: false, parts: [flipped ? 1 : 0] };
  if (['end', 'flex-end', 'self-end'].includes(value)) return { inLine: false, parts: [flipped ? 0 : 1] };
  return null; // baseline
}
