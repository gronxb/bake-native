import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import {
  elementRefIssues,
  freeReferences,
  globalIssues,
  intlUses,
  isNodeBuiltin,
  nodeBuiltinIssue,
  reactDomImportIssues,
} from '../src/index.ts';

describe('fail-closed polarity-aware guards and globalThis aliases', () => {
  test('enforces guard polarity for typeof, negation, logical operators, and early returns', () => {
    const allowed = parseAst(`
      if (typeof window !== 'undefined') { window.open(); }
      if (typeof localStorage === 'object') { localStorage.getItem('k'); }
      const isBrowser = typeof navigator !== 'undefined';
      if (isBrowser) { navigator.userAgent; }
      typeof history !== 'undefined' && history.back();
      typeof location === 'undefined' || location.reload();
      function earlyReturn() {
        if (typeof sessionStorage === 'undefined') return;
        sessionStorage.getItem('k');
      }
      function elseBranch() {
        if (typeof indexedDB === 'undefined') {
          return null;
        } else {
          return indexedDB.open('db');
        }
      }
      const g = globalThis;
      const lang = g.navigator?.languages?.length ? g.navigator.languages : [];
      const h = globalThis.window?.innerHeight ? globalThis.window.innerHeight : 0;
    `);
    assert.deepEqual(globalIssues(allowed), []);

    const bypassed = parseAst(`
      if (typeof window === 'undefined') { window.open(); }
      if (!globalThis.localStorage) { localStorage.getItem('k'); }
      typeof navigator === 'undefined' && navigator.userAgent;
      typeof history !== 'undefined' || history.back();
      globalThis.location ?? location.reload();
      const isServer = typeof sessionStorage === 'undefined';
      if (isServer) { sessionStorage.getItem('k'); }
      function badEarlyReturn() {
        if (typeof indexedDB !== 'undefined') return;
        indexedDB.open('db');
      }
      const g = globalThis;
      g.XMLHttpRequest;
    `);
    const ids = new Set(globalIssues(bypassed).map((i) => i.id));
    for (const expected of [
      'global-window',
      'global-localStorage',
      'global-navigator',
      'global-history',
      'global-location',
      'global-sessionStorage',
      'global-indexedDB',
      'global-XMLHttpRequest',
    ]) {
      assert.ok(ids.has(expected), `expected ${expected} in ${[...ids].join(', ')}`);
    }
  });
});

