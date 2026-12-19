import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { describe, test } from 'vitest';
import { createMockHost } from './signal/mock-host.js';

const here = dirname(fileURLToPath(import.meta.url));
const hmrRuntimeCode = readFileSync(join(here, 'hmr-runtime.js'), 'utf8');
const devOverlayCode = readFileSync(join(here, 'dev-overlay.js'), 'utf8');
const devBridgeCode = readFileSync(join(here, 'dev-bridge.js'), 'utf8');

function walkNodes(node: any, out: any[] = []): any[] {
  out.push(node);
  for (const child of node.children ?? []) walkNodes(child, out);
  return out;
}

function createDevVm() {
  const bn = createMockHost({ platform: 'windows' });
  const consoleLines: string[] = [];
  const devEvents: any[] = [];
  const log = (...args: unknown[]) => {
    const text = args.map(String).join(' ');
    if (text.startsWith('\u0001bake:dev ')) {
      devEvents.push(JSON.parse(text.slice('\u0001bake:dev '.length)));
    } else {
      consoleLines.push(text);
    }
  };
  let appDispatchCalls = 0;
  const ctx: any = createContext({
    __bn: bn,
    __bnDispatch: () => {
      appDispatchCalls++;
      return 0;
    },
    console: { log, info: log, warn: log, error: log, debug: log },
    setTimeout,
    clearTimeout,
    Promise,
  });
  ctx.globalThis = ctx;
  runInContext(hmrRuntimeCode, ctx, { filename: 'hmr-runtime.js' });
  runInContext(devOverlayCode, ctx, { filename: 'dev-overlay.js' });
  runInContext(devBridgeCode, ctx, { filename: 'dev-bridge.js' });
  return {
    ctx,
    bn,
    consoleLines,
    devEvents,
    getAppDispatchCalls: () => appDispatchCalls,
  };
}

