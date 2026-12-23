// Dead template branch detection and live AST traversal.
import { VISITOR_KEYS, walkAst } from './ast-utils.ts';
import { alwaysExits, patternNames } from './scope.ts';

function constantEvaluator(resolve: (node: any) => any) {
  const evaluate = (n: any, depth = 0): any => {
    if (!n || depth > 8) return undefined;
    n = resolve(n);
    if (!n) return undefined;
    if (n.type === 'Literal') return n.value;
    if (n.type === 'UnaryExpression' && n.operator === '!') {
      const v = evaluate(n.argument, depth + 1);
      return v === undefined ? undefined : !v;
    }
    if (n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator)) {
      const a = evaluate(n.left, depth + 1),
        b = evaluate(n.right, depth + 1);
      if (a === undefined || b === undefined) return undefined;
      if (n.operator.length === 2 && typeof a !== typeof b) return undefined;
      return n.operator.startsWith('=') ? a === b : a !== b;
    }
    if (n.type === 'LogicalExpression') {
      const a = evaluate(n.left, depth + 1),
        b = evaluate(n.right, depth + 1);
      if (n.operator === '&&')
        return a === false || b === false ? false : a === undefined || b === undefined ? undefined : a && b;
      if (n.operator === '||')
        return a === true || b === true ? true : a === undefined || b === undefined ? undefined : a || b;
    }
    return undefined;
  };
  return evaluate;
}

// Evaluate the authored guards before lowering, using the same constants as template plans.
// Keep the original tree and offsets so findings point at the authored member.
export function markDeadBranches(program: any, dead: Set<any>, resolve: (node: any) => any): void {
  const evaluate = constantEvaluator(resolve);
  walkLive(
    program,
    (node, parent) => {
      if (node.type === 'LogicalExpression') {
        const left = evaluate(node.left);
        if ((left === false && node.operator === '&&') || (left === true && node.operator === '||'))
          dead.add(node.right);
      }
      if (node.type !== 'IfStatement' && node.type !== 'ConditionalExpression' && node.type !== 'JSXIfExpression')
        return;
      const value = evaluate(node.test);
      if (typeof value !== 'boolean') return;
      const unused = value ? node.alternate : node.consequent;
      if (unused) dead.add(unused);
      if (!alwaysExits(value ? node.consequent : node.alternate) || !Array.isArray(parent?.body)) return;
      // An early exit also prevents the rest of this block from running. Declarations
      // of functions are hoisted and can still be called before the exit.
      const index = parent.body.indexOf(node);
      if (index < 0) return;
      for (const next of parent.body.slice(index + 1)) if (next.type !== 'FunctionDeclaration') dead.add(next);
      if (parent.type === 'JSXCodeBlock') dead.add(parent.render);
    },
    dead,
  );
}

/** Octane's web output: a function per template branch or list item, each used by one call. */
const WEB_HELPER =
  /^__s?(?:if|then|else|case|default|try|pend|pending|catch|item|keyed|empty|activity|portal|children|fragment)(?:\$\d+)*$/;

const deadBranchCache = new WeakMap<object, Set<any>>();
const EMPTY_DEAD = new Set<any>();

/**
 * Template branches that are dead for this target. A JS branch on import.meta.env.BAKE_TARGET is
 * tree-shaken from the bundle, but a template `@if (WEB) { ... }` compiles to a call,
 * universalIf(cond, () => then, () => else), which stays: its dead function is skipped here when
 * cond is a build-time constant (a literal, or a const of one, or a comparison of those).
 * On the web it compiles to ifBlock(scope, slot, parent, cond, __then$1, __else$2, ...) with named
 * helper functions; a helper that only a dead one reaches is dead too.
 * Returns the set of dead function nodes.
 */
