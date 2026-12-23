// Where a position of a bundled stylesheet was written: the file and line of the app, of a package
// or of an imported stylesheet, through the bundler's CSS source map.
import { dirname, resolve } from 'node:path';
import { decodeMappings, type DecodedSegment } from '../fail-closed/source-maps.ts';

/** One stylesheet a module imports, after the app's CSS plugins and before the bundler joins it
 *  with the others. Its `@import`s are inlined. */
export interface BundledSheet {
  /** What `markSource` calls it. */
  name: string;
  /** The absolute path of the file the module imports. */
  path: string;
  css: string;
  map?: { mappings: string; sources: (string | null)[] } | null;
}

export interface SheetPosition {
  /** Absolute path. */
  path: string;
  line: number;
  column: number;
}

const token = (line: string | undefined, column: number) => /^[^\s:{;]+/.exec((line ?? '').slice(column))?.[0] ?? '';
const withoutUrls = (line?: string) => line?.trim().replace(/url\([^)]*\)/gi, 'url()');

/**
 * Finds where `line` and `column` (1-based) of `sheet.css` are written, or null when a build step
 * generated them: no source, or a source that is an at-rule standing for CSS written elsewhere
 * (Tailwind's `@import`, `@tailwind utilities` and `@apply`).
 */
export function sheetOrigin(sheet: BundledSheet, read: (path: string) => string | undefined) {
  const lines = new Map<string, string[]>();
  const linesOf = (path: string) => {
    if (!lines.has(path)) lines.set(path, (read(path) ?? '').split('\n'));
    return lines.get(path)!;
  };
  const bundled = sheet.css.split('\n');
  const { map } = sheet;
  let segments: DecodedSegment[][] | undefined;
  return (line: number, column: number): SheetPosition | null => {
    if (!map?.mappings) {
      const same = withoutUrls(linesOf(sheet.path)[line - 1]) === withoutUrls(bundled[line - 1]);
      return same ? { path: sheet.path, line, column } : null;
    }
    segments ??= decodeMappings(map as { mappings: string });
    for (let at = line - 1; at >= 0; at--) {
      const segment = (segments[at] ?? []).filter(([from]) => at < line - 1 || from <= column - 1).at(-1);
      if (!segment) continue;
      const [from, source, originalLine, originalColumn] = segment;
      const path = map.sources[source];
      if (!path || path.startsWith('\0')) return null;
      const written = token(linesOf(path)[originalLine], originalColumn);
      if (!written || (written.startsWith('@') && written !== token(bundled[at], from))) return null;
      // A position inside a node written over several lines is as many lines below its start.
      const below = line - 1 - at;
      return {
        path,
        line: originalLine + 1 + below,
        column: below ? column : originalColumn + column - from,
      };
    }
    return null;
  };
}

export interface ComposedRule {
  /** The `composes` declaration of the CSS module. */
  at: SheetPosition;
  /** The file it names, as an absolute path when it is relative. */
  from: string;
  /** The line of the rule in that file, when a class of the rule is found there. */
  line?: number;
}

/**
 * The bundler gives no source for a rule a CSS module takes from another file with
 * `composes: name from './other.css'`. Finds the `composes` that brings in `selector`, by the
 * class names of the files it names. With no such class, the only `composes … from` of the module.
 */
export function composedRule(
  postcss: any,
  sheet: BundledSheet,
  { selector, prop }: { selector: string; prop?: string },
  read: (path: string) => string | undefined,
): ComposedRule | null {
  const classes = (text: string) => [...text.matchAll(/\.(-?[_a-z][\w-]*)/gi)].map((m) => m[1]);
  const generated = classes(selector);
  const links = (path: string): { from: string; line: number; column: number }[] => {
    const css = read(path);
    if (!css?.includes('composes')) return [];
    const found: { from: string; line: number; column: number }[] = [];
    postcss.parse(css).walkDecls('composes', (decl: any) => {
      const name = /\bfrom\s+(['"])(.+?)\1\s*$/.exec(decl.value)?.[2];
      if (name)
        found.push({
          from: /^\.{1,2}\//.test(name) ? resolve(dirname(path), name) : name,
          line: decl.source.start.line,
          column: decl.source.start.column,
        });
    });
    return found;
  };
  /** The line of the rule in `path` or in a file it composes from. */
  const lineIn = (path: string, seen: Set<string>): { from: string; line: number } | null => {
    if (seen.has(path)) return null;
    seen.add(path);
    const css = read(path);
    if (css === undefined) return null;
    let line = 0;
    postcss.parse(css).walkRules((rule: any) => {
      const names = classes(rule.selector);
      if (line || !names.length || names.length !== generated.length) return;
      if (!names.every((name, i) => generated[i].includes(name))) return;
      const decl = prop && rule.nodes.find((node: any) => node.type === 'decl' && node.prop === prop);
      if (!prop || decl) line = (decl || rule).source.start.line;
    });
    if (line) return { from: path, line };
    for (const link of links(path)) {
      const found = lineIn(link.from, seen);
      if (found) return found;
    }
    return null;
  };
  const direct = links(sheet.path);
  for (const { from, line, column } of direct) {
    const found = lineIn(from, new Set([sheet.path]));
    if (found) return { at: { path: sheet.path, line, column }, ...found };
  }
  if (direct.length !== 1) return null;
  const [{ from, line, column }] = direct;
  return { at: { path: sheet.path, line, column }, from };
}
