// Classify actual call sites after target branches have been tree-shaken. The renderer bundles
// imports into local declarations; use their original source to distinguish them from shadows.
import { posix } from 'node:path';
import { deadBranches, freeReferences, VISITOR_KEYS } from '@bake-native/compiler';
import { guardedNames } from './guarded-invoke.ts';

const children = (node: any): any[] => {
  if (!node || typeof node.type !== 'string') return [];
  const out: any[] = [];
  const keys = VISITOR_KEYS[node.type];
  if (keys !== undefined) {
    for (let i = 0; i < keys.length; i++) {
      const v = node[keys[i]];
      if (!v) continue;
      if (Array.isArray(v)) {
        for (let j = 0; j < v.length; j++) if (v[j]?.type) out.push(v[j]);
      } else if (v.type) {
        out.push(v);
      }
    }
    return out;
  }
  for (const k in node) {
    if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
    const v = node[k];
    if (!v) continue;
    if (Array.isArray(v)) {
      for (let j = 0; j < v.length; j++) if (v[j]?.type) out.push(v[j]);
    } else if (v.type) {
      out.push(v);
    }
  }
  return out;
};
const literal = (n: any): string | undefined =>
  n?.type === 'TemplateLiteral' && n.expressions.length === 0
    ? n.quasis[0].value.cooked
    : typeof n?.value === 'string'
      ? n.value
      : undefined;
const keyOf = (n: any): string | undefined => (n.computed ? literal(n.property) : n.property?.name);
const propKey = (n: any): string | undefined => (n.computed ? literal(n.key) : n.key?.name ?? literal(n.key));
const exits = (n: any): boolean =>
  n?.type === 'ReturnStatement' ||
  n?.type === 'ThrowStatement' ||
  (n?.type === 'BlockStatement' && exits(n.body.at(-1)));
/** `Linking`, `Share` and `Keyboard` of core: JavaScript objects over the native modules of the same names. */
const OBJECT = 'object:';
const isSpecModuleTag = (tag: string | undefined): boolean =>
  Boolean(tag && (tag.startsWith('module:') || tag.startsWith('enforced-module:')));

export interface SpecCandidate {
  id: any;
  kind: 'native' | 'registry' | 'namespace-registry' | 'require-registry';
  object: string;
  prop?: string;
  module: string;
}

export type NativeApiBindings = Map<any, string> & {
  specCandidates?: SpecCandidate[];
  namespaces?: Map<any, Map<string, string>>;
  requireExports?: Map<string, Map<string, string>>;
};

// Unwraps `NativeModuleRegistry.getEnforcing('<Name>'[, opts])`, `chunk.NativeModuleRegistry.getEnforcing('<Name>'[, opts])`,
// `require('./chunk').NativeModuleRegistry.getEnforcing('<Name>'[, opts])`, or legacy `native.<Name>` / `(() => native.<Name>)()`.
function specModuleAccess(init: any): Omit<SpecCandidate, 'id'> | null {
  let expr = init;
  if (expr?.type === 'CallExpression' && (expr.arguments.length === 1 || expr.arguments.length === 2)) {
    const callee = expr.callee;
    if (callee?.type === 'MemberExpression' && keyOf(callee) === 'getEnforcing') {
      const module = literal(expr.arguments[0]);
      if (!module || !/^[A-Z][\w$]*$/.test(module)) return null;
      if (callee.object?.type === 'Identifier') {
        return { kind: 'registry', object: callee.object.name, module };
      }
      if (callee.object?.type === 'MemberExpression') {
        const prop = keyOf(callee.object);
        if (prop) {
          if (callee.object.object?.type === 'Identifier') {
            return { kind: 'namespace-registry', object: callee.object.object.name, prop, module };
          }
          const req = cjsRequireSource(callee.object.object);
          if (req) {
            return { kind: 'require-registry', object: req, prop, module };
          }
        }
      }
    }
    return null;
  }
  if (expr?.type === 'CallExpression' && expr.arguments.length === 0) {
    let callee = expr.callee;
    while (callee?.type === 'ParenthesizedExpression') callee = callee.expression;
    if (callee?.type === 'ArrowFunctionExpression' || callee?.type === 'FunctionExpression') {
      if (callee.body?.type === 'BlockStatement') {
        expr =
          callee.body.body.length === 1 && callee.body.body[0].type === 'ReturnStatement'
            ? callee.body.body[0].argument
            : null;
      } else {
        expr = callee.body;
      }
    } else {
      return null;
    }
  }
  if (expr?.type === 'MemberExpression' && expr.object?.type === 'Identifier') {
    const module = keyOf(expr);
    if (module && /^[A-Z][\w$]*$/.test(module)) return { kind: 'native', object: expr.object.name, module };
  }
  return null;
}

