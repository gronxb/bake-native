// The word about the machine where the emulator runs. Nothing here looks at that machine: a lane on it runs its own check, its list of processes
// stays there, and only this comes back, one line for each look: "2026-12-28T09:00:00Z quiet", "... not quiet" or "... ours".
// A word is about the whole time since the word before it, not about one instant. "ours": a build, a test or a lease of ours ran.
export const FRESH = 5 * 60_000; // so old may the word be when a run starts
const SLACK = 60_000; // the clocks of two machines, and the time between two looks

/** The lines of the file: [{ at, word }]. A wrong line is an error, which does not repeat it: it can name a program. */
export function wordsOf(text) {
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line, i) => {
      const [, time, word] = /^(\S+Z) (quiet|not quiet|ours)\s*$/.exec(line) ?? [];
      const at = Date.parse(time);
      if (!(at > 0)) throw new Error(`line ${i + 1} is not "<time in UTC> quiet", "... not quiet" or "... ours"`);
      return { at, word };
    });
}

/** Whether a run may start: the last word is "quiet" and not old. */
export function calm(words, now) {
  const last = words.toSorted((a, b) => a.at - b.at).at(-1);
  return last?.word === 'quiet' && now - last.at <= FRESH;
}

/**
 * What beside.mjs calls "found", for each pair { began, ended }. A pair has to have a word from its own time, and words up to its end. Otherwise it is
 * not known, which closes the row. "ours" makes the run void. A "not quiet" is no process, which would mark the next pair too: that one has words of its own.
 */
export function looksOf(pairs, words) {
  const all = words.toSorted((a, b) => a.at - b.at);
  return pairs.map(({ began, ended }) => {
    const near = ({ at }) => at >= began && at <= ended + SLACK;
    const whole = all.some(({ at }) => at <= began) && all.some(({ at }) => at >= ended);
    if (!whole || !all.some(near)) return [{ unknown: true }];
    // Also a later word, when its time reaches back into the pair.
    return all
      .filter((one, i) => near(one) || (one.at > ended && all[i - 1].at < ended))
      .filter(({ word }) => word !== 'quiet')
      .map(({ at, word }) => ({
        lane: word === 'ours' ? 'ours' : 'load',
        at: new Date(at).toISOString().slice(11, 19),
        ...(word === 'ours' && { load: true }),
      }));
  });
}
