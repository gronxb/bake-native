/**
 * Which rows of a List that are 0 high get an element. Without a limit, a closed section of 3000 rows would
 * have 3000 elements, because all of them fit on the screen. Rows that follow each other are a run, and each run
 * near the viewport has one element at least. The rows nearest to the viewport come first.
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
     * The rows of `runs` that get an element. A run is `{ from, to, distance, fromEnd }`: empty rows that follow
     * each other, how far they are from the viewport, and whether the last one is the nearest.
     * Each run has one row, also above `limit`: without it nothing tells when the run grows. Then come the
     * guesses, then the others, up to `limit`.
     */
    choose(runs, data, limit) {
      const rows = new Set();
      const guesses = [];
      const known = [];
      for (const { from, to, fromEnd } of runs.sort((a, b) => a.distance - b.distance)) {
        const nearest = fromEnd ? to - 1 : from;
        let speaker = nearest;
        for (let n = 0; n < to - from; n++) {
          const row = fromEnd ? nearest - n : nearest + n;
          if (measured.has(data[row])) {
            if (known.length < limit) known.push(row);
          } else {
            if (measured.has(data[speaker])) speaker = row;
            // One more than fits, to know that a guess waits.
            if (guesses.length <= limit + rows.size) guesses.push(row);
            else break;
          }
        }
        rows.add(speaker);
      }
      for (const row of guesses) if (rows.size < limit) rows.add(row);
      guessesWait = guesses.some((row) => !rows.has(row));
      for (const row of known) if (rows.size < limit) rows.add(row);
      return rows;
    },
  };
}
