// A long run gives the merge queue a turn between two pairs (AGENTS.md, "Benches on the Mac mini").
// run-android.sh makes the file and removes it at the end, see ../host-check/hold-merges.sh.
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';

export const HELD = 20 * 60_000; // so long at most without a turn for the queue
const TURN = 10 * 60_000; // and so long at most is its turn

/**
 * A function to call before each pair. `hold`: the file, which has to be ours: it has `mine` in it. `looked`: the queue writes it after a look with
 * nothing left to do. It says whether the queue had a turn, and throws when the file is not ours any more: then nobody may go on.
 */
export function turns({ hold, looked, mine, now = Date.now, sleep, say = () => {} }) {
  let since = now();
  const read = (file) => {
    try {
      return readFileSync(file, 'utf8');
    } catch {}
  };
  const time = () => {
    try {
      return statSync(looked).mtimeMs;
    } catch {
      return 0;
    }
  };
  return async () => {
    if (now() - since < HELD) return false;
    const text = read(hold);
    if (!text?.includes(mine)) throw new Error('the file that holds the merges is not ours any more');
    const before = time();
    const removed = now();
    rmSync(hold);
    while (time() === before && now() - removed < TURN) await sleep(5000);
    try {
      writeFileSync(hold, text, { flag: 'wx' });
    } catch {
      throw new Error('another bench holds the merges now');
    }
    since = now();
    say(`the merge queue had a turn of ${Math.round((since - removed) / 1000)} s`);
    return true;
  };
}