describe('dev-overlay.js + hmr-runtime.js', () => {
  test('renders native Signal Engine error modal with code frame, stack trace, Dismiss, and Reload', () => {
    const { ctx, bn, devEvents, getAppDispatchCalls } = createDevVm();
    ctx.__bakeDevOverlay.show({
      kind: 'hmr',
      title: 'ReferenceError: foo is not defined',
      message: 'foo is not defined',
      target: 'windows',
      build: 4,
      codeFrame: {
        file: 'src/App.tsx',
        line: 12,
        column: 9,
        lines: [
          {
            line: 11,
            text: 'export function App() {',
            highlight: false,
            tokens: [
              { t: 'kw', v: 'export' },
              { t: 'pl', v: ' ' },
              { t: 'kw', v: 'function' },
              { t: 'pl', v: ' ' },
              { t: 'ty', v: 'App' },
              { t: 'punc', v: '() {' },
            ],
          },
          {
            line: 12,
            text: '  return foo();',
            highlight: true,
            tokens: [
              { t: 'pl', v: '  ' },
              { t: 'kw', v: 'return' },
              { t: 'pl', v: ' ' },
              { t: 'fn', v: 'foo' },
              { t: 'punc', v: '();' },
            ],
          },
          { line: 13, text: '}', highlight: false, tokens: [{ t: 'punc', v: '}' }] },
        ],
      },
      agentPrompt: 'Fix this BakeNative HMR error: ReferenceError: foo is not defined',
      frames: [{ functionName: 'App', file: 'src/App.tsx', line: 12, column: 9, isApp: true, symbolicated: true }],
    });

    assert.equal(ctx.__bakeDevOverlay.isOpen(), true);
    assert.equal(bn._stats.showModalCalls, 1);
    const all = walkNodes(bn._root);
    // The modal is a style scope of its own sheet, so the app's CSS cannot reach it.
    const dialog = all.find((n) => n.className === 'bake-err-dialog');
    assert.equal(dialog?.attrs.get('data-bake-style-scope'), '__bake_dev_overlay__');
    // Regression: bake-core skips CSS selector matching on `data-bake-text` nodes (`is_text_run()`),
    // so every styled text block must put its class on a wrapper element instead of the text leaf.
    assert.ok(all.some((n) => n.attrs.get('data-bake-text') === '1'));
    const styledTextLeaves = all.filter((n) => n.attrs.get('data-bake-text') === '1' && n.className !== '');
    assert.equal(styledTextLeaves.length, 0);
    assert.match(devOverlayCode, /max-width:\s*none;\s*max-height:\s*none;/);
    assert.match(devOverlayCode, /env\(safe-area-inset-top/);
    const allText = all.map((n) => n.text).join('\n');
    assert.match(allText, /Hot update error/);
    assert.match(allText, /ReferenceError: foo is not defined/);
    assert.match(allText, /src\/App\.tsx:12:9/);
    assert.match(allText, /return/);
    assert.match(allText, /foo/);
    // Syntax token spans carry bake-tok-* classes on wrapper <span> nodes, never on data-bake-text leaves
    assert.ok(all.some((n) => n.className === 'bake-tok-kw'));
    assert.ok(all.some((n) => n.className === 'bake-tok-fn'));

    // Click Copy error -> emits copyForAgent with full agentPrompt and updates label
    const copyAiText = all.find((n) => n.text === 'Copy error');
    assert.ok(copyAiText?.parent);
    ctx.__bnDispatch(copyAiText.parent._key, 'click', 0, '{}');
    assert.ok(devEvents.some((e) => e.type === 'copyForAgent' && /ReferenceError: foo is not defined/.test(e.text)));
    assert.equal(copyAiText.text, 'Copied');

    // Click Reload button (button wraps a child Text node) -> emits reloadRequest without falling through to app dispatch
    const reloadText = all.find((n) => n.text === 'Reload');
    assert.ok(reloadText?.parent);
    const reloadBtn = reloadText.parent;
    assert.equal(reloadBtn.text, '');
    ctx.__bnDispatch(reloadBtn._key, 'click', 0, '{}');
    assert.equal(getAppDispatchCalls(), 0);
    assert.ok(devEvents.some((e) => e.type === 'reloadRequest'));

    // Click Dismiss button -> hides modal and removes dialog node
    const dismissText = all.find((n) => n.text === 'Dismiss');
    assert.ok(dismissText?.parent);
    const dismissBtn = dismissText.parent;
    ctx.__bnDispatch(dismissBtn._key, 'click', 0, '{}');
    assert.equal(ctx.__bakeDevOverlay.isOpen(), false);
    assert.equal(bn._stats.hideOverlayCalls, 1);

    // Pre-mount & replaced __bnDispatch resilience: overwrite __bnDispatch, re-show, and click Dismiss
    ctx.__bnDispatch = () => 99;
    ctx.__bakeDevOverlay.show({ kind: 'build', title: 'err2', message: 'err2', frames: [], codeFrame: null });
    const dismiss2 = walkNodes(bn._root).find((n) => n.text === 'Dismiss')!.parent;
    assert.equal(ctx.__bnDispatch(dismiss2._key, 'click', 0, '{}'), 1);
    assert.equal(ctx.__bakeDevOverlay.isOpen(), false);
  });

  test('__bakeReportError shows fallback modal and emits structured dev error event for symbolication', () => {
    const { ctx, devEvents } = createDevVm();
    ctx.__bakeReportError({
      kind: 'unhandledRejection',
      name: 'TypeError',
      message: 'Cannot read property x of null',
      stack: 'TypeError: Cannot read property x of null\n    at onTap (app.js:42:7)',
    });
    assert.equal(ctx.__bakeDevOverlay.isOpen(), true);
    const errEv = devEvents.find((e) => e.type === 'error');
    assert.ok(errEv);
    assert.equal(errEv.kind, 'unhandledRejection');
    assert.match(errEv.stack, /app\.js:42:7/);
  });

  test('every text in the modal names its font family instead of falling back to the serif default', () => {
    // A family list that is empty or names no installed family falls back to the platform's
    // default font: Times New Roman on Windows (Chromium's standard font). The modal lives in the
    // app's root, so it must not depend on what (if anything) the app sets there.
    const { ctx, bn } = createDevVm();
    ctx.__bakeReportError({ kind: 'render', name: 'Error', message: 'Boom', stack: 'Error: Boom\n    at App (app.js:3:9)' });
    const css: string = bn._stats.stylesheets.find((s: string) => s.includes('.bake-err-dialog'));
    const families = new Map<string, string>();
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const family = /font-family:\s*([^;]+)/.exec(body)?.[1].trim();
      if (!family) continue;
      for (const sel of selectors.split(',')) {
        const cls = /^\.([\w-]+)$/.exec(sel.trim())?.[1];
        if (cls) families.set(cls, family);
      }
    }
    const familyOf = (node: any): string | undefined => {
      for (let n = node; n; n = n.parent)
        for (const cls of String(n.className ?? '').split(/\s+/)) if (families.has(cls)) return families.get(cls);
      return undefined;
    };
    const texts = walkNodes(bn._root).filter((n) => typeof n.text === 'string' && n.text.trim());
    assert.ok(texts.length > 5, 'the modal rendered its texts');
    const generic = /(^|,)\s*(system-ui|sans-serif|monospace|ui-monospace)\s*(,|$)/;
    for (const n of texts) {
      const family = familyOf(n);
      assert.ok(family, `"${n.text}" has no font-family, so Windows draws it in Times New Roman`);
      assert.match(family, generic, `"${n.text}" ends in a generic family: ${family}`);
      assert.doesNotMatch(family, /(^|,)\s*serif\s*(,|$)/, `"${n.text}" asks for serif: ${family}`);
    }
    // Windows resolves system-ui to Segoe UI and monospace to Consolas; name them for clarity.
    assert.match(familyOf(texts.find((n) => n.text === 'Runtime error'))!, /Segoe UI/);
  });

  test('every button in the modal paints its own background and border, not the platform button', () => {
    // The user-agent sheet gives <button> `background-color: buttonface; border: 2px outset buttonborder`
    // (as Chromium does). A modal button whose rule sets neither shows a light-gray bordered box
    // behind its light text on the dark card.
    const { ctx, bn } = createDevVm();
    ctx.__bakeDevOverlay.show({
      kind: 'runtime',
      title: 'Error: Boom',
      message: 'Boom',
      codeFrame: { file: 'src/App.tsx', line: 2, column: 3, lines: [{ line: 2, text: 'boom()', highlight: true, tokens: [{ t: 'pl', v: 'boom()' }] }] },
      frames: [
        { functionName: 'App', file: 'src/App.tsx', line: 2, column: 3, isApp: true },
        { functionName: 'renderWithHooks', file: 'node_modules/react/index.js', line: 9, column: 1, isApp: false },
      ],
    });
    const css: string = bn._stats.stylesheets.find((s: string) => s.includes('.bake-err-dialog'));
    const rules = new Map<string, string>();
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      for (const sel of selectors.split(',')) {
        const cls = /^\.([\w-]+)$/.exec(sel.trim())?.[1];
        if (cls) rules.set(cls, (rules.get(cls) ?? '') + body);
      }
    }
    const buttons = walkNodes(bn._root).filter((n) => n.attrs?.get?.('role') === 'button');
    const labels = buttons.map((b) => walkNodes(b).map((n) => n.text).join('').trim());
    for (const label of ['src/App.tsx:2:3', 'Show 1 internal frame', 'Reload', 'Dismiss']) {
      assert.ok(labels.includes(label), `the modal has a "${label}" button`);
    }
    buttons.forEach((button, i) => {
      const body = String(button.className).split(/\s+/).map((c: string) => rules.get(c) ?? '').join(';');
      assert.match(body, /background(-color)?\s*:/, `"${labels[i]}" (${button.className}) keeps the platform button face`);
      assert.match(body, /(^|[;\s])border(-style)?\s*:/, `"${labels[i]}" (${button.className}) keeps the platform button border`);
    });
  });

  test('claims "App state kept" only while the app is still mounted', () => {
    const { ctx, bn } = createDevVm();
    const chip = () => walkNodes(bn._root).find((n) => /^App (state kept|unmounted)/.test(n.text ?? ''))?.text;
    const symbolicated = { kind: 'runtime', title: 'Error: Boom', message: 'Boom', frames: [], codeFrame: null };

    // An error the app survives (an event handler, a timer, a rejection): the app keeps running.
    ctx.__bakeReportError({ kind: 'unhandledRejection', name: 'TypeError', message: 'x', stack: '' });
    assert.equal(chip(), 'App state kept');
    ctx.__bakeDevOverlay.hide();

    // A render error no boundary caught: React unmounted the root, so Dismiss shows a blank app.
    // The dev server's symbolicated payload (kind "runtime") replaces the fallback and must keep saying so.
    ctx.__bakeReportError({ kind: 'render', name: 'Error', message: 'Boom', stack: '' });
    assert.equal(chip(), 'App unmounted');
    ctx.__bakeDevOverlay.show(symbolicated);
    assert.equal(chip(), 'App unmounted');
    ctx.__bakeDevOverlay.hide();
    ctx.__bakeReportError({ kind: 'unhandledRejection', name: 'TypeError', message: 'later', stack: '' });
    assert.equal(chip(), 'App unmounted', 'still unmounted until an update renders the app again');
    ctx.__bakeDevOverlay.hide();

    // An update applied without a new error rendered the app again (Fast Refresh remounts failed roots).
    runInContext(
      `__bakeHmr.define('src/App.tsx', function(require, module, exports, hot) { hot.accept(); });
       __bakeHmr.require('src/App.tsx');
       __bakeHmr.apply(['src/App.tsx'], ['src/App.tsx'], []);`,
      ctx,
    );
    ctx.__bakeDevOverlay.show(symbolicated);
    assert.equal(chip(), 'App state kept');
  });

  test('hmr-runtime rollback reports HMR error before rollback and auto-hides modal on next good apply', () => {
    const { ctx, devEvents } = createDevVm();
    runInContext(
      `
      __bakeHmr.define('src/App.tsx', function(require, module, exports, hot) {
        hot.accept();
        exports.label = 'v1';
      });
      __bakeHmr.require('src/App.tsx');
      `,
      ctx,
    );

    // Broken patch throws during evaluation
    assert.throws(() => {
      runInContext(
        `
        __bakeHmr.define('src/App.tsx', function(require, module, exports, hot) {
          hot.accept();
          throw new ReferenceError('broken_symbol is not defined');
        });
        __bakeHmr.apply(['src/App.tsx'], ['src/App.tsx'], []);
        `,
        ctx,
        { filename: 'patch.js' },
      );
    }, /broken_symbol is not defined/);

    const hmrEv = devEvents.find((e) => e.type === 'hmrError');
    assert.ok(hmrEv);
    assert.equal(hmrEv.kind, 'hmr');
    assert.equal(hmrEv.name, 'ReferenceError');
    assert.deepEqual(hmrEv.modules, ['src/App.tsx']);
    assert.match(hmrEv.stack, /patch\.js/);

    // Show error modal as CLI would, then apply a fixed patch -> auto-hides modal
    ctx.__bakeDevOverlay.show({ kind: 'hmr', title: 'broken', message: 'broken', frames: [], codeFrame: null });
    assert.equal(ctx.__bakeDevOverlay.isOpen(), true);

    runInContext(
      `
      __bakeHmr.define('src/App.tsx', function(require, module, exports, hot) {
        hot.accept();
        exports.label = 'v2';
      });
      __bakeHmr.apply(['src/App.tsx'], ['src/App.tsx'], []);
      `,
      ctx,
    );
    assert.equal(ctx.__bakeDevOverlay.isOpen(), false);
  });

  test('hmr-runtime preserves error overlay opened inside performReactRefresh render error', () => {
    const { ctx } = createDevVm();
    runInContext(
      `
      __bakeHmr.refresh({
        injectIntoGlobalHook: function () {},
        registerExportsForReactRefresh: function () {},
        validateRefreshBoundaryAndEnqueueUpdate: function () { return undefined; },
        performReactRefresh: function () {
          // Simulate React catching a render error and invoking onUncaughtError -> __bakeReportError
          globalThis.__bakeReportError({
            kind: 'render',
            name: 'Error',
            message: 'Boom during Fast Refresh render!',
            stack: 'Error: Boom during Fast Refresh render!\\n    at App (patch.js:11:15)',
          });
        },
      });
      __bakeHmr.define('src/App.tsx', function(require, module, exports) {
        exports.default = function App() {};
      });
      __bakeHmr.require('src/App.tsx');
      __bakeHmr.define('src/App.tsx', function(require, module, exports) {
        exports.default = function App() { throw new Error('Boom during Fast Refresh render!'); };
      });
      __bakeHmr.apply(['src/App.tsx'], ['src/App.tsx'], []);
      `,
      ctx,
    );
    assert.equal(ctx.__bakeDevOverlay.isOpen(), true);
    assert.match(ctx.__bakeDevOverlay.current()?.message ?? '', /Boom during Fast Refresh render/);
  });

  test('supports multi-diagnostic top tabs, openEditor action, optional Hint, and collapsible internal stack frames', () => {
    const { ctx, bn, devEvents } = createDevVm();
    ctx.__bakeDevOverlay.show({
      kind: 'build',
      category: 'syntax',
      ruleId: 'PARSE_ERROR',
      title: 'Expected </Card>, found </View>',
      message: 'Expected </Card>, found </View>',
      target: 'ios',
      build: 12,
      codeFrame: {
        file: 'src/Checkout.tsx',
        line: 24,
        column: 7,
        lines: [
          {
            line: 23,
            text: '    <Card>',
            highlight: false,
            tokens: [
              { t: 'pl', v: '    ' },
              { t: 'punc', v: '<' },
              { t: 'ty', v: 'Card' },
              { t: 'punc', v: '>' },
            ],
          },
          {
            line: 24,
            text: '    </View>',
            highlight: true,
            tokens: [
              { t: 'pl', v: '    ' },
              { t: 'punc', v: '</' },
              { t: 'ty', v: 'View' },
              { t: 'punc', v: '>' },
            ],
          },
        ],
      },
      items: [
        {
          category: 'syntax',
          ruleId: 'PARSE_ERROR',
          title: 'Expected </Card>, found </View>',
          message: 'Expected </Card>, found </View>',
          file: 'src/Checkout.tsx',
          line: 24,
          column: 7,
          codeFrame: {
            file: 'src/Checkout.tsx',
            line: 24,
            column: 7,
            lines: [
              {
                line: 24,
                text: '    </View>',
                highlight: true,
                tokens: [
                  { t: 'pl', v: '    ' },
                  { t: 'punc', v: '</' },
                  { t: 'ty', v: 'View' },
                  { t: 'punc', v: '>' },
                ],
              },
            ],
          },
        },
        {
          category: 'failClosed',
          ruleId: 'global-document',
          title: 'Browser global document is unavailable on native',
          message: 'Browser global document is unavailable on native',
          hint: 'Use useRef instead of document.querySelector',
          file: 'src/Search.tsx',
          line: 9,
          column: 3,
          codeFrame: {
            file: 'src/Search.tsx',
            line: 9,
            column: 3,
            lines: [{ line: 9, text: '  document.querySelector("#q");', highlight: true }],
          },
        },
      ],
      frames: [],
    });

    let all = walkNodes(bn._root);
    let allText = all.map((n) => n.text).join('\n');
    assert.match(allText, /Syntax error/);
    assert.match(allText, /PARSE_ERROR/);
    assert.match(allText, /Checkout\.tsx:24/);
    assert.match(allText, /Search\.tsx:9/);
    assert.ok(!allText.includes('Hint:'), 'plain syntax error without hint renders no empty Hint block');
    assert.ok(
      all.some((n) => n.className === 'bake-err-caret'),
      'renders exact column caret line',
    );

    // Click source file header -> emits openEditor for Checkout.tsx:24:7
    const fileLabel = all.find((n) => n.text === 'src/Checkout.tsx:24:7');
    assert.ok(fileLabel?.parent?.parent);
    ctx.__bnDispatch(fileLabel.parent.parent._key, 'click', 0, '{}');
    assert.ok(
      devEvents.some(
        (e) => e.type === 'openEditor' && e.file === 'src/Checkout.tsx' && e.line === 24 && e.column === 7,
      ),
    );

    // Switch to the second tab -> renders the fail-closed rule + optional Hint
    const tab2Text = all.find((n) => n.text === 'Search.tsx:9');
    assert.ok(tab2Text?.parent);
    ctx.__bnDispatch(tab2Text.parent._key, 'click', 0, '{}');
    all = walkNodes(bn._root);
    allText = all.map((n) => n.text).join('\n');
    assert.match(allText, /Fail-closed check/);
    assert.match(allText, /global-document/);
    assert.match(allText, /Hint:/);
    assert.match(allText, /Use useRef instead of document\.querySelector/);

    // Runtime error with app + internal frames -> internal frames collapsed by default, toggleable
    ctx.__bakeDevOverlay.show({
      kind: 'runtime',
      category: 'runtime',
      title: 'TypeError: boom',
      message: 'boom',
      target: 'android',
      frames: [
        {
          functionName: 'CheckoutScreen',
          file: 'src/Checkout.tsx',
          line: 10,
          column: 2,
          isApp: true,
          symbolicated: true,
        },
        {
          functionName: 'renderWithHooks',
          file: 'node_modules/react-reconciler/index.js',
          line: 100,
          column: 1,
          isApp: false,
          symbolicated: true,
        },
        {
          functionName: 'flushWork',
          file: 'node_modules/scheduler/index.js',
          line: 42,
          column: 1,
          isApp: false,
          symbolicated: true,
        },
      ],
      codeFrame: null,
    });
    all = walkNodes(bn._root);
    allText = all.map((n) => n.text).join('\n');
    assert.match(allText, /CheckoutScreen/);
    assert.ok(!allText.includes('renderWithHooks'), 'internal frames are collapsed initially');
    const toggleText = all.find((n) => n.text === 'Show 2 internal frames');
    assert.ok(toggleText?.parent);
    ctx.__bnDispatch(toggleText.parent._key, 'click', 0, '{}');
    all = walkNodes(bn._root);
    allText = all.map((n) => n.text).join('\n');
    assert.match(allText, /renderWithHooks/);
    assert.match(allText, /Hide internal frames/);

    // H2 regression: switching to an item with no codeFrame/ruleId must NOT leak Item 0's codeFrame/ruleId
    ctx.__bakeDevOverlay.show({
      kind: 'build',
      category: 'syntax',
      ruleId: 'PARSE_ERROR',
      title: 'Item 0',
      message: 'Item 0',
      target: 'ios',
      codeFrame: {
        file: 'src/A.tsx',
        line: 1,
        column: 1,
        lines: [{ line: 1, text: 'const a = <;', highlight: true }],
      },
      items: [
        {
          category: 'syntax',
          ruleId: 'PARSE_ERROR',
          title: 'Item 0',
          message: 'Item 0',
          file: 'src/A.tsx',
          line: 1,
          column: 1,
          codeFrame: {
            file: 'src/A.tsx',
            line: 1,
            column: 1,
            lines: [{ line: 1, text: 'const a = <;', highlight: true }],
          },
        },
        {
          category: 'build',
          title: 'Bundler failed on B',
          message: 'Bundler failed on B\nDetail line 2',
          file: 'src/B.tsx',
          codeFrame: null,
        },
      ],
      frames: [],
    });
    const tabB = walkNodes(bn._root).find((n) => n.text === 'B.tsx');
    assert.ok(tabB?.parent);
    ctx.__bnDispatch(tabB.parent._key, 'click', 0, '{}');
    all = walkNodes(bn._root);
    allText = all.map((n) => n.text).join('\n');
    assert.ok(!allText.includes('src/A.tsx'), 'Item 0 codeFrame must not leak onto Item 1');
    assert.ok(!allText.includes('PARSE_ERROR'), 'Item 0 ruleId must not leak onto Item 1');
    assert.match(allText, /Detail line 2/, 'multi-line message of Item 1 must remain visible');
  });
});

