/*
This oracle owns `packages/core/src/view-defaults.js`. It checks View layout
and border defaults at style resolution, CSS emission and child classification.

```ts
resolveViewStyle() // → a shrinking flex column with automatic minimum size and borderStyle: 'none'
resolveViewStyle({ borderWidth: 4 }) // → borderStyle stays 'none' (no border drawn, zero space)
resolveViewStyle({ ...RN_VIEW_COMPAT_DEFAULTS, borderWidth: 4 }) // → borderStyle: 'solid', borderColor: '#000000'
resolveViewStyle({ display: 'table-cell' }) // → a display error
formatViewUaCss() // → .bn-view with only display, flex-direction and box-sizing
classifyViewChild(0) // → { kind: 'anonymous-flex-item', text: '0' }
classifyViewChild([false, ['a']]) // → an ignored slot and an anonymous flex item
```

Zero is text in a child slot. As a minimum width it overrides automatic sizing.
The RN component supplies its overrides explicitly (including borderWidth: 0,
borderStyle: 'solid', and borderColor: '#000000'), so a plain View keeps W3C
initial values: an automatic minimum and borderStyle: 'none'.

View contract approved by maintainer 2026-12-19; border defaults approved for
Issue #299 (2026-12-22).
For every <View> with no author style, the computed style equals the W3C CSS
initial values (including border-style: none) except the three UA-origin
declarations (display: flex, flex-direction: column, box-sizing: border-box),
and raw text children become anonymous flex items per CSS Flexbox §4.
For every View without a declared border-style, no border is drawn and it takes
no space; under RN compat, border-width alone draws a solid border, on all targets.
For every plain style, own fields win without mutation, except inline, block,
inline-block and table displays must fail with a display diagnostic.
For every selector, the UA rule contains exactly those three declarations,
using .bn-view when omitted. React ships them at zero specificity.
For every native and web View selector, only those three UA declarations apply
(never border-style: solid). For every outer Text selector, the sheet leaves
shrink, minimum width and positioning at their CSS defaults.
For every child tree, nonempty strings and finite numbers supply text in
slot order. Arrays expose slots recursively and elements remain opaque.

The model combines CSS initial values with the three UA declarations and
looks up each author field by ownership. The driver records the complete
records, emitted CSS, shipped declarations and classified slots. Flattening
before classification predicts slot order independently of traversal.

Styles sample scalar fields. Trees have bounded depth and width. Layout,
whitespace processing and rendering inside elements belong to the renderer.
*/
import { readFileSync } from 'node:fs';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';
import {
  classifyViewChild,
  DISALLOWED_VIEW_DISPLAYS,
  formatViewUaCss,
  resolveViewStyle,
  RN_VIEW_COMPAT_DEFAULTS,
  VIEW_COMPUTED_DEFAULTS,
  VIEW_UA_DECLARATIONS,
} from './view-defaults.js';

const authority = 'approved by maintainer 2026-12-19';
const campaign = { runs: 100, fixedSeeds: [20261210] };
const declarations = [
  ['display', 'flex'],
  ['flex-direction', 'column'],
  ['box-sizing', 'border-box'],
] as const;
const ua = Object.fromEntries(
  declarations.map(([key, value]) => [key.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase()), value]),
);
const defaults: Record<string, string | number> = {
  ...ua,
  flexShrink: 1,
  flexGrow: 0,
  flexBasis: 'auto',
  minWidth: 'auto',
  minHeight: 'auto',
  alignItems: 'normal',
  alignContent: 'normal',
  justifyContent: 'normal',
  position: 'static',
  overflow: 'visible',
  zIndex: 'auto',
  borderStyle: 'none',
};
const compat = {
  flexShrink: 0,
  minWidth: 0,
  minHeight: 0,
  position: 'relative',
  alignContent: 'flex-start',
  borderWidth: 0,
  borderStyle: 'solid',
  borderColor: '#000000',
};
const forbidden = [
  'block',
  'inline',
  'inline-block',
  'inline-table',
  'table',
  ...['row', 'cell', 'row-group', 'header-group', 'footer-group', 'column', 'column-group', 'caption'].map(
    (part) => 'table-' + part,
  ),
].sort();

function corruptAt(checkpoint: string, value: unknown) {
  return (trace: readonly Observation[]) => trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value } : o));
}

function checkTrace(law: string, trace: readonly Observation[], expected: Record<string, unknown>) {
  for (const [key, value] of Object.entries(expected)) {
    const failure = differs(key, law, trace.find((o) => o.checkpoint === key)?.value, value);
    if (failure) return failure;
  }
  return pass;
}

