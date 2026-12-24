// One shorthand and one longhand of each family, and what CSS makes of them. The model writes every
// declaration to its longhands in source order, so the later one wins. The web test asks Chromium.
type Value = string | number;
export type Declaration = [name: string, value: Value];
/** One style object of a `style` array, in source order. */
export type Part = Declaration[];

type Family = {
  short: [string, Value, Value];
  long: [string, Value, Value];
  /** React's `View` takes the React Native names only. */
  react: boolean;
  /** What else the element needs to show the property. */
  base?: Declaration;
};

const sides = ['top', 'right', 'bottom', 'left'];
const each = (before: string, after = '') => sides.map((side) => `${before}${side}${after}`);
const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((corner) => `border-${corner}-radius`);

export const FAMILIES: Record<string, Family> = {
  padding: { short: ['padding', 16, 10], long: ['paddingTop', 4, 6], react: true },
  'padding axis': { short: ['paddingVertical', 16, 10], long: ['paddingTop', 4, 6], react: true },
  'padding and axis': { short: ['padding', 16, 10], long: ['paddingVertical', 4, 6], react: true },
  margin: { short: ['margin', 16, 10], long: ['marginLeft', 4, 6], react: true },
  inset: { short: ['inset', 16, 10], long: ['top', 4, 6], react: true },
  borderWidth: {
    short: ['borderWidth', 3, 5],
    long: ['borderTopWidth', 2, 1],
    react: true,
    base: ['borderStyle', 'solid'],
  },
  borderColor: {
    short: ['borderColor', '#0000ff', '#00ff00'],
    long: ['borderTopColor', '#ff0000', '#ffff00'],
    react: true,
  },
  borderStyle: { short: ['borderStyle', 'dashed', 'solid'], long: ['borderTopStyle', 'dotted', 'none'], react: false },
  borderRadius: { short: ['borderRadius', 4, 8], long: ['borderTopLeftRadius', 0, 2], react: true },
  gap: { short: ['gap', 3, 5], long: ['rowGap', 2, 1], react: true },
  flex: { short: ['flex', 1, 3], long: ['flexGrow', 2, 5], react: true },
  overflow: { short: ['overflow', 'hidden', 'scroll'], long: ['overflowX', 'scroll', 'hidden'], react: true },
  background: {
    short: ['background', '#0000ff', '#00ff00'],
    long: ['backgroundColor', '#ff0000', '#ffff00'],
    react: false,
  },
};

const borders = ['-width', '-color', '-style'].flatMap((kind) => each('border-', kind));
/** The variables that the values below read. */
export const VARIABLES =
  '--f:2 3 10px;--f2:4;--g:3px 7px;--w:3px;--w2:6px;--c:#0000ff;--b:4px solid #00ff00;--b2:7px dotted #123456;--r:5px 9px;--r2:12px';

/**
 * What cannot be written as longhands: a shorthand of unlike values, a `var()`, whose parts only the
 * element knows, and a logical side, which is another physical side in right-to-left text. `read` is
 * what the test compares. React's `View` takes a `var()`, and no `border` and no logical side.
 */
export const WHOLE_FAMILIES: Record<string, Family & { read: string[] }> = {
  'border text': {
    short: ['border', '3px solid #0000ff', '5px dashed #00ff00'],
    long: ['borderTopWidth', 2, 1],
    react: false,
    read: borders,
  },
  'border var()': {
    short: ['border', 'var(--w) solid var(--c)', 'var(--b2)'],
    long: ['borderTopColor', '#ff0000', 'var(--c)'],
    react: false,
    read: borders,
  },
  'borderRadius var()': {
    short: ['borderRadius', 'var(--r)', 'var(--r2)'],
    long: ['borderTopLeftRadius', 0, 'var(--w)'],
    react: true,
    read: corners,
  },
  'padding var()': {
    short: ['padding', 'var(--r2)', 'var(--r)'],
    long: ['paddingTop', 4, 'var(--w)'],
    react: true,
    read: each('padding-'),
  },
  'padding var() and axis': {
    short: ['padding', 'var(--r2)', 'var(--r)'],
    long: ['paddingHorizontal', 4, 'var(--w)'],
    react: true,
    read: each('padding-'),
  },
  'margin var()': {
    short: ['margin', 'var(--r2)', 'var(--r)'],
    long: ['marginLeft', 4, 'var(--w)'],
    react: true,
    read: each('margin-'),
  },
  'flex var()': {
    short: ['flex', 'var(--f)', 'var(--f2)'],
    long: ['flexShrink', 2, 'var(--f2)'],
    react: true,
    read: ['flex-grow', 'flex-shrink', 'flex-basis'],
  },
  'gap var()': {
    short: ['gap', 'var(--g)', 'var(--w)'],
    long: ['rowGap', 2, 'var(--w2)'],
    react: true,
    read: ['row-gap', 'column-gap'],
  },
  'physical and logical side': {
    short: ['paddingInlineStart', 16, 10],
    long: ['paddingLeft', 4, 6],
    react: false,
    read: each('padding-'),
  },
  'axis and logical side': {
    short: ['paddingHorizontal', 16, 10],
    long: ['paddingInlineStart', 4, 6],
    react: false,
    read: each('padding-'),
  },
  'margin and logical side': {
    short: ['margin', 16, 10],
    long: ['marginInlineEnd', 4, 6],
    react: false,
    read: each('margin-'),
  },
  'inset and logical side': {
    short: ['inset', 16, 10],
    long: ['insetInlineStart', 4, 6],
    react: false,
    read: sides,
    base: ['position', 'relative'],
  },
};

