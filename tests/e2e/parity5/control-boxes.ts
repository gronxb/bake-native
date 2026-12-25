// Platform controls (switches, checkboxes...) keep their platform size by design. This decides which
// of compareTrees' rect differences a control's size explains: both the size of a box and its place.

import { alignmentOf, type Axis, type WebBox } from './alignment.ts';

type Boxes = { native: number[]; web: number[] };

/** A rect difference of compareTrees. */
export interface ControlRect extends Boxes {
  path: string;
  /** The box is a platform control: any size is right. */
  platform?: boolean;
  /** A control's size explains the size and the place of this box. */
  byPlatformControl?: boolean;
  /** A control in a place that no control's size explains. */
  misplaced?: boolean;
  /** Where the box is on an axis for which Chromium's side does not say start, center or end. */
  openPlace?: string[];
  /** Chromium does not display this control, and on native it has no area: it has no place to compare. */
  emptyBox?: boolean;
  /** Another differing box is inside this one. */
  contains?: boolean;
}

/** False for what platform controls explain. */
export const isRectDifference = (r: Pick<ControlRect, 'platform' | 'byPlatformControl' | 'misplaced'>) =>
  !!r.misplaced || (!r.platform && !r.byPlatformControl);

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const changeOf = ({ native, web }: Boxes) => native.map((v, i) => v - web[i]!);
const NONE = [0, 0, 0, 0];
/** The size of a `<Switch>` in CSS px: what `controls.css` gives it on the web, and what iOS 26 draws. */
const SWITCH = { web: [51, 31], system: [63, 28] } as const;

export interface Page {
  /** The box of any node on both sides. */
  box: (path: string) => Boxes | null;
  /** Chromium's box, and those of an element's children. */
  web: (path: string) => WebBox | null;
  children: (path: string) => WebBox[];
}

