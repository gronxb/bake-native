// pnpm exec vitest run packages/compiler/test/umd-wrappers.test.ts
// `self` in the wrappers of published packages (#700): a read that no native engine reaches passes,
// every other one stays refused. What an engine without `self` and `window` does is the reference.
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build, parseAst } from 'vite';
import { describe, test } from 'vitest';
import { globalIssues } from '../src/fail-closed/globals.ts';
import { FAILS, RUNS } from './umd-wrappers.ts';

/** The package as `bake build` sees it: in the bundler's own CommonJS wrapper. */
async function bundle(code: string, format: 'es' | 'cjs') {
  const result: any = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'one-package',
        resolveId: (id) => (id === 'main' ? id : id === 'package' ? '\0package.cjs' : null),
        load: (id) =>
          id === 'main' ? "import value from 'package'; console.log(value);" : id === '\0package.cjs' ? code : null,
      },
    ],
    build: { write: false, minify: false, rolldownOptions: { input: 'main', output: { format } } },
  });
  return result.output[0].code as string;
}

const refused = (code: string) => globalIssues(parseAst(code)).filter((i) => i.id === 'global-self').length > 0;
const run = (code: string) => runInNewContext(code, { console: { log() {} }, exports: {}, require: () => ({}) });

describe.each(['es', 'cjs'] as const)('bundled as %s', (format) => {
  test.each(Object.entries(RUNS))('%s runs without `self`, and passes', async (_, source) => {
    const code = await bundle(source, format);
    run(code);
    assert.equal(refused(code), false);
  });

  test.each(Object.entries(FAILS))('%s fails without `self`, and is refused', async (_, source) => {
    const code = await bundle(source, format);
    assert.throws(() => run(code), /self is not defined/);
    assert.equal(refused(code), true);
  });
});

test('a finding of another global in the same package stays', () => {
  const code = `var r = typeof globalThis !== 'undefined' ? globalThis : self; localStorage.clear(); document.title;`;
  const ids = globalIssues(parseAst(code)).map((i) => i.id);
  assert(!ids.includes('global-self'));
  assert(ids.includes('global-document'), ids.join());
});
