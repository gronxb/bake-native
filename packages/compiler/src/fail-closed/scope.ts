// Lexical scope analysis: pattern binding extraction and free global reference discovery.
import { FUNCTION_TYPES, walkAst } from './ast-utils.ts';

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

/** var / function declarations hoisted to a function body (not into nested functions). */
function hoistVars(node: any, vars: string[], imported?: Set<any>): void {
  if (!node || typeof node.type !== 'string') return;
  if (node.type === 'VariableDeclaration' && node.kind === 'var')
    for (const d of node.declarations) if (!imported?.has(d.id)) patternNames(d.id, vars);
  if (FUNCTION_TYPES.has(node.type) || node.type === 'ClassBody') return;
  for (const k in node) {
    if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
    const v = node[k];
    if (Array.isArray(v)) for (const c of v) hoistVars(c, vars, imported);
    else if (v && typeof v.type === 'string') hoistVars(v, vars, imported);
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
 * Free references of a program: [{ name, node, parent, guarded }] for identifiers no scope
 * declares (`guarded`: the operand of `typeof`), and `globalThis.X` member reads as
 * { name: X, node, member: true, guarded } (guarded: typeof, a condition, or an assignment target).
 */
export function freeReferences(
  program: any,
  imported?: Set<any>,
  bindingScopes?: WeakMap<any, Set<string> | undefined>,
): FreeReference[] {
  const found: FreeReference[] = [];
  const scopes: Set<string>[] = [];
  const scopeOf = (name: string): Set<string> | undefined =>
    (scopes as Set<string>[] & { findLast(p: (s: Set<string>) => boolean): Set<string> | undefined }).findLast((s) =>
      s.has(name),
    );
  const globalObject = (node: any) =>
    node?.type === 'Identifier' && node.name === 'globalThis' && !scopeOf('globalThis');
  const staticName = (key: any, computed: boolean): string | undefined => {
    if (!computed && key.type === 'Identifier') return key.name;
    if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
    if (key.type === 'TemplateLiteral' && !key.expressions.length) return key.quasis[0].value.cooked;
  };
  // Names a condition tested (typeof X, globalThis.X, 'X' in globalThis): guarded in its branches.
  const tested: Set<string>[] = [];
  const isTested = (name: string): boolean => tested.some((s) => s.has(name));
  const testedNames = (test: any): Set<string> => {
    const names = new Set<string>();
    walkAst(test, (n) => {
      if (n.type === 'UnaryExpression' && n.operator === 'typeof' && n.argument.type === 'Identifier')
        names.add(n.argument.name);
      if (n.type === 'MemberExpression' && globalObject(n.object)) {
        const name = staticName(n.property, n.computed);
        if (name) names.add(name);
      }
      if (n.type === 'BinaryExpression' && n.operator === 'in' && globalObject(n.right)) {
        const name = staticName(n.left, true);
        if (name) names.add(name);
      }
    });
    return names;
  };
  const guardedVisit = (test: { node: any; key: string }, branches: [any, string][], node: any): void => {
    visit(test.node, node, test.key);
    tested.push(testedNames(test.node));
    for (const [b, k] of branches) visit(b, node, k);
    tested.pop();
  };
  const push = (names: string[]): number => scopes.push(new Set(names));
  const pop = (): Set<string> | undefined => scopes.pop();
  // The statement lists being visited, innermost last: a local alias of a global
  // counts as a feature test when its own block tests it with `typeof`.
  const blocks: any[] = [];
  const aliasTested = (name: string): boolean => {
    let hit = false;
    const block = blocks.at(-1);
    const root = (n: any): any => {
      while (n && (n.type === 'ChainExpression' || n.type === 'MemberExpression'))
        n = n.type === 'ChainExpression' ? n.expression : n.object;
      return n;
    };
    if (block)
      walkAst(block, (n) => {
        if (
          n.type === 'UnaryExpression' &&
          n.operator === 'typeof' &&
          root(n.argument)?.type === 'Identifier' &&
          root(n.argument).name === name
        )
          hit = true;
      });
    return hit;
  };

  const isCondition = (parent: any, key: string | null): boolean =>
    (parent?.type === 'LogicalExpression' && key === 'left') ||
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
    if (fn.body.type === 'BlockStatement') for (const s of fn.body.body) visit(s, fn.body, 'body');
    else visit(fn.body, fn, 'body');
    blocks.pop();
    pop();
  };

  function visit(node: any, parent: any, key: string | null): void {
    if (!node || typeof node.type !== 'string') return;
    switch (node.type) {
      case 'Identifier': {
        const scope = scopeOf(node.name);
        if (scope) bindingScopes?.set(node, scope);
        else {
          if (node.name === 'globalThis') {
            const pattern = parent?.type === 'VariableDeclarator' ? parent.id : parent?.left;
            if (pattern?.type === 'ObjectPattern') {
              for (const prop of pattern.properties) {
                if (prop.type === 'RestElement') continue;
                const name = staticName(prop.key, prop.computed);
                if (name)
                  found.push({
                    name,
                    node: prop.key,
                    member: true,
                    guarded: isTested(name) || prop.value.type === 'AssignmentPattern',
                  });
              }
            } else if (parent?.operator === 'in' && key === 'right') {
              const name = staticName(parent.left, true);
              if (name) found.push({ name, node: parent.left, member: true, guarded: true });
            }
          }
          found.push({
            name: node.name,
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
          const name = staticName(node.property, node.computed);
          if (!name) return;
          const guarded =
            (parent?.type === 'UnaryExpression' && parent.operator === 'typeof') ||
            isCondition(parent, key) ||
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
            for (const s of m.body) visit(s, m, 'body');
            pop();
          }
        }
        pop();
        return;
      }
      case 'Program':
      case 'BlockStatement':
      case 'StaticBlock': {
        const names: string[] = [];
        if (node.type === 'Program') hoistVars(node, names, imported);
        lexical(node.body, names, imported);
        push(names);
        blocks.push(node);
        for (const s of node.body) visit(s, node, 'body');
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
          for (const s of c.consequent) visit(s, c, 'consequent');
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
      case 'VariableDeclarator':
        if (node.id.type === 'Identifier') bindingScopes?.set(node.id, scopeOf(node.id.name));
        visitPattern(node.id, node);
        visit(node.init, node, 'init');
        return;
      case 'ConditionalExpression':
        guardedVisit(
          { node: node.test, key: 'test' },
          [
            [node.consequent, 'consequent'],
            [node.alternate, 'alternate'],
          ],
          node,
        );
        return;
      case 'IfStatement':
        guardedVisit(
          { node: node.test, key: 'test' },
          [
            [node.consequent, 'consequent'],
            [node.alternate, 'alternate'],
          ],
          node,
        );
        return;
      case 'LogicalExpression':
        guardedVisit({ node: node.left, key: 'left' }, [[node.right, 'right']], node);
        return;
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
    for (const k in node) {
      if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
      const v = node[k];
      if (Array.isArray(v)) for (const c of v) visit(c, node, k);
      else if (v && typeof v.type === 'string') visit(v, node, k);
    }
  }
  visit(program, null, null);
  return found;
}
