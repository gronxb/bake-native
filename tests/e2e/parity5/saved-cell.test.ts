import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import { savedCell } from './rejudge.ts';
import { captureFindings, savedState } from './saved-cell.ts';
import { ALL, actionCells, scrollCells } from './variants.ts';

const scroll = scrollCells('showcase')[0]!.innerScroll;
const clicked = ALL.find((v) => actionCells(v).length)!;
const { suffix, actions } = actionCells(clicked)[0]!;

/** `savedCell` for a cell folder that holds `files` (path to content). */
function saved(report: Record<string, unknown>, files: Record<string, unknown>) {
  const src = mkdtempSync(join(tmpdir(), 'parity5-saved-'));
  try {
    for (const [name, content] of Object.entries({ 'report.json': report, ...files })) {
      mkdirSync(dirname(join(src, name)), { recursive: true });
      writeFileSync(join(src, name), JSON.stringify(content));
    }
    return savedCell(src, join(src, 'out'))!;
  } finally {
    rmSync(src, { recursive: true, force: true });
  }
}
const windows = (cell: string, variant: string, extra = {}) =>
  saved(
    { platform: 'windows', variant, cell, ...extra },
    {
      'windows.json': { at: 'hydrated' },
      'windows-hydrated.png': '',
      'raw/snapshot.json': { at: 'first' },
      'raw/snapshot.png': '',
      'raw/hydrated-again.json': { at: 'again' },
      'raw/hydrated-again.png': '',
    },
  );

test('a mobile name has the scroll state at its end, a desktop name before the scheme and the size', () => {
  assert.ok(scroll);
  assert.deepEqual(savedState('showcase', 'showcase-light-text-scrolled').innerScroll, scroll);
  assert.deepEqual(savedState('showcase', 'showcase-scrolled-light-desktop').innerScroll, scroll);
  assert.deepEqual(savedState('showcase', 'showcase-dark-phone-native'), {});
});

test('every state of every variant is found by both kinds of name, and never another state', () => {
  for (const v of ALL)
    for (const state of [...scrollCells(v), ...actionCells(v)])
      for (const cell of [`${v}-${state.suffix}-light-phone`, `${v}-light-text-${state.suffix}`])
        assert.deepEqual(savedState(v, cell), { innerScroll: state.innerScroll, actions: state.actions }, cell);
});

test('a name with an unknown state is refused, not judged against the plain page', () => {
  for (const cell of ['showcase-scrolled9-light-desktop', 'showcase-acted-light-phone', 'other-light-phone'])
    assert.throws(() => savedState('showcase', cell), /unknown/, cell);
});

test('a clicked cell is clicked in Chromium too, and has no first frame to compare', () => {
  const cell = windows(`${clicked}-${suffix}-light-phone`, clicked);
  assert.deepEqual(cell.actions, actions);
  assert.equal(cell.snapshot, undefined);
  assert.deepEqual(cell.meta.notStored, []);
});

test('a plain cell brings its first frame and its second capture, a scrolled one no first frame', () => {
  const plain = windows('showcase-light-desktop', 'showcase');
  assert.deepEqual([plain.snapshot?.dump, plain.hydrated.dump2], [{ at: 'first' }, { at: 'again' }]);
  const scrolled = windows('showcase-scrolled-light-desktop', 'showcase');
  assert.deepEqual([scrolled.innerScroll, scrolled.snapshot], [scroll, undefined]);
});

test('iOS keeps the captures beside the report; a pruned cell says what it lacks', () => {
  const report = { platform: 'ios', variant: 'showcase', cell: 'showcase-light-text' };
  const kept = { 'ios.json': {}, 'ios-hydrated.png': '' };
  const ios = saved(report, { ...kept, 'snapshot.json': { at: 'first' }, 'snapshot.png': '' });
  assert.deepEqual(ios.snapshot?.dump, { at: 'first' });
  assert.deepEqual(ios.meta.notStored, ['second capture']);
  assert.deepEqual(saved(report, kept).meta.notStored, ['first frame', 'second capture']);
});

test('what the host reported at the capture still counts, an old verdict does not', () => {
  const host = [
    'phase failed after hydration (mismatch: -)',
    'adoption check: 2 difference(s); first: x',
    'host errors: x',
    'no snapshot frame (the bundle has no app.baked)',
    'hydrated capture 380×844 px, the cell asked for 390×844 px (window clamped?)',
    'viewport 380×844, the cell asked for 390×844 (window clamped?)',
  ];
  assert.deepEqual(captureFindings([...host, 'structure: rect div.card height', 'pixels: 3 px']), host);
  assert.deepEqual(windows('showcase-light-phone', 'showcase', { failures: [host[2]] }).failures, [host[2]]);
});