describe('dev-bridge.js (vendor-neutral CDP bridge)', () => {
  test('installs generic CDP bindings without Rozenite/Fusebox or globalThis.window pollution', () => {
    const { ctx, devEvents } = createDevVm();
    assert.equal(ctx.window, undefined);
    assert.equal(ctx.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__, undefined);
    assert.equal(ctx.__CHROME_DEVTOOLS_FRONTEND_BINDING__, undefined);

    // Generic emitBinding + addBinding
    ctx.__bakeDevBridge.addBinding('__MY_CUSTOM_BINDING__');
    ctx.__MY_CUSTOM_BINDING__('{"hello":1}');
    const bindingEv = devEvents.find((e) => e.type === 'cdpBinding' && e.name === '__MY_CUSTOM_BINDING__');
    assert.ok(bindingEv);
    assert.equal(bindingEv.payload, '{"hello":1}');

    ctx.__bakeDevBridge.emitBinding('__DIRECT_BINDING__', 'payload-2');
    const directEv = devEvents.find((e) => e.type === 'cdpBinding' && e.name === '__DIRECT_BINDING__');
    assert.ok(directEv);
    assert.equal(directEv.payload, 'payload-2');
  });

  test('supports CDP evalForCdp, nested getProperties without invoking getters, callFunctionOn, console safety, and fetch hooking', async () => {
    const { ctx, devEvents, consoleLines } = createDevVm();

    ctx.__bakeDevBridge.evalForCdp(1, '({ count: 7, nested: { ok: true } })', false);
    const evalEv = devEvents.find((e) => e.type === 'cdpEvalResult' && e.id === 1);
    assert.ok(evalEv?.result?.objectId);

    // Nested object properties must receive an objectId for recursive expansion
    ctx.__bakeDevBridge.getProperties(2, evalEv.result.objectId, true);
    const propsEv = devEvents.find((e) => e.type === 'cdpPropsResult' && e.id === 2);
    assert.ok(propsEv.result.some((p: any) => p.name === 'count' && p.value.value === 7));
    const nestedProp = propsEv.result.find((p: any) => p.name === 'nested');
    assert.ok(nestedProp?.value?.objectId, 'nested object must keep an objectId');

    // Getters must never be eagerly invoked during getProperties
    ctx.__bakeDevBridge.evalForCdp(
      10,
      '(() => { globalThis.__getterCalls = 0; const o = {}; Object.defineProperty(o, "boom", { enumerable: true, get() { globalThis.__getterCalls++; return 99; } }); return o; })()',
      false,
    );
    const getterEval = devEvents.find((e) => e.type === 'cdpEvalResult' && e.id === 10);
    ctx.__bakeDevBridge.getProperties(11, getterEval.result.objectId, true);
    assert.equal(ctx.__getterCalls, 0);
    const getterProps = devEvents.find((e) => e.type === 'cdpPropsResult' && e.id === 11);
    const boomDesc = getterProps.result.find((p: any) => p.name === 'boom');
    assert.ok(boomDesc?.get?.type === 'function');
    assert.equal('value' in boomDesc, false);

    ctx.__bakeDevBridge.callFunctionOn(
      3,
      evalEv.result.objectId,
      'function(inc) { return this.count + inc; }',
      [{ value: 5 }],
      true,
    );
    const callEv = devEvents.find((e) => e.type === 'cdpEvalResult' && e.id === 3);
    assert.equal(callEv.result.value, 12);

    // Console forwarding preserves normal console output and guards against getter re-entrancy
    ctx.console.warn('careful', 123);
    assert.ok(consoleLines.some((l) => l.includes('careful 123')));
    const consoleEv = devEvents.find((e) => e.type === 'cdpConsole' && e.level === 'warn');
    assert.ok(consoleEv);
    assert.equal(consoleEv.args[0].value, 'careful');
    assert.equal(consoleEv.args[1].value, 123);

    // Invalid Date, throwing getters, and re-entrant console-logging getters must never crash or recurse
    assert.doesNotThrow(() => ctx.console.log(new Date(NaN)));
    const reentrantObj: Record<string, unknown> = {};
    Object.defineProperty(reentrantObj, 'x', {
      enumerable: true,
      get() {
        ctx.console.log('nested inside getter');
        return 1;
      },
    });
    assert.doesNotThrow(() => ctx.console.log(reentrantObj));

    // returnByValue with undefined keeps type 'undefined'
    ctx.__bakeDevBridge.evalForCdp(4, 'undefined', true);
    const undefEv = devEvents.find((e) => e.type === 'cdpEvalResult' && e.id === 4);
    assert.equal(undefEv.result.type, 'undefined');
    assert.equal('value' in undefEv.result, false);

    // Fetch hook emits request + response events and skips cloning text/event-stream SSE responses
    let sseCloned = false;
    ctx.fetch = async (url: string) => {
      if (url.includes('stream')) {
        return {
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'text/event-stream' },
          clone() {
            sseCloned = true;
            return { text: async () => '' };
          },
        };
      }
      return {
        status: 201,
        statusText: 'Created',
        headers: { 'content-type': 'application/json' },
        clone() {
          return { text: async () => '{"created":true}' };
        },
      };
    };
    ctx.__bakeDevBridge.hookFetch();
    const res = await ctx.fetch('https://api.example.test/items', { method: 'post' });
    assert.equal(res.status, 201);
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(devEvents.some((e) => e.type === 'cdpNetwork' && e.phase === 'request' && e.method === 'POST'));
    assert.ok(
      devEvents.some(
        (e) => e.type === 'cdpNetwork' && e.phase === 'response' && e.status === 201 && e.responseBody === '{"created":true}',
      ),
    );
    await ctx.fetch('https://api.example.test/stream');
    assert.equal(sseCloned, false, 'SSE responses must not be cloned/buffered to EOF');
  });

  test('handles Object.create(null) Map keys in heap snapshots and enforces emit size cap', () => {
    const { ctx, devEvents } = createDevVm();
    const m = new Map();
    m.set(Object.create(null), { payload: 'ok' });
    ctx.__testNullKeyMap = m;
    assert.doesNotThrow(() => ctx.__bakeDevBridge.takeHeapSnapshot(99));
    const snapEv = devEvents.find((e) => e.type === 'cdpHeapGraph' && e.id === 99);
    assert.ok(snapEv?.graph?.nodes?.length > 0);

    // Huge returnByValue payload must be bounded below MAX_EMIT_CHARS rather than overflowing socket
    ctx.__bakeDevBridge.evalForCdp(100, '"x".repeat(500000)', true);
    const hugeEv = devEvents.find((e) => e.type === 'cdpEvalResult' && e.id === 100);
    assert.ok(hugeEv);
    assert.match(String(hugeEv.result?.value ?? ''), /truncated/i);
  });
});
