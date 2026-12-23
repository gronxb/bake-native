import { vitePostcss } from '@bake-native/bundler-vite';
import { appSourcePath } from './app-source.ts';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { coreSource as here } from './toolchain.js';
import {
  type BundledSheet,
  checkPrimitiveSelectors,
  inOwnLayer,
  markSource,
  partsOrder,
  settleBaselineLayer,
  settledLayer,
  usesCascadeLayers,
  withBaselineFirst,
} from '@bake-native/compiler';
import { sha256 } from './native-chunks.ts';
import { runtimeStylesheets } from './runtime-stylesheets.ts';
import { type BuildFinding, type CssSource, realpathOr } from './build-checks.ts';
import { PART_STYLES } from './ui-parts.ts';

interface FontFaceSource {
  url: string;
  format?: string;
}

export interface FontFace {
  family: string;
  weight: string;
  style: string;
  sources: FontFaceSource[];
  css: string;
}

interface FontRef {
  abs: string;
  url: string;
  file: string;
  line: number;
  column: number;
}

/** The stylesheets with the defaults, the first ones of every target: the control baseline and the
 *  renderer's own (`BuildTools.adapterStyles`), in the order the app loads them. */
export const defaultStyles = (adapterStyles: string[]): string[] => [join(here, 'controls.css'), ...adapterStyles];

/**
 * A stylesheet as the app's PostCSS reads it in a build for `nodeEnv`. PostCSS plugins may read
 * NODE_ENV and cache per stylesheet across the builds of one process: Tailwind optimizes in
 * production and keys its cache by file, not by mode. `bake run` (a production build, then
 * `bake dev`) and `bake dev --once` (the web dev server, then production native builds) build in
 * both modes in one process, and the second mode got the first one's cache entry: an empty
 * stylesheet. A build that is not for development reads the file with a comment naming its mode,
 * so the two modes never share an entry; development builds (every `bake dev` round and the web
 * dev server) read the file as written. `withoutBuildMode` takes the comment out again.
 */
export const forBuildMode = (css: string, nodeEnv: string | undefined): string =>
  nodeEnv === 'development' ? css : `${css}\n${buildModeComment(nodeEnv)}`;
const buildModeComment = (nodeEnv: string | undefined) => `/* bake-build-mode: ${nodeEnv ?? 'unset'} */\n`;
/** Lines a plugin added after the comment keep their numbers. */
export const withoutBuildMode = (css: string): string =>
  css.replace(/\n?\/\* bake-build-mode: [^*]* \*\/\n?/g, (comment, at: number) =>
    at + comment.length === css.length ? '' : comment.replace(/[^\n]/g, ''),
  );

/** A stylesheet the bundler puts into the app's CSS: every language it compiles (`.css`, `.scss`,
 *  `.pcss`, …). `?inline`, `?raw` and `?url` give the module a string and add nothing to it. */
const STYLESHEET =
  /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:\?(?!(?:.*&)?(?:inline|raw|url|transform-only|commonjs-proxy)\b)|$)/;

/**
 * Collects the CSS a bundle carries: imported stylesheets and scoped <style> blocks.
 * `sources` holds each as written. `sheets` holds each stylesheet as the app's CSS plugins left it,
 * its `@import`s inlined, which is what the build checks. In the bundled stylesheet each one
 * follows a comment with its name (`markSource`).
 */
