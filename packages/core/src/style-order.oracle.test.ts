/*
This oracle owns packages/core/src/style-order.js for a renderer on the web, which writes to an
element only the properties that changed.

```ts
webSourceOrder({ paddingTop: 4, padding: 16 }) // → 16 on each of the four sides
webSourceOrder({ border: 'var(--b)', borderTopWidth: 2 }) // → both values carry a comment with both
```

Why is a right first render not enough? The element keeps longhands, not declarations. After
`{ padding: 16, paddingTop: 4 }`, a change of `padding` to 10 alone writes 10 over the top side as well,
and removing `paddingTop` alone leaves that side empty.

For every style, a later declaration wins over an earlier one that sets the same side, whether either is a
shorthand or a longhand; an array counts as its entries one after another (CSS Cascade 5, order of
appearance, and CSSOM; Decision by Audit on Issue #584, 2026-12-23). For an update this means that the
element ends as a new element with the same style.

The element model keeps one value for each longhand, as CSSOM does, and expands what is written to it.
The expected value is what the same element shows when it gets every declaration in source order. The
driver runs the update as React and Octane do: names that are gone are removed, then each value that
changed is written.

Limits: values that are set (the encoder's oracle covers blank and invalid ones), one family of
properties at a time with an unrelated and a custom property, and up to 5 declarations before and after.
*/
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';

const api: any = await import('./style-order.js').catch((error: unknown) => ({ error }));

type Declaration = [name: string, value: string | number];
type Element = Record<string, string>;

const FAMILIES: Record<string, Declaration[]> = {
  padding: [
    ['padding', 16],
    ['padding', '1px 2px 3px'],
    ['padding', 'var(--p)'],
    ['paddingVertical', 8],
    ['paddingHorizontal', 7],
    ['paddingTop', 4],
    ['padding-left', '5px'],
    ['paddingInlineStart', 6],
    ['paddingBottom', 'var(--q)'],
  ],
  margin: [
    ['margin', '1px 2px'],
    ['margin', 'calc(1px + 2px) 3px'],
    ['marginHorizontal', 'auto'],
    ['marginRight', 4],
    ['margin-top', 5],
    ['marginInlineEnd', 6],
  ],
  inset: [
    ['inset', 0],
    ['inset', '1px 2px 3px 4px'],
    ['inset', 'env(safe-area-inset-top)'],
    ['top', 4],
    ['left', 5],
    ['insetInlineStart', 6],
  ],
  border: [
    ['border', '1px solid red'],
    ['border', 'var(--b)'],
    ['borderTop', '2px dotted blue'],
    ['borderWidth', 3],
    ['borderWidth', '4px 5px'],
    ['borderColor', 'rgb(1, 2, 3) lime'],
    ['borderStyle', 'dashed'],
    ['borderTopWidth', 6],
    ['borderLeftColor', 'green'],
    ['borderTopStyle', 'double'],
  ],
  radius: [
    ['borderRadius', 8],
    ['borderRadius', '1px 2px 3px 4px'],
    ['borderRadius', '1px / 2px'],
    ['borderTopLeftRadius', 0],
    ['borderBottomRightRadius', '3px'],
  ],
  gap: [
    ['gap', 3],
    ['gap', '4px 5px'],
    ['gap', 'var(--g)'],
    ['rowGap', 1],
    ['columnGap', 2],
  ],
  overflow: [
    ['overflow', 'hidden'],
    ['overflow', 'scroll visible'],
    ['overflowX', 'auto'],
    ['overflowY', 'clip'],
  ],
  flex: [
    ['flex', 2],
    ['flex', 0],
    ['flex', '3'],
    ['flex', 'var(--f)'],
    ['flexGrow', 5],
    ['flexShrink', 6],
    ['flexBasis', 7],
    ['WebkitFlex', 4],
  ],
  background: [
    ['background', 'red'],
    ['background', 'var(--b)'],
    ['backgroundColor', 'lime'],
  ],
  font: [
    ['font', 'var(--t)'],
    ['fontWeight', 700],
    ['fontSize', 12],
    ['lineHeight', 2],
  ],
};

