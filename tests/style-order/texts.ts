// Style objects with CSS texts, valid and invalid ones, for the test that asks Chromium what each sets.
import type { Declaration } from './families.ts';

const LENGTHS = (
  '0|1px|2px|10%|1rem|-1px|auto|AUTO|inherit|unset|var(--p)|var(--none)|env(safe-area-inset-top)|calc(1px + 2px)|' +
  'foo|5|2px)|(2px|var(--p))|0x10|1e1px|.5px|1.px|+3px|3PX'
).split('|');
const words = (text: string) => text.split('|');

type TextFamily = {
  words: string[];
  /** The most words that CSS takes, and one more. */
  max: number;
  numbers: number[];
  long: Record<string, (string | number)[]>;
  read: string[];
  base?: Declaration;
  /** React's `View` takes the shorthand only. */
  octane?: true;
};
const sides = ['top', 'right', 'bottom', 'left'];
const around = (before: string, after = '') => sides.map((side) => before + side + after);

export const TEXTS: Record<string, TextFamily> = {
  flex: {
    words: words(
      '0|1|2|0.5|-1|auto|none|initial|inherit|unset|content|0%|25%|12px|-5px|5|1rem|var(--f)|calc(1px + 2px)|foo|0x10|1e1|2)|(2|var(--f))|+1|.5|1.|calc(2)',
    ),
    max: 4,
    numbers: [0, 1, 2],
    long: { flexGrow: [8, 'foo'], flexShrink: [7], flexBasis: ['6px', 'var(--p)', '6'] },
    read: ['flex-grow', 'flex-shrink', 'flex-basis'],
  },
  padding: {
    words: LENGTHS,
    max: 5,
    numbers: [0, 5],
    long: { paddingTop: [4, '6px', 'auto'], paddingLeft: [3, 'var(--p)'] },
    read: around('padding-'),
  },
  margin: {
    words: LENGTHS,
    max: 5,
    numbers: [0, 5],
    long: { marginTop: [4, 'auto', 'foo'], marginLeft: [3, 'var(--p)'] },
    read: around('margin-'),
  },
  inset: {
    words: LENGTHS,
    max: 5,
    numbers: [0, 5],
    long: { top: [4, '6px', 'foo'], left: [3, 'var(--p)'] },
    read: sides,
    base: ['position', 'relative'],
  },
  borderWidth: {
    words: [...LENGTHS, 'thin', 'medium'],
    max: 5,
    numbers: [1, 5],
    long: { borderTopWidth: [4, '6px', '1%'], borderLeftWidth: [3, 'var(--p)'] },
    read: around('border-', '-width'),
    base: ['borderStyle', 'solid'],
  },
  borderStyle: {
    words: words('solid|dashed|dotted|none|hidden|foo|inherit|var(--s)|1px|double|solid)|var(--s))|SOLID'),
    max: 5,
    numbers: [],
    long: { borderTopStyle: ['double', 'foo'], borderLeftStyle: ['groove', 'var(--s)'] },
    read: around('border-', '-style'),
    octane: true,
  },
  borderColor: {
    words: words(
      'red|lime|#123|#12|rgb(1, 2, 3)|rgb(1 2 3 / 50%)|var(--c)|foo|inherit|transparent|currentcolor|1px|red)|rgb(1,2',
    ),
    max: 5,
    numbers: [],
    long: { borderTopColor: ['blue', 'foo'], borderLeftColor: ['green', 'var(--c)'] },
    read: around('border-', '-color'),
  },
  borderRadius: {
    words: [...LENGTHS, '/'],
    max: 5,
    numbers: [0, 5],
    long: { borderTopLeftRadius: [4, '6px 2px', 'foo'], borderBottomRightRadius: [3, 'var(--p)'] },
    read: ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((corner) => `border-${corner}-radius`),
  },
  gap: {
    words: [...LENGTHS, 'normal'],
    max: 3,
    numbers: [0, 5],
    long: { rowGap: [4, '6px', 'foo'], columnGap: [3, 'var(--p)'] },
    read: ['row-gap', 'column-gap'],
  },
  overflow: {
    words: words('hidden|visible|scroll|auto|clip|foo|inherit|var(--o)|1px|hidden)|HIDDEN'),
    max: 3,
    numbers: [],
    long: { overflowX: ['auto', 'foo'], overflowY: ['clip', 'var(--o)'] },
    read: ['overflow-x', 'overflow-y'],
  },
};

/** What the values above read, and what an element inherits. No value is an initial one. */
export const PARENT =
  'position:relative;display:flex;flex-direction:column;width:800px;height:600px;flex:5 6 7px;padding:33px;margin:31px;' +
  'inset:3px;gap:21px;border:11px dotted teal;border-radius:12px;overflow:scroll;--p:9px;--f:2 3 4px;--s:dashed;--c:purple;--o:hidden';

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
const AXES: Record<string, string[]> = {
  paddingVertical: ['padding-top', 'padding-bottom'],
  paddingHorizontal: ['padding-left', 'padding-right'],
  marginVertical: ['margin-top', 'margin-bottom'],
  marginHorizontal: ['margin-left', 'margin-right'],
};

/**
 * The declarations of a style object as CSS, in the order of the object. Two forms are not CSS: a number (a
 * length in px, and for `flex` a grow factor with a basis of 0 or auto), and an axis, which sets its two sides.
 */
export function cssOf(style: Record<string, any>): [string, string][] {
  return Object.entries(style).flatMap(([name, value]): [string, string][] => {
    if (value === undefined) return [];
    if (name === 'flex' && typeof value === 'number') return [['flex', value > 0 ? `${value} 1 0px` : '0 0 auto']];
    const text = typeof value === 'number' && !/^flex(Grow|Shrink)$/.test(name) ? `${value}px` : String(value);
    return (AXES[name] ?? [kebab(name)]).map((property) => [property, text]);
  });
}

export type History = { family: string; steps: (Record<string, any> | undefined)[] };

/** Histories of 1 to 4 styles: a text that changes, a number in its place, a side that comes and goes, no style. */
export function histories(family: string, count: number, seed: number, react = false): History[] {
  const { words, max, numbers, long, base, octane } = TEXTS[family];
  const sides = react && octane ? [] : Object.keys(long);
  const random = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
  const pick = <T>(list: T[]) => list[random(list.length)];
  // Half of the texts have one or two words, or few of them would be valid.
  const text = () => Array.from({ length: 1 + random(random(2) ? Math.min(max, 2) : max) }, () => pick(words));
  const value = () => (numbers.length && random(4) === 0 ? pick(numbers) : text().join(pick([' ', ' ', '  '])));
  return Array.from({ length: count }, () => {
    let entries: Declaration[] = [];
    const side = () => {
      if (sides.length === 0) return;
      const name = pick(sides);
      const at = entries.findIndex(([key]) => key === name);
      if (at >= 0) entries = entries.filter((_, i) => i !== at);
      else entries = random(2) ? [...entries, [name, pick(long[name])]] : [[name, pick(long[name])], ...entries];
    };
    const short = () => {
      const at = entries.findIndex(([key]) => key === family);
      if (at < 0) entries = [...entries, [family, value()]];
      else if (random(5) === 0) entries = entries.filter((_, i) => i !== at);
      else entries = entries.map((entry, i) => (i === at ? [family, value()] : entry));
    };
    short();
    if (random(3)) side();
    const steps: History['steps'] = [];
    for (let left = 1 + random(4); left > 0; left--) {
      steps.push(random(12) === 0 ? undefined : Object.fromEntries([...(base ? [base] : []), ...entries]));
      (random(3) ? short : side)();
    }
    return { family, steps };
  });
}
