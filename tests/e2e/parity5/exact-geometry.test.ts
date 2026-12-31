import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { exactGeometry } from './exact-geometry.ts';
import {
  captureFailures,
  frameworkFindings,
  frameworkStamp,
  inputFailures,
  requireSameSources,
  sourceStamp,
  stampFramework,
  stampInputs,
} from './inputs.ts';

const box = { path: '0/1', rect: [1, 2, 30, 40], sel: '#title' };
const roles = new Set(['control']);

test('raw bounds retain every fractional difference, including carried positions', () => {
  const child = { ...box, path: '0/1/0' };
  const web = [box, child];
  assert.equal(exactGeometry(web, web, roles).ok, true);
  const diff = exactGeometry(
    web.map((n) => ({ ...n, rect: [1.001, 2, 30, 40] })),
    web,
    roles,
  );
  assert.equal(diff.ok, false);
  assert.deepEqual(
    diff.differences,
    web.map(({ path, sel }) => ({ path, sel, field: 'rect.x', native: 1.001, web: 1 })),
  );
});

test('clip, transform and nonidentity ancestor flags are independent of bounds', () => {
  const web = { ...box, clipRect: [0, 0, 10, 10], transform: [1, 0, 0, 1, 0, 0] };
  assert.equal(exactGeometry([box], [web], roles).ok, true);
  const native = { ...web, transformed: true, clipRect: null, transform: [1, 0, 0, 1, 1, 0] };
  assert.deepEqual(
    exactGeometry([native], [web], roles).differences.map((d) => d.field),
    ['clipRect', 'transform[4]', 'transformed'],
  );
});

test('malformed or empty geometry cannot pass', () => {
  for (const rect of [[], [0, NaN, 0, 0]]) {
    const bad = { ...box, rect };
    assert.equal(exactGeometry([bad], [bad], roles).ok, false);
  }
  assert.equal(exactGeometry([], [], roles).ok, false);
});

test('viewport, DPR and source must all agree', () => {
  const web = { viewport: [390, 844], scale: 2 };
  assert.deepEqual(inputFailures(web, web, 'same', 'same'), []);
  assert.equal(inputFailures({ viewport: [391, 843], scale: 2.01 }, web, 'old', 'new').length, 4);
});

