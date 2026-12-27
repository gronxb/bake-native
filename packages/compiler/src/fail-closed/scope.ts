// Lexical scope analysis: pattern binding extraction, globalThis alias tracking,
// and free global reference discovery. Polarity-aware guard extraction lives in `./guards.ts`.
import { VISITOR_KEYS } from './ast-utils.ts';
import { parameterNames, patternNames } from './bindings.ts';
import { alwaysExits, conditionGuards, staticPropName, unwrapExpr, type GuardSets } from './guards.ts';

import { alwaysSets, answersWithoutError, asksIfItExists, throwsWhenMissing } from './questions.ts';
import { singleWrites } from './single-writes.ts';
import { isTestedAt, ValueFlow, type Keeper, type Tests, type Use } from './value-flow.ts';

export { alwaysExits, conditionGuards, patternNames, staticPropName, type GuardSets };

export interface FreeReference {
  name: string;
  node: any;
  member?: boolean;
  guarded: boolean;
  /** The value goes into a variable that is written once, or a function hands it on: the uses no test protects. */
  uses?: Use[];
}

/** Stands for the object that a value was read from which a function handed on. */
const HANDED_ON = { type: 'HandedOn' };

/**
 * Free references of a program: [{ name, node, member, guarded }] for identifiers no scope
 * declares (`guarded`: a question whether it exists, or a use that such a question protects), and
 * `globalThis.X` (plus `const g = globalThis; g.X`) member reads as
 * `{ name: X, node, member: true, guarded }`.
 *
 * A read into a variable that is written once is guarded when every use of the variable is. The same holds for a read
 * that a function hands on, when all uses of the function can be followed: for its result and for its parameters.
 * That costs time, so it is only done with `followFunctions`, for a caller that reads `guarded`.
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
  followFunctions = false,
): FreeReference[] {
  const found: FreeReference[] = [];
  const scopes: Set<string>[] = [];
  const scopeMaps: (Map<string, any> | undefined)[] = [];
  const { names, writes, inits, passed, params, bound, handsOnGlobal } = singleWrites(
    program,
    imported,
    followFunctions,
  );
  const follow = followFunctions && handsOnGlobal;
  const owners: any[] = [];
  const flow = new ValueFlow();
  const kept: { ref: FreeReference; keeper: Keeper }[] = [];
  if (predeclared) {
    const pre = new Set(predeclared);
    if (pre.size) {
      scopes.push(pre);
      scopeMaps.push(undefined);
      owners.push(undefined);
    }
  }
  /** By place in `scopes`: what a function declares, while the defaults of its parameters are visited. */
  const parametersAt = new Map<number, Set<string>>();
  /** The place in `scopes` of the scope that declares a name; -1 for a global. */
  const placeOf = (name: string): number => {
    let i = scopes.length - 1;
    while (i >= 0 && !(parametersAt.get(i) ?? scopes[i]).has(name)) i--;
    return i;
  };
  const scopeOf = (name: string): Set<string> | undefined => scopes[placeOf(name)];
  const bindingInitOf = (name: string): any => scopeMaps[placeOf(name)]?.get(name);
  /** The function a name stands for, when it is its only name. */
  const functionOf = (id: any, place?: number): any => {
    if (!follow || id?.type !== 'Identifier') return undefined;
    const i = place ?? placeOf(id.name);
    if (i < 0) return undefined;
    const fn = unwrapExpr(scopeMaps[i]?.get(id.name)) ?? passed.get(owners[i])?.get(id.name);
    return fn && bound.has(fn) ? fn : undefined;
  };
  /** What keeps the value of a variable: the expression it holds, or its parameter. */
  const keeperOf = (name: string, i = placeOf(name)): Keeper | undefined => {
    if (i < 0) return undefined;
    const init = unwrapExpr(scopeMaps[i]?.get(name));
    if (init || !follow) return init;
    const param = params.get(owners[i])?.get(name);
    return param && bound.has(owners[i]) ? param : undefined;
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
    if (u?.type !== 'Identifier') return u === HANDED_ON;
    if (u.name === 'globalThis' && !scopeOf('globalThis')) return true;
    return isGlobalAlias(u.name);
  };
  /** What a variable that is written once holds: `const b = globalThis.X`, also `const { X: b } = globalThis`. */
  const resolveConstAlias = (id: any): any => {
    if (id?.type !== 'Identifier') return undefined;
    const init = bindingInitOf(id.name);
    return init?.fromPattern && !globalObject(init.object) ? undefined : init;
  };

  let asksHandedOn = false;
  /** The name of a value that a function handed on: its key, as nobody knows here which global it is. */
  const handedOnKey = (name: string): string | undefined => {
    if (!follow) return undefined;
    const keeper = keeperOf(name);
    const handedOn = keeper?.type === 'CallExpression' ? functionOf(keeper.callee) : flow.isParameter(keeper);
    return handedOn ? flow.key(keeper) : undefined;
  };
  const resolveNoticing = (id: any): any => {
    if (!asksHandedOn && id?.type === 'Identifier' && handedOnKey(id.name)) asksHandedOn = true;
    return resolveConstAlias(id);
  };
  const resolveHandedOn = (id: any): any => {
    const key = id?.type === 'Identifier' ? handedOnKey(id.name) : undefined;
    if (!key) return resolveConstAlias(id);
    return { type: 'MemberExpression', object: HANDED_ON, property: { type: 'Identifier', name: key } };
  };
  const guardsOf = (test: any): GuardSets => {
    asksHandedOn = false;
    const guards = conditionGuards(test, globalObject, follow ? resolveNoticing : resolveConstAlias);
    if (!asksHandedOn) return guards;
    const more = conditionGuards(test, globalObject, resolveHandedOn);
    return {
      whenTrue: new Set([...guards.whenTrue, ...more.whenTrue]),
      whenFalse: new Set([...guards.whenFalse, ...more.whenFalse]),
    };
  };

  // Positively guarded feature names/paths active at the current AST node.
  let tests: Tests | undefined;
  /** Returns the tests to go back to. */
  const enter = (features: ReadonlySet<string>): Tests | undefined => {
    const outer = tests;
    if (features.size) tests = { features, outer };
    return outer;
  };
  const isTested = (name: string): boolean => isTestedAt(tests, name);
  const snapshotGuards = (): Set<string> | null => {
    let out: Set<string> | null = null;
    for (let t = tests; t; t = t.outer) {
      if (!out) out = new Set();
      for (const x of t.features) out.add(x);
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
  const heldGlobal = (name: string, depth = 0): string | undefined => {
    const n = keeperOf(name);
    if (n?.type === 'MemberExpression') return staticPropName(n.property, n.computed);
    const key = handedOnKey(name);
    return key ?? (n?.type === 'Identifier' && depth < 4 ? heldGlobal(n.name, depth + 1) : undefined);
  };
  const recordUse = (node: any, parent: any, key: string | null, inTest: boolean, place: number): void => {
    const keeper = keeperOf(node.name, place);
    if (!keeper) return;
    const kept =
      keeper.type === 'CallExpression'
        ? functionOf(keeper.callee)
        : keeper.type === 'MemberExpression' || keeper.type === 'Identifier';
    if (!kept) return;
    // `const c = b` hands the value on: what counts is what happens to `c`.
    if (!inits.has(node) && isProtected(parent, key, inTest, tests && heldGlobal(node.name))) return;
    flow.add(keeper, { node, parent, tests, to: inits.get(node) ?? flow.target(node) });
  };
  /** A call of a function that can be followed: its arguments become parameters, and its result has a use here. */
  const recordCall = (node: any, parent: any, key: string | null, inTest: boolean): void => {
    const fn = functionOf(node.callee);
    if (!fn) return;
    flow.handOnArguments(node, fn, (param) => params.get(fn)?.get(param.name) === param);
    if (parent?.type === 'ExpressionStatement') return; // nobody takes the result
    if (!inits.has(node) && isProtected(parent, key, inTest, undefined)) return;
    flow.add(fn, { node, parent, tests, to: inits.get(node) ?? flow.target(node) });
  };
  // The function the current code is in, and the innermost one with its own `arguments`.
  let inFunction: any;
  let hasArguments: any;

  const push = (owner: any): number => {
    scopeMaps.push(writes.get(owner));
    owners.push(owner);
    return scopes.push(names.get(owner)!);
  };
  const pop = (): Set<string> | undefined => {
    scopeMaps.pop();
    owners.pop();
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
    const outer = tests;
    for (const s of stmts) {
      visit(s, parent, key);
      const set = alwaysSets(s, globalObject, resolveConstAlias);
      enter(set);
      if (s?.type === 'IfStatement') {
        const g = guardsOf(s.test);
        if (alwaysExits(s.consequent) && g.whenFalse.size) enter(g.whenFalse);
        else if (s.alternate && alwaysExits(s.alternate)) enter(g.whenTrue);
      }
    }
    tests = outer;
  };

  const visitFunction = (fn: any): void => {
    const outer = [caught, inFunction, hasArguments];
    caught = false;
    inFunction = fn;
    if (fn.type !== 'ArrowFunctionExpression') hasArguments = fn;
    push(fn);
    if (follow) {
      if (bound.has(fn)) flow.addParameters(fn);
      else flow.escape(fn, fn);
    }
    const place = scopes.length - 1;
    if (fn.params.some((p: any) => p.type !== 'Identifier')) parametersAt.set(place, new Set(parameterNames(fn)));
    for (const p of fn.params) visitPattern(p, fn);
    parametersAt.delete(place);
    if (fn.body.type === 'BlockStatement') visitStatements(fn.body.body, fn.body, 'body');
    else {
      if (follow) flow.handOn(fn.body, fn);
      visit(fn.body, fn, 'body');
    }
    pop();
    [caught, inFunction, hasArguments] = outer;
  };

  function visit(node: any, parent: any, key: string | null, inTest = false): void {
    if (!node || typeof node.type !== 'string') return;
    if (guardedPaths) {
      const snap = snapshotGuards();
      if (snap) guardedPaths.set(node, snap);
    }
    switch (node.type) {
      case 'Identifier': {
        const place = placeOf(node.name);
        const scope = scopes[place];
        if (scope) {
          bindingScopes?.set(node, scope);
          recordUse(node, parent, key, inTest, place);
          if (follow) {
            if (parent?.type !== 'CallExpression' || key !== 'callee') flow.escape(functionOf(node, place), node);
            if (node.name === 'arguments') flow.escape(hasArguments, node);
          }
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
              if (init && !guarded) kept.push({ ref, keeper: init });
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
          const keeper = init ?? flow.target(node);
          if (keeper && !guarded) kept.push({ ref, keeper });
        }
        return;
      }
      case 'CallExpression':
        if (follow) recordCall(node, parent, key, inTest);
        break;
      case 'ReturnStatement':
        if (follow && inFunction) flow.handOn(node.argument, inFunction);
        break;
      case 'JSXIdentifier':
        flow.escape(functionOf({ type: 'Identifier', name: node.name }), node);
        return;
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
        push(node);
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
        push(node);
        visitStatements(node.body, node, 'body');
        if (node.type === 'JSXCodeBlock') visit(node.render, node, 'render');
        pop();
        return;
      }
      case 'SwitchStatement': {
        visit(node.discriminant, node, 'discriminant');
        push(node);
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
        push(node);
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
        push(node);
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
        const g = guardsOf(node.test);
        const outer = enter(g.whenTrue);
        visit(node.consequent, node, 'consequent');
        tests = outer;
        enter(g.whenFalse);
        visit(node.alternate, node, 'alternate');
        tests = outer;
        return;
      }
      case 'IfStatement': {
        visit(node.test, node, 'test', true);
        const g = guardsOf(node.test);
        const outer = enter(g.whenTrue);
        visit(node.consequent, node, 'consequent');
        tests = outer;
        if (node.alternate) {
          enter(g.whenFalse);
          visit(node.alternate, node, 'alternate');
          tests = outer;
        }
        return;
      }
      case 'LogicalExpression': {
        visit(node.left, node, 'left', true);
        const g = guardsOf(node.left);
        const branchGuard = node.operator === '&&' ? g.whenTrue : g.whenFalse;
        const outer = enter(branchGuard);
        visit(node.right, node, 'right', inTest);
        tests = outer;
        return;
      }
      case 'WhileStatement': {
        visit(node.test, node, 'test', true);
        const g = guardsOf(node.test);
        const outer = enter(g.whenTrue);
        visit(node.body, node, 'body');
        tests = outer;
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
        return;
      case 'MetaProperty':
        flow.escape(hasArguments, node); // new.target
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
  for (const { ref, keeper } of kept) {
    ref.uses = flow.usesOf(keeper, ref.name);
    ref.guarded = !ref.uses.length;
  }
  return found;
}
