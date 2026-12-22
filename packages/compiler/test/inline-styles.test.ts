import { describe, expect, it } from 'vitest';
import { inlineStyleIssues, markupIssues, parseSync, styleCss } from '../src/index.ts';

function parseExpr(exprCode: string) {
  const { program } = parseSync('test.tsx', `const _x = (${exprCode});`);
  return (program.body[0] as any).declarations[0].init;
}

describe('inlineStyleIssues (build-time SSOT)', () => {
  it('accepts encodable inline objects, CSS strings, Transform calls, and CSS function template prefixes', () => {
    expect(
      inlineStyleIssues(
        parseExpr(`{
          width: 120,
          height: '50%',
          backgroundColor: 'maroon',
          isolation: 'isolate',
          boxShadow: '0px 1px 4px rgba(0,0,0,0.2)',
          transform: 'rotate(100grad)',
          gridTemplateColumns: 'repeat(2, 1fr)',
          '--gap': '8px',
        }`),
      ),
    ).toEqual([]);

    expect(
      inlineStyleIssues(parseExpr('`repeat(${cols}, 1fr)` && { gridTemplateColumns: `repeat(${cols}, 1fr)` }')),
    ).toEqual([]);

    expect(inlineStyleIssues(parseExpr(`"width: 100px; background-color: aqua; isolation: isolate"`))).toEqual([]);
  });

  it('rejects unknown properties, unencodable bake-css properties, and invalid/non-finite values', () => {
    const findings = inlineStyleIssues(
      parseExpr(`{
        backgroudColor: 'red',
        gridTemplateColumns: '1fr 1fr',
        width: NaN,
        height: Infinity,
        textDecoration: 'wavy',
        userSelect: 'none',
        backgroudColorVar: \`var(--x-\${id})\`,
      }`),
    );
    const bySubject = Object.fromEntries(findings.map((f) => [f.subject, f.id]));
    expect(bySubject).toEqual({
      backgroudColor: 'inline-style-property',
      gridTemplateColumns: 'inline-style-unencodable',
      width: 'inline-style-value',
      height: 'inline-style-value',
      textDecoration: 'inline-style-value',
      userSelect: 'inline-style-property',
      backgroudColorVar: 'inline-style-property',
    });
  });

  it('inspects style arrays, conditionals, and Pressable function styles', () => {
    const findings = inlineStyleIssues(
      parseExpr(
        `({ pressed }) => [{ width: 100 }, pressed && { backgroudColor: 'red' }, ok ? { maxWidth: 'none' } : { opacity: 1 }]`,
      ),
    );
    expect(findings.map((f) => `${f.subject}:${f.id}`)).toEqual([
      'backgroudColor:inline-style-property',
      'maxWidth:inline-style-value',
    ]);
  });
});

describe('markupIssues inline style checks on Octane bundles', () => {
  it('checks inline styles on lowered host plans AND non-lowered Octane primitives (View/Pressable/ScrollView)', () => {
    const code = `
      const View = defineUniversalComponent('native', function BakeNativeContainerNative(p) { return p; });
      const Pressable = defineUniversalComponent('native', function Pressable(p) { return p; });
      const ScrollView = defineUniversalComponent('native', function ScrollView(p) { return p; });
      const p0 = defineUniversalHostPlan('native', {
        kind: 'host',
        type: 'bake-container',
        props: { style: 'grid-template-columns: 1fr 1fr' },
        bindings: [['style', 0]],
      });
      function App() {
        mount(p0, [{ backgroudColor: 'red' }]);
        render('native', View, props([['set', 'style', { width: NaN }]]));
        render('native', Pressable, props([['set', 'style', ({ pressed }) => ({ textDecoration: pressed ? 'wavy' : 'underline' })]]));
        render('native', ScrollView, props([['set', 'contentContainerStyle', { outlineStyle: 'dashed' }]]));
      }
    `;
    const { program } = parseSync('bundle.js', code);
    const native = markupIssues(program, 'ios', { code });
    const inlineFindings = native.issues.filter((i) => i.id.startsWith('inline-style-'));
    expect(inlineFindings.map((i) => `${i.tag}:${i.subject}:${i.id}`)).toEqual([
      'bake-container:backgroudColor:inline-style-property',
      'bake-container:gridTemplateColumns:inline-style-unencodable',
      'View:width:inline-style-value',
      'Pressable:textDecoration:inline-style-value',
      'ScrollView:outlineStyle:inline-style-unencodable',
    ]);

    // Web builds must not emit native inline-style errors
    const web = markupIssues(program, 'web', { code });
    expect(web.issues.filter((i) => i.id.startsWith('inline-style-'))).toEqual([]);
  });

  it('does not flag SVG presentation inline styles on <svg> host plans', () => {
    const code = `
      const p0 = defineUniversalHostPlan('native', {
        kind: 'host',
        type: 'svg',
        bindings: [['style', 0]],
      });
      function App() {
        mount(p0, [{ fillOpacity: 0.8, opacity: 0.5 }]);
      }
    `;
    const { program } = parseSync('svg-bundle.js', code);
    const native = markupIssues(program, 'ios', { code });
    expect(native.issues.filter((i) => i.id.startsWith('inline-style-'))).toEqual([]);
  });

  it('emits styleCss across arrays/conditionals/functions for bake-css-lint and rejects invalid fast-path background', () => {
    const findings = inlineStyleIssues(
      parseExpr(`{
        background: 'banana',
      }`),
    );
    expect(Object.fromEntries(findings.map((f) => [f.subject, f.id]))).toEqual({
      background: 'inline-style-value',
    });

    const css = styleCss(
      parseExpr(
        `({ pressed }) => [{ paddingHorizontal: 12 }, pressed && { boxShadow: 'banana' }, ok ? { isolation: 'banana' } : { gridTemplateColumns: 'repeat(2, 1ff)' }]`,
      ),
    );
    expect(css).toBe(
      'x { padding-left: 12px; padding-right: 12px; box-shadow: banana; isolation: banana; grid-template-columns: repeat(2, 1ff) }',
    );
  });
});
