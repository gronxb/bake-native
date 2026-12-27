// The names a scope declares: patterns, hoisted `var`s, lexical declarations, functions and loops.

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
export function hoistVars(node: any, vars: string[], imported?: Set<any>): void {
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
export function lexical(body: any[] | null | undefined, names: string[], imported?: Set<any>): void {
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

/** The names that the parameters of a function see: a default does not see the declarations of the body. */
export function parameterNames(fn: any): string[] {
  const names = ['arguments'];
  if (fn.type === 'FunctionExpression' && fn.id) names.push(fn.id.name);
  for (const p of fn.params) patternNames(p, names);
  return names;
}

/** The names the scope of a function declares: its parameters and the declarations of its body. */
export function functionNames(fn: any, imported?: Set<any>): string[] {
  const names = parameterNames(fn);
  if (fn.body.type === 'BlockStatement') {
    hoistVars(fn.body, names, imported);
    lexical(fn.body.body, names, imported);
  }
  return names;
}

/** The names a program or a block declares. */
export function blockNames(node: any, imported?: Set<any>): string[] {
  const names: string[] = [];
  if (node.type !== 'BlockStatement') hoistVars(node, names, imported);
  lexical(node.body, names, imported);
  return names;
}

/** The names the cases of a switch declare. */
export function switchNames(node: any): string[] {
  const names: string[] = [];
  for (const c of node.cases) lexical(c.consequent, names);
  return names;
}

/** The names the head of a `for` loop declares. */
export function loopNames(node: any): string[] {
  const names: string[] = [];
  const init = node.init ?? node.left;
  if (init?.type === 'VariableDeclaration' && init.kind !== 'var')
    for (const d of init.declarations) patternNames(d.id, names);
  return names;
}
