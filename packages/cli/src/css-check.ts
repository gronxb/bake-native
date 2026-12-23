// Runs the stylesheet check of @bake-native/compiler with the app's files, the linter and the caches.
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { ANDROID_MIN_SDK } from '@bake-native/codegen';
import {
  type BundledSheet,
  checkStylesheets,
  LOWERED_CSS,
  lowerCss,
  markSource,
  type CssLintFinding,
} from '@bake-native/compiler';
import { type BuildFinding, classUses, type CssSource, lintCSS, realpathOr } from './build-checks.ts';
import { type cssSources, fontFaceBlocks, fontsAsWritten } from './build-css.ts';
import { cachedProbeLines, cssLintCache, cssLoweringCache, cssLoweringCacheKey } from './dev-cache.ts';
import { sha256 } from './native-chunks.ts';
import { partsLayerFinding, partsLayerMissing } from './ui-parts.ts';

/** The linter's target. Android: the app's minSdk (bake.config.ts android.minSdk) lifts the rules
 *  of older API levels. */
const cssLintTarget = (opts: Record<string, any>, target: string): { target: string; androidMinSdk?: number } =>
  target === 'android' ? { target, androidMinSdk: opts.androidMinSdk ?? ANDROID_MIN_SDK } : { target };

/** The one check of an app's CSS: every target's build, `bake check` and the CSS reload of
 *  `bake dev`. Adds what it finds to `errors` and returns the lowered stylesheet. */
