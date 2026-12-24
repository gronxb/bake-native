// css/<id>.css is one unsupported CSS input: `/* expect: <id> */` (optional `target: ios` or
// `target: ios, mac, web`), linted by bake-css-lint. Also: the lists generated from native-support.json.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'vitest';
import { checkStyles } from '../../packages/cli/src/css-check.ts';
import { allowed, markSource } from '../../packages/compiler/src/index.ts';
import { FIX, generated } from '../../tools/native-support.ts';
import { bake, expected, header, here } from './fixtures.ts';
import * as bakeCore from '../../packages/cli/dist/internal.js';

const { nativeTool } = bakeCore as any;
const postcss = createRequire(import.meta.resolve('vite'))('postcss');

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

/** The targets a cell of the "Error on" column names. */
function namedTargets(cell: string): string[] {
  const native = { iOS: 'ios', macOS: 'mac', Android: 'android', Windows: 'windows' };
  if (cell === 'every target, the web included') return ['web', ...Object.values(native)];
  if (cell === 'every native target') return Object.values(native);
  return cell.split(', ').map((name) => {
    const target = { Web: 'web', ...native }[name];
    assert.ok(target, `"Error on" names an unknown target: ${name}`);
    return target;
  });
}

test('the support list names the targets on which each CSS rule stops a build', () => {
  const page = generated().find(([path]) => path.endsWith('support.mdx'))![1];
  const table = page.split('\n<SupportTable').find((part) => part.includes('"Instead","Error on"]'))!;
  const rows: string[][] = [...table.matchAll(/^ {4}(\[.*\]),$/gm)].map((m) => JSON.parse(m[1]!));
  assert.ok(rows.length > 50, `${rows.length} rules in the table`);
  const rules = rows.map((row) => ({ id: row[0]!.replaceAll('`', ''), named: namedTargets(row.at(-1)!) }));

  // The check of every build (build-web.ts and the native builds) on each rule's fixture.
  const stops = new Map(rules.map(({ id }) => [id, [] as string[]]));
  const check = (sheets: { name: string; path: string; css: string }[], outside: { file: string; css: string }[]) => {
    const styles = { sheets: new Map(sheets.map((s) => [s.path, s])), sources: [], baseline: [], merges: undefined };
    const marked = sheets.map((sheet) => markSource(sheet.name, sheet.css)).join('\n');
    const inline = outside.map((source) => ({ ...source, line: 1 }));
    for (const target of ['web', 'ios', 'mac', 'android', 'windows']) {
      const errors: { id: string; file: string }[] = [];
      checkStyles({ root: join(here, 'css') }, target, () => postcss, styles as any, inline, marked, [], errors as any);
      for (const [id, targets] of stops)
        if (errors.some((e) => e.id === id && e.file === `${id}.css`)) targets.push(target);
    }
  };
  const fixtures = rules.map(({ id }) => {
    const path = join(here, 'css', `${id}.css`);
    return { id, name: `${id}.css`, path, css: readFileSync(path, 'utf8') };
  });
  const parses = (css: string) => {
    try {
      return !!postcss.parse(css);
    } catch {
      return false;
    }
  };
  check(
    fixtures.filter(({ css }) => parses(css)),
    [],
  );
  // Some rules hold only for CSS written in a component, a <style> block or an inline style: the bundler refuses
  // a stylesheet that is not CSS (css-not-declaration), and the build answers @supports in one (css-supports).
  const inComponent = fixtures.filter(({ id }) => !stops.get(id)!.length);
  check(
    [],
    inComponent.map(({ name, css }) => ({ file: name, css })),
  );
  assert.deepEqual(new Map(rules.map(({ id, named }) => [id, named])), stops);
});

test('the support list in the docs and native-globals.d.ts are generated from the current data', () => {
  for (const [path, text] of generated()) {
    assert.equal(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'), text, `${path} is out of date: run ${FIX}`);
  }
});

// Inputs the runtime accepts that are not on the support list: every global the real Hermes
// defines is either allowed or listed as unsupported, and every allowed Hermes global exists.
