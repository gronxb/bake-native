// Fast CSS-only incremental rebuilder for native `bake dev`.
//
// When a save edits a CSS file (`src/styles.css`) or introduces a new Tailwind utility token
// in a changed JS/TSX file, we do NOT need to re-bundle 200+ JS modules with Rolldown.
// Instead, we bundle ONLY the ordered CSS entry stylesheets through Vite's PostCSS/Tailwind
// pipeline, run cached CSS lowering + fail-closed CSS linting, and verify font assets didn't change.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BuildTools } from './build-bundle.ts';
import { LOWERED_CSS, type BuildFinding, failClosed, lintCSS, loweredLocations, throwErrors } from './build-checks.ts';
import { cssSources, fontAssets, fontsAsWritten } from './build-css.ts';
import { lowerCss, withoutSourceMarks } from './css-lower.ts';
import { cachedProbeLines, cssLintCache, cssLoweringCache, cssLoweringCacheKey } from './dev-cache.ts';
import { sha256 } from './native-chunks.ts';
import { ANDROID_MIN_SDK } from './native-link.ts';

const CSS_ENTRY_BASENAME = '__bake_hmr_css_entry__.js';
const CSS_ENTRY_VIRTUAL = '\0bake-hmr-css-entry.js';

export interface IncrementalCssResult {
  css: string;
}

/**
 * Rebuilds `app.css` from `cssEntryFiles` without bundling any JS modules.
 * Throws on fail-closed CSS/font errors (matching full build).
 * Returns `null` when a structural font change requires a full bundle rebuild.
 */
export async function rebuildNativeCssIncremental(params: {
  opts: Record<string, any>;
  target: string;
  tools: BuildTools;
  cssEntryFiles: readonly string[];
  prevFontFilesHash: string;
  outDir: string;
}): Promise<IncrementalCssResult | null> {
  const { opts, target, tools, cssEntryFiles, prevFontFilesHash, outDir } = params;
  if (!cssEntryFiles.length) return { css: '' };

  const styles = cssSources(opts.root);
  const fonts = fontAssets(opts.root);
  const entryPath = resolve(opts.root, '.bake', CSS_ENTRY_BASENAME);
  const entryCode = cssEntryFiles.map((p) => `import ${JSON.stringify(p)};`).join('\n') + '\n';
  const entryPlugin = {
    name: 'bake-hmr-css-entry',
    enforce: 'pre' as const,
    resolveId: {
      order: 'pre' as const,
      filter: { id: /__bake_hmr_css_entry__\.js$/ },
      handler(id: string) {
        return id.endsWith(CSS_ENTRY_BASENAME) ? CSS_ENTRY_VIRTUAL : null;
      },
    },
    load: {
      order: 'pre' as const,
      filter: { id: /^\0bake-hmr-css-entry\.js$/ },
      handler(id: string) {
        return id === CSS_ENTRY_VIRTUAL ? entryCode : null;
      },
    },
  };

  const result = await tools.build({
    root: opts.root,
    configFile: false,
    logLevel: 'silent',
    plugins: [...styles.plugins, fonts.plugin, entryPlugin],
    build: {
      write: false,
      minify: false,
      cssCodeSplit: false,
      reportCompressedSize: false,
      lib: {
        entry: entryPath,
        formats: ['cjs'],
        cssFileName: 'app',
      },
    },
  });

  if (fonts.errors.length) {
    throwErrors(failClosed(fonts.errors, opts.root), target);
  }

  const outputs: any[] = (Array.isArray(result) ? result : [result]).flatMap((r: any) => r.output);
  const marked = outputs
    .filter((o: any) => o.type === 'asset' && o.fileName?.endsWith('.css'))
    .map((o: any) => (typeof o.source === 'string' ? o.source : Buffer.from(o.source).toString('utf8')))
    .join('\n');
  let css = withoutSourceMarks(marked);

  const lintTarget =
    target === 'android' ? { target, androidMinSdk: opts.androidMinSdk ?? ANDROID_MIN_SDK } : { target };
  const lintLowered = (text: string) => {
    const read = fontsAsWritten(text);
    return lintCSS({ sources: [{ file: LOWERED_CSS, line: 1, css: read.css }], ...lintTarget }).map((d: any) =>
      d.file === LOWERED_CSS ? { ...d, column: read.column(d.line, d.column) } : d,
    );
  };
  const probeTargetKey = `${target}:${lintTarget.androidMinSdk ?? ''}`;
  const lowerKey = cssLoweringCacheKey({
    marked,
    baseline: styles.baseline,
    webOnly: opts.css?.webOnly,
    target,
    androidMinSdk: lintTarget.androidMinSdk,
  });

  let lowering: any = cssLoweringCache.get(lowerKey);
  if (!lowering) {
    const computed = lowerCss(tools.postcss, marked, {
      baseline: styles.baseline,
      webOnly: opts.css?.webOnly,
      lint: (text: string) => lintLowered(text).filter((d: any) => d.file === LOWERED_CSS),
      probe: (lines: string[]) =>
        cachedProbeLines(probeTargetKey, lines, (text) => lintLowered(text).filter((d: any) => d.file === LOWERED_CSS)),
    });
    lowering = computed.lowered ? computed : { css: computed.css, lowered: false as const, findings: [] };
    cssLoweringCache.set(lowerKey, lowering);
  }

  const errors: BuildFinding[] = [];
  if (lowering.lowered) {
    css = lowering.css;
    const where = loweredLocations(styles, [], opts.root);
    errors.push(...lowering.findings.map(where));
  } else {
    const seen = new Set<string>();
    const unique = styles.sources.filter((s) => {
      const k = `${s.file}:${s.line}:${s.css}`;
      return !seen.has(k) && seen.add(k);
    });
    const plainKey = sha256(JSON.stringify([lintTarget, unique]));
    let plainErrors = cssLintCache.get(plainKey);
    if (!plainErrors) {
      plainErrors = lintCSS({ sources: unique, ...lintTarget });
      cssLintCache.set(plainKey, plainErrors);
    }
    errors.push(...plainErrors);
  }
  if (errors.length) {
    throwErrors(failClosed(errors, opts.root), target);
  }

  mkdirSync(outDir, { recursive: true });
  const finished = fonts.finish(css, outDir);
  if (sha256(JSON.stringify(finished.files)) !== prevFontFilesHash) {
    return null;
  }
  return { css: finished.css };
}
