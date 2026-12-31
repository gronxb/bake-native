// node --test tools/check-changeset.test.ts
// A change to what a published package ships carries a changeset (tools/check-changeset.ts).
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { majorBumps, missingChangeset, pendingMajors, publishedPackages, shipped } from './check-changeset.ts';

const packages = [
  { dir: 'packages/core', files: ['src', '!src/**/*.test.*'] },
  { dir: 'packages/cli', files: ['templates', 'dist', '!dist/internal.js'] },
  { dir: 'packages/screens', files: ['src'] },
  { dir: 'packages/nofiles', files: null },
];

test('a shipped change without a changeset is reported', () => {
  for (const path of [
    'packages/core/src/host-runtime.js',
    'packages/cli/src/fail-closed.ts',
    'packages/cli/templates/module/__NAME__.kt',
    'packages/core/package.json',
    'packages/screens/src/index.js',
    'packages/nofiles/lib/a.js',
  ]) {
    assert.deepEqual(missingChangeset([path, 'tools/x.ts'], packages), [path], path);
  }
  assert.deepEqual(missingChangeset(['packages\\cli\\cli\\main.ts'], packages), ['packages/cli/cli/main.ts']);
});

test('a changeset in the change satisfies it, the README does not', () => {
  assert.deepEqual(missingChangeset(['packages/core/src/host-runtime.js', '.changeset/brave-cats.md'], packages), []);
  assert.deepEqual(missingChangeset(['packages/core/src/host-runtime.js', '.changeset/README.md'], packages), [
    'packages/core/src/host-runtime.js',
  ]);
});

test('tests, build config, unlisted files, changelogs and other packages do not need one', () => {
  assert.deepEqual(
    missingChangeset(
      [
        'packages/core/src/signal/signal.test.ts',
        'packages/cli/tsdown.config.ts',
        'packages/cli/tsconfig.json',
        'packages/core/CHANGELOG.md',
        'packages/screens/README.md',
        'packages/screens/test/x.js',
        'packages/testing/src/index.ts',
        'packages/core-extra/x.js',
        'docs/content/docs/index.mdx',
      ],
      packages,
    ),
    [],
  );
  assert.equal(shipped('dist/internal.js', packages[1].files), false);
  assert.equal(shipped('dist/oct.js', packages[1].files), true);
});

test('the published packages are the non-private workspace packages', () => {
  const dirs = publishedPackages().map((p) => p.dir);
  assert.ok(dirs.includes('packages/core'), dirs.join(', '));
  assert.ok(!dirs.includes('packages/testing'), dirs.join(', '));
  assert.ok(!dirs.some((d) => d.startsWith('examples/') || d.startsWith('tests/')), dirs.join(', '));
});

test('a changeset that would release 1.0.0 is found, whatever its quotes', () => {
  const changeset = (bumps: string) => `---\n${bumps}\n---\n\nBreaking.\n\n---\n\ncore: major\n`;
  assert.deepEqual(majorBumps(changeset('"@bake-native/core": major\n"bake-native": minor')), ['@bake-native/core']);
  assert.deepEqual(majorBumps(changeset("'@bake-native/react': 'major'\nbake-native: major")), [
    '@bake-native/react',
    'bake-native',
  ]);
  assert.deepEqual(majorBumps(changeset('"@bake-native/core": minor')), []);
  assert.deepEqual(majorBumps('---\n---\n'), []);
});

test('no pending changeset asks for a major version', () => {
  assert.deepEqual(pendingMajors(), []);
});
