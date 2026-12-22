import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { transform } from '../transform.js';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';
import {
  BAKE_CSS_SUPPORTED_PROPS,
  STYLE_KEY,
  UNIT_DEG,
  UNIT_POINT,
  encodeExtraInlineCss,
  encodePropsStyles,
  validateInlineStyleEntry,
  validateInlineStyleKey,
} from './style-keys.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');

function findBakeCssLintBin(): string | null {
  if (process.env.BAKE_CSS_LINT && existsSync(process.env.BAKE_CSS_LINT)) return process.env.BAKE_CSS_LINT;
  const dirs = [
    process.env.CARGO_TARGET_DIR && join(process.env.CARGO_TARGET_DIR, 'release', '.bake-tools'),
    'C:/scratch/cargo-target/x86_64-pc-windows-msvc/release/.bake-tools',
    resolve(repoRoot, 'native/rust/target/release/.bake-tools'),
  ].filter(Boolean) as string[];
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    const hit = readdirSync(dir)
      .filter((f) => f.startsWith('bake-css-lint'))
      .sort()
      .at(-1);
    if (hit) return join(dir, hit);
  }
  return null;
}

function batchLintCssDecls(bin: string, decls: string[]): Map<number, { id: string; message: string }> {
  const input = decls.map((css, i) => ({ file: `c${i}.css`, line: 1, css: `x { ${css} }` }));
  const raw = execFileSync(bin, { input: JSON.stringify(input), encoding: 'utf8' });
  const diags: { file: string; id: string; message: string }[] = JSON.parse(raw);
  const byIndex = new Map<number, { id: string; message: string }>();
  for (const d of diags) {
    if (d.id === 'css-line-clamp-overflow') continue;
    const idx = Number(d.file.slice(1, -4));
    if (!byIndex.has(idx)) byIndex.set(idx, { id: d.id, message: d.message });
  }
  return byIndex;
}

