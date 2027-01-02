import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { FIRST_PARTY_MODULES } from '@bake-native/compiler';
import { coreObjects, coreSource } from './core-objects.ts';
import { callsOf, linkNativeImports, nativeApiBindings, nativeBundleUses } from './native-bundle.ts';
import { appModules, parseModuleSpec, readLock, type ModuleSpec } from '@bake-native/codegen';
import {
  allowed,
  componentStyleMessage,
  componentDeclarations,
  decodeMappings,
  dialogWarnings,
  globalIssues,
  headerIconIssues,
  lineStartsOf,
  liveReferences,
  lookupFailClosedRule,
  markupIssues,
  originalPosition,
  refineLine,
  swiftUiTargetMessage,
  unresolvedImportIssues,
} from '@bake-native/compiler';
import { UI_SCOPE } from '@bake-native/compiler';
import { nativeTool } from './toolchain.js';
import { execTool } from './tool-run.js';
import { HERMES_TARGETS, intlMessage, intlUses } from '@bake-native/compiler';
import { INTL_EXTENSIONS, isExtension } from '@bake-native/compiler';
import { COMPAT } from './compat.js';
import { createFileLookup } from './file-lookup.ts';
import { CJS_FACTORY_HEAD, DEV_FACTORY_HEAD, DEV_FACTORY_TAIL } from './native-chunks.ts';
import { validateWorkerProgram } from './native-workers.ts';

export interface BuildFinding {
  file: string;
  line: number;
  column: number;
  id?: string;
  subject?: string;
  message: string;
  firstCommit?: boolean;
  /** Refused when the renderer read the file: it has each place, and no comment allows one. `tag`: where the tag starts. */
  renderer?: { tag: { line: number; column: number } | null };
  [key: string]: any;
}

export interface SwiftImport {
  file: string;
  line: number;
  column: number;
  module: string;
}

export interface CssSource {
  file: string;
  line: number;
  css: string;
  /** An object in the `style` of a component. */
  component?: true;
  /** `css` is written for the check, from the style at this place. */
  column?: number;
  /** The texts a compiler made `css` from, each from its first character. */
  written?: { line: number; column: number; css: string }[];
}

export interface SourcePos {
  file: string;
  line: number;
  column: number;
  abs?: string;
}

/** The package that a source file belongs to, or undefined for a file of the app. */
export const packageOf = (file: string): string | undefined =>
  /.*(?:^|[\\/])node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(file)?.[1].replace('\\', '/');

/** A read of an `Intl` API in the source. */
export interface IntlUse extends SourcePos {
  api: string;
}

/** Where a chunk reads the `Intl` APIs that the app's Intl library adds. */
export function intlExtensionUses({ program, where }: Pick<PreparedBundleCheck, 'program' | 'where'>): IntlUse[] {
  return intlUses(program)
    .filter(({ name }) => isExtension(name))
    .map(({ name, start }) => ({ ...where(start), api: name }));
}

/** The reads of `Intl` members that neither the engine has nor `named` holds, at the positions of the global checks. */
export function missingIntlUses(
  { program, where }: Pick<PreparedBundleCheck, 'program' | 'where'>,
  target: string,
  named: readonly string[] = [],
): IntlUse[] {
  if (!HERMES_TARGETS.has(target)) return [];
  return intlUses(program)
    .filter(({ name }) => !named.includes(name))
    .map(({ name, start }) => ({ ...where(start), api: name }));
}

/**
 * The errors for these reads of a whole build. `named`: the APIs that `intl` in bake.config.ts names. Each error shows
 * the list with every API that the app needs, to replace the old one. A package cannot add an API to the app's
 * binary, so its use needs the app's entry too.
 */
export function intlFindings(missing: IntlUse[], target: string, named: readonly string[] = []): BuildFinding[] {
  const entry = INTL_EXTENSIONS.filter((name) => named.includes(name) || missing.some(({ api }) => api === name));
  return missing.map(({ api, ...at }) => {
    const by = packageOf(at.file);
    const message = intlMessage(api, target, { entry, change: named.length > 0 });
    return { ...at, id: 'intl-unsupported', message: `${by ? `The package ${by} uses it. ` : ''}${message}` };
  });
}

