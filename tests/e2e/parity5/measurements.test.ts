import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { recheck } from './recheck.ts';
import { cellOutcome, requiredFields } from './measurements.ts';
import { expect, test } from 'vitest';
import { compareTrees, platformMasks, controlShift, textAA } from './compare.ts';

const sample = {
  path: '0',
  tag: 'div',
  rect: [0, 0, 10, 10],
  text: 'a',
  fontSize: 12,
  fontWeight: 400,
  color: '#ff0000ff',
  background: '#00000000',
  lines: 1,
};
const tree = (node: unknown) => ({ nodes: [node] });
for (const field of requiredFields) {
  for (const side of ['native', 'web', 'both']) {
    test.each(['missing', 'NaN'])(side + ' ' + field + ' %s is a measurement error', (problem) => {
      const broken = { ...sample };
      if (problem === 'missing') Reflect.deleteProperty(broken, field);
      else Object.assign(broken, { [field]: NaN });
      expect(() =>
        compareTrees(tree(side === 'web' ? sample : broken), tree(side === 'native' ? sample : broken)),
      ).toThrow(new RegExp('0.*' + field));
    });
  }
}
test('an incomplete color or rect cannot hide a mismatch', () => {
  for (const color of ['#000000', '#00xx00ff'])
    expect(() => compareTrees(tree(sample), tree({ ...sample, color }))).toThrow(/color/);
  expect(() => compareTrees(tree(sample), tree({ ...sample, rect: [0, 0, 10] }))).toThrow(/rect/);
});
test('one unavailable line count differs, two agree', () => {
  const blank = { ...sample, text: '', lines: null };
  expect(compareTrees(tree(blank), tree(blank)).ok).toBe(true);
  expect(compareTrees(tree(blank), tree(sample)).ok).toBe(false);
});
test('a text whose line count is null on both sides is never an agreement', () => {
  const unmeasured = { ...sample, lines: null };
  expect(() => compareTrees(tree(unmeasured), tree(unmeasured))).toThrow(/0.*lines/);
  expect(() => compareTrees(tree(unmeasured), tree(sample))).toThrow(/native 0.*lines/);
  expect(() => compareTrees(tree(sample), tree(unmeasured))).toThrow(/web 0.*lines/);
  const mixed = { ...sample, text: '', ownText: 'a', lines: null };
  expect(() => compareTrees(tree(mixed), tree(mixed))).toThrow(/0.*lines/);
});
test.each([null, 0])('a form field with text and %s lines needs another measurement', (lines) => {
  const native = { ...sample, tag: 'bake-textinput', role: 'input' };
  const web = { ...sample, tag: 'textarea' };
  for (const [n, w] of [
    [
      { ...native, lines },
      { ...web, lines },
    ],
    [native, { ...web, lines }],
    [{ ...native, lines }, web],
  ]) {
    const tr = compareTrees(tree(n), tree(w));
    expect(cellOutcome(tr)).toEqual({ passed: false, failed: false, notCompared: true });
    expect(tr.notCompared).toEqual(['0.lines', '0.field']);
  }
});
test('a paragraph with inline children and no line count on either side is not compared', () => {
  const native = { ...sample, text: '', lines: undefined };
  const tr = compareTrees(tree(native), tree({ ...native, ownText: 'Type  to render' }));
  expect(cellOutcome(tr)).toEqual({ passed: false, failed: false, notCompared: true });
  expect(tr.notCompared).toEqual(['0.lines']);
  expect(compareTrees(tree(native), tree(native)).ok).toBe(true);
});
test('invalid geometry cannot disappear from a mask, text region or moved node', () => {
  const broken = tree({ ...sample, role: 'control', rect: [0, 0, NaN, 1] });
  expect(() => platformMasks(broken)).toThrow(/rect/);
  expect(() => textAA('', '', '', 1, tree(sample), broken, null)).toThrow(/rect/);
  expect(() => controlShift('', broken, tree(sample), { ok: true, rects: [] }, 1, '')).toThrow(/rect/);
});
for (const field of ['visibleRect', 'clip', 'clipRect', 'transform']) {
  test(field + ' must be complete when present', () => {
    expect(() => compareTrees(tree({ ...sample, [field]: [0, 0, 1, NaN] }), tree(sample))).toThrow(new RegExp(field));
  });
}
test('nonfinite derived geometry is an error', () => {
  const a = { ...sample, rect: [Number.MAX_VALUE, 0, 10, 10] };
  expect(() => compareTrees(tree(a), tree({ ...a, rect: [-Number.MAX_VALUE, 0, 10, 10] }))).toThrow(/rect/);
});

