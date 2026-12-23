// Whether a value of the build machine reached the prepared first screen (#701, #713).
//
// A module may read the clock, a random number, the time zone or the language while it loads: many
// packages do, and most never show it. bake-prelude.js answers such a read with a sample and marks it
// `open`. The screen is then evaluated again with other samples. The same bytes: the value is not on
// the screen. Other bytes: one read at a time is changed, to name the ones that are.
//
// Limit: code that only tests a condition (a holiday, a certain year) can look the same with every sample.

/** A read whose value can be changed. `kind`: `zone` follows the UTC offset, `value` any other sample. */
export interface OpenRead {
  what: string;
  stack: string;
  kind: 'value' | 'zone';
  load?: boolean;
}

/** What an evaluation changes. No `only`: every read of that kind. `zone`: minutes east of UTC. */
export interface Sample {
  /** Which of the other values: 1 or 2. */
  value?: number;
  zone?: number;
  only?: string;
}

// The first screen has UTC. Of any moment, UTC-11:30 has another hour and other minutes, and the two are 25.5
// hours apart, so one of them has another date (and year, at its end). They find what any real zone changes.
export const ZONES = [-690, 840];

/** The name bake-prelude.js knows a read by: reads of one place are changed together. */
export const readKey = ({ what, stack }: Pick<OpenRead, 'what' | 'stack'>): string => `${what}\n${stack}`;

export type Comparison = { screen: 'same' } | { screen: 'unstable' } | { screen: 'differs'; reads: OpenRead[] };

/** `evaluate` returns the prepared screen as text or bytes that `===` compares; `first` is the one with `{}`. */
export function compareSamples(reads: OpenRead[], first: string, evaluate: (sample: Sample) => string): Comparison {
  const places = [...new Map(reads.map((r) => [readKey(r), r])).values()];
  if (!places.length) return { screen: 'same' };
  // The control: without it a difference would say nothing about the reads.
  if (evaluate({}) !== first) return { screen: 'unstable' };
  const found: OpenRead[] = [];
  for (const kind of ['value', 'zone'] as const) {
    const mine = places.filter((r) => r.kind === kind);
    if (!mine.length) continue;
    const samples: Sample[] = kind === 'value' ? [{ value: 1 }, { value: 2 }] : ZONES.map((zone) => ({ zone }));
    const changing = samples.filter((sample) => evaluate(sample) !== first);
    if (!changing.length) continue;
    const alone = mine.filter((r) => changing.some((sample) => evaluate({ ...sample, only: readKey(r) }) !== first));
    // Reads that change the screen only together are all named.
    found.push(...(alone.length ? alone : mine));
  }
  return found.length ? { screen: 'differs', reads: found } : { screen: 'same' };
}
