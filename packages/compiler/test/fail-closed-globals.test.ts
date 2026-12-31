import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import {
  computedStyleIssues,
  dialogWarnings,
  usesCustomProperties,
  usesVisibility,
} from '../src/fail-closed/globals-rules.ts';
import { globalAllowed, globalIssues, globalUsage, usesElementApi, usesViewRef } from '../src/fail-closed/globals.ts';
import { nativeGlobalsDts } from '../src/fail-closed/native-globals-dts.ts';
import { importLine, moduleIssue, SUPPORT, svgCssIssues, SYSTEM_MODULES } from '../src/fail-closed/support.ts';

describe('fail-closed/globals and support', () => {
  test('detects global usage, element/view/page/visibility/custom-property APIs', () => {
    assert.equal(globalAllowed('fetch'), true);
    assert.equal(globalAllowed('Float16Array'), true);
    assert.equal(globalAllowed('Event'), true);
    assert.equal(globalAllowed('CustomEvent'), true);
    assert.equal(globalAllowed('EventTarget'), true);
    assert.equal(globalAllowed('structuredClone'), true);
    assert.equal(globalAllowed('requestIdleCallback'), true);
    assert.equal(globalAllowed('cancelIdleCallback'), true);
    assert.equal(globalAllowed('Performance'), true);
    assert.equal(globalAllowed('PerformanceObserver'), true);
    assert.equal(globalAllowed('window'), false);
    assert.equal(usesViewRef(parseAst('ref.current.setTransform(t)')), true);
    assert.equal(usesViewRef(parseAst('ref.current.focus()')), false);
    assert.equal(usesElementApi(parseAst('ref.current.getBoundingClientRect()')), true);
    assert.equal(usesElementApi(parseAst('getComputedStyle(el)')), true);
    assert.equal(usesVisibility(parseAst('__bakeDocument.visibilityState')), true);
    assert.equal(usesCustomProperties(parseAst('getComputedStyle(el).getPropertyValue("--bg")')), true);
    assert.equal(usesCustomProperties(parseAst('getComputedStyle(el).color')), false);

    const usage = globalUsage([parseAst('crypto.randomUUID(); alert("hi");')]);
    assert.equal(usage.bundles.has('webCrypto'), true);
    assert.equal(usage.bundles.has('dialogs'), true);
    assert.equal(usage.bundles.has('matchMedia'), false);
    for (const code of ["matchMedia('print').matches", "globalThis.matchMedia?.('print')"]) {
      assert.equal(globalUsage([parseAst(code)]).bundles.has('matchMedia'), true, code);
      assert.deepEqual(globalIssues(parseAst(code)), []);
    }
  });

  test('reports unsupported globals, console, crypto, events, computedStyle, and dialog issues/warnings', () => {
    const ast = parseAst(`
      window.open();
      console.timeStamp('x');
      crypto.subtle.digest();
      visualViewport.addEventListener('click', fn);
      globalThis.__bakeDocument.addEventListener('keydown', fn);
      getComputedStyle(el).boxShadow;
      if (confirm('ok?')) {}
      alert('hi').then(() => {});
    `);
    const ids = new Set(globalIssues(ast, 'react').map((i) => i.id));
    assert.ok(ids.has('global-window'));
    assert.ok(ids.has('global-console'));
    assert.ok(ids.has('global-crypto-subtle'));
    assert.ok(ids.has('global-visualViewport'));
    assert.ok(ids.has('document-event'));
    assert.ok(ids.has('element-computed-style'));
    assert.ok(ids.has('global-confirm-sync'));
    assert.ok(ids.has('global-dialog-then'));

    const warns = dialogWarnings(parseAst('function f() { alert("a"); doNext(); }'));
    assert.equal(warns.length, 1);
    assert.equal(warns[0].id, 'global-alert-unawaited');
    assert.deepEqual(dialogWarnings(parseAst('function f() { alert("a"); }')), []);
  });

  test('tracks getComputedStyle variables lexically so unrelated `style` bindings are not flagged', () => {
    const code = `
      function readInsets(node) {
        const style = getComputedStyle(node);
        return style.getPropertyValue('--inset-top');
      }
      function renderBox(style) {
        return style.flexDirection + style.alignItems;
      }
      function other() {
        const style = { display: 'flex', flexDirection: 'row' };
        return style.flexDirection;
      }
    `;
    assert.deepEqual(computedStyleIssues(parseAst(code), new Set()), []);

    const bad = `
      function readBad(node) {
        const style = getComputedStyle(node);
        return style.float;
      }
    `;
    const issues = computedStyleIssues(parseAst(bad), new Set());
    assert.equal(issues.length, 1);
    assert.equal(issues[0].id, 'element-computed-style');

    // var hoisting across blocks, switch cases, and exported const bindings
    const hoistedAndExported = `
      function readHoisted(node, cond) {
        if (cond) var style = getComputedStyle(node);
        return style.float;
      }
      function readSwitch(node, k) {
        switch (k) {
          case 1:
            const cs = getComputedStyle(node);
            return cs.float;
        }
      }
      export const exportedStyle = getComputedStyle(el);
      exportedStyle.float;
    `;
    const extraIssues = computedStyleIssues(parseAst(hoistedAndExported), new Set());
    assert.equal(extraIssues.length, 2);
  });

  test('generates native-globals.d.ts and checks system module / svg CSS helpers', () => {
    const dts = nativeGlobalsDts();
    assert.match(dts, /declare function fetch/);
    assert.match(dts, /interface Console/);
    assert.match(dts, /interface EventTarget/);
    assert.match(dts, /declare function structuredClone/);
    assert.match(dts, /declare function requestIdleCallback/);
    assert.match(dts, /interface PerformanceObserver/);
    assert.match(dts, /formData\(\): Promise<FormData>/);
    assert.match(dts, /readonly DATA_CLONE_ERR: 25/);
    assert.match(dts, /setPointerCapture\(pointerId: number\): void/);
    assert.match(dts, /interface Element/);
    assert.doesNotMatch(dts, /interface HTML\w*Element/);
    assert.equal(importLine('import a from "x";\nimport b from "foo/bar";', 'foo/bar'), 2);
    assert.equal(importLine('const x = 1;', 'missing'), 1);

    const firstMod = Object.keys(SYSTEM_MODULES)[0];
    if (firstMod) {
      assert.equal(moduleIssue(firstMod, 'nonexistent-target')?.id, SYSTEM_MODULES[firstMod].id);
    }
    const unsupportedSvgProp = SUPPORT.svg.unsupportedCss[0];
    assert.equal(svgCssIssues(`${unsupportedSvgProp}: 10px`, 'rect')[0]?.id, 'svg-css');
    assert.deepEqual(svgCssIssues(`${unsupportedSvgProp}: none`, 'rect'), []);
  });
});