export function cssSources(root: string, adapterStyles: string[], web = false) {
  const check = {
    name: 'bake-primitive-selectors',
    enforce: 'pre' as const,
    transform: {
      order: 'pre' as const,
      filter: { id: /\.css(?:\?|$)/ },
      handler(code: string, id: string) {
        const file = id.split('?')[0];
        if (file.endsWith('.css') && appSourcePath(root, file)) checkPrimitiveSelectors(code, file, vitePostcss);
      },
    },
  };
  const sources: CssSource[] = [];
  const sheets = new Map<string, BundledSheet>();
  let merges = false;
  let viteRoot = root;
  const runtime = web ? null : runtimeStylesheets(root);
  // Under both names: the bundler may resolve a linked package.
  const namesOf = (files: string[]) => [...new Set(files.flatMap((file) => [rel(file), rel(realpathOr(file))]))];
  const rel = (id: string) => relative(root, id.split('?')[0]).replaceAll('\\', '/');
  const nameOf = (id: string) => rel(id) + (/\?.*/.exec(id)?.[0] ?? '');
  function collectScoped(program: any, id: string, source: string) {
    const sheets: string[] = [];
    walk(program, (n: any) => {
      if (n.type !== 'CallExpression' || n.callee?.name !== '__octaneRegisterStyles') return;
      for (const el of n.arguments[1]?.elements ?? []) {
        const css = el?.properties?.find((p: any) => (p.key.name ?? p.key.value) === 'css')?.value?.value;
        if (typeof css === 'string') sheets.push(css);
      }
    });
    const lines = styleTagLines(source);
    sheets.forEach((css, k) => sources.push({ file: rel(id), line: lines[k] ?? 1, css }));
  }
  return {
    check,
    collectScoped,
    sources,
    sheets,
    /** Lightning CSS compiles the stylesheets: it leaves out declarations a later one overrides. */
    get merges() {
      return merges;
    },
    errors: runtime?.errors ?? [],
    baseline: namesOf(defaultStyles(adapterStyles)),
    parts: namesOf(PART_STYLES),
    plugins: [
      check,
      ...(runtime ? [runtime.plugin] : []),
      {
        name: 'bake-css-sources:css',
        enforce: 'pre',
        configResolved(config: { root: string; css?: { transformer?: string } }) {
          viteRoot = config.root;
          merges = config.css?.transformer === 'lightningcss';
        },
        transform: {
          order: 'pre' as const,
          filter: { id: STYLESHEET },
          handler(code: string, id: string) {
            if (!STYLESHEET.test(id)) return;
            sources.push({ file: rel(id), line: 1, css: code });
            if (!/\.css$/.test(id)) return;
            return { code: forBuildMode(code, process.env.NODE_ENV), map: null };
          },
        },
      },
      {
        // After the bundler's CSS plugin ran the app's PostCSS, before it collects the stylesheet.
        name: 'bake-css-sources:bundled',
        transform: {
          filter: { id: STYLESHEET },
          handler(this: { getCombinedSourcemap(): BundledSheet['map'] }, code: string, id: string) {
            if (!STYLESHEET.test(id)) return;
            const combined = this.getCombinedSourcemap();
            // Lightning CSS names its sources from Vite's root.
            const sources = (combined?.sources ?? []).map((s) => (!s || s.startsWith('\0') ? s : resolve(viteRoot, s)));
            code = withoutBuildMode(code);
            const name = nameOf(id);
            sheets.set(name, {
              name,
              path: id.split('?')[0],
              css: code,
              map: combined && { mappings: combined.mappings, sources },
            });
            if (web) return;
            return { code: markSource(name, code), map: null };
          },
        },
      },
      {
        name: 'bake-css-sources:scoped',
        enforce: 'post',
        transform: {
          order: 'post' as const,
          filter: { id: /\.tsrx(?:\?|$)/, code: '__octaneRegisterStyles(' },
          handler(this: { parse: (code: string) => any }, code: string, id: string) {
            if (!/\.tsrx$/.test(id.split('?')[0]) || !code.includes('__octaneRegisterStyles(')) return;
            if (!web) collectScoped(this.parse(code), id, readFileSync(id.split('?')[0], 'utf8'));
          },
        },
      },
    ],
  };
}

// ---------------------------------------------------------------- @font-face assets

const FONT_PLACEHOLDER = 'bakeasset://f';
const FONT_PLACEHOLDERS = /bakeasset:\/\/f\d+\//g;

/** `text` with each font placeholder as the relative URL the app wrote (`./`), and `column`,
 *  which takes a line and column of that stylesheet back to the column in `text`. */