export function deadBranches(program: any): Set<any> {
  if (program && typeof program === 'object') {
    const cached = deadBranchCache.get(program);
    if (cached) return cached;
  }
  const consts = new Map<string, boolean | string>();
  const evaluate = constantEvaluator((n) =>
    n.type === 'Identifier' ? { type: 'Literal', value: consts.get(n.name) } : n,
  );
  const isFn = (n: any): boolean => n?.type === 'ArrowFunctionExpression' || n?.type === 'FunctionExpression';
  const calleeName = (callee: any): string | null => {
    while (callee && (callee.type === 'ParenthesizedExpression' || callee.type === 'SequenceExpression'))
      callee = callee.type === 'SequenceExpression' ? callee.expressions.at(-1) : callee.expression;
    if (callee?.type === 'Identifier') return callee.name;
    if (callee?.type === 'MemberExpression' && !callee.computed && callee.property?.type === 'Identifier')
      return callee.property.name;
    return null;
  };

  // Single AST pass collects `universalIf` calls, mutated names, and candidate const declarators.
  // Bundles with no such calls (e.g. all React apps) exit immediately without evaluating consts.
  const written = new Set<string>();
  const decls: { name: string; init: any; isConst: boolean }[] = [];
  const calls: any[] = [];
  const helpers = new Map<string, any>();
  const helperCalls: { call: any; names: (string | null)[] }[] = [];
  walkAst(program, (n, parent) => {
    if (n.type === 'CallExpression') {
      const name = calleeName(n.callee);
      if (name && /universalIf/i.test(name)) calls.push(n);
      const names = n.arguments.map((a: any) => (a.type === 'Identifier' && WEB_HELPER.test(a.name) ? a.name : null));
      if (names.some(Boolean)) helperCalls.push({ call: n, names });
    } else if (n.type === 'FunctionDeclaration') {
      if (n.id && WEB_HELPER.test(n.id.name)) helpers.set(n.id.name, n);
    } else if (n.type === 'AssignmentExpression') {
      for (const name of patternNames(n.left)) written.add(name);
    } else if (n.type === 'UpdateExpression' && n.argument.type === 'Identifier') {
      written.add(n.argument.name);
    } else if (
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      n.init &&
      parent?.type === 'VariableDeclaration'
    ) {
      decls.push({ name: n.id.name, init: n.init, isConst: parent.kind === 'const' });
    }
  });
  if (!calls.length && !helperCalls.length) {
    if (program && typeof program === 'object') deadBranchCache.set(program, EMPTY_DEAD);
    return EMPTY_DEAD;
  }
  for (const d of decls) {
    if (d.isConst || !written.has(d.name)) {
      const v = evaluate(d.init);
      if (typeof v === 'boolean' || typeof v === 'string') consts.set(d.name, v);
    }
  }
  const dead = new Set<any>();
  for (const n of calls) {
    const [cond, then, otherwise] = n.arguments;
    const v = evaluate(cond);
    if (typeof v !== 'boolean') continue;
    if (!v && isFn(then)) dead.add(then);
    if (v && isFn(otherwise)) dead.add(otherwise);
  }
  const kill = (name: string | null | undefined) => {
    const helper = name && helpers.get(name);
    if (!helper || dead.has(helper)) return;
    dead.add(helper);
    for (const { call, names } of helperCalls)
      if (helper.start <= call.start && call.end <= helper.end) names.forEach(kill);
  };
  for (const { call, names } of helperCalls) {
    if (!/^(?:_\$)?ifBlock(?:\$\d+)?$/.test(calleeName(call.callee) ?? '')) continue;
    const v = evaluate(call.arguments[3]);
    if (typeof v === 'boolean') kill(names[v ? 5 : 4]);
  }
  if (program && typeof program === 'object') deadBranchCache.set(program, dead);
  return dead;
}