/** Checks the emitted chunks, including lazy modules. */
export function intlLint(
  checks: Pick<PreparedBundleCheck, 'program' | 'where'>[],
  target: string,
  named: readonly string[] = [],
): BuildFinding[] {
  return intlFindings(
    checks.flatMap((check) => missingIntlUses(check, target, named)),
    target,
    named,
  );
}

/**
 * @bake-native/octane/ui/swift-ui on a target SwiftUI does not draw on (macOS, Android, Windows). Its swiftui-* hosts
 * in the bundle are element-target findings inside swift-ui/index.tsrx, one per element, whenever
 * the module is in the bundle. What matters is whether the app renders a SwiftUI component on
 * this target: `uses` are the live reads of its components from app code (checkBundle; reads in
 * a dead `@if (BAKE_TARGET …)` branch are not live). Each becomes a ui-swift-ui-target finding
 * at that line, naming the Universal @bake-native/octane/ui; with none, SwiftUI is never rendered here
 * and the library's findings are dropped.
 */
export function swiftUiTarget(
  errors: BuildFinding[],
  uses: any[],
  swiftImports: SwiftImport[],
  target: string,
): BuildFinding[] {
  const lib = (d: BuildFinding) =>
    d.id === 'element-target' && /^swiftui-/.test(d.subject ?? '') && /(^|\/)swift-ui\/index\.tsrx$/.test(d.file ?? '');
  if (!errors.some(lib)) return errors;
  const seen = new Set<string>();
  const found: BuildFinding[] = [];
  for (const u of uses) {
    const k = `${u.file}:${u.line}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const module = swiftImports.find((i) => i.file === u.file)?.module ?? '@bake-native/octane/ui/swift-ui';
    const component = u.name.replace(/\$\d+$/, ''); // the bundle may rename it (Text$1)
    found.push({
      file: u.file,
      line: u.line,
      column: u.column,
      id: 'ui-swift-ui-target',
      subject: component,
      message: swiftUiTargetMessage(module, target, UI_SCOPE, component),
    });
  }
  return [...errors.filter((d) => !lib(d)), ...found];
}

export function firstScreenBakeError(target: string, detail: string, cause?: unknown): Error {
  return new Error(
    `First-screen bake failed for ${target}.\n` +
      'Render a root parameter default or a deterministic pending screen. Read runtime values in an effect after the first commit.\n' +
      detail,
    { cause },
  );
}

/** Finds the first use of a class name in the app's own modules. */
export function classUses(chunks: any[], root: string) {
  const nameOf = namesIn(root);
  const modules = [
    ...new Set<string>(chunks.flatMap((c) => c.moduleIds ?? []).map((id: string) => id.split('?')[0])),
  ].filter(
    (id) =>
      /\.[cm]?[jt]sx?$|\.tsrx$/.test(id) &&
      !id.includes('/node_modules/') &&
      !nameOf(id).startsWith('..') &&
      existsSync(id),
  );
  const texts = new Map<string, string>();
  return (name: string) => {
    for (const id of modules) {
      if (!texts.has(id)) texts.set(id, readFileSync(id, 'utf8'));
      const text = texts.get(id)!;
      for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
        if (/[\s"'`]/.test(text[at - 1] ?? ' ') && /[\s"'`]/.test(text[at + name.length] ?? ' ')) {
          const before = text.slice(0, at).split('\n');
          return {
            file: nameOf(id),
            line: before.length,
            column: before.at(-1)!.length + 1,
          };
        }
      }
    }
    return null;
  };
}

/** css.webOnly entries with the CSS each left out of a target: `[{ entry, css: [...] }]`. */
export function webOnlyReport(dropped: any[]): { entry: string; css: string[] }[] {
  const by = new Map<string, string[]>();
  for (const d of dropped) by.set(d.entry, [...(by.get(d.entry) ?? []), d.text]);
  return [...by].map(([entry, css]) => ({ entry, css }));
}

const PREVIEW_SHEET_FILE = '__bake_preview_vars__.css';

