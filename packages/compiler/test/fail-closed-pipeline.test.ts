import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  FAIL_CLOSED_RULES,
  formatCodeFrame,
  formatDiagnosticSummary,
  formatRuleCatalog,
  formatRuleExplanation,
  lookupFailClosedRule,
  runDiagnosticPipeline,
} from '../src/index.ts';

describe('fail-closed rule registry and diagnostic pipeline', () => {
  test('resolves exact rules, parameterized prefix families, and formats catalog/explanations', () => {
    assert.ok(FAIL_CLOSED_RULES.length >= 40);
    assert.equal(lookupFailClosedRule('global-performance').category, 'global-members');
    assert.equal(lookupFailClosedRule('global-window').category, 'globals');
    assert.equal(lookupFailClosedRule('css-filter-function').category, 'css');
    assert.equal(lookupFailClosedRule('element-iframe').category, 'markup');
    assert.equal(lookupFailClosedRule('event-onMouse').category, 'events');
    assert.equal(lookupFailClosedRule('node-builtin-import').category, 'imports');
    assert.equal(lookupFailClosedRule('element-ref-member').category, 'dom-elements');

    const catalogText = formatRuleCatalog();
    assert.match(catalogText, /BakeNative Fail-Closed Rules/);
    assert.match(catalogText, /global-performance/);
    assert.match(catalogText, /element-ref-member/);

    const catalogJson = JSON.parse(formatRuleCatalog({ category: 'global-members', json: true }));
    assert.ok(catalogJson.rules.length >= 10);
    assert.ok(catalogJson.rules.every((r: any) => r.category === 'global-members'));

    const explanation = formatRuleExplanation('global-performance');
    assert.match(explanation, /User Timing/);
    assert.match(explanation, /Allowed \(16\):\n  now, timeOrigin, mark, measure/);

    const explanationJson = JSON.parse(formatRuleExplanation('global-url-member', { json: true }));
    assert.equal(explanationJson.category, 'global-members');
    assert.ok(explanationJson.allowlist.includes('parse'));
  });

  test('allows a global where it is read, when the finding stands at a use in another file', () => {
    const texts: Record<string, string> = {
      'lib.js': '// bake-allow global-unknown\nexport const f = () => globalThis.fonts;',
      'app.js': 'f().add(1);',
    };
    const run = (line: number) =>
      runDiagnosticPipeline(
        [
          {
            file: 'app.js',
            line: 1,
            column: 1,
            id: 'global-unknown',
            message: 'used without a check',
            readAt: { file: 'lib.js', line },
          },
        ],
        { root: '/', target: 'ios', readFile: (p) => texts[p.replaceAll('\\', '/').split('/').at(-1)!] },
      );
    assert.equal(run(2).suppressed.length, 1);
    assert.equal(run(2).ok, true);
    assert.equal(run(4).ok, false);
  });

  test('normalizes, deduplicates, audits bake-allow suppressions, and formats code frames', () => {
    const appSource = [
      'export function App() {',
      '  performance.memory;',
      '  // bake-allow global-window',
      '  window.open();',
      '  return <bake-container />;',
      '}',
    ].join('\n');
    const readFile = (p: string) => (p.replaceAll('\\', '/').endsWith('/src/App.tsx') ? appSource : '');
    const result = runDiagnosticPipeline(
      [
        {
          file: 'src/App.tsx',
          line: 2,
          column: 15,
          id: 'global-performance',
          subject: 'performance.memory',
          message:
            'performance.memory is not supported on native targets: performance.memory is a non-standard Chromium-only property. Instead: remove it (global-performance).',
        },
        // Duplicate should collapse
        {
          file: 'src/App.tsx',
          line: 2,
          column: 15,
          id: 'global-performance',
          subject: 'performance.memory',
          message:
            'performance.memory is not supported on native targets: performance.memory is a non-standard Chromium-only property. Instead: remove it (global-performance).',
        },
        // Suppressed by bake-allow comment on line 3
        {
          file: 'src/App.tsx',
          line: 4,
          column: 3,
          id: 'global-window',
          subject: 'window',
          message: 'the global `window` is not supported on native targets (global-window).',
        },
      ],
      { root: '/app', target: 'ios', readFile },
    );

    assert.equal(result.ok, false);
    assert.equal(result.diagnostics.length, 1);
    assert.equal(result.diagnostics[0].rule, 'global-performance');
    assert.equal(result.diagnostics[0].category, 'global-members');
    assert.equal(result.suppressed.length, 1);
    assert.equal(result.suppressed[0].rule, 'global-window');
    assert.deepEqual(result.byCategory, { 'global-members': 1 });
    assert.deepEqual(result.byRule, { 'global-performance': 1 });
    assert.equal(result.filesAffected, 1);

    const frame = formatCodeFrame(appSource, 2, 15, 'performance.memory');
    assert.ok(frame);
    assert.match(frame, /2 \|   performance\.memory;/);
    assert.match(frame, /\^\^\^\^\^\^/);

    const summary = formatDiagnosticSummary(result, { root: '/app', codeFrames: true, readFile });
    assert.match(summary, /\[ios\] 1 fail-closed error across 1 file/);
    assert.match(summary, /Partial Global Members: 1/);
    assert.match(summary, /Suppressed via bake-allow: 1/);
    assert.match(summary, /performance\.memory/);
  });
});
