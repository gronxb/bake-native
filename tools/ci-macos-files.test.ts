// The path rules of the macOS jobs against what these jobs really read: the files that their stages in
// tools/check.ts name, everything those import, and the repository paths that the native tests open.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'vitest';
import { repoRoot } from './ci-github.ts';
import { classifyParityPath } from './ci-parity-plan.ts';

const tracked = execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 1e8 })
  .split('\n')
  .filter(Boolean);
const trackedSet = new Set(tracked);
const read = (file: string) => readFileSync(join(repoRoot, file), 'utf8');
/** A tracked file, or the tracked files of a folder. */
const expand = (path: string) =>
  trackedSet.has(path) ? [path] : tracked.filter((file) => file.startsWith(`${path.replace(/\/$/, '')}/`));

/** The body of one stage in tools/check.ts. */
function stage(id: string): string {
  const source = read('tools/check.ts');
  const start = source.search(new RegExp(`^  '?${id}'?: \\(\\) =>`, 'm'));
  assert.notEqual(start, -1, `tools/check.ts has no stage ${id}`);
  const rest = source.slice(start + 1);
  const end = rest.search(/^  (?:'?[a-z-]+'?: \(\) =>|\.\.\.)/m);
  return end === -1 ? rest : rest.slice(0, end);
}

// Follow the named exports used by the framework builder without pulling in every other compiler or code generator.
function frameworkInputs(source: string): string[] {
  const inputs: string[] = [];
  for (const [, names, pkg] of source.matchAll(/import\s*\{([^{}]*)\}\s*from '@bake-native\/(compiler|codegen)'/g)) {
    const used = new Set(
      names!
        .split(',')
        .map((name) => name.trim().split(/\s+/)[0])
        .filter(Boolean),
    );
    const root = `packages/${pkg}/src`;
    const index = read(`${root}/index.ts`);
    for (const [, exports, path] of index.matchAll(/export\s*\{([^{}]*)\}\s*from '\.\/([^']+)'/g)) {
      if (exports!.split(',').some((name) => used.has(name.trim()))) inputs.push(`${root}/${path}`);
    }
  }
  return inputs;
}

/** The files a stage names and the modules they import. */
function filesOfStage(id: string): string[] {
  const seen = new Set<string>();
  const queue = [...stage(id).matchAll(/'((?:packages|tests|tools|examples|docs|native)\/[^'$]+)'/g)].flatMap(
    ([, path]) => expand(path!),
  );
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.[cm]?[jt]s$/.test(file)) continue;
    const source = read(file);
    if (id === 'apple-host') queue.push(...frameworkInputs(source));
    for (const [, target] of source.matchAll(/(?:from\s*|import\s*\(?\s*|new URL\(\s*)'(\.{1,2}\/[^']+)'/g)) {
      const path = relative(repoRoot, join(repoRoot, dirname(file), target!)).replaceAll('\\', '/');
      const found = [path, `${path}.ts`, `${path}.js`].find((name) => trackedSet.has(name));
      if (found) queue.push(found);
    }
  }
  return [...seen];
}

/** The repository files outside native/ that native sources open by a quoted path. Comments do not count. */
function filesOfNative(sources: readonly string[]): string[] {
  const path = /"(?:\.\.?\/)*((?:tests|examples|registry|docs|packages|benchmarks)\/[\w@./-]+)"/g;
  return sources.flatMap((source) =>
    read(source)
      .split('\n')
      .filter((line) => !/^\s*(?:\/\/|\*)/.test(line))
      .flatMap((line) => [...line.matchAll(path)])
      // A folder of its own crate (`tests/golden`) is no repository path.
      .filter(([, target]) => existsSync(join(repoRoot, target!)))
      // The desktop tests open one folder of parity5, its fonts.
      .flatMap(([, target]) => expand(target === 'tests/e2e/parity5' ? `${target}/fonts` : target!)),
  );
}

const native = tracked.filter(
  (file) => /\.(?:rs|swift)$/.test(file) && file.startsWith('native/') && statSync(join(repoRoot, file)).isFile(),
);
const apple = (file: string) => /^native\/(?:uikit|uikit-tests|rust\/apple)\//.test(file);

test('signal-engine-and-rust runs for every file that its tests read', () => {
  const files = [
    ...filesOfStage('signal-engine'),
    ...filesOfStage('rust'),
    // The apps that the desktop test builds.
    ...[...read('tests/native-programs/desktop-issues.test.ts').matchAll(/root: '([^']+)'/g)].flatMap(([, root]) =>
      expand(`${root}/src`),
    ),
    ...filesOfNative(native.filter((file) => !apple(file) && !file.startsWith('native/android/'))),
  ];
  assert.ok(files.length > 200, String(files.length));
  assert.deepEqual([...new Set(files)].filter((file) => !classifyParityPath(file).signalEngineAndRust).sort(), []);
});

test('apple-host runs for every file that its tests read', () => {
  const files = [
    ...filesOfStage('rust-apple'),
    ...filesOfStage('apple-host'),
    ...filesOfNative(native.filter(apple)),
    // The workflow runs the Swift tests of the registry modules.
    'tools/registry-module-tests.ts',
    ...tracked.filter((file) => /^registry\/modules\/.*(?:\/module\.json|\.swift|\.native\.ts)$/.test(file)),
    ...tracked.filter((file) => /^packages\/codegen\/src\/(?!.*\.test\.ts$)/.test(file)),
    ...filesOfNative(
      tracked.filter((file) => /^native\/rust\/crates\/bake-(?:core|css|text|svg|abi)\/src\/.+\.rs$/.test(file)),
    ),
  ];
  assert.ok(files.length > 5, String(files.length));
  assert.ok(files.includes('packages/compiler/src/bundle-compat.ts'));
  assert.ok(files.includes('packages/codegen/src/specs/swift.ts'));
  assert.deepEqual([...new Set(files)].filter((file) => !classifyParityPath(file).appleHost).sort(), []);
});

test('every file of the repository outside native/, packages/ and tools/ has a rule of its own', () => {
  const unknown = tracked.filter(
    (file) => !/^(?:native|packages|tools)\//.test(file) && classifyParityPath(file).reason.startsWith('unclassified'),
  );
  assert.deepEqual(unknown, []);
});
