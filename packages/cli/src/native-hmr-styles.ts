// What a hot patch of `bake dev` needs to know of the app's stylesheets: whether Tailwind reads the
// class names of a module, and which files the bundled stylesheet came from, in order.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SOURCE_MARK } from '@bake-native/compiler';
import { type CssSource, realpathOr } from './build-checks.ts';

/** Whether Tailwind makes the app's stylesheet. */
export function detectTailwind(
  root: string,
  cssSourcesList: CssSource[],
  opts?: Record<string, any>,
  hasCascadeLayers?: boolean,
): boolean {
  if (hasCascadeLayers) return true;
  for (const name of ['postcss.config.js', 'postcss.config.cjs', 'postcss.config.mjs', 'postcss.config.ts']) {
    if (existsSync(join(root, name))) return true;
  }
  const vitePlugins = Array.isArray(opts?.vite?.plugins) ? opts.vite.plugins.flat(Infinity) : [];
  if (vitePlugins.some((p: any) => typeof p?.name === 'string' && /tailwind/i.test(p.name))) return true;
  try {
    const pkgPath = join(root, 'package.json');
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (allDeps.tailwindcss || allDeps['@tailwindcss/postcss'] || allDeps['@tailwindcss/vite']) return true;
    }
  } catch {}
  return cssSourcesList.some((s) => /@tailwind\b|@import\s+["']tailwindcss(?:\/[^"']*)?["']/.test(s.css));
}

/** Extracts ordered `.css` source file paths from Vite's final concatenated `markedCss`. */
export function extractOrderedCssFiles(
  root: string,
  markedCss: string | undefined,
  stylesSources: CssSource[],
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (relFile: string) => {
    if (/\.tsrx$/.test(relFile)) return;
    const abs = realpathOr(resolve(root, relFile.split('?')[0])).replaceAll('\\', '/');
    if (!seen.has(abs) && existsSync(abs)) {
      seen.add(abs);
      ordered.push(abs);
    }
  };
  if (markedCss) {
    const re = new RegExp(`\\/\\*!\\s*${SOURCE_MARK}\\s*([^*]+?)\\s*\\*\\/`, 'g');
    for (let m = re.exec(markedCss); m; m = re.exec(markedCss)) {
      add(m[1].trim());
    }
  }
  for (const s of stylesSources) add(s.file);
  return ordered;
}
