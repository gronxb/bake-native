import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { FIRST_PARTY_MODULES } from '@bake-native/compiler';
import { linkNativeImports, nativeApiBindings, nativeBundleUses } from './native-bundle.ts';
import { appModules, parseModuleSpec, readLock, type ModuleSpec } from '@bake-native/codegen';
import {
  allowed,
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
import { isExtension } from '@bake-native/compiler';
import { COMPAT } from './compat.js';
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
}

export interface SourcePos {
  file: string;
  line: number;
  column: number;
  abs?: string;
}

/** Check the emitted chunks, including lazy modules, at the same positions as global checks. */
export function intlLint(
  { program, where }: Pick<PreparedBundleCheck, 'program' | 'where'>,
  target: string,
  extensions = false,
): BuildFinding[] {
  if (!HERMES_TARGETS.has(target)) return [];
  return intlUses(program)
    .filter(({ name }) => !extensions || !isExtension(name))
    .map(({ name, start }) => ({ ...where(start), id: 'intl-unsupported', message: intlMessage(name, target) }));
}

/**
 * @bake-native/octane/ui/swift-ui on a target SwiftUI does not draw on (Android, Windows). Its swiftui-* hosts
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

/** The lowered bundle's name in the CSS check's input. */
export const LOWERED_CSS = 'app.css';

/**
 * Where a finding in the lowered stylesheet (css-lower.ts) is in the app. A rule the app wrote
 * is at its line in that file. A rule a build step generated (Tailwind's utilities) is at the
 * first use of its class in the app's modules.
 */
export function loweredLocations(
  styles: { sources: CssSource[]; bundled: Map<string, string> },
  chunks: any[],
  root: string,
) {
  const lines = (text?: string) => (text ?? '').split('\n');
  const raw = new Map<string, string[]>(
    styles.sources.filter((s) => /\.css$/.test(s.file)).map((s) => [s.file, lines(s.css)]),
  );
  const bundled = new Map<string, string[]>();
  const modules = [
    ...new Set<string>(chunks.flatMap((c) => c.moduleIds ?? []).map((id: string) => id.split('?')[0])),
  ].filter(
    (id) =>
      /\.[cm]?[jt]sx?$|\.tsrx$/.test(id) &&
      !id.includes('/node_modules/') &&
      !relative(root, id).startsWith('..') &&
      existsSync(id),
  );
  const texts = new Map<string, string>();
  const use = (name: string) => {
    for (const id of modules) {
      if (!texts.has(id)) texts.set(id, readFileSync(id, 'utf8'));
      const text = texts.get(id)!;
      for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
        if (/[\s"'`]/.test(text[at - 1] ?? ' ') && /[\s"'`]/.test(text[at + name.length] ?? ' ')) {
          const before = text.slice(0, at).split('\n');
          return {
            file: relative(root, id).replaceAll('\\', '/'),
            line: before.length,
            column: before.at(-1)!.length + 1,
          };
        }
      }
    }
    return null;
  };
  return (finding: any) => {
    // `webOnly`: the one css.webOnly entry that works, when neither the property nor the declaration does.
    const { selector, webOnly, ...d } = finding;
    if (d.file === null) return { ...d, file: LOWERED_CSS };
    if (!bundled.has(d.file)) bundled.set(d.file, lines(styles.bundled.get(d.file)));
    // The line as the app wrote it, but for its URLs (an app font's is a placeholder in the bundle).
    const text = (line?: string) => line?.trim().replace(/url\([^)]*\)/gi, 'url()');
    const written = raw.get(d.file)?.[d.line - 1];
    if (written !== undefined && text(written) === text(bundled.get(d.file)![d.line - 1])) return d;
    const escaped = /\.((?:\\[0-9a-f]{1,6}\s?|\\.|[\w-])+)/i.exec(selector ?? '')?.[1];
    const name = escaped?.replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, hex: string | undefined, char: string) =>
      hex ? String.fromCodePoint(parseInt(hex, 16)) : char,
    );
    const at = name && use(name);
    const keep =
      d.kind === 'property' || d.kind === 'value'
        ? 'the property or the declaration'
        : d.kind === 'at-rule'
          ? 'the at-rule'
          : 'the pseudo-class or pseudo-element';
    return {
      ...d,
      ...(at ?? { line: 1, column: 1 }),
      message: `${d.message} ${name ? `The class \`${name}\` generates this CSS` : `A build step generates this CSS`} (${d.file}). To leave it out on the native targets that cannot draw it, ${webOnly ? `add this line to css.webOnly in bake.config.ts: \`'${webOnly}',\`` : `list ${keep} under css.webOnly in bake.config.ts.`}`,
    };
  };
}

/** A finding outside generated CSS, such as an inline style: css.webOnly does not reach it, so it names no entry. */
export const withoutWebOnly = ({ webOnly: _, ...finding }: any) => finding;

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
    sources: allSources,
    target: target === 'web' ? undefined : target,
    ...(androidMinSdk !== undefined && { androidMinSdk }),
  };
  const out = execTool(nativeTool('bake-css-lint'), [], { input: JSON.stringify(input) });
  const diags: any[] = JSON.parse(out);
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
    if (!abs || basename(abs) !== 'native.js') return undefined;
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
      const call = uses.find((u) => u.module === m.module && !u.optional && !(noopSpec && (u.viaSpec || u.noop)));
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
  return { errors, available, linked, required, absent };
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
  for (const i of globalIssues(program, renderer, predeclared, freeRefs)) errors.push({ ...where(i.start), ...i });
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
  if (chunk.code.includes('icon')) {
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
      return { file: w.file, line: w.line, css: st.css };
    }),
  };
}

export function finishBundleCheck(prepared: PreparedBundleCheck, moduleNames: string[]) {
  return {
    errors: prepared.errors,
    warnings: prepared.warnings,
    events: prepared.events,
    views: prepared.views,
    swiftUses: prepared.swiftUses,
    nativeUses: nativeBundleUses(
      prepared.program,
      prepared.where,
      prepared.nativeApiAt,
      moduleNames,
      prepared.bindings,
    ),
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
  for (const d of errors) {
    if (d.firstCommit) continue;
    subjects.add(`${d.id}:${d.subject}`.toLowerCase());
    if (d.id && allowed(text(d.file), d.line, d.id)) continue;
    const k = `${d.file}:${d.line}:${d.id}:${d.message}`;
    if (!seen.has(k)) {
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

const realpathCache = new Map<string, string>();
const MAX_REALPATH_CACHE = 20_000;

/** `p` as a real path, or `p` itself when it does not exist (memoized across the build). */
export function realpathOr(p: string): string {
  const hit = realpathCache.get(p);
  if (hit !== undefined) return hit;
  let resolved: string;
  try {
    resolved = realpathSync(p);
  } catch {
    resolved = p;
  }
  if (realpathCache.size >= MAX_REALPATH_CACHE) realpathCache.clear();
  realpathCache.set(p, resolved);
  return resolved;
}

export function throwErrors(errors: BuildFinding[], target: string): void {
  if (!errors.length) return;
  const err: Error & { errors?: any[] } = new Error(
    `${errors.length} ${errors.length === 1 ? 'input is' : 'inputs are'} not supported on ${target}`,
  );
  err.errors = errors.map((d) => {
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
  throw err;
}
