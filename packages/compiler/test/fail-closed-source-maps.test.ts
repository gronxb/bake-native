import assert from 'node:assert/strict';
import MagicString from 'magic-string';
import { describe, test } from 'vitest';
import { allowed, refineLine } from '../src/fail-closed/escape-hatch.ts';
import { decodeMappings, lineStartsOf, originalPosition } from '../src/fail-closed/source-maps.ts';

describe('fail-closed/source-maps and escape-hatch', () => {
  test('decodes VLQ source maps and resolves original positions', () => {
    const s = new MagicString('const a = 1;\nconst b = 2;\n');
    s.prepend('// banner\n');
    const code = s.toString();
    const map = s.generateMap({ source: 'src/app.ts', hires: true });
    const decoded = decodeMappings(map);
    const starts = lineStartsOf(code);
    const offset = code.indexOf('const b');
    const pos = originalPosition(map, decoded, starts, offset);
    assert.deepEqual(pos, { source: 'src/app.ts', line: 2, column: 0 });
    assert.equal(originalPosition({ sources: ['x.ts'] }, [[]], [0], 0), null);
  });

  test('checks bake-allow escape hatch on same line or standalone line above', () => {
    const src = [
      '// bake-allow global-window',
      'window.foo();',
      'const x = 1; // bake-allow rule-a, rule-b',
      'const y = 2;',
    ].join('\n');
    assert.equal(allowed(src, 2, 'global-window'), true);
    assert.equal(allowed(src, 2, 'other'), false);
    assert.equal(allowed(src, 3, 'rule-a'), true);
    assert.equal(allowed(src, 3, 'rule-b'), true);
    // Line 3 is not a standalone comment, so it does not allow line 4.
    assert.equal(allowed(src, 4, 'rule-a'), false);
  });

  test('refines markup finding line inside multiline opening tags', () => {
    const src = [
      'export function App() {',
      '  return (',
      '    <div',
      '      onClick={() => 1}',
      '      badProp="x"',
      '    />',
      '  );',
      '}',
    ].join('\n');
    assert.equal(refineLine(src, 3, { tag: 'div', nth: 0, id: 'attr-unsupported', subject: 'badProp' }), 5);
    assert.equal(refineLine(src, 3, { tag: 'div', nth: 0, id: 'element-unsupported', subject: 'div' }), 3);
  });
});
