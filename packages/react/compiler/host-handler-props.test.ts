import assert from 'node:assert/strict';
import { test } from 'vitest';
import { reactChecks } from './compiler.ts';

async function check(source: string) {
  const checks = reactChecks(process.cwd(), 'android');
  // One line, every source column live, as in the identity transform before tree shaking.
  const code = "import {createElement, useMemo} from 'react';" + source.replaceAll('\n', ' ');
  const map = {
    version: 3,
    sources: ['src/App.tsx'],
    sourcesContent: [code],
    names: [],
    mappings: 'AAAA' + ',CAAC'.repeat(code.length - 1),
  };
  await checks.plugin.generateBundle.call(
    { getModuleIds: () => [], getModuleInfo: () => null },
    { dir: process.cwd() },
    { 'app.js': { type: 'chunk', fileName: 'app.js', code, map } },
  );
  return checks.errors.map((e) => e.subject);
}

test('native host event checks follow JSX and createElement prop objects, aliases and nested spreads', async () => {
  for (const expr of [
    '<bake-container {...props} />',
    "createElement('bake-container', props)",
    '<bake-container {...{...props}} />',
  ]) {
    assert.deepEqual(
      await check(`
      const original = { onClick: e => e.target.matches('x') };
      const props = original;
      export function App() { return ${expr}; }
    `),
      ['matches'],
    );
  }
});

test('last assignment wins per event while other spread handlers remain active', async () => {
  assert.deepEqual(
    await check(`
    const props = {onClick: e => e.target.matches('x'), onPointerUp: e => e.target.closest('a')};
    const other = { ...props, onClick: () => null };
    export function App() {
      return <bake-container onPointerUp={e => e.target.querySelector('a')} {...other} />;
    }
  `),
    ['closest'],
  );
  assert.deepEqual(
    await check(`
    const props = {onClick: e => e.target.matches('x')};
    export function App() { return <bake-container {...props} onClick={() => null} />; }
  `),
    [],
  );
});

test('conditional spreads do not hide a handler when one branch leaves it intact', async () => {
  assert.deepEqual(
    await check(`
    const safe = {onClick: () => null};
    export function App({enabled}) {
      return <bake-container onClick={e => e.target.matches('x')} {...(enabled ? safe : {})} />;
    }
  `),
    ['matches'],
  );
});

test('an optional spread reached through a memo or field may leave the first handler live', async () => {
  for (const overlay of [
    'useMemo(() => enabled && other, [enabled])',
    'useMemo(() => { if (enabled) return other }, [enabled])',
    'obj.override',
  ]) {
    for (const expr of [
      '<bake-container onClick={bad} {...overlay} />',
      "createElement('bake-container', {onClick: bad, ...overlay})",
    ]) {
      assert.deepEqual(
        await check(`
          const bad = e => e.target.matches('x');
          const other = { onClick: () => null };
          export function App({enabled}) {
            const obj = { override: enabled && other };
            const overlay = ${overlay};
            return ${expr};
          }
        `),
        ['matches'],
        overlay,
      );
    }
  }
});
