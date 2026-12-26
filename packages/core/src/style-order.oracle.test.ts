/*
This oracle owns packages/core/src/style-order.js for a renderer on the web, which writes to an
element only the properties that changed.

```ts
webSourceOrder({ paddingTop: 4, padding: 16 }) // → both values carry a comment with both
webSourceOrder({ paddingInline: 6, paddingBlock: 4 }) // → the style object itself
webSourceOrder(webSourceOrder(style)) // → the texts of webSourceOrder(style)
addWhole(style, 'padding', '5 2px') // → padding: '5 2px', as it is: the browser refuses it
addWhole(style, 'paddingVertical', 8) // → its two sides; and flex: 2 is the text '2 1 0px'
```

Why is a right first render not enough? The element keeps longhands, not declarations. After
`{ padding: 16, paddingTop: 4 }`, a change of `padding` to 10 alone writes 10 over the top side as well,
and removing `paddingTop` alone leaves that side empty.

For every sequence of style objects whose texts Chromium accepts, the element ends with the same computed
style as a new element that receives only the last object's declarations, in the order our rule gives them. A
text that Chromium refuses sets nothing: a value that the same key set before stays, as on a plain <div>. A
key that is gone from the last object is gone from the element (Decision by Audit on PR #763, 2026-12-24).

Our rule for the order: a later declaration wins over an earlier one that sets the same side, whether either
is a shorthand or a longhand; an array counts as its entries one after another (CSS Cascade 5, order of
appearance, and CSSOM; Decision by Audit on Issue #584, 2026-12-23).

For every style in which no two names set the same side, the style object itself is returned, and for every
style no input is changed (Decision by Audit on Issue #584, 2026-12-23). A renderer compares styles by
identity, and a copy with comments costs time and bytes. The model lists what CSS says each name sets, in
both text directions; the limit is horizontal writing.

For every style, ordering it twice gives the same text as ordering it once (Decision by Audit on PR #763,
2026-12-24): the order is only a mark for the browser. A component can merge a style that has the comments
already. If the old comment stayed, the browser would still read the right value, but the text would grow with
every merge. So this law compares the names, their order and the texts with their comments, which the update law
leaves out. The driver orders each style again, and also merges it into a new one.

The model is a plain element that gets the same steps: at each step the keys that are gone are removed, and
then every declaration is written in source order. The element keeps one value for each longhand and refuses an
invalid text, as CSSOM does. The driver runs the update as React and Octane do: names that are gone are
removed, then only each value that changed is written. It also counts a delete of a name that is not there, a
cost that the work bound cannot see, and a comment on a style that needs none, which the browser has to parse.

Two names are not CSS, and a plain element has no name for them. A number for flex is a grow factor. An axis is
its two sides, and a style object has one value for each side: an axis takes the place of a side before it,
also when CSS then refuses its text.

The form 'react' is the `style` prop of a React component, with the declarations that React takes. There a
finite number for flex drops the flex longhands before it, and a number for a text size is rem (style.oracle.test.ts). A component of either renderer
can merge a style that has the comments already, so 'merge twice' orders the merged style once more.

Limits: which text is valid is a list here (tests/style-order/text-web.test.ts asks Chromium), one family of
properties at a time with an unrelated and a custom property, and up to 4 steps of up to 5 declarations.
*/
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';

// The build of a web app: this name is fixed when the module loads.
const globals = globalThis as { __BAKE_TARGET__?: string };
const target = globals.__BAKE_TARGET__;
globals.__BAKE_TARGET__ = 'web';
const api: any = await import('./style-order.js').catch((error: unknown) => ({ error }));
const react: any = await import('./style.js').catch((error: unknown) => ({ error }));
if (target === undefined) delete globals.__BAKE_TARGET__;
else globals.__BAKE_TARGET__ = target;

type Declaration = [name: string, value: string | number];
type Element = Record<string, string>;

