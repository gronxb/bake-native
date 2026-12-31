import { BAKE_CSS_SUPPORTED_PROPS, encodeExtraInlineCss } from '@bake-native/core/host';
import { describe, expect, it } from 'vitest';
import { inlineStyleIssues, markupIssues, parseSync, styleCss } from '../src/index.ts';

function parseExpr(exprCode: string) {
  const { program } = parseSync('test.tsx', `const _x = (${exprCode});`);
  return (program.body[0] as any).declarations[0].init;
}

describe('inlineStyleIssues (build-time SSOT)', () => {
  it('checks SVG declarations at their authored offsets only with explicit SVG context', () => {
    const style = parseExpr("{ opacity: 1, filter: 'blur(3px)' }");
    expect(inlineStyleIssues(style)).toEqual([]);
    expect(inlineStyleIssues(style, {})).toEqual([]);
    const errors = inlineStyleIssues(style, {}, { svgTag: 'path' });
    expect(errors).toEqual([
      {
        id: 'svg-css',
        subject: 'filter',
        message: expect.stringContaining('SVG <path>'),
        start: 'const _x = ({ opacity: 1, '.length,
      },
    ]);
    expect(inlineStyleIssues(parseExpr("{ fillOpacity: 0.8, filter: 'none' }"), {}, { svgTag: 'svg' })).toEqual([]);
  });

  it('accepts encodable inline objects, CSS strings, Transform calls, and CSS function template prefixes', () => {
    expect(
      inlineStyleIssues(
        parseExpr(`{
          width: 120,
          height: '50%',
          maxWidth: 'none',
          backgroundColor: 'maroon',
          border: '1px solid #d1d1d6',
          transformOrigin: 'center',
          gap: '8px 16px',
          filter: 'blur(4px)',
          backdropFilter: 'blur(8px)',
          isolation: 'isolate',
          boxShadow: '0px 1px 4px rgba(0,0,0,0.2)',
          transform: 'rotate(100grad)',
          gridTemplateColumns: '1fr 2fr',
          placeItems: 'center',
          outlineStyle: 'solid',
          justifyItems: 'center',
          rotate: '45deg',
          '--gap': '8px',
        }`),
      ),
    ).toEqual([]);

    expect(
      inlineStyleIssues(parseExpr('`repeat(${cols}, 1fr)` && { gridTemplateColumns: `repeat(${cols}, 1fr)` }')),
    ).toEqual([]);

    expect(inlineStyleIssues(parseExpr(`"width: 100px; background-color: aqua; isolation: isolate"`))).toEqual([]);
  });

  it('rejects unknown/unsupported properties, @container inline properties (#366), and invalid non-string values', () => {
    const findings = inlineStyleIssues(
      parseExpr(`{
        backgroudColor: 'red',
        float: 'left',
        containerType: 'inline-size',
        containerName: 'card',
        width: NaN,
        height: Infinity,
        userSelect: 'none',
        backgroudColorVar: \`var(--x-\${id})\`,
      }`),
    );
    const bySubject = Object.fromEntries(findings.map((f) => [f.subject, f.id]));
    expect(bySubject).toEqual({
      backgroudColor: 'inline-style-property',
      float: 'inline-style-property',
      containerType: 'inline-style-property',
      containerName: 'inline-style-property',
      width: 'inline-style-value',
      height: 'inline-style-value',
      userSelect: 'inline-style-property',
      backgroudColorVar: 'inline-style-property',
    });
    const ct = findings.find((f) => f.subject === 'containerType');
    expect(ct?.message).toMatch(/@media/);
    expect(ct?.message).toMatch(/onLayout/);
  });

  it('inspects style arrays, conditionals, and Pressable function styles', () => {
    const findings = inlineStyleIssues(
      parseExpr(
        `({ pressed }) => [{ width: 100, border: '1px solid #d1d1d6' }, pressed && { backgroudColor: 'red' }, ok ? { maxWidth: NaN } : { opacity: 1 }]`,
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
        props: { style: 'user-select: none; border: 1px solid #d1d1d6' },
        bindings: [['style', 0]],
      });
      function App() {
        mount(p0, [{ backgroudColor: 'red', gridTemplateColumns: '1fr 2fr' }]);
        render('native', View, props([['set', 'style', { width: NaN }]]));
        render('native', Pressable, props([['set', 'style', ({ pressed }) => ({ containerType: pressed ? 'inline-size' : 'normal' })]]));
        render('native', ScrollView, props([['set', 'contentContainerStyle', { float: 'left' }]]));
      }
    `;
    const { program } = parseSync('bundle.js', code);
    const native = markupIssues(program, 'ios', { code });
    const inlineFindings = native.issues.filter((i) => i.id.startsWith('inline-style-'));
    expect(inlineFindings.map((i) => `${i.tag}:${i.subject}:${i.id}`)).toEqual([
      'bake-container:backgroudColor:inline-style-property',
      'bake-container:userSelect:inline-style-property',
      'View:width:inline-style-value',
      'Pressable:containerType:inline-style-property',
      'ScrollView:float:inline-style-property',
    ]);

    // Web builds must not emit native inline-style errors
    const web = markupIssues(program, 'web', { code });
    expect(web.issues.filter((i) => i.id.startsWith('inline-style-'))).toEqual([]);
  });

  // `x { container-type: … }` in the styles would be a second error, from the linter.
  it('leaves the container properties to the inline check, so one fault is one error', () => {
    const constants = `
      const styles = StyleSheet$1.create({ card: { width: 40, containerType: 'inline-size' } });
      const p0 = defineUniversalHostPlan('native', { kind: 'host', type: 'bake-container', bindings: [['style', 0]] });
      const View = defineUniversalComponent('native', function BakeNativeContainer(p) { return p; });
      const ScrollView = defineUniversalComponent('native', function ScrollView(p) { return p; });
    `;
    const on = {
      element: (style: string) => `mount(p0, [${style}]);`,
      View: (style: string) => `render('native', View, props([['set', 'style', ${style}]]));`,
      ScrollView: (style: string) =>
        `render('native', ScrollView, props([['set', 'contentContainerStyle', ${style}]]));`,
      plan: (style: string) =>
        `const p1 = defineUniversalHostPlan('native', { kind: 'host', type: 'bake-container', props: { style: ${style} } }); mount(p1, []);`,
    };
    const check = (body: string, target: string) => {
      const code = `${constants}\nfunction App() { ${body} }\nApp();`;
      const { issues, styles } = markupIssues(parseSync('bundle.js', code).program, target, { code });
      return {
        errors: issues.filter((i) => i.id.startsWith('inline-style-')).map((i) => i.subject),
        css: styles.map((s: any) => s.css),
      };
    };
    // A style as text: the property is the first, a middle, the last and the only declaration.
    const texts = [
      ['container-type: size; width: 40px; height: 9px', ['x { width: 40px; height: 9px }']],
      ['width: 40px; container-type: size; height: 9px', ['x { width: 40px; height: 9px }']],
      ['width: 40px; height: 9px; container-type: size', ['x { width: 40px; height: 9px }']],
      ['container-type: size', []],
    ] as const;
    for (const place of [on.element, on.View, on.ScrollView, on.plan]) {
      for (const [text, css] of texts)
        for (const end of ['', ';'])
          expect(check(place(`'${text}${end}'`), 'ios'), place(text + end)).toEqual({ errors: ['containerType'], css });
    }
    for (const place of [on.element, on.View, on.ScrollView]) {
      for (const [style, subject, css] of [
        [`{ containerType: 'inline-size' }`, 'containerType', []],
        [`{ width: 40, containerName: 'card' }`, 'containerName', ['x { width: 40px }']],
        [`{ container: size, width: 40 }`, 'container', ['x { width: 40px }']],
        [`styles.card`, 'containerType', ['x { width: 40px }']],
      ] as const)
        expect(check(place(style), 'ios'), place(style)).toEqual({ errors: [subject], css });
      // The browser reads the style there, and only the linter refuses it.
      expect(check(place(`{ containerType: 'inline-size' }`), 'web')).toEqual({
        errors: [],
        css: ['x { container-type: inline-size }'],
      });
    }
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

  it('emits styleCss across arrays/conditionals/functions for bake-css-lint and rejects blank background', () => {
    const findings = inlineStyleIssues(
      parseExpr(`{
        background: '',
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

describe('styleCss (what the linter reads)', () => {
  // A numeric color is an ARGB value, not CSS.
  it('writes a number as the runtime writes it, for every property the runtime sends as CSS', () => {
    const camel = (name: string) => name.replace(/^-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const names = [...BAKE_CSS_SUPPORTED_PROPS].filter((name) => !/^--|color$/.test(name)).map(camel);
    const sent = names.map((name) => [name, encodeExtraInlineCss({ [name]: 2 })]).filter(([, css]) => css);
    expect(sent.length).toBeGreaterThan(20);
    for (const [name, css] of sent)
      expect(styleCss(parseExpr(`{ ${name}: 2 }`)), name).toBe(`x { ${css.slice(0, -1).replace(':', ': ')} }`);
  });

  it.each(['aspectRatio', 'gridRowStart', 'gridRowEnd', 'gridColumnStart', 'gridColumnEnd', 'strokeWidth'])(
    'writes a number of %s, which the runtime sends as a value, without a unit',
    (name) => expect(styleCss(parseExpr(`{ ${name}: 2 }`))).toMatch(/: 2 }$/),
  );
});
