import assert from 'node:assert/strict';
import { test } from 'vitest';
import { buildFindings, reaching, swiftUiSuspects, withBuildSwiftUiFindings } from '../src/swift-ui-dev.ts';

const finding = (id: string, file: string, line = 1) => ({ id, file, line, column: 1, message: id });

test('a dev build suspects the files it reports SwiftUI in, and the Octane SwiftUI imports, off iOS', () => {
  const errors = [finding('ui-swift-ui-target', 'src/Menu.tsx', 3), finding('react-style', 'src/App.tsx')];
  const imports = [{ file: 'src/Menu.tsrx', line: 1, column: 1, module: '@bake-native/octane/ui/swift-ui' }];
  assert.deepEqual(swiftUiSuspects('android', errors, imports), ['src/Menu.tsx', 'src/Menu.tsrx']);
  assert.deepEqual(
    swiftUiSuspects(
      'windows',
      [finding('ui-swift-ui-target', 'src/Menu.tsx'), finding('ui-swift-ui-target', 'src/Menu.tsx', 4)],
      [],
    ),
    ['src/Menu.tsx'],
  );
  assert.deepEqual(swiftUiSuspects('ios', errors, imports), []);
  assert.deepEqual(swiftUiSuspects('mac', errors, imports), ['src/Menu.tsx', 'src/Menu.tsrx']);
  assert.deepEqual(swiftUiSuspects('android', [finding('react-style', 'src/App.tsx')], []), []);
});

test("the bake build findings replace only dev's SwiftUI target findings", () => {
  const dev = [finding('ui-swift-ui-target', 'src/Menu.tsx', 3), finding('react-style', 'src/App.tsx', 9)];
  assert.deepEqual(withBuildSwiftUiFindings(dev, []), [finding('react-style', 'src/App.tsx', 9)]);
  const build = [
    { rule: 'ui-swift-ui-target', message: 'swift', loc: { file: 'src/Other.tsx', line: 7, column: 4 } },
    // The build's other findings are its own: dev reports what it found itself.
    { rule: 'react-style', message: 'style', loc: { file: 'src/App.tsx', line: 2, column: 0 } },
  ];
  assert.deepEqual(withBuildSwiftUiFindings(dev, build), [
    finding('react-style', 'src/App.tsx', 9),
    { file: 'src/Other.tsx', line: 7, column: 5, id: 'ui-swift-ui-target', message: 'swift' },
  ]);
});

test('the findings of a build that fails, none for one that builds, and any other error rethrown', async () => {
  const errors = [{ rule: 'ui-swift-ui-target', message: 'm', loc: { file: 'a', line: 1, column: 0 } }];
  assert.deepEqual(await buildFindings(async () => {}), []);
  assert.deepEqual(
    await buildFindings(async () => {
      throw Object.assign(new Error('1 input is not supported on android'), { errors });
    }),
    errors,
  );
  await assert.rejects(
    buildFindings(async () => {
      throw new Error('bundler crashed');
    }),
    /bundler crashed/,
  );
});

test('the modules that reach a target: its importers, theirs, and itself, through cycles', () => {
  const imports = new Map([
    ['/app/App.tsx', ['/app/Screen.tsx', '/app/Other.tsx']],
    ['/app/Screen.tsx', ['/app/Menu.tsx']],
    ['/app/Menu.tsx', ['/app/Inner.tsx', '/app/Screen.tsx']],
    ['/app/Other.tsx', ['/app/util.ts']],
  ]);
  assert.deepEqual([...reaching(imports, ['/app/Menu.tsx'])].sort(), [
    '/app/App.tsx',
    '/app/Menu.tsx',
    '/app/Screen.tsx',
  ]);
  assert.deepEqual([...reaching(imports, ['/app/util.ts'])].sort(), ['/app/App.tsx', '/app/Other.tsx', '/app/util.ts']);
  assert.deepEqual([...reaching(imports, [])], []);
});
