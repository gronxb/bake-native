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
  inset: { short: ['inset', 16, 10], long: ['top', 4, 6], react: false },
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
  overflow: { short: ['overflow', 'hidden', 'scroll'], long: ['overflowX', 'scroll', 'hidden'], react: false },
  background: {
    short: ['background', '#0000ff', '#00ff00'],
    long: ['backgroundColor', '#ff0000', '#ffff00'],
    react: false,
  },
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