test('native computed style diagnostics follow global members and their static aliases', () => {
  for (const renderer of ['react', 'octane']) {
    const diagnostics = (source: string) =>
      globalIssues(parseAst(source), renderer)
        .map((finding) => finding.id)
        .filter((id) => id.startsWith('element-computed-style'));
    for (const [setup, read] of [
      ['', 'getComputedStyle'],
      ['', 'globalThis.getComputedStyle'],
      ['', 'globalThis["getComputedStyle"]'],
      ['const g = globalThis;', 'g.getComputedStyle'],
      ['const read = globalThis.getComputedStyle;', 'read'],
    ]) {
      const call = setup + read;
      assert.deepEqual(diagnostics(call + '(el).boxShadow'), ['element-computed-style'], call);
      assert.deepEqual(diagnostics(call + '(el, "::before").opacity'), ['element-computed-style-pseudo'], call);
      assert.deepEqual(diagnostics(call + '(el).opacity'), []);
      assert.deepEqual(diagnostics(call + '(el).getPropertyValue("--accent")'), []);
    }
    assert.deepEqual(diagnostics('function local(globalThis) {return globalThis.getComputedStyle(el).color}'), []);
    assert.deepEqual(diagnostics('other[getComputedStyle](el).color'), []);
  }
  assert.equal(usesCustomProperties(parseAst('globalThis.getComputedStyle(el).getPropertyValue("--accent")')), true);
});
