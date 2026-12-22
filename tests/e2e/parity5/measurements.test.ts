import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { recheck } from './recheck.ts';
import { cellOutcome, labelLineCount, requiredFields } from './measurements.ts';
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
    expect(tr.notCompared).toEqual(['0.lines']);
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

const button = { ...sample, tag: 'button', role: 'styledButton', text: 'Copy' };
const buttonWeb = { ...sample, tag: 'button', text: '', lines: null, label: { text: 'Copy', lines: 1 } };
test('a folded label wrapping on web fails even with the same button box', () => {
  const tr = compareTrees(tree(button), tree({ ...buttonWeb, label: { text: 'Copy', lines: 2 } }));
  expect(tr.paint.map((p) => [p.prop, p.native, p.web])).toEqual([['line count', 1, 2]]);
  expect(compareTrees(tree(button), tree(buttonWeb)).ok).toBe(true);
});
test('label mismatch and wrapping are independent failures', () => {
  const tr = compareTrees(tree(button), tree({ ...buttonWeb, label: { text: 'Paste', lines: 2 } }));
  expect(tr.paint.map((p) => p.prop)).toEqual(['label text', 'line count']);
});
test('a missing legacy label measurement needs recapture', () => {
  const tr = compareTrees(tree(button), tree({ ...buttonWeb, label: undefined, lines: undefined, ownText: 'Copy' }));
  expect(tr.notCompared).toHaveLength(1);
  expect(tr.ok).toBe(false);
});
test('matched descendants keep independent line checks', () => {
  const child = { ...sample, path: '0/0' };
  const tr = compareTrees({ nodes: [button, child] }, { nodes: [buttonWeb, { ...child, lines: 2 }] });
  expect(tr.paint.map((p) => p.path)).toEqual(['0/0']);
});

test.each([
  [
    'mixed font sizes',
    [
      [0, 24],
      [10, 22],
    ],
    1,
  ],
  [
    'an icon between two text runs',
    [
      [3, 17],
      [3, 17],
    ],
    1,
  ],
  [
    'superscript',
    [
      [5, 21],
      [2, 10],
    ],
    1,
  ],
  [
    'two lines at small line height',
    [
      [0, 16],
      [8, 24],
    ],
    2,
  ],
  [
    'right-to-left fragments',
    [
      [18, 30],
      [0, 12],
      [2, 11],
    ],
    2,
  ],
] as const)('%s uses line boxes, not fragment count', (_, fragments, count) => {
  expect(labelLineCount(fragments)).toBe(count);
});
test('invalid masks and scroll coordinates cannot suppress comparisons', () => {
  expect(() => platformMasks(tree(sample), [{ rect: [0, 0, 1, NaN] }])).toThrow(/mask/);
  expect(() => compareTrees(tree(sample), { ...tree(sample), scroll: [0, NaN] })).toThrow(/scroll/);
});
test('label text and line data are required together', () => {
  for (const label of [{ text: 'Copy' }, { text: 'Copy', lines: NaN }, { lines: 2 }]) {
    expect(() => compareTrees(tree(button), tree({ ...buttonWeb, label }))).toThrow(/label/);
  }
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
    save('chromium', tree({ ...buttonWeb, lines: undefined, label: undefined }));
    expect(replay().notCompared).toBe(1);
    save('chromium', tree({ ...buttonWeb, lines: undefined, label: undefined, rect: [0, 0, 40, 10] }));
    expect(replay()).toMatchObject({ failed: 1, notCompared: 1 });
    save('chromium', tree({ ...buttonWeb, label: { text: 'Copy', lines: 2 } }));
    expect(replay().changed).toBe(1);
    save('chromium', tree({ ...sample, lines: undefined }));
    expect(replay().errors).toBe(1);
    expect(JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'))).toEqual(report);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a cell can have a known failure and still need another measurement', () => {
  const old = { ...buttonWeb, label: undefined, lines: undefined, ownText: 'Copy' };
  const incomplete = compareTrees(tree(button), tree(old));
  const mixed = compareTrees(tree(button), tree({ ...old, rect: [0, 0, 40, 10] }));
  expect(cellOutcome(incomplete)).toEqual({ passed: false, failed: false, notCompared: true });
  expect(cellOutcome(mixed)).toEqual({ passed: false, failed: true, notCompared: true });
  expect(cellOutcome(incomplete, true)).toEqual({ passed: false, failed: true, notCompared: true });
});