/** The texts below that CSS refuses, whatever the property of their family. */
const INVALID = new Set(['foo', '5 2px', 'var(--p))', '1px 2px 3px 4px 5px', '-1px', '7 foo']);
const refuses = (name: string, value: unknown) =>
  typeof value === 'string' &&
  (INVALID.has(value) || (/^padding-?(top|left|bottom|right)$/i.test(name) && / /.test(value.trim())));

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
  // Texts that CSS refuses, in place of a valid one, next to one, and over a side of a number.
  invalid: [
    ['padding', 16],
    ['padding', '2px'],
    ['padding', '5 2px'],
    ['padding', '1px 2px 3px 4px 5px'],
    ['paddingTop', 4],
    ['paddingTop', '-1px'],
    ['paddingVertical', 'foo'],
    ['paddingVertical', '3px'],
    ['padding-left', '6px'],
    ['padding-left', 'foo'],
  ],
  'invalid flex': [
    ['flex', 2],
    ['flex', 0],
    ['flex', '1 2 3px'],
    ['flex', '7 foo'],
    ['flexGrow', 5],
    ['flexGrow', 'foo'],
    ['flexShrink', '6'],
    ['flexBasis', '-1px'],
  ],
  'invalid gap': [
    ['gap', 3],
    ['gap', 'var(--p))'],
    ['rowGap', 1],
    ['gridColumnGap', 'foo'],
    ['gridColumnGap', 5],
  ],
  margin: [
    ['margin', 0],
    ['margin', 1],
    ['margin', '1px 2px'],
    ['margin', 'calc(1px + 2px) 3px'],
    ['marginHorizontal', 'auto'],
    ['marginRight', 4],
    ['margin-top', 5],
    ['marginInlineEnd', 6],
    ['WebkitMarginStart', 7],
  ],
  'old margin': [
    ['margin', 1],
    ['margin', 'var(--m)'],
    ['WebkitMarginBefore', 2],
    ['WebkitMarginAfter', 3],
    ['WebkitMarginEnd', 4],
  ],
  // What React takes too.
  numbers: [
    ['padding', 0],
    ['padding', 16],
    ['padding', '10%'],
    ['paddingVertical', 8],
    ['paddingTop', 4],
    ['paddingLeft', 5],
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
    ['borderStartStartRadius', 4],
    ['borderEndStartRadius', 5],
    ['borderTopRightRadius', 6],
  ],
  gap: [
    ['gap', 3],
    ['gap', '4px 5px'],
    ['gap', 'var(--g)'],
    ['rowGap', 1],
    ['columnGap', 2],
    ['gridRowGap', 6],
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
  'grid-row-gap': ['row-gap'],
  'grid-column-gap': ['column-gap'],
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
    .replace(/^(padding|margin|inset)-(?:inline-)?(start|end)$/, (_, box, end) => {
      const side = (end === 'start') === rtl ? 'right' : 'left';
      return box === 'inset' ? side : `${box}-${side}`;
    })
    .replace(/^margin-(?:before|block-start)$/, 'margin-top')
    .replace(/^margin-(?:after|block-end)$/, 'margin-bottom')
    .replace(/^border-(start|end)-(start|end)-radius$/, (_, row, end) => {
      const side = (end === 'start') === rtl ? 'right' : 'left';
      return `border-${row === 'start' ? 'top' : 'bottom'}-${side}-radius`;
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
  if (name === 'flex' && !text.includes(' ')) {
    const grow = Number(text);
    // Text is CSS (Flexbox 7.1.1). A number is React Native's.
    if (typeof value === 'string')
      return [
        ['flex-grow', `${grow}`],
        ['flex-shrink', '1'],
        ['flex-basis', '0%'],
      ];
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

/** A refused text sets nothing, and what the element has stays (CSSOM 6.6.1). */
const write = (element: Element, name: string, value: unknown, rtl: boolean) =>
  refuses(name, typeof value === 'string' ? value.replace(/\/\*.*\*\/$/, '') : value)
    ? element
    : Object.assign(element, Object.fromEntries(expand(name, value, rtl)));

const longhandsOf = (name: string, rtl: boolean) => expand(name, '0', rtl).map(([longhand]) => longhand);

/** One step of a plain element: the keys that are gone are removed, then the declarations are written in order. */
function step(element: Element, before: Declaration[], after: Declaration[], rtl: boolean) {
  for (const [name] of before)
    if (!after.some(([other]) => other === name))
      for (const longhand of longhandsOf(name, rtl)) delete element[longhand];
  for (const [name, value] of after) write(element, name, value, rtl);
}

/** The update of a renderer: remove the names that are gone, then write each value that changed. */
const update = (element: Element, before: Record<string, any>, after: Record<string, any>, rtl: boolean) =>
  step(
    element,
    Object.entries(before).filter(([name]) => !(name in after)),
    Object.entries(after).filter(([name, value]) => before[name] !== value),
    rtl,
  );

// A value of another family that only the element can read. It arrives as it was written.
const NOT_READ: any = { toString: () => '9px' };

type History = {
  family: string;
  /** The declarations of each render, as places in the list of the family. */
  steps: number[][];
  form: 'object' | 'array' | 'merge' | 'merge twice' | 'template' | 'react';
  rtl: boolean;
};
const declarations = ({ family, form }: History, ids: number[]): Declaration[] => {
  const pool = FAMILIES[family];
  const all: Declaration[] = [
    ['opacity', 1],
    ['--row-gap', 3],
    ['scrollMarginTop', NOT_READ],
  ];
  all.push(...ids.map((id) => pool[id % pool.length]));
  return form === 'react' ? all.filter(reactTakes) : all;
};

/** Whether React's `style` takes the declaration. It throws for any other name. */
function reactTakes([name, value]: Declaration): boolean {
  // A module that cannot load fails a law. It is not a name that React refuses.
  if ('error' in react) throw react.error;
  try {
    react.validateStyleProperty(name, value);
    return true;
  } catch {
    return false;
  }
}

let made: any;
const engine = () => (made ??= react.createStyleEngine(true));
const view = () => engine().styleKind('View');

/** The style as the app writes it: a name that is written again in one object keeps its place there. */
function parts(list: Declaration[], form: History['form']): Record<string, unknown>[] {
  if (form !== 'object' && form !== 'template') return list.map((declaration) => Object.fromEntries([declaration]));
  const names = list.map(([name]) => name);
  return [Object.fromEntries(list.filter(([name], i) => names.lastIndexOf(name) === i))];
}
const AXIS = /^(padding|margin)(Vertical|Horizontal)$/;
const last = (list: Declaration[]) => list.filter(([name], i) => list.findLastIndex(([other]) => other === name) === i);

/**
 * The keys that the element gets, and their values. One object has a name once, at its first place. Entries of an
 * array become one object, where a name stands at its last place. Then an axis is its two sides.
 */
function keysOf(h: History, ids: number[]): Declaration[] {
  let list = declarations(h, ids);
  if (h.form === 'object' || h.form === 'template') list = Object.entries(parts(list, h.form)[0]) as Declaration[];
  if (h.form === 'react') {
    const number = list.findLastIndex(([name, value]) => name === 'flex' && typeof value === 'number');
    list = list.filter(([name], i) => i > number || !/^flex(Grow|Shrink|Basis)$/.test(name));
  }
  return last(
    last(list).flatMap(([name, value]): Declaration[] => {
      // The size of a text follows the system there (style.oracle.test.ts).
      if (h.form === 'react' && typeof value === 'number' && /^(fontSize|lineHeight)$/.test(name))
        return [[name, `${value / 16}rem`]];
      const axis = AXIS.exec(name);
      const sides = axis?.[2] === 'Vertical' ? ['Top', 'Bottom'] : ['Right', 'Left'];
      return axis ? sides.map((side): Declaration => [axis[1] + side, value]) : [[name, value]];
    }),
  );
}

/** A style as a component of Octane converts it, before it is put in order (packages/octane/src/style.js). */
function converted(style: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const name in style)
    if (name === 'flex' || AXIS.test(name)) api.addWhole(out, name, style[name]);
    else api.addDeclarations(out, { [name]: style[name] });
  return out;
}

function styleOf(h: History, ids: number[]) {
  const { form } = h;
  const list = declarations(h, ids);
  const [first, ...rest] = parts(list, form);
  // A style in a template: the build writes it as it is when no name sets a side of a name before it, and no
  // name is one that only a component converts (lower-views.ts).
  if (form === 'template') {
    const names: Record<string, number> = {};
    for (const name in first) {
      if (name === 'flex' || AXIS.test(name) || api.overlapsStyle(names, name))
        return api.webSourceOrder(converted(first));
      names[name] = 1;
    }
    return first;
  }
  if (form === 'react') return engine().hostStyle(view(), [first, ...rest]) ?? {};
  if (form === 'merge' || form === 'merge twice') {
    const merged = api.mergeStyle(converted(first), ...rest.map(converted), undefined, false);
    return form === 'merge' ? merged : api.webSourceOrder(merged);
  }
  return api.webSourceOrder(converted(rest.reduce((style, part) => api.addDeclarations(style, part), { ...first })));
}

/**
 * What writing the numbers of `list` one by one costs beyond the writes. A delete is one step for the work
 * bound, whatever it does, but in V8 a delete of a name that is not there costs more than the write.
 */
function needlessDeletes(list: Declaration[]): string[] {
  const needless: string[] = [];
  const style = new Proxy<Record<string, unknown>>(
    {},
    {
      deleteProperty(own, name) {
        if (!(name in own)) needless.push(String(name));
        return Reflect.deleteProperty(own, name);
      },
    },
  );
  for (const [name, value] of list)
    if (/^(padding|margin|flex)/.test(name) && typeof value === 'number')
      for (const add of [api.addLonghands, api.addWhole]) add(style, name, value);
  return needless;
}

/** Whether a style got a comment though no two of its names set one side. */
const needlessComments = (h: History, ids: number[], style: Record<string, unknown>) =>
  [false, true].every((rtl) => {
    const all = keysOf(h, ids).flatMap(([name]) => longhandsOf(name, rtl));
    return new Set(all).size === all.length;
  }) && Object.values(style).some((value) => String(value).includes('/*'));

const ids = fc.array(fc.nat({ max: 9 }), { maxLength: 5 });
const history = fc.record({
  family: fc.constantFrom(...Object.keys(FAMILIES)),
  steps: fc.array(ids, { minLength: 1, maxLength: 4 }),
  form: fc.constantFrom<History['form']>('object', 'array', 'merge', 'merge twice', 'template', 'react'),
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
              steps: [before, [i, j]],
              form: before.length > 1 ? 'template' : 'object',
              rtl: i > j,
            }),
          })),
    ),
  ),
);

