// Fast CSS-only incremental rebuilder for native `bake dev`.
//
// When a save edits a CSS file (`src/styles.css`) or introduces a new Tailwind utility token
// in a changed JS/TSX file, we do NOT need to re-bundle 200+ JS modules with Rolldown.
// Instead, we bundle ONLY the ordered CSS entry stylesheets through Vite's PostCSS/Tailwind
// pipeline, run cached CSS lowering + fail-closed CSS/image/font linting, and verify font
// and image assets didn't change.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveConditionsForTarget } from '@bake-native/bundler-vite';
import { imageAssets } from './assets.ts';
import type { BuildTools } from './build-bundle.ts';
import {
  LOWERED_CSS,
  type BuildFinding,
  failClosed,
  lintCSS,
  loweredLocations,
  withoutWebOnly,
  realpathOr,
  throwErrors,
} from './build-checks.ts';
import { cssSources, fontAssets, fontFaceBlocks, fontsAsWritten } from './build-css.ts';
import { lowerCss, withoutSourceMarks } from '@bake-native/compiler';
import { cachedProbeLines, cssLintCache, cssLoweringCache, cssLoweringCacheKey } from './dev-cache.ts';
import { sha256 } from './native-chunks.ts';
import { ANDROID_MIN_SDK } from '@bake-native/codegen';

const CSS_ENTRY_BASENAME = '__bake_hmr_css_entry__.js';
const CSS_ENTRY_VIRTUAL = '\0bake-hmr-css-entry.js';

export interface IncrementalCssResult {
  css: string;
}

/**
 * Rebuilds `app.css` from `cssEntryFiles` without bundling any JS modules.
 * Throws on fail-closed CSS/font/image errors (matching full build).
 * Returns `null` when a structural font or image asset change requires a full bundle rebuild.
 */
export async function rebuildNativeCssIncremental(params: {
  opts: Record<string, any>;
  target: string;
  tools: BuildTools;
  cssEntryFiles: readonly string[];
  prevFontFilesHash: string;
  prevAssetPaths: ReadonlyMap<string, string>;
  appFilePaths: readonly string[];
  outDir: string;
}): Promise<IncrementalCssResult | null> {
  const { opts, target, tools, cssEntryFiles, prevFontFilesHash, prevAssetPaths, appFilePaths, outDir } = params;
  if (!cssEntryFiles.length) return { css: '' };

  const styles = cssSources(opts.root);
  const fonts = fontAssets(opts.root);
  const images = imageAssets(opts.root, target);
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

  const conditions = resolveConditionsForTarget(target);
  const result = await tools.build({
    root: opts.root,
    configFile: false,
    ...(conditions && { resolve: { conditions } }),
    logLevel: 'silent',
    plugins: [entryPlugin, images.plugin, ...styles.plugins, fonts.plugin],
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

  const pluginErrors: BuildFinding[] = [...images.errors, ...fonts.errors];
  if (pluginErrors.length) {
    throwErrors(failClosed(pluginErrors, opts.root), target);
  }

  // Any newly referenced or content-changed image asset in CSS needs a full build (assets/ + manifest.json).
  for (const [abs, entry] of images.assets) {
    const realAbs = realpathOr(abs).replaceAll('\\', '/');
    if (prevAssetPaths.get(realAbs) !== `asset://${entry.file}`) {
      return null;
    }
  }

  const outputs: any[] = (Array.isArray(result) ? result : [result]).flatMap((r: any) => r.output);
  const marked = outputs
    .filter((o: any) => o.type === 'asset' && o.fileName?.endsWith('.css'))
    .map((o: any) => (typeof o.source === 'string' ? o.source : Buffer.from(o.source).toString('utf8')))
    .join('\n');
  let css = withoutSourceMarks(marked);

  const errors: BuildFinding[] = [];
  // css-font-face-import: @font-face in a stylesheet reached via CSS @import is inlined as a data: URL.
  const dataFace = (text: string) => fontFaceBlocks(text).some((b) => /url\(\s*['"]?data:/i.test(b.text));
  if (dataFace(css) && !styles.sources.some((s) => dataFace(s.css))) {
    const importer = styles.sources.find((s) => /\.css$/.test(s.file) && /@import\b/i.test(s.css));
    const before = importer ? importer.css.slice(0, importer.css.search(/@import\b/i)) : '';
    errors.push({
      file: importer?.file ?? 'src/styles.css',
      line: before.split('\n').length,
      column: 1,
      id: 'css-font-face-import',
      message:
        '@font-face in a stylesheet loaded with a CSS @import is not supported on native targets: the bundler inlines its font file as a data: URL, which hosts do not register. Instead: declare the font in bake.config.ts or import the local @font-face stylesheet from JS (css-font-face-import).',
    });
  }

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

  if (lowering.lowered) {
    css = lowering.css;
    const where = loweredLocations(styles, [{ moduleIds: [...appFilePaths] }], opts.root);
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
    errors.push(...plainErrors.map(withoutWebOnly));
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