const button = { ...sample, tag: 'button' };
const oldButton = { ...button, text: '', lines: undefined, ownText: 'a' };
test('text that wraps on one side only fails in a box of the same size', () => {
  const tr = compareTrees(tree(button), tree({ ...button, lines: 2 }));
  expect(tr.paint.map((p) => [p.prop, p.native, p.web])).toEqual([['line count', 1, 2]]);
  const paragraph = { ...sample, text: '', lines: 2 };
  const web = { ...paragraph, ownText: 'Type  to render' };
  expect(compareTrees(tree(paragraph), tree(web)).ok).toBe(true);
  expect(compareTrees(tree(paragraph), tree({ ...web, lines: 3 })).different).toBe(true);
});
test('a count the old capture left out on one side needs recapture', () => {
  const tr = compareTrees(tree(button), tree(oldButton));
  expect(tr.notCompared).toEqual(['0.lines']);
  expect(tr.ok).toBe(false);
});
test('0 lines is right only for a box that cannot show half a line', () => {
  const zero = { ...sample, lines: 0 };
  for (const [n, w] of [
    [zero, zero],
    [zero, sample],
    [sample, zero],
  ])
    expect(() => compareTrees(tree(n), tree(w))).toThrow(/0\.lines \(0 with visible text\)/);
  for (const size of [0, 1]) {
    const hidden = { ...zero, rect: [0, 0, size, size] };
    expect(compareTrees(tree(hidden), tree(hidden)).ok).toBe(true);
  }
});
test('a count the core could not take is an error with its path and reason', () => {
  const failed = { ...sample, text: '', lines: undefined, linesError: 'no line height' };
  expect(() => compareTrees(tree(failed), tree(sample))).toThrow(/native 0\.lines \(no line height\)/);
});
test('an inline box on no line has text and no count', () => {
  const none = { ...sample, lines: null, noLine: true };
  expect(compareTrees(tree(none), tree(none)).ok).toBe(true);
  expect(compareTrees(tree(none), tree(sample)).paint.map((p) => p.prop)).toEqual(['line count']);
});
test('text runs beside flex items are compared by their own lines', () => {
  const box = { ...sample, text: '', lines: null };
  const run = { ...sample, path: '0/#0', tag: '#text', role: 'text' };
  const web = { ...box, ownText: 'a', anonymousLines: [1] };
  expect(compareTrees({ nodes: [box, run] }, tree(web)).ok).toBe(true);
  for (const nodes of [[box, { ...run, lines: 2 }], [box], [box, run, { ...run, path: '0/#1' }]])
    expect(compareTrees({ nodes }, tree(web)).paint.map((p) => p.prop)).toEqual(['line count of text runs']);
  for (const anonymousLines of [[], [0], [null]])
    expect(() => compareTrees({ nodes: [box, run] }, tree({ ...web, anonymousLines }))).toThrow(/anonymousLines/);
});
test('a text field is compared by what it shows, and by its lines', () => {
  const field = { shows: 'value', text: 'one two' };
  const native = { ...sample, tag: 'textarea', role: 'input', text: '', lines: 2, field };
  const web = { ...native, role: undefined };
  const props = (more: object) => compareTrees(tree(native), tree({ ...web, ...more })).paint.map((p) => p.prop);
  expect(compareTrees(tree(native), tree(web)).ok).toBe(true);
  expect(props({ lines: 3 })).toEqual(['line count']);
  expect(props({ field: { ...field, text: 'one' } })).toEqual(['field text']);
  expect(props({ field: { ...field, shows: 'placeholder' } })).toEqual(['field shows']);
  const empty = { ...native, lines: null, field: { shows: 'none', text: '' } };
  expect(compareTrees(tree(empty), tree({ ...empty, role: undefined })).ok).toBe(true);
  for (const broken of [
    { lines: 0 },
    { lines: null },
    { field: { shows: 'none', text: 'a' } },
    { field: { text: 'a' } },
  ])
    expect(() => compareTrees(tree({ ...native, ...broken }), tree(web))).toThrow(/native 0\.(lines|field)/);
});
test('a text field without its shown text on one side or both is not compared', () => {
  const native = { ...sample, tag: 'textarea', role: 'input', text: '', lines: null };
  const field = { shows: 'none', text: '' };
  for (const [n, w] of [
    [native, native],
    [{ ...native, field }, native],
    [native, { ...native, field }],
  ])
    expect(compareTrees(tree(n), tree({ ...w, role: undefined })).notCompared).toEqual(['0.field']);
});
test('matched descendants keep independent line checks', () => {
  const child = { ...sample, path: '0/0' };
  const tr = compareTrees({ nodes: [button, child] }, { nodes: [button, { ...child, lines: 2 }] });
  expect(tr.paint.map((p) => p.path)).toEqual(['0/0']);
});

test('invalid masks and scroll coordinates cannot suppress comparisons', () => {
  expect(() => platformMasks(tree(sample), [{ rect: [0, 0, 1, NaN] }])).toThrow(/mask/);
  expect(() => compareTrees(tree(sample), { ...tree(sample), scroll: [0, NaN] })).toThrow(/scroll/);
});
test('read-only replay separates obsolete captures, changed results and measurement errors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity-recheck-'));
  try {
    const save = (key: string, value: unknown) => writeFileSync(join(dir, key + '.json'), JSON.stringify(value));
    const report = { structure: { ok: true }, variant: 'old' };
    save('report', report);
    save('native', { platform: 'windows', tree: tree(button) });
    const replay = () => recheck([dir], () => {});
    expect(replay().incomplete).toBe(1);
    save('chromium', tree(oldButton));
    expect(replay().notCompared).toBe(1);
    save('chromium', tree({ ...oldButton, rect: [0, 0, 40, 10] }));
    expect(replay()).toMatchObject({ failed: 1, notCompared: 1 });
    save('chromium', tree({ ...button, lines: 2 }));
    expect(replay().changed).toBe(1);
    save('chromium', tree({ ...sample, lines: undefined }));
    expect(replay().errors).toBe(1);
    expect(JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'))).toEqual(report);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a cell can have a known failure and still need another measurement', () => {
  const incomplete = compareTrees(tree(button), tree(oldButton));
  const mixed = compareTrees(tree(button), tree({ ...oldButton, rect: [0, 0, 40, 10] }));
  expect(cellOutcome(incomplete)).toEqual({ passed: false, failed: false, notCompared: true });
  expect(cellOutcome(mixed)).toEqual({ passed: false, failed: true, notCompared: true });
  expect(cellOutcome(incomplete, true)).toEqual({ passed: false, failed: true, notCompared: true });
});