// The same names before and after, with another value for one of them: only that one is written. Written
// as one style, and as entries of an array that a renderer merges.
const changes = Object.entries(FAMILIES).flatMap(([family, pool]) =>
  pool.flatMap((a, i) =>
    pool.flatMap((from, k) =>
      i === k || a[0] !== from[0]
        ? []
        : pool.flatMap((b, j) =>
            b[0] === a[0]
              ? []
              : [true, false].flatMap((first) =>
                  (['object', 'merge', 'react'] as const).map((form) => ({
                    name: `${family}: ${a[0]} from ${from[1]} to ${a[1]} ${first ? 'before' : 'after'} ${b.join(' ')}${form === 'merge' ? ', merged' : form === 'react' ? ', in React' : ''}`,
                    enters: [family],
                    build: (): History => ({
                      family,
                      // To the other value and back.
                      steps: [first ? [k, j] : [j, k], first ? [i, j] : [j, i], first ? [k, j] : [j, k]],
                      form,
                      rtl: i > j,
                    }),
                  })),
                ),
          ),
    ),
  ),
);

// One of two names is gone in the next style, and then the other one is alone or has a refused text.
const removals = Object.entries(FAMILIES).flatMap(([family, pool]) =>
  pool.flatMap((a, i) =>
    pool.flatMap((b, j) =>
      a[0] === b[0]
        ? []
        : pool.flatMap((next, k) =>
            next[0] !== b[0] || pool.slice(k + 1).some(([name]) => name === b[0])
              ? []
              : [
                  {
                    name: `${family}: ${a.join(' ')} is gone from ${b.join(' ')}, then ${next[1]}`,
                    enters: [family],
                    build: (): History => ({ family, steps: [[i, j], [k]], form: 'object', rtl: i > j }),
                  },
                ],
          ),
    ),
  ),
);