type Style = Record<string, string | number | undefined> | undefined;
const scalar = fc.oneof(fc.string(), fc.double(), fc.constant(undefined));
const style: fc.Arbitrary<Style> = fc.oneof(
  fc.constant(undefined),
  fc.record(
    {
      display: fc.oneof(fc.string(), fc.constantFrom(...forbidden, 'flex', 'none', 'grid', 'tabletop')),
      flexDirection: scalar,
      boxSizing: scalar,
      alignItems: scalar,
      alignContent: scalar,
      justifyContent: scalar,
      flexGrow: scalar,
      zIndex: scalar,
      flexShrink: scalar,
      flexBasis: scalar,
      minWidth: scalar,
      minHeight: scalar,
      position: scalar,
      overflow: scalar,
      opacity: scalar,
      borderWidth: scalar,
      borderStyle: scalar,
      borderColor: scalar,
    },
    { requiredKeys: [] },
  ),
);

// Author presence, including explicit zero or undefined, determines each winner.
function box(author: Style) {
  const keys = new Set([...Object.keys(defaults), ...Object.keys(author ?? {})]);
  const result = forbidden.includes(String(author?.display))
    ? 'display error'
    : Object.fromEntries(
        [...keys].map((key) => [key, author && Object.hasOwn(author, key) ? author[key] : defaults[key]]),
      );
  return { result, author, defaults, ua, compat, forbidden, frozen: [true, true, true, true] };
}
const boxLaw = 'view-box';
oracleProperty<Style, ReturnType<typeof box>>({
  id: boxLaw,
  owns: ['packages/core/src/view-defaults.js'],
  law: {
    statement:
      'For every View, W3C initial values (including border-style: none) with three UA declarations apply unless overridden by author fields, without mutation; RN compat defaults supply borderWidth: 0, borderStyle: solid, and borderColor: #000000 so borderWidth alone draws a solid border. Document displays fail with a display error.',
    authority: authority + '; Issue #299 border defaults (2026-12-22)',
    limits: 'Scalar fields and exact display tokens. CSS parsing and layout belong to the host.',
  },
  histories: {
    ...campaign,
    arbitrary: style,
    states: ['omitted', 'author', ...forbidden],
    constructed: [
      { name: 'no style', enters: ['omitted'], build: () => undefined },
      {
        name: 'override',
        enters: ['author'],
        build: () => ({ display: 'none', flexShrink: 1, opacity: 0, minHeight: undefined }),
      },
      {
        name: 'border width without style',
        enters: ['author'],
        build: () => ({ borderWidth: 4, borderColor: '#ef4444' }),
      },
      { name: 'RN overrides', enters: ['author'], build: () => compat },
      {
        name: 'RN border width alone',
        enters: ['author'],
        build: () => ({ ...compat, borderWidth: 4 }),
      },
      ...forbidden.map((display) => ({
        name: display,
        enters: [display],
        build: (base: Style) => ({ ...base, display }),
      })),
    ],
  },
  reached: (author) => [
    author === undefined ? 'omitted' : forbidden.includes(String(author.display)) ? String(author.display) : 'author',
  ],
  model: box,
  driver(author, observe) {
    const input = author && { ...author };
    try {
      observe('result', resolveViewStyle(input));
    } catch (error) {
      const message = String(error);
      observe(
        'result',
        /display/i.test(message) && message.includes(String(input?.display)) ? 'display error' : message,
      );
    }
    observe('author', input);
    observe('defaults', VIEW_COMPUTED_DEFAULTS);
    observe('ua', VIEW_UA_DECLARATIONS);
    observe('compat', RN_VIEW_COMPAT_DEFAULTS);
    observe('forbidden', [...DISALLOWED_VIEW_DISPLAYS].sort());
    observe(
      'frozen',
      [VIEW_COMPUTED_DEFAULTS, VIEW_UA_DECLARATIONS, RN_VIEW_COMPAT_DEFAULTS, DISALLOWED_VIEW_DISPLAYS].map(
        Object.isFrozen,
      ),
    );
  },
  check: (_, trace, expected) => checkTrace(boxLaw, trace, expected),
  calibrations: [
    ...[
      { flexShrink: 0 },
      { minWidth: 0 },
      { position: 'relative' },
      { boxSizing: 'content-box' },
      { borderStyle: 'solid' },
    ].map((change) => ({
      name: 'incorrect default ' + JSON.stringify(change),
      law: boxLaw,
      history: { constructed: 'no style' },
      corrupt: corruptAt('result', { ...defaults, ...change }),
    })),
    {
      name: 'plain View draws solid border when only borderWidth is set',
      law: boxLaw,
      history: { constructed: 'border width without style' },
      corrupt: corruptAt('result', { ...defaults, borderWidth: 4, borderColor: '#ef4444', borderStyle: 'solid' }),
    },
    {
      name: 'RN compat drops solid borderStyle default',
      law: boxLaw,
      history: { constructed: 'RN border width alone' },
      corrupt: corruptAt('compat', { ...compat, borderStyle: 'none' }),
    },
    ...['block', 'inline', 'table'].map((display) => ({
      name: 'accepts ' + display,
      law: boxLaw,
      history: { constructed: display },
      corrupt: corruptAt('result', { ...defaults, display }),
    })),
  ],
});

