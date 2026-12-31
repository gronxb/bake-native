// The last line of a build that makes a feature package or its bundle: how to check an over-the-air update.
import { relative, resolve } from 'node:path';

/** One line per target. The installed app compares nothing, so the check has to run before an update is published. */
export const updateCheckLines = (targets: readonly string[], out: string, cwd = process.cwd()): string[] =>
  targets
    .filter((target) => target === 'ios' || target === 'android')
    .map((target) => {
      const dir = relative(cwd, resolve(cwd, out, target)).replaceAll('\\', '/');
      return `Before you publish this as an update: npx bake release check ${dir} --against <the ${target === 'ios' ? '.xcframework' : '.aar'} you shipped>`;
    });
