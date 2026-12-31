import assert from 'node:assert/strict';
import {
  guardCases,
  refCases,
  refReplacements,
  scrollReads,
  scrollWrites,
  primitiveSource,
  valid,
} from '../../../tests/fail-closed/element-ref-cases.ts';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { SUPPORT } from 'bake-native/compiler';
import { describe, test } from 'vitest';
import * as checkedHost from '../src/checked-host.js';
import { reactChecks } from './compiler.ts';

const root = dirname(fileURLToPath(import.meta.url));

function encodeVlq(value: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let vlq = value < 0 ? (-value << 1) + 1 : value << 1;
  let out = '';
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digit |= 32;
    out += chars[digit];
  } while (vlq > 0);
  return out;
}

async function checkJsx(source: string, filename = 'src/App.tsx', target = 'android') {
  const checks = reactChecks(root, target);
  const lines = source.split('\n');
  let prevLine = 0;
  let prevCol = 0;
  const mappings = lines
    .map((line, row) => {
      const segs: string[] = [];
      for (let col = 0; col < line.length; col++) {
        segs.push(encodeVlq(0) + encodeVlq(0) + encodeVlq(row - prevLine) + encodeVlq(col - prevCol));
        prevLine = row;
        prevCol = col;
      }
      return segs.join(',');
    })
    .join(';');
  const bundle = {
    'app.js': {
      type: 'chunk',
      fileName: 'app.js',
      code: '',
      map: {
        version: 3,
        sources: [filename],
        sourcesContent: [source],
        names: [],
        mappings,
      },
    },
  };
  await checks.plugin.generateBundle.call({ getModuleIds: () => [], getModuleInfo: () => null }, { dir: root }, bundle);
  return checks;
}

