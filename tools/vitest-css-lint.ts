// Builds the CSS checker that `bake build` runs before the first test starts, when a selected test file needs it.
// A cold `cargo build` inside a test would use up the time limit of that test. A current one takes no time.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { TestProject } from 'vitest/node';
import { nativeTool } from '../packages/cli/src/toolchain.ts';

/** What a test file or its helper names when it builds an app or checks CSS. */
const USES = /(?:packages\/cli|\.\.)\/dist\/(?:bake|internal)\.js|nativeTool|buildTargets|lintCSS|check-support/;

/** Whether `file`, or a test helper that it imports, uses the CSS checker. */
export function usesCssLint(file: string, read = (path: string) => readFileSync(path, 'utf8')): boolean {
  const text = read(file);
  if (USES.test(text)) return true;
  return [...text.matchAll(/from '(\.[^']*\.ts)'/g)].some(([, helper]) => {
    const path = resolve(dirname(file), helper!);
    return !/[\\/]src[\\/]/.test(path) && USES.test(read(path));
  });
}

export default function setup({ vitest }: TestProject): void {
  if (!vitest.state.getPaths().some((file) => usesCssLint(file))) return;
  try {
    nativeTool('bake-css-lint');
  } catch (error) {
    // The other tests can run. Each test that needs it fails at once with the same message.
    console.error(`${(error as Error).message}\n`);
  }
}
