/**
 * Which rows of a List that are 0 high get an element. Without a limit, a closed section of 3000 rows would
 * have 3000 elements, because all of them fit on the screen. The rows nearest to the viewport come first.
 *
 * A row without an element cannot say that it grew. So its height is only a guess when something tells that it
 * may have changed, and rows with a guess come before all others until they are measured again.
 */
export function createEmptyRows() {
  /** The items that were measured with a height of 0. Every other row that is 0 high is a guess. */
  let measured = new Set();
  let guessesWait = false;

  return {
    /** Whether a guess got no element in the last `choose`. */
    get guessesWait() {
      return guessesWait;
    },
    isGuess: (item) => !measured.has(item),
    measure(item) {
      measured.add(item);
    },
    forget(item) {
      measured.delete(item);
    },
    /** New data: items that went are let go. A new object in the place of one is a guess. */
    keepOnly(data) {
      if (measured.size) measured = new Set(data.filter((item) => measured.has(item)));
    },
    /**
     * At most `limit` rows of `runs`, which are `{ from, to, distance, fromEnd }`: rows that follow each other,
     * how far they are from the viewport, and whether the last one is the nearest.
     */
    choose(runs, data, limit) {
      const guesses = [];
      const known = [];
      guessesWait = false;
      for (const { from, to, fromEnd } of runs.sort((a, b) => a.distance - b.distance)) {
        for (let n = 0; n < to - from; n++) {
          const row = fromEnd ? to - 1 - n : from + n;
          if (measured.has(data[row])) {
            if (known.length < limit) known.push(row);
          } else if (guesses.length < limit) guesses.push(row);
          else {
            guessesWait = true;
            return new Set(guesses);
          }
        }
      }
      return new Set(guesses.concat(known.slice(0, limit - guesses.length)));
    },
  };
}
