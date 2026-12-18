import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import { parseSync } from 'bake-native/compiler';
import { instrumentCheckedHost, isOptionalCall } from './checked-host-instrument.ts';

function parseCall(expr: string): any {
  const { program } = parseSync('test.tsx', expr);
  let node = program.body[0].expression;
  while (node.type === 'ChainExpression' || node.type === 'MemberExpression') {
    node = node.type === 'ChainExpression' ? node.expression : node.object;
  }
  return node;
}

describe('checked-host-instrument', () => {
  test('isOptionalCall detects optional calls and optional callee chains without crossing parentheses', () => {
    assert.equal(isOptionalCall(parseCall('createElement(Tag, props)')), false);
    assert.equal(isOptionalCall(parseCall('React.createElement(Tag, props)')), false);
    assert.equal(isOptionalCall(parseCall('(React?.createElement)(Tag, props)')), false);

    assert.equal(isOptionalCall(parseCall('createElement?.(Tag, props)')), true);
    assert.equal(isOptionalCall(parseCall('React?.createElement(Tag, props)')), true);
    assert.equal(isOptionalCall(parseCall('React?.createElement?.(Tag, props)')), true);
    assert.equal(isOptionalCall(parseCall('React?.createElement(Tag, props).key')), true);
    assert.equal(isOptionalCall(parseCall('a?.b.createElement(Tag, props)')), true);
    assert.equal(isOptionalCall(parseCall('getReact?.().createElement(Tag, props)')), true);
  });

  test('instrumentCheckedHost emits wrapCreate/wrapClone for optional calls and create/clone for direct calls', () => {
    const loc = (file: string, _source: string, offset: number) => ({ file, line: 1, column: offset + 1 });

    const directCode = 'React.createElement(getTag(), props)';
    const directOut = instrumentCheckedHost(
      directCode,
      'src/App.tsx',
      'ios',
      '/checked-host.js',
      [{ method: 'element', node: parseCall(directCode) }],
      loc,
    );
    assert.match(
      directOut.code,
      /__bakeCheckedHost\.create\("src\/App\.tsx:1:1", "ios", React\.createElement, getTag\(\), props\)/,
    );

    const optCode = 'React?.createElement(getTag(), props).key';
    const optOut = instrumentCheckedHost(
      optCode,
      'src/App.tsx',
      'ios',
      '/checked-host.js',
      [{ method: 'element', node: parseCall(optCode) }],
      loc,
    );
    assert.match(
      optOut.code,
      /__bakeCheckedHost\.wrapCreate\("src\/App\.tsx:1:1", "ios", React\?\.createElement\)\?\.\(getTag\(\), props\)\.key/,
    );

    const optCloneCode = 'React?.cloneElement(el, props)';
    const optCloneOut = instrumentCheckedHost(
      optCloneCode,
      'src/App.tsx',
      'ios',
      '/checked-host.js',
      [{ method: 'clone', node: parseCall(optCloneCode) }],
      loc,
    );
    assert.match(
      optCloneOut.code,
      /__bakeCheckedHost\.wrapClone\("src\/App\.tsx:1:1", "ios", React\?\.cloneElement\)\?\.\(el, props\)/,
    );
  });
});
