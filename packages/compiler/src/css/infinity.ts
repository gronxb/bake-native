// calc() of an infinite length -> the finite length the engine reads.
//
// Tailwind v4 writes `rounded-full` as `calc(infinity * 1px)`. Its production pass (Lightning CSS,
// which `@tailwindcss/postcss` runs only when NODE_ENV is production) folds that to 2147483647px,
// the value `bake build` ships. `bake dev` runs Tailwind for development and gets the calc() as
// written, which the engine cannot parse. Folding it here gives both the same stylesheet.
import { replaceCalls } from './utils.ts';

export const INFINITY = /\binfinity\b/i;

/** Lengths and percentages: the units Tailwind's production pass folds to a finite length. */
const LENGTH =
  /^(?:%|px|r?em|r?ex|r?ch|r?cap|r?ic|r?lh|[svld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max)|cm|mm|q|in|pt|pc)$/;
const TERM = /^([+-]?)infinity$|^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/i;

/** The arguments of a calc() that is ±infinity times one non-zero length, as that length; else null.
 *  `calc(-infinity * 1px)` -> `-2147483648px`. Zero, bare numbers, sums and other units stay as written. */
export function infiniteLength(args: string): string | null {
  let negative = false,
    infinite = false,
    unit: string | null = null;
  for (const term of args.split('*')) {
    const m = TERM.exec(term.trim());
    if (!m) return null;
    if (m[2] === undefined) {
      infinite = true;
      negative = negative !== (m[1] === '-');
      continue;
    }
    const value = Number(m[2]);
    if (!value || !Number.isFinite(value)) return null;
    negative = negative !== value < 0;
    if (!m[3]) continue;
    if (unit !== null || !LENGTH.test(m[3].toLowerCase())) return null;
    unit = m[3].toLowerCase();
  }
  return infinite && unit !== null ? `${negative ? '-2147483648' : '2147483647'}${unit}` : null;
}

/** Every `calc(±infinity * <length>)` in a declaration value -> its finite length. */
export const lowerInfinity = (value: string): string =>
  INFINITY.test(value) ? replaceCalls(value, /\b(calc)\(/gi, (_, args) => infiniteLength(args)) : value;