/** One declaration as CSS text, as the app wrote it. */
export const written = ([name, value]: Declaration): [string, string][] => {
  const text = typeof value === 'number' && !name.startsWith('flex') ? `${value}px` : String(value);
  return name === 'paddingHorizontal'
    ? ['padding-left', 'padding-right'].map((side) => [side, text])
    : [[kebab(name), text]];
};

/** The CSS longhands of each name above, and of each property that native stores. */
export const LONGHANDS: Record<string, string[]> = {
  padding: each('padding-'),
  paddingVertical: ['padding-top', 'padding-bottom'],
  margin: each('margin-'),
  inset: sides,
  borderWidth: each('border-', '-width'),
  borderColor: each('border-', '-color'),
  borderStyle: each('border-', '-style'),
  borderRadius: corners,
  gap: ['row-gap', 'column-gap'],
  overflow: ['overflow-x', 'overflow-y'],
  background: ['background-color'],
};

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());

/** The longhand declarations of one declaration, as CSS text. */
export function longhands([name, value]: Declaration): [string, string][] {
  if (name === 'flex')
    return [
      ['flex-grow', String(value)],
      ['flex-shrink', '1'],
      ['flex-basis', '0px'],
    ];
  const text = typeof value === 'number' && name !== 'flexGrow' ? `${value}px` : String(value);
  return (LONGHANDS[name] ?? [kebab(name)]).map((longhand) => [longhand, text]);
}

export const modelOf = (parts: Part[]) => Object.fromEntries(parts.flat().flatMap(longhands));

/**
 * Text values, which React and Octane both take (#746): the later declaration wins there too. `split` is
 * what each side gets.
 */
export const TEXT_FAMILIES: Record<string, { short: Declaration; long: Declaration; split: [string, string][] }> = {
  'padding of two values': {
    short: ['padding', '4px 8px'],
    long: ['paddingLeft', 2],
    split: [
      ['padding-top', '4px'],
      ['padding-right', '8px'],
      ['padding-bottom', '4px'],
      ['padding-left', '8px'],
    ],
  },
  'margin of three values': {
    short: ['margin', '1rem auto 25%'],
    long: ['marginTop', '3px'],
    split: [
      ['margin-top', '1rem'],
      ['margin-right', 'auto'],
      ['margin-bottom', '25%'],
      ['margin-left', 'auto'],
    ],
  },
  'flex of three values': {
    short: ['flex', '2 3 10px'],
    long: ['flexShrink', 5],
    split: [
      ['flex-grow', '2'],
      ['flex-shrink', '3'],
      ['flex-basis', '10px'],
    ],
  },
};

/** Every way to write the two properties once: the later declaration wins, also over the entries of an array. */
export function firstRenders({ short, long }: Family): Record<string, Part[]> {
  const [S, L]: Declaration[] = [
    [short[0], short[1]],
    [long[0], long[1]],
  ];
  const [S2, L2]: Declaration[] = [
    [short[0], short[2]],
    [long[0], long[2]],
  ];
  return {
    'longhand, then shorthand': [[L, S]],
    'shorthand, then longhand': [[S, L]],
    'the longhand in an earlier entry': [[L], [S]],
    'the longhand in a later entry': [[S], [L]],
    'a later entry sets the longhand again': [[L, S], [L2]],
    'a later entry sets the shorthand again': [[S, L], [S2]],
  };
}

/** Two renders of the same element. */
export function updates({ short, long }: Family): Record<string, [Part[], Part[]]> {
  const s = (i: 1 | 2): Declaration => [short[0], short[i]];
  const l = (i: 1 | 2): Declaration => [long[0], long[i]];
  return Object.fromEntries(
    ([true, false] as const).flatMap((shortFirst) => {
      const part = (a: 1 | 2 | 0, b: 1 | 2 | 0): Part[] => {
        const both = [a ? [s(a)] : [], b ? [l(b)] : []];
        return [(shortFirst ? both : both.reverse()).flat()];
      };
      const order = shortFirst ? 'shorthand first' : 'longhand first';
      return [
        [`${order}: only the shorthand changes`, [part(1, 1), part(2, 1)]],
        [`${order}: only the longhand changes`, [part(1, 1), part(1, 2)]],
        [`${order}: the shorthand goes`, [part(1, 1), part(0, 1)]],
        [`${order}: the longhand goes`, [part(1, 1), part(1, 0)]],
        [`${order}: the shorthand comes`, [part(0, 1), part(1, 1)]],
        [`${order}: the longhand comes`, [part(1, 0), part(1, 1)]],
      ] as [string, [Part[], Part[]]][];
    }),
  );
}

/** As an app writes it: one object, or an array of them. */
export function styleOf(parts: Part[], base?: Declaration): any {
  const objects = parts.map((part) => Object.fromEntries(part));
  if (base) objects[0] = { [base[0]]: base[1], ...objects[0] };
  return objects.length === 1 ? objects[0] : objects;
}