const SIDES = ['top', 'right', 'bottom', 'left'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((corner) => `border-${corner}-radius`);
const BOXES: Record<string, string[]> = {
  padding: SIDES.map((side) => `padding-${side}`),
  margin: SIDES.map((side) => `margin-${side}`),
  inset: SIDES,
  'border-width': SIDES.map((side) => `border-${side}-width`),
  'border-style': SIDES.map((side) => `border-${side}-style`),
  'border-color': SIDES.map((side) => `border-${side}-color`),
  'border-radius': CORNERS,
};
const PAIRS: Record<string, string[]> = {
  gap: ['row-gap', 'column-gap'],
  overflow: ['overflow-x', 'overflow-y'],
};
const PARTS: Record<string, string[]> = {
  border: ['width', 'style', 'color'].flatMap((part) => BOXES[`border-${part}`]),
  'border-top': ['border-top-width', 'border-top-style', 'border-top-color'],
  flex: ['flex-grow', 'flex-shrink', 'flex-basis'],
  font: ['font-size', 'font-weight', 'line-height'],
  background: ['background-color'],
};
const UNITLESS = ['flex', 'flex-grow', 'flex-shrink', 'font-weight', 'line-height'];

/** What the browser stores for one declaration: a value for each longhand. */
function expand(written: string, value: unknown, rtl: boolean): [string, string][] {
  if (written.startsWith('--')) return [[written, String(value)]];
  const name = written
    .replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())
    .replace(/^-webkit-/, '')
    .replace(/^(padding|margin|inset)-inline-(start|end)$/, (_, box, end) => {
      const side = (end === 'start') === rtl ? 'right' : 'left';
      return box === 'inset' ? side : `${box}-${side}`;
    });
  const plain = String(value).replace(/\/\*.*\*\/$/, '');
  const text = typeof value === 'number' && !UNITLESS.includes(name) ? `${value}px` : plain;
  const axis = /^(padding|margin)-(vertical|horizontal)$/.exec(name);
  if (axis)
    return SIDES.filter((_, i) => i % 2 === (axis[2] === 'vertical' ? 0 : 1)).map((s) => [`${axis[1]}-${s}`, text]);
  const longhands = BOXES[name] ?? PAIRS[name] ?? PARTS[name];
  if (longhands === undefined) return [[name, text]];
  // The parts of a var() are known only to the element. A slash gives two radii to each corner.
  if (/var\(|env\(|\//.test(text)) return longhands.map((longhand, i) => [longhand, `${text} part ${i}`]);
  if (name === 'flex') {
    const grow = Number(text);
    return [
      ['flex-grow', `${grow}`],
      ['flex-shrink', grow > 0 ? '1' : '0'],
      ['flex-basis', grow > 0 ? '0px' : 'auto'],
    ];
  }
  const values = text.split(/ (?![^(]*\))/);
  if (name === 'border') return longhands.map((longhand, i) => [longhand, values[Math.floor(i / 4)]]);
  if (PARTS[name]) return longhands.map((longhand, i) => [longhand, values[i]]);
  if (PAIRS[name]) return longhands.map((longhand, i) => [longhand, values[i] ?? values[0]]);
  return longhands.map((longhand, i) => [longhand, values[i] ?? values[i - 2] ?? values[0]]);
}

const write = (element: Element, name: string, value: unknown, rtl: boolean) =>
  Object.assign(element, Object.fromEntries(expand(name, value, rtl)));

/** The update of a renderer: remove the names that are gone, then write each value that changed. */
function update(element: Element, before: Record<string, unknown>, after: Record<string, unknown>, rtl: boolean) {
  for (const name in before)
    if (!(name in after)) for (const [longhand] of expand(name, before[name], rtl)) delete element[longhand];
  for (const name in after) if (before[name] !== after[name]) write(element, name, after[name], rtl);
}

type History = {
  family: string;
  before: number[];
  after: number[];
  form: 'object' | 'array' | 'merge' | 'template';
  rtl: boolean;
};
const declarations = ({ family }: History, ids: number[]): Declaration[] => {
  const pool = FAMILIES[family];
  return [['opacity', 1], ['--row-gap', 3], ...ids.map((id) => pool[id % pool.length])];
};

/** The style as the app writes it: a name that is written again in one object keeps its place there. */
function parts(list: Declaration[], form: History['form']): Record<string, unknown>[] {
  if (form === 'array' || form === 'merge') return list.map((declaration) => Object.fromEntries([declaration]));
  const names = list.map(([name]) => name);
  return [Object.fromEntries(list.filter(([name], i) => names.lastIndexOf(name) === i))];
}
function styleOf(list: Declaration[], form: History['form']) {
  const [first, ...rest] = parts(list, form);
  // A style in a template: the build writes it as it is when no name sets a side of a name before it.
  if (form === 'template') {
    const names: Record<string, number> = {};
    for (const name in first) {
      if (api.overlapsStyle(names, name)) return api.webSourceOrder(first);
      names[name] = 1;
    }
    return first;
  }
  if (form === 'merge') return api.webSourceOrder(api.mergeStyle(first, ...rest, undefined, false));
  return api.webSourceOrder(rest.reduce((style, part) => api.addDeclarations(style, part), { ...first }));
}

const ids = fc.array(fc.nat({ max: 9 }), { maxLength: 5 });
const history = fc.record({
  family: fc.constantFrom(...Object.keys(FAMILIES)),
  before: ids,
  after: ids,
  form: fc.constantFrom('object' as const, 'array' as const, 'merge' as const, 'template' as const),
  rtl: fc.boolean(),
});

// Every ordered pair of declarations of a family, reached from each of its two halves and from the reverse.
const pairs = Object.entries(FAMILIES).flatMap(([family, pool]) =>
  pool.flatMap((a, i) =>
    pool.flatMap((b, j) =>
      i === j
        ? []
        : [[i], [j], [j, i]].map((before) => ({
            name: `${family}: ${a.join(' ')}, then ${b.join(' ')}, from ${before.map((id) => pool[id].join(' ')).join(', ')}`,
            enters: [family],
            build: (): History => ({
              family,
              before,
              after: [i, j],
              form: before.length > 1 ? 'template' : 'object',
              rtl: i > j,
            }),
          })),
    ),
  ),
);

oracleProperty<History, Element>({
  id: 'style-order-update',
  owns: ['packages/core/src/style-order.js'],
  law: {
    statement:
      'For every style, a later declaration wins over an earlier one that sets the same side, whether either is a shorthand or a longhand; an array counts as its entries one after another.',
    authority: 'CSS Cascade 5, order of appearance, and CSSOM; Decision by Audit on Issue #584, 2026-12-23',
    limits: 'A renderer update on an element, with set values of one family of properties at a time.',
  },
  histories: {
    arbitrary: history,
    states: Object.keys(FAMILIES),
    runs: 200,
    fixedSeeds: [20261210],
    constructed: pairs,
  },
  // The groups of sides are a fast path: without them each pair of names is compared.
  work: { ratio: 1.07 },
  reached: ({ family }) => [family],
  model(h) {
    const element: Element = {};
    for (const [name, value] of declarations(h, h.after)) write(element, name, value, h.rtl);
    return element;
  },
  driver(h, observe) {
    try {
      const before = styleOf(declarations(h, h.before), h.form);
      const after = styleOf(declarations(h, h.after), h.form);
      const element: Element = {};
      update(element, {}, before, h.rtl);
      update(element, before, after, h.rtl);
      observe('element', element);
    } catch (error) {
      observe('element', { error: String(error) });
    }
  },
  check: (_, trace, expected) =>
    differs('element', 'style-order-update', trace, [{ checkpoint: 'element', value: expected }]) ?? pass,
  calibrations: [
    {
      name: 'a change of the shorthand alone covers the later longhand',
      law: 'style-order-update',
      history: { constructed: 'padding: padding 16, then paddingTop 4, from padding 16' },
      corrupt: (trace: readonly Observation[]) =>
        trace.map(({ checkpoint, value }) => ({ checkpoint, value: { ...(value as Element), 'padding-top': '16px' } })),
    },
  ],
});
