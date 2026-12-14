// Direct updates report (`bake aot --direct`): where a host element's inline `style` sets `transform`
// or `opacity`, and whether that value can take the direct path.
import { readdirSync, readFileSync, type Dirent } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { parseSync } from '@tsrx/oxc/parser';

const PROPS = new Set(['transform', 'opacity']);

export interface DirectSite {
  file: string;
  line: number;
  column: number;
  element: string;
  prop: string;
  value: string;
  kind: 'bound' | 'dynamic';
}

export interface DirectReportResult {
  files: number;
  sites: DirectSite[];
}

function unwrap(n: any): any {
  while (
    n &&
    (n.type === 'ParenthesizedExpression' ||
      n.type === 'TSAsExpression' ||
      n.type === 'TSNonNullExpression' ||
      n.type === 'TSSatisfiesExpression')
  )
    n = n.expression;
  return n;
}

/** The handle naming convention (`count$`, `row.t$`): the last identifier of the path ends in `$`. */
function isHandle(n: any): boolean {
  n = unwrap(n);
  if (n?.type === 'Identifier') return n.name.endsWith('$');
  if (n?.type === 'MemberExpression' && !n.computed) return n.property?.name?.endsWith('$') === true;
  return false;
}

function isLiteral(n: any): boolean {
  n = unwrap(n);
  if (!n) return false;
  if (n.type === 'Literal') return true;
  if (n.type === 'TemplateLiteral') return n.expressions.length === 0;
  if (n.type === 'UnaryExpression') return isLiteral(n.argument);
  return false;
}

function keyName(p: any): string | null {
  if (p.type !== 'Property' || p.computed) return null;
  const k = unwrap(p.key);
  return k?.type === 'Identifier' ? k.name : k?.type === 'Literal' ? String(k.value) : null;
}

// The built-in views of @bake-native/octane pass `style` to their host element.
const BUILT_IN_VIEWS = new Set(['View', 'Text', 'Image']);

/** Whether a JSX opening element of `program` renders a host element: an intrinsic element or a
 *  built-in view imported from @bake-native/octane. */
export function hostElementTest(program: any): (opening: any) => boolean {
  const named = new Set<string>();
  const namespaces = new Set<string>();
  for (const s of program.body) {
    if (s.type !== 'ImportDeclaration' || s.source.value !== '@bake-native/octane' || s.importKind === 'type') continue;
    for (const sp of s.specifiers) {
      if (sp.type === 'ImportNamespaceSpecifier') namespaces.add(sp.local.name);
      else if (sp.type === 'ImportSpecifier' && sp.importKind !== 'type' && BUILT_IN_VIEWS.has(sp.imported.name))
        named.add(sp.local.name);
    }
  }
  return (opening: any): boolean => {
    const n = opening?.name;
    if (n?.type === 'JSXIdentifier') return /^[a-z]/.test(n.name) || named.has(n.name);
    return (
      n?.type === 'JSXMemberExpression' &&
      n.object?.type === 'JSXIdentifier' &&
      namespaces.has(n.object.name) &&
      BUILT_IN_VIEWS.has(n.property?.name)
    );
  };
}

function tagName(el: any): string {
  const n = el.openingElement?.name;
  if (n?.type === 'JSXIdentifier') return n.name;
  return n?.type === 'JSXMemberExpression' ? n.object.name + '.' + n.property.name : '?';
}

/**
 * The `transform` / `opacity` style values of one .tsrx source:
 * `{ file, line, column, element, prop, value, kind: 'bound' | 'dynamic' }`.
 */
export function directSites(code: string, file = 'App.tsrx'): DirectSite[] {
  const parsed = parseSync(file, code, { lang: 'tsrx' });
  if (parsed.errors?.length) return [];
  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const pos = (offset: number): { line: number; column: number } => {
    let lo = 0,
      hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - lineStarts[lo] + 1 };
  };
  const text = (n: any): string => code.slice(n.start, n.end).replace(/\s+/g, ' ');
  const out: DirectSite[] = [];
  const isHost = hostElementTest(parsed.program);
  const visit = (n: any): void => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      for (const c of n) visit(c);
      return;
    }
    if (n.type === 'JSXElement' && isHost(n.openingElement)) {
      for (const a of n.openingElement?.attributes ?? []) {
        if (a.type !== 'JSXAttribute' || a.name?.name !== 'style' || a.value?.type !== 'JSXExpressionContainer')
          continue;
        const v = unwrap(a.value.expression);
        if (v?.type !== 'ObjectExpression') continue;
        for (const p of v.properties) {
          const k = keyName(p);
          if (!k || !PROPS.has(k) || isLiteral(p.value)) continue;
          const at = pos(p.start);
          const value = text(p.value);
          out.push({
            file,
            line: at.line,
            column: at.column,
            element: tagName(n),
            prop: k,
            value: value.length > 60 ? value.slice(0, 59) + '…' : value,
            kind: isHandle(p.value) ? 'bound' : 'dynamic',
          });
        }
      }
    }
    for (const key in n) {
      if (key === 'parent' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
      const c = n[key];
      if (c && typeof c === 'object') visit(c);
    }
  };
  visit(parsed.program);
  return out;
}

function tsrxFiles(dir: string, out: string[] = []): string[] {
  let entries: Dirent[] = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) tsrxFiles(p, out);
    else if (e.name.endsWith('.tsrx')) out.push(p);
  }
  return out;
}

/** Every site under `root/src`. */
export function directReport(root: string, { dirs = ['src'] }: { dirs?: string[] } = {}): DirectReportResult {
  const files = dirs.flatMap((d) => tsrxFiles(join(root, d)));
  const sites: DirectSite[] = [];
  for (const f of files) sites.push(...directSites(readFileSync(f, 'utf8'), relative(root, f).split(sep).join('/')));
  return { files: files.length, sites };
}

/** Human-readable form. */
export function formatDirectReport(result: DirectReportResult): string {
  const out: string[] = [];
  const bound = result.sites.filter((s) => s.kind === 'bound');
  const dynamic = result.sites.filter((s) => s.kind === 'dynamic');
  for (const s of bound)
    out.push(
      `direct  ${s.file}:${s.line}:${s.column}  <${s.element}> ${s.prop}: ${s.value}  (a signal binding: its changes can take the direct path)`,
    );
  for (const s of dynamic) {
    out.push(`batch   ${s.file}:${s.line}:${s.column}  <${s.element}> ${s.prop}: ${s.value}`);
    out.push(
      s.prop === 'transform'
        ? '        each change re-renders and goes through the batch; bind a signal holding a numeric transform instead (`transform: t$`, `t$.set(transform().translate(x, y))` from @bake-native/octane, where the value changes) and the change can take the direct path'
        : '        each change re-renders and goes through the batch; bind a signal holding the number instead (`opacity: o$`, `o$.set(v)` where the value changes) and the change can take the direct path',
    );
  }
  out.push(
    `${bound.length} direct, ${dynamic.length} through the batch, in ${result.files} .tsrx ${result.files === 1 ? 'file' : 'files'}`,
  );
  return out.join('\n');
}
