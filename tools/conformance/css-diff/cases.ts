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
      id: 'cascade/logical-physical-interleaved',
      category: 'cascade',
      css: '.box { padding-inline-start: 16px; padding-inline-end: 8px; padding-right: 4px; margin-inline: 10px 22px; }',
      tree: { tag: 'div', classes: ['box'], key: 'target' },
      properties: ['padding-left', 'padding-right', 'margin-left', 'margin-right'],
      expectInProfile: true,
    },
    {
      id: 'cascade/revert-to-ua-origin',
      category: 'cascade',
      css: 'div { font-weight: 700; } div.rev { font-weight: revert; }',
      tree: { tag: 'div', classes: ['rev'], key: 'target' },
      properties: ['font-weight'],
      expectInProfile: true,
    },
    {
      id: 'cascade/specificity-over-source-order',
      category: 'cascade',
      css: '#hero.box { color: rgb(255, 0, 0); } .box { color: rgb(0, 128, 0); }',
      tree: { tag: 'div', id: 'hero', classes: ['box'], key: 'target' },
      properties: ['color'],
      expectInProfile: true,
    },
    {
      id: 'cascade/important-source-order',
      category: 'cascade',
      css: '#hero { color: red !important; background-color: blue; } #hero { color: green !important; background-color: yellow; } #hero { color: black; }',
      tree: { tag: 'div', id: 'hero', key: 'target' },
      properties: ['color', 'background-color'],
      expectInProfile: true,
    },
    {
      id: 'cascade/inline-important-beats-important',
      category: 'cascade',
      css: 'div { color: rgb(12, 34, 56) !important; }',
      tree: { tag: 'div', style: { color: 'rgb(99, 99, 99) !important' }, key: 'target' },
      properties: ['color'],
      expectInProfile: true,
    },
    {
      id: 'cascade/custom-property-specificity',
      category: 'cascade',
      css: '.t.back { --c: rgb(44, 55, 66); } .t { --c: red; color: var(--c); background-color: currentColor; }',
      tree: { tag: 'div', classes: ['t', 'back'], key: 'target' },
      properties: ['color', 'background-color', '--c'],
      expectInProfile: true,
    },
    {
      id: 'selectors/list-matching-specificity',
      category: 'selectors',
      css: '#unused, .a { background-color: red; } .a.b { background-color: green; } div.a { color: blue; }',
      tree: { tag: 'div', id: 'x', classes: ['a', 'b'], key: 'target' },
      properties: ['color', 'background-color'],
      expectInProfile: true,
    },
    {
      id: 'selectors/child-and-adjacent-sibling',
      category: 'selectors',
      css: '.wrap > .lead + .item { padding-left: 18px; border-top: 2px solid rgb(5, 10, 15); }',
      tree: {
        tag: 'div',
        classes: ['wrap'],
        children: [
          { tag: 'div', classes: ['lead'] },
          { tag: 'div', classes: ['item'], key: 'target' },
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
      id: 'color/dark-media-query',
      category: 'color',
      css: '.a { color: rgb(10, 20, 30); } @media (prefers-color-scheme: dark) { .a { color: rgb(210, 220, 230); } }',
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
      id: 'selectors/general-sibling',
      category: 'selectors',
      css: '.hi ~ .hi { color: rgb(15, 25, 35); }',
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
      id: 'variables/child-override',
      category: 'variables',
      css: '.p { --ring: red; } .c { --ring: rgb(10, 20, 30); color: var(--ring); }',
      tree: {
        tag: 'div',
        classes: ['p'],
        children: [{ tag: 'div', classes: ['c'], key: 'target' }],
      },
      properties: ['color'],
      expectInProfile: true,
    },
    {
      id: 'syntax/escaped-brace',
      category: 'syntax',
      css: '.a\\{b { color: rgb(15, 25, 35); }',
      tree: { tag: 'div', classes: ['a{b'], key: 'target' },
      properties: ['color'],
      expectInProfile: true,
    },
    {
      id: 'selectors/class-case-sensitive',
      category: 'selectors',
      css: '.label { color: red; padding-top: 10px; } .Label { color: blue; padding-right: 12px; }',
      tree: { tag: 'div', classes: ['label'], key: 'target' },
      properties: ['color', 'padding-top', 'padding-right'],
      expectInProfile: true,
    },
    {
      id: 'selectors/compound-id-class',
      category: 'selectors',
      css: '.hi { padding-left: 14px; } #id.hi { color: rgb(20, 40, 60); } #id.other { margin-top: 99px; } div { margin-top: 8px; }',
      tree: {
        tag: 'div',
        children: [
          { tag: 'div', classes: ['hi'] },
          { tag: 'div', id: 'id', classes: ['hi'], key: 'target' },
          { tag: 'div' },
        ],
      },
      properties: ['padding-left', 'color', 'margin-top'],
      expectInProfile: true,
    },
    {
      id: 'selectors/descendant-across-intermediate',
      category: 'selectors',
      css: '.outer .flag { padding-left: 18px; color: rgb(33, 44, 55); } .outer > .flag { color: red; }',
      tree: {
        tag: 'div',
        classes: ['outer'],
        children: [{ tag: 'div', children: [{ tag: 'div', classes: ['flag'], key: 'target' }] }],
      },
      properties: ['padding-left', 'color'],
      expectInProfile: true,
    },
    {
      id: 'syntax/utf8-compound-class',
      category: 'syntax',
      css: '.카드 { color: red; } .라벨.카드 { padding-left: 16px; } .카드 { color: rgb(15, 30, 45); }',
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
      id: 'variables/case-sensitive-fallback',
      category: 'variables',
      css: '.a { --Size: 20px; width: var(--size, 14px); }',
      tree: { tag: 'div', classes: ['a'], key: 'target' },
      properties: ['width'],
      expectInProfile: true,
    },
    {
      id: 'cascade/media-source-order',
      category: 'cascade',
      css: '.t { color: red; } @media (min-width: 400px) { .t { color: green; padding-left: 22px; } } @media (max-width: 399px) { #x.t { color: blue; } }',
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
const DISPLAYS = ['flex', 'none'];
const FLEX_DIRECTIONS = ['row', 'column', 'row-reverse', 'column-reverse'];
const OVERFLOWS = ['visible', 'hidden', 'auto', 'scroll'];

/** Generates `count` deterministic, in-profile random CSS+DOM cases for Chromium differential fuzzing. */
export function generatedCssDiffCases(count = 50, seed = 20261219): CssDiffCase[] {
  const rng = mulberry32(seed);
  const cases: CssDiffCase[] = [];

  for (let i = 0; i < count; i++) {
    const flexDirection = pick(rng, FLEX_DIRECTIONS);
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
      `.t { display: ${disp}; flex-direction: ${flexDirection}; background-color: ${bg}; margin-top: ${marginTop}; padding-inline-start: ${useVar ? 'var(--sp)' : padStart}; padding-inline-end: ${padEnd}; overflow-x: ${ovx}; overflow-y: ${ovy}; }`,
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
        'flex-direction',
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
