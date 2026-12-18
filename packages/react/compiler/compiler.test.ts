import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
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

async function checkJsx(source: string, filename = 'src/App.tsx') {
  const checks = reactChecks(root, 'android');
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
                <ThemeContext.Consumer>{(v) => <span>{v}</span>}</ThemeContext.Consumer>
              </ReactCtx.Provider>
            </LocalCtx.Provider>
          </ThemeContext.Provider>
        );
      }
    `);
    assert.deepEqual(res.errors, []);

    // Third-party / framework package `.Provider` or `.Consumer` must still fail closed.
    const badPkg = await checkJsx(`
      import { View } from '@bake-native/react';
      import { Foo } from 'some-unsupported-pkg';
      export function App() {
        return (
          <View.Provider value={1}>
            <Foo.Consumer>{() => null}</Foo.Consumer>
          </View.Provider>
        );
      }
    `);
    assert.ok(
      badPkg.errors.filter((e) => e.id === 'react-element').length === 2,
      `expected package .Provider/.Consumer to fail closed, got: ${JSON.stringify(badPkg.errors)}`,
    );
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
          if (active) return { backdropFilter: 'blur(4px)' };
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

  test('accepts dynamic expressions in createElement and jsx calls while keeping JSX and literal checks fail-closed', async () => {
    const ok = await checkJsx(`
      import React, { createElement } from 'react';
      import { jsx } from 'react/jsx-runtime';
      function getTag(kind?: string): any { return kind ?? 'div'; }
      export function App({ cond, as, obj, rest, props }: any) {
        return createElement(
          'div',
          null,
          createElement(getTag(), { id: 'call' }, 'hello'),
          React.createElement(getTag('span'), null),
          createElement(getTag()),
          createElement(cond ? getTag('div') : getTag('span'), { id: 'cond' }),
          createElement(cond ? 'div' : getTag(), { ...rest }),
          createElement(as || getTag(), props),
          createElement((getTag()) as any, null),
          createElement(obj?.getTag?.(), null),
          jsx(getTag(), { children: 'ok' }, 'k'),
        );
      }
    `);
    assert.deepEqual(ok.errors, []);

    // Dynamic JSX tags without a call site must still fail closed.
    const badJsx = await checkJsx(`
      function getTag(): any { return 'div'; }
      export function App() {
        const Tag = getTag();
        return <Tag />;
      }
    `);
    assert.ok(
      badJsx.errors.some((e) => e.id === 'react-element'),
      `expected dynamic JSX tag to fail closed, got: ${JSON.stringify(badJsx.errors)}`,
    );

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
      function getTag(): any { return 'div'; }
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
      function getTag(): any { return 'span'; }
      export function App({ cond }: { cond: boolean }) {
        return createElement(cond ? 'div' : getTag(), { title: 'tip' });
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
  return createElement(cond ? 'div' : getTag(), { ...rest });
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

    // 1. Supported host tag ('div'): evaluated ONCE and creates a valid React element.
    let calls = 0;
    const divEl = mod.makeFromCall(
      () => {
        calls++;
        return 'div';
      },
      { id: 'box' },
      'hello',
    );
    assert.equal(calls, 1, 'getTag() must be evaluated exactly once');
    assert.equal(divEl.type, 'div');
    assert.deepEqual(divEl.props, { id: 'box', children: 'hello' });

    // 2. React function component: evaluated ONCE and accepts component-specific props.
    const MyComp = (props: any) => React.createElement('span', null, props.label);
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

    // 4. One-argument createElement(getTag()): evaluated ONCE, accepts 'div', rejects 'marquee'.
    let oneArgOkCalls = 0;
    const oneArgEl = mod.makeNoProps(() => {
      oneArgOkCalls++;
      return 'div';
    });
    assert.equal(oneArgOkCalls, 1);
    assert.equal(oneArgEl.type, 'div');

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
        return { Tag: 'span' };
      },
      { id: 'm' },
    );
    assert.equal(memberCalls, 1, 'getObj() in MemberExpression must be evaluated exactly once');
    assert.equal(memberEl.type, 'span');

    // 6. Nested createElement(getOuter(), null, createElement(getInner(), ...)): each evaluated ONCE.
    let outerCalls = 0;
    let innerCalls = 0;
    const nestedEl = mod.makeNested(
      () => {
        outerCalls++;
        return 'div';
      },
      () => {
        innerCalls++;
        return 'span';
      },
    );
    assert.equal(outerCalls, 1);
    assert.equal(innerCalls, 1);
    assert.equal(nestedEl.type, 'div');
    assert.equal(nestedEl.props.children.type, 'span');

    // 7. Compiled jsx(getTag(), props, key): evaluated ONCE and forwards key.
    let jsxTagCalls = 0;
    const jsxEl = mod.makeJsx(
      () => {
        jsxTagCalls++;
        return 'p';
      },
      { children: 'text' },
      'k-1',
    );
    assert.equal(jsxTagCalls, 1);
    assert.equal(jsxEl.type, 'p');
    assert.equal(jsxEl.key, 'k-1');
    assert.equal(jsxCalls.length, 1);

    // 8. Unsupported event/style/strict-attr on dynamically resolved host tag fails closed.
    assert.throws(
      () => mod.makeFromCall(() => 'div', { onDragStart: () => {} }, null),
      (err: any) => err instanceof TypeError && /onDragStart/.test(err.message),
    );
    assert.throws(
      () => mod.makeFromCall(() => 'div', { style: { backdropFilter: 'blur(4px)' } }, null),
      (err: any) => err instanceof TypeError && /backdropFilter/.test(err.message),
    );
    const prevBaking = (globalThis as any).__bakeBaking;
    (globalThis as any).__bakeBaking = true;
    try {
      assert.throws(
        () => mod.makeFromCall(() => 'div', { title: 'tip' }, null),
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
        return 'span';
      },
      { id: 'c1' },
    );
    assert.equal(condCalls, 0);
    assert.equal(condDiv.type, 'div');
    const condDyn = mod.makeCondSpread(
      false,
      () => {
        condCalls++;
        return 'span';
      },
      { id: 'c2' },
    );
    assert.equal(condCalls, 1);
    assert.equal(condDyn.type, 'span');
    assert.throws(
      () => mod.makeCondSpread(false, () => 'iframe', { id: 'c3' }),
      (err: any) => err instanceof TypeError && err.bakeHostErrors?.[0]?.id === 'element-iframe',
    );

    const spreadEl = mod.makeSpreadArgs(['div', { id: 's1' }, 'body']);
    assert.equal(spreadEl.type, 'div');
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
});
