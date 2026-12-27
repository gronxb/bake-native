// Views BakeNative brings itself (`WebView`, `CameraView`) on a target whose host has none. Runs on the
// final bundle, so a use behind a BAKE_TARGET branch is already gone.
import { liveReferences } from './dead-branches.ts';
import { walkAst } from './ast-utils.ts';
import { SUPPORT } from './support.ts';

interface BuiltinViewEntry {
  id: string;
  targets: string[];
  why: string;
  instead: string;
}

/** `customViews` in native-support.json, without its comment. */
export const BUILTIN_VIEW_SUPPORT: Record<string, BuiltinViewEntry> = /* @__PURE__ */ (() =>
  Object.fromEntries(Object.entries<any>(SUPPORT.customViews).filter(([name]) => !name.startsWith('$'))))();

export interface BuiltinViewIssue<Chunk extends BundleChunk = BundleChunk> {
  id: string;
  subject: string;
  message: string;
  chunk: Chunk;
  start: number;
}

const calleeName = (callee: any): string | undefined => {
  if (callee?.type === 'SequenceExpression') return calleeName(callee.expressions.at(-1));
  if (callee?.type === 'MemberExpression' && !callee.computed) return callee.property.name;
  return callee?.type === 'Identifier' ? callee.name : undefined;
};

/** The view name in a `defineCustomView` argument: a literal `name`, a spread or a constant object. */
function specName(node: any, objects: Map<string, any>, depth = 0): string | undefined {
  if (!node || depth > 4) return undefined;
  if (node.type === 'Identifier') return specName(objects.get(node.name), objects, depth + 1);
  if (node.type !== 'ObjectExpression') return undefined;
  let name: string | undefined;
  for (const property of node.properties) {
    if (property.type === 'SpreadElement') name = specName(property.argument, objects, depth + 1) ?? name;
    else if (!property.computed && (property.key.name ?? property.key.value) === 'name')
      name = typeof property.value.value === 'string' ? property.value.value : undefined;
  }
  return name;
}

export interface BundleChunk {
  /** File name in the bundle: other chunks `require` it by a relative path. */
  file: string;
  code: string;
  program: any;
  /** The source file of an offset. */
  sourceOf: (offset: number) => string;
}

interface ChunkIndex {
  definitions: { binding: string; init: any }[];
  objects: Map<string, any>;
  scopes: { name: string; start: number; end: number }[];
  exports: { local: string; name: string; start: number; end: number }[];
  /** Local names of required chunks, by chunk file. */
  imports: Map<string, string[]>;
  /** `x.name` reads, by the offset of `x`. */
  members: Map<number, string>;
}

const resolveChunk = (from: string, path: string): string => {
  const parts = from.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
};

/** `Object.defineProperty(exports, "name", { get: function () { return local; } })` */
function exportedGetter(n: any): { local: string; name: string } | null {
  if (n.type !== 'CallExpression' || calleeName(n.callee) !== 'defineProperty') return null;
  const [target, name, descriptor] = n.arguments;
  if (target?.name !== 'exports' || descriptor?.type !== 'ObjectExpression') return null;
  const get = descriptor.properties.find((p: any) => p.key?.name === 'get')?.value;
  const local = get?.body?.type === 'BlockStatement' ? get.body.body[0]?.argument : get?.body;
  return local?.type === 'Identifier' && typeof name?.value === 'string'
    ? { local: local.name, name: name.value }
    : null;
}

