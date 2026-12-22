// Lexical scope analysis: pattern binding extraction, globalThis alias tracking,
// and free global reference discovery. Polarity-aware guard extraction lives in `./guards.ts`.
import { VISITOR_KEYS, walkAst } from './ast-utils.ts';
import { alwaysExits, conditionGuards, staticPropName, unwrapExpr, type GuardSets } from './guards.ts';

export { alwaysExits, conditionGuards, staticPropName, type GuardSets };

export function patternNames(p: any, out: string[] = []): string[] {
  if (!p) return out;
  switch (p.type) {
    case 'Identifier':
      out.push(p.name);
      break;
    case 'ObjectPattern':
      for (const q of p.properties) patternNames(q.type === 'RestElement' ? q.argument : q.value, out);
      break;
    case 'ArrayPattern':
      for (const q of p.elements) patternNames(q, out);
      break;
    case 'RestElement':
      patternNames(p.argument, out);
      break;
    case 'AssignmentPattern':
      patternNames(p.left, out);
      break;
  }
  return out;
}

/** var declarations hoisted to a function body (only descends into statement containers, never expressions). */
function hoistVars(node: any, vars: string[], imported?: Set<any>): void {
  if (!node || typeof node.type !== 'string') return;
  switch (node.type) {
    case 'VariableDeclaration':
      if (node.kind === 'var') {
        for (const d of node.declarations) if (!imported?.has(d.id)) patternNames(d.id, vars);
      }
      return;
    case 'Program':
    case 'JSXCodeBlock':
    case 'BlockStatement':
    case 'StaticBlock':
      for (const s of node.body) hoistVars(s, vars, imported);
      return;
    case 'IfStatement':
      hoistVars(node.consequent, vars, imported);
      hoistVars(node.alternate, vars, imported);
      return;
    case 'ForStatement':
      hoistVars(node.init, vars, imported);
      hoistVars(node.body, vars, imported);
      return;
    case 'ForInStatement':
    case 'ForOfStatement':
      hoistVars(node.left, vars, imported);
      hoistVars(node.body, vars, imported);
      return;
    case 'WhileStatement':
    case 'DoWhileStatement':
    case 'LabeledStatement':
    case 'WithStatement':
      hoistVars(node.body, vars, imported);
      return;
    case 'SwitchStatement':
      for (const c of node.cases) for (const s of c.consequent) hoistVars(s, vars, imported);
      return;
    case 'TryStatement':
      hoistVars(node.block, vars, imported);
      if (node.handler) hoistVars(node.handler.body, vars, imported);
      hoistVars(node.finalizer, vars, imported);
      return;
    case 'ExportNamedDeclaration':
      hoistVars(node.declaration, vars, imported);
      return;
    default:
      return;
  }
}

/** Lexical declarations directly in a statement list. */
function lexical(body: any[] | null | undefined, names: string[], imported?: Set<any>): void {
  for (const s of body ?? []) {
    const d = s?.type === 'ExportNamedDeclaration' ? s.declaration : s;
    if (!d) continue;
    if (d.type === 'ImportDeclaration')
      for (const spec of d.specifiers) if (!imported?.has(spec.local)) names.push(spec.local.name);
    if (d.type === 'VariableDeclaration' && d.kind !== 'var')
      for (const x of d.declarations) if (!imported?.has(x.id)) patternNames(x.id, names);
    if ((d.type === 'FunctionDeclaration' || d.type === 'ClassDeclaration') && d.id && !imported?.has(d.id))
      names.push(d.id.name);
  }
}

export interface FreeReference {
  name: string;
  node: any;
  member?: boolean;
  guarded: boolean;
}

