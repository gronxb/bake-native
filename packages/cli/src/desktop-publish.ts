import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** One artifact moved from the packaging work directory into the output directory. */
export interface PublishMove {
  leaf: string;
  staged: string;
  output: string;
  /** Where the previous output waits until the whole publish has succeeded. Unique per artifact. */
  backup: string;
}

export interface PublishFs {
  exists(path: string): boolean;
  rename(from: string, to: string): void;
  mkdir(path: string): void;
}

const nodeFs: PublishFs = {
  exists: existsSync,
  rename: renameSync,
  mkdir: (path) => mkdirSync(path, { recursive: true }),
};

/**
 * Plans publishing `leaves` (installers, the app bundle or directory, the update feed) from `work` to `dest`.
 * Every artifact gets its own backup path, so a previous file (`.dmg`) and a previous directory (`.app`)
 * never compete for one name.
 */
export function planDesktopPublish(work: string, dest: string, leaves: readonly string[]): PublishMove[] {
  const seen = new Set<string>();
  const backups = join(work, 'previous');
  return leaves.map((leaf) => {
    if (!leaf || leaf === '.' || leaf === '..' || /[\\/]/.test(leaf)) {
      throw new Error(`Desktop artifact ${JSON.stringify(leaf)} must be a plain file name.`);
    }
    if (seen.has(leaf)) throw new Error(`Desktop artifact ${leaf} is published more than once.`);
    seen.add(leaf);
    return { leaf, staged: join(work, leaf), output: join(dest, leaf), backup: join(backups, leaf) };
  });
}

/**
 * Publishes every planned artifact or none of them: previous outputs move aside first, then the new
 * artifacts move in. Any failure undoes the moves already made, so `dest` keeps the previous release
 * whole and an update feed never describes an installer from another build.
 */
export function commitDesktopPublish(moves: readonly PublishMove[], fs: PublishFs = nodeFs): string[] {
  const missing = moves.filter((move) => !fs.exists(move.staged));
  if (missing.length) {
    throw new Error(`Missing packaged artifacts: ${missing.map((move) => move.staged).join(', ')}`);
  }
  const done: { from: string; to: string }[] = [];
  const move = (from: string, to: string) => {
    fs.rename(from, to);
    done.push({ from, to });
  };
  try {
    const previous = moves.filter(({ output }) => fs.exists(output));
    if (previous.length) fs.mkdir(dirname(previous[0].backup));
    for (const { output, backup } of previous) move(output, backup);
    for (const { staged, output } of moves) move(staged, output);
  } catch (error) {
    const rollbackErrors: unknown[] = [];
    for (const { from, to } of done.reverse()) {
      try {
        fs.rename(to, from);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length) {
      throw new AggregateError([error, ...rollbackErrors], 'Publishing failed and the previous outputs could not all be restored.');
    }
    throw error;
  }
  return moves.map((move) => move.output);
}
