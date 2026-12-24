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
      'container',
      'container-name',
      'container-type',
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
      ['float', 'left', false],
      ['containerType', 'inline-size', false],
      ['containerName', 'card', false],
      ['container', 'card / inline-size', false],
      ['gridTemplateColumns', '1fr 1fr', true],
      ['justifyItems', 'center', true],
      ['outlineStyle', 'solid', true],
      ['rotate', '45deg', true],
      ['maxWidth', 'none', true],
      ['border', '1px solid #d1d1d6', true],
      ['transformOrigin', 'center', true],
      ['gap', '8px 16px', true],
      ['aspectRatio', '16 / 9', true],
      ['filter', 'blur(4px)', true],
      ['backdropFilter', 'blur(8px)', true],
      ['color', 'oklch(0.7 0.15 240)', true],
      ['width', Number.NaN, false],
      ['width', Number.POSITIVE_INFINITY, false],
      ['width', '', false],
      ['border', '', false],
      ['order', Number.NaN, false],
      ['flexDirection', 123, false],
      ['resizeMode', 'invalid', false],
      ['borderCurve', 'invalid', false],
      ['shadowOffset', { width: Number.NaN }, false],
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

    // 3. textDecoration: 'wavy' never silently encodes as 0 (none) in STYLE_KEY (routes to CSS text for bake-css)
    const prodWavy = encodePropsStyles({ style: { textDecoration: 'wavy', fontSize: 16 } }, { checked: false });
    expect(prodWavy.has(STYLE_KEY.textDecoration)).toBe(false);
    expect(prodWavy.get(STYLE_KEY.fontSize)).toEqual({ value: 16, unit: UNIT_POINT });
    expect(encodeExtraInlineCss({ textDecoration: 'wavy' })).toBe('text-decoration:wavy;');
    expect(
      encodePropsStyles({ style: { textDecoration: 'none' } }, { checked: true }).get(STYLE_KEY.textDecoration),
    ).toEqual({
      value: 0,
      unit: UNIT_POINT,
    });
  });

  it('fails closed on @container inline properties (containerType, containerName, container) naming @media and onLayout (#366)', () => {
    for (const [k, v] of [
      ['containerType', 'inline-size'],
      ['containerName', 'card'],
      ['container', 'card / inline-size'],
    ] as const) {
      const keyErr = validateInlineStyleKey(k);
      expect(keyErr?.id, k).toBe('inline-style-property');
      expect(keyErr?.message, k).toMatch(/@media/);
      expect(keyErr?.message, k).toMatch(/onLayout/);
      const entryErr = validateInlineStyleEntry(k, v);
      expect(entryErr?.id, k).toBe('inline-style-property');
      expect(entryErr?.message, k).toMatch(/@media/);
      expect(entryErr?.message, k).toMatch(/onLayout/);
      expect(() => encodePropsStyles({ style: { [k]: v } }, { checked: true })).toThrow(/@media.*onLayout/);
      expect(encodeExtraInlineCss({ [k]: v })).toBe('');
    }
  });

  it('preserves declaration order across families and clears old STYLE_KEY and extraCss across consecutive commits', () => {
    // All 6 Audit mixed-family cases keep zero conflicting STYLE_KEY entries
    expect(encodePropsStyles({ style: { padding: 16, paddingTop: 'env(safe-area-inset-top)' } }).size).toBe(0);
    expect(encodeExtraInlineCss({ padding: 16, paddingTop: 'env(safe-area-inset-top)' })).toBe(
      'padding:16px;padding-top:env(safe-area-inset-top);',
    );
    expect(encodePropsStyles({ style: { borderWidth: 3, border: '1px solid red' } }).size).toBe(0);
    expect(encodeExtraInlineCss({ borderWidth: 3, border: '1px solid red' })).toBe(
      'border-width:3px;border:1px solid red;',
    );
    expect(encodePropsStyles({ style: { rowGap: 4, gap: '8px 16px' } }).size).toBe(0);
    expect(encodeExtraInlineCss({ rowGap: 4, gap: '8px 16px' })).toBe('row-gap:4px;gap:8px 16px;');
    expect(encodePropsStyles({ style: { borderRadius: 8, borderTopLeftRadius: '10vmin' } }).size).toBe(0);
    expect(encodeExtraInlineCss({ borderRadius: 8, borderTopLeftRadius: '10vmin' })).toBe(
      'border-radius:8px;border-top-left-radius:10vmin;',
    );
    expect(
      encodePropsStyles({ style: { backgroundColor: 'red', background: 'linear-gradient(to right, red, blue)' } }).size,
    ).toBe(0);
    expect(encodeExtraInlineCss({ backgroundColor: 'red', background: 'linear-gradient(to right, red, blue)' })).toBe(
      'background-color:red;background:linear-gradient(to right, red, blue);',
    );

    // Consecutive commits switching numeric -> mixed CSS-text -> numeric clear stale STYLE_KEY and style attr cleanly
    const bn = createMockHost();
    const session = createSignalSession(bn);
    const root = { dispatchEvent() {} };
    const elFn = (id: number) => ({ id });
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'View', props: { style: { padding: 16, opacity: 0.9 } } },
          { op: 'insert', id: 1, parent: null },
        ],
      },
      root,
      elFn,
    );
    const node = bn.root().children[0];
    expect(node.styles.get(STYLE_KEY.paddingTop)?.value).toBe(16);
    expect(node.styles.get(STYLE_KEY.opacity)?.value).toBe(0.9);
    expect(node.attrs.has('style')).toBe(false);

    // Switch to mixed family: padding* STYLE_KEYs unset, padding family serialized in order, unrelated opacity untouched
    session.applyBatch(
      {
        commands: [{ op: 'update', id: 1, props: { style: { padding: 16, paddingTop: '10vmin', opacity: 0.9 } } }],
      },
      root,
      elFn,
    );
    expect(node.styles.has(STYLE_KEY.paddingTop)).toBe(false);
    expect(node.styles.has(STYLE_KEY.paddingRight)).toBe(false);
    expect(node.styles.get(STYLE_KEY.opacity)?.value).toBe(0.9);
    expect(node.attrs.get('style')).toBe('padding:16px;padding-top:10vmin;');

    // Switch back to plain numeric: style attr cleared and padding* restored on STYLE_KEY
    session.applyBatch(
      {
        commands: [{ op: 'update', id: 1, props: { style: { padding: 20, opacity: 0.9 } } }],
      },
      root,
      elFn,
    );
    expect(node.attrs.has('style')).toBe(false);
    expect(node.styles.get(STYLE_KEY.paddingTop)?.value).toBe(20);
    expect(node.styles.get(STYLE_KEY.opacity)?.value).toBe(0.9);
  });

  it('ignores ONLY the single invalid declaration in production without crashing or poisoning frozen cache', () => {
    const mixed = Object.freeze({
      width: 120,
      backgroudColor: 'red',
      height: 48,
      opacity: 0.5,
    });
    const prod = encodePropsStyles({ style: mixed }, { checked: false });
    expect(prod.get(STYLE_KEY.width)).toEqual({ value: 120, unit: UNIT_POINT });
    expect(prod.get(STYLE_KEY.height)).toEqual({ value: 48, unit: UNIT_POINT });
    expect(prod.get(STYLE_KEY.opacity)).toEqual({ value: 0.5, unit: UNIT_POINT });

    // Must not cache the dirty frozen result and bypass dev throwing on the same object
    expect(() => encodePropsStyles({ style: mixed }, { checked: true })).toThrow(/backgroudColor/);
  });

  it('routes all bake-css-supported inline properties and multi-token fallbacks through extra-css and rejects unknown keys', () => {
    expect(encodeExtraInlineCss({ isolation: 'isolate', width: 100 })).toBe('isolation:isolate;');
    expect(encodeExtraInlineCss({ boxShadow: '0px 1px 4px rgba(0,0,0,0.2)', width: 100 })).toBe(
      'box-shadow:0px 1px 4px rgba(0,0,0,0.2);',
    );
    expect(
      encodeExtraInlineCss({
        width: 120,
        border: '1px solid #d1d1d6',
        transformOrigin: 'center',
        gap: '8px 16px',
        borderRadius: '8px 4px',
        aspectRatio: '16 / 9',
        maxWidth: 'none',
        filter: 'blur(4px)',
        backdropFilter: 'blur(8px)',
        textShadow: '0 1px 2px rgba(0,0,0,0.3)',
        outline: '2px solid #2563eb',
        justifyItems: 'center',
        rotate: '45deg',
        gridTemplateColumns: '1fr 2fr',
        placeItems: 'center',
        tabSize: 4,
        scrollMarginTop: 16,
        overflow: 'hidden scroll',
        display: 'inline-grid',
        color: 'oklch(0.7 0.15 240)',
      }),
    ).toBe(
      'border:1px solid #d1d1d6;transform-origin:center;gap:8px 16px;border-radius:8px 4px;aspect-ratio:16 / 9;max-width:none;filter:blur(4px);backdrop-filter:blur(8px);text-shadow:0 1px 2px rgba(0,0,0,0.3);outline:2px solid #2563eb;justify-items:center;rotate:45deg;grid-template-columns:1fr 2fr;place-items:center;tab-size:4;scroll-margin-top:16px;overflow:hidden scroll;display:inline-grid;color:oklch(0.7 0.15 240);',
    );
    expect(encodePropsStyles({ style: { order: 2 } }, { checked: true }).get(STYLE_KEY.order)).toEqual({
      value: 2,
      unit: UNIT_POINT,
    });
    expect(encodeExtraInlineCss({ backgroudColor: 'var(--bg)' })).toBe('');
    expect(encodeExtraInlineCss({ userSelect: 'none' })).toBe('');
    expect(validateInlineStyleKey('backgroudColor')?.id).toBe('inline-style-property');
    expect(validateInlineStyleKey('userSelect')?.id).toBe('inline-style-property');
    expect(validateInlineStyleKey('gridTemplateColumns')).toBeNull();
    expect(validateInlineStyleKey('border')).toBeNull();
    expect(validateInlineStyleKey('outlineStyle')).toBeNull();
    expect(validateInlineStyleKey('justifyItems')).toBeNull();
    expect(validateInlineStyleKey('rotate')).toBeNull();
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

    // 1. Direct fast-path properties: valid strings encode directly into STYLE_KEY, while any
    //    unencoded string routes to extraCss where Rust bake-css is the single parser that decides.
    const directFastPairs: [string, string, string, boolean][] = [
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
      ['borderStyle', 'none', 'border-style: none', true],
      ['borderStyle', 'hidden', 'border-style: hidden', true],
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
      directFastPairs.map(([, , css]) => css),
    );
    const fastBn = createMockHost({
      lintInlineStyle(cssText: string) {
        const decl = cssText.replace(/;$/, '');
        const idx = directFastPairs.findIndex(([k, v]) => encodeExtraInlineCss({ [k]: v }).replace(/;$/, '') === decl);
        return idx >= 0 ? (fastRust.get(idx)?.message ?? null) : null;
      },
    });
    const fastSession = createSignalSession(fastBn);
    const fastRoot = { dispatchEvent() {} };
    const fastElFn = (id: number) => ({ id });
    fastSession.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'View', props: {} },
          { op: 'insert', id: 1, parent: null },
        ],
      },
      fastRoot,
      fastElFn,
    );
    for (let i = 0; i < directFastPairs.length; i++) {
      const [key, val, css, expectedOk] = directFastPairs[i];
      const rustOk = !fastRust.has(i);
      expect(rustOk, `Rust bake-css on ${css}`).toBe(expectedOk);
      if (rustOk) {
        expect(
          () =>
            fastSession.applyBatch(
              { commands: [{ op: 'update', id: 1, props: { style: { [key]: val } } }] },
              fastRoot,
              fastElFn,
            ),
          `dev Signal commit accepts ${key}: ${val}`,
        ).not.toThrow();
      } else {
        expect(
          () =>
            fastSession.applyBatch(
              { commands: [{ op: 'update', id: 1, props: { style: { [key]: val } } }] },
              fastRoot,
              fastElFn,
            ),
          `dev Signal commit rejects ${key}: ${val}`,
        ).toThrow();
      }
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
      ['border', '1px solid #d1d1d6', true],
      ['border', 'banana', false],
      ['borderTop', '2px solid #2563eb', true],
      ['transformOrigin', 'center top', true],
      ['transformOrigin', 'banana', false],
      ['gap', '8px 16px', true],
      ['borderRadius', '8px 4px', true],
      ['aspectRatio', '16 / 9', true],
      ['maxWidth', 'none', true],
      ['width', 'fit-content', true],
      ['width', '10vmin', true],
      ['color', 'oklch(0.7 0.15 240)', true],
      ['filter', 'blur(4px)', false],
      ['filter', 'blur(0)', true],
      ['filter', 'banana', false],
      ['backdropFilter', 'none', true],
      ['textShadow', '0 1px 2px rgba(0,0,0,0.3)', true],
      ['outline', '2px solid #2563eb', true],
      ['outline', 'banana', false],
      ['outlineStyle', 'solid', true],
      ['justifyItems', 'center', true],
      ['rotate', '45deg', true],
      ['gridTemplateColumns', '1fr 2fr', true],
      ['gridTemplateColumns', '1fr 1ff', false],
      ['placeItems', 'center', true],
      ['tabSize', 4, true],
      ['scrollMarginTop', 16, true],
      ['overflow', 'hidden scroll', true],
      ['display', 'inline-grid', true],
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

  it('clears stale STYLE_KEY slots and extraCss cleanly across consecutive numeric <-> CSS-text commits', () => {
    const bn = createMockHost();
    const session = createSignalSession(bn);
    const root = { dispatchEvent() {} };
    const elFn = (id: number) => ({ id });

    // Commit 1: plain numeric fast path
    session.applyBatch(
      {
        commands: [
          {
            op: 'create',
            id: 1,
            type: 'View',
            props: { style: { padding: 16, borderWidth: 3, backgroundColor: 'red', opacity: 0.9 } },
          },
          { op: 'insert', id: 1, parent: null },
        ],
      },
      root,
      elFn,
    );
    const h = session.getHandle(1);
    expect(h.styles.get(STYLE_KEY.paddingTop)).toEqual({ value: 16, unit: UNIT_POINT });
    expect(h.styles.get(STYLE_KEY.borderWidth)).toEqual({ value: 3, unit: UNIT_POINT });
    expect(h.styles.get(STYLE_KEY.backgroundColor)).toEqual({ value: 0xffff0000, unit: UNIT_POINT });
    expect(h.styles.get(STYLE_KEY.opacity)).toEqual({ value: 0.9, unit: UNIT_POINT });
    expect(h.attrs.get('style')).toBeUndefined();

    // Commit 2: switch families to mixed numeric + CSS-text — old STYLE_KEY slots must clear, unrelated opacity stays
    session.applyBatch(
      {
        commands: [
          {
            op: 'update',
            id: 1,
            props: {
              style: {
                padding: 16,
                paddingTop: '10vmin',
                borderWidth: 3,
                border: '1px solid red',
                backgroundColor: 'red',
                background: 'linear-gradient(to right, red, blue)',
                opacity: 0.9,
              },
            },
          },
        ],
      },
      root,
      elFn,
    );
    expect(h.styles.has(STYLE_KEY.paddingTop)).toBe(false);
    expect(h.styles.has(STYLE_KEY.paddingRight)).toBe(false);
    expect(h.styles.has(STYLE_KEY.borderWidth)).toBe(false);
    expect(h.styles.has(STYLE_KEY.backgroundColor)).toBe(false);
    expect(h.styles.get(STYLE_KEY.opacity)).toEqual({ value: 0.9, unit: UNIT_POINT });
    expect(h.attrs.get('style')).toBe(
      'padding:16px;padding-top:10vmin;border-width:3px;border:1px solid red;background-color:red;background:linear-gradient(to right, red, blue);',
    );

    // Commit 3: switch back to plain numeric fast path — extraCss clears cleanly, STYLE_KEY restores
    session.applyBatch(
      {
        commands: [
          {
            op: 'update',
            id: 1,
            props: { style: { padding: 8, borderWidth: 2, backgroundColor: 'blue', opacity: 0.5 } },
          },
        ],
      },
      root,
      elFn,
    );
    expect(h.attrs.get('style')).toBeUndefined();
    expect(h.styles.get(STYLE_KEY.paddingTop)).toEqual({ value: 8, unit: UNIT_POINT });
    expect(h.styles.get(STYLE_KEY.borderWidth)).toEqual({ value: 2, unit: UNIT_POINT });
    expect(h.styles.get(STYLE_KEY.backgroundColor)).toEqual({ value: 0xff0000ff, unit: UNIT_POINT });
    expect(h.styles.get(STYLE_KEY.opacity)).toEqual({ value: 0.5, unit: UNIT_POINT });
    session.dispose();
  });
});
