/*
This oracle owns `packages/core/src/view-defaults.js`. It checks View layout
at style resolution, CSS emission and child classification.

```ts
resolveViewStyle() // → a shrinking flex column with automatic minimum size
resolveViewStyle({ display: 'table-cell' }) // → a display error
formatViewUaCss() // → .bn-view with only display, flex-direction and box-sizing
classifyViewChild(0) // → { kind: 'anonymous-flex-item', text: '0' }
classifyViewChild([false, ['a']]) // → an ignored slot and an anonymous flex item
```

Zero is text in a child slot. As a minimum width it overrides automatic sizing.
The RN component supplies that override explicitly, so a plain View still has
an automatic minimum.

View contract approved by maintainer 2026-12-19.
For every <View> with no author style, the computed style equals the W3C CSS
initial values except the three UA-origin declarations (display: flex,
flex-direction: column, box-sizing: border-box), and raw text children become
anonymous flex items per CSS Flexbox §4.
For every plain style, own fields win without mutation, except inline, block,
inline-block and table displays must fail with a display diagnostic.
For every selector, the UA rule contains exactly those three declarations,
using .bn-view when omitted. React ships them at zero specificity.
For every React View selector without the `hidden` attribute only the three UA
declarations and optional border reset apply, with it one more applies,
`display: none`, and every outer Text leaves shrink, minimum width and position
unset. Approved by maintainer 2026-12-27, from HTML, Rendering, "Hidden elements".
For every child tree, nonempty strings and finite numbers supply text in
slot order. Arrays expose slots recursively and elements remain opaque.

The model combines CSS initial values with the three UA declarations and
looks up each author field by ownership. The driver records the complete
records, emitted CSS, shipped declarations and classified slots. For a hidden
element it records what wins in the order of the sheet, so a rule in the wrong
place shows. Flattening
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
};
const compat = { flexShrink: 0, minWidth: 0, minHeight: 0, position: 'relative', alignContent: 'flex-start' };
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
      'For every View, W3C initial values with three UA declarations apply unless overridden by author fields, without mutation. Document displays fail with a display error.',
    authority,
    limits: 'Scalar fields and exact display tokens. CSS parsing belongs to the host.',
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
      { name: 'RN overrides', enters: ['author'], build: () => compat },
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
    ...[{ flexShrink: 0 }, { minWidth: 0 }, { position: 'relative' }, { boxSizing: 'content-box' }].map((change) => ({
      name: 'incorrect default ' + JSON.stringify(change),
      law: boxLaw,
      history: { constructed: 'no style' },
      corrupt: corruptAt('result', { ...defaults, ...change }),
    })),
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
type Pairs = string[][];
interface Rule {
  onlyHidden: boolean;
  specific: boolean;
  pairs: Pairs;
}
function rulesFor(css: string, selector: string): Rule[] {
  const rules: Rule[] = [];
  for (const [, prelude, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const [, head, condition = ''] = /^(.*?)(\[hidden\]|:where\(\[hidden\]\))?$/s.exec(prelude.trim())!;
    const group = /^:where\((.*)\)$/s.exec(head);
    const names = (group?.[1] ?? head)
      .split(',')
      .map((part) => part.trim().replace(/:not\(bake-text bake-text\)$/, ''));
    if (!names.includes(selector)) continue;
    const pairs: Pairs = [];
    for (const part of body.split(';')) {
      if (!part.trim()) continue;
      const [name, value] = part
        .trim()
        .toLowerCase()
        .split(/\s*:\s*/);
      if (name === 'border' && value === 'none') continue;
      pairs.push([name, value]);
    }
    rules.push({ onlyHidden: condition !== '', specific: !group || condition === '[hidden]', pairs });
  }
  return rules;
}

/** Each declaration of the rules, after a mark for a rule that a class of the app could not override. */
const declared = (rules: Rule[]): Pairs =>
  rules.flatMap(({ specific, pairs }) => (specific ? [['specificity', 'more than zero'], ...pairs] : pairs));

function shipped(css: string, selector: string) {
  const rules = rulesFor(css, selector).filter((rule) => !rule.onlyHidden);
  return rules.length ? declared(rules) : undefined;
}

const selectors = ['bake-container', '.bake-view', '.bn-view', 'bake-text', '.bake-text'];
const HIDDEN = '[hidden]';
const elements = selectors.flatMap((selector) => [selector, selector + HIDDEN]);
const isText = (element: string) => element.replace(HIDDEN, '').endsWith('text');
const textLayout = ['flex-shrink', 'min-width', 'position'];
const sheetLaw = 'react-primitive-defaults';