// React writes the numbers of a text in rem, on their own and next to the shorthand.
const textSizes = [
  // One size alone: seed 1544241104 found that the model did not read it as rem.
  [[2]],
  [[2], [2, 3]],
  [[0, 2, 3], [0]],
  [
    [2, 0],
    [0, 2],
  ],
].map((steps, i) => ({
  name: `font: sizes in React ${i}`,
  enters: ['font'],
  build: (): History => ({ family: 'font', steps, form: 'react', rtl: false }),
}));

const UPDATE = 'style-order-update';
/** A wrong answer: `change` of what the element shows after the last step. */
const wrong = (name: string, constructed: string, change: Record<string, string | undefined>) => ({
  name,
  law: UPDATE,
  history: { constructed },
  corrupt: (trace: readonly Observation[]) =>
    trace.map(({ checkpoint, value }) => {
      if (checkpoint !== 'elements') return { checkpoint, value };
      const elements = [...(value as Element[])];
      const end: Record<string, string | undefined> = { ...elements.at(-1), ...change };
      for (const side in end) if (end[side] === undefined) delete end[side];
      return { checkpoint, value: [...elements.slice(0, -1), end] };
    }),
});

oracleProperty<History, Element[]>({
  id: UPDATE,
  owns: ['packages/core/src/style-order.js'],
  law: {
    statement:
      "For every sequence of style objects whose texts Chromium accepts, the element ends with the same computed style as a new element that receives only the last object's declarations, in the order our rule gives them. A text that Chromium refuses sets nothing: a value that the same key set before stays, as on a plain <div>. A key that is gone from the last object is gone from the element.",
    authority:
      'Decision by Audit on PR #763, 2026-12-24; the order: CSS Cascade 5, order of appearance, and CSSOM, Decision by Audit on Issue #584, 2026-12-23',
    limits:
      'Set values of one family of properties at a time. An axis is its two sides, and takes the place of a side before it, also with a refused text.',
  },
  histories: {
    arbitrary: history,
    states: Object.keys(FAMILIES),
    runs: 200,
    fixedSeeds: [20261210],
    constructed: [...pairs, ...changes, ...removals, ...textSizes],
  },
  // The groups of sides are a fast path: without them each pair of names is compared.
  work: { ratio: 1 },
  reached: ({ family }) => [family],
  model(h) {
    const element: Element = {};
    const elements: Element[] = [];
    let before: Declaration[] = [];
    for (const ids of h.steps) {
      const after = keysOf(h, ids);
      step(element, before, after, h.rtl);
      elements.push({ ...element });
      before = after;
    }
    return elements;
  },
  driver(h, observe) {
    try {
      const element: Element = {};
      const elements: Element[] = [];
      let before = {};
      let comments = false;
      for (const ids of h.steps) {
        const after = styleOf(h, ids);
        update(element, before, after, h.rtl);
        elements.push({ ...element });
        comments ||= needlessComments(h, ids, after);
        before = after;
      }
      observe('elements', elements);
      observe('needless deletes', needlessDeletes(declarations(h, h.steps.at(-1)!)));
      observe('needless comments', comments);
    } catch (error) {
      observe('elements', { error: String(error) });
    }
  },
  check: (_, trace, expected) =>
    differs('elements', UPDATE, trace, [
      { checkpoint: 'elements', value: expected },
      { checkpoint: 'needless deletes', value: [] },
      { checkpoint: 'needless comments', value: false },
    ]) ?? pass,
  calibrations: [
    wrong(
      'a change of the shorthand alone covers the later longhand',
      'padding: padding 16, then paddingTop 4, from padding 16',
      { 'padding-top': '16px' },
    ),
    wrong(
      'in React, a change of the var() alone loses the longhand after it',
      'padding: padding from 16 to var(--p) before paddingTop 4, in React',
      { 'padding-top': 'var(--p) part 0' },
    ),
    wrong('a refused text is split', 'invalid: padding 16, then padding 5 2px, from padding 16', {
      'padding-right': '2px',
      'padding-left': '2px',
    }),
    wrong(
      'an earlier side is removed because of a refused text',
      'invalid: paddingTop 4, then padding 5 2px, from paddingTop 4',
      { 'padding-top': undefined },
    ),
    wrong('a value stays though its key is gone', 'invalid: padding 16 is gone from paddingTop 4, then -1px', {
      'padding-left': '16px',
    }),
    wrong('a refused text blocks the next valid one', 'invalid: padding from 5 2px to 2px before paddingTop 4', {
      'padding-left': '16px',
    }),
  ],
});

