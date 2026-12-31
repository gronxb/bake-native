import { describe, expect, it } from 'vitest';
import { parseSync } from 'bake-native/compiler';
import { validateStyleProperty } from '../src/primitives.contract.js';
import { bindings, loc } from './source-bindings.ts';
import { checkReactStyle, literal } from './style-check.ts';

function runCheck(styleCode: string, opts: { component: string | null; native?: boolean; svgTag?: string }) {
  const source = `const _s = (${styleCode});`;
  const { program } = parseSync('test.tsx', source);
  const scope = bindings(program);
  const init = (program.body[0] as any).declarations[0].init;
  const errors: { id: string; subject?: string; message: string }[] = [];
  const styles: { file: string; line: number; column: number; css: string }[] = [];
  checkReactStyle(
    {
      scope,
      native: opts.native ?? true,
      file: 'test.tsx',
      source,
      loc,
      report: (_node, id, message, subject) => errors.push({ id, subject, message }),
      validateStyleProperty,
      styles,
    },
    init,
    opts.component,
    init,
    opts.svgTag,
  );
  return { errors, styles };
}

describe('packages/react/compiler/style-check', () => {
  it('extracts NaN and +/-Infinity in literal() so React primitive builds fail closed on non-finite numbers', () => {
    const { program } = parseSync('lit.ts', 'const a = NaN, b = Infinity, c = -Infinity;');
    const [a, b, c] = (program.body[0] as any).declarations.map((d: any) => literal(d.init));
    expect(Number.isNaN(a)).toBe(true);
    expect(b).toBe(Number.POSITIVE_INFINITY);
    expect(c).toBe(Number.NEGATIVE_INFINITY);

    const { errors } = runCheck('{ width: NaN, opacity: Infinity }', { component: 'View' });
    expect(errors.map((e) => `${e.subject}:${e.id}`)).toEqual(['width:react-style', 'opacity:react-style']);
  });

  it('rejects unsupported inline styles (including @container) on React native intrinsics via the shared contract', () => {
    const { errors } = runCheck(
      "{ userSelect: 'none', backgroudColor: 'red', containerType: 'inline-size', width: NaN }",
      {
        component: null,
        native: true,
      },
    );
    expect(errors.map((e) => `${e.subject}:${e.id}`)).toEqual([
      'userSelect:inline-style-property',
      'backgroudColor:inline-style-property',
      'containerType:inline-style-property',
      'width:inline-style-value',
    ]);
    expect(errors.find((e) => e.subject === 'containerType')?.message).toMatch(/@media.*onLayout/);
  });

  it('gives a container property one error: the linter gets it only where nothing here refuses it', () => {
    const style = "{ width: 40, containerType: 'inline-size' }";
    for (const [component, native, errors, css] of [
      [null, true, ['containerType:inline-style-property'], 'x { width: 40px }'],
      ['View', true, ['containerType:react-style'], 'x { width: 40px }'],
      ['View', false, ['containerType:react-style'], 'x { width: 40px }'],
      [null, false, [], 'x { width: 40px; container-type: inline-size }'],
    ] as const) {
      const found = runCheck(style, { component, native });
      expect(found.errors.map((e) => `${e.subject}:${e.id}`)).toEqual(errors);
      expect(found.styles.map((s) => s.css)).toEqual([css]);
    }
  });

  it('takes a custom property on a component and an element, and refuses a value that is no CSS text', () => {
    for (const component of ['View', 'Text', null])
      for (const native of [true, false]) {
        const { errors } = runCheck("{ '--accent': '#2563eb', '--gap': 8, '--bad': 'rgb(1', width: 'var(--gap)' }", {
          component,
          native,
        });
        // On the web the browser reads the style of an element.
        expect(errors.map((e) => e.subject)).toEqual(component || native ? ['--bad'] : []);
      }
  });

  it('reports a spread SVG declaration once and leaves it out of HTML styles', () => {
    const style = "{ ...{ filter: 'blur(3px)' }, fillOpacity: 0.8 }";
    for (const native of [true, false]) {
      const { errors, styles } = runCheck(style, { component: null, native, svgTag: 'path' });
      expect(styles).toEqual([]);
      expect(errors.map((e) => [e.id, e.subject])).toEqual(native ? [['svg-css', 'filter']] : []);
    }
  });

  it('accepts valid native intrinsic styles (including bake-css-routed inline CSS) and skips HTML-box checks on SVG and web builds', () => {
    expect(
      runCheck(
        "{ isolation: 'isolate', width: 100, border: '1px solid #d1d1d6', gap: '8px 16px', filter: 'blur(4px)', gridTemplateColumns: '1fr 2fr' }",
        {
          component: null,
          native: true,
        },
      ).errors,
    ).toEqual([]);

    expect(
      runCheck('{ fillOpacity: 0.8 }', {
        component: null,
        native: true,
        svgTag: 'path',
      }).errors,
    ).toEqual([]);

    expect(
      runCheck("{ userSelect: 'none' }", {
        component: null,
        native: false,
      }).errors,
    ).toEqual([]);
  });
});
