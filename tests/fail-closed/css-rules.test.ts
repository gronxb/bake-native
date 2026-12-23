// css/<id>.css is one unsupported CSS input: `/* expect: <id> */` (optional `target: ios` or
// `target: ios, mac, web`), linted by bake-css-lint. Also: the lists generated from native-support.json.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { SUPPORT, allowed, globalAllowed } from '../../packages/compiler/src/index.ts';
import { probeBakeRuntime } from '../../tools/globals-audit/probe-bake.ts';
import { FIX, generated } from '../../tools/native-support.ts';
import { bake, expected, header, here, repo } from './fixtures.ts';
import * as bakeCore from '../../packages/cli/dist/internal.js';

const { nativeTool } = bakeCore as any;

test('every CSS fixture fails with its rule (and clean.css passes)', () => {
  const files = readdirSync(join(here, 'css')).filter((f) => f.endsWith('.css'));
  const byTarget = new Map();
  for (const f of files) {
    const text = readFileSync(join(here, 'css', f), 'utf8');
    // `target: ios, mac, android` lints the fixture once per target; `web` lints it with no
    // native target.
    for (const t of (header(text, 'target') ?? 'windows').split(/[\s,]+/).filter(Boolean)) {
      if (!byTarget.has(t)) byTarget.set(t, []);
      byTarget.get(t).push({ file: f, line: 1, css: text });
    }
  }
  const lint = nativeTool('bake-css-lint');
  for (const [target, sources] of byTarget) {
    // Each file on its own, so custom properties of one fixture do not reach another.
    for (const s of sources) {
      const input = { sources: [s], ...(target === 'web' ? {} : { target }) };
      const out = JSON.parse(execFileSync(lint, { input: JSON.stringify(input), encoding: 'utf8' }));
      const ids = [...new Set(out.filter((d) => !allowed(s.css, d.line, d.id)).map((d) => d.id))].sort();
      assert.deepEqual(ids, expected(s.css), `${s.file} (${target}): ${out.map((d) => d.message).join('\n')}`);
      for (const d of out) {
        assert.match(
          d.message,
          /is not supported on native targets: .+\. Instead: .+ \(css-[a-z0-9-]+\)\.$/,
          d.message,
        );
        assert.equal(d.line >= 1 && d.column >= 1, true);
      }
    }
  }
  // Every CSS rule the lint can report on a stylesheet has a fixture.
  const features = JSON.parse(execFileSync(lint, ['--supported-features'], { encoding: 'utf8' }));
  const treeOnly = new Set([
    'css-inline-formatting',
    'css-inline-isolate',
    'css-inline-relative',
    'css-inline-percent-edge',
    'css-inline-static-position',
    'css-inline-white-space',
    // These need the element's children (tree checks at build time, not a lone stylesheet).
    'css-line-clamp-content',
    'css-text-overflow-inline',
    'css-overflow-wrap-inline',
    'css-line-clamp-align',
    'css-text-overflow-wrap',
    'css-text-overflow-bidi',
    'css-pseudo-native-control',
    'css-appearance-select',
  ]);
  for (const r of features.rules) {
    if (treeOnly.has(r.id)) continue;
    assert.ok(files.includes(`${r.id}.css`), `no fixture for ${r.id} (tests/fail-closed/css/${r.id}.css)`);
  }
});

test('the support list in the docs and native-globals.d.ts are generated from the current data', () => {
  for (const [path, text] of generated()) {
    assert.equal(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'), text, `${path} is out of date: run ${FIX}`);
  }
});

// Inputs the runtime accepts that are not on the support list: every global the real Hermes
// defines is either allowed or listed as unsupported, and every allowed Hermes global exists.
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