/** What CSS says each shorthand sets. A logical side is one physical side in each direction. */
const SETS: Record<string, string[]> = {
  gap: ['row-gap', 'column-gap'],
  'grid-gap': ['row-gap', 'column-gap'],
  'grid-row-gap': ['row-gap'],
  'grid-column-gap': ['column-gap'],
  overflow: ['overflow-x', 'overflow-y'],
  'overflow-inline': ['overflow-x'],
  'overflow-block': ['overflow-y'],
  'flex-flow': ['flex-direction', 'flex-wrap'],
  'grid-row': ['grid-row-start', 'grid-row-end'],
  'grid-column': ['grid-column-start', 'grid-column-end'],
  'grid-area': ['grid-row', 'grid-column'],
  'grid-template': ['grid-template-rows', 'grid-template-columns', 'grid-template-areas'],
  grid: ['grid-template', 'grid-auto-rows', 'grid-auto-columns', 'grid-auto-flow'],
  transition: ['transition-delay', 'transition-duration', 'transition-property'],
  outline: ['outline-color', 'outline-style', 'outline-width'],
  flex: PARTS.flex,
  font: PARTS.font,
  background: ['background-color', 'background-image'],
};
for (const place of ['items', 'content', 'self']) SETS[`place-${place}`] = [`align-${place}`, `justify-${place}`];
for (const size of ['', 'min-', 'max-']) {
  SETS[`${size}inline-size`] = [`${size}width`];
  SETS[`${size}block-size`] = [`${size}height`];
}
const FLOW = ['block-start', 'block-end', 'inline-start', 'inline-end'];
for (const [box, end] of ['padding', 'margin', 'scroll-margin', 'scroll-padding', 'inset', 'border'].flatMap((box) =>
  box === 'border' ? ['', '-width', '-style', '-color'].map((end) => [box, end]) : [[box, '']],
)) {
  SETS[box + end] = SIDES.map((side) => `${box}-${side}${end}`);
  for (const axis of ['block', 'inline'])
    SETS[`${box}-${axis}${end}`] = [`${box}-${axis}-start${end}`, `${box}-${axis}-end${end}`];
  SETS[`${box}-vertical${end}`] = [`${box}-top${end}`, `${box}-bottom${end}`];
  SETS[`${box}-horizontal${end}`] = [`${box}-left${end}`, `${box}-right${end}`];
}
for (const side of [...SIDES, ...FLOW, 'block', 'inline'])
  SETS[`border-${side}`] = ['width', 'style', 'color'].map((part) => `border-${side}-${part}`);