describe('fail-closed partial-spec global members & Web API call-sites', () => {
  test('closes partial global members by default (dot, computed, destructuring, aliases, globalThis)', () => {
    const ok = parseAst(`
      performance.now();
      performance.timeOrigin;
      performance.mark('a');
      performance.measure('m', 'a');
      performance.clearMarks('a');
      performance.clearMeasures('m');
      performance.getEntries();
      performance.getEntriesByName('a');
      performance.getEntriesByType('mark');
      performance.toJSON();
      URL.parse('https://example.com');
      URL.canParse('https://example.com');
      console.log('a');
      console.debug('d');
      console.warn('b');
      console.assert(true);
      console.count('c');
      console.countReset('c');
      console.group('g');
      console.groupCollapsed('gc');
      console.groupEnd();
      console.table([]);
      console.time('t');
      console.timeLog('t');
      console.timeEnd('t');
      console.trace('tr');
      console.dir({});
      console.clear();
      crypto.randomUUID();
      AbortSignal.timeout(100);
      Response.json({ ok: true });
      const s = WebSocket.OPEN;
      const d = FileReader.DONE;
      const e = DOMException.ABORT_ERR + DOMException.DATA_CLONE_ERR + DOMException.INDEX_SIZE_ERR;
      const f16 = new Float16Array(2);
      const et = new EventTarget();
      et.addEventListener('custom-evt', () => {});
      et.dispatchEvent(new CustomEvent('custom-evt', { detail: structuredClone({ ok: true }) }));
      const ev = new Event('ping');
      const idleId = requestIdleCallback(() => {});
      cancelIdleCallback(idleId);
      const po = new PerformanceObserver(() => {});
      const types = PerformanceObserver.supportedEntryTypes;
      if (typeof performance.memory !== 'undefined') { performance.memory; }
      performance.eventCounts?.get?.('click');
    `);
    assert.deepEqual(globalIssues(ok), []);

    const bad = parseAst(`
      performance.memory;
      performance['eventCounts'];
      const { memory } = performance;
      const p = performance;
      p.eventCounts;
      URL.createObjectURL(blob);
      URL['revokeObjectURL'](u);
      const { createObjectURL } = URL;
      console['timeStamp']('x');
      console.dirxml({});
      const { createTask } = console;
      globalThis.console.timeStamp('g');
      crypto['subtle'];
      const { subtle } = crypto;
      const c = crypto;
      c.subtle;
      AbortSignal.nonexistent();
      Response.nonexistent();
      WebSocket.NONEXISTENT;
      FileReader.NONEXISTENT;
      DOMException.NONEXISTENT;
      PerformanceObserver.foo;
      if (typeof performance.memory === 'undefined') { performance.memory; }
    `);
    const ids = new Set(globalIssues(bad).map((i) => i.id));
    for (const expected of [
      'global-performance',
      'global-url-member',
      'global-console',
      'global-crypto-subtle',
      'global-abort-signal-member',
      'global-response-member',
      'global-websocket-member',
      'global-filereader-member',
      'global-dom-exception-member',
      'global-performance-observer-member',
    ]) {
      assert.ok(ids.has(expected), `expected ${expected} in ${[...ids].join(', ')}`);
    }
  });

  test('fails closed on literal and dynamic reads/writes of document.documentElement and document.body', () => {
    const ok = parseAst(`
      function shadowed(document) {
        document.documentElement.classList.add('dark');
        return document.body;
      }
      function universalIf(c, t) {
        if (c) t();
      }
      const isWeb = false;
      universalIf(isWeb, () => {
        document.documentElement.classList.add('dark');
        document.body.style.overflow = 'hidden';
      });
      globalThis.__bakeDocument.visibilityState;
      globalThis.__bakeDocument.hidden;
    `);
    assert.deepEqual(globalIssues(ok), []);

    const badCases = [
      "document.documentElement.classList.add('dark');",
      'const html = document.documentElement;',
      'document.documentElement = null;',
      "document.body.style.backgroundColor = 'red';",
      'const b = document.body;',
      'document.body = null;',
      "document['documentElement'].setAttribute('data-theme', 'dark');",
      "document['body'].className = 'dark';",
      "globalThis.document.documentElement.classList.toggle('dark');",
      "globalThis.document?.documentElement.classList.contains('dark');",
      "globalThis.document?.body?.classList.add('dark');",
      "if (typeof document !== 'undefined') { document.documentElement.classList.add('dark'); }",
      "typeof document !== 'undefined' && document.body.style.setProperty('--bg', '#000');",
      'const { documentElement } = document;',
      'const { body } = globalThis.document;',
      'let b; ({ body: b } = document);',
      "const k = 'documentElement'; document[k].classList.add('dark');",
      'function dynRead(k) { return document[k]; }',
      'function dynWrite(k, v) { document[k] = v; }',
      'function guardedDyn(k) { return globalThis.document?.[k]; }',
      'globalThis.__bakeDocument.documentElement;',
      'globalThis.__bakeDocument.body = null;',
      'function dynBakeDoc(k) { return globalThis.__bakeDocument[k]; }',
    ];
    for (const src of badCases) {
      const issues = globalIssues(parseAst(src)).filter((i) => i.id === 'global-document-member');
      assert.equal(issues.length, 1, `expected 1 global-document-member issue for: ${src}`);
      assert.match(issues[0].message, /<View>\/<view>/, src);
      assert.match(issues[0].message, /Appearance/, src);
    }

    // Element ownerDocument access to documentElement / body / dynamic keys also fails closed with guidance.
    const ownerBad = parseAst(`
      const el = globalThis.__bakeActiveElement();
      el.ownerDocument.documentElement.classList.add('dark');
      el.ownerDocument.body.className = 'dark';
      function dynOwner(k) { return el.ownerDocument[k]; }
    `);
    const ownerIssues = elementRefIssues(ownerBad, new Set(), []);
    assert.equal(ownerIssues.length, 3);
    for (const finding of ownerIssues) {
      assert.equal(finding.id, 'element-ref-member');
      assert.match(finding.message, /<View>\/<view>/);
      assert.match(finding.message, /Appearance/);
    }
  });

  test('rejects timer string eval, FormData constructor args, unsupported fetch/Blob/File/Body/Worker/API events, and computedStyle pseudo', () => {
    const ok = parseAst(`
      setTimeout(() => {}, 10);
      setInterval(() => {}, 10);
      const fd = new FormData();
      fd.append('k', 'v');
      async function load() {
        const res = await fetch('https://example.com/api', { redirect: 'follow' });
        const stream = res.body;
        const stream2 = (await fetch('https://a.com')).body;
        await res.json();
        await res.formData();
        const emptyRes = new Response(null);
        const nullBody = emptyRes.body;
        const nullBody2 = new Response(null).body;
        const emptyBody = new Response().body;
      }
      const b = new Blob(['hi'], { endings: 'native' });
      b.bytes();
      const f = new File(['hi'], 'a.txt');
      const n = f.name + f.webkitRelativePath;
      getComputedStyle(el).opacity;
      getComputedStyle(el, null).opacity;
      const ws = new WebSocket('wss://example.com');
      ws.addEventListener('message', () => {});
      const ac = new AbortController();
      ac.signal.addEventListener('abort', () => {});
      const et = new EventTarget();
      et.addEventListener('anything', () => {});
      new Worker('./w.js', { type: 'module', name: 'w' });
    `);
    assert.deepEqual(
      globalIssues(ok).filter((i) => i.id !== 'global-unknown'),
      [],
    );

    const bad = parseAst(`
      setTimeout('doSomething()', 10);
      setInterval(\`tick()\`, 10);
      new FormData(formEl);
      fetch('file:///etc/passwd');
      fetch('https://example.com', { redirect: 'manual' });
      const b = new Blob(['hi']);
      b.stream();
      const r = new Response('hi');
      r.body;
      new Response('hi').body;
      Response.json({ ok: true }).body;
      getComputedStyle(el, '::before').opacity;
      getComputedStyle(el)['boxShadow'];
      const { filter } = getComputedStyle(el);
      const cw = new CloseWatcher();
      cw.addEventListener('click', () => {});
      const ws = new WebSocket('wss://example.com');
      ws.addEventListener('ping', () => {});
      const ac = new AbortController();
      ac.signal.addEventListener('close', () => {});
      new Worker('./w.js', { credentials: 'include', type: 'weird' });
    `);
    const ids = new Set(globalIssues(bad).map((i) => i.id));
    for (const expected of [
      'global-timer-string',
      'global-formdata-arg',
      'global-fetch-scheme',
      'global-fetch-option',
      'global-blob-stream',
      'global-response-body',
      'element-computed-style-pseudo',
      'element-computed-style',
      'api-event-unsupported',
      'worker-option',
    ]) {
      assert.ok(ids.has(expected), `expected ${expected} in ${[...ids].join(', ')}`);
    }
    assert.equal(globalIssues(bad).filter((i) => i.id === 'global-response-body').length, 3);
  });

  test('computed active element lookups still return native handles', () => {
    const ast = parseAst("globalThis['__bakeActiveElement']()?.querySelector('div')");
    assert.deepEqual(
      elementRefIssues(ast, new Set(), []).map((i) => i.subject),
      ['querySelector'],
    );
  });

  test('enforces closed element handle members, ref events, and canvas context types', () => {
    const ast = parseAst(`
      function Comp() {
        const boxRef = useRef(null);
        const canvasRef = useRef(null);
        function run() {
          boxRef.current.getBoundingClientRect();
          boxRef.current.focus();
          boxRef.current.addEventListener('click', () => {});
          boxRef.current.addEventListener('cancel', () => {});
          boxRef.current.addEventListener('close', () => {});
          boxRef.current.addEventListener('toggle', () => {});
          boxRef.current.removeEventListener('cancel', () => {});
          boxRef.current.removeEventListener('close', () => {});
          boxRef.current.removeEventListener('toggle', () => {});
          canvasRef.current.getContext('webgpu');
          boxRef.current.querySelector('.child');
          const el = boxRef.current;
          el.innerHTML = 'bad';
          el.addEventListener('dblclick', () => {});
          canvasRef.current.getContext('2d');
          globalThis.__bakeActiveElement().getAttribute('id');
        }
        return [boxRef, canvasRef, run];
      }
    `);
    const scopes = new WeakMap<any, Set<string> | undefined>();
    const guards = new WeakMap<any, Set<string>>();
    freeReferences(ast, undefined, scopes, guards);
    const fn = (ast.body[0] as any).body.body;
    const hostRefs = [fn[0].declarations[0].id, fn[1].declarations[0].id];
    const issues = elementRefIssues(ast, new Set(), hostRefs, scopes, guards);
    const ids = issues.map((i) => i.id);
    assert.ok(ids.includes('element-ref-member'));
    assert.ok(ids.includes('element-ref-event'));
    assert.ok(ids.includes('canvas-context'));
    const subjects = new Set(issues.map((i) => i.subject));
    assert.ok(subjects.has('querySelector'));
    assert.ok(subjects.has('innerHTML'));
    assert.ok(subjects.has('getAttribute'));
    assert.ok(subjects.has('element:dblclick'));
    assert.ok(subjects.has('2d'));
    assert.ok(!subjects.has('getBoundingClientRect'));
    assert.ok(!subjects.has('focus'));
    assert.ok(!subjects.has('webgpu'));
    assert.ok(!subjects.has('element:close'));
    // No native host sends these two.
    assert.ok(subjects.has('element:cancel'));
    assert.ok(subjects.has('element:toggle'));
  });

  test('hardens Intl detection for dead branches, polarity guards, and const aliases', () => {
    const ast = parseAst(`
      const IS_WEB = false;
      universalIf(IS_WEB, () => new Intl.PluralRules('en'), () => null);
      if (typeof Intl.Segmenter !== 'undefined') { new Intl.Segmenter('en'); }
      if (typeof Intl.ListFormat === 'undefined') { new Intl.ListFormat('en'); }
      const I = Intl;
      new I.RelativeTimeFormat('en');
      const intl = globalThis.Intl;
      const seg = intl?.Segmenter ? new intl.Segmenter(undefined, { granularity: 'word' }) : null;
      if (!intl?.DurationFormat) { new intl.DurationFormat('en'); }
    `);
    const names = intlUses(ast)
      .map((u) => u.name)
      .sort();
    assert.deepEqual(names, ['DurationFormat', 'ListFormat', 'RelativeTimeFormat']);
  });

  test('detects Node.js built-in imports and unsupported react-dom imports', () => {
    assert.equal(isNodeBuiltin('node:fs'), true);
    assert.equal(isNodeBuiltin('fs/promises'), true);
    assert.equal(isNodeBuiltin('path'), true);
    assert.equal(isNodeBuiltin('./fs'), false);
    assert.equal(isNodeBuiltin('react'), false);
    assert.equal(nodeBuiltinIssue('node:crypto').id, 'node-builtin-import');

    const okReactDom = reactDomImportIssues(
      `import { createPortal, flushSync } from 'react-dom';\nimport type { Root } from 'react-dom/client';`,
      'src/App.tsx',
    );
    assert.deepEqual(okReactDom, []);

    const badReactDom = reactDomImportIssues(
      `import { createRoot } from 'react-dom/client';\nimport { findDOMNode, createPortal } from 'react-dom';\nimport { renderToString } from 'react-dom/server';`,
      'src/App.tsx',
    );
    assert.equal(badReactDom.length, 3);
    assert.deepEqual(
      badReactDom.map((i) => i.subject),
      ['react-dom/client', 'react-dom:findDOMNode', 'react-dom/server'],
    );
  });
});
