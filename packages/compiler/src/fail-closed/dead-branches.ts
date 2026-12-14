// Dead template branch detection and live AST traversal.
import { walkAst } from './ast-utils.ts';
import { patternNames } from './scope.ts';

/**
 * Template branches that are dead for this target. A JS branch on import.meta.env.BAKE_TARGET is
 * tree-shaken from the bundle, but a template `@if (WEB) { ... }` compiles to a call,
 * universalIf(cond, () => then, () => else), which stays: its dead function is skipped here when
 * cond is a build-time constant (a literal, or a const of one, or a comparison of those).
 * Returns the set of dead function nodes.
 */
export function deadBranches(program: any): Set<any> {
  const consts = new Map<string, boolean | string>();
  const evaluate = (n: any, depth = 0): any => {
    if (!n || depth > 8) return undefined;
    if (n.type === 'Literal') return n.value;
    if (n.type === 'Identifier') return consts.get(n.name);
    if (n.type === 'UnaryExpression' && n.operator === '!') {
      const v = evaluate(n.argument, depth + 1);
      return v === undefined ? undefined : !v;
    }
    if (n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator)) {
      const a = evaluate(n.left, depth + 1),
        b = evaluate(n.right, depth + 1);
      if (a === undefined || b === undefined) return undefined;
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
  // Bindings never written after their declaration (the bundle turns module consts into `var`),
  // in source order: a const of a const resolves.
  const written = new Set<string>();
  walkAst(program, (n) => {
    if (n.type === 'AssignmentExpression') for (const name of patternNames(n.left)) written.add(name);
    if (n.type === 'UpdateExpression' && n.argument.type === 'Identifier') written.add(n.argument.name);
  });
  walkAst(program, (n, parent) => {
    if (
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      parent?.type === 'VariableDeclaration' &&
      (parent.kind === 'const' || !written.has(n.id.name))
    ) {
      const v = evaluate(n.init);
      if (typeof v === 'boolean' || typeof v === 'string') consts.set(n.id.name, v);
    }
  });
  const dead = new Set<any>();
  const isFn = (n: any): boolean => n?.type === 'ArrowFunctionExpression' || n?.type === 'FunctionExpression';
  const calleeName = (callee: any): string | null => {
    while (callee && (callee.type === 'ParenthesizedExpression' || callee.type === 'SequenceExpression'))
      callee = callee.type === 'SequenceExpression' ? callee.expressions.at(-1) : callee.expression;
    if (callee?.type === 'Identifier') return callee.name;
    if (callee?.type === 'MemberExpression' && !callee.computed && callee.property?.type === 'Identifier')
      return callee.property.name;
    return null;
  };
  walkAst(program, (n) => {
    if (n.type !== 'CallExpression') return;
    const name = calleeName(n.callee);
    if (!name || !/universalIf/i.test(name)) return;
    const [cond, then, otherwise] = n.arguments;
    const v = evaluate(cond);
    if (typeof v !== 'boolean') return;
    if (!v && isFn(then)) dead.add(then);
    if (v && isFn(otherwise)) dead.add(otherwise);
  });
  return dead;
}

/** Walk live nodes. A visitor can return false to skip this node's descendants. */
export function walkLive(
  node: any,
  visit: (node: any, parent: any) => boolean | void,
  dead: Set<any>,
  parent: any = null,
): void {
  if (!node || typeof node.type !== 'string' || dead.has(node)) return;
  if (visit(node, parent) === false) return;
  for (const k in node) {
    if (k === 'type' || k === 'start' || k === 'end') continue;
    const v = node[k];
    if (Array.isArray(v)) for (const c of v) walkLive(c, visit, dead, node);
    else if (v && typeof v.type === 'string') walkLive(v, visit, dead, node);
  }
}

/**
 * The component bindings of the bundle: `const Host = defineUniversalComponent(...)` (the module
 * scope of each source module, inside the bundle's IIFE), as [{ name, start }].
 */
export function componentDeclarations(program: any): { name: string; start: number }[] {
  const out: { name: string; start: number }[] = [];
  walkAst(program, (n) => {
    if (
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      n.init?.type === 'CallExpression' &&
      n.init.callee.type === 'Identifier' &&
      /defineUniversalComponent/.test(n.init.callee.name)
    )
      out.push({ name: n.id.name, start: n.start });
  });
  return out;
}

/**
 * Reads of `names` in live code (dead template branches skipped; JS branches on BAKE_TARGET are
 * already tree-shaken), as [{ name, start }]. Declarations, property keys and non-computed
 * member properties are not reads. Conservative: any read counts, not only a render.
 */
export function liveReferences(program: any, names: Set<string>): { name: string; start: number }[] {
  const out: { name: string; start: number }[] = [];
  walkLive(
    program,
    (n, parent) => {
      if (n.type !== 'Identifier' || !names.has(n.name)) return;
      if (parent?.type === 'VariableDeclarator' && parent.id === n) return;
      if (parent?.type === 'MemberExpression' && parent.property === n && !parent.computed) return;
      if (parent?.type === 'Property' && parent.key === n && !parent.computed && !parent.shorthand) return;
      if ((parent?.type === 'FunctionDeclaration' || parent?.type === 'FunctionExpression') && parent.id === n) return;
      out.push({ name: n.name, start: n.start });
    },
    deadBranches(program),
  );
  return out;
}