SETS.border = SIDES.map((side) => `border-${side}`);
SETS['border-radius'] = CORNERS;

function sidesOf(name: string, rtl: boolean): string[] {
  const sets = SETS[name];
  if (sets !== undefined) return sets.flatMap((longhand) => sidesOf(longhand, rtl));
  const start = rtl ? 'right' : 'left';
  const end = rtl ? 'left' : 'right';
  const corner = /^border-(start|end)-(start|end)-radius$/.exec(name);
  if (corner)
    return [`border-${corner[1] === 'start' ? 'top' : 'bottom'}-${corner[2] === 'start' ? start : end}-radius`];
  return [
    name
      .replace('block-start', 'top')
      .replace('block-end', 'bottom')
      .replace('inline-start', start)
      .replace('inline-end', end)
      .replace(/^inset-/, ''),
  ];
}
const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
const isUnset = (value: unknown) =>
  value === undefined || Number.isNaN(value) || (typeof value === 'string' && value.trim() === '');
/** Whether two names of the style set the same side, in either direction. */
const meets = (style: Declaration[]) =>
  [false, true].some((rtl) => {
    const all = style.filter(([, value]) => !isUnset(value)).flatMap(([name]) => sidesOf(kebab(name), rtl));
    return new Set(all).size < all.length;
  });

