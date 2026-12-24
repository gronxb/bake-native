// Whether the boxes of a cell are off only because a platform control has another size than Chromium's.
// Uses the causes that compareTrees listed (`platform`, `byPlatformControl`) and follows them to the
// boxes they carry along, which compareTrees only counts (`cascades`).
import { distanceInPx, type Difference } from './exact-geometry.ts';

/** A rect difference of compareTrees, as a report.json stores it. */
export interface ListedRect {
  path: string;
  /** The box is a platform control. */
  platform?: boolean;
  /** compareTrees found that a control's size explains this box. */
  byPlatformControl?: boolean;
  /** A control in a place that no control's size explains. */
  misplaced?: boolean;
  native: number[];
  web: number[];
}

type Move = [x: number, y: number, width: number, height: number];

const FIELDS = ['x', 'y', 'width', 'height'];
const TOLERANCE_PX = 0.5;
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const near = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE_PX;

/**
 * True when a control's size explains every box in `over`: the control itself, a box that
 * compareTrees put down to a control and whose place and size fit that, or a box of the right size that moved exactly as far as an
 * explained ancestor or earlier sibling pushes it. A control that is only in another place explains nothing.
 */
export function explainedByControlSize(over: string[], differences: Difference[], rects: ListedRect[]) {
  const listed = new Map(rects.map((r) => [r.path, r]));
  const resized = rects.filter((r) => r.platform && !(near(r.native[2]!, r.web[2]!) && near(r.native[3]!, r.web[3]!)));
  const byBox = new Map<string, Difference[]>();
  for (const d of differences) byBox.set(d.path, [...(byBox.get(d.path) ?? []), d]);
  const change = (path: string, vector: string): Move => {
    const of = (name: string) => {
      const d = byBox.get(path)?.find((x) => x.field === `${vector}.${name}`);
      if (!d) return 0;
      return Number.isFinite(distanceInPx(d)) ? (d.native as number) - (d.web as number) : Infinity;
    };
    return FIELDS.map(of) as Move;
  };

  const known = new Map<string, Move | null>();
  /** The change that a control accounts for, or null when none explains this box. */
  const explained = (path: string): Move | null => {
    if (!known.has(path)) known.set(path, explain(path));
    return known.get(path)!;
  };
  const explain = (path: string): Move | null => {
    const own = change(path, 'rect');
    const parent = parentOf(path);
    if (resized.some((c) => c.path === path)) return own;

    const carried = (parent && explained(parent)) || [0, 0, 0, 0];
    const moves: [number, number][] = [[carried[0], carried[1]]];
    const index = Number(path.slice(parent ? parent.length + 1 : 0));
    for (let i = index - 1; i >= 0; i--) {
      const sibling = explained(parent ? `${parent}/${i}` : String(i));
      if (!sibling) continue;
      const [x, y, width, height] = sibling;
      moves.push([x, y + height], [carried[0], y + height], [x + width, y], [x + width, carried[1]]);
    }
    if (near(own[2], 0) && near(own[3], 0)) {
      const move = moves.find(([x, y]) => (x || y) && near(own[0], x) && near(own[1], y));
      if (move) return [...move, 0, 0];
    }

    // compareTrees looks at the size of a box around a control, not at its place, so both are checked here.
    if (!listed.get(path)?.byPlatformControl) return null;
    const inside = resized.filter((c) => c.path.startsWith(path + '/'));
    // Beside the box or beside its parent, as in compareTrees.
    const beside = resized.filter(
      (c) => c.path !== parent && (parentOf(c.path) === parent || parentOf(c.path) === parentOf(parent)),
    );
    if (!inside.length && !beside.length) return null;
    const amounts = beside.flatMap((c) => change(c.path, 'rect'));
    const parentChange = change(parent, 'rect');
    const ok = [0, 1, 2, 3].every((i) => {
      if (i > 1) {
        const most = [...inside, ...beside].reduce((sum, c) => sum + Math.abs(change(c.path, 'rect')[i]!), 0);
        return Math.abs(own[i]!) <= most + TOLERANCE_PX;
      }
      const places = moves.map((m) => m[i]!);
      const steps = [...amounts, parentChange[i + 2]! / 2];
      return [0, ...places].some(
        (p) => near(own[i]!, p) || steps.some((d) => near(own[i]!, p + d) || near(own[i]!, p - d)),
      );
    });
    return ok ? own : null;
  };

  /** A clip is an ancestor's edge, so it may change only as an explained box on the way up does. */
  const clipExplained = (path: string, vector: string) =>
    change(path, vector).every((moved, i) => {
      if (near(moved, 0)) return true;
      for (let p = path; p; p = parentOf(p)) {
        const move = explained(p);
        if (move && near(moved, move[i]!)) return true;
      }
      return false;
    });

  return over.every(
    (path) =>
      byBox.get(path)?.every((d) => Number.isFinite(distanceInPx(d))) &&
      (change(path, 'rect').every((n) => near(n, 0)) || explained(path)) &&
      ['clip', 'clipRect'].every((vector) => clipExplained(path, vector)),
  );
}