export function checkStyles(
  opts: Record<string, any>,
  target: string,
  postcss: () => any,
  styles: Pick<ReturnType<typeof cssSources>, 'sheets' | 'sources' | 'baseline' | 'parts' | 'merges'>,
  inline: CssSource[],
  marked: string,
  chunks: any[],
  errors: BuildFinding[],
) {
  const seen = new Set<string>();
  // Stylesheets are checked as they are bundled. Their sources as written are not CSS the app has.
  const outside = [...styles.sources.filter((s) => /\.tsrx$/.test(s.file)), ...inline].filter((s) => {
    const key = `${s.file}:${s.line}:${s.css}`;
    return !seen.has(key) && seen.add(key);
  });
  const lintTarget = cssLintTarget(opts, target);
  // The check reads an app font as the app wrote it, a relative URL, not the bundler's placeholder.
  // What it reports is moved back to its place in the stylesheet.
  const lint = (sources: CssSource[]): any[] => {
    const read = new Map(sources.map((s) => [s, fontsAsWritten(s.css)]));
    const columns = new Map(sources.map((s) => [s.file, read.get(s)!.column]));
    const input = sources.map((s) => ({ ...s, css: read.get(s)!.css }));
    const key = sha256(JSON.stringify([lintTarget, input]));
    let found = cssLintCache.get(key);
    if (!found) cssLintCache.set(key, (found = lintCSS({ sources: input, ...lintTarget })));
    return found!.map((d) => ({ ...d, column: columns.get(d.file)?.(d.line, d.column) ?? d.column }));
  };
  const lower = (text: string, variables: CssSource[]): ReturnType<typeof lowerCss> => {
    const lintText = (css: string): CssLintFinding[] =>
      lint([{ file: LOWERED_CSS, line: 1, css }, ...variables]).filter((d) => d.file === LOWERED_CSS);
    const key = cssLoweringCacheKey({
      variables,
      marked: text,
      baseline: styles.baseline,
      parts: styles.parts,
      webOnly: opts.css?.webOnly,
      target,
      androidMinSdk: lintTarget.androidMinSdk,
    });
    let lowered: any = cssLoweringCache.get(key);
    if (!lowered) {
      const probeKey = `${target}:${lintTarget.androidMinSdk ?? ''}`;
      lowered = lowerCss(postcss, text, {
        baseline: styles.baseline,
        parts: styles.parts,
        webOnly: opts.css?.webOnly,
        lint: lintText,
        probe: (lines: string[]) =>
          cachedProbeLines(probeKey, lines, (css) => lint([{ file: LOWERED_CSS, line: 1, css }])),
      });
      if (!lowered.lowered) lowered = { css: lowered.css, lowered: false, findings: [] };
      cssLoweringCache.set(key, lowered);
    }
    return lowered;
  };
  const read = (path: string) => {
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return undefined;
    }
  };
  const display = (path: string) => (isAbsolute(path) ? relative(opts.root, path) : path).replaceAll('\\', '/');
  const sheets = [...styles.sheets.values()];
  const { lowering, findings } = checkStylesheets({
    postcss: postcss(),
    marked,
    sheets,
    ...(styles.merges && { written: asWritten(sheets, read, display) }),
    outside,
    lower,
    lint,
    read,
    display,
    use: classUses(chunks, opts.root),
  });
  const modules = chunks.flatMap((chunk) => chunk.moduleIds ?? []);
  const ours = new Set([...styles.baseline, ...styles.parts]);
  const layers = {
    postcss: postcss(),
    native: target !== 'web',
    // `marked` has the stylesheets in the order they load.
    sheets: sheets.filter(({ name }) => !ours.has(name)).sort((a, b) => placeIn(marked, a) - placeIn(marked, b)),
  };
  const missing = partsLayerFinding({
    ...layers,
    root: opts.root,
    modules,
    has: (css) => {
      const file = realpathOr(css);
      const sheet = sheets.find(({ path }) => realpathOr(path) === file);
      if (!sheet) return false;
      return target === 'web' ? modules.some((id) => id.split('?')[0] === sheet.path) : placeIn(marked, sheet) >= 0;
    },
  });
  if (missing) errors.push(missing);
  const fonts = new Set<string>();
  for (const found of findings) {
    const url = /^the font source `(data:[^`]*?)(?:\.\.\.)?`/.exec(found.message)?.[1];
    if (url === undefined || writesFont(read(resolve(opts.root, found.file)), found, url)) {
      errors.push(found);
      continue;
    }
    // The author wrote a font file. The bundler put it into the stylesheet, which hosts do not read.
    const at = `${found.file}:${found.line}:${found.column}`;
    if (fonts.has(at)) continue;
    fonts.add(at);
    errors.push({
      file: found.file,
      line: found.line,
      column: found.column,
      id: 'css-font-face-import',
      message: FONT_IMPORT,
    });
  }
  return { lowering: lowering as any, lintTarget, partsLayerMissing: partsLayerMissing(layers) !== null };
}

const placeIn = (marked: string, { name }: BundledSheet): number => marked.indexOf(markSource(name, ''));

const FONT_IMPORT =
  '@font-face in a stylesheet loaded with a CSS @import is not supported on native targets: the bundler inlines its font file as a data: URL, which hosts do not register. Instead: declare the font in bake.config.ts or import the local @font-face stylesheet from JS (css-font-face-import).';

/** Whether the `@font-face` at a position of `css` has `url` (its start) as the author wrote it. */
function writesFont(css: string | undefined, at: { line: number; column: number }, url: string): boolean {
  if (css === undefined) return false;
  const start = css.split('\n', at.line - 1).reduce((sum, line) => sum + line.length + 1, 0) + at.column - 1;
  return fontFaceBlocks(css).some((b) => b.start <= start && start < b.end && b.text.includes(url));
}

/** The CSS files behind `sheets`, with their `@import`s, as they are written. A stylesheet in
 *  another language (`.scss`) is CSS only once it is compiled. */
function asWritten(
  sheets: BundledSheet[],
  read: (path: string) => string | undefined,
  display: (path: string) => string,
): BundledSheet[] {
  const files = new Set(sheets.flatMap((sheet) => sheet.map?.sources ?? []));
  const written = [...files].flatMap((path) => {
    const css = path && /\.css$/.test(path) ? read(path) : undefined;
    return css === undefined ? [] : [{ name: `${display(path!)}?written`, path: path!, css }];
  });
  return [...written, ...sheets.filter((sheet) => !/\.css$/.test(sheet.path))];
}