function topLevelStatements(program: any): any[] {
  if (program?.body?.length === 1 && program.body[0].type === 'ExpressionStatement') {
    let expr = program.body[0].expression;
    while (expr?.type === 'ParenthesizedExpression') expr = expr.expression;
    if (expr?.type === 'FunctionExpression' && expr.body?.type === 'BlockStatement') {
      return expr.body.body;
    }
  }
  return program?.body ?? [];
}

function returnExprOf(fn: any): any {
  if (!fn || (fn.type !== 'FunctionExpression' && fn.type !== 'ArrowFunctionExpression')) return null;
  if (fn.body?.type !== 'BlockStatement') return fn.body;
  const stmts = fn.body.body;
  if (stmts.length === 1 && stmts[0].type === 'ReturnStatement') return stmts[0].argument;
  return null;
}

function isExportsObject(n: any): boolean {
  return (
    (n?.type === 'Identifier' && n.name === 'exports') ||
    (n?.type === 'MemberExpression' &&
      n.object?.type === 'Identifier' &&
      n.object.name === 'module' &&
      keyOf(n) === 'exports')
  );
}

function isDefineExportsProperty(n: any): { exported: string; expr: any } | null {
  if (n?.type !== 'CallExpression') return null;
  const callee = n.callee;
  if (
    callee?.type !== 'MemberExpression' ||
    callee.object?.type !== 'Identifier' ||
    callee.object.name !== 'Object' ||
    keyOf(callee) !== 'defineProperty'
  ) {
    return null;
  }
  if (n.arguments.length < 3 || !isExportsObject(n.arguments[0])) return null;
  const exported = literal(n.arguments[1]);
  const desc = n.arguments[2];
  if (!exported || desc?.type !== 'ObjectExpression') return null;
  for (const prop of desc.properties ?? []) {
    if (prop.type !== 'Property') continue;
    const name = propKey(prop);
    if (name === 'get') {
      const expr = returnExprOf(prop.value);
      if (expr) return { exported, expr };
    }
    if (name === 'value') return { exported, expr: prop.value };
  }
  return null;
}

function cjsRequireSource(n: any): string | undefined {
  if (n?.type !== 'CallExpression') return undefined;
  if (n.callee?.type !== 'Identifier' || n.callee.name !== 'require') return undefined;
  return literal(n.arguments[0]);
}

function isCjsTrackedExportStatement(n: any, resolveTag: (node: any) => string | undefined): boolean {
  if (n?.type === 'AssignmentExpression' && n.operator === '=') {
    if (n.left?.type === 'MemberExpression' && isExportsObject(n.left.object) && resolveTag(n.right)) {
      return true;
    }
  }
  const def = isDefineExportsProperty(n);
  if (def && resolveTag(def.expr)) {
    return true;
  }
  return false;
}