describe('react compiler fail-closed checks', () => {
  test('directs checkbox inputs to switch', async () => {
    for (const target of ['android', 'web']) {
      const { errors } = await checkJsx('export const box = <input type="checkbox" />', 'src/App.tsx', target);
      assert.match(errors[0].message, /type=checkbox unsupported -> <switch value onValueChange>/);
    }
  });

  test.each(['ios', 'android', 'macos', 'windows', 'web'])('SVG inline style declarations on %s', async (target) => {
    const lines = [
      "export const icon = <svg style={{ fillOpacity: 0.8, filter: 'blur(3px)' }}>",
      '  <path d="M0 0" style={{ filter: \'blur(3px)\' }} />',
      "  <g style={{ fillOpacity: 0.5, filter: 'none' }} />",
      '</svg>',
    ];
    const { errors, styles } = await checkJsx(lines.join('\n'), 'src/Icon.tsx', target);
    assert.deepEqual(styles, []);
    assert.deepEqual(
      errors.map(({ line, column, id, subject }) => [line, column, id, subject]),
      target === 'web' ? [] : [0, 1].map((i) => [i + 1, lines[i].indexOf('filter') + 1, 'svg-css', 'filter']),
      target,
    );
    if (target !== 'web') {
      assert.match(errors[0].message, /SVG <svg>/);
      assert.match(errors[1].message, /SVG <path>/);
    }
  });

  test('SVG diagnostics point at the authored attributes and handlers', async () => {
    const { errors } = await checkJsx(`export const icon = <svg viewBox="0 0 8 8" onClick={() => {}}>
  <title numberOfLines="2" />
  <path d="M0 0" onMouseEnter={() => {}} />
</svg>`);
    assert.deepEqual(
      errors.map(({ line, column, id, subject }) => [line, column, id, subject]),
      [
        [2, 10, 'attribute-unknown', 'numberOfLines'],
        [3, 18, 'event-onMouse', 'onMouseEnter'],
      ],
    );
  });

  test('checks intrinsic callback refs and object refs passed through props', async () => {
    const res = await checkJsx(`
      import { createElement, useCallback, useRef } from 'react';
      function bind(el) { el?.setOpacity(0.5); }
      export function App() {
        const box = useRef(null);
        const props = {ref: box};
        const move = useCallback(node => node?.setTransform(3, 4), []);
        return <>
          <bake-container ref={el => el?.setTransform(2, 3)} />
          <bake-container ref={bind} />
          <bake-container {...props} onClick={() => box.current?.setTransform(2, 3)} />
          {createElement('bake-container', { ...{ref: move} })}
        </>;
      }
    `);
    assert.deepEqual(res.errors.map((e) => e.subject).sort(), [
      'setOpacity',
      'setTransform',
      'setTransform',
      'setTransform',
    ]);
  });

  test('keeps callback and object refs on View when intrinsic props replace them', async () => {
    const res = await checkJsx(`
      import { View } from '@bake-native/react';
      import { useRef } from 'react';
      export function App() {
        const ball = useRef(null);
        const write = el => el?.setTransform(2, 3);
        const binds = {ref: write};
        ball.current?.setOpacity(0.5);
        return <>
          <View ref={ball} /><View ref={write} />
          <bake-container ref={ball} {...{ref: null}} />
          <bake-container {...binds} ref={el => el?.focus()} />
        </>;
      }
    `);
    assert.deepEqual(res.errors, []);
  });

  test('reserves transform and opacity writers for View refs', async () => {
    const res = await checkJsx(`
      import { View } from '@bake-native/react';
      import { useRef } from 'react';
      export function App() {
        const box = useRef(null), ball = useRef(null);
        function move() {
          ball.current?.setOpacity(0.5);
          ball.current?.setTransform(1, 2);
          box.current?.setTransform(1, 2);
          box.current?.setOpacity(0.5);
        }
        return <bake-container ref={box} onClick={move}><View ref={ball} /></bake-container>;
      }
    `);
    assert.deepEqual(
      res.errors.map((e) => [e.id, e.subject]),
      [
        ['element-ref-member', 'setTransform'],
        ['element-ref-member', 'setOpacity'],
      ],
    );
  });

  test('checks element members on native JSX events even without a ref', async () => {
    const res = await checkJsx(`
      function press(event: React.MouseEvent) {
        const alias = event;
        const button = alias.currentTarget;
        const doc = button.ownerDocument;
        doc.addEventListener('pointerdown', () => {});
        event.target.matches('bake-container');
      }
      const handler = press;
      export function App() {
        return <bake-container onClick={handler} onPointerDown={e => {
          e.currentTarget.ownerDocument.addEventListener('keydown', () => {});
          (e.target as HTMLElement).matches('.selected');
        }} />;
      }
    `);
    assert.deepEqual(
      res.errors.map((e) => [e.id, e.subject]),
      [
        ['element-ref-member', 'addEventListener'],
        ['element-ref-member', 'matches'],
        ['element-ref-member', 'addEventListener'],
        ['element-ref-member', 'matches'],
      ],
    );
  });

  test('does not treat unrelated event-shaped parameters or shadowed names as host events', async () => {
    const res = await checkJsx(`
      function handle(e) { e.target.matches('ok'); }
      const Custom = ({onClick}) => null;
      function Example() { return <Custom onClick={handle} />; }
      export function App() {
        const handle = event => {
          event.currentTarget.ownerDocument.activeElement?.focus();
          event.target.matches?.('feature');
          const nested = event => event.currentTarget.ownerDocument.addEventListener('custom', () => {});
          const item = {target: {matches() {}}};
          item.target.matches();
        };
        return <bake-container onClick={handle} />;
      }
    `);
    assert.deepEqual(res.errors, []);
  });

  test('checks destructured parameters in memoized handlers and event aliases in host calls', async () => {
    const res = await checkJsx(`
      import {createElement, useCallback as memoize} from 'react';
      export function App() {
        const tap = memoize(({currentTarget: {ownerDocument: {addEventListener}}}) => {
          addEventListener('pointerdown', fn);
        }, []);
        return createElement('bake-container', {
          onClick: tap,
          onPointerDown: event => {
            const {target: {matches}} = event;
            event['currentTarget'].ownerDocument['querySelector']('bake-container');
          }
        });
      }
    `);
    assert.deepEqual(
      res.errors.map((e) => e.subject),
      ['addEventListener', 'matches', 'querySelector'],
    );
  });

  test('accepts imported and local Context.Provider and Context.Consumer', async () => {
    const res = await checkJsx(`
      import React, { createContext } from 'react';
      import { ThemeContext } from './theme';
      const LocalCtx = createContext(0);
      const ReactCtx = React.createContext('');
      export function App() {
        return (
          <ThemeContext.Provider value="dark">
            <LocalCtx.Provider value={1}>
              <ReactCtx.Provider value="ok">
                <ThemeContext.Consumer>{(v) => <bake-text>{v}</bake-text>}</ThemeContext.Consumer>
              </ReactCtx.Provider>
            </LocalCtx.Provider>
          </ThemeContext.Provider>
        );
      }
    `);
    assert.deepEqual(res.errors, []);

    // The build does not know a package's members: they are checked when they are created.
    const members = `
      import { View } from '@bake-native/react';
      import { Foo } from 'some-unsupported-pkg';
      export function App() {
        return (
          <View.Provider value={1}>
            <Foo.Consumer>{() => null}</Foo.Consumer>
          </View.Provider>
        );
      }
    `;
    assert.deepEqual((await checkJsx(members)).errors, []);
    const { code } = reactChecks(root, 'android').plugin.transform.handler(members, join(root, 'src/App.tsx'))!;
    assert.equal(code.match(/__bakeCheckedHost\.element\(/g)?.length, 2);
  });

  test('validates View style objects returned by useMemo including conditional branches', async () => {
    const ok = await checkJsx(`
      import React, { useMemo } from 'react';
      import { View } from '@bake-native/react';
      export function App({ top, active }: { top: number; active: boolean }) {
        const boxStyle = useMemo(() => ({ paddingTop: top, opacity: 1 }), [top]);
        const branchStyle = React.useMemo(() => {
          if (active) return { marginBottom: 8 };
          return { marginBottom: 16 };
        }, [active]);
        return (
          <View style={boxStyle}>
            <View style={branchStyle} />
          </View>
        );
      }
    `);
    assert.deepEqual(ok.errors, []);

    const bad = await checkJsx(`
      import { useMemo } from 'react';
      import { View } from '@bake-native/react';
      export function App({ active }: { active: boolean }) {
        const badStyle = useMemo(() => {
          if (active) return { backfaceVisibility: 'hidden' };
          return { opacity: 1 };
        }, [active]);
        return <View style={badStyle} />;
      }
    `);
    assert.ok(
      bad.errors.some((e) => e.id === 'react-style'),
      `expected conditional useMemo branch with unsupported key to fail closed, got: ${JSON.stringify(bad.errors)}`,
    );
  });

  test('web checks each literal branch of a shared JSX tag', async () => {
    const source = "export function App({ c }) { const Tag = c ? 'pressable' : 'view'; return <Tag />; }";
    const { errors } = await checkJsx(source, 'src/App.tsx', 'web');
    assert.deepEqual(
      errors.map((e) => e.subject),
      ['pressable', 'view'],
    );
  });

  test.each(['getTag(c)', "'press' + 'able'", "['pressable', 'view'][c]"])(
    'web checks a shared JSX tag from %s when it is created',
    async (expression) => {
      const source = `
        function getTag(c) { return c ? 'pressable' : 'view'; }
        export function App({ c }) { const Tag = ${expression}; return <Tag />; }
      `;
      const { handler } = reactChecks(root, 'web').plugin.transform;
      assert.match(handler(source, join(root, 'src/App.tsx'))!.code, /return __bakeCheckedHost\.element\(/);
      for (const file of ['src/App.tsx', 'src/App.web.tsx', 'node_modules/lib/App.tsx']) {
        assert.deepEqual((await checkJsx(source, file, 'web')).errors, []);
      }
    },
  );

  test('web accepts component choices and components passed through props', async () => {
    const source = `
      import { View, Pressable } from '@bake-native/react';
      import { Dialog } from './dialog';
      function Wrap({ as: As }) { return <As />; }
      function Slot(props) { return <props.Component />; }
      export function App({ c }) {
        const Comp = c ? View : Pressable;
        return <Dialog.Root><Comp /><Wrap as={Comp} /><Slot Component={Comp} /></Dialog.Root>;
      }
    `;
    assert.deepEqual((await checkJsx(source, 'src/App.tsx', 'web')).errors, []);
  });

  test('accepts dynamic expressions in createElement, jsx calls and JSX while keeping literal checks fail-closed', async () => {
    const ok = await checkJsx(`
      import React, { createElement } from 'react';
      import { jsx } from 'react/jsx-runtime';
      function getTag(kind?: string): any { return kind ?? 'bake-container'; }
      export function App({ cond, as, obj, rest, props }: any) {
        return createElement(
          'bake-container',
          null,
          createElement(getTag(), { id: 'call' }, 'hello'),
          React.createElement(getTag('bake-text'), null),
          createElement(getTag()),
          createElement(cond ? getTag('bake-container') : getTag('bake-text'), { id: 'cond' }),
          createElement(cond ? 'bake-container' : getTag(), { ...rest }),
          createElement(as || getTag(), props),
          createElement((getTag()) as any, null),
          createElement(obj?.getTag?.(), null),
          jsx(getTag(), { children: 'ok' }, 'k'),
        );
      }
    `);
    assert.deepEqual(ok.errors, []);

    // A dynamic JSX tag is checked when the element is created (made-components.test.ts).
    const dynamicJsx = await checkJsx(`
      function getTag(): any { return 'bake-container'; }
      export function App() {
        const Tag = getTag();
        return <Tag />;
      }
    `);
    assert.deepEqual(dynamicJsx.errors, []);

    // Non-string literals in createElement still fail closed statically.
    const badLiteral = await checkJsx(`
      import { createElement } from 'react';
      export function App() {
        return createElement(123 as any, null);
      }
    `);
    assert.ok(
      badLiteral.errors.some((e) => e.id === 'react-element'),
      `expected non-string literal createElement tag to fail closed, got: ${JSON.stringify(badLiteral.errors)}`,
    );

    // Known unsupported literal branch in a conditional createElement tag still fails statically.
    const badBranch = await checkJsx(`
      import { createElement } from 'react';
      function getTag(): any { return 'bake-container'; }
      export function App({ cond }: { cond: boolean }) {
        return createElement(cond ? 'iframe' : getTag(), null);
      }
    `);
    assert.ok(
      badBranch.errors.some((e) => e.id === 'element-iframe'),
      `expected unsupported literal branch to fail closed statically, got: ${JSON.stringify(badBranch.errors)}`,
    );

    // Known literal branch with unsupported static prop still fails statically.
    const badPropBranch = await checkJsx(`
      import { createElement } from 'react';
      function getTag(): any { return 'bake-text'; }
      export function App({ cond }: { cond: boolean }) {
        return createElement(cond ? 'bake-container' : getTag(), { title: 'tip' });
      }
    `);
    assert.ok(
      badPropBranch.errors.some((e) => e.id === 'attribute-title'),
      `expected unsupported prop on literal branch to fail closed statically, got: ${JSON.stringify(badPropBranch.errors)}`,
    );
  });

  test('instruments createElement(fn(), ...) to evaluate type once and enforce fail-closed host checks at runtime', () => {
    const checks = reactChecks(root, 'android');
    const source = `
import React, { createElement } from 'react';
import { jsx } from 'react/jsx-runtime';

export function makeFromCall(getTag, props, child) {
  return createElement(getTag(), props, child);
}
export function makeNoProps(getTag) {
  return createElement(getTag());
}
export function makeFromMember(getObj, props) {
  return React.createElement(getObj().Tag, props);
}
export function makeNested(getOuter, getInner) {
  return createElement(getOuter(), null, createElement(getInner(), { id: 'inner' }, 'ok'));
}
export function makeJsx(getTag, props, key) {
  return jsx(getTag(), props, key);
}
export function makeCondSpread(cond, getTag, rest) {
  return createElement(cond ? 'bake-container' : getTag(), { ...rest });
}
export function makeSpreadArgs(args) {
  return createElement(...args);
}
`;
    const transformed = checks.plugin.transform.handler(source, join(root, 'src/DynamicCreate.js'));
    assert.ok(transformed && typeof transformed.code === 'string', 'expected transform to instrument dynamic calls');

    // Execute the transformed module body against the real checked-host module and React.createElement.
    const executableBody = transformed.code
      .replace(/^import \* as (__bakeCheckedHost_*) from .*;\n/, '')
      .replace(/^import React, \{ createElement \} from 'react';\n/m, '')
      .replace(/^import \{ jsx \} from 'react\/jsx-runtime';\n/m, '')
      .replaceAll('export function ', 'function ');
    const jsxCalls: any[] = [];
    const fakeJsx = (type: any, props: any, key?: any) => {
      jsxCalls.push({ type, props, key });
      return { $$typeof: 'jsx', type, props, key };
    };
    const fn = new Function(
      '__bakeCheckedHost',
      'React',
      'createElement',
      'jsx',
      `${executableBody}\nreturn { makeFromCall, makeNoProps, makeFromMember, makeNested, makeJsx, makeCondSpread, makeSpreadArgs };`,
    );
    const mod = fn(checkedHost, React, React.createElement, fakeJsx);

    // 1. Supported host tag ('bake-container'): evaluated ONCE and creates a valid React element.
    let calls = 0;
    const divEl = mod.makeFromCall(
      () => {
        calls++;
        return 'bake-container';
      },
      { id: 'box' },
      'hello',
    );
    assert.equal(calls, 1, 'getTag() must be evaluated exactly once');
    assert.equal(divEl.type, 'bake-container');
    assert.deepEqual(divEl.props, { id: 'box', children: 'hello' });

    // 2. React function component: evaluated ONCE and accepts component-specific props.
    const MyComp = (props: any) => React.createElement('bake-text', null, props.label);
    let compCalls = 0;
    const compEl = mod.makeFromCall(
      () => {
        compCalls++;
        return MyComp;
      },
      { customFn: () => {}, label: 'hi' },
      'child',
    );
    assert.equal(compCalls, 1, 'getTag() returning a component must be evaluated exactly once');
    assert.equal(compEl.type, MyComp);
    assert.equal(compEl.props.label, 'hi');

    // 3. Unsupported host tag ('iframe'): evaluated ONCE and throws fail-closed TypeError.
    let badCalls = 0;
    assert.throws(
      () =>
        mod.makeFromCall(
          () => {
            badCalls++;
            return 'iframe';
          },
          { id: 'bad' },
          null,
        ),
      (err: any) => err instanceof TypeError && err.bakeHostErrors?.[0]?.id === 'element-iframe',
    );
    assert.equal(badCalls, 1, 'getTag() returning unsupported tag must still be evaluated only once');

    // 4. One-argument createElement(getTag()): evaluated ONCE, accepts 'bake-container', rejects 'marquee'.
    let oneArgOkCalls = 0;
    const oneArgEl = mod.makeNoProps(() => {
      oneArgOkCalls++;
      return 'bake-container';
    });
    assert.equal(oneArgOkCalls, 1);
    assert.equal(oneArgEl.type, 'bake-container');

    let oneArgBadCalls = 0;
    assert.throws(
      () =>
        mod.makeNoProps(() => {
          oneArgBadCalls++;
          return 'marquee';
        }),
      (err: any) => err instanceof TypeError && err.bakeHostErrors?.[0]?.id === 'element-unknown',
    );
    assert.equal(oneArgBadCalls, 1);

    // 5. MemberExpression with side-effecting receiver (getObj().Tag): evaluated ONCE.
    let memberCalls = 0;
    const memberEl = mod.makeFromMember(
      () => {
        memberCalls++;
        return { Tag: 'bake-text' };
      },
      { id: 'm' },
    );
    assert.equal(memberCalls, 1, 'getObj() in MemberExpression must be evaluated exactly once');
    assert.equal(memberEl.type, 'bake-text');

    // 6. Nested createElement(getOuter(), null, createElement(getInner(), ...)): each evaluated ONCE.
    let outerCalls = 0;
    let innerCalls = 0;
    const nestedEl = mod.makeNested(
      () => {
        outerCalls++;
        return 'bake-container';
      },
      () => {
        innerCalls++;
        return 'bake-text';
      },
    );
    assert.equal(outerCalls, 1);
    assert.equal(innerCalls, 1);
    assert.equal(nestedEl.type, 'bake-container');
    assert.equal(nestedEl.props.children.type, 'bake-text');

    // 7. Compiled jsx(getTag(), props, key): evaluated ONCE and forwards key.
    let jsxTagCalls = 0;
    const jsxEl = mod.makeJsx(
      () => {
        jsxTagCalls++;
        return 'bake-text';
      },
      { children: 'text' },
      'k-1',
    );
    assert.equal(jsxTagCalls, 1);
    assert.equal(jsxEl.type, 'bake-text');
    assert.equal(jsxEl.key, 'k-1');
    assert.equal(jsxCalls.length, 1);

    // 8. Unsupported event/style/strict-attr on dynamically resolved host tag fails closed.
    assert.throws(
      () => mod.makeFromCall(() => 'bake-container', { onDragStart: () => {} }, null),
      (err: any) => err instanceof TypeError && /onDragStart/.test(err.message),
    );
    assert.throws(
      () => mod.makeFromCall(() => 'bake-container', { style: { backdropFilter: 'blur(4px)' } }, null),
      (err: any) => err instanceof TypeError && /backdropFilter/.test(err.message),
    );
    const prevBaking = (globalThis as any).__bakeBaking;
    (globalThis as any).__bakeBaking = true;
    try {
      assert.throws(
        () => mod.makeFromCall(() => 'bake-container', { title: 'tip' }, null),
        (err: any) => err instanceof TypeError && err.bakeHostErrors?.[0]?.id === 'attribute-title',
      );
    } finally {
      (globalThis as any).__bakeBaking = prevBaking;
    }

    // 9. Fragment symbol, conditional+spread, and spread-args createElement calls.
    const fragEl = mod.makeFromCall(() => React.Fragment, null, 'item');
    assert.equal(fragEl.type, React.Fragment);
    assert.equal(fragEl.props.children, 'item');

    let condCalls = 0;
    const condDiv = mod.makeCondSpread(
      true,
      () => {
        condCalls++;
        return 'bake-text';
      },
      { id: 'c1' },
    );
    assert.equal(condCalls, 0);
    assert.equal(condDiv.type, 'bake-container');
    const condDyn = mod.makeCondSpread(
      false,
      () => {
        condCalls++;
        return 'bake-text';
      },
      { id: 'c2' },
    );
    assert.equal(condCalls, 1);
    assert.equal(condDyn.type, 'bake-text');
    assert.throws(
      () => mod.makeCondSpread(false, () => 'iframe', { id: 'c3' }),
      (err: any) => err instanceof TypeError && err.bakeHostErrors?.[0]?.id === 'element-iframe',
    );

    const spreadEl = mod.makeSpreadArgs(['bake-container', { id: 's1' }, 'body']);
    assert.equal(spreadEl.type, 'bake-container');
    assert.deepEqual(spreadEl.props, { id: 's1', children: 'body' });
    assert.throws(
      () => mod.makeSpreadArgs(['iframe']),
      (err: any) => err instanceof TypeError && err.bakeHostErrors?.[0]?.id === 'element-iframe',
    );

    // 10. TypeScript generic type arguments on createElement are cleanly rewritten.
    const tsSource = `
import { createElement } from 'react';
export function makeGeneric(getTag: () => any) {
  return createElement<{ id: string }>(getTag(), { id: 'g' });
}
`;
    const tsTransformed = checks.plugin.transform.handler(tsSource, join(root, 'src/GenericCreate.tsx'));
    assert.ok(tsTransformed && typeof tsTransformed.code === 'string');
    assert.doesNotMatch(tsTransformed.code, /createElement</);
    assert.match(tsTransformed.code, /__bakeCheckedHost\.create\(/);
  });

  test('preserves children and key for spread arguments in props position and enforces fail-closed checks', async () => {
    const source = `
import { createElement } from 'react';
import { jsx } from 'react/jsx-runtime';

export function makeDivSpread(rest) {
  return createElement('bake-container', ...rest);
}
export function makeJsxSpread(rest) {
  return jsx('bake-container', ...rest);
}
export function makeCondTagSpread(cond, getTag, rest) {
  const Tag = cond ? 'bake-container' : getTag();
  return createElement(Tag, ...rest);
}
`;
    const staticCheck = await checkJsx(source, 'src/SpreadProps.js');
    assert.deepEqual(staticCheck.errors, []);

    const checks = reactChecks(root, 'android');
    const transformed = checks.plugin.transform.handler(source, join(root, 'src/SpreadProps.js'));
    assert.ok(transformed && typeof transformed.code === 'string');

    const executableBody = transformed.code
      .replace(/^import \* as (__bakeCheckedHost_*) from .*;\n/, '')
      .replace(/^import \{ createElement \} from 'react';\n/m, '')
      .replace(/^import \{ jsx \} from 'react\/jsx-runtime';\n/m, '')
      .replaceAll('export function ', 'function ');
    const fakeJsx = (type: any, props: any, key?: any) => ({ $$typeof: 'jsx', type, props, key });
    const mod = new Function(
      '__bakeCheckedHost',
      'createElement',
      'jsx',
      `${executableBody}\nreturn { makeDivSpread, makeJsxSpread, makeCondTagSpread };`,
    )(checkedHost, React.createElement, fakeJsx);

    // 1. createElement('bake-container', ...rest) preserves props and all trailing children.
    const divEl = mod.makeDivSpread([{ id: 'a' }, 'c1', 'c2']);
    assert.equal(divEl.type, 'bake-container');
    assert.deepEqual(divEl.props, { id: 'a', children: ['c1', 'c2'] });
    const emptySpreadEl = mod.makeDivSpread([]);
    assert.equal(emptySpreadEl.type, 'bake-container');
    assert.deepEqual(emptySpreadEl.props, {});
    assert.throws(
      () => mod.makeDivSpread([{ onDragStart: () => {} }, 'c1']),
      (err: any) => err instanceof TypeError && /onDragStart/.test(err.message),
    );

    // 2. jsx('bake-container', ...rest) preserves props and key.
    const jsxEl = mod.makeJsxSpread([{ children: 'hi' }, 'k-spread']);
    assert.equal(jsxEl.type, 'bake-container');
    assert.deepEqual(jsxEl.props, { children: 'hi' });
    assert.equal(jsxEl.key, 'k-spread');
    assert.throws(
      () => mod.makeJsxSpread([{ style: { backdropFilter: 'blur(4px)' } }, 'k-bad']),
      (err: any) => err instanceof TypeError && /backdropFilter/.test(err.message),
    );

    // 3. const Tag = cond ? 'bake-container' : getTag(); createElement(Tag, ...rest) preserves children and fails closed.
    let tagCalls = 0;
    const condDiv = mod.makeCondTagSpread(
      true,
      () => {
        tagCalls++;
        return 'bake-text';
      },
      [{ id: 'd' }, 'child'],
    );
    assert.equal(tagCalls, 0);
    assert.equal(condDiv.type, 'bake-container');
    assert.deepEqual(condDiv.props, { id: 'd', children: 'child' });

    const condSpan = mod.makeCondTagSpread(
      false,
      () => {
        tagCalls++;
        return 'bake-text';
      },
      [{ id: 's' }, 'c1', 'c2'],
    );
    assert.equal(tagCalls, 1);
    assert.equal(condSpan.type, 'bake-text');
    assert.deepEqual(condSpan.props, { id: 's', children: ['c1', 'c2'] });

    assert.throws(
      () => mod.makeCondTagSpread(false, () => 'iframe', [{ id: 'bad' }, 'child']),
      (err: any) => err instanceof TypeError && err.bakeHostErrors?.[0]?.id === 'element-iframe',
    );
    assert.throws(
      () => mod.makeCondTagSpread(true, () => 'bake-text', [{ onDragStart: () => {} }, 'child']),
      (err: any) => err instanceof TypeError && /onDragStart/.test(err.message),
    );
  });

  test('preserves optional-chain short-circuiting for optional createElement and cloneElement calls', async () => {
    const source = `
import React, { cloneElement, createElement } from 'react';

export function callOptFn(getTag, props, child) {
  return createElement?.(getTag(), props, child);
}
export function callOptMember(getTag, props, child) {
  return React?.createElement(getTag(), props, child);
}
export function callOptBoth(getTag, props) {
  return React?.createElement?.(getTag(), props);
}
export function callOptChainKey(getTag, props) {
  return React?.createElement(getTag(), props).key;
}
export function callOptClone(getEl, props) {
  return React?.cloneElement(getEl(), props);
}
`;
    const staticCheck = await checkJsx(source, 'src/OptionalCreate.js');
    assert.deepEqual(staticCheck.errors, []);

    const checks = reactChecks(root, 'android');
    const transformed = checks.plugin.transform.handler(source, join(root, 'src/OptionalCreate.js'));
    assert.ok(transformed && typeof transformed.code === 'string');

    const executableBody = transformed.code
      .replace(/^import \* as (__bakeCheckedHost_*) from .*;\n/, '')
      .replace(/^import React, \{ cloneElement, createElement \} from 'react';\n/m, '')
      .replaceAll('export function ', 'function ');
    const makeMod = (reactObj: any, createFn: any, cloneFn: any) =>
      new Function(
        '__bakeCheckedHost',
        'React',
        'createElement',
        'cloneElement',
        `${executableBody}\nreturn { callOptFn, callOptMember, callOptBoth, callOptChainKey, callOptClone };`,
      )(checkedHost, reactObj, createFn, cloneFn);

    // 1. Nullish callees short-circuit without evaluating arguments or throwing on trailing `.key`.
    const nullMod = makeMod(undefined, undefined, undefined);
    let skipped = 0;
    const bump = () => {
      skipped++;
      return 'bake-container';
    };
    assert.equal(nullMod.callOptFn(bump, { id: 'x' }, 'c'), undefined);
    assert.equal(nullMod.callOptMember(bump, { id: 'x' }, 'c'), undefined);
    assert.equal(nullMod.callOptBoth(bump, { id: 'x' }), undefined);
    assert.equal(nullMod.callOptChainKey(bump, { key: 'k1' }), undefined);
    assert.equal(nullMod.callOptClone(bump, { id: 'x' }), undefined);
    assert.equal(skipped, 0, 'arguments must not be evaluated when optional callee is nullish');

    const emptyObjMod = makeMod({}, null, null);
    assert.equal(emptyObjMod.callOptBoth(bump, { id: 'x' }), undefined);
    assert.equal(emptyObjMod.callOptFn(bump, { id: 'x' }, 'c'), undefined);
    assert.equal(skipped, 0);

    // 2. Defined callees evaluate arguments ONCE, preserve return values, and enforce fail-closed checks.
    const liveMod = makeMod(React, React.createElement, React.cloneElement);

    let fnCalls = 0;
    const optFnEl = liveMod.callOptFn(
      () => {
        fnCalls++;
        return 'bake-container';
      },
      { id: 'f' },
      'hi',
    );
    assert.equal(fnCalls, 1);
    assert.equal(optFnEl.type, 'bake-container');
    assert.deepEqual(optFnEl.props, { id: 'f', children: 'hi' });
    assert.throws(
      () => liveMod.callOptFn(() => 'iframe', null, null),
      (err: any) => err instanceof TypeError && err.bakeHostErrors?.[0]?.id === 'element-iframe',
    );

    let memberCalls = 0;
    const optMemberEl = liveMod.callOptMember(
      () => {
        memberCalls++;
        return 'bake-text';
      },
      { id: 'm' },
      'ok',
    );
    assert.equal(memberCalls, 1);
    assert.equal(optMemberEl.type, 'bake-text');
    assert.throws(
      () => liveMod.callOptMember(() => 'marquee', null, null),
      (err: any) => err instanceof TypeError && err.bakeHostErrors?.[0]?.id === 'element-unknown',
    );

    let keyCalls = 0;
    const keyVal = liveMod.callOptChainKey(
      () => {
        keyCalls++;
        return 'bake-container';
      },
      { key: 'k-opt' },
    );
    assert.equal(keyCalls, 1);
    assert.equal(keyVal, 'k-opt');

    let cloneCalls = 0;
    const cloned = liveMod.callOptClone(
      () => {
        cloneCalls++;
        return React.createElement('bake-container', { id: 'orig' });
      },
      { className: 'added' },
    );
    assert.equal(cloneCalls, 1);
    assert.equal(cloned.props.className, 'added');
    assert.throws(
      () =>
        liveMod.callOptClone(() => React.createElement('bake-container'), { style: { backdropFilter: 'blur(4px)' } }),
      (err: any) => err instanceof TypeError && /backdropFilter/.test(err.message),
    );
  });

  test('does not check the side of a style choice for another platform', async () => {
    const refused = async (declared: string, style: string, target = 'android') =>
      (
        await checkJsx(
          `
      import { Platform, View } from '@bake-native/react';
      const web = { userSelect: 'none' };
      const isWeb = Platform.OS === 'web';
      ${declared}
      export function App({ on }) { return <View style={${style}} />; }`,
          'src/App.tsx',
          target,
        )
      ).errors.filter((e: any) => e.message.includes('userSelect')).length > 0;
    for (const test of ["Platform.OS === 'web'", 'isWeb', "import.meta.env.BAKE_TARGET === 'web'"]) {
      assert.ok(!(await refused(`const styles = { a: ${test} ? web : {} };`, 'styles.a')), test);
      assert.ok(!(await refused(`const styles = { a: { ...(${test} && web) } };`, 'styles.a')), test);
      assert.ok(!(await refused('', `${test} ? web : {}`)), test);
      assert.ok(await refused(`const styles = { a: ${test} ? {} : web };`, 'styles.a'), test);
    }
    assert.ok(await refused('', "Platform.OS === 'macos' ? web : {}", 'mac'));
    assert.ok(await refused('', 'on ? web : {}'));
    assert.ok(await refused("const other = { OS: 'web' };", "other.OS === 'web' ? web : {}"));
  });

  test('reads the last value of a style field set more than once', async () => {
    const errors = async (styles: string) =>
      (
        await checkJsx(`
      import { View } from '@bake-native/react';
      const two = { a: { width: 1 } };
      const styles = ${styles};
      export function App() { return <View style={styles.a} />; }`)
      ).errors.map((e: any) => /userSelect/.test(e.message));
    assert.deepEqual(await errors("{ a: { userSelect: 'none' }, a: { width: 1 } }"), []);
    assert.deepEqual(await errors("{ a: { userSelect: 'none' }, ...two }"), []);
    assert.deepEqual(await errors("{ a: { width: 1 }, a: { userSelect: 'none' } }"), [true]);
    // React asks for a style the build can read, so an unknown one is refused as such.
    assert.deepEqual(await errors("{ a: { userSelect: 'none' }, ...globalThis.other }"), [false]);
  });

  test('emits inline CSS custom property declarations for CSS linting including local constants', async () => {
    const res = await checkJsx(`
      const BAD_COLOR = 'oklch(0.6 0.2 250)';
      export function App({ spacing }: { spacing: number }) {
        return (
          <bake-container style={{ '--bg': BAD_COLOR, '--mix': 'color-mix(in srgb, red, blue)', '--gap': spacing }}>
            <bake-text style={{ '--x': '12px; color: red', '--valid': '0.5rem' }} />
          </bake-container>
        );
      }
    `);
    // The runtime rejects this value too: a browser would not split it into a second declaration.
    assert.deepEqual(
      res.errors.map(({ id, line, subject }) => ({ id, line, subject })),
      [{ id: 'inline-style-value', line: 6, subject: '--x' }],
    );
    const allCss = res.styles.map((s) => s.css).join('\n');
    assert.ok(allCss.includes('--bg: oklch(0.6 0.2 250)'), `expected --bg in styles, got: ${allCss}`);
    assert.ok(allCss.includes('--mix: color-mix(in srgb, red, blue)'), `expected --mix in styles, got: ${allCss}`);
    assert.ok(allCss.includes('--valid: 0.5rem'), `expected --valid in styles, got: ${allCss}`);
    assert.ok(allCss.includes('--x:'), `expected --x in styles, got: ${allCss}`);
    assert.ok(!allCss.includes('; color: red'), `must not split injected semicolon into valid declaration: ${allCss}`);
    assert.ok(allCss.includes('--gap: var(--bake-computed)'), `dynamic --gap is passed on as unknown: ${allCss}`);
  });

  test('reports the manifest guidance for every rejected HTML element', async () => {
    const tags = Object.keys(SUPPORT.elements.unsupported).filter(
      (tag) =>
        !SUPPORT.elements.unsupported[tag].svg && !tag.startsWith('bake-') && !SUPPORT.elements.authoring.includes(tag),
    );
    const source = 'export const example = <>' + tags.map((tag) => '<' + tag + ' />').join('') + '</>';
    const { errors } = await checkJsx(source);
    assert.deepEqual(
      errors.map((error) => error.id),
      tags.map((tag) => 'element-' + tag),
    );
    for (const error of errors) assert.ok(error.message.includes(SUPPORT.elements.unsupported[error.subject].instead));
  });

  test('rejects HTML paragraphs and inline line-through tags on native', async () => {
    const res = await checkJsx(`
      export function Prices() {
        return (
          <p>
            <s>Old S</s>
            <strike>Old Strike</strike>
            <del>Old Del</del>
          </p>
        );
      }
    `);
    assert.deepEqual(
      res.errors.map((error) => error.id),
      ['element-p', 'element-s', 'element-strike', 'element-del'],
    );
  });
});

test.each(refCases)('checks <$tag> $expression', async ({ tag, expression, member }) => {
  const result = await checkJsx(primitiveSource(tag, expression, false));
  assert.deepEqual(
    result.errors.map((e) => [e.id, e.subject]),
    [['element-ref-member', member]],
  );
});
test.each(refReplacements)('the error for $use on a View ref names its replacement', async ({ use, names }) => {
  const { errors } = await checkJsx(primitiveSource('view', 'box.current.' + use, false));
  assert.equal(errors.length, 1);
  for (const name of names) assert.ok(errors[0].message.includes(name), errors[0].message);
  assert.deepEqual((await checkJsx(primitiveSource('view', 'event.currentTarget.' + use, false))).errors, []);
});
test.each(scrollWrites)('refuses $body and names scrollTo', async ({ body, member, tag = 'view' }) => {
  const { errors } = await checkJsx(primitiveSource(tag, body, false));
  assert.deepEqual(
    errors.map((e) => [e.id, e.subject]),
    [['element-scroll-write', member]],
  );
  assert.match(errors[0].message, /Instead: call scrollTo\(\{ (top|left): … \}\)/);
  assert.deepEqual((await checkJsx(primitiveSource(tag, body, false), 'src/App.tsx', 'web')).errors, []);
});
test('keeps reading a scroll offset, scrollTo and a write in a web branch', async () => {
  assert.deepEqual((await checkJsx(primitiveSource('view', scrollReads, false))).errors, []);
});
test('keeps ViewRef writers, event handles, feature tests and web branches', async () => {
  assert.deepEqual((await checkJsx(primitiveSource('view', valid, false))).errors, []);
  assert.deepEqual(
    (await checkJsx(primitiveSource('view', 'box.current.matches()', false), 'src/App.tsx', 'web')).errors,
    [],
  );
});

test('checks a callback on an imported View without treating a local component as a primitive', async () => {
  const result = await checkJsx(`
    import { View as Box } from '@bake-native/react';
    function View() { return null; }
    export const App = () => <><Box ref={el => el?.getBoundingClientRect()} /><View ref={el => el?.matches()} /></>;
  `);
  assert.deepEqual(
    result.errors.map((e) => [e.id, e.subject]),
    [['element-ref-member', 'getBoundingClientRect']],
  );
});

test.each(guardCases)('ref guard $name on $target, live=$live', async ({ body, target, live }) => {
  const result = await checkJsx(primitiveSource('view', body, false), 'src/App.tsx', target);
  assert.deepEqual(
    result.errors.map((e) => [e.id, e.subject]),
    live ? [['element-ref-member', 'matches']] : [],
  );
});

test('an app component hands a style with CSS properties on to a View', async () => {
  const { errors } = await checkJsx(`
import { useState } from 'react';
import { Pressable, View as Base, type ViewProps } from '@bake-native/react';
function View({ style, ...props }: ViewProps) {
  return <Base {...props} style={style} />;
}
export default function App() {
  const [on, setOn] = useState(false);
  return (
    <Pressable onPress={() => setOn(!on)}>
      <View style={[{ flex: 1 }, on && ({ touchAction: 'pan-y' } as object)]} />
      <Base style={{ boxShadow: '0 1px 2px red', color: 'red' }} />
    </Pressable>
  );
}`);
  assert.deepEqual(errors, []);
});

/** The `style` prop of a component of the app: its elements get it as a value the build cannot follow. */
describe('the style of a React component', () => {
  const REFUSED = ['inline-style-property', 'userSelect'];
  const check = async (body: string, target = 'android') => {
    const { errors, styles } = await checkJsx(
      `import { createElement, memo } from 'react';
import { Other } from './other';
import { Sheet } from 'some-package';
import * as pkg from 'some-package';
const base = { userSelect: 'none' };
function Card({ style }) { return <view style={style} />; }
const Fast = memo(Card);
export default function App({ on, size, style }) { return ${body}; }`,
      undefined,
      target,
    );
    return { errors: errors.map((e: any) => [e.id, e.subject]), css: styles.map((s: any) => s.css) };
  };

  test('an object is checked as on an element, with its line', async () => {
    for (const body of [
      "<Card style={{ width: 1, userSelect: 'none' }} />",
      "<Fast style={{ userSelect: 'none' }} />",
      "<Other style={{ userSelect: 'none' }} />",
      "<Sheet style={{ userSelect: 'none' }} />",
      "<pkg.Sheet style={{ userSelect: 'none' }} />",
      "<Card style={[{ width: 1 }, on && { userSelect: 'none' }]} />",
      '<Card style={base} />',
      "<Card style={on ? { userSelect: 'none' } : {}} />",
      '<Card style={{ ...style, ...base }} />',
      "createElement(Card, { style: { userSelect: 'none' } })",
    ])
      assert.deepEqual((await check(body)).errors, [REFUSED], body);
    const { errors } = await checkJsx(
      "const Card = ({ style }) => <view style={style} />;\nexport default () => (\n  <Card\n    style={{\n      userSelect: 'none',\n    }}\n  />\n);",
    );
    assert.deepEqual(
      errors.map((e: any) => [e.id, e.line]),
      [['inline-style-property', 5]],
    );
  });

  test('a finding says that the object is read as CSS, and another prop name leaves it to the component', async () => {
    const { errors, styles } = await checkJsx(`function Card() { return null; }
export default () => <><Card style={{ cornerRadius: 4, width: 1 }} /><Card look={{ cornerRadius: 4 }} /></>;`);
    assert.deepEqual(
      errors.map((e: any) => [
        e.subject,
        e.message.endsWith('write a wrapper that passes it on as `style={props.look}` (inline-style-property).'),
      ]),
      [['cornerRadius', true]],
    );
    assert.deepEqual(
      styles.map((s: any) => s.component),
      [true],
    );
  });

  test('a variable is read where the object uses it', async () => {
    const { errors, css } = await check("<Card style={{ '--soft': 'blur(3px)', filter: 'var(--soft)' }} />");
    assert.deepEqual([errors, css], [[], ['x { --soft: blur(3px); filter: var(--soft) }']]);
  });

  test('a container property is one error: the linter does not get it', async () => {
    const { errors, css } = await check("<Card style={{ width: 40, containerType: 'inline-size' }} />");
    assert.deepEqual([errors, css], [[['inline-style-property', 'containerType']], ['x { width: 40px }']]);
  });

  test('an object that a style spreads by name is checked, on a component and on an element', async () => {
    const soft = "{ filter: 'blur(3px)', userSelect: 'none' }";
    for (const use of [
      '<Card style={{ ...soft, width: 80 }} />',
      '<pkg.Card style={[{ width: 80 }, { ...soft }]} />',
      '<List data={[1]} itemHeight={40} renderItem={() => null} style={{ ...soft, width: 80 }} />',
      '<view style={{ ...soft, width: 80 }} />',
    ]) {
      const { errors, styles } = await checkJsx(
        `import { List } from '@bake-native/react';
import * as pkg from 'some-package';
const soft = ${soft};
function Card({ style }) { return <view style={style} />; }
export default () => ${use};`,
        undefined,
        'android',
      );
      assert.deepEqual(
        errors.map((e: any) => e.subject),
        ['userSelect'],
        use,
      );
      assert.ok(
        styles.some((s: any) => s.line === 3 && s.css.includes('filter: blur(3px)')),
        use,
      );
    }
  });

  test('everything that takes a style is checked: elements, primitives, the List, controls, components', async () => {
    const style = "{ filter: 'blur(3px)', userSelect: 'none' }";
    const primitives = 'View Text Pressable Image ScrollView TextInput Switch Slider Modal Svg WebView SafeAreaView';
    const uses = [
      ...[...primitives.split(' '), 'KeyboardAvoidingView', 'ActivityIndicator'].map(
        (name) => `<Bake.${name} style={S} />`,
      ),
      '<view style={S} />',
      '<Bake.Pressable style={() => (S)} />',
      '<Bake.List data={[1]} itemHeight={40} renderItem={() => null} style={S} />',
      ...['Bake.Row', 'Bake.Host', 'Bake.Button', 'UI.Host', 'Card'].map((name) => `<${name} style={S} />`),
      'createElement(Card, { style: S })',
      'cloneElement(<Card />, { style: S })',
      '<Card {...{ style: S }} />',
    ];
    const only = { ios: ['<SwiftUI.Host style={S} />'], android: ['<UI.Row style={S} />', '<UI.Button style={S} />'] };
    for (const target of ['ios', 'android'] as const)
      for (const use of [...uses, ...only[target]]) {
        const { errors, styles } = await checkJsx(
          `import { cloneElement, createElement } from 'react';
import * as Bake from '@bake-native/react';
import * as UI from '@bake-native/react/ui';
import * as SwiftUI from '@bake-native/react/ui/swift-ui';
function Card() { return null; }
export default () => ${use.replace(/\bS\b/, style)};`,
          undefined,
          target,
        );
        assert.deepEqual(
          errors.map((e: any) => e.subject),
          ['userSelect'],
          `${target}: ${use}`,
        );
        assert.deepEqual(
          styles.map((s: any) => s.css),
          ['x { filter: blur(3px); user-select: none }'],
          `${target}: ${use}`,
        );
      }
  });

  test('a control that SwiftUI draws takes only the keys it can draw', async () => {
    const { errors } = await checkJsx(
      "import { Row } from '@bake-native/react/ui';\nexport default () => <Row style={{ filter: 'blur(3px)' }} />;",
      undefined,
      'ios',
    );
    assert.deepEqual(
      errors.map((e: any) => e.id),
      ['ui-style'],
    );
  });

  test('a value the build cannot know is passed on as unknown', async () => {
    const { errors, css } = await check('<Card style={{ filter: size }} />');
    assert.deepEqual([errors, css], [[], ['x { filter: var(--bake-computed) }']]);
    assert.deepEqual((await check("<Card style={{ filter: 'blur(3px)' }} />")).css, ['x { filter: blur(3px) }']);
  });

  test('a style the component gets from elsewhere is left to it', async () => {
    for (const value of ['style', 'size.style', 'undefined', "'width: 1px'"])
      assert.deepEqual(await check(`<Card style={${value}} />`), { errors: [], css: [] }, value);
  });

  test('the web keeps its own styles', async () => {
    assert.deepEqual(await check("<Card style={{ userSelect: 'none', filter: 'blur(3px)' }} />", 'web'), {
      errors: [],
      css: [],
    });
  });
});