test.each(['fonts/Geist.ttf', 'src/parity5-imports/react/src/norrow.css'])(
  'rebuilding one target after changing %s exposes stale output',
  (file) => {
    const root = mkdtempSync(join(tmpdir(), 'parity-inputs-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    for (const dir of ['dist/web', 'dist/mac', dirname(file)]) mkdirSync(join(root, dir), { recursive: true });
    const input = join(root, file);
    writeFileSync(input, 'original');
    stampInputs(root, 'web');
    stampInputs(root, 'mac');
    const stamp = (target: string) => sourceStamp(join(root, 'dist', target));
    assert.equal(stamp('web'), stamp('mac'));
    writeFileSync(input, 'changed');
    stampInputs(root, 'mac');
    assert.notEqual(stamp('web'), stamp('mac'));
  },
);

test('a fractional native side is compared with the whole px Chromium was asked for', () => {
  const of = (native: number[], web: number[], dpr = [3, 3]) =>
    inputFailures({ viewport: native, scale: dpr[0] }, { viewport: web, scale: dpr[1] }, 'same', 'same');
  assert.deepEqual(of([402, 696.333], [402, 696]), []);
  assert.deepEqual(of([402, 686.667], [402, 687]), []);
  assert.deepEqual(of([402.5, 687], [403, 687]), []);
  // Planted faults: a whole px off, the wrong neighbour, and a page that was not asked for in whole px.
  assert.deepEqual(of([402, 696.333], [402, 697]), ['height differs (native 696.333, Chromium 697)']);
  assert.deepEqual(of([402, 696], [402, 697]), ['height differs (native 696, Chromium 697)']);
  assert.deepEqual(of([402, 696], [403, 696]), ['width differs (native 402, Chromium 403)']);
  assert.equal(of([402, 696.333], [402, 696.333]).length, 1);
  // The scale is never rounded, and a side must be a finite number above 0.
  assert.equal(of([402, 696], [402, 696], [2.625, 3]).length, 1);
  for (const side of [0, -1, 0.4, NaN, Infinity]) assert.equal(of([402, side], [402, Math.round(side)]).length, 1);
});

test('a page and a native build from other packages are named, and a build without a stamp is unknown', () => {
  const root = mkdtempSync(join(tmpdir(), 'parity-framework-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const target of ['web', 'mac']) mkdirSync(join(root, 'dist', target), { recursive: true });
  const find = (saved = false) =>
    frameworkFindings(frameworkStamp(join(root, 'dist/mac')), frameworkStamp(join(root, 'dist/web')), saved);
  const none = 'framework sources unknown: no stamp in the native build and the Chromium page';
  assert.deepEqual(find(), { failures: [none], notes: [] });
  assert.deepEqual(find(true), { failures: [], notes: [none] });
  stampFramework(root, 'web', 'one');
  const native = 'framework sources unknown: no stamp in the native build';
  assert.deepEqual(find(true), { failures: [], notes: [native] });
  stampFramework(root, 'mac', 'one');
  assert.deepEqual(find(), { failures: [], notes: [] });
  stampFramework(root, 'mac', 'two');
  const differ = 'framework sources differ (native two, Chromium one): packages, registry or lockfile';
  for (const saved of [false, true]) assert.deepEqual(find(saved), { failures: [differ], notes: [] });
});

test('a script stops on a page and a native build from other sources', () => {
  const root = mkdtempSync(join(tmpdir(), 'parity-same-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['src', 'dist/web', 'dist/mac']) mkdirSync(join(root, dir), { recursive: true });
  const stamp = (target: string, app: string, framework?: string) => {
    writeFileSync(join(root, 'src/App.tsrx'), app);
    stampInputs(root, target);
    if (framework) stampFramework(root, target, framework);
  };
  const check = () => requireSameSources(join(root, 'dist/mac'), join(root, 'dist/web'));
  stamp('web', 'app', 'one');
  stamp('mac', 'app');
  assert.throws(check, /no stamp in the native build/);
  stamp('mac', 'app', 'two');
  assert.throws(check, /framework sources differ/);
  stamp('mac', 'other app', 'one');
  assert.throws(check, /own files differ/);
  stamp('mac', 'app', 'one');
  check();
});

test('a box off by more than half a pixel is counted apart from one off by less, and both still fail', () => {
  const at = (path: string, rect: number[], more = {}) => ({ path, sel: '#' + path, rect, ...more });
  const web = [at('0', [0, 0, 10, 10]), at('1', [0, 0, 10, 10]), at('2', [0, 0, 10, 10]), at('3', [0, 0, 10, 10])];
  const result = exactGeometry(
    [at('0', [0, 0, 10, 10]), at('1', [0.5, 0.01, 10, 10]), at('2', [0.01, 0, 10.501, 10]), at('3', [0.02, 0, 10, 10])],
    web,
    roles,
  );
  assert.equal(result.ok, false);
  assert.deepEqual(result.boxes, { over: ['2'], under: ['1', '3'] });
});

test('a difference that is no distance in px counts as more than half a pixel', () => {
  const identity = [1, 0, 0, 1, 0, 0];
  const web = { ...box, clipRect: [0, 0, 10, 10], transform: identity };
  const boxes = (native: object) => exactGeometry([{ ...web, ...native }], [web], roles).boxes;
  assert.deepEqual(boxes({}), { over: [], under: [] });
  for (const native of [
    { clipRect: null },
    { rect: [1, NaN, 30, 40] },
    { transformed: true },
    { transform: [1.01, 0, 0, 1, 0, 0] },
  ])
    assert.deepEqual(boxes(native), { over: ['0/1'], under: [] });
});

test('a capture that is not the asked window is named', () => {
  const asked = [390, 844] as const;
  const full = { name: 'hydrated', size: [780, 1688] };
  assert.deepEqual(captureFailures(asked, 2, [full]), []);
  assert.deepEqual(captureFailures(asked, 2, [full, { name: 'snapshot', size: [780, 1600] }]), [
    'snapshot capture 780×1600 px, the cell asked for 780×1688 px (window clamped?)',
  ]);
});
