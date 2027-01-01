import { vitePostcss } from '@bake-native/bundler-vite';
import { appSourcePath, projectError, refuseInto } from './app-source.ts';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { coreSource as here } from './toolchain.js';
import {
  type BundledSheet,
  checkPrimitiveSelectors,
  BASELINE_LAYER,
  markSource,
  parseSync,
  settleBaselineLayer,
  usesCascadeLayers,
  withBaselineFirst,
} from '@bake-native/compiler';
import { sha256 } from './native-chunks.ts';
import { runtimeStylesheets } from './runtime-stylesheets.ts';
import { type BuildFinding, type CssSource, realpathOr, unscoped } from './build-checks.ts';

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
 * follows a comment with its name (`markSource`). `refused` takes the errors of a whole build.
 */
export function cssSources(root: string, adapterStyles: string[], web = false, refused?: BuildFinding[]) {
  const refuse = refuseInto(refused, root);
  const checked = new Set<string>();
  function checkSelectors(file: string, code?: string) {
    if (!file.endsWith('.css') || checked.has(file) || !appSourcePath(root, file)) return;
    checked.add(file);
    try {
      checkPrimitiveSelectors(code ?? readFileSync(file, 'utf8'), file, vitePostcss, refuse);
    } catch (error) {
      checked.delete(file);
      throw projectError(error, root);
    }
  }
  const check = {
    name: 'bake-primitive-selectors',
    enforce: 'pre' as const,
    buildStart() {
      checked.clear();
    },
    transform: {
      order: 'pre' as const,
      filter: { id: /\.css(?:\?|$)/ },
      handler(code: string, id: string) {
        checked.delete(id.split('?')[0]);
        checkSelectors(id.split('?')[0], code);
      },
    },
  };
  const sources: CssSource[] = [];
  const sheets = new Map<string, BundledSheet>();
  let merges = false;
  let viteRoot = root;
  const runtime = web ? null : runtimeStylesheets(root);
  const rel = (id: string) => relative(root, id.split('?')[0]).replaceAll('\\', '/');
  const nameOf = (id: string) => rel(id) + (/\?.*/.exec(id)?.[0] ?? '');
  function collectScoped(program: any, id: string, source: string) {
    const scopes = styleScopes(source, id);
    const first = scopes[0]?.blocks[0];
    for (const css of scopedSheets(program)) {
      // Scopes with the same text have the same sheet: each sheet takes another one.
      const { text } = unscoped(css);
      const at = scopes.findIndex((scope) => scope.text === text);
      const written = at < 0 ? undefined : scopes.splice(at, 1)[0].blocks;
      const place = written
        ? { line: written[0].line, written }
        : { line: first?.line ?? 1, column: first?.column ?? 1 };
      sources.push({ file: rel(id), css, ...place });
    }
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
    // Under both names: the bundler may resolve a linked package.
    baseline: [...new Set(defaultStyles(adapterStyles).flatMap((file) => [rel(file), rel(realpathOr(file))]))],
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
            // The files that an `@import` put into this one are no modules.
            for (const source of sources) if (source && existsSync(source)) checkSelectors(source);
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
    // The rules native registers, with placeholders.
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

/**
 * Whether an `@supports` query asks for a host that is not native. The build has answered every query
 * that asks for anything else (`lowerSupports`), so only the count of `not` is left to read.
 */
function isWebOnlyQuery(params: string): boolean {
  const query = /^((?:not)*)-bake-native:true$/i.exec(params.replace(/[\s()]/g, ''));
  return query !== null && (query[1].length / 'not'.length) % 2 === 1;
}

/** The `@supports` blocks that native skips, with everything in them: [start, end] offsets. */
function webOnlyBlocks(css: string): [number, number][] {
  const blocks: [number, number][] = [];
  if (!/@supports/i.test(css)) return blocks;
  vitePostcss()
    .parse(css)
    .walkAtRules(/^supports$/i, (rule: any) => {
      if (isWebOnlyQuery(rule.params)) blocks.push([rule.source.start.offset, rule.source.end.offset]);
    });
  return blocks;
}

/** The `@font-face` rules native registers: those outside web-only `@supports` blocks. */
function fontFacesOf(css: string): FontFace[] {
  if (!/@font-face/i.test(css)) return [];
  const faces: FontFace[] = [];
  const webOnly = webOnlyBlocks(css);
  for (const block of fontFaceBlocks(css)) {
    if (webOnly.some(([start, end]) => start < block.start && block.start < end)) continue;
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

/** The CSS of the scoped `<style>` blocks that compiled Octane code registers, one sheet for each scope. */
function scopedSheets(program: any): string[] {
  const sheets: string[] = [];
  walk(program, (n: any) => {
    if (n.type !== 'CallExpression' || n.callee?.name !== '__octaneRegisterStyles') return;
    for (const el of n.arguments[1]?.elements ?? []) {
      const css = el?.properties?.find((p: any) => (p.key.name ?? p.key.value) === 'css')?.value?.value;
      if (typeof css === 'string') sheets.push(css);
    }
  });
  return sheets;
}

/** The compiled code for the web check of an Octane file, and the one that has its scoped sheets. Only where `View`
 *  and `Text` are elements (`ignoreStyles`) does the check find their inline styles. But there Octane turns each rule and
 *  selector that no element has into a comment: `(unused)`, or `(empty)` around a rule that only holds such rules. A
 *  file with any comment of that form is compiled again without it. In a file with none, only the scope class inside a
 *  `:not()` can be absent. */
export function webPlans<T extends { program: any }>(compile: (ignoreStyles: boolean) => T): { plan: T; sheets: T } {
  const plan = compile(true);
  const unused = scopedSheets(plan.program).some((css) => css.includes('/* ('));
  return { plan, sheets: unused ? compile(false) : plan };
}

type StyleBlock = NonNullable<CssSource['written']>[number];

/** The `<style>` elements of a .tsrx source by scope. The compiler joins the text of those that are siblings. */
function styleScopes(source: string, id: string): { text: string; blocks: StyleBlock[] }[] {
  const scopes: any[][] = [];
  const visit = (node: any): void => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'JSXStyleElement') return void scopes.push([node]);
    for (const key in node) {
      if (key === 'parent') continue;
      const child = node[key];
      if (!Array.isArray(child)) {
        visit(child);
        continue;
      }
      const styles = child.filter((item) => item?.type === 'JSXStyleElement');
      if (styles.length) scopes.push(styles);
      for (const item of child) if (item?.type !== 'JSXStyleElement') visit(item);
    }
  };
  visit(parseSync(id.split('?')[0], source, { lang: 'tsrx' }).program);
  return scopes.map((styles) => {
    const blocks = styles.map(({ css, start }): StyleBlock => {
      const before = source.slice(0, source.indexOf(css, source.indexOf('>', start) + 1)).split('\n');
      return { line: before.length, column: before.at(-1)!.length + 1, css };
    });
    return { text: blocks.map((block) => unscoped(block.css).text).join(''), blocks };
  });
}

// ---------------------------------------------------------------- targets

/** Whether a module is one of the default stylesheets, as the bundler names it. */
function isDefault(adapterStyles: string[]): (id: string) => boolean {
  const files = new Set(defaultStyles(adapterStyles).map(realpathOr));
  return (id) => /\.css$/.test(id) && files.has(realpathOr(id));
}

const inBaselineLayer = (css: string) => `@layer ${BASELINE_LAYER} {\n${css}\n}\n`;

/**
 * Web: the default stylesheets in a cascade layer of their own, the first one, when the app has
 * layers. Unlayered, the defaults would override every layered rule of the app (Tailwind's
 * utilities). An app without layers gets them as before. All stylesheets of the build decide it
 * together: one that loads later may be the only one with layers.
 */
export function baselineLayer(postcss: () => any, adapterStyles: string[]) {
  const isBaseline = isDefault(adapterStyles);
  return [
    {
      // After the bundler's CSS plugin: the app's PostCSS plugins do not read this layer.
      name: 'bake-baseline-layer',
      transform(code: string, id: string) {
        if (isBaseline(id)) return { code: inBaselineLayer(code), map: null };
      },
    },
    {
      name: 'bake-baseline-layer:settle',
      enforce: 'post',
      generateBundle(_: any, bundle: Record<string, any>) {
        const files = Object.values(bundle).filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'));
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
 * `bake dev` on the web: the layer of the default stylesheets, decided while the page's stylesheets
 * load one by one (a build decides it on all of them, `baselineLayer`). The defaults are in their
 * layer while any stylesheet of the app has a layer of its own. `stale()` names the defaults (module
 * ids) that were served the other way since: the caller transforms them again.
 */
export function devBaselineLayer(postcss: () => any, adapterStyles: string[]) {
  const isBaseline = isDefault(adapterStyles);
  const layered = new Map<string, boolean>(); // stylesheet -> has a cascade layer
  const served = new Map<string, boolean>(); // default stylesheet -> served in the layer
  const any = () => [...layered.values()].some(Boolean);
  return {
    stale: () => [...served].filter(([, inLayer]) => inLayer !== any()).map(([id]) => id),
    /** Forgets a stylesheet the page no longer loads. */
    keep(ids: Set<string>) {
      for (const sheets of [layered, served]) for (const id of [...sheets.keys()]) if (!ids.has(id)) sheets.delete(id);
    },
    plugin: {
      // After the bundler's CSS plugin: the app's PostCSS plugins do not read this layer.
      name: 'bake-baseline-layer',
      transform(code: string, id: string) {
        if (!/\.css$/.test(id)) return;
        if (isBaseline(id)) {
          served.set(id, any());
          return any() ? { code: inBaselineLayer(code), map: null } : undefined;
        }
        const layers = usesCascadeLayers(postcss(), code);
        layered.set(id, layers);
        return layers ? { code: withBaselineFirst(code), map: null } : undefined;
      },
    },
  };
}
