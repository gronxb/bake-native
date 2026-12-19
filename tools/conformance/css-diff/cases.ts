import type { CssDiffCase } from './types.ts';

/** Deterministic PRNG (Mulberry32) so randomized differential cases are reproducible across runs. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

/** Curated standard-conformance cases comparing `bake-css` directly against Playwright Chromium. */
export function curatedCssDiffCases(): CssDiffCase[] {
  return [
    {
      id: 'cascade/specificity-and-important',
      category: 'cascade',
      css: '#a.b { color: rgb(255, 0, 0); opacity: 0.4; } .b { color: rgb(0, 128, 0) !important; }',
      tree: { tag: 'div', id: 'a', classes: ['b'], key: 'target' },
      properties: ['color', 'opacity'],
      expectInProfile: true,
    },
    {
      id: 'cascade/inline-vs-important',
      category: 'cascade',
      css: '#box { padding-top: 12px; padding-bottom: 18px !important; }',
      tree: {
        tag: 'div',
        id: 'box',
        style: { paddingTop: '24px', paddingBottom: '6px' },
        key: 'target',
      },
      properties: ['padding-top', 'padding-bottom'],
      expectInProfile: true,
    },
    {
      id: 'cascade/shorthand-reset-and-longhand',
      category: 'cascade',
      css: '.card { margin-top: 30px; margin: 4px 12px; margin-left: 20px; border: 2px solid rgb(10, 20, 30); border-right-style: none; }',
      tree: { tag: 'div', classes: ['card'], key: 'target' },
      properties: [
        'margin-top',
        'margin-right',
        'margin-bottom',
        'margin-left',
        'border-top-width',
        'border-right-width',
        'border-top-color',
      ],
      expectInProfile: true,
    },
    {
      id: 'cascade/logical-rtl-interleaved',
      category: 'cascade',
      css: '.rtl { direction: rtl; padding-inline-start: 16px; padding-inline-end: 8px; padding-right: 4px; margin-inline: 10px 22px; }',
      tree: { tag: 'div', classes: ['rtl'], key: 'target' },
      properties: ['direction', 'padding-left', 'padding-right', 'margin-left', 'margin-right'],
      expectInProfile: true,
    },
    {
      id: 'cascade/revert-to-ua-origin',
      category: 'cascade',
      css: 'b { font-weight: 400; } b.rev { font-weight: revert; }',
      tree: { tag: 'b', classes: ['rev'], key: 'target' },
      properties: ['font-weight'],
      expectInProfile: true,
    },
    {
      id: 'cascade/layers-precedence-over-specificity',
      category: 'cascade',
      css: '@layer base, theme; @layer base { #hero.box { color: rgb(255, 0, 0); } } @layer theme { div { color: rgb(0, 128, 0); } }',
      tree: { tag: 'div', id: 'hero', classes: ['box'], key: 'target' },
      properties: ['color'],
      expectInProfile: true,
    },
    {
      id: 'cascade/layers-important-and-nested-sublayer',
      category: 'cascade',
      css: '@layer base, theme; @layer base { div { color: rgb(12, 34, 56) !important; } } @layer theme { #hero { color: rgb(200, 0, 0) !important; } @layer sub { #hero { background-color: rgb(255, 0, 0); } } div { background-color: rgb(0, 140, 70); } } #hero { color: rgb(88, 88, 88) !important; }',
      tree: { tag: 'div', id: 'hero', key: 'target' },
      properties: ['color', 'background-color'],
      expectInProfile: true,
    },
    {
      id: 'cascade/inline-important-beats-layered-important',
      category: 'cascade',
      css: '@layer base { div { color: rgb(12, 34, 56) !important; } }',
      tree: { tag: 'div', style: { color: 'rgb(99, 99, 99) !important' }, key: 'target' },
      properties: ['color'],
      expectInProfile: true,
    },
    {
      id: 'cascade/revert-layer-rollback',
      category: 'cascade',
      css: '@layer base, theme; @layer base { .t { color: rgb(10, 20, 30); --c: rgb(44, 55, 66); } } @layer theme { .t { color: rgb(200, 0, 0); --c: rgb(255, 0, 0); } .t.back { color: revert-layer; --c: revert-layer; background-color: var(--c); } }',
      tree: { tag: 'div', classes: ['t', 'back'], key: 'target' },
      properties: ['color', 'background-color', '--c'],
      expectInProfile: true,
    },
    {
      id: 'selectors/is-where-not-specificity',
      category: 'selectors',
      css: ':where(#x.a) { color: rgb(255, 0, 0); } :is(#unused, .a) { background-color: rgb(10, 20, 30); } .a.b { background-color: rgb(200, 100, 50); } div:not(.other) { color: rgb(0, 0, 255); }',
      tree: { tag: 'div', id: 'x', classes: ['a', 'b'], key: 'target' },
      properties: ['color', 'background-color'],
      expectInProfile: true,
    },
    {
      id: 'selectors/combinators-and-has',
      category: 'selectors',
      css: '.wrap > .lead + .item:has(> .dot) { padding-left: 18px; border-top: 2px solid rgb(5, 10, 15); }',
      tree: {
        tag: 'div',
        classes: ['wrap'],
        children: [
          { tag: 'div', classes: ['lead'] },
          { tag: 'div', classes: ['item'], key: 'target', children: [{ tag: 'span', classes: ['dot'] }] },
        ],
      },
      properties: ['padding-left', 'border-top-width', 'border-top-color'],
      expectInProfile: true,
    },
    {
      id: 'variables/inheritance-fallback-and-calc',
      category: 'variables',
      css: '.p { --unit: 6px; --fg: rgb(33, 66, 99); } .c { color: var(--missing, var(--fg)); padding-top: calc(var(--unit) * 3 + 2px); }',
      tree: {
        tag: 'div',
        classes: ['p'],
        children: [{ tag: 'div', classes: ['c'], key: 'target' }],
      },
      properties: ['color', 'padding-top', '--unit'],
      expectInProfile: true,
    },
    {
      id: 'variables/cycle-iacvt',
      category: 'variables',
      css: '.p { color: rgb(10, 110, 210); } .c { --a: var(--b); --b: var(--a); color: rgb(255, 0, 0); color: var(--a); }',
      tree: {
        tag: 'div',
        classes: ['p'],
        children: [{ tag: 'div', classes: ['c'], key: 'target' }],
      },
      properties: ['color'],
      expectInProfile: true,
    },
    {
      id: 'values/em-rem-vw-vh-clamp',
      category: 'values',
      css: 'html { font-size: 20px; } .box { font-size: 12px; padding-top: 2em; padding-right: 1.5rem; padding-bottom: 10vh; padding-left: clamp(10px, 5vw, 32px); }',
      viewport: [800, 600],
      tree: { tag: 'div', classes: ['box'], key: 'target' },
      properties: ['font-size', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
      expectInProfile: true,
    },
    {
      id: 'values/overflow-pair-normalization',
      category: 'values',
      css: '.s { overflow-x: visible; overflow-y: scroll; }',
      tree: { tag: 'div', classes: ['s'], key: 'target' },
      properties: ['overflow-x', 'overflow-y'],
      expectInProfile: true,
    },
    {
      id: 'values/overflow-clip-paired-with-scroll',
      category: 'values',
      css: '.s { overflow-x: scroll; overflow-y: clip; }',
      tree: { tag: 'div', classes: ['s'], key: 'target' },
      properties: ['overflow-x', 'overflow-y'],
      expectInProfile: true,
    },
    {
      id: 'color/modern-rgb-hsl-currentcolor',
      category: 'color',
      css: '.a { color: rgb(40 80 120 / 50%); background-color: hsl(240 100% 50% / 1); border-bottom: 3px solid currentColor; }',
      tree: { tag: 'div', classes: ['a'], key: 'target' },
      properties: ['color', 'background-color', 'border-bottom-color', 'border-bottom-width'],
      expectInProfile: true,
    },
    {
      id: 'color/light-dark-scheme',
      category: 'color',
      css: '.a { color-scheme: dark; color: light-dark(rgb(10, 20, 30), rgb(210, 220, 230)); }',
      colorScheme: 'dark',
      tree: { tag: 'div', classes: ['a'], key: 'target' },
      properties: ['color'],
      expectInProfile: true,
    },
    {
      id: 'color/css4-oklch-oklab-colormix-relative',
      category: 'color',
      css: '.a { color: oklch(0.627955 0.257683 29.233885); background-color: color-mix(in srgb, rgb(255, 0, 0) 50%, rgb(0, 0, 255) 50%); border-top: 2px solid rgb(from rgb(100, 150, 200) r g b / 0.5); }',
      tree: { tag: 'div', classes: ['a'], key: 'target' },
      properties: ['color', 'background-color', 'border-top-color'],
      expectInProfile: true,
    },
    {
      id: 'selectors/nth-child-of-selector-list',
      category: 'selectors',
      css: '.hi:nth-child(2 of .hi) { color: rgb(15, 25, 35); }',
      tree: {
        tag: 'div',
        children: [
          { tag: 'div', classes: ['hi'] },
          { tag: 'div' },
          { tag: 'div', classes: ['hi'], key: 'target' },
        ],
      },
      properties: ['color'],
      expectInProfile: true,
    },
    {
      id: 'variables/at-property-inherits-false',
      category: 'variables',
      css: '@property --ring { syntax: "<color>"; inherits: false; initial-value: rgb(10, 20, 30); } .p { --ring: rgb(255, 0, 0); } .c { color: var(--ring); }',
      tree: {
        tag: 'div',
        classes: ['p'],
        children: [{ tag: 'div', classes: ['c'], key: 'target' }],
      },
      properties: ['color'],
      expectInProfile: true,
    },
    {
      id: 'syntax/escaped-brace-and-bad-string-recovery',
      category: 'syntax',
      css: '.a\\{b { --bad: "unterminated\n; color: rgb(15, 25, 35); }',
      tree: { tag: 'div', classes: ['a{b'], key: 'target' },
      properties: ['color'],
      expectInProfile: false,
    },
    {
      id: 'selectors/attr-whitespace-cr-ff-and-ascii-case',
      category: 'selectors',
      css: 'div { color: rgb(1, 2, 3); } [data-cr~="b"] { padding-top: 10px; } [data-ff~="b"] { padding-right: 12px; } [data-u="ä" i] { color: rgb(255, 0, 0); }',
      tree: {
        tag: 'div',
        attrs: { 'data-cr': 'a\rb', 'data-ff': 'a\fb', 'data-u': 'Ä' },
        key: 'target',
      },
      properties: ['color', 'padding-top', 'padding-right'],
      expectInProfile: true,
    },
    {
      id: 'selectors/nth-last-child-of-and-forgiving-is-where',
      category: 'selectors',
      css: '.hi:nth-last-child(1 of .hi) { padding-left: 14px; } :is(:bogus, .hi) { color: rgb(20, 40, 60); } :where(:bogus, #id.hi) { margin-top: 99px; } div { margin-top: 8px; }',
      tree: {
        tag: 'div',
        children: [
          { tag: 'div', classes: ['hi'] },
          { tag: 'div', id: 'id', classes: ['hi'], key: 'target' },
          { tag: 'div' },
        ],
      },
      properties: ['padding-left', 'color', 'margin-top'],
      expectInProfile: false,
    },
    {
      id: 'selectors/has-adjacent-sibling-and-only-of-type',
      category: 'selectors',
      css: 'span:only-of-type:has(+ .flag) { padding-left: 18px; color: rgb(33, 44, 55); }',
      tree: {
        tag: 'div',
        children: [
          { tag: 'div' },
          { tag: 'span', key: 'target' },
          { tag: 'div', classes: ['flag'] },
        ],
      },
      properties: ['padding-left', 'color'],
      expectInProfile: true,
    },
    {
      id: 'syntax/css-nesting-utf8-and-interleaved-decls',
      category: 'syntax',
      css: '.카드 { color: rgb(255, 0, 0); .라벨& { padding-left: 16px; } color: rgb(15, 30, 45); }',
      tree: { tag: 'div', classes: ['카드', '라벨'], key: 'target' },
      properties: ['color', 'padding-left'],
      expectInProfile: true,
    },
    {
      id: 'color/hwb-oklab-lab-and-dynamic-colormix',
      category: 'color',
      css: '.a { --c: rgb(0, 0, 255); color: hwb(120 0% 0%); background-color: color-mix(in srgb, var(--c) 50%, rgb(255, 0, 0)); border-top: 2px solid oklab(0.5 0 0); }',
      tree: { tag: 'div', classes: ['a'], key: 'target' },
      properties: ['color', 'background-color', 'border-top-color'],
      expectInProfile: true,
    },
    {
      id: 'values/vmin-vmax-and-nested-min-max-calc',
      category: 'values',
      css: '.a { width: 10vmin; height: 10vmax; padding-left: calc(max(10px, 20px) + min(30px, 12px) / 2); }',
      viewport: [800, 600],
      tree: { tag: 'div', classes: ['a'], key: 'target' },
      properties: ['width', 'height', 'padding-left'],
      expectInProfile: true,
    },
    {
      id: 'variables/at-property-type-mismatch-fallback',
      category: 'variables',
      css: '@property --size { syntax: "<length>"; inherits: false; initial-value: 14px; } .a { --size: not-a-length; width: var(--size); }',
      tree: { tag: 'div', classes: ['a'], key: 'target' },
      properties: ['width'],
      expectInProfile: false,
    },
    {
      id: 'cascade/dotted-sublayer-and-nested-media',
      category: 'cascade',
      css: '@layer a.b, a; @layer a { .t { color: rgb(0, 128, 0); @media (min-width: 400px) { padding-left: 22px; } } } @layer a.b { #x.t { color: rgb(255, 0, 0); } }',
      viewport: [800, 600],
      tree: { tag: 'div', id: 'x', classes: ['t'], key: 'target' },
      properties: ['color', 'padding-left'],
      expectInProfile: true,
    },
  ];
}

const COLORS = [
  'rgb(255, 0, 0)',
  'rgb(0, 128, 0)',
  'rgb(0, 0, 255)',
  'rgb(34, 68, 102)',
  'rgba(120, 40, 200, 0.5)',
  '#112233',
  '#0f8',
];
const LENGTHS = ['0px', '4px', '12px', '24px', '1.5rem', '2em', 'calc(4px + 8px)', 'min(16px, 2rem)'];
const DISPLAYS = ['block', 'flex', 'grid', 'inline-block'];
const OVERFLOWS = ['visible', 'hidden', 'auto', 'scroll'];

/** Generates `count` deterministic, in-profile random CSS+DOM cases for Chromium differential fuzzing. */
export function generatedCssDiffCases(count = 50, seed = 20261219): CssDiffCase[] {
  const rng = mulberry32(seed);
  const cases: CssDiffCase[] = [];

  for (let i = 0; i < count; i++) {
    const dir = rng() < 0.35 ? 'rtl' : 'ltr';
    const parentColor = pick(rng, COLORS);
    const childColor = pick(rng, COLORS);
    const bg = pick(rng, COLORS);
    const padStart = pick(rng, LENGTHS);
    const padEnd = pick(rng, LENGTHS);
    const marginTop = pick(rng, LENGTHS);
    const disp = pick(rng, DISPLAYS);
    const ovx = pick(rng, OVERFLOWS);
    const ovy = pick(rng, OVERFLOWS);
    const useImportant = rng() < 0.4;
    const useVar = rng() < 0.5;
    const useInline = rng() < 0.4;
    const inlineColor = pick(rng, COLORS);

    const rules: string[] = [
      `.p { --c: ${parentColor}; --sp: ${padStart}; color: ${parentColor}; font-size: ${rng() < 0.5 ? '14px' : '18px'}; }`,
      `.t { display: ${disp}; direction: ${dir}; background-color: ${bg}; margin-top: ${marginTop}; padding-inline-start: ${useVar ? 'var(--sp)' : padStart}; padding-inline-end: ${padEnd}; overflow-x: ${ovx}; overflow-y: ${ovy}; }`,
      `#n.t { color: ${useVar ? 'var(--c)' : childColor}${useImportant ? ' !important' : ''}; }`,
    ];
    if (rng() < 0.5) {
      rules.push(`.p > .t { color: ${pick(rng, COLORS)}; padding-left: ${pick(rng, LENGTHS)}; }`);
    }

    cases.push({
      id: `fuzz/seed-${seed}-${String(i).padStart(2, '0')}`,
      category: 'fuzz',
      css: rules.join(' '),
      tree: {
        tag: 'div',
        classes: ['p'],
        children: [
          {
            tag: 'div',
            id: 'n',
            classes: ['t'],
            key: 'target',
            style: useInline ? { color: inlineColor } : undefined,
          },
        ],
      },
      properties: [
        'display',
        'direction',
        'color',
        'background-color',
        'font-size',
        'margin-top',
        'padding-left',
        'padding-right',
        'overflow-x',
        'overflow-y',
      ],
      expectInProfile: true,
    });
  }
  return cases;
}

export function allCssDiffCases(fuzzCount = 30, seed = 20261219): CssDiffCase[] {
  return [...curatedCssDiffCases(), ...generatedCssDiffCases(fuzzCount, seed)];
}
