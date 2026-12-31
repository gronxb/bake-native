import assert from 'node:assert/strict';
import { test } from 'vitest';
import { exactGeometry } from './exact-geometry.ts';
import { geometryOutcome, geometrySection } from './geometry-outcome.ts';

const web = {
  path: '0/1',
  sel: '#title',
  rect: [10, 20, 30, 40],
  clip: [0, 0, 100, 100],
  transform: [1, 0, 0, 1, 0, 0],
};
/** A cell whose tree and pixels pass, as a report.json gives it back. */
const cell = (native: object = {}, rest: object = {}) => {
  const geometry = exactGeometry([{ ...web, ...native }], [web], new Set());
  const failures = geometry.differences.map((d) => `geometry ${d.path} ${d.field}`);
  const structure = { ok: geometry.ok, shape: [], rects: [], paint: [], fonts: [], notCompared: [] };
  return JSON.parse(JSON.stringify({ geometry, structure, pixels: { hydrated: { ok: true } }, failures, ...rest }));
};
const moved = (px: number) => ({ rect: [10 + px, 20, 30, 40] });
const short = (report: object) => {
  const { result, withinHalfPx } = geometryOutcome(report);
  return [result, withinHalfPx];
};

test('an exact cell meets both rules', () => {
  assert.deepEqual(geometryOutcome(cell()), {
    result: 'exact',
    withinHalfPx: true,
    largest: 0,
    largestWithin: 0,
    fields: [],
  });
});

test('distances of at most 0.02 px are rounding, with the largest one and the fields', () => {
  const o = geometryOutcome(cell({ rect: [10.0179, 20, 30.01, 40] }));
  assert.deepEqual([o.result, o.withinHalfPx, o.fields], ['rounding', true, ['rect.width', 'rect.x']]);
  assert.ok(Math.abs(o.largest - 0.0179) < 1e-9);
});

test('a distance above 0.02 px is no rounding, and above 0.5 px not within', () => {
  assert.deepEqual(short(cell(moved(0.021))), ['farther', true]);
  assert.deepEqual(short(cell(moved(0.5))), ['farther', true]);
  assert.deepEqual(short(cell(moved(0.51))), ['farther', false]);
});

test('a missing clip or a different transform is a real failure, also with 0 px', () => {
  for (const native of [{ clip: null }, { transform: [1, 0, 0, 1, 0.01, 0] }, { transformed: true }]) {
    const o = geometryOutcome(cell(native));
    assert.deepEqual([o.result, o.withinHalfPx, o.largest], ['notDistance', false, 0]);
    assert.deepEqual(short(cell({ ...native, ...moved(0.01) })), ['notDistance', false]);
  }
});

test('a value that JSON stored as null is no distance', () => {
  const report = cell({ rect: [NaN, 20, 30, 40] });
  assert.equal(report.geometry.differences[0].native, null);
  assert.deepEqual(short(report), ['notDistance', false]);
  delete report.geometry.boxes; // reports from before the counts
  assert.deepEqual(short(report), ['notDistance', false]);
});

test('red pixels or any other failure meets neither rule', () => {
  const structure = cell().structure;
  for (const rest of [
    { pixels: { hydrated: { ok: false } } },
    { pixels: { hydrated: { ok: true }, snapshot: { ok: false } } },
    { failures: ['adoption check: 1 difference'] },
    { structure: { ...structure, shape: [{}] } },
    { structure: { ...structure, rects: [{}] } },
    { structure: { ...structure, paint: [{}] } },
    { structure: { ...structure, fonts: [{}] } },
    { structure: { ...structure, notCompared: ['0 lines'] } },
    { structure: undefined },
  ])
    for (const native of [{}, moved(0.01)]) assert.deepEqual(short(cell(native, rest)), ['otherFailure', false]);
  // The tree check accepts the size of a platform control.
  const same = { path: '0/1', native: web.rect, web: web.rect };
  const rects = [
    { ...same, platform: true },
    { ...same, byPlatformControl: true },
  ];
  assert.deepEqual(short(cell({}, { structure: { ...structure, rects } })), ['exact', true]);
});

test('a cell without geometry is counted apart, never as passed', () => {
  for (const geometry of [undefined, exactGeometry([], [web], new Set())])
    assert.deepEqual(short(cell({}, { geometry })), ['noGeometry', false]);
  assert.deepEqual(short({ failures: ['did not start'] }), ['noGeometry', false]);
});

test('the summary counts every cell once and lists each', () => {
  const reports = [
    cell(),
    cell(moved(0.0179)),
    cell(moved(0.3)),
    cell({ clip: null }),
    cell({}, { geometry: undefined }),
  ];
  const rows = reports.map((r, i) => ({ target: 'ios', cell: `c${i}`, ...geometryOutcome(r) }));
  const { targets, summary, cells } = geometrySection(rows);
  assert.equal(summary.at(-1), '| ios | 5 | 3 | 1 | 1 (0.0179 px) | 0 | 1 | 1 | 0 | 1 |');
  assert.equal(targets.ios.cells, 5);
  assert.deepEqual(cells.slice(-5), [
    '| ios c0 | yes | all exact | 0 px | — |',
    '| ios c1 | yes | only exact fails, rounding | 0.0179 px | rect.x |',
    '| ios c2 | yes | only exact fails, more than 0.02 px | 0.3 px | rect.x |',
    '| ios c3 | no | only exact fails, clip or transform | 0 px | clip |',
    '| ios c4 | — | no geometry | — | — |',
  ]);
});