/**
 * Free references of a program: [{ name, node, member, guarded }] for identifiers no scope
 * declares (`guarded`: the operand of `typeof` or inside a positive polarity guard), and
 * `globalThis.X` (plus `const g = globalThis; g.X`) member reads as
 * `{ name: X, node, member: true, guarded }`.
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
  const scopeMaps: Map<string, any>[] = [];
  if (predeclared) {
    const pre = new Set(predeclared);
    if (pre.size) {
      scopes.push(pre);
      scopeMaps.push(new Map());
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
  const resolveConstAlias = (id: any): any => {
    if (id?.type !== 'Identifier') return undefined;
    return bindingInitOf(id.name);
  };

  // Positively guarded feature names/paths active at the current AST node.
  const tested: Set<string>[] = [];
  const isTested = (name: string): boolean => tested.some((s) => s.has(name));
  const snapshotGuards = (): Set<string> | null => {
    let out: Set<string> | null = null;
    for (const s of tested) {
      if (!s.size) continue;
      if (!out) out = new Set();
      for (const x of s) out.add(x);
    }
    return out;
  };

  const push = (names: string[]): number => {
    scopeMaps.push(new Map());
    return scopes.push(new Set(names));
  };
  const pop = (): Set<string> | undefined => {
    scopeMaps.pop();
    return scopes.pop();
  };
  const recordConstInit = (id: any, init: any): void => {
    if (id?.type !== 'Identifier' || !init) return;
    const cur = scopeMaps.at(-1);
    if (cur) cur.set(id.name, init);
  };

  // Statement lists being visited, innermost last: a local alias of a global (`const r = globalThis.reportError`)
  // counts as a feature test when its own block tests it with `typeof r === ...`.
  // Memoized per block so checking N aliases in a large bundle stays O(N) instead of O(N^2).
  const blocks: any[] = [];
  const blockTypeofNames = new WeakMap<object, Set<string>>();
  const aliasTested = (name: string): boolean => {
    const block = blocks.at(-1);
    if (!block) return false;
    let names = blockTypeofNames.get(block);
    if (!names) {
      names = new Set<string>();
      const root = (n: any): any => {
        while (n && (n.type === 'ChainExpression' || n.type === 'MemberExpression'))
          n = n.type === 'ChainExpression' ? n.expression : n.object;
        return n;
      };
      walkAst(block, (n) => {
        if (n.type === 'UnaryExpression' && n.operator === 'typeof') {
          const r = root(n.argument);
          if (r?.type === 'Identifier') names!.add(r.name);
        }
      });
      blockTypeofNames.set(block, names);
    }
    return names.has(name);
  };

  const isCondition = (parent: any, key: string | null, inTest: boolean): boolean =>
    (parent?.type === 'LogicalExpression' && (key === 'left' || inTest)) ||
    (parent?.type === 'ConditionalExpression' && key === 'test') ||
    (parent?.type === 'IfStatement' && key === 'test') ||
    (parent?.type === 'UnaryExpression' && parent.operator === '!') ||
    (parent?.type === 'WhileStatement' && key === 'test') ||
    (parent?.type === 'BinaryExpression' && /^[!=]==?$/.test(parent.operator));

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
    const names = ['arguments'];
    if (fn.type === 'FunctionExpression' && fn.id) names.push(fn.id.name);
    for (const p of fn.params) patternNames(p, names);
    if (fn.body.type === 'BlockStatement') {
      hoistVars(fn.body, names, imported);
      lexical(fn.body.body, names, imported);
    }
    push(names);
    blocks.push(fn.body);
    for (const p of fn.params) visitPattern(p, fn);
    if (fn.body.type === 'BlockStatement') visitStatements(fn.body.body, fn.body, 'body');
    else visit(fn.body, fn, 'body');
    blocks.pop();
    pop();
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
        if (scope) bindingScopes?.set(node, scope);
        if (globalObject(node)) {
          const pattern = parent?.type === 'VariableDeclarator' ? parent.id : parent?.left;
          if (pattern?.type === 'ObjectPattern') {
            for (const prop of pattern.properties) {
              if (prop.type === 'RestElement') continue;
              const name = staticPropName(prop.key, prop.computed);
              if (name)
                found.push({
                  name,
                  node: prop.key,
                  member: true,
                  guarded: isTested(name) || prop.value.type === 'AssignmentPattern',
                });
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
            guarded: (parent?.type === 'UnaryExpression' && parent.operator === 'typeof') || isTested(node.name),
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
          const guarded =
            (parent?.type === 'UnaryExpression' && (parent.operator === 'typeof' || parent.operator === 'delete')) ||
            isCondition(parent, key, inTest) ||
            isTested(name) ||
            (parent?.type === 'MemberExpression' && parent.optional && key === 'object') ||
            (parent?.type === 'CallExpression' && parent.optional && key === 'callee') ||
            ((parent?.type === 'AssignmentExpression' || parent?.type === 'UpdateExpression') &&
              (key === 'left' || key === 'argument')) ||
            parent?.type === 'ChainExpression' ||
            node.optional ||
            (parent?.type === 'VariableDeclarator' &&
              key === 'init' &&
              parent.id.type === 'Identifier' &&
              aliasTested(parent.id.name));
          found.push({ name, node: node.property, member: true, guarded });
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
        push(node.id ? [node.id.name] : []);
        for (const m of node.body.body) {
          if (m.computed) visit(m.key, m, 'key');
          if (m.value) visit(m.value, m, 'value');
          if (m.type === 'StaticBlock') {
            const names: string[] = [];
            hoistVars(m, names);
            lexical(m.body, names);
            push(names);
            visitStatements(m.body, m, 'body');
            pop();
          }
        }
        pop();
        return;
      }
      case 'Program':
      case 'JSXCodeBlock':
      case 'BlockStatement':
      case 'StaticBlock': {
        const names: string[] = [];
        if (node.type === 'Program' || node.type === 'JSXCodeBlock') hoistVars(node, names, imported);
        lexical(node.body, names, imported);
        push(names);
        blocks.push(node);
        visitStatements(node.body, node, 'body');
        if (node.type === 'JSXCodeBlock') visit(node.render, node, 'render');
        blocks.pop();
        pop();
        return;
      }
      case 'SwitchStatement': {
        visit(node.discriminant, node, 'discriminant');
        const names: string[] = [];
        for (const c of node.cases) lexical(c.consequent, names);
        push(names);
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
        const names: string[] = [];
        const init = node.init ?? node.left;
        if (init?.type === 'VariableDeclaration' && init.kind !== 'var')
          for (const d of init.declarations) patternNames(d.id, names);
        push(names);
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
        push(patternNames(node.param));
        visitPattern(node.param, node);
        visit(node.body, node, 'body');
        pop();
        return;
      }
      case 'VariableDeclaration': {
        for (const d of node.declarations) {
          if (node.kind === 'const' && d.id?.type === 'Identifier' && d.init) {
            recordConstInit(d.id, d.init);
          }
          visit(d, node, 'declarations');
        }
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
  return found;
}