export function nativeApiBindings(
  program: any,
  where: (offset: number) => any,
  apiDeclaration: (at: any) => string | undefined,
  isRegistryChunk?: (path: string) => boolean,
): NativeApiBindings {
  const bindings: NativeApiBindings = new Map();
  const specCandidates: SpecCandidate[] = [];
  function declarations(n: any) {
    if (
      (n.type === 'FunctionDeclaration' ||
        (n.type === 'VariableDeclarator' &&
          (n.init?.type === 'NewExpression' || n.init?.type === 'ObjectExpression'))) &&
      n.id
    ) {
      const at = where(n.id.start);
      const name = apiDeclaration(at);
      if (name) bindings.set(n.id, name);
      else if (
        at.file.endsWith('/octane/dist/universal-core.js') &&
        n.params?.[11]?.name === 'memoDeps' &&
        /^universalFor(?:\$\d+)?$/.test(n.id.name)
      )
        bindings.set(n.id, 'universalFor');
    } else if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier' && n.init) {
      const source = cjsRequireSource(n.init);
      if (source && isRegistryChunk?.(source)) bindings.set(n.id, 'registryChunk');
      const access = specModuleAccess(n.init);
      if (access && where(n.id.start).file.endsWith('.native.ts')) {
        specCandidates.push({ id: n.id, ...access });
      }
    }
    for (const child of children(n)) declarations(child);
  }
  declarations(program);
  const local = new Map<string, string>([...bindings].map(([id, name]) => [id.name, name]));
  const pending: SpecCandidate[] = [];
  for (const c of specCandidates) {
    const resolved = resolveSpecCandidate(c, local, undefined, undefined, isRegistryChunk);
    if (resolved) bindings.set(c.id, resolved);
    else pending.push(c);
  }
  if (pending.length) bindings.specCandidates = pending;
  return bindings;
}

function resolveSpecCandidate(
  c: SpecCandidate,
  local: Map<string, string>,
  nsByName: Map<string, Map<string, string>> | undefined,
  requireExports: Map<string, Map<string, string>> | undefined,
  isRegistryChunk?: (path: string) => boolean,
): string | undefined {
  if (c.kind === 'native') {
    if (local.get(c.object) === 'native' || c.object === 'native') return `module:${c.module}`;
    return undefined;
  }
  if (c.kind === 'registry') {
    if (local.get(c.object) === 'NativeModuleRegistry') return `enforced-module:${c.module}`;
    return undefined;
  }
  if (c.kind === 'require-registry') {
    if (c.prop && requireExports?.get(c.object)?.get(c.prop) === 'NativeModuleRegistry') {
      return `enforced-module:${c.module}`;
    }
    if (c.prop === 'NativeModuleRegistry' && isRegistryChunk?.(c.object)) {
      return `enforced-module:${c.module}`;
    }
    return undefined;
  }
  const nsTag = c.prop ? nsByName?.get(c.object)?.get(c.prop) : undefined;
  if (nsTag === 'NativeModuleRegistry') return `enforced-module:${c.module}`;
  if (local.get(c.object) === 'registryChunk' && c.prop === 'NativeModuleRegistry') {
    return `enforced-module:${c.module}`;
  }
  return undefined;
}

