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
    // Regression: bake-core skips CSS selector matching on `data-bake-text` nodes (`is_text_run()`),
    // so every styled text block must put its class on a wrapper element instead of the text leaf.
    const styledTextLeaves = all.filter((n) => n.attrs['data-bake-text'] === '1' && n.className !== '');
    assert.equal(styledTextLeaves.length, 0);
    assert.match(devOverlayCode, /max-width:\s*none;\s*max-height:\s*none;/);
    assert.match(devOverlayCode, /env\(safe-area-inset-top/);
    const allText = all.map((n) => n.text).join('\n');
    assert.match(allText, /HMR ERROR/);
    assert.match(allText, /ReferenceError: foo is not defined/);
    assert.match(allText, /src\/App\.tsx:12:9/);
    assert.match(allText, /return/);
    assert.match(allText, /foo/);
    // Syntax token spans carry bake-tok-* classes on wrapper <span> nodes, never on data-bake-text leaves
    assert.ok(all.some((n) => n.className === 'bake-tok-kw'));
    assert.ok(all.some((n) => n.className === 'bake-tok-fn'));

    // Click Copy for AI button -> emits copyForAgent with full agentPrompt and updates label
    const copyAiText = all.find((n) => n.text === 'Copy for AI');
    assert.ok(copyAiText?.parent);
    ctx.__bnDispatch(copyAiText.parent._key, 'click', 0, '{}');
    assert.ok(devEvents.some((e) => e.type === 'copyForAgent' && /ReferenceError: foo is not defined/.test(e.text)));
    assert.equal(copyAiText.text, 'Copied for AI \u2713');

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
    assert.match(allText, /SYNTAX ERROR/);
    assert.match(allText, /PARSE_ERROR/);
    assert.match(allText, /01 Checkout\.tsx/);
    assert.match(allText, /02 Search\.tsx/);
    assert.ok(!allText.includes('HINT'), 'plain syntax error without hint renders no empty Hint block');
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

    // Switch to tab 02 -> renders Fail-Closed rule + optional Hint
    const tab2Text = all.find((n) => n.text === '02 Search.tsx');
    assert.ok(tab2Text?.parent);
    ctx.__bnDispatch(tab2Text.parent._key, 'click', 0, '{}');
    all = walkNodes(bn._root);
    allText = all.map((n) => n.text).join('\n');
    assert.match(allText, /FAIL-CLOSED/);
    assert.match(allText, /global-document/);
    assert.match(allText, /HINT/);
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
    const tabB = walkNodes(bn._root).find((n) => n.text === '02 B.tsx');
    assert.ok(tabB?.parent);
    ctx.__bnDispatch(tabB.parent._key, 'click', 0, '{}');
    all = walkNodes(bn._root);
    allText = all.map((n) => n.text).join('\n');
    assert.ok(!allText.includes('src/A.tsx'), 'Item 0 codeFrame must not leak onto Item 1');
    assert.ok(!allText.includes('PARSE_ERROR'), 'Item 0 ruleId must not leak onto Item 1');
    assert.match(allText, /Detail line 2/, 'multi-line message of Item 1 must remain visible');
  });
});

