import { describe, expect, it } from 'vitest';
import { parseSync } from 'bake-native/compiler';
import { validateStyleProperty } from '../src/primitives.contract.js';
import { bindings, loc } from './source-bindings.ts';
import { checkReactStyle, literal } from './style-check.ts';

function runCheck(styleCode: string, opts: { component: string | null; native?: boolean; inSvg?: boolean }) {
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
    opts.inSvg ?? false,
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

  it('rejects unencodable inline styles on React native intrinsics via the shared contract', () => {
    const { errors } = runCheck("{ gridTemplateColumns: '1fr 1fr', backgroudColor: 'red', textDecoration: 'wavy' }", {
      component: null,
      native: true,
    });
    expect(errors.map((e) => `${e.subject}:${e.id}`)).toEqual([
      'gridTemplateColumns:inline-style-unencodable',
      'backgroudColor:inline-style-property',
      'textDecoration:inline-style-value',
    ]);
  });

  it('accepts valid native intrinsic styles and skips HTML-box checks on SVG and web builds', () => {
    expect(
      runCheck("{ isolation: 'isolate', width: 100, gridTemplateColumns: 'repeat(2, 1fr)' }", {
        component: null,
        native: true,
      }).errors,
    ).toEqual([]);

    expect(
      runCheck('{ fillOpacity: 0.8 }', {
        component: null,
        native: true,
        inSvg: true,
      }).errors,
    ).toEqual([]);

    expect(
      runCheck("{ gridTemplateColumns: '1fr 1fr' }", {
        component: null,
        native: false,
      }).errors,
    ).toEqual([]);
  });
});