// Chunks (web ESM and native CJS) share minified bindings. Follow emitted imports, requires,
// and re-exports before checking each chunk, including multi-hop re-exports in preserveModules.
export function linkNativeImports(chunks: { file: string; program: any; bindings: NativeApiBindings }[]) {
  const exportsMap = new Map<string, { key?: string; local?: Map<string, string>; name?: string }>();
  const exportsByChunk = new Map<string, Set<string>>();
  const imports: {
    chunk: { file: string; program: any; bindings: NativeApiBindings };
    local: Map<string, string>;
    id: any;
    key: string;
  }[] = [];
  const cjsNamespaces: {
    chunk: { file: string; program: any; bindings: NativeApiBindings };
    id: any;
    source: string;
  }[] = [];
  const cjsInlineRequires: {
    chunk: { file: string; program: any; bindings: NativeApiBindings };
    raw: string;
    source: string;
  }[] = [];
  const starReexports: { from: string; to: string }[] = [];
  const locals = new Map<any, Map<string, string>>();
  const nsByChunkName = new Map<any, Map<string, Map<string, string>>>();

  const recordExport = (file: string, exported: string, target: { key?: string; local?: Map<string, string>; name?: string }) => {
    const k = `${file}#${exported}`;
    if (!exportsMap.has(k)) exportsMap.set(k, target);
    let set = exportsByChunk.get(file);
    if (!set) exportsByChunk.set(file, (set = new Set()));
    set.add(exported);
  };

  for (const chunk of chunks) {
    const file = posix.normalize(chunk.file);
    const local = new Map<string, string>([...chunk.bindings].map(([id, name]) => [id.name, name]));
    locals.set(chunk, local);
    const reqSourceByVar = new Map<string, string>();
    const stmts = topLevelStatements(chunk.program);

    const resolveRel = (raw: string) => posix.normalize(posix.join(posix.dirname(file), raw));
    const seenInlineReqs = new Set<string>();
    const collectInlineRequires = (n: any) => {
      if (!n || typeof n !== 'object') return;
      const req = cjsRequireSource(n);
      if (req && !seenInlineReqs.has(req)) {
        seenInlineReqs.add(req);
        cjsInlineRequires.push({ chunk, raw: req, source: resolveRel(req) });
      }
      for (const child of children(n)) collectInlineRequires(child);
    };
    collectInlineRequires(chunk.program);

    for (const stmt of stmts) {
      const source = stmt.source && resolveRel(stmt.source.value);
      for (const spec of stmt.specifiers ?? []) {
        if (spec.type === 'ImportSpecifier')
          imports.push({ chunk, local, id: spec.local, key: `${source}#${spec.imported.name}` });
        if (spec.type === 'ExportSpecifier')
          recordExport(
            file,
            spec.exported.name,
            source ? { key: `${source}#${spec.local.name}` } : { local, name: spec.local.name },
          );
      }
      if (stmt.type === 'ExportAllDeclaration' && source) {
        starReexports.push({ from: file, to: source });
      }
      if (stmt.type === 'VariableDeclaration') {
        for (const decl of stmt.declarations ?? []) {
          const req = cjsRequireSource(decl.init);
          if (!req) continue;
          const reqFile = resolveRel(req);
          if (decl.id?.type === 'Identifier') {
            reqSourceByVar.set(decl.id.name, reqFile);
            cjsNamespaces.push({ chunk, id: decl.id, source: reqFile });
          } else if (decl.id?.type === 'ObjectPattern') {
            for (const prop of decl.id.properties ?? []) {
              if (prop.type !== 'Property' || prop.value?.type !== 'Identifier') continue;
              const imported = propKey(prop);
              if (imported) imports.push({ chunk, local, id: prop.value, key: `${reqFile}#${imported}` });
            }
          }
        }
      }
    }

    const recordExportExpr = (exported: string, expr: any) => {
      if (expr?.type === 'Identifier') {
        recordExport(file, exported, { local, name: expr.name });
      } else if (expr?.type === 'MemberExpression' && expr.object?.type === 'Identifier') {
        const dep = reqSourceByVar.get(expr.object.name);
        const prop = keyOf(expr);
        if (dep && prop) recordExport(file, exported, { key: `${dep}#${prop}` });
      }
    };

    for (const stmt of stmts) {
      if (stmt.type === 'ExpressionStatement') {
        const expr = stmt.expression;
        if (expr?.type === 'AssignmentExpression' && expr.operator === '=' && expr.left?.type === 'MemberExpression') {
          if (isExportsObject(expr.left.object)) {
            const exported = keyOf(expr.left);
            if (exported) recordExportExpr(exported, expr.right);
          }
        }
        const def = isDefineExportsProperty(expr);
        if (def) recordExportExpr(def.exported, def.expr);
        // Star re-export patterns emitted by CJS bundlers:
        // 1) `Object.keys(dep).forEach(...)` / `Object.getOwnPropertyNames(dep).forEach(...)` touching exports
        // 2) direct-arg helpers like `Object.assign(exports, dep)` / `__reExport(exports, dep)`
        if (expr?.type === 'CallExpression' && reqSourceByVar.size && !def) {
          const touchesExports = (n: any): boolean => {
            if (!n || typeof n !== 'object') return false;
            if (isExportsObject(n)) return true;
            return children(n).some(touchesExports);
          };
          const callee = expr.callee;
          if (
            callee?.type === 'MemberExpression' &&
            keyOf(callee) === 'forEach' &&
            callee.object?.type === 'CallExpression' &&
            callee.object.callee?.type === 'MemberExpression' &&
            callee.object.callee.object?.type === 'Identifier' &&
            callee.object.callee.object.name === 'Object' &&
            (keyOf(callee.object.callee) === 'keys' || keyOf(callee.object.callee) === 'getOwnPropertyNames') &&
            callee.object.arguments?.[0]?.type === 'Identifier' &&
            reqSourceByVar.has(callee.object.arguments[0].name) &&
            touchesExports(expr)
          ) {
            starReexports.push({ from: file, to: reqSourceByVar.get(callee.object.arguments[0].name)! });
          } else if (
            expr.arguments.length === 2 &&
            ((isExportsObject(expr.arguments[0]) &&
              expr.arguments[1]?.type === 'Identifier' &&
              reqSourceByVar.has(expr.arguments[1].name)) ||
              (isExportsObject(expr.arguments[1]) &&
                expr.arguments[0]?.type === 'Identifier' &&
                reqSourceByVar.has(expr.arguments[0].name)))
          ) {
            const depVar =
              expr.arguments[1]?.type === 'Identifier' && reqSourceByVar.has(expr.arguments[1].name)
                ? expr.arguments[1].name
                : expr.arguments[0].name;
            starReexports.push({ from: file, to: reqSourceByVar.get(depVar)! });
          }
        }
      } else if (stmt.type === 'ForInStatement' && stmt.right?.type === 'Identifier') {
        const dep = reqSourceByVar.get(stmt.right.name);
        const touchesExports = (n: any): boolean => {
          if (!n || typeof n !== 'object') return false;
          if (isExportsObject(n)) return true;
          return children(n).some(touchesExports);
        };
        if (dep && touchesExports(stmt.body)) starReexports.push({ from: file, to: dep });
      }
    }
  }

  const resolveKey = (key: string): string | undefined => {
    const seen = new Set<string>();
    let source = exportsMap.get(key);
    while (source?.key && !seen.has(source.key)) {
      seen.add(source.key);
      source = exportsMap.get(source.key);
    }
    return source?.local && source.name ? source.local.get(source.name) : undefined;
  };

  while (true) {
    let changed = false;

    for (const { from, to } of starReexports) {
      const targetExports = exportsByChunk.get(to);
      if (!targetExports) continue;
      for (const prop of targetExports) {
        if (!exportsMap.has(`${from}#${prop}`)) {
          recordExport(from, prop, { key: `${to}#${prop}` });
          changed = true;
        }
      }
    }

    for (let i = imports.length - 1; i >= 0; i--) {
      const item = imports[i];
      const name = resolveKey(item.key);
      if (!name) continue;
      item.chunk.bindings.set(item.id, name);
      item.local.set(item.id.name, name);
      imports.splice(i, 1);
      changed = true;
    }

    for (const ns of cjsNamespaces) {
      const targetExports = exportsByChunk.get(ns.source);
      if (!targetExports) continue;
      for (const prop of targetExports) {
        const tag = resolveKey(`${ns.source}#${prop}`);
        if (!tag) continue;
        ns.chunk.bindings.namespaces ??= new Map();
        let props = ns.chunk.bindings.namespaces.get(ns.id);
        if (!props) ns.chunk.bindings.namespaces.set(ns.id, (props = new Map()));
        if (props.get(prop) !== tag) {
          props.set(prop, tag);
          let byName = nsByChunkName.get(ns.chunk);
          if (!byName) nsByChunkName.set(ns.chunk, (byName = new Map()));
          byName.set(ns.id.name, props);
          changed = true;
        }
      }
    }

    for (const req of cjsInlineRequires) {
      const targetExports = exportsByChunk.get(req.source);
      if (!targetExports) continue;
      for (const prop of targetExports) {
        const tag = resolveKey(`${req.source}#${prop}`);
        if (!tag) continue;
        req.chunk.bindings.requireExports ??= new Map();
        let props = req.chunk.bindings.requireExports.get(req.raw);
        if (!props) req.chunk.bindings.requireExports.set(req.raw, (props = new Map()));
        if (props.get(prop) !== tag) {
          props.set(prop, tag);
          changed = true;
        }
      }
    }

    for (const chunk of chunks) {
      const pending = chunk.bindings.specCandidates;
      if (!pending?.length) continue;
      const local = locals.get(chunk)!;
      const nsByName = nsByChunkName.get(chunk);
      for (let i = pending.length - 1; i >= 0; i--) {
        const c = pending[i];
        const tag = resolveSpecCandidate(c, local, nsByName, chunk.bindings.requireExports);
        if (!tag) continue;
        chunk.bindings.set(c.id, tag);
        local.set(c.id.name, tag);
        pending.splice(i, 1);
        changed = true;
      }
    }

    if (!changed) break;
  }
}