/** What the sheet gives an element. With `hidden` also what is left after a later rule of the same weight wins. */
function layout(css: string, element: string) {
  const selector = element.replace(HIDDEN, '');
  const seen = (pairs: Pairs | undefined, also: string[] = []) =>
    isText(element) ? pairs?.filter(([name]) => [...textLayout, ...also].includes(name)) : pairs?.sort();
  if (!element.endsWith(HIDDEN)) return seen(shipped(css, selector));
  const rules = rulesFor(css, selector);
  const byWeight = [...rules.filter((rule) => !rule.specific), ...rules.filter((rule) => rule.specific)];
  const wins = [...new Map(byWeight.flatMap(({ pairs }) => pairs) as [string, string][])];
  return { hiddenRule: declared(rules.filter((rule) => rule.onlyHidden)), wins: seen(wins, ['display']) };
}
function expectedLayout(element: string) {
  const plain = isText(element) ? [] : declarations.map(([name, value]) => [name, value]);
  if (!element.endsWith(HIDDEN)) return plain.sort();
  const none = ['display', 'none'];
  return { hiddenRule: [none], wins: [...plain.filter(([name]) => name !== 'display'), none].sort() };
}

// Wrong sheets for the calibrations: the shipped one without its `hidden` rule, and a rule of ours in its place.
const withoutHidden = sheet.replace(/[^{}]*\[hidden\]\)?\s*\{[^}]*\}/g, '');
const hiddenRule = (names: string[], body = 'display: none', condition = ':where([hidden])') =>
  ':where(' + names.join(', ') + ')' + condition + ' { ' + body + ' }\n';
const wrongHidden: Record<string, (selector: string) => string> = {
  'no rule': () => withoutHidden,
  'the rule before the defaults': () => hiddenRule(selectors) + withoutHidden,
  'a second declaration': () => withoutHidden + hiddenRule(selectors, 'display: none; box-sizing: border-box'),
  'a rule that beats a class': () => withoutHidden + hiddenRule(selectors, 'display: none', HIDDEN),
  'a list without this selector': (selector) =>
    withoutHidden + hiddenRule(selectors.filter((name) => name !== selector)),
};

oracleProperty<string, { layout: ReturnType<typeof expectedLayout> }>({
  id: sheetLaw,
  owns: ['packages/core/src/view-defaults.js#VIEW_UA_DECLARATIONS'],
  law: {
    statement:
      'For every React View selector without the `hidden` attribute only the three UA declarations and optional border reset apply, with it one more applies, `display: none`, and every outer Text leaves shrink, minimum width and position unset.',
    authority:
      'AGENTS.md, Single UA layout rule, and the React primitive defaults task (2026-12-19). HTML, Rendering, "Hidden elements" ([hidden] { display: none }), approved by maintainer 2026-12-27',
    limits:
      'Flat primitive rules before author styles. Text typography and nested inline runs are outside this check. `.bake-image` and `.bake-pressable` are no View selectors: packages/react/src/primitives.test.ts checks their rules and the order.',
  },
  histories: { enumerated: elements, states: elements },
  label: (element) => element,
  reached: (element) => [element],
  model: (element) => ({ layout: expectedLayout(element) }),
  driver(element, observe) {
    observe(element, layout(sheet, element));
    if (!isText(element)) observe('ua', VIEW_UA_DECLARATIONS);
  },
  check(element, trace, expected) {
    const failure = differs(element, sheetLaw, trace[0]?.value, expected.layout);
    return failure ?? (isText(element) ? pass : (differs('ua', sheetLaw, trace[1]?.value, ua) ?? pass));
  },
  calibrations: [
    ...elements.flatMap((element) =>
      [
        'flex-shrink: 0',
        'min-width: 0',
        'position: relative',
        ...(isText(element) ? [] : ['align-content: flex-start', 'min-height: 0', 'border-style: solid']),
      ].map((declaration) => ({
        name: element + ' sets ' + declaration,
        law: sheetLaw,
        history: { enumerated: element },
        corrupt: corruptAt(
          element,
          layout(sheet + '\n:where(' + element.replace(HIDDEN, '') + ') { ' + declaration + '; }', element),
        ),
      })),
    ),
    ...selectors.flatMap((selector) =>
      Object.entries(wrongHidden).map(([name, css]) => ({
        name: selector + ' with ' + name,
        law: sheetLaw,
        history: { enumerated: selector + HIDDEN },
        corrupt: corruptAt(selector + HIDDEN, layout(css(selector), selector + HIDDEN)),
      })),
    ),
  ],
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