const edges = (box: string, end = '') =>
  ['', 'Top', 'Left', 'Block', 'Inline', 'BlockStart', 'BlockEnd', 'InlineStart', 'InlineEnd'].map(
    (edge) => box + edge + end,
  );
const NAMES: Record<string, string[]> = {
  padding: [...edges('padding'), 'paddingVertical', 'paddingHorizontal'],
  margin: [...edges('margin'), 'marginVertical', 'marginHorizontal'],
  'scroll margin': edges('scrollMargin'),
  'scroll padding': edges('scrollPadding'),
  inset: ['top', 'right', 'bottom', 'left', ...edges('inset').filter((name) => !/Top|Left/.test(name))],
  border: [...edges('border'), ...edges('border', 'Width'), ...edges('border', 'Color'), 'borderTopStyle'],
  radius: ['', 'TopLeft', 'TopRight', 'BottomRight', 'StartStart', 'StartEnd', 'EndStart', 'EndEnd'].map(
    (corner) => `border${corner}Radius`,
  ),
  gap: ['gap', 'rowGap', 'columnGap', 'gridGap', 'gridRowGap', 'gridColumnGap'],
  overflow: ['overflow', 'overflowX', 'overflowY', 'overflowInline', 'overflowBlock'],
  size: ['', 'min', 'max'].flatMap((limit) =>
    ['width', 'height', 'inlineSize', 'blockSize'].map((name) =>
      limit === '' ? name : limit + name[0].toUpperCase() + name.slice(1),
    ),
  ),
  flex: ['flex', 'flexGrow', 'flexShrink', 'flexBasis', 'flexFlow', 'flexDirection', 'flexWrap'],
  place: ['placeItems', 'alignItems', 'justifyItems', 'placeSelf', 'alignSelf', 'justifySelf', 'alignContent'],
  grid: ['grid', 'gridTemplate', 'gridTemplateRows', 'gridTemplateColumns', 'gridTemplateAreas', 'gridAutoFlow'],
  area: ['gridArea', 'gridRow', 'gridColumn', 'gridRowStart', 'gridRowEnd', 'gridColumnStart', 'gridColumnEnd'],
  text: ['font', 'fontSize', 'fontWeight', 'lineHeight', 'color'],
  paint: ['background', 'backgroundColor', 'backgroundImage', 'outline', 'outlineColor', 'outlineWidth'],
  motion: ['transition', 'transitionDelay', 'transitionDuration', 'transform', 'opacity'],
};
const names = Object.values(NAMES).flat();
type Identity = { group: string; styles: Declaration[][] };
const setValue = fc.constantFrom<any>(4, 5, 'var(--v)', '1px 2px', undefined, '', ' ');
const identities = fc.record({
  group: fc.constantFrom(...Object.keys(NAMES)),
  styles: fc.array(
    fc.uniqueArray(fc.tuple(fc.constantFrom(...names), setValue), { selector: ([name]) => name, maxLength: 5 }),
    { minLength: 1, maxLength: 2000, size: 'xsmall' },
  ),
});

// Every two names of a group in both orders, with a value that can be split and one that cannot.
const everyTwo = Object.entries(NAMES).map(([group, own]) => ({
  name: `every two names of ${group}`,
  enters: [group],
  build: (): Identity => ({
    group,
    styles: own.flatMap((a) =>
      own.flatMap((b) =>
        a === b
          ? []
          : [4, 'var(--v)'].map((value): Declaration[] => [
              [a, value],
              [b, 5],
            ]),
      ),
    ),
  }),
}));

