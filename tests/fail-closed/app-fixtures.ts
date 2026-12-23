// The fixture apps, one test each. apps/<name>/src/App.tsrx is one unsupported input:
//   `// expect: <ids>` names the errors it must cause, `(none)` an app that must build
//   `// target: android` the target (windows when absent)
//   `// bake: yes` the first screen is baked too
// It is built with `bake build --json`, with its own native/, package.json and bake.config.ts.
// A group is one test file (apps-<group>.test.ts), so that CI can run the groups at the same time.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, test } from 'vitest';
import { FIXTURE_CHECKS } from './fixture-checks.ts';
import { buildFixture, expected, here, type FixtureResult } from './fixtures.ts';

/** The first word of the fixture names of each group. */
export const FIXTURE_GROUPS = {
  assets: ['button', 'font', 'image', 'images'],
  'first-screen': ['first', 'list', 'locale', 'safe', 'visibility'],
  globals: [
    'crypto',
    'dialogs',
    'document',
    'global',
    'intl',
    'module',
    'modules',
    'signals',
    'subpath',
    'text',
    'unresolved',
    'visual',
  ],
  markup: ['attribute', 'effects', 'element', 'escape', 'event', 'inline', 'markup', 'svg', 'ua', 'video', 'view'],
  ui: ['header', 'ui'],
} as const satisfies Record<string, readonly string[]>;

export const fixtureNames = (): string[] => readdirSync(join(here, 'apps')).sort();

function checkErrors(r: FixtureResult): void {
  for (const e of r.errors) {
    assert.ok(e.file && e.line >= 1, JSON.stringify(e));
    // @bake-native/octane/ui scope findings name their rule only.
    if (e.id.startsWith('ui-')) {
      assert.match(e.message, /\((ui-[\w-]+)\)\.$/, e.message);
      continue;
    }
    // The message ends with its rule id; rules no longer carry tracker ids.
    assert.match(e.message, /\([\w-]+\)\.$/, e.message);
    assert.equal(e.ticket, undefined);
  }
}

/** Vitest starts five concurrent tests per file. Five builds per file overload a CI runner. */
const running = new Set<Promise<unknown>>();
async function twoAtOnce<T>(build: () => Promise<T>): Promise<T> {
  while (running.size >= 2) await Promise.race(running);
  const result = build();
  running.add(result);
  try {
    return await result;
  } finally {
    running.delete(result);
  }
}

export function testFixtures(group: keyof typeof FIXTURE_GROUPS): void {
  const words: readonly string[] = FIXTURE_GROUPS[group];
  const names = fixtureNames().filter((name) => words.includes(name.split('-')[0]!));
  describe('every app fixture fails with its errors (and escape-hatches builds clean)', { timeout: 240_000 }, () => {
    // The first build alone: `bake build` runs `cargo build` for its own native tools (with its own
    // flags), and parallel cargo runs can relink a tool while another build executes it (seen as a
    // flaky fixture failure on macOS). Once built, the rest only get "Finished".
    let first: FixtureResult;
    beforeAll(async () => {
      first = await buildFixture(names[0]!);
    }, 240_000);
    for (const name of names)
      test.concurrent(name, async () => {
        const r = name === names[0] ? first : await twoAtOnce(() => buildFixture(name));
        const want = expected(r.text);
        const got = r.error ?? (r.diagnostics.join('\n') || 'the build reports no error');
        assert.deepEqual(r.ids, want, `${r.target}: ${got}`);
        assert.equal(r.ok, want.length === 0, `${r.target}: ${got}`);
        checkErrors(r);
        FIXTURE_CHECKS[name]?.(r);
      });
  });
}
