// Refuses app code that adds a stylesheet to a native screen while it runs: the build checks every
// stylesheet it can see, and this is the one way around it.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  lineStartsOf,
  mayRegisterStylesheet,
  parseSync,
  runtimeStylesheetMessage,
  SESSION_FUNCTION,
  STYLESHEET_FUNCTIONS,
  stylesheetLinks,
  type StylesheetLinks,
  type ValueOrigin,
} from '@bake-native/compiler';
import { type BuildFinding, namesIn, realpathOr } from './build-checks.ts';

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
/** BakeNative's own modules, with the ones the build makes (`bake:renderer`). */
const isOurs = (id: string) => id.startsWith('bake:') || !!owner(realpathOr(id))?.startsWith('@bake-native/');

const links = (code: string, id: string): StylesheetLinks =>
  stylesheetLinks(parseSync(id, code, id.endsWith('.tsrx') ? { lang: 'tsrx' } : {}).program);

type Resolve = (source: string, importer: string) => Promise<string | undefined>;

/** Whether `from`, as `importer` names it, is one of BakeNative's values that add a stylesheet. */
async function addsStylesheet(from: ValueOrigin, importer: string, resolve: Resolve, seen = new Set<string>()) {
  if (from.source === null) return true;
  const { source, name } = from;
  const id = source.startsWith('bake:') ? source : await resolve(source, importer);
  // A module the bundler does not find is an error of its own.
  if (id === undefined || seen.has(`${id} ${name}`)) return false;
  seen.add(`${id} ${name}`);
  if (isOurs(id)) return name === SESSION_FUNCTION || STYLESHEET_FUNCTIONS.has(name);
  if (!/\.(?:[cm]?[jt]sx?|tsrx)$/.test(id) || !existsSync(id)) return false;
  const { exports, stars } = links(readFileSync(id, 'utf8'), id);
  // An export of its own wins over `export *`.
  const next = exports.has(name) ? [exports.get(name)] : stars.map((star) => ({ source: star, name }));
  for (const origin of next) if (origin && (await addsStylesheet(origin, id, resolve, seen))) return true;
  return false;
}

export function runtimeStylesheets(root: string) {
  const nameOf = namesIn(root);
  const errors: BuildFinding[] = [];
  return {
    errors,
    plugin: {
      name: 'bake-runtime-stylesheets',
      enforce: 'pre' as const,
      transform: {
        // Before the compilers: what the module calls, not what they write into it.
        order: 'pre' as const,
        filter: {
          id: /\.(?:[cm]?[jt]sx?|tsrx)$/,
          code: /registerUniversalStyles|sendStyles|addStylesheet|__bn[\s\S]*stylesheet|stylesheet[\s\S]*__bn/,
        },
        async handler(
          this: { resolve(source: string, importer: string): Promise<{ id: string } | null> },
          code: string,
          id: string,
        ) {
          if (!mayRegisterStylesheet(code) || isOurs(id)) return;
          const resolve: Resolve = async (source, importer) => (await this.resolve(source, importer))?.id.split('?')[0];
          const starts = lineStartsOf(code);
          for (const { subject, start, from } of links(code, id).uses) {
            if (!(await addsStylesheet(from, id, resolve))) continue;
            const line = starts.filter((at) => at <= start).length;
            errors.push({
              file: nameOf(id),
              line,
              column: start - starts[line - 1] + 1,
              id: 'css-runtime-stylesheet',
              subject,
              message: runtimeStylesheetMessage(subject),
            });
          }
        },
      },
    },
  };
}
