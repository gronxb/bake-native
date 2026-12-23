// The globals that our Hermes really defines, against the list the build uses. It starts
// bake_gpui_check, which the CI job signal-engine-and-rust builds; without it the test fails.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { SUPPORT, globalAllowed } from '../../packages/compiler/src/index.ts';
import { probeBakeRuntime } from '../../tools/globals-audit/probe-bake.ts';
import { repo } from '../fail-closed/fixtures.ts';

test('the Hermes globals match native-support.json', async () => {
  // Check the engine's own globals before the runtime starts. The complete
  // console API is installed by host-runtime.js, so inspect that layer too.
  const { bare, minimal } = await probeBakeRuntime({ repoRoot: repo });
  const names = bare.ownNames;
  const g = SUPPORT.globals;
  const known = (n) =>
    globalAllowed(n) ||
    g.hermesInternal.includes(n) ||
    n in g.unsupported ||
    n === 'Intl' ||
    n === '__host' ||
    n === '__bakeBaking' ||
    // Hermes built with Intl (Apple) also installs its Intl constructors as top-level globals.
    (names.includes('Intl') && ['Collator', 'DateTimeFormat', 'NumberFormat'].includes(n));
  const unlisted = names.filter((n) => !known(n));
  assert.deepEqual(unlisted, [], 'Hermes defines globals native-support.json does not classify');
  const missing = g.hermes.filter((n) => !names.includes(n));
  assert.deepEqual(missing, [], 'native-support.json allows globals this Hermes does not define');
  assert.deepEqual(minimal.entries.console.subKeys?.own, [...g.console].sort());
});
