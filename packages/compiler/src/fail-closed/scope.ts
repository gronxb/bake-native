// Lexical scope analysis: pattern binding extraction, globalThis alias tracking,
// and free global reference discovery. Polarity-aware guard extraction lives in `./guards.ts`.
import { VISITOR_KEYS } from './ast-utils.ts';
import { blockNames, functionNames, loopNames, patternNames, switchNames } from './bindings.ts';
import { alwaysExits, conditionGuards, staticPropName, unwrapExpr, type GuardSets } from './guards.ts';

import { alwaysSets, answersWithoutError, asksIfItExists, PROVED_BY, proves, throwsWhenMissing } from './questions.ts';
import { singleWrites } from './single-writes.ts';

export { alwaysExits, conditionGuards, patternNames, staticPropName, type GuardSets };

export interface FreeReference {
  name: string;
  node: any;
  member?: boolean;
  guarded: boolean;
  /** The value goes into a variable that is written once: the uses of it that no test protects. */
  uses?: any[];
}

/**
 * Free references of a program: [{ name, node, member, guarded }] for identifiers no scope
 * declares (`guarded`: a question whether it exists, or a use that such a question protects), and
 * `globalThis.X` (plus `const g = globalThis; g.X`) member reads as
 * `{ name: X, node, member: true, guarded }`.
 *
 * A read into a variable that is written once is guarded when every use of the variable is.
 *
 * Optionally records `guardedPaths`: a WeakMap from AST node -> Set of positively guarded feature
 * paths (such as `'performance.mark'`, `'Intl.PluralRules'`, `'window'`) active at that node.
 */