function indexChunk({ file, program }: BundleChunk): ChunkIndex {
  const index: ChunkIndex = {
    definitions: [],
    objects: new Map(),
    scopes: [],
    exports: [],
    imports: new Map(),
    members: new Map(),
  };
  walkAst(program, (n) => {
    if (n.type === 'FunctionDeclaration' && n.id) index.scopes.push({ name: n.id.name, start: n.start, end: n.end });
    if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier')
      index.members.set(n.object.start, n.property.name);
    const getter = exportedGetter(n);
    if (getter) index.exports.push({ ...getter, start: n.start, end: n.end });
    const assigned = n.type === 'AssignmentExpression' ? n.left : n.type === 'VariableDeclarator' ? n.id : null;
    const init = n.type === 'AssignmentExpression' ? n.right : n.init;
    if (!assigned || !init) return;
    if (assigned.type === 'MemberExpression' && assigned.object.name === 'exports' && init.type === 'Identifier')
      index.exports.push({ local: init.name, name: assigned.property.name, start: n.start, end: n.end });
    if (assigned.type !== 'Identifier') return;
    const { name } = assigned;
    if (init.type === 'ObjectExpression') return void index.objects.set(name, init);
    index.scopes.push({ name, start: n.start, end: n.end });
    if (init.type !== 'CallExpression') return;
    const path = init.callee.name === 'require' && init.arguments[0]?.value;
    if (typeof path === 'string') {
      const required = resolveChunk(file, path);
      index.imports.set(required, [...(index.imports.get(required) ?? []), name]);
    } else if (/^defineCustomView(?:\$\d+)?$/.test(calleeName(init.callee) ?? '')) {
      index.definitions.push({ binding: name, init });
    }
  });
  return index;
}

export interface CustomViewUse<Chunk extends BundleChunk = BundleChunk> {
  view: string;
  chunk: Chunk;
  start: number;
}

/**
 * Live uses of the `defineCustomView` views with these names: each use outside the source file that defines the
 * view, or the definition when every use is in that file.
 */
export function customViewUses<Chunk extends BundleChunk>(
  chunks: readonly Chunk[],
  names: ReadonlySet<string>,
): CustomViewUse<Chunk>[] {
  const indexes = new Map<Chunk, ChunkIndex>();
  const indexOf = (chunk: Chunk) => {
    if (!indexes.has(chunk)) indexes.set(chunk, indexChunk(chunk));
    return indexes.get(chunk)!;
  };
  const found: CustomViewUse<Chunk>[] = [];
  for (const home of chunks) {
    if (!names.size || !home.code.includes('defineCustomView')) continue;
    for (const { binding, init } of indexOf(home).definitions) {
      const view = specName(init.arguments[0], indexOf(home).objects);
      if (!view || !names.has(view)) continue;
      const source = home.sourceOf(init.start);
      const uses: { chunk: Chunk; start: number }[] = [];
      let used = false;
      // From the view through the components of its own file (`WebView` renders `Browser`) to the app.
      const queue: { chunk: Chunk; name: string; member?: string }[] = [{ chunk: home, name: binding }];
      const seen = new Set<string>();
      for (const step of queue) {
        const key = `${step.chunk.file}:${step.name}:${step.member ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const { chunk } = step;
        const index = indexOf(chunk);
        for (const { start } of liveReferences(chunk.program, new Set([step.name]))) {
          if (step.member !== undefined && index.members.get(start) !== step.member) continue;
          const exported = index.exports.find((e) => e.start <= start && start < e.end);
          if (exported) {
            for (const other of chunks)
              for (const name of (other !== chunk && indexOf(other).imports.get(chunk.file)) || [])
                queue.push({ chunk: other, name, member: exported.name });
            continue;
          }
          if (chunk.sourceOf(start) !== source) {
            uses.push({ chunk, start });
            continue;
          }
          const owner = index.scopes
            .filter((s) => s.start <= start && start < s.end)
            .sort((a, b) => a.end - a.start - (b.end - b.start))[0];
          if (owner) queue.push({ chunk, name: owner.name });
          else used = true;
        }
      }
      if (!used && !uses.length) continue;
      for (const use of uses.length ? uses : [{ chunk: home, start: init.start }]) found.push({ view, ...use });
    }
  }
  return found;
}

/** Live uses of built-in views that `target` has no implementation of. `own` holds the names the app implements itself. */
export function builtinViewIssues<Chunk extends BundleChunk>(
  chunks: readonly Chunk[],
  target: string,
  own: ReadonlySet<string> = new Set(),
): BuiltinViewIssue<Chunk>[] {
  const missing = Object.keys(BUILTIN_VIEW_SUPPORT).filter(
    (name) => !BUILTIN_VIEW_SUPPORT[name]!.targets.includes(target) && !own.has(name),
  );
  return customViewUses(chunks, new Set(missing)).map(({ view, ...use }) => {
    const { id, why, instead } = BUILTIN_VIEW_SUPPORT[view]!;
    return {
      ...use,
      id,
      subject: view,
      message: `${view} is not available on ${target}: ${why}. Instead: ${instead} (${id}).`,
    };
  });
}
