// Random changes of one shorthand family at a time, with a fixed seed. Web and native replay the
// same steps: after each one, the element must show what a fresh element with that style shows.
export type Step = Record<string, string | null>;
export type Sequence = { family: string; order: string[]; steps: Step[]; live?: string };

const LENGTHS = ['0px', '3px', '8px', null];
const NARROW = ['1px', '4px', null];
const COLORS = ['#ff0000', '#0000ff', null];
const LINES = ['solid', 'dashed', null];

/** The values of each property; the first one is the shorthand. */
export const FAMILIES: Record<string, Record<string, (string | null)[]>> = {
  border: {
    border: ['2px solid #00ff00', '5px dashed #ff0000', null],
    borderTop: ['3px solid #0000ff', null],
    borderWidth: NARROW,
    borderLeftWidth: NARROW,
    borderColor: COLORS,
    borderTopColor: COLORS,
    borderStyle: LINES,
    borderBottomStyle: LINES,
  },
  borderRadius: { borderRadius: LENGTHS, borderTopLeftRadius: LENGTHS, borderBottomRightRadius: LENGTHS },
  overflow: {
    overflow: ['visible', 'hidden', 'clip', 'scroll', null],
    overflowX: ['hidden', 'auto', 'scroll', null],
    overflowY: ['hidden', 'auto', 'scroll', null],
  },
  inset: { inset: LENGTHS, top: LENGTHS, left: LENGTHS, bottom: LENGTHS },
  gap: { gap: LENGTHS, rowGap: LENGTHS, columnGap: LENGTHS },
  flex: {
    flex: ['1 1 0px', '0 0 auto', '2 3 10px', null],
    flexGrow: ['0', '4', null],
    flexShrink: ['0', '5', null],
    flexBasis: ['auto', '7px', null],
  },
  margin: { margin: LENGTHS, marginTop: LENGTHS, marginRight: LENGTHS, marginInlineStart: ['0px', '6px', null] },
  padding: { padding: LENGTHS, paddingTop: LENGTHS, paddingRight: LENGTHS, paddingInlineStart: ['0px', '6px', null] },
  background: {
    background: ['#00ff00', 'linear-gradient(#ff0000, #0000ff)', null],
    backgroundColor: COLORS,
    backgroundImage: ['none', 'linear-gradient(#0000ff, #00ff00)', null],
  },
  textDecoration: {
    textDecoration: ['underline', 'line-through', 'none', null],
    textDecorationColor: COLORS,
    textDecorationStyle: ['solid', 'dotted', null],
  },
  transition: {
    transition: ['opacity 1s', 'width 2s linear 1s', null],
    transitionDuration: ['3s', null],
    transitionProperty: ['height', null],
    transitionDelay: ['0s', '4s', null],
  },
};

/** Native refuses these properties by design (native-support.json), so its sequences leave them out. */
export const NOT_ON_NATIVE = ['textDecorationColor', 'textDecorationStyle'];

function random(seed: number) {
  let state = seed >>> 0;
  return (below: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

/** `count` sequences of a family. `order` is the order the style is written in. */
export function sequences(family: string, count: number, length: number, without: string[] = []): Sequence[] {
  const next = random([...family].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 562));
  const values = FAMILIES[family];
  const pick = (name: string) => values[name][next(values[name].length)];
  return Array.from({ length: count }, () => {
    const order = Object.keys(values).filter((name) => !without.includes(name));
    for (let i = order.length - 1; i > 0; i--) {
      const j = next(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    const steps: Step[] = [Object.fromEntries(order.map((name) => [name, pick(name)]))];
    while (steps.length < length) {
      const name = order[next(order.length)];
      steps.push({ ...steps.at(-1), [name]: pick(name) });
    }
    return { family, order, steps };
  });
}

/** The shorthand with each longhand, in both orders, one of the two in a signal (`live`) and the other fixed. */
export function pairs(family: string, without: string[] = []): Sequence[] {
  const values = FAMILIES[family];
  const [short, ...longs] = Object.keys(values).filter((name) => !without.includes(name));
  return longs.flatMap((long) =>
    [short, long].flatMap((live) => {
      const fixed = live === short ? long : short;
      return values[fixed]
        .filter((value) => value !== null)
        .flatMap((value) =>
          [
            [short, long],
            [long, short],
          ].map((order) => ({
            family,
            order,
            live,
            // It ends with the first value again, after the signal had none.
            steps: [...values[live], values[live][0]].map((next) => ({ [fixed]: value, [live]: next })),
          })),
        );
    }),
  );
}