export function freeReferences(
  program: any,
  imported?: Set<any>,
  bindingScopes?: WeakMap<any, Set<string> | undefined>,
  guardedPaths?: WeakMap<any, Set<string>>,
  predeclared?: Iterable<string>,
): FreeReference[] {
  const found: FreeReference[] = [];
  const scopes: Set<string>[] = [];
  const scopeMaps: (Map<string, any> | undefined)[] = [];
  const { writes, inits } = singleWrites(program, imported);
  const unprotected = new Map<any, any[]>();
  const kept: { ref: FreeReference; init: any }[] = [];
  if (predeclared) {
    const pre = new Set(predeclared);
    if (pre.size) {
      scopes.push(pre);
      scopeMaps.push(undefined);
    }
  }
  const scopeOf = (name: string): Set<string> | undefined =>
    (scopes as Set<string>[] & { findLast(p: (s: Set<string>) => boolean): Set<string> | undefined }).findLast((s) =>
      s.has(name),
    );
  const bindingInitOf = (name: string): any => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i].has(name)) return scopeMaps[i]?.get(name);
    }
    return undefined;
  };
  const isGlobalAlias = (name: string, depth = 0): boolean => {
    if (depth > 4) return false;
    const init = unwrapExpr(bindingInitOf(name));
    if (!init || init.type !== 'Identifier') return false;
    if (init.name === 'globalThis' && !scopeOf('globalThis')) return true;
    return isGlobalAlias(init.name, depth + 1);
  };
  const globalObject = (node: any): boolean => {
    const u = unwrapExpr(node);
    if (u?.type !== 'Identifier') return false;
    if (u.name === 'globalThis' && !scopeOf('globalThis')) return true;
    return isGlobalAlias(u.name);
  };
  /** What a variable that is written once holds: `const b = globalThis.X`, also `const { X: b } = globalThis`. */
  const resolveConstAlias = (id: any): any => {
    if (id?.type !== 'Identifier') return undefined;
    const init = bindingInitOf(id.name);
    return init?.fromPattern && !globalObject(init.object) ? undefined : init;
  };

  // Positively guarded feature names/paths active at the current AST node.
  const tested: ReadonlySet<string>[] = [];
  const isTested = (name: string): boolean =>
    tested.some((s) => proves(s, name)) || (PROVED_BY[name] !== undefined && isTested(PROVED_BY[name]));
  const snapshotGuards = (): Set<string> | null => {
    let out: Set<string> | null = null;
    for (const s of tested) {
      if (!s.size) continue;
      if (!out) out = new Set();
      for (const x of s) out.add(x);
    }
    return out;
  };

  // Whether the `try` the current code runs in answers without the error; false in a function made inside it.
  let caught = false;
  const isProtected = (parent: any, key: string | null, inTest: boolean, name: string | undefined): boolean =>
    asksIfItExists(parent, key, inTest) ||
    (name !== undefined && isTested(name)) ||
    (caught && throwsWhenMissing(parent, key));

  /** The global a variable stands for, through other variables that are written once. */
  const heldGlobal = (init: any, depth = 0): string | undefined => {
    const n = unwrapExpr(init);
    if (n?.type === 'MemberExpression') return staticPropName(n.property, n.computed);
    return n?.type === 'Identifier' && depth < 4 ? heldGlobal(bindingInitOf(n.name), depth + 1) : undefined;
  };
  const recordUse = (node: any, parent: any, key: string | null, inTest: boolean): void => {
    const init = unwrapExpr(bindingInitOf(node.name));
    if (init?.type !== 'MemberExpression' && init?.type !== 'Identifier') return;
    // `const c = b` hands the value on: what counts is what happens to `c`.
    if (!inits.has(node) && isProtected(parent, key, inTest, heldGlobal(init))) return;
    const uses = unprotected.get(init);
    if (uses) uses.push(node);
    else unprotected.set(init, [node]);
  };
  const usesOf = (init: any, out: any[] = [], seen = new Set<any>()): any[] => {
    if (seen.has(init)) return out;
    seen.add(init);
    for (const use of unprotected.get(init) ?? []) {
      if (inits.has(use)) usesOf(use, out, seen);
      else out.push(use);
    }
    return out;
  };

  const push = (names: string[], owner: any): number => {
    scopeMaps.push(writes.get(owner));
    return scopes.push(new Set(names));
  };
  const pop = (): Set<string> | undefined => {
    scopeMaps.pop();
    return scopes.pop();
  };
  const visitPattern = (p: any, parent: any): void => {
    if (!p) return;
    if (p.type === 'AssignmentPattern') {
      visitPattern(p.left, p);
      visit(p.right, p, 'right');
    } else if (p.type === 'ObjectPattern')
      for (const q of p.properties) {
        if (q.type === 'RestElement') visitPattern(q.argument, q);
        else {
          if (q.computed) visit(q.key, q, 'key');
          visitPattern(q.value, q);
        }
      }
    else if (p.type === 'ArrayPattern') for (const q of p.elements) visitPattern(q, p);
    else if (p.type === 'RestElement') visitPattern(p.argument, p);
    else if (p.type === 'Identifier') bindingScopes?.set(p, scopeOf(p.name));
    else visit(p, parent, 'left');
  };

  /** Visit a list of statements, propagating early-exit guards (`if (typeof X === 'undefined') return; X();`). */
  const visitStatements = (stmts: any[], parent: any, key: string): void => {
    let pushedCount = 0;
    for (const s of stmts) {
      visit(s, parent, key);
      const set = alwaysSets(s, globalObject, resolveConstAlias);
      if (set.size) {
        tested.push(set);
        pushedCount++;
      }
      if (s?.type === 'IfStatement') {
        const g = conditionGuards(s.test, globalObject, resolveConstAlias);
        if (alwaysExits(s.consequent) && g.whenFalse.size) {
          tested.push(g.whenFalse);
          pushedCount++;
        } else if (s.alternate && alwaysExits(s.alternate) && g.whenTrue.size) {
          tested.push(g.whenTrue);
          pushedCount++;
        }
      }
    }
    while (pushedCount-- > 0) tested.pop();
  };

  const visitFunction = (fn: any): void => {
    const outer = caught;
    caught = false;
    push(functionNames(fn, imported), fn);
    for (const p of fn.params) visitPattern(p, fn);
    if (fn.body.type === 'BlockStatement') visitStatements(fn.body.body, fn.body, 'body');
    else visit(fn.body, fn, 'body');
    pop();
    caught = outer;
  };

  function visit(node: any, parent: any, key: string | null, inTest = false): void {
    if (!node || typeof node.type !== 'string') return;
    if (guardedPaths) {
      const snap = snapshotGuards();
      if (snap) guardedPaths.set(node, snap);
    }
    switch (node.type) {
      case 'Identifier': {
        const scope = scopeOf(node.name);
        if (scope) {
          bindingScopes?.set(node, scope);
          recordUse(node, parent, key, inTest);
        }
        if (globalObject(node)) {
          const pattern = parent?.type === 'VariableDeclarator' ? parent.id : parent?.left;
          if (pattern?.type === 'ObjectPattern') {
            for (const prop of pattern.properties) {
              if (prop.type === 'RestElement') continue;
              const name = staticPropName(prop.key, prop.computed);
              if (!name) continue;
              const guarded = isTested(name) || prop.value.type === 'AssignmentPattern';
              const ref = { name, node: prop.key, member: true, guarded };
              found.push(ref);
              const init = inits.get(prop.key);
              if (init && !guarded) kept.push({ ref, init });
            }
          } else if (parent?.operator === 'in' && key === 'right') {
            const name = staticPropName(parent.left, true);
            if (name) found.push({ name, node: parent.left, member: true, guarded: true });
          }
        }
        if (!scope) {
          const viewport =
            node.name === 'window' &&
            parent?.type === 'MemberExpression' &&
            key === 'object' &&
            staticPropName(parent.property, parent.computed) === 'visualViewport';
          found.push({
            name: viewport ? 'visualViewport' : node.name,
            node,
            guarded:
              (parent?.type === 'UnaryExpression' && parent.operator === 'typeof') || isTested(node.name) || caught,
          });
        }
        return;
      }
      case 'MemberExpression': {
        visit(node.object, node, 'object');
        if (node.computed) visit(node.property, node, 'property');
        if (globalObject(node.object)) {
          const name = staticPropName(node.property, node.computed);
          if (!name) return;
          const init = inits.get(node);
          const guarded = init
            ? isTested(name)
            : isProtected(parent, key, inTest, name) || parent?.type === 'ChainExpression' || node.optional;
          const ref = { name, node: node.property, member: true, guarded };
          found.push(ref);
          if (init && !guarded) kept.push({ ref, init });
        }
        return;
      }
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (node.type === 'FunctionDeclaration' && node.id) bindingScopes?.set(node.id, scopeOf(node.id.name));
        visitFunction(node);
        return;
      case 'ClassDeclaration':
      case 'ClassExpression': {
        if (node.superClass) visit(node.superClass, node, 'superClass');
        const outer = caught;
        caught = false; // the fields and methods run later
        push(node.id ? [node.id.name] : [], node);
        for (const m of node.body.body) {
          if (m.computed) visit(m.key, m, 'key');
          if (m.value) visit(m.value, m, 'value');
          if (m.type === 'StaticBlock') visit(m, node.body, 'body');
        }
        pop();
        caught = outer;
        return;
      }
      case 'TryStatement': {
        const outer = caught;
        if (node.handler) caught = answersWithoutError(node.handler);
        visit(node.block, node, 'block');
        caught = outer;
        visit(node.handler, node, 'handler');
        visit(node.finalizer, node, 'finalizer');
        return;
      }
      case 'Program':
      case 'JSXCodeBlock':
      case 'BlockStatement':
      case 'StaticBlock': {
        push(blockNames(node, imported), node);
        visitStatements(node.body, node, 'body');
        if (node.type === 'JSXCodeBlock') visit(node.render, node, 'render');
        pop();
        return;
      }
      case 'SwitchStatement': {
        visit(node.discriminant, node, 'discriminant');
        push(switchNames(node), node);
        for (const c of node.cases) {
          visit(c.test, c, 'test');
          visitStatements(c.consequent, c, 'consequent');
        }
        pop();
        return;
      }
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement': {
        const init = node.init ?? node.left;
        push(loopNames(node), node);
        if (init?.type === 'VariableDeclaration')
          for (const d of init.declarations) {
            visitPattern(d.id, d);
            visit(d.init, d, 'init');
          }
        else if (node.type === 'ForStatement') visit(init, node, 'init');
        else visitPattern(init, node);
        visit(node.test, node, 'test');
        visit(node.update, node, 'update');
        visit(node.right, node, 'right');
        visit(node.body, node, 'body');
        pop();
        return;
      }
      case 'CatchClause': {
        push(patternNames(node.param), node);
        visitPattern(node.param, node);
        visit(node.body, node, 'body');
        pop();
        return;
      }
      case 'VariableDeclaration': {
        for (const d of node.declarations) visit(d, node, 'declarations');
        return;
      }
      case 'VariableDeclarator':
        if (node.id.type === 'Identifier') bindingScopes?.set(node.id, scopeOf(node.id.name));
        visitPattern(node.id, node);
        visit(node.init, node, 'init');
        return;
      case 'ConditionalExpression': {
        visit(node.test, node, 'test', true);
        const g = conditionGuards(node.test, globalObject, resolveConstAlias);
        tested.push(g.whenTrue);
        visit(node.consequent, node, 'consequent');
        tested.pop();
        tested.push(g.whenFalse);
        visit(node.alternate, node, 'alternate');
        tested.pop();
        return;
      }
      case 'IfStatement': {
        visit(node.test, node, 'test', true);
        const g = conditionGuards(node.test, globalObject, resolveConstAlias);
        tested.push(g.whenTrue);
        visit(node.consequent, node, 'consequent');
        tested.pop();
        if (node.alternate) {
          tested.push(g.whenFalse);
          visit(node.alternate, node, 'alternate');
          tested.pop();
        }
        return;
      }
      case 'LogicalExpression': {
        visit(node.left, node, 'left', true);
        const g = conditionGuards(node.left, globalObject, resolveConstAlias);
        const branchGuard = node.operator === '&&' ? g.whenTrue : g.whenFalse;
        tested.push(branchGuard);
        visit(node.right, node, 'right', inTest);
        tested.pop();
        return;
      }
      case 'WhileStatement': {
        visit(node.test, node, 'test', true);
        const g = conditionGuards(node.test, globalObject, resolveConstAlias);
        tested.push(g.whenTrue);
        visit(node.body, node, 'body');
        tested.pop();
        return;
      }
      case 'UnaryExpression': {
        visit(node.argument, node, 'argument', node.operator === '!');
        return;
      }
      case 'ParenthesizedExpression': {
        visit(node.expression, node, 'expression', inTest);
        return;
      }
      case 'AssignmentExpression':
        visitPattern(node.left, node);
        visit(node.right, node, 'right');
        return;
      case 'Property':
      case 'PropertyDefinition':
      case 'MethodDefinition':
        if (node.computed) visit(node.key, node, 'key');
        visit(node.value, node, 'value');
        return;
      case 'LabeledStatement':
        visit(node.body, node, 'body');
        return;
      case 'BreakStatement':
      case 'ContinueStatement':
      case 'MetaProperty':
        return;
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
        return;
      case 'ExportNamedDeclaration':
        visit(node.declaration, node, 'declaration');
        return;
      case 'ExportDefaultDeclaration':
        visit(node.declaration, node, 'declaration');
        return;
    }
    const keys = VISITOR_KEYS[node.type];
    if (keys !== undefined) {
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = node[k];
        if (!v) continue;
        if (Array.isArray(v)) for (let j = 0; j < v.length; j++) visit(v[j], node, k);
        else if (typeof v.type === 'string') visit(v, node, k);
      }
      return;
    }
    for (const k in node) {
      if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
      const v = node[k];
      if (Array.isArray(v)) for (let j = 0; j < v.length; j++) visit(v[j], node, k);
      else if (v && typeof v.type === 'string') visit(v, node, k);
    }
  }
  visit(program, null, null);
  for (const { ref, init } of kept) {
    ref.uses = usesOf(init);
    ref.guarded = !ref.uses.length;
  }
  return found;
}