export function fontsAsWritten(text: string) {
  const cuts = new Map<number, [number, number][]>(); // line -> [[column after the `./` in the result, characters taken out before it]]
  let line = 1,
    start = 0,
    gone = 0,
    at = 0,
    css = '';
  for (const m of text.matchAll(FONT_PLACEHOLDERS)) {
    for (let n = text.indexOf('\n', at); n >= 0 && n < m.index!; n = text.indexOf('\n', n + 1)) {
      line++;
      start = n + 1;
      gone = 0;
    }
    css += text.slice(at, m.index!) + './';
    at = m.index! + m[0].length;
    gone += m[0].length - 2;
    if (!cuts.has(line)) cuts.set(line, []);
    cuts.get(line)!.push([at - start - gone + 1, gone]);
  }
  css += text.slice(at);
  return {
    css,
    column: (l: number, c: number) =>
      c + ((cuts.get(l) as any)?.findLast(([from]: [number, number]) => c >= from)?.[1] ?? 0),
  };
}

/**
 * Font files of `@font-face` rules in the app's .css files. Vite's library build would
 * inline them into app.css as data: URLs; this plugin (after the CSS sources are recorded for the
 * lint, which sees the rules as written) points each relative `url()` inside an `@font-face` block
 * at a placeholder Vite leaves alone. `finish` then copies the files of the rules native uses into
 * `<bundle>/fonts/<name>-<sha256:8>.<ext>`, rewrites those URLs to the bundle path and returns the
 * manifest's `fonts` entries (descriptors from bake-css, the same parser the hosts use). Remote URLs,
 * formats and descriptors are the lint's (css-font-face-*); a missing file is
 * `css-font-face-missing`, `@font-face` in a component `<style>` is `css-font-face-scoped`.
 */
