import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { recheck } from './recheck.ts';
import { cellOutcome, requiredFields, zeroLineNodes } from './measurements.ts';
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
test('a layer over a text needs a measured box', () => {
  const under = (rect: unknown) => tree({ ...sample, layers: [{ path: '1', rect, paints: true }] });
  expect(() => compareTrees(tree(sample), under([0, 0, 10, 10]))).not.toThrow();
  for (const rect of [undefined, [0, 0, 10], [0, 0, NaN, 10]])
    expect(() => compareTrees(tree(sample), under(rect))).toThrow(/web 0\.layers/);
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
test('half a line is measured from the height and the line height of the same side', () => {
  const zero = { ...sample, lines: 0, lineHeight: '30px' };
  const box = (width: number, height: number) => tree({ ...zero, rect: [0, 0, width, height] });
  expect(compareTrees(box(80, 15), box(80, 15)).ok).toBe(true);
  // A paragraph that collapsed to no width still has the height of its lines.
  for (const collapsed of [box(80, 16), box(0, 30)])
    expect(() => compareTrees(collapsed, collapsed)).toThrow(/0 with visible text/);
});
test('a box that is too small for a line on one side only is a box difference', () => {
  const small = tree({ ...sample, lines: 0, rect: [0, 0, 1, 1] });
  const full = tree({ ...sample, rect: [0, 0, 80, 20] });
  for (const [n, w] of [
    [small, full],
    [full, small],
  ] as const) {
    const tr = compareTrees(n, w);
    expect(cellOutcome(tr)).toEqual({ passed: false, failed: true, notCompared: false });
    expect(tr.rects.map((r) => [r.path, r.props])).toEqual([['0', ['width', 'height']]]);
    expect(tr.paint.map((p) => p.prop)).toEqual(['line count']);
  }
});
test('the nodes with text and 0 lines are listed by name', () => {
  const hidden = { ...sample, lines: 0, rect: [0, 0, 1, 1], sel: '#root > span.sr-only' };
  const field = { ...hidden, tag: 'textarea', sel: 'textarea' };
  expect(zeroLineNodes({ nodes: [sample, hidden, { ...hidden, sel: undefined }, field] })).toEqual([
    '#root > span.sr-only 1 x 1',
    '0 1 x 1',
  ]);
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
test('a host that draws other lines than the core laid out fails, whatever Chromium has', () => {
  const props = (n: object, w: object = sample) => compareTrees(tree(n), tree(w)).paint.map((p) => p.prop);
  const native = { ...sample, lines: 2, drawnLines: 3 };
  const tr = compareTrees(tree(native), tree({ ...sample, lines: 2 }));
  expect(cellOutcome(tr)).toEqual({ passed: false, failed: true, notCompared: false });
  expect(tr.paint.map((p) => [p.path, p.prop, p.native, p.web])).toEqual([
    ['0', 'drawn lines', '3 drawn', '2 laid out by the core'],
  ]);
  expect(props(native, { ...sample, lines: 3 })).toEqual(['line count', 'drawn lines']);
  expect(compareTrees(tree({ ...native, drawnLines: 2 }), tree({ ...sample, lines: 2 })).ok).toBe(true);
});
test('drawn lines of a text run beside flex items are compared too', () => {
  const box = { ...sample, text: '', lines: null };
  const run = { ...sample, path: '0/#0', tag: '#text', role: 'text', drawnLines: 2 };
  const web = tree({ ...box, ownText: 'a', anonymousLines: [1] });
  expect(compareTrees({ nodes: [box, run] }, web).paint.map((p) => [p.path, p.prop])).toEqual([
    ['0/#0', 'drawn lines'],
  ]);
  expect(compareTrees({ nodes: [box, { ...run, drawnLines: 1 }] }, web).ok).toBe(true);
});
test('drawn lines are not compared where the core has no line or no count', () => {
  const small = { ...sample, rect: [0, 0, 1, 1], lines: 0 };
  expect(compareTrees(tree({ ...small, drawnLines: 1 }), tree(small)).ok).toBe(true);
  const none = { ...sample, text: '', lines: null };
  expect(compareTrees(tree({ ...none, drawnLines: 1 }), tree(none)).ok).toBe(true);
});
test('a text whose host reports no drawn lines says so, and the cell keeps its verdict', () => {
  const missing = (nodes: object[], platform: string) =>
    compareTrees({ nodes }, { nodes }, { platform }).linesNotCompared;
  for (const platform of ['ios', 'android', 'mac', 'windows']) {
    const tr = compareTrees(tree(sample), tree(sample), { platform });
    expect(tr.linesNotCompared).toEqual(['0']);
    expect(cellOutcome(tr)).toEqual({ passed: true, failed: false, notCompared: false });
    expect(missing([{ ...sample, drawnLines: 1 }], platform)).toEqual([]);
    expect(missing([{ ...sample, text: '', lines: null }], platform)).toEqual([]);
    expect(missing([{ ...sample, rect: [0, 0, 1, 1], lines: 0 }], platform)).toEqual([]);
  }
  // No host drew the headless tree.
  expect(compareTrees(tree(sample), tree(sample)).linesNotCompared).toEqual([]);
});
test('the lines of an inline box are those of the paragraph around it', () => {
  const paragraph = { ...sample, tag: 'bake-text', role: 'text', text: '', lines: 2 };
  const child = { ...sample, path: '0/0', tag: 'bake-text', role: 'text' };
  const web = { nodes: [paragraph, child].map((n) => ({ ...n, tag: 'span', ownText: 'a' })) };
  const missing = (platform: string, p: object) =>
    compareTrees({ nodes: [{ ...paragraph, ...p }, child] }, web, { platform }).linesNotCompared;
  // Desktop says that it draws the core's lines, Android reports the paragraph's own, iOS reports none.
  for (const platform of ['windows', 'mac']) {
    expect(missing(platform, { coreLines: true })).toEqual([]);
    expect(missing(platform, { lines: null, coreLines: true })).toEqual([]);
    expect(missing(platform, {})).toEqual(['0', '0/0']);
  }
  expect(missing('android', { drawnLines: 2 })).toEqual([]);
  expect(missing('android', {})).toEqual(['0', '0/0']);
  expect(missing('ios', {})).toEqual(['0', '0/0']);
  // The paragraph has no text of its own, so its drawn lines were compared with nothing.
  expect(missing('android', { lines: null, drawnLines: 2 })).toEqual(['0/0']);
});
test('each text of a box with several is compared with the count of the core for that text', () => {
  const judge = (drawnTexts: unknown) => {
    const result = compareTrees(tree({ ...sample, drawnTexts }), tree(sample), { platform: 'windows' });
    return [result.linesNotCompared, result.paint.map((p) => [p.prop, p.native, p.web])];
  };
  expect(judge([[1, 1], [2, 2]])).toEqual([[], []]); // prettier-ignore
  expect(judge([[1, 1], [2, 1]])).toEqual([[], [['drawn lines', '1 + 2 drawn', '1 + 1 laid out by the core']]]); // prettier-ignore
  // A text without one of its counts leaves the box not compared. It hides no difference beside it.
  expect(judge([[1, 1], [null, 1]])).toEqual([['0'], []]); // prettier-ignore
  expect(judge([[1, 1], [1, null]])).toEqual([['0'], []]); // prettier-ignore
  expect(judge([[2, 1], [null, 1]])[1]).toHaveLength(1); // prettier-ignore
  for (const wrong of [[], [[1]], [[1, -1]], [['1', 1]], 1]) expect(() => judge(wrong)).toThrow(/native 0\.drawnTexts/);
});
test.each([-1, 1.5, NaN, null, '2'])('%s drawn lines is a measurement error', (drawnLines) => {
  expect(() => compareTrees(tree({ ...sample, drawnLines }), tree(sample))).toThrow(/native 0\.drawnLines/);
});
test('a text the host left out is right only where Chromium does not show it either', () => {
  const window = { viewport: [100, 100], scroll: [0, 50] };
  const judge = (notDrawn: string, web: object, native: object = {}) => {
    const w = { nodes: [{ ...sample, rect: [0, 60, 10, 10], clipRect: null, ...web }], ...window };
    const tr = compareTrees(tree({ ...sample, rect: [0, 60, 10, 10], notDrawn, ...native }), w, {
      platform: 'windows',
    });
    return { ...tr.textCoverage, failed: tr.paint.map((p) => p.prop), lines: tr.linesNotCompared };
  };
  const right = { failed: [], lines: [], clipped: [], outside: [], outsidePicture: [], hidden: [] };
  expect(judge('clipped', { clipRect: [0, 0, 100, 60] })).toEqual({ ...right, clipped: ['0'], hidden: ['0'] });
  expect(judge('transparent', { unseen: true })).toEqual({ ...right, clipped: ['0'], hidden: ['0'] });
  // Below the captured window: no proof that it is right, and no failure.
  const below = { rect: [0, 150, 10, 10] };
  expect(judge('outside', below, below)).toEqual({ ...right, outside: ['0'], outsidePicture: ['0'] });
  // Chromium shows it, whatever reason the host gives.
  for (const why of ['clipped', 'transparent', 'outside', 'no box'])
    expect(judge(why, { clipRect: [0, 0, 100, 61] })).toEqual({ ...right, failed: ['text not drawn'] });
  // The core's lines are still compared with Chromium's.
  expect(judge('clipped', { clipRect: [0, 0, 100, 60], lines: 2 }).failed).toEqual(['line count']);
});
test('texts beside or below the captured window are counted, drawn or not', () => {
  const at = (path: string, rect: number[], more = {}) => ({ ...sample, path, rect, drawnLines: 1, ...more });
  const nodes = [
    at('0', [0, 90, 10, 20]),
    at('1', [0, 100, 10, 10]),
    at('2', [100, 0, 10, 10]),
    at('3', [0, 100, 10, 10], { clipRect: [0, 0, 100, 100] }),
    at('4', [0, 100, 10, 10], { text: '', lines: null }),
  ];
  const { textCoverage } = compareTrees({ nodes }, { nodes, viewport: [100, 100] }, { platform: 'windows' });
  expect(textCoverage.outsidePicture).toEqual(['1', '2']);
  expect(textCoverage.hidden).toEqual(['3']);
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

test('a text whose weight the host does not report is named, and the cell keeps its verdict', () => {
  const text = (path: string, more = {}) => ({ ...sample, path, ...more });
  const weights = (native: object[], web: object[], platform = 'windows') => {
    const tr = compareTrees({ nodes: native }, { nodes: web }, { platform });
    return [tr.weightsNotCompared, tr.ok];
  };
  const paragraph = text('0', { role: 'text' });
  expect(weights([paragraph], [paragraph])).toEqual([[], true]);
  // An inline child that native folds into its paragraph has no weight of its own there.
  expect(weights([paragraph], [paragraph, text('0/0')])).toEqual([['0/0'], true]);
  expect(weights([paragraph], [paragraph, text('0/0', { unseen: true })])).toEqual([[], true]);
  expect(weights([paragraph], [paragraph, text('0/0', { rect: [0, 0, 0, 0], lines: 0 })])).toEqual([[], true]);
  // The desktop hosts draw the header, so its title counts. iOS and Android show the platform's bar.
  const header = { ...sample, tag: 'bake-header', role: 'header', text: '', lines: null };
  const web = [{ ...header, tag: 'header' }, text('0/0')];
  expect(weights([header], web, 'windows')).toEqual([['0/0'], false]);
  expect(weights([header], web, 'mac')).toEqual([['0/0'], false]);
  expect(weights([header], web, 'ios')).toEqual([[], true]);
  expect(weights([header], web, 'android')).toEqual([[], true]);
});

test('a replay names the nodes with 0 lines and the fields whose pixels are masked, and counts lines not compared', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity-recheck-'));
  try {
    const save = (key: string, value: unknown) => writeFileSync(join(dir, key + '.json'), JSON.stringify(value));
    const hidden = { ...sample, lines: 0, rect: [0, 0, 1, 1] };
    const field = { ...sample, path: '1', tag: 'textarea', text: '', field: { shows: 'value', text: 'a' } };
    save('report', { structure: { ok: true }, variant: 'old' });
    save('native', { platform: 'windows', tree: { nodes: [hidden, { ...field, role: 'input' }] } });
    save('chromium', { nodes: [{ ...hidden, sel: 'span.sr-only' }, field] });
    const { errors, failed, notCompared, linesNotCompared, zeroLines, maskedFields } = recheck([dir], () => {});
    expect({ errors, failed, notCompared }).toEqual({ errors: 0, failed: 0, notCompared: 0 });
    // The field has a line, but this host did not say how many it drew.
    expect(linesNotCompared).toEqual({ windows: 1 });
    expect(zeroLines).toEqual([dir + ' native 0 1 x 1', dir + ' web span.sr-only 1 x 1']);
    expect(maskedFields).toEqual([dir + ' 1 textarea']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a replay gives per cell the boxes off by more than half a pixel and by less', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity-recheck-'));
  try {
    const save = (key: string, value: unknown) => writeFileSync(join(dir, key + '.json'), JSON.stringify(value));
    const at = (path: string, x: number) => ({ ...sample, path, rect: [x, 0, 10, 10] });
    save('report', { structure: { ok: false }, geometry: {}, variant: 'old' });
    save('native', { platform: 'windows', tree: { nodes: [at('0', 0), at('1', 0.02), at('2', 3)] } });
    save('chromium', { nodes: [at('0', 0), at('1', 0), at('2', 0)] });
    expect(recheck([dir], () => {})).toMatchObject({ failed: 1, boxes: { [dir]: { over: 1, under: 1 } } });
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