describe('dev-bridge.js (CDP + Rozenite)', () => {
  test('installs FuseboxReactDevToolsDispatcher for Rozenite without polluting globalThis.window by default', () => {
    const { ctx, devEvents } = createDevVm();
    assert.equal(ctx.window, undefined);
    const dispatcher = ctx.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__;
    assert.equal(dispatcher.BINDING_NAME, '__CHROME_DEVTOOLS_FRONTEND_BINDING__');

    const receivedFromHost: unknown[] = [];
    const domain = dispatcher.initializeDomain('rozenite');
    domain.onMessage.addEventListener((msg: unknown) => receivedFromHost.push(msg));

    // Device -> Host via Runtime.bindingCalled
    domain.sendMessage({ pluginId: 'network', type: 'ping', payload: { ok: true } });
    const bindingEv = devEvents.find((e) => e.type === 'cdpBinding');
    assert.ok(bindingEv);
    assert.equal(bindingEv.name, '__CHROME_DEVTOOLS_FRONTEND_BINDING__');
    const parsed = JSON.parse(bindingEv.payload);
    assert.equal(parsed.domain, 'rozenite');
    assert.deepEqual(parsed.message, { pluginId: 'network', type: 'ping', payload: { ok: true } });

    // Host -> Device via dispatcher.sendMessage
    dispatcher.sendMessage('rozenite', JSON.stringify({ type: 'pong', value: 42 }));
    assert.deepEqual(JSON.parse(JSON.stringify(receivedFromHost)), [{ type: 'pong', value: 42 }]);

    // Opt-in window global only when enableRozeniteGlobals() is called
    ctx.__bakeDevBridge.enableRozeniteGlobals();
    assert.equal(runInContext('window === globalThis', ctx), true);
  });

  test('supports CDP evalForCdp, getProperties, callFunctionOn, console forwarding, and fetch hooking', async () => {
    const { ctx, devEvents, consoleLines } = createDevVm();

    ctx.__bakeDevBridge.evalForCdp(1, '({ count: 7, nested: { ok: true } })', false);
    const evalEv = devEvents.find((e) => e.type === 'cdpEvalResult' && e.id === 1);
    assert.ok(evalEv?.result?.objectId);

    ctx.__bakeDevBridge.getProperties(2, evalEv.result.objectId, true);
    const propsEv = devEvents.find((e) => e.type === 'cdpPropsResult' && e.id === 2);
    assert.ok(propsEv.result.some((p: any) => p.name === 'count' && p.value.value === 7));

    ctx.__bakeDevBridge.callFunctionOn(
      3,
      evalEv.result.objectId,
      'function(inc) { return this.count + inc; }',
      [{ value: 5 }],
      true,
    );
    const callEv = devEvents.find((e) => e.type === 'cdpEvalResult' && e.id === 3);
    assert.equal(callEv.result.value, 12);

    // Console forwarding preserves normal console output and emits cdpConsole without recursion
    ctx.console.warn('careful', 123);
    assert.ok(consoleLines.some((l) => l.includes('careful 123')));
    const consoleEv = devEvents.find((e) => e.type === 'cdpConsole' && e.level === 'warn');
    assert.ok(consoleEv);
    assert.equal(consoleEv.args[0].value, 'careful');
    assert.equal(consoleEv.args[1].value, 123);

    // Invalid Date and throwing constructor getters must never crash user console calls
    assert.doesNotThrow(() => ctx.console.log(new Date(NaN)));
    const throwingObj = {};
    Object.defineProperty(throwingObj, 'constructor', {
      get() {
        throw new Error('getter boom');
      },
    });
    assert.doesNotThrow(() => ctx.console.log(throwingObj));

    // returnByValue with undefined keeps type 'undefined' (never turns into string "undefined")
    ctx.__bakeDevBridge.evalForCdp(4, 'undefined', true);
    const undefEv = devEvents.find((e) => e.type === 'cdpEvalResult' && e.id === 4);
    assert.equal(undefEv.result.type, 'undefined');
    assert.equal('value' in undefEv.result, false);

    // Fetch hook emits request + response events
    ctx.fetch = async () => ({ status: 201, statusText: 'Created' });
    ctx.__bakeDevBridge.hookFetch();
    const res = await ctx.fetch('https://api.example.test/items', { method: 'post' });
    assert.equal(res.status, 201);
    assert.ok(devEvents.some((e) => e.type === 'cdpNetwork' && e.phase === 'request' && e.method === 'POST'));
    assert.ok(devEvents.some((e) => e.type === 'cdpNetwork' && e.phase === 'response' && e.status === 201));
  });
});