export function fontAssets(root: string) {
  const refs: FontRef[] = []; // { abs, url, file, line, column }
  const errors: BuildFinding[] = [];
  const plugin = {
    name: 'bake-font-face',
    enforce: 'pre',
    transform: {
      order: 'pre' as const,
      filter: { id: /\.css$/, code: /@font-face/i },
      handler(code: string, id: string) {
        if (!/\.css$/.test(id) || id.includes('?') || !/@font-face/i.test(code)) return;
        const file = relative(root, id).replaceAll('\\', '/');
        let out = '',
          at = 0;
        for (const block of fontFaceBlocks(code)) {
          out += code.slice(at, block.start);
          out += block.text.replace(
            /url\(\s*(['"]?)([^'")]*)\1\s*\)/gi,
            (m: string, q: string, url: string, off: number) => {
              if (/^([a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(url) || !url) return m; // remote, data:, absolute: the lint's
              const before = code.slice(0, block.start + off);
              const line = before.split('\n').length,
                column = before.length - before.lastIndexOf('\n');
              const abs = resolve(dirname(id), url.split(/[?#]/)[0]);
              if (!existsSync(abs)) {
                errors.push({
                  file,
                  line,
                  column,
                  id: 'css-font-face-missing',
                  message: `the font file \`${url}\` (${relative(root, abs).replaceAll('\\', '/')}) does not exist: @font-face src must name a .ttf, .otf or .woff2 file in the app (css-font-face-missing).`,
                });
                return m;
              }
              refs.push({ abs, url, file, line, column });
              return `url("${FONT_PLACEHOLDER}${refs.length - 1}/${basename(abs)}")`;
            },
          );
          at = block.end;
        }
        return { code: out + code.slice(at), map: null };
      },
    },
  };
  /** Rewrites `css` for the bundle, copies the fonts into `outDir/fonts`; returns { css, fonts, files }. */
  const finish = (css: string, outDir: string) => {
    const files: Record<string, string> = {};
    const names = new Map<number, string>(); // ref index -> bundle path
    const bundled = (i: number): string => {
      if (!names.has(i)) {
        const bytes = readFileSync(refs[i].abs);
        const hash = sha256(bytes);
        const ext = refs[i].abs.slice(refs[i].abs.lastIndexOf('.')).toLowerCase();
        const name = `fonts/${basename(refs[i].abs, extname(refs[i].abs))}-${hash.slice(0, 8)}${ext}`;
        mkdirSync(join(outDir, 'fonts'), { recursive: true });
        writeFileSync(join(outDir, name), bytes);
        files[name] = hash;
        names.set(i, name);
      }
      return names.get(i)!;
    };
    const re = new RegExp(`${FONT_PLACEHOLDER.replace(/[/.]/g, '\\$&')}(\\d+)/[^"')]*`, 'g');
    // The rules native registers (outside @supports not (-bake-native: true)), with placeholders.
    // (Parsed with each placeholder as a plain relative file name: the parser rejects schemes.)
    const used = new Set<number>();
    const probe = css.replace(
      re,
      (m: string, i: string) => `bake-font-ref-${i}${extname(refs[Number(i)].abs).toLowerCase()}`,
    );
    for (const face of fontFacesOf(probe))
      for (const s of face.sources) {
        const m = s.url && /^bake-font-ref-(\d+)\./.exec(s.url);
        if (m) used.add(Number(m[1]));
      }
    // Native rules point at the bundled file; web-only rules get their URL as written back.
    const out = css.replace(re, (m: string, i: string) =>
      used.has(Number(i)) ? bundled(Number(i)) : refs[Number(i)].url,
    );
    // The font files the bundle carries (their sources: the third-party notices).
    return { css: out, fonts: fontFacesOf(out), files, sources: [...names.keys()].map((i) => refs[i].abs) };
  };
  return { plugin, errors, finish };
}

/** `@font-face { ... }` blocks of a stylesheet: { start, end, text } (comments and strings skipped). */
export function fontFaceBlocks(css: string): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = [];
  const re = /@font-face\s*\{/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    let depth = 0,
      i = m.index + m[0].length - 1,
      quote = '';
    for (; i < css.length; i++) {
      const c = css[i];
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote) quote = '';
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if (c === '/' && css[i + 1] === '*') {
        const e = css.indexOf('*/', i + 2);
        i = e < 0 ? css.length : e + 1;
      } else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) break;
    }
    out.push({ start: m.index, end: i + 1, text: css.slice(m.index, i + 1) });
    re.lastIndex = i + 1;
  }
  return out;
}

/** Pure-JS `@font-face` extractor (Signal Engine, zero legacy binary dependency). */
function fontFacesOf(css: string): FontFace[] {
  if (!/@font-face/i.test(css)) return [];
  const faces: FontFace[] = [];
  for (const block of fontFaceBlocks(css)) {
    const body = block.text.slice(block.text.indexOf('{') + 1, block.text.lastIndexOf('}')).trim();
    const fam = /font-family\s*:\s*['"]?([^'";]+)['"]?/i.exec(body)?.[1]?.trim();
    const weight = /font-weight\s*:\s*([^;]+)/i.exec(body)?.[1]?.trim() ?? '400';
    const style = /font-style\s*:\s*([^;]+)/i.exec(body)?.[1]?.trim() ?? 'normal';
    const sources: FontFaceSource[] = [];
    for (const m of body.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)(?:\s*format\(\s*['"]?([^'")]+)['"]?\s*\))?/gi)) {
      sources.push({ url: m[2].trim(), ...(m[3] ? { format: m[3].trim() } : {}) });
    }
    if (fam || sources.length) {
      faces.push({ family: fam ?? '', weight, style, sources, css: body });
    }
  }
  return faces;
}

function walk(node: any, visit: (node: any) => void): void {
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const key in node) {
    const v = node[key];
    if (Array.isArray(v)) for (const c of v) walk(c, visit);
    else if (v && typeof v === 'object' && typeof v.type === 'string') walk(v, visit);
  }
}

/** Line of each `<style>` element in a .tsrx source (its CSS starts on that line), comments skipped. */
function styleTagLines(text: string): number[] {
  const blank = text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
  const out: number[] = [];
  for (const m of blank.matchAll(/<style(?=[\s>])[^>]*>/g))
    out.push(blank.slice(0, m.index! + m[0].length).split('\n').length);
  return out;
}

// ---------------------------------------------------------------- targets

/** Which of our stylesheets a module is, as the bundler names it: null for the app's own. */
function ownStylesheet(adapterStyles: string[]): (id: string) => 'default' | 'parts' | null {
  const defaults = new Set(defaultStyles(adapterStyles).map(realpathOr));
  const parts = new Set(PART_STYLES.map(realpathOr));
  return (id) => {
    if (!/\.css$/.test(id)) return null;
    const file = realpathOr(id);
    return defaults.has(file) ? 'default' : parts.has(file) ? 'parts' : null;
  };
}

/**
 * Web: our stylesheets in cascade layers when the app has layers, the defaults in the first one and the
 * ready-made parts where the app names theirs. Unlayered, they would override every layered rule of the
 * app (Tailwind's utilities). An app without layers gets them as before. All stylesheets of the build
 * decide it together: one that loads later may be the only one with layers.
 */
export function baselineLayer(postcss: () => any, adapterStyles: string[]) {
  const own = ownStylesheet(adapterStyles);
  return [
    {
      // After the bundler's CSS plugin: the app's PostCSS plugins do not read this layer.
      name: 'bake-baseline-layer',
      transform(code: string, id: string) {
        const kind = own(id);
        if (kind) return { code: inOwnLayer(code, kind === 'parts'), map: null };
      },
    },
    {
      name: 'bake-baseline-layer:settle',
      enforce: 'post',
      generateBundle(_: any, bundle: Record<string, any>) {
        const outputs = Object.values(bundle);
        // The page's own stylesheets first: they are loaded before those of a chunk that loads later.
        const first = new Set(
          outputs.flatMap((file) => (file.isEntry ? [...(file.viteMetadata?.importedCss ?? [])] : [])),
        );
        const files = outputs
          .filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'))
          .sort((a, b) => Number(first.has(b.fileName)) - Number(first.has(a.fileName)));
        const sheets = files.map((file) =>
          typeof file.source === 'string' ? file.source : Buffer.from(file.source).toString('utf8'),
        );
        const settled = settleBaselineLayer(postcss(), sheets);
        files.forEach((file, i) => {
          if (settled[i] !== sheets[i]) file.source = settled[i];
        });
      },
    },
  ];
}

/**
 * `bake dev` on the web: the layers of our stylesheets, decided while the page's stylesheets load one by
 * one (a build decides it on all of them, `baselineLayer`). They are in their layers while any stylesheet
 * of the app has a layer of its own. `stale()` names ours (module ids) that were served another way
 * since: the caller transforms them again.
 */
export function devBaselineLayer(postcss: () => any, adapterStyles: string[]) {
  const own = ownStylesheet(adapterStyles);
  const layered = new Map<string, string>(); // stylesheet of the app with a cascade layer -> its CSS
  const loaded = new Map<string, string>(); // stylesheet of ours -> its CSS
  const served = new Map<string, string>(); // stylesheet of ours -> as it was served
  const gone = new Set<string>(); // the page no longer loads it; it may again, without another transform
  let load: string[] = []; // the page's modules in the order they load
  const sheets = () => {
    const at = new Map(load.map((id, i) => [id, i]));
    const place = (id: string) => at.get(id) ?? Infinity;
    return [...layered]
      .filter(([id]) => !gone.has(id))
      .map(([path, css]) => ({ path, css }))
      .sort((a, b) => (place(a.path) === place(b.path) ? 0 : place(a.path) - place(b.path)));
  };
  const settled = (id: string, order = orderNow()) =>
    order.layered ? settledLayer(loaded.get(id)!, own(id) === 'parts', order) : loaded.get(id)!;
  const orderNow = () =>
    partsOrder(
      postcss(),
      sheets().map(({ css }) => css),
    );
  return {
    stale: () => {
      const order = orderNow();
      return [...served].filter(([id, css]) => !gone.has(id) && css !== settled(id, order)).map(([id]) => id);
    },
    /** The app's stylesheets that have layers, in the order they load. */
    sheets,
    /** What the page loads, in order. A stylesheet it no longer loads does not count. */
    keep(ids: Set<string>) {
      load = [...ids];
      gone.clear();
      for (const known of [layered, served]) for (const id of known.keys()) if (!ids.has(id)) gone.add(id);
    },
    plugin: {
      // After the bundler's CSS plugin: the app's PostCSS plugins do not read this layer.
      name: 'bake-baseline-layer',
      transform(code: string, id: string) {
        if (!/\.css$/.test(id)) return;
        gone.delete(id);
        if (own(id)) {
          loaded.set(id, code);
          const css = settled(id);
          served.set(id, css);
          return css === code ? undefined : { code: css, map: null };
        }
        if (!usesCascadeLayers(postcss(), code)) {
          layered.delete(id);
          return;
        }
        layered.set(id, code);
        return { code: withBaselineFirst(code), map: null };
      },
    },
  };
}