/** Marks on `rects` what platform controls explain (`byPlatformControl`) and what they do not (`misplaced`). */
export function explainControlBoxes(rects: ControlRect[], page: Page, tol: number) {
  const near = (a: number, b: number) => Math.abs(a - b) <= tol;
  const changes = new Map(rects.map((r) => [r.path, changeOf(r)]));
  const parentChange = (path: string) => {
    const box = page.box(parentOf(path));
    return box ? changeOf(box) : NONE;
  };
  const controls = rects
    .filter((r) => r.platform && !r.emptyBox)
    .map((r) => ({
      path: r.path,
      x: r.web[0]!,
      d: changes.get(r.path)!,
      isSystemSwitch: [0, 1].every(
        (i) => near(r.web[i + 2]!, SWITCH.web[i]!) && near(r.native[i + 2]!, SWITCH.system[i]!),
      ),
    }));
  const resized = controls.filter((c) => !near(c.d[2]!, 0) || !near(c.d[3]!, 0));
  for (const r of rects) r.contains = rects.some((x) => x.path.startsWith(r.path + '/'));

  // The size. The amount must match, not just the neighbourhood: every component of the box's change
  // (x, y, width, height) is 0 or ± a change of a nearby control (a sibling's or its parent's
  // sibling's, which the flex/grid line gives or takes), or, for a box containing controls, the
  // sum of their height changes. A 1 px padding next to a switch is still reported.
  for (const r of rects) {
    if (r.platform) continue;
    const d = changes.get(r.path)!;
    const p = parentOf(r.path);
    const beside = controls.filter((c) => {
      const q = parentOf(c.path);
      return q === p || q === parentOf(p);
    });
    const inside = controls.filter((c) => c.path.startsWith(r.path + '/'));
    const amounts = beside.flatMap((c) => c.d).filter((x) => Math.abs(x) > tol);
    const fits = (x: number) => near(x, 0) || amounts.some((a) => near(Math.abs(x), Math.abs(a)));
    const besideOK = beside.length > 0 && d.every(fits);
    const height = inside.reduce((sum, c) => sum + c.d[3]!, 0);
    const insideOK = inside.length > 0 && near(d[2]!, 0) && near(d[3]!, height);
    // Centered in a row that a platform control child made taller / wider: the box keeps its
    // size and moves (beyond its parent's own move) by half of the parent's change.
    const row = rects.find((x) => x.path === p);
    let centeredOK = false;
    if (row && near(d[2]!, 0) && near(d[3]!, 0) && controls.some((c) => parentOf(c.path) === p)) {
      const pd = changes.get(p)!;
      centeredOK = [0, 1].every((i) => {
        const own = d[i]! - pd[i]!;
        return near(own, 0) || near(Math.abs(own), Math.abs(pd[i + 2]!) / 2);
      });
    }
    if (besideOK || insideOK || centeredOK || pushedAndCentered(r)) r.byPlatformControl = true;
  }

  /**
   * A label beside a larger control, in a row that centers both: one control pushes it by exactly its
   * added width, away from itself, and it stays in the center of the row that this control made taller.
   * The system switch of iOS 26 is wider and lower, so only that one may make the row lower.
   */
  function pushedAndCentered(r: ControlRect) {
    const d = changes.get(r.path)!;
    const p = parentOf(r.path);
    const row = parentChange(r.path);
    const inRow = resized.filter((c) => c.path.startsWith(p + '/'));
    const [control] = inRow;
    if (inRow.length !== 1 || parentOf(control!.path) !== p || !near(d[2]!, 0) || !near(d[3]!, 0)) return false;
    const [, , wider, taller] = control!.d as [number, number, number, number];
    const away = control!.x < r.web[0]! ? 1 : -1;
    // The row follows this control: never by more than the control changed.
    const rowGrew = row[3]! > tol && row[3]! <= taller + tol;
    const rowShrank = control!.isSystemSwitch && row[3]! < -tol && row[3]! >= taller - tol;
    return (
      wider > tol && (rowGrew || rowShrank) && near(d[0]! - row[0]!, away * wider) && near(d[1]! - row[1]!, row[3]! / 2)
    );
  }

  // A box whose differing descendants are all platform controls (or sized by one) only grew
  // around them.
  for (const r of [...rects].sort((a, b) => b.path.split('/').length - a.path.split('/').length)) {
    if (r.platform || r.byPlatformControl || !r.contains) continue;
    const under = rects.filter((x) => x.path.startsWith(r.path + '/'));
    if (under.every((x) => x.platform || x.byPlatformControl)) r.byPlatformControl = true;
  }

  // The place. A box may move in its parent only as far as the changed sizes move it from where
  // Chromium has it: at the start, in the center or at the end, alone on the axis or in a line.
  const accepted = rects.filter((r) => (r.platform && !r.emptyBox) || r.byPlatformControl);
  const wrong = accepted.filter((r) => {
    const web = page.web(r.path);
    const parent = page.web(parentOf(r.path));
    const own = changes.get(r.path)!;
    const up = parentChange(r.path);
    if (!web) return !near(own[0]!, 0) || !near(own[1]!, 0);
    const line = page.children(parentOf(r.path));
    const sized = accepted.filter((x) => line.some((b) => b.path === x.path));
    return !([0, 1] as Axis[]).every((axis) => {
      const size = axis + 2;
      const { inLine, parts, open } = alignmentOf(axis, web, parent, line, tol);
      const sum = (list: ControlRect[]) => list.reduce((total, x) => total + changes.get(x.path)![size]!, 0);
      const before = sized.filter((x) => page.web(x.path)!.rect[axis]! < web.rect[axis]!);
      const moved = own[axis]! - up[axis]!;
      const at = (part: number) =>
        inLine
          ? near(moved, sum(before) + part * (up[size]! - sum(sized)))
          : near(moved, part * (up[size]! - own[size]!));
      const fits = parts.filter(at);
      // Not every position fits, and Chromium's side does not say which one it is.
      if (open && fits.length && fits.length < parts.length)
        (r.openPlace ??= []).push(`${'xy'[axis]} at ${fits.join(' or ')} (${open})`);
      return fits.length > 0;
    });
  });
  for (const r of wrong) {
    delete r.openPlace;
    if (r.platform) r.misplaced = true;
    else r.byPlatformControl = false;
  }
}

/** An element that Chromium does not display has no box there, and neither has anything in it. */
export function notDisplayed(web: { path: string; display?: string }[]) {
  const none = new Set(web.filter((n) => n.display === 'none').map((n) => n.path));
  return (path: string) => {
    for (let p = path; p; p = parentOf(p)) if (none.has(p)) return true;
    return false;
  };
}