function readBakeCssSupportedPropsFromRust(): string[] {
  const propRs = readFileSync(resolve(repoRoot, 'native/rust/crates/bake-css/src/properties/prop.rs'), 'utf8');
  const shorthandsRs = readFileSync(resolve(repoRoot, 'native/rust/crates/bake-css/src/shorthands.rs'), 'utf8');
  const propNames = [...propRs.matchAll(/=\s*"([a-z0-9-]+)"/g)].map((m) => m[1]);
  const aliasesStart = propRs.indexOf('let aliases:');
  const aliasesEnd = propRs.indexOf('for &(k, v) in aliases');
  const aliases = [...propRs.slice(aliasesStart, aliasesEnd).matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
  const longhandsStart = shorthandsRs.indexOf('const LONGHANDS:');
  const longhandsEnd = shorthandsRs.indexOf('];', longhandsStart);
  const shorthands = [...shorthandsRs.slice(longhandsStart, longhandsEnd).matchAll(/\("([a-z0-9-]+)",/g)].map(
    (m) => m[1],
  );
  const isUnsupported = (raw: string) => {
    const name = raw.startsWith('-webkit-') ? raw.slice(8) : raw;
    if (name === 'mask-type') return false;
    if (name === 'mask' || name.startsWith('mask-')) return true;
    if (name === 'list-style' || name.startsWith('list-style-')) return true;
    return [
      'user-select',
      'caret-color',
      'float',
      'mix-blend-mode',
      'border-collapse',
      'border-spacing',
      'caption-side',
      'table-layout',
      'vertical-align',
    ].includes(name);
  };
  return [...new Set([...propNames, ...aliases, ...shorthands])].filter((n) => !isUnsupported(n)).sort();
}

describe('inline-style-contract SSOT', () => {
  it('stays 1:1 synchronized with bake-css Rust supported properties (zero drift)', () => {
    const expected = readBakeCssSupportedPropsFromRust();
    expect([...BAKE_CSS_SUPPORTED_PROPS].sort()).toEqual(expected);
  });

  it('keeps validateInlineStyleEntry 100% consistent with runtime encodePropsStyles(checked: true)', () => {
    const cases: [string, unknown, boolean][] = [
      ['width', 120, true],
      ['width', '50%', true],
      ['width', 'auto', true],
      ['backgroundColor', '#2563eb', true],
      ['backgroundColor', 'maroon', true],
      ['flexDirection', 'row', true],
      ['isolation', 'isolate', true],
      ['boxShadow', '0px 1px 4px rgba(0,0,0,0.2)', true],
      ['gridTemplateColumns', 'repeat(2, 1fr)', true],
      ['transform', transform().translate(10, 20), true],
      ['transform', transform().scale(2).translate(10, 0), true],
      ['transform', transform().translate(10, 0).rotate(45).translate(10, 0), true],
      ['transform', [{ skewX: '15deg' }, { skewY: '20deg' }], true],
      ['transform', 'scale(2) translate(10px, 0)', true],
      ['transform', 'none', true],
      ['transform', 'rotate(100grad)', true],
      ['transform', 'translate(10px, 0) perspective(500px)', false],
      ['transform', 'translate(10px, 0) garbage', false],
      ['textDecoration', 'underline line-through', true],
      ['--token', '12px', true],
      ['backgroudColor', 'red', false],
      ['backgroudColor', 'var(--x)', false],
      ['userSelect', 'none', false],
      ['gridTemplateColumns', '1fr 1fr', false],
      ['justifyItems', 'center', false],
      ['outlineStyle', 'dashed', false],
      ['rotate', '45deg', false],
      ['maxWidth', 'none', false],
      ['width', Number.NaN, false],
      ['width', Number.POSITIVE_INFINITY, false],
      ['width', 'px', false],
      ['textDecoration', 'wavy', false],
      ['display', 'toString', false],
      ['flexDirection', 123, false],
      ['fontWeight', 'boldish', false],
      ['--bad', 'color(rec2020 1 0 0)', false],
    ];

    for (const [key, value, shouldPass] of cases) {
      const err = validateInlineStyleEntry(key, value);
      if (shouldPass) {
        expect(err, `${key}: ${String(value)}`).toBeNull();
        expect(() => encodePropsStyles({ style: { [key]: value } }, { checked: true })).not.toThrow();
      } else {
        expect(err, `${key}: ${String(value)}`).not.toBeNull();
        expect(() => encodePropsStyles({ style: { [key]: value } }, { checked: true })).toThrow();
      }
    }
  });

  it('fixes the 3 empirically probed silent corruptions (grad, NaN/Infinity, textDecoration wavy)', () => {
    // 1. 100grad = 90deg (not 100rad!)
    const rot = encodePropsStyles({ style: { transform: 'rotate(100grad)' } }, { checked: true });
    expect(rot.get(STYLE_KEY.rotate)).toEqual({ value: 90, unit: UNIT_DEG });
    expect(() => encodePropsStyles({ style: { transform: 'rotate(45degbogus)' } }, { checked: true })).toThrow();

    // 2. width: NaN / Infinity never corrupt Doc
    expect(() => encodePropsStyles({ style: { width: Number.NaN } }, { checked: true })).toThrow(/width/);
    expect(() => encodePropsStyles({ style: { width: Number.POSITIVE_INFINITY } }, { checked: true })).toThrow(/width/);
    const prodNan = encodePropsStyles(
      { style: { width: Number.NaN, height: Number.POSITIVE_INFINITY, opacity: 0.8 } },
      { checked: false },
    );
    expect(prodNan.has(STYLE_KEY.width)).toBe(false);
    expect(prodNan.has(STYLE_KEY.height)).toBe(false);
    expect(prodNan.get(STYLE_KEY.opacity)).toEqual({ value: 0.8, unit: UNIT_POINT });

    // 3. textDecoration: 'wavy' never silently encodes as 0 (none)
    expect(() => encodePropsStyles({ style: { textDecoration: 'wavy' } }, { checked: true })).toThrow(/textDecoration/);
    const prodWavy = encodePropsStyles({ style: { textDecoration: 'wavy', fontSize: 16 } }, { checked: false });
    expect(prodWavy.has(STYLE_KEY.textDecoration)).toBe(false);
    expect(prodWavy.get(STYLE_KEY.fontSize)).toEqual({ value: 16, unit: UNIT_POINT });
    expect(
      encodePropsStyles({ style: { textDecoration: 'none' } }, { checked: true }).get(STYLE_KEY.textDecoration),
    ).toEqual({
      value: 0,
      unit: UNIT_POINT,
    });
  });

  it('ignores ONLY the single invalid declaration in production without crashing or poisoning frozen cache', () => {
    const mixed = Object.freeze({
      width: 120,
      backgroudColor: 'red',
      height: 48,
      textDecoration: 'wavy',
      opacity: 0.5,
    });
    const prod = encodePropsStyles({ style: mixed }, { checked: false });
    expect(prod.get(STYLE_KEY.width)).toEqual({ value: 120, unit: UNIT_POINT });
    expect(prod.get(STYLE_KEY.height)).toEqual({ value: 48, unit: UNIT_POINT });
    expect(prod.get(STYLE_KEY.opacity)).toEqual({ value: 0.5, unit: UNIT_POINT });
    expect(prod.has(STYLE_KEY.textDecoration)).toBe(false);

    // Must not cache the dirty frozen result and bypass dev throwing on the same object
    expect(() => encodePropsStyles({ style: mixed }, { checked: true })).toThrow(/backgroudColor/);
  });

  it('routes writtenView isolation and style.js boxShadow through extra-css and rejects unknown var() keys', () => {
    expect(encodeExtraInlineCss({ isolation: 'isolate', width: 100 })).toBe('isolation:isolate;');
    expect(encodeExtraInlineCss({ boxShadow: '0px 1px 4px rgba(0,0,0,0.2)', width: 100 })).toBe(
      'box-shadow:0px 1px 4px rgba(0,0,0,0.2);',
    );
    expect(encodeExtraInlineCss({ backgroudColor: 'var(--bg)' })).toBe('');
    expect(validateInlineStyleKey('backgroudColor')?.id).toBe('inline-style-property');
    expect(validateInlineStyleKey('gridTemplateColumns')?.id).toBe('inline-style-unencodable');
    expect(validateInlineStyleKey('isolation')).toBeNull();
    expect(validateInlineStyleKey('boxShadow')).toBeNull();
  });

  it('delegates CSS-text (extra-css) validation to host __bn.lintInlineStyle in dev without duplicating bake-css in JS', () => {
    const seen: string[] = [];
    const bn = createMockHost({
      lintInlineStyle(cssText: string) {
        seen.push(cssText);
        if (cssText.includes('banana') || cssText.includes('1ff')) {
          return `\`${cssText}\` is not supported on native targets (css-value).`;
        }
        return null;
      },
    });
    const session = createSignalSession(bn);
    const root = { dispatchEvent() {} };
    const elFn = (id: number) => ({ id });

    // Valid CSS-text values pass cleanly through __bn.lintInlineStyle
    session.applyBatch(
      {
        commands: [
          {
            op: 'create',
            id: 1,
            type: 'View',
            props: { style: { boxShadow: '0 2px 4px rgba(0,0,0,0.2)', isolation: 'isolate' } },
          },
          { op: 'insert', id: 1, parent: null },
        ],
      },
      root,
      elFn,
    );
    expect(seen.at(-1)).toBe('box-shadow:0 2px 4px rgba(0,0,0,0.2);isolation:isolate;');

    // Invalid CSS-text values throw with bake-css's diagnostic in dev
    expect(() =>
      session.applyBatch(
        { commands: [{ op: 'update', id: 1, props: { style: { boxShadow: 'banana' } } }] },
        root,
        elFn,
      ),
    ).toThrow(/css-value/);

    expect(() =>
      session.applyBatch(
        { commands: [{ op: 'update', id: 1, props: { style: { gridTemplateColumns: 'repeat(2, 1ff)' } } }] },
        root,
        elFn,
      ),
    ).toThrow(/css-value/);
  });

  it('matches Rust bake-css parser decisions 1:1 across fast-path and CSS-text inline properties', () => {
    const bin = findBakeCssLintBin();
    if (!bin) return;

    // 1. Fast-path properties: JS dev validation (validateInlineStyleEntry) === Rust bake-css-lint
    const fastPathPairs: [string, string, string, boolean][] = [
      ['width', '120px', 'width: 120px', true],
      ['width', '50%', 'width: 50%', true],
      ['width', 'auto', 'width: auto', true],
      ['width', 'px', 'width: px', false],
      ['height', '2rem', 'height: 2rem', true],
      ['height', '12zz', 'height: 12zz', false],
      ['backgroundColor', '#2563eb', 'background-color: #2563eb', true],
      ['backgroundColor', 'maroon', 'background-color: maroon', true],
      ['backgroundColor', 'notacolor', 'background-color: notacolor', false],
      ['flexDirection', 'row', 'flex-direction: row', true],
      ['flexDirection', 'diagonal', 'flex-direction: diagonal', false],
      ['alignItems', 'center', 'align-items: center', true],
      ['alignItems', 'middle', 'align-items: middle', false],
      ['justifyContent', 'space-between', 'justify-content: space-between', true],
      ['justifyContent', 'invalid-jc', 'justify-content: invalid-jc', false],
      ['position', 'sticky', 'position: sticky', true],
      ['position', 'floating', 'position: floating', false],
      ['overflow', 'hidden', 'overflow: hidden', true],
      ['overflow', 'spill', 'overflow: spill', false],
      ['borderStyle', 'solid', 'border-style: solid', true],
      ['borderStyle', 'zigzag', 'border-style: zigzag', false],
      ['objectFit', 'cover', 'object-fit: cover', true],
      ['objectFit', 'stretch-bad', 'object-fit: stretch-bad', false],
      ['fontWeight', '700', 'font-weight: 700', true],
      ['fontWeight', 'boldish', 'font-weight: boldish', false],
      ['textDecoration', 'underline', 'text-decoration: underline', true],
      ['textDecoration', 'banana', 'text-decoration: banana', false],
      ['textDecorationLine', 'wavy', 'text-decoration-line: wavy', false],
      ['textAlign', 'center', 'text-align: center', true],
      ['textAlign', 'diagonal', 'text-align: diagonal', false],
      ['visibility', 'hidden', 'visibility: hidden', true],
      ['visibility', 'invisible', 'visibility: invisible', false],
      ['whiteSpace', 'nowrap', 'white-space: nowrap', true],
      ['whiteSpace', 'squeeze', 'white-space: squeeze', false],
      ['gridAutoFlow', 'row dense', 'grid-auto-flow: row dense', true],
      ['gridAutoFlow', 'spiral', 'grid-auto-flow: spiral', false],
    ];
    const fastRust = batchLintCssDecls(
      bin,
      fastPathPairs.map(([, , css]) => css),
    );
    for (let i = 0; i < fastPathPairs.length; i++) {
      const [key, val, css, expectedOk] = fastPathPairs[i];
      const jsOk = validateInlineStyleEntry(key, val) === null;
      const rustOk = !fastRust.has(i);
      expect(rustOk, `Rust bake-css on ${css}`).toBe(expectedOk);
      expect(jsOk, `JS vs Rust parity on ${key}: ${val}`).toBe(rustOk);
    }

    // 2. CSS-text (extra-css) properties: JS delegates directly to bake-css, so live Signal commit === Rust bake-css
    const extraPairs: [string, unknown, boolean][] = [
      ['boxShadow', '0 2px 4px rgba(0,0,0,0.2)', true],
      ['boxShadow', 'inset 0 1px 2px #000, 0 4px 12px rgba(0,0,0,0.15)', true],
      ['boxShadow', 'banana', false],
      ['isolation', 'isolate', true],
      ['isolation', 'auto', true],
      ['isolation', 'banana', false],
      ['gridTemplateColumns', 'repeat(2, 1fr)', true],
      ['gridTemplateColumns', 'repeat(2, 1ff)', false],
      ['background', 'linear-gradient(90deg, #000, #fff)', true],
      ['backgroundImage', 'linear-gradient(to right, red, blue)', true],
      ['backgroundImage', 'banana', false],
      ['backgroundRepeat', 'no-repeat', true],
      ['backgroundRepeat', 'banana', false],
      ['backgroundSize', 'cover', true],
      ['backgroundSize', 'banana', false],
      ['backgroundPosition', 'center top', true],
      ['backgroundPosition', 'banana', false],
      ['touchAction', 'pan-y', true],
      ['touchAction', 'banana', false],
      ['fontVariantNumeric', 'tabular-nums', true],
      ['fontVariantNumeric', 'banana', false],
      ['WebkitLineClamp', 2, true],
      ['WebkitLineClamp', -1, false],
      ['WebkitBoxOrient', 'vertical', true],
      ['WebkitBoxOrient', 'banana', false],
      ['transition', 'opacity 200ms ease', true],
      ['transition', 'banana', false],
      ['animationDuration', '300ms', true],
      ['animationDuration', 'banana', false],
      ['accentColor', '#2563eb', true],
      ['accentColor', 'banana', false],
    ];
    const emitted = extraPairs.map(([k, v]) => encodeExtraInlineCss({ [k]: v }));
    const extraRust = batchLintCssDecls(bin, emitted);
    const bn = createMockHost({
      lintInlineStyle(cssText: string) {
        const idx = emitted.indexOf(cssText);
        return idx >= 0 ? (extraRust.get(idx)?.message ?? null) : null;
      },
    });
    const session = createSignalSession(bn);
    const root = { dispatchEvent() {} };
    const elFn = (id: number) => ({ id });
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'View', props: {} },
          { op: 'insert', id: 1, parent: null },
        ],
      },
      root,
      elFn,
    );
    for (let i = 0; i < extraPairs.length; i++) {
      const [k, v, expectedOk] = extraPairs[i];
      expect(emitted[i], `${k}: ${String(v)} emitted extraCss`).not.toBe('');
      const rustOk = !extraRust.has(i);
      expect(rustOk, `Rust bake-css on ${emitted[i]}`).toBe(expectedOk);
      if (rustOk) {
        expect(
          () => session.applyBatch({ commands: [{ op: 'update', id: 1, props: { style: { [k]: v } } }] }, root, elFn),
          `dev Signal commit accepts ${k}: ${String(v)}`,
        ).not.toThrow();
      } else {
        expect(
          () => session.applyBatch({ commands: [{ op: 'update', id: 1, props: { style: { [k]: v } } }] }, root, elFn),
          `dev Signal commit rejects ${k}: ${String(v)}`,
        ).toThrow();
      }
    }
  });
});