oracleProperty<Identity, Record<string, unknown>>({
  id: 'style-order-identity',
  owns: ['packages/core/src/style-order.js'],
  law: {
    statement:
      'For every style in which no two names set the same side, the style object itself is returned, and for every style no input is changed.',
    authority: 'Decision by Audit on Issue #584, 2026-12-23',
    limits: 'Horizontal writing, in both directions. The names are the ones of the families above.',
  },
  histories: {
    arbitrary: identities,
    states: Object.keys(NAMES),
    runs: 200,
    fixedSeeds: [20261210],
    constructed: everyTwo,
  },
  reached: ({ group }) => [group],
  model: ({ styles }) =>
    Object.fromEntries(styles.map((style, i) => [`${i} ${style.join(' ')}`, meets(style) ? 'any' : 'itself'])),
  driver({ styles }, observe) {
    const seen: Record<string, unknown> = {};
    for (const [i, list] of styles.entries()) {
      const style = Object.fromEntries(list);
      const [base, part] = [Object.fromEntries(list.slice(0, 1)), Object.fromEntries(list.slice(1))];
      const text = () => JSON.stringify([style, base, part].map((input) => Object.entries(input)));
      const before = text();
      const same = [api.webSourceOrder, api.encoderOrder, api.inSourceOrder].every((order) => order(style) === style);
      api.mergeStyle(base, part);
      seen[`${i} ${list.join(' ')}`] = text() !== before ? 'changed' : meets(list) ? 'any' : same ? 'itself' : 'a copy';
    }
    observe('styles', seen);
  },
  check: (_, trace, expected) =>
    differs('styles', 'style-order-identity', trace, [{ checkpoint: 'styles', value: expected }]) ?? pass,
  calibrations: ['a copy', 'changed'].map((wrong) => ({
    name: wrong === 'changed' ? 'an input that was changed' : 'an equal copy',
    law: 'style-order-identity',
    history: { constructed: 'every two names of size' },
    corrupt: (trace: readonly Observation[]) =>
      trace.map(({ checkpoint, value }) => ({
        checkpoint,
        value: { ...(value as object), '0 width,4 height,5': wrong },
      })),
  })),
});

const AGAIN = 'style-order-again';
oracleProperty<Identity, Record<string, unknown>>({
  id: AGAIN,
  owns: ['packages/core/src/style-order.js'],
  law: {
    statement: 'For every style, ordering it twice gives the same text as ordering it once.',
    authority: 'Decision by Audit on PR #763, 2026-12-24',
    limits: 'The order for the web. The names and values are the ones of the law above.',
  },
  histories: {
    arbitrary: identities,
    states: Object.keys(NAMES),
    runs: 200,
    fixedSeeds: [20261210],
    constructed: everyTwo,
  },
  reached: ({ group }) => [group],
  model: ({ styles }) => Object.fromEntries(styles.map((style, i) => [`${i} ${style.join(' ')}`, 'the same'])),
  driver({ styles }, observe) {
    const seen: Record<string, unknown> = {};
    for (const [i, list] of styles.entries()) {
      const text = (style: object) => Object.entries(style).join('; ');
      const once = api.webSourceOrder(Object.fromEntries(list));
      // Ordered again as it is, and merged into a new style, as a component does with a style it is given.
      const again = [api.webSourceOrder(once), api.mergeStyle({}, once)].map(text);
      seen[`${i} ${list.join(' ')}`] = again.find((twice) => twice !== text(once)) ?? 'the same';
    }
    observe('styles', seen);
  },
  check: (_, trace, expected) => differs('styles', AGAIN, trace, [{ checkpoint: 'styles', value: expected }]) ?? pass,
  calibrations: [
    {
      name: 'the comment of the first time stays in the text',
      law: AGAIN,
      history: { constructed: 'every two names of gap' },
      corrupt: (trace: readonly Observation[]) =>
        trace.map(({ checkpoint, value }) => ({
          checkpoint,
          value: { ...(value as object), '0 gap,4 rowGap,5': 'gap,4px/*gap:4px;rowGap:5px*//*gap:4px;rowGap:5px*/' },
        })),
    },
  ],
});