/** The members that `object` is read for, null for one that the code does not name. */
function membersRead(object: any, parent: any): (string | null)[] {
  if (parent?.type === 'MemberExpression' && parent.object === object) return [keyOf(parent) ?? null];
  if (parent?.type !== 'VariableDeclarator' || parent.id.type !== 'ObjectPattern') return [null];
  return parent.id.properties.map((p: any) => (p.type === 'Property' && propKey(p)) || null);
}

/** The calls of native modules, without those that go through an object of core (`callsOf`). */
export function nativeBundleUses(...args: Parameters<typeof callsOf>) {
  return callsOf(...args).filter((use) => !use.object);
}

/**
 * Every call of a native module. `object`: it goes through core's own `Linking`, `Share` or `Keyboard`, and `member` is
 * a method of that object. `guarded`: `hasNative('<module>.<member>')` holds there.
 */
export function callsOf(
  program: any,
  where: (offset: number) => any,
  apiDeclaration: (at: any) => string | undefined,
  moduleNames: Iterable<string>,
  bindings: NativeApiBindings = nativeApiBindings(program, where, apiDeclaration),
) {
  const api = new Map<string, string>([...bindings].map(([id, name]) => [id.name, name]));
  const nsApi = new Map<string, Map<string, string>>(
    [...(bindings.namespaces ?? [])].map(([id, props]) => [id.name, props]),
  );
  if (!api.has('native') && !nsApi.has('native')) api.set('native', 'native');
  const registryUsed =
    [...api.values()].some((v) => v === 'NativeModuleRegistry' || v === 'registryChunk') ||
    [...nsApi.values()].some((props) => [...props.values()].includes('NativeModuleRegistry')) ||
    [...(bindings.requireExports?.values() ?? [])].some((props) => [...props.values()].includes('NativeModuleRegistry'));
  const scopes = new WeakMap();
  const ignoreDecls = new Set<any>([...bindings.keys(), ...(bindings.namespaces?.keys() ?? [])]);
  const free: any[] = freeReferences(program, ignoreDecls, scopes);
  const refs = new Map<any, string | undefined>(
    free.filter((r) => !r.member && api.has(r.name)).map((r) => [r.node, api.get(r.name)]),
  );
  const nsRefs = new Map<any, Map<string, string>>(
    free.filter((r) => !r.member && nsApi.has(r.name)).map((r) => [r.node, nsApi.get(r.name)!]),
  );
  const globals = new Set<any>(
    free
      .filter((r) => r.member && r.name === 'native' && apiDeclaration(where(r.node.start)) === undefined)
      .map((r) => r.node),
  );
  const resolveTag = (n: any): string | undefined => {
    const direct = refs.get(n);
    if (direct) return direct;
    if (n?.type === 'MemberExpression') {
      const prop = keyOf(n);
      if (prop) {
        if (n.object?.type === 'Identifier') {
          const ns = nsRefs.get(n.object);
          if (ns) return ns.get(prop);
        }
        const req = cjsRequireSource(n.object);
        if (req) return bindings.requireExports?.get(req)?.get(prop);
      }
    }
    return undefined;
  };
  const isNative = (n: any): boolean =>
    resolveTag(n) === 'native' || (n?.type === 'MemberExpression' && globals.has(n.property));
  if (!refs.size && !nsRefs.size && !bindings.requireExports?.size && !globals.size) return [];
  const isRegistry = (n: any) =>
    resolveTag(n) === 'NativeModuleRegistry' ||
    (n?.type === 'MemberExpression' && refs.get(n.object) === 'registryChunk' && keyOf(n) === 'NativeModuleRegistry');
  // A handle may be referenced in a function declared before its initializer. Resolve
  // it by lexical scope so two handlers can use the same local name for different modules.
  function registryCall(n: any) {
    const callee = n?.type === 'CallExpression' && n.callee;
    if (callee?.type !== 'MemberExpression' || !isRegistry(callee.object)) return;
    const key = keyOf(callee);
    if (key === 'get' || key === 'getEnforcing') return key;
  }
  const dead = deadBranches(program);
  const handles = new Map<Set<string>, Map<string, any>>();
  const names = guardedNames(program, (id) => scopes.get(id));
  function findHandles(n: any) {
    if (dead.has(n)) return;
    if (
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      !bindings.has(n.id) &&
      registryCall(n.init) &&
      literal(n.init.arguments[0])
    ) {
      const scope = scopes.get(n.id);
      if (scope) {
        if (!handles.has(scope)) handles.set(scope, new Map());
        handles.get(scope)!.set(n.id.name, n.init);
      }
    }
    for (const child of children(n)) findHandles(child);
  }
  if (registryUsed) findHandles(program);
  const usedHandles = new Set<any>();
  const uses: any[] = [];
  const guard = (n: any): string | undefined => {
    if (n?.type === 'CallExpression' && resolveTag(n.callee) === 'hasNative')
      return literal(n.arguments[0])?.split('.')[0];
    if (n?.type === 'BinaryExpression' && n.operator === 'in' && isNative(n.right)) return literal(n.left);
  };
  // Only conditions whose truth establishes module presence. Negated early exits are common
  // in event handlers. A check in an unrelated expression or function proves nothing here.
  function facts(n: any, truth: boolean, known: Set<string>): Set<string> {
    if (n.type === 'UnaryExpression' && n.operator === '!') return facts(n.argument, !truth, known);
    if (n.type === 'LogicalExpression' && n.operator === (truth ? '&&' : '||'))
      return facts(n.right, truth, facts(n.left, truth, known));
    if (!truth) return known;
    const path =
      n.type === 'CallExpression' && resolveTag(n.callee) === 'hasNative' ? literal(n.arguments[0]) : undefined;
    if (path?.includes('.')) known = new Set([...known, path]);
    const name =
      guard(n) ??
      (n.type === 'CallExpression' && resolveTag(n.callee) === 'hasNative' ? names.checked(n.arguments[0]) : undefined);
    return name ? new Set([...known, name]) : known;
  }
  // What holds at the node that `visit` is at.
  let holds = new Set<string>();
  function record(
    n: any,
    module: string | null,
    member: string | null | undefined,
    optional: boolean,
    probe = false,
    /** `open`: the code does not name the module, so this is one of all that it can be (`dynamic`). */
    extra?: { viaSpec?: boolean; noop?: boolean; open?: boolean; object?: boolean; guarded?: boolean; unused?: boolean },
  ) {
    if (module === null || /^[A-Z][\w$]*$/.test(module))
      uses.push({
        ...where(n.start),
        module,
        member,
        optional,
        probe,
        ...(holds.has(`${module}.${member}`) && { guarded: true }),
        ...extra,
      });
  }
  const hasNoopOption = (call: any): boolean => {
    const opts = call?.arguments?.[1];
    if (opts?.type !== 'ObjectExpression') return false;
    return (opts.properties ?? []).some(
      (p: any) => p.type === 'Property' && propKey(p) === 'unsupported' && literal(p.value) === 'noop',
    );
  };
  function dynamic(n: any, known: Set<string>, optional = false, guarded = false) {
    record(n, null, null, optional, false, guarded ? { guarded } : undefined);
    for (const candidate of moduleNames)
      record(n, candidate, null, optional || known.has(candidate), false, { open: true });
  }
  function visit(n: any, known: Set<string>, parent?: any, grandparent?: any) {
    if (!n || dead.has(n)) return;
    holds = known;
    // Count invoke at the caller. Its implementation indexes native dynamically.
    if (n.type === 'FunctionDeclaration' && bindings.get(n.id) === 'invoke') return;
    // Skip the spec module's own `const Clipboard = NativeModuleRegistry.getEnforcing('Clipboard')`
    // initializer and CJS `exports.Clipboard = Clipboard` boilerplate; usages are recorded where
    // the imported module binding is actually referenced.
    if (n.type === 'VariableDeclarator' && isSpecModuleTag(bindings.get(n.id))) return;
    if (isCjsTrackedExportStatement(n, resolveTag)) return;
    const checked = guard(n);
    if (checked) record(n, checked, null, true, true);
    if (n.type === 'BlockStatement' || n.type === 'Program') {
      for (const stmt of n.body) {
        visit(stmt, known, n);
        if (stmt.type === 'IfStatement') {
          if (exits(stmt.consequent)) known = facts(stmt.test, false, known);
          if (exits(stmt.alternate)) known = facts(stmt.test, true, known);
        }
      }
      return;
    }
    if (n.type === 'IfStatement' || n.type === 'ConditionalExpression') {
      visit(n.test, known, n);
      visit(n.consequent, facts(n.test, true, known), n);
      visit(n.alternate, facts(n.test, false, known), n);
      return;
    }
    if (n.type === 'LogicalExpression' && (n.operator === '&&' || n.operator === '||')) {
      visit(n.left, known, n);
      visit(n.right, facts(n.left, n.operator === '&&', known), n);
      return;
    }
    // Octane compares bare values in universalFor's memoDeps array by identity.
    const memoCapture =
      parent?.type === 'ArrayExpression' &&
      grandparent?.type === 'CallExpression' &&
      grandparent.arguments[11] === parent &&
      refs.get(grandparent.callee) === 'universalFor';
    const ref = resolveTag(n);
    const handle = n.type === 'Identifier' && parent?.id !== n && handles.get(scopes.get(n))?.get(n.name);
    const lookup = handle || (n.type === 'CallExpression' && registryCall(n) && n);
    if (lookup && !memoCapture) {
      const name = literal(lookup.arguments[0]);
      const optional = registryCall(lookup) === 'get';
      if (!name) {
        dynamic(n, known, optional);
      } else if (handle || parent?.type !== 'VariableDeclarator' || parent.id.type !== 'Identifier') {
        usedHandles.add(lookup);
        const member = parent?.type === 'MemberExpression' && parent.object === n ? keyOf(parent) : null;
        record(n, name, member, optional, false, hasNoopOption(lookup) ? { noop: true } : undefined);
      }
    } else if (registryUsed && isRegistry(n) && !registryCall(grandparent) && !memoCapture) {
      dynamic(n, known);
      if (n.type === 'MemberExpression') return;
    } else if (isSpecModuleTag(ref) && !memoCapture) {
      const enforced = ref!.startsWith('enforced-module:');
      const name = ref!.slice(enforced ? 'enforced-module:'.length : 'module:'.length);
      const member = parent?.type === 'MemberExpression' && parent.object === n ? keyOf(parent) : null;
      record(n, name, member, enforced ? false : known.has(name), false, enforced ? { viaSpec: true } : undefined);
      if (n.type === 'MemberExpression') return;
    } else if (ref?.startsWith(OBJECT) && !memoCapture) {
      if (parent?.type !== 'ExportSpecifier')
        for (const member of membersRead(n, parent)) record(n, ref.slice(OBJECT.length), member, false, false, { object: true });
      if (n.type === 'MemberExpression') return;
    } else if ((ref === 'invoke' || (isNative(n) && !guard(parent))) && !memoCapture) {
      const args = parent?.type === 'CallExpression' && parent.callee === n ? parent.arguments : undefined;
      const access = parent?.type === 'MemberExpression' && parent.object === n ? parent : null;
      const name = ref === 'invoke' ? literal(args?.[0]) : access && keyOf(access);
      if (name) {
        const member =
          ref === 'invoke'
            ? literal(args[1])
            : grandparent?.type === 'MemberExpression' && grandparent.object === access
              ? keyOf(grandparent)
              : null;
        record(n, name, member, known.has(name));
      } else {
        const called = ref === 'invoke' ? names.called(args) : undefined;
        const checked = called !== undefined && known.has(called);
        dynamic(n, known, checked, checked);
      }
      if (n.type === 'MemberExpression') return;
    }
    // A hoisted function can be called before the guard that precedes its declaration.
    if (n.type === 'FunctionDeclaration') known = new Set();
    for (const child of children(n)) visit(child, known, n, parent);
  }
  visit(program, new Set());
  for (const scope of handles.values()) {
    for (const call of scope.values()) {
      if (!usedHandles.has(call))
        record(
          call,
          literal(call.arguments[0])!,
          null,
          registryCall(call) === 'get',
          false,
          { unused: true, ...(hasNoopOption(call) && { noop: true }) },
        );
    }
  }
  return uses;
}
