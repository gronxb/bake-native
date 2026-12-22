// Refuses app code that adds a stylesheet to a native screen while it runs: the build checks every
// stylesheet it can see, and this is the one way around it.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { lineStartsOf, mayRegisterStylesheet, parseSync, runtimeStylesheetIssues } from '@bake-native/compiler';
import { type BuildFinding, realpathOr } from './build-checks.ts';

/** The name of the package `file` belongs to. */
function owner(file: string): string | undefined {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      const { name } = JSON.parse(readFileSync(manifest, 'utf8'));
      if (name) return name;
    }
    if (dir === dirname(dir)) return undefined;
  }
}

export function runtimeStylesheets(root: string) {
  const errors: BuildFinding[] = [];
  return {
    errors,
    plugin: {
      name: 'bake-runtime-stylesheets',
      enforce: 'pre' as const,
      transform: {
        // Before the compilers: what the module calls, not what they write into it.
        order: 'pre' as const,
        filter: { id: /\.(?:[cm]?[jt]sx?|tsrx)$/, code: /registerUniversalStyles|sendStyles|addStylesheet/ },
        handler(code: string, id: string) {
          if (!mayRegisterStylesheet(code) || owner(realpathOr(id))?.startsWith('@bake-native/')) return;
          const { program } = parseSync(id, code, id.endsWith('.tsrx') ? { lang: 'tsrx' } : {});
          const starts = lineStartsOf(code);
          for (const { start, ...issue } of runtimeStylesheetIssues(program)) {
            const line = starts.filter((at) => at <= start).length;
            errors.push({
              file: relative(root, id).replaceAll('\\', '/'),
              line,
              column: start - starts[line - 1] + 1,
              ...issue,
            });
          }
        },
      },
    },
  };
}
