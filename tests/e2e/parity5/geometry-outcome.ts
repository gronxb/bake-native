// Which of the two box rules a finished cell meets: 0.5 px with matching pixels (closes an issue), or
// the exact check. Only counts what a stored report.json says. It changes no verdict.
import { explainedByControlSize, type ListedRect } from './control-size.ts';
import { isRectDifference } from './control-boxes.ts';
import { boxesByDistance, distanceInPx, type Difference } from './exact-geometry.ts';

/** The largest distance that still counts as rounding, in CSS px. */
export const ROUNDING_PX = 0.02;

/** What a stored report.json gives. Older reports lack the optional parts. */
interface CellReport {
  geometry?: { compared: number; differences: Difference[]; boxes?: { over: string[] } };
  structure?: {
    notCompared?: string[];
    shape: unknown[];
    notShown?: unknown[];
    notOnNative?: unknown[];
    rects: ListedRect[];
    paint: unknown[];
    fonts: unknown[];
  };
  pixels?: { hydrated: { ok: boolean }; snapshot?: { ok: boolean } | null };
  failures?: string[];
}

/**
 * - `exact`: everything passes, without a tolerance
 * - `rounding`: only the exact check fails, by distances of at most ROUNDING_PX
 * - `controlSize`: only the exact check fails, and a platform control's size explains every box above 0.5 px
 * - `farther`: only the exact check fails, by distances, at least one above ROUNDING_PX
 * - `notDistance`: only the exact check fails, and a clip is missing or a transform differs
 * - `otherFailure`: something else fails too, such as the pixels
 * - `noGeometry`: no box was compared
 */
export type GeometryResult =
  | 'exact'
  | 'rounding'
  | 'controlSize'
  | 'farther'
  | 'notDistance'
  | 'otherFailure'
  | 'noGeometry';

export interface GeometryOutcome {
  result: GeometryResult;
  /** No box off by more than 0.5 px, the pixels match and nothing else fails. */
  withinHalfPx: boolean;
  /** The largest distance in px, of the differences that are distances. */
  largest: number;
  /** The same without the boxes above 0.5 px: what is left when a platform control explains those. */
  largestWithin: number;
  fields: string[];
}

export function geometryOutcome({ geometry, structure, pixels, failures = [] }: CellReport): GeometryOutcome {
  if (!geometry?.compared)
    return { result: 'noGeometry', withinHalfPx: false, largest: 0, largestWithin: 0, fields: [] };
  const { differences } = geometry;
  const distances = differences.map(distanceInPx);
  const largest = Math.max(0, ...distances.filter(Number.isFinite));
  const fields = [...new Set(differences.map((d) => d.field))].sort();
  // `structure.ok` also holds the exact check, so the tree's own verdict is read from its lists.
  const treeOk =
    !!structure &&
    !structure.notCompared?.length &&
    !structure.shape.length &&
    !structure.notShown?.length &&
    !structure.notOnNative?.length &&
    !structure.rects.some(isRectDifference) &&
    !structure.paint.length &&
    !structure.fonts.length;
  const pixelsOk = !!pixels?.hydrated.ok && pixels.snapshot?.ok !== false;
  const restOk = treeOk && pixelsOk && failures.every((f) => f.startsWith('geometry '));
  const over = geometry.boxes?.over ?? boxesByDistance(differences).over;
  const largestWithin = Math.max(0, ...differences.map((d, i) => (over.includes(d.path) ? 0 : distances[i]!)));
  let result: GeometryResult = 'rounding';
  if (!restOk) result = 'otherFailure';
  else if (!differences.length) result = 'exact';
  else if (!distances.every(Number.isFinite)) result = 'notDistance';
  else if (over.length && explainedByControlSize(over, differences, structure!.rects)) result = 'controlSize';
  else if (largest > ROUNDING_PX) result = 'farther';
  return { result, withinHalfPx: restOk && !over.length, largest, largestWithin, fields };
}

type Counts = Record<GeometryResult, number> & { cells: number; withinHalfPx: number; largestRounding: number };

const LABEL: Record<GeometryResult, string> = {
  exact: 'all exact',
  rounding: 'only exact fails, rounding',
  controlSize: 'platform control size',
  farther: `only exact fails, more than ${ROUNDING_PX} px`,
  notDistance: 'only exact fails, clip or transform',
  otherFailure: 'something else fails',
  noGeometry: 'no geometry',
};

const px = (n: number) => String(Number(n.toFixed(4)));

/** The counts per target, and the Markdown for summary.md: the table of targets and the table of cells. */
export function geometrySection(rows: (GeometryOutcome & { target: string; cell: string })[]) {
  const targets: Record<string, Counts> = {};
  for (const r of rows) {
    const t = (targets[r.target] ??= {
      cells: 0,
      withinHalfPx: 0,
      exact: 0,
      rounding: 0,
      largestRounding: 0,
      controlSize: 0,
      farther: 0,
      notDistance: 0,
      otherFailure: 0,
      noGeometry: 0,
    });
    t.cells++;
    t[r.result]++;
    if (r.withinHalfPx) t.withinHalfPx++;
    if (r.result === 'rounding') t.largestRounding = Math.max(t.largestRounding, r.largest);
  }
  const summary = [
    '## Cells by box rule',
    '',
    `Only the rounding group counts as passed among the cells where only the exact check fails. Self-test cells are left out.`,
    '',
    `| target | cells | within 0.5 px, pixels ok | all exact | only exact fails: at most ${ROUNDING_PX} px (largest) | only exact fails: platform control size | only exact fails: more than ${ROUNDING_PX} px | only exact fails: clip or transform | something else fails | no geometry |`,
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...Object.entries(targets).map(
      ([target, t]) =>
        `| ${target} | ${t.cells} | ${t.withinHalfPx} | ${t.exact} | ${t.rounding}${t.rounding ? ` (${px(t.largestRounding)} px)` : ''} | ${t.controlSize} | ${t.farther} | ${t.notDistance} | ${t.otherFailure} | ${t.noGeometry} |`,
    ),
  ];
  const cells = [
    `### Each cell (${rows.length})`,
    '',
    '| cell | within 0.5 px, pixels ok | result | largest distance | fields |',
    '| --- | --- | --- | ---: | --- |',
    ...rows.map((r) => {
      const seen = r.result !== 'noGeometry';
      return `| ${r.target} ${r.cell} | ${seen ? (r.withinHalfPx ? 'yes' : 'no') : '—'} | ${LABEL[r.result]} | ${seen ? `${px(r.largest)} px${r.result === 'controlSize' ? ` (other boxes ${px(r.largestWithin)} px)` : ''}` : '—'} | ${r.fields.join(', ') || '—'} |`;
    }),
  ];
  return { targets, summary, cells };
}
