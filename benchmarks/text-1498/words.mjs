// The word about the machine where the emulator runs. Nothing here looks at that machine: a lane on it runs its own check, its list of processes
// stays there, and only this comes back, one line for each look: "2026-12-28T09:00:00Z quiet" or "2026-12-28T09:00:00Z not quiet".
export const FRESH = 5 * 60_000; // so old may the word be when a run starts
const SLACK = 60_000; // the clocks of two machines, and the time between two looks

/** The lines of the file: [{ at, quiet }]. A wrong line is an error, which does not repeat it: it can name a program. */
export function wordsOf(text) {
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line, i) => {
      const [, time, word] = /^(\S+Z) (quiet|not quiet)\s*$/.exec(line) ?? [];
      const at = Date.parse(time);
      if (!(at > 0)) throw new Error(`line ${i + 1} is not "<time in UTC> quiet" or "<time in UTC> not quiet"`);
      return { at, quiet: word === 'quiet' };
    });
}

/** Whether a run may start: the last word is "quiet" and not old. */
export function calm(words, now) {
  const last = words.toSorted((a, b) => a.at - b.at).at(-1);
  return !!last?.quiet && now - last.at <= FRESH;
}

/** What beside.mjs calls "found", for each pair { began, ended }. A pair without a word is not known, which closes the row. */
export const looksOf = (pairs, words) =>
  pairs.map(({ began, ended }) => {
    const own = words.filter(({ at }) => at >= began && at <= ended + SLACK);
    if (!own.length) return [{ unknown: true }];
    // Not as a process, which would mark the next pair too: that one has words of its own.
    return own.filter(({ quiet }) => !quiet).map(({ at }) => ({ lane: 'load', at: new Date(at).toISOString().slice(11, 19) }));
  });