// Read every matching rule in the flat primitive sheet, including grouped
// selectors. The virtual list's ::after has its own box and must stay separate.
const sheet = readFileSync(new URL('../../react/src/primitives.css', import.meta.url), 'utf8');
function shipped(css: string, selector: string) {
  const pairs: string[][] = [];
  let found = false;
  for (const [, head, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const group = /^:where\((.*)\)$/s.exec(head.trim());
    const names = (group?.[1] ?? head)
      .split(',')
      .map((part) => part.trim().replace(/:not\(bake-text bake-text\)$/, ''));
    if (!names.includes(selector)) continue;
    found = true;
    if (!group) pairs.push(['specificity', head.trim()]);
    for (const part of body.split(';')) {
      if (!part.trim()) continue;
      const [name, value] = part
        .trim()
        .toLowerCase()
        .split(/\s*:\s*/);
      pairs.push([name, value]);
    }
  }
  return found ? pairs : undefined;
}

const selectors = ['bake-container', '.bake-view', '.bn-view', 'bake-text', '.bake-text'];
const sheetLaw = 'react-primitive-defaults';
function layout(css: string, selector: string) {
  const pairs = shipped(css, selector);
  return selector.endsWith('text')
    ? pairs?.filter(([name]) => ['flex-shrink', 'min-width', 'position'].includes(name))
    : pairs?.sort();
}
oracleProperty<string, { layout: readonly (readonly string[])[] }>({
  id: sheetLaw,
  owns: ['packages/core/src/view-defaults.js#VIEW_UA_DECLARATIONS'],
  law: {
    statement:
      'For every React View selector only the three UA declarations apply (never border-style: solid), and every outer Text leaves shrink, minimum width and position unset.',
    authority: 'AGENTS.md, Single UA layout rule, React primitive defaults (2026-12-19), and Issue #299 (2026-12-22)',
    limits: 'Flat primitive rules before author styles. Text typography and nested inline runs are outside this check.',
  },
  histories: { enumerated: selectors, states: selectors },
  label: (selector) => selector,
  reached: (selector) => [selector],
  model: (selector) => ({ layout: selector.endsWith('text') ? [] : [...declarations].sort() }),
  driver(selector, observe) {
    observe(selector, layout(sheet, selector));
    if (!selector.endsWith('text')) observe('ua', VIEW_UA_DECLARATIONS);
  },
  check(selector, trace, expected) {
    const failure = differs(selector, sheetLaw, trace[0]?.value, expected.layout);
    return failure ?? (selector.endsWith('text') ? pass : (differs('ua', sheetLaw, trace[1]?.value, ua) ?? pass));
  },
  calibrations: selectors.flatMap((selector) =>
    [
      'flex-shrink: 0',
      'min-width: 0',
      'position: relative',
      ...(selector.endsWith('text') ? [] : ['align-content: flex-start', 'min-height: 0', 'border-style: solid']),
    ].map((declaration) => ({
      name: selector + ' sets ' + declaration,
      law: sheetLaw,
      history: { enumerated: selector },
      corrupt: corruptAt(selector, layout(sheet + '\n:where(' + selector + ') { ' + declaration + '; }', selector)),
    })),
  ),
});

const cssLaw = 'view-ua-css';
oracleProperty({
  id: cssLaw,
  owns: ['packages/core/src/view-defaults.js#formatViewUaCss'],
  law: {
    statement:
      'For every selector, the UA rule spells out only display, flex-direction and box-sizing in order, using .bn-view when omitted, and React supplies those declarations.',
    authority,
    limits: 'Checks declaration values in the shipped rule, before cascade.',
  },
  histories: {
    ...campaign,
    arbitrary: fc.oneof(fc.constant(undefined), fc.string()),
    states: ['default', 'custom'],
    constructed: [
      { name: 'implicit selector', enters: ['default'], build: () => undefined },
      { name: 'explicit selector', enters: ['custom'], build: () => '.card' },
      { name: 'empty selector', enters: ['custom'], build: () => '' },
    ],
  },
  reached: (selector) => [selector === undefined ? 'default' : 'custom'],
  model(selector) {
    const css = declarations.map(([name, value]) => name + ': ' + value + ';').join(' ');
    return {
      css: (selector ?? '.bn-view') + ' { ' + css + ' }',
      shipped: declarations,
    };
  },
  driver(selector, observe) {
    try {
      observe('css', formatViewUaCss(selector));
      observe('shipped', shipped(sheet, '.bn-view'));
    } catch (error) {
      observe('error', String(error));
    }
  },
  check: (_, trace, expected) => checkTrace(cssLaw, trace, expected),
  calibrations: [
    {
      name: 'empty UA body',
      law: cssLaw,
      history: { constructed: 'implicit selector' },
      corrupt: corruptAt('css', '.bn-view {}'),
    },
  ],
});

const element = fc.record({ type: fc.string(), props: fc.record({ children: fc.string() }) });
const slot = fc.oneof(fc.constant(null), fc.constant(undefined), fc.boolean(), fc.string(), fc.double(), element);
const group = fc.array(slot, { maxLength: 5 });
const children = fc.oneof(slot, group, fc.array(fc.oneof(group, slot), { maxLength: 5 }));
type Child = typeof children extends fc.Arbitrary<infer T> ? T : never;

// Only arrays expose their contents to the parent View.
function classify(child: Child) {
  const slots = [child].flat(3).map((item) => {
    if (item && typeof item === 'object') return { kind: 'element', value: item };
    if (Number.isFinite(item) || (typeof item === 'string' && item !== '')) {
      return { kind: 'anonymous-flex-item', text: String(item) };
    }
    return { kind: 'ignored' };
  });
  return Array.isArray(child) ? slots : slots[0];
}
const childLaw = 'view-child';
oracleProperty<Child, ReturnType<typeof classify>>({
  id: childLaw,
  owns: ['packages/core/src/view-defaults.js#classifyViewChild'],
  law: {
    statement:
      'For every child tree, finite numbers and nonempty strings form anonymous flex items per CSS Flexbox §4. Arrays flatten in order, elements stay opaque and empty slots are ignored.',
    authority,
    limits: 'Up to two array levels of five slots. Elements are opaque.',
  },
  histories: {
    ...campaign,
    arbitrary: children,
    states: ['element', 'ignored', 'raw', 'nested'],
    constructed: [
      {
        name: 'element',
        enters: ['nested'],
        build: () => [false, [null, undefined, true, '', { type: 'Text', props: { children: 'ok' } }]],
      },
      { name: 'opaque', enters: ['element'], build: () => ({ type: 'Text', props: { children: 'x' } }) },
      { name: 'empty', enters: ['ignored'], build: () => '' },
      { name: 'nonfinite', enters: ['ignored'], build: () => NaN },
      { name: 'mixed', enters: ['nested'], build: () => [[-Infinity, 1.5], 'a', [Infinity, 0, null]] },
      { name: 'raw text', enters: ['raw'], build: () => 'hello' },
      { name: 'space', enters: ['raw'], build: () => ' ' },
      { name: 'zero', enters: ['raw'], build: () => 0 },
      { name: 'nested number', enters: ['nested'], build: () => [false, ['', 0]] },
      { name: 'nested text', enters: ['nested'], build: () => [['text'], null] },
    ],
  },
  reached: (child, _, expected) => [
    Array.isArray(expected) ? 'nested' : expected.kind === 'anonymous-flex-item' ? 'raw' : expected.kind,
  ],
  model: classify,
  driver(child, observe) {
    try {
      observe('slots', classifyViewChild(child));
    } catch (error) {
      observe('slots', String(error));
    }
  },
  check: (_, trace, expected) => checkTrace(childLaw, trace, { slots: expected }),
  calibrations: [
    {
      name: 'rejects raw text',
      law: childLaw,
      history: { constructed: 'raw text' },
      corrupt: corruptAt('slots', 'Error: Wrap raw text in <Text>.'),
    },
    {
      name: 'drops zero',
      law: childLaw,
      history: { constructed: 'zero' },
      corrupt: corruptAt('slots', { kind: 'ignored' }),
    },
  ],
});