function collectPreviewInlineStyles(preview: any): { file: string; line: number; css: string }[] {
  const root = preview?.mockBn?._root;
  if (!root) return [];
  const seen = new Set<string>();
  const out: { file: string; line: number; css: string }[] = [];
  const walk = (node: any) => {
    const raw = node?.attrs?.get?.('style');
    if (typeof raw === 'string' && raw.trim() && !seen.has(raw)) {
      seen.add(raw);
      out.push({ file: preview.file || 'app.js', line: 1, css: `x { ${raw} }` });
    }
    if (Array.isArray(node?.children)) {
      for (const child of node.children) walk(child);
    }
  };
  walk(root);
  return out;
}

// What the compiler adds to a scoped `<style>` or takes out of it. Everything else it keeps in its order.
const SCOPED_EDITS =
  /\.?\btsrx-[a-z0-9]+-?|\/\* \((?:unused|empty)\) |:global\b|:(?:is|where)(?=\()|-global-|[\s/*()\\&;,]/g;

/** The characters that a stylesheet has before and after the compiler scopes it, and the offset of each. */
export function unscoped(css: string): { text: string; at: number[] } {
  const at: number[] = [];
  let text = '',
    from = 0;
  const keep = (end: number) => {
    text += css.slice(from, end);
    for (; from < end; from++) at.push(from);
  };
  for (const edit of css.matchAll(SCOPED_EDITS)) {
    keep(edit.index);
    from = edit.index + edit[0].length;
  }
  keep(css.length);
  return { text, at };
}

const offsetOf = (css: string, line: number, column: number): number =>
  css.split('\n', line - 1).reduce((sum, text) => sum + text.length + 1, column - 1);

/** The place in the app's file of a line of `source.css` and a column that counts bytes, as the linter does. */
function placeInFile(source: CssSource, line: number, byte: number): { line: number; column: number } {
  if (source.column !== undefined) return { line: source.line, column: source.column };
  const before = Buffer.from(source.css.split('\n', line)[line - 1] ?? '').subarray(0, byte - 1);
  const column = before.toString('utf8').length + 1;
  if (!source.written) return { line: source.line + line - 1, column };
  const offset = offsetOf(source.css, line, column);
  const kept = unscoped(source.css).at;
  // The place itself can be a character that `unscoped` leaves out. Then it is counted back from the next one.
  let index = kept.findIndex((at) => at >= offset);
  if (index < 0) index = kept.length - 1;
  const skipped = source.css.slice(offset, kept[index]);
  for (const block of source.written) {
    const { at } = unscoped(block.css);
    if (index >= at.length) {
      index -= at.length;
      continue;
    }
    const start = at[index] - (block.css.slice(0, at[index]).endsWith(skipped) ? skipped.length : 0);
    const lines = block.css.slice(0, start).split('\n');
    const last = lines.at(-1)!.length;
    return { line: block.line + lines.length - 1, column: lines.length > 1 ? last + 1 : block.column + last };
  }
  return { line: source.line, column: 1 };
}

/** The native CSS gate (fail closed): every stylesheet and baked inline CSS-text declaration goes
 *  through bake-css-lint, resolved as every Rust tool is (BAKE_CSS_LINT, the toolchain package,
 *  or cargo in a source checkout). It is never skipped: without it unsupported CSS would reach
 *  native targets and be dropped silently. */
export function lintCSS({ sources, target, androidMinSdk, preview }: any): any[] {
  const previewStyles = preview ? collectPreviewInlineStyles(preview) : [];
  const allSources = [...(sources ?? [])];
  if (previewStyles.length > 0) {
    if (typeof preview.css === 'string' && preview.css.trim()) {
      allSources.push({ file: PREVIEW_SHEET_FILE, line: 1, css: preview.css });
    }
    allSources.push(...previewStyles);
  }
  if (!allSources.length) return [];
  // No native platform on a web build. The linter's portable mode checks shared rules.
  const input = {
    // Two sources can be in one file. The linter names the one it means by its number.
    sources: allSources.map(({ css }, i) => ({ file: String(i), line: 1, css })),
    target: target === 'web' ? undefined : target,
    ...(androidMinSdk !== undefined && { androidMinSdk }),
  };
  const out = execTool(nativeTool('bake-css-lint'), [], { input: JSON.stringify(input) });
  const diags: any[] = JSON.parse(out);
  for (const d of diags) {
    const source: CssSource = allSources[Number(d.file)];
    Object.assign(d, placeInFile(source, d.line, d.column), { file: source.file });
    if (source.component) d.message = componentStyleMessage(d.message);
  }
  if (!previewStyles.length) return diags;
  return diags.filter((d) => d.file !== PREVIEW_SHEET_FILE && d.id !== 'css-line-clamp-overflow');
}

/** offset in `chunk.code` -> { file, line, column, abs } in the sources, through `chunk.map` (sources relative to `mapDir`).
 *  Decodes VLQ mappings and line starts lazily on first lookup so clean chunks pay zero source-map decoding cost. */
export function sourcePosition(chunk: any, root: string, mapDir: string): (offset: number) => SourcePos {
  let realRoot: string | undefined;
  const map = chunk.map;
  let decoded: ReturnType<typeof decodeMappings> | undefined;
  let starts: number[] | undefined;
  const paths = new Map<string, { abs: string; file: string }>();
  return (offset: number): SourcePos => {
    if (!map) return { file: chunk.fileName ?? 'app.js', line: 1, column: 1 };
    if (!decoded) decoded = decodeMappings(map);
    if (!starts) starts = lineStartsOf(chunk.code);
    const pos = originalPosition(map, decoded, starts, offset);
    if (!pos) return { file: chunk.fileName ?? 'app.js', line: 1, column: 1 };
    if (!paths.has(pos.source)) {
      if (!realRoot) realRoot = realpathOr(root);
      const abs = realpathOr(resolve(mapDir, pos.source));
      const file = existsSync(abs) ? relative(realRoot, abs) : pos.source;
      paths.set(pos.source, { abs, file: file.replaceAll('\\', '/') });
    }
    return { ...paths.get(pos.source)!, line: pos.line, column: pos.column + 1 };
  };
}

function nativeSourcePackage(abs: string) {
  if (basename(abs) !== 'native.js') return;
  const dir = dirname(abs);
  const manifest = join(basename(dir) === 'src' ? dirname(dir) : dir, 'package.json');
  const pkg = existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8'));
  if (pkg?.name === '@bake-native/core') return pkg;
}

// A linked library can resolve another installation of core. Identify its native exports
// from the owning package and its own source lines, including when the bundler renames them.
function nativeApiLookup() {
  const files = new Map<string, (string | undefined)[] | undefined>();
  return ({ abs, line }: { abs?: string; line: number }): any => {
    if (!abs) return undefined;
    if (basename(abs) === 'platform.js' && coreSource(abs)) return coreObjects().at(line);
    if (basename(abs) !== 'native.js') return undefined;
    if (!files.has(abs)) {
      const pkg = nativeSourcePackage(abs);
      let declarations: (string | undefined)[] | undefined;
      if (pkg) {
        const version = COMPAT['@bake-native/core'];
        if (pkg.version !== version) {
          throw new Error(
            `Bundled @bake-native/core ${pkg.version} at ${abs} differs from the bake CLI's ${version}. Install the same @bake-native/core version for the app and its libraries.`,
          );
        }
        declarations = readFileSync(abs, 'utf8')
          .split('\n')
          .map((source) =>
            /^export (?:const (NativeModuleRegistry) = |function (hasNative|invoke)\()/
              .exec(source)
              ?.slice(1)
              .find(Boolean),
          );
        if (!declarations.includes('NativeModuleRegistry') || !declarations.includes('hasNative')) {
          throw new Error(
            `Cannot identify the native exports in ${abs}. Install an unmodified @bake-native/core ${version}.`,
          );
        }
      }
      files.set(abs, declarations);
    }
    const declarations = files.get(abs);
    return declarations && (declarations[line - 1] ?? null);
  };
}

// A split CJS bundle reads the registry through a shared chunk's exports.
export function nativeRegistryChunks(chunks: any[]): Set<string> {
  return new Set(
    chunks
      .filter((chunk) => chunk.exports.includes('NativeModuleRegistry') && chunk.moduleIds.some(nativeSourcePackage))
      .map((chunk) => chunk.fileName),
  );
}

// An app-owned spec with no implementation files is supplied by its brownfield host.
export function unavailableModules(modules: any[], target: string, locked: Record<string, any>): Set<string> {
  return new Set(
    modules
      .filter((m) => !m.platforms.includes(target) && (m.platforms.length || m.name in locked))
      .map((m) => m.module),
  );
}

function readModuleSpecs(modules: any[]): Map<string, ModuleSpec> {
  const specs = new Map<string, ModuleSpec>();
  for (const m of modules) {
    if (!m?.dir || !Array.isArray(m.files)) continue;
    const specFile = m.files.find((f: any) => f.path?.endsWith('.native.ts'));
    if (!specFile) continue;
    try {
      const full = join(m.dir, specFile.path);
      if (!existsSync(full)) continue;
      specs.set(m.module, parseModuleSpec(readFileSync(full, 'utf8'), specFile.path));
    } catch {
      /* malformed specs are reported by spec generation */
    }
  }
  return specs;
}

export function moduleSupport(modules: any[], uses: any[], target: string, locked: Record<string, any>) {
  const required = new Set<string>(uses.filter((u) => u.module && !u.optional).map((u) => u.module));
  const known = new Set<string>([...FIRST_PARTY_MODULES, ...modules.map((m) => m.module)]);
  const mentioned = new Set<string>(
    uses.filter((u) => u.module && (!u.probe || known.has(u.module))).map((u) => u.module),
  );
  const specs = readModuleSpecs(modules);
  const errors: BuildFinding[] = [],
    available: any[] = [],
    absent = unavailableModules(modules, target, locked);
  for (const m of modules) {
    if (!mentioned.has(m.module)) continue;
    if (!absent.has(m.module)) {
      available.push(m);
    } else {
      const noopSpec = specs.get(m.module)?.unsupported === 'noop';
      // An `open` use is a call that does not name its module, so it is no call of this one.
      const call = uses.find(
        (u) => u.module === m.module && !u.open && !u.optional && !(noopSpec && (u.viaSpec || u.noop)),
      );
      if (!call) {
        required.delete(m.module);
        continue;
      }
      errors.push({
        file: call.file,
        line: call.line,
        column: call.column,
        id: `module-${m.name}`,
        message: `the bundle calls ${m.module}, but native/${m.name} has no ${target} implementation (it implements ${m.platforms.join(', ') || 'no target'}). Instead: provide this target's implementation, branch on import.meta.env.BAKE_TARGET, or use NativeModuleRegistry.get<${m.module}>('${m.module}') (module-${m.name}).`,
      });
    }
  }
  const linked = [...mentioned].filter((name) => !absent.has(name)).sort();
  // What the binary gets: every module with an implementation here, called or not, because an over-the-air
  // update brings JavaScript only. A called module without one is supplied by its brownfield host.
  const installed = modules.filter((m) => m.platforms.includes(target) || available.includes(m));
  return { errors, available, installed, linked, required, absent };
}

/**
 * The checks that hold on the web too (it has no SF Symbols either): Header item
 * icons. Runs on the final chunks, positioned through their hidden source maps; the maps are
 * written next to the chunks for crash symbolication unless `keepMaps` is false (`sourcemap: false`).
 */
export function webChecks(root: string, outDir: string, parseAst: (code: string) => any, keepMaps = true) {
  const nativeApiAt = nativeApiLookup();
  const moduleErrors: BuildFinding[] = [];
  const modules = appModules(root).filter((m) => m.kind !== 'view');
  const errors: BuildFinding[] = [];
  return {
    errors,
    moduleErrors,
    plugin: {
      name: 'bake-web-checks',
      generateBundle(_: any, bundle: Record<string, any>) {
        const chunks: any[] = [];
        for (const o of Object.values(bundle)) {
          if (o.type !== 'chunk') continue;
          const where = sourcePosition(o, root, dirname(join(outDir, o.fileName)));
          const program = parseAst(o.code);
          if (modules.length)
            chunks.push({ file: o.fileName, program, where, bindings: nativeApiBindings(program, where, nativeApiAt) });
          for (const i of headerIconIssues(program, 'web')) errors.push({ ...where(i.start), ...i });
        }
        linkNativeImports(chunks);
        const uses = chunks.flatMap((c) =>
          nativeBundleUses(
            c.program,
            c.where,
            nativeApiAt,
            modules.map((m: any) => m.module),
            c.bindings,
          ),
        );
        moduleErrors.push(...moduleSupport(modules, uses, 'web', readLock(root).modules).errors);
        if (!keepMaps) for (const name of Object.keys(bundle)) if (name.endsWith('.map')) delete bundle[name];
      },
    },
  };
}

export interface PreparedBundleCheck {
  file: string;
  program: any;
  where: (offset: number) => SourcePos;
  nativeApiAt: (at: any) => any;
  bindings: ReturnType<typeof nativeApiBindings>;
  errors: BuildFinding[];
  warnings: string[];
  events: Set<string>;
  views: Set<string>;
  swiftUses: any[];
  styles: CssSource[];
}

export function prepareBundleCheck(
  chunk: any,
  root: string,
  target: string,
  parseAst: (code: string) => any,
  renderer?: string,
  factory: boolean | 'cjs' = false,
  registryChunks?: Set<string>,
  nativeApiAt: (at: any) => any = nativeApiLookup(),
  preparsedProgram?: any,
  postcss?: () => any,
): PreparedBundleCheck {
  // A bake dev module or split CJS chunk is checked as the factory it runs in: its parameters
  // (require, module, exports, …) are not globals. For split CJS chunks, reuse an already-parsed
  // AST when provided by predeclaring `require`, `module`, `exports` directly in scope analysis.
  const canReuseCjs = Boolean(preparsedProgram) && factory === 'cjs';
  const head = canReuseCjs ? '' : factory === true ? DEV_FACTORY_HEAD : factory === 'cjs' ? CJS_FACTORY_HEAD : '';
  const predeclared = canReuseCjs ? ['require', 'module', 'exports'] : undefined;
  const program = canReuseCjs ? preparsedProgram : parseAst(head ? head + chunk.code + DEV_FACTORY_TAIL : chunk.code);
  // Sources are relative to the (unwritten) output directory, Vite's default <root>/dist.
  const inChunk = sourcePosition(chunk, root, dirname(resolve(root, 'dist', chunk.fileName)));
  const where = (offset: number) => inChunk(Math.max(0, offset - head.length));
  const errors: BuildFinding[] = [];
  const freeRefs: any[] = [];
  for (const i of globalIssues(program, renderer, predeclared, freeRefs)) {
    const readAt = i.readStart === undefined ? undefined : where(i.readStart);
    errors.push({ ...where(i.start), ...i, ...(readAt && { readAt }) });
  }
  if (HERMES_TARGETS.has(target) && chunk.code.includes('import')) {
    for (const i of unresolvedImportIssues(program)) errors.push({ ...where(i.start), ...i });
  }
  if (freeRefs.some((r) => r.name === 'Worker')) {
    errors.push(...validateWorkerProgram(program, chunk.code, chunk.fileName, where, freeRefs));
  }
  const warnings = freeRefs.some((r) => r.name === 'alert')
    ? dialogWarnings(program, freeRefs).map((i: any) => {
        const w = where(i.start);
        return `${w.file}:${w.line}:${w.column}: warning: ${i.message}`;
      })
    : [];
  if (chunk.code.includes('systemImage')) {
    for (const i of headerIconIssues(program, target)) errors.push({ ...where(i.start), ...i });
  }
  const { issues, styles, events, views } = markupIssues(program, target, { code: chunk.code, renderer, postcss });
  for (const i of issues) {
    const w = where(i.start);
    let text = '';
    try {
      text = readFileSync(w.abs!, 'utf8');
    } catch {}
    const line = refineLine(text, w.line, i);
    errors.push({ ...w, ...i, line, column: line === w.line ? w.column : 1 });
  }
  // @bake-native/octane/ui/swift-ui components read by app code in live code (see swiftUiTarget).
  const inLib = (w: SourcePos) => /(^|\/)swift-ui\/index\.tsrx$/.test(w.file);
  const components = chunk.code.includes('defineUniversalComponent')
    ? new Set<string>(
        componentDeclarations(program)
          .filter((d: any) => inLib(where(d.start)))
          .map((d: any) => d.name),
      )
    : new Set<string>();
  const swiftUses = components.size
    ? liveReferences(program, components)
        .map((r: any) => ({ ...where(r.start), name: r.name }))
        .filter((w: any) => !inLib(w))
    : [];
  const bindings = nativeApiBindings(
    program,
    where,
    nativeApiAt,
    (path) => !!registryChunks?.has(join(dirname(chunk.fileName), path).replaceAll('\\', '/')),
  );
  return {
    file: chunk.fileName,
    program,
    where,
    nativeApiAt,
    bindings,
    errors,
    warnings,
    events,
    views,
    swiftUses,
    styles: styles.map((st: any) => {
      const w = where(st.start);
      return {
        file: w.file,
        line: w.line,
        column: w.column,
        css: st.css,
        ...(st.component && { component: st.component }),
      };
    }),
  };
}

export function finishBundleCheck(prepared: PreparedBundleCheck, moduleNames: string[]) {
  const uses = callsOf(prepared.program, prepared.where, prepared.nativeApiAt, moduleNames, prepared.bindings);
  return {
    errors: prepared.errors,
    warnings: prepared.warnings,
    events: prepared.events,
    views: prepared.views,
    swiftUses: prepared.swiftUses,
    nativeUses: uses.filter((use) => !use.object),
    /** The calls through core's `Linking`, `Share` and `Keyboard`. */
    objectUses: uses.filter((use) => use.object),
    styles: prepared.styles,
  };
}

/**
 * Markup, globals and literal inline styles of the final bundle (after tree-shaking, so
 * dead BAKE_TARGET branches are not checked), positioned in the sources through the source map.
 * Returns { errors, styles } (styles: CSS sources for bake-css-lint).
 */
export function checkBundle(
  chunk: any,
  root: string,
  target: string,
  parseAst: (code: string) => any,
  moduleNames: string[],
  renderer?: string,
  factory: boolean | 'cjs' = false,
  registryChunks?: Set<string>,
) {
  return finishBundleCheck(
    prepareBundleCheck(chunk, root, target, parseAst, renderer, factory, registryChunks),
    moduleNames,
  );
}

/** Drops findings an `bake-allow <id>` comment allows, duplicates, and first-commit findings the static checks made already. */
export function failClosed(errors: BuildFinding[], root: string): BuildFinding[] {
  const texts = new Map<string, string>();
  const text = (file: string): string => {
    if (!texts.has(file)) {
      let t = '';
      try {
        t = readFileSync(resolve(root, file), 'utf8');
      } catch {}
      texts.set(file, t);
    }
    return texts.get(file)!;
  };
  const keep: BuildFinding[] = [],
    seen = new Set<string>(),
    subjects = new Set<string>();
  const place = (d: BuildFinding) => `${d.file}:${d.line}:${d.id}`;
  /** The column of a tag's name when `at` is that name, its `<` or its quote. Some checks have no exact column. */
  const nameColumn = (d: BuildFinding, at: { line?: number; column?: number } | null = d): number | undefined => {
    if (!at?.line || !at.column || !d.subject || !d.id?.startsWith('element-')) return;
    const rest =
      text(d.file!)
        .split('\n')
        [at.line - 1]?.slice(at.column - 1) ?? '';
    const skip = /^[<'"`]/.test(rest) ? 1 : 0;
    if (rest.startsWith(d.subject, skip) && !/^[\w-]/.test(rest.slice(skip + d.subject.length)))
      return at.column + skip;
  };
  const refused = errors.filter((d) => d.renderer);
  /** Whether a later check found again what the renderer refused, maybe under another id or without an exact column. */
  const isRefused = (d: BuildFinding) =>
    refused.some((first) => {
      const { tag } = first.renderer!;
      const sameTag = d.id?.startsWith('element-') && d.subject === first.subject && d.line === tag?.line;
      if (d.file !== first.file || (place(d) !== place(first) && !sameTag)) return false;
      const [name, firstName] = [nameColumn(d), nameColumn(first, tag)];
      return name === undefined || firstName === undefined || name === firstName;
    });
  const lineKey = (d: BuildFinding) => `${place(d)}:${d.message}`;
  const named = new Set(errors.filter((d) => nameColumn(d) !== undefined).map(lineKey));
  for (const d of errors) {
    if (d.firstCommit) continue;
    if (!d.renderer && isRefused(d)) continue;
    subjects.add(`${d.id}:${d.subject}`.toLowerCase());
    // A comment allows a global where it is read too, when the finding stands at a use in another place.
    if (!d.renderer && d.id && [d, d.readAt].some((at) => at && allowed(text(at.file), at.line, d.id!))) continue;
    // A line can have one tag or one CSS error twice. Of one tag, the finding with its exact column stays.
    const name = d.id?.startsWith('css-') ? d.column : nameColumn(d);
    const k = `${d.renderer ? d.column : name}:${lineKey(d)}`;
    if (!seen.has(k) && (d.renderer || name !== undefined || !named.has(lineKey(d)))) {
      seen.add(k);
      keep.push(d);
    }
  }
  // The live first commit catches dynamic markup and user-agent styles; a finding the static
  // checks already made (or an bake-allow covered) is not repeated.
  for (const d of errors) {
    if (!d.firstCommit || subjects.has(`${d.id}:${d.subject}`.toLowerCase())) continue;
    const k = `${d.id}:${d.subject}`;
    if (!seen.has(k)) {
      seen.add(k);
      keep.push(d);
    }
  }
  return keep;
}

const lookup = createFileLookup();
const realpathCache = new Map<string, string>();
const MAX_REALPATH_CACHE = 20_000;

/** `p` as a real path, or `p` itself when it does not exist (memoized across the build). */
export function realpathOr(p: string): string {
  const hit = realpathCache.get(p);
  if (hit !== undefined) return hit;
  let resolved: string;
  try {
    resolved = lookup.realpath(p);
  } catch {
    resolved = p;
  }
  if (realpathCache.size >= MAX_REALPATH_CACHE) realpathCache.clear();
  realpathCache.set(p, resolved);
  return resolved;
}

/** Names a file relative to `root`. The bundler gives real paths, and the app may be opened through a link. */
export function namesIn(root: string): (path: string) => string {
  const real = realpathOr(root);
  return (path) => relative(real, realpathOr(path)).replaceAll('\\', '/');
}

/** Before each round of a dev server: a link may lead elsewhere by now. */
export function forgetRealpaths(): void {
  lookup.forget();
  realpathCache.clear();
}

/**
 * Throws what was found until a bundle failed with `cause`, with the errors of the bundler. Nothing that is found stops a
 * bundle, so each of these is another error, unless a finding `explains` it.
 */
export function throwFindings(
  found: BuildFinding[],
  cause: any,
  explains: (finding: any, error: any) => boolean,
  root: string,
  target: string,
): void {
  const errors = failClosed(found, root);
  const thrown: unknown[] = cause?.errors?.length ? cause.errors : [cause];
  const others = thrown.filter((error) => !errors.some((finding) => explains(finding, error)));
  throwErrors(errors, target, others);
}

/** Throws these errors as one, with the `others` of the bundler. */
export function throwErrors(errors: BuildFinding[], target: string, others: readonly unknown[] = []): void {
  if (!errors.length) return;
  const err: Error & { errors?: any[] } = new Error(
    `${errors.length} ${errors.length === 1 ? 'input is' : 'inputs are'} not supported on ${target}`,
  );
  const findings = errors.map((d) => {
    const spec = lookupFailClosedRule(d.id);
    return {
      message: d.message,
      rule: d.id,
      category: spec.category,
      severity: spec.severity,
      docs: spec.docs,
      subject: d.subject,
      ...(d.importedVia ? { importedVia: d.importedVia } : {}),
      loc: { file: d.file, line: d.line, column: d.column - 1 },
    };
  });
  err.errors = [...findings, ...others];
  throw err;
}
