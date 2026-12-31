// pnpm exec vitest run packages/cli/test/dev-web-shown.test.ts
//
// When the page of `bake dev` tells the server that a build is on the screen. The page's timers and frames run by
// hand here, so a message of the server can come between any two of them. In a browser: dev.test.ts.
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { test } from 'vitest';
import { createWebDevClientSource } from '../src/dev-web-client.ts';

function openPage() {
  const hot = new Map<string, (data: unknown) => void>();
  const timers = new Map<number, () => void>();
  let frames: (() => void)[] = [];
  let lastTimer = 0;
  const root = { textContent: 'v1' };
  const reports: { build: number; text: string; hmr: boolean }[] = [];
  const context: Record<string, unknown> = createContext({
    __bakeBuild: 1,
    __bakeRenderApp() {},
    document: { readyState: 'complete', getElementById: () => root, querySelector: () => null, addEventListener() {} },
    HTMLElement: class {},
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: (fn: () => void) => frames.push(fn),
    setTimeout: (fn: () => void) => (timers.set(++lastTimer, fn), lastTimer),
    clearTimeout: (id: number) => timers.delete(id),
    fetch: (_url: string, { body }: { body: string }) => {
      const { build, text, hmr } = JSON.parse(body);
      reports.push({ build, text, hmr });
    },
    __hot: { on: (event: string, fn: (data: unknown) => void) => hot.set(event, fn), send() {} },
  });
  context.window = context;
  const source = createWebDevClientSource({ react: false, reactRefreshUrl: '/@react-refresh' });
  runInContext(source.replaceAll('import.meta.hot', '__hot'), context);
  const frame = () => {
    const due = frames;
    frames = [];
    for (const fn of due) fn();
  };
  const runTimers = () => {
    const due = [...timers.values()];
    timers.clear();
    for (const fn of due) fn();
  };
  return {
    reports,
    frame,
    runTimers,
    draw: (text: string) => void (root.textContent = text),
    begins: (build: number) => hot.get('bake:build')!({ build }),
    released: (build: number, updates: number) => hot.get('bake:released')!({ build, updates, reload: false }),
    updated: () => hot.get('vite:afterUpdate')!({ type: 'update', updates: [] }),
    /** Every timer and frame that is still to come. */
    settles() {
      for (let i = 0; i < 4; i++) {
        runTimers();
        frame();
      }
    },
  };
}

test('a page load and an update are reported once each, with the text on the screen', () => {
  const page = openPage();
  page.settles();
  page.begins(2);
  page.released(2, 1);
  page.settles();
  assert.deepEqual(page.reports, [{ build: 1, text: 'v1', hmr: false }], 'the update has not run yet');
  page.updated();
  page.draw('v2');
  page.settles();
  assert.deepEqual(page.reports.slice(1), [{ build: 2, text: 'v2', hmr: true }]);
});

// 0: before the timer of the first round; 1: before its first frame; 2: before its second one.
for (const steps of [0, 1, 2])
  test(`a save that changed nothing does not report the next one early (${steps} of its steps ran)`, () => {
    const page = openPage();
    page.settles();
    page.reports.length = 0;
    page.begins(2);
    page.released(2, 0);
    if (steps > 0) page.runTimers();
    if (steps > 1) page.frame();
    // The next save arrives, and its new text is drawn late.
    page.begins(3);
    page.released(3, 1);
    page.settles();
    assert.deepEqual(page.reports, [], 'the new text is not on the screen');
    page.updated();
    page.draw('v3');
    page.settles();
    assert.deepEqual(page.reports, [{ build: 3, text: 'v3', hmr: true }]);
  });

test('a page load that is still drawing does not report the save that came meanwhile', () => {
  const page = openPage();
  page.frame();
  page.begins(2);
  page.released(2, 1);
  page.settles();
  assert.deepEqual(page.reports, [{ build: 1, text: 'v1', hmr: false }]);
  page.updated();
  page.draw('v2');
  page.settles();
  assert.deepEqual(page.reports.slice(1), [{ build: 2, text: 'v2', hmr: true }]);
});
