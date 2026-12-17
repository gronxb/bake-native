import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'vitest';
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
});