/** Walk live nodes. A visitor can return false to skip this node's descendants. */
export function walkLive(
  node: any,
  visit: (node: any, parent: any) => boolean | void,
  dead: Set<any>,
  parent: any = null,
): void {
  if (!node || typeof node.type !== 'string' || (dead.size > 0 && dead.has(node))) return;
  if (visit(node, parent) === false) return;
  const keys = VISITOR_KEYS[node.type];
  if (keys !== undefined) {
    for (let i = 0; i < keys.length; i++) {
      const v = node[keys[i]];
      if (!v) continue;
      if (Array.isArray(v)) {
        for (let j = 0; j < v.length; j++) walkLive(v[j], visit, dead, node);
      } else if (typeof v.type === 'string') {
        walkLive(v, visit, dead, node);
      }
    }
    return;
  }
  for (const k in node) {
    if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
    const v = node[k];
    if (Array.isArray(v)) for (let j = 0; j < v.length; j++) walkLive(v[j], visit, dead, node);
    else if (v && typeof v.type === 'string') walkLive(v, visit, dead, node);
  }
}

const isComponentDeclarator = (n: any): boolean =>
  n.type === 'VariableDeclarator' &&
  n.id.type === 'Identifier' &&
  n.init?.type === 'CallExpression' &&
  n.init.callee.type === 'Identifier' &&
  /defineUniversalComponent/.test(n.init.callee.name);

/**
 * The component bindings of the bundle: `const Host = defineUniversalComponent(...)` (the module
 * scope of each source module, inside the bundle's IIFE), as [{ name, start }].
 */
export function componentDeclarations(program: any): { name: string; start: number }[] {
  const out: { name: string; start: number }[] = [];
  walkAst(program, (n) => {
    if (isComponentDeclarator(n)) out.push({ name: n.id.name, start: n.start });
  });
  return out;
}

const isRead = (n: any, parent: any): boolean =>
  !(
    (parent?.type === 'VariableDeclarator' && parent.id === n) ||
    (parent?.type === 'MemberExpression' && parent.property === n && !parent.computed) ||
    (parent?.type === 'Property' && parent.key === n && !parent.computed && !parent.shorthand) ||
    ((parent?.type === 'FunctionDeclaration' || parent?.type === 'FunctionExpression') && parent.id === n)
  );

/**
 * Reads of `names` in live code, as [{ name, start }]. Dead template branches are skipped (JS
 * branches on BAKE_TARGET are already tree-shaken), and so is the body of a component that nothing
 * live reads: the bundle keeps `const AppleMenu = defineUniversalComponent(...)` when a dead
 * `@if (APPLE)` branch names it, yet nothing can render it. Declarations, property keys and
 * non-computed member properties are not reads. Conservative: any other read counts (a
 * shadowing local of the same name included), not only a render.
 */
export function liveReferences(program: any, names: Set<string>): { name: string; start: number }[] {
  const declarations = new Map<string, any[]>();
  walkAst(program, (n) => {
    if (isComponentDeclarator(n)) declarations.set(n.id.name, [...(declarations.get(n.id.name) ?? []), n]);
  });
  // Every live read, with the component declaration it sits in (the innermost one), if any.
  const reads: { name: string; start: number; owner: any }[] = [];
  const owners: any[] = [null];
  const dead = deadBranches(program);
  const walk = (node: any, parent: any): void => {
    if (!node || typeof node.type !== 'string' || dead.has(node)) return;
    if (node.type === 'Identifier' && (names.has(node.name) || declarations.has(node.name)) && isRead(node, parent))
      reads.push({ name: node.name, start: node.start, owner: owners.at(-1) });
    const owner = isComponentDeclarator(node);
    if (owner) owners.push(node);
    for (const k in node) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      const v = node[k];
      if (Array.isArray(v)) for (const c of v) walk(c, node);
      else if (v && typeof v.type === 'string') walk(v, node);
    }
    if (owner) owners.pop();
  };
  walk(program, null);
  // A component is live when a read outside every component, or inside a live one, names it.
  const live = new Set<any>([null]);
  for (let grew = true; grew;) {
    grew = false;
    for (const r of reads)
      if (live.has(r.owner))
        for (const d of declarations.get(r.name) ?? [])
          if (!live.has(d)) {
            live.add(d);
            grew = true;
          }
  }
  return reads.filter((r) => names.has(r.name) && live.has(r.owner)).map(({ name, start }) => ({ name, start }));
}
