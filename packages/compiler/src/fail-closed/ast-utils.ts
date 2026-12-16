// Shared AST literal, traversal, and inline style helpers for fail-closed checks.

export const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

export const lit = (n: any): any =>
  n?.type === 'Literal'
    ? n.value
    : n?.type === 'TemplateLiteral' && !n.expressions.length
      ? n.quasis[0].value.cooked
      : undefined;

/** Plain value of a literal AST (objects / arrays of literals), else undefined. */
export function value(n: any): any {
  if (!n) return undefined;
  if (n.type === 'Literal' || n.type === 'TemplateLiteral') return lit(n);
  if (n.type === 'UnaryExpression' && n.operator === '-' && typeof lit(n.argument) === 'number')
    return -lit(n.argument);
  if (n.type === 'ArrayExpression') {
    const a = n.elements.map(value);
    return a.includes(undefined) ? undefined : a;
  }
  if (n.type === 'ObjectExpression') {
    const o: Record<string, any> = {};
    for (const p of n.properties) {
      if (p.type !== 'Property' || p.computed) return undefined;
      const k = p.key.type === 'Identifier' ? p.key.name : lit(p.key);
      const v = value(p.value);
      if (v === undefined) return undefined;
      o[k] = v;
    }
    return o;
  }
  return undefined;
}

/** Static ESTree/TS/JSX child-key table avoiding polymorphic `for..in` enumeration during AST walks. */
export const VISITOR_KEYS: Record<string, readonly string[]> = Object.freeze({
  Program: ['body'],
  BlockStatement: ['body'],
  StaticBlock: ['body'],
  ExpressionStatement: ['expression'],
  EmptyStatement: [],
  DebuggerStatement: [],
  WithStatement: ['object', 'body'],
  ReturnStatement: ['argument'],
  LabeledStatement: ['body'],
  BreakStatement: [],
  ContinueStatement: [],
  IfStatement: ['test', 'consequent', 'alternate'],
  SwitchStatement: ['discriminant', 'cases'],
  SwitchCase: ['test', 'consequent'],
  ThrowStatement: ['argument'],
  TryStatement: ['block', 'handler', 'finalizer'],
  CatchClause: ['param', 'body'],
  WhileStatement: ['test', 'body'],
  DoWhileStatement: ['body', 'test'],
  ForStatement: ['init', 'test', 'update', 'body'],
  ForInStatement: ['left', 'right', 'body'],
  ForOfStatement: ['left', 'right', 'body'],
  FunctionDeclaration: ['id', 'params', 'body'],
  FunctionExpression: ['id', 'params', 'body'],
  ArrowFunctionExpression: ['params', 'body'],
  VariableDeclaration: ['declarations'],
  VariableDeclarator: ['id', 'init'],
  ClassDeclaration: ['id', 'superClass', 'body'],
  ClassExpression: ['id', 'superClass', 'body'],
  ClassBody: ['body'],
  MethodDefinition: ['key', 'value'],
  PropertyDefinition: ['key', 'value'],
  AccessorProperty: ['key', 'value'],
  Identifier: [],
  PrivateIdentifier: [],
  Literal: [],
  ThisExpression: [],
  Super: [],
  MetaProperty: [],
  ArrayExpression: ['elements'],
  ObjectExpression: ['properties'],
  Property: ['key', 'value'],
  SpreadElement: ['argument'],
  SequenceExpression: ['expressions'],
  UnaryExpression: ['argument'],
  UpdateExpression: ['argument'],
  BinaryExpression: ['left', 'right'],
  AssignmentExpression: ['left', 'right'],
  LogicalExpression: ['left', 'right'],
  ConditionalExpression: ['test', 'consequent', 'alternate'],
  CallExpression: ['callee', 'arguments'],
  NewExpression: ['callee', 'arguments'],
  MemberExpression: ['object', 'property'],
  ChainExpression: ['expression'],
  AwaitExpression: ['argument'],
  YieldExpression: ['argument'],
  TemplateLiteral: ['expressions'],
  TaggedTemplateExpression: ['tag', 'quasi'],
  TemplateElement: [],
  ImportExpression: ['source', 'options'],
  ParenthesizedExpression: ['expression'],
  ObjectPattern: ['properties'],
  ArrayPattern: ['elements'],
  RestElement: ['argument'],
  AssignmentPattern: ['left', 'right'],
  ImportDeclaration: ['specifiers', 'source'],
  ImportSpecifier: [],
  ImportDefaultSpecifier: [],
  ImportNamespaceSpecifier: [],
  ExportNamedDeclaration: ['declaration', 'specifiers', 'source'],
  ExportDefaultDeclaration: ['declaration'],
  ExportAllDeclaration: ['source'],
  ExportSpecifier: [],
  JSXElement: ['openingElement', 'children', 'closingElement'],
  JSXFragment: ['openingFragment', 'children', 'closingFragment'],
  JSXOpeningElement: ['name', 'attributes'],
  JSXClosingElement: ['name'],
  JSXOpeningFragment: [],
  JSXClosingFragment: [],
  JSXAttribute: ['name', 'value'],
  JSXSpreadAttribute: ['argument'],
  JSXExpressionContainer: ['expression'],
  JSXSpreadChild: ['expression'],
  JSXText: [],
  JSXEmptyExpression: [],
  JSXIdentifier: [],
  JSXMemberExpression: ['object', 'property'],
  JSXNamespacedName: ['namespace', 'name'],
  TSAsExpression: ['expression'],
  TSSatisfiesExpression: ['expression'],
  TSNonNullExpression: ['expression'],
  TSTypeAssertion: ['expression'],
  TSInstantiationExpression: ['expression'],
});

export function walkAst(node: any, visit: (node: any, parent: any) => void, parent: any = null): void {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  const keys = VISITOR_KEYS[node.type];
  if (keys !== undefined) {
    for (let i = 0; i < keys.length; i++) {
      const v = node[keys[i]];
      if (!v) continue;
      if (Array.isArray(v)) {
        for (let j = 0; j < v.length; j++) walkAst(v[j], visit, node);
      } else if (typeof v.type === 'string') {
        walkAst(v, visit, node);
      }
    }
    return;
  }
  for (const k in node) {
    if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
    const v = node[k];
    if (Array.isArray(v)) for (let j = 0; j < v.length; j++) walkAst(v[j], visit, node);
    else if (v && typeof v.type === 'string') walkAst(v, visit, node);
  }
}

/** The text a string expression starts with, when the build can see it: a literal, the first
 *  part of a template literal, or the left end of a `+` chain. */
export function literalPrefix(node: any): string {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral') return node.quasis[0]?.value.cooked ?? '';
  if (node?.type === 'BinaryExpression' && node.operator === '+') return literalPrefix(node.left);
  return '';
}

export const isPlanCall = (n: any): boolean =>
  n?.type === 'CallExpression' &&
  n.arguments.length === 2 &&
  lit(n.arguments[0]) === 'native' &&
  n.arguments[1].type === 'ObjectExpression' &&
  n.arguments[1].properties.some((p: any) => p.key && (p.key.name ?? p.key.value) === 'kind');

export const isPropsCall = (n: any): boolean =>
  n?.type === 'CallExpression' &&
  n.arguments[0]?.type === 'ArrayExpression' &&
  n.arguments[0].elements.length > 0 &&
  n.arguments[0].elements.every(
    (e: any) => e?.type === 'ArrayExpression' && ['set', 'spread'].includes(lit(e.elements[0])),
  );

const camelToKebab = (k: string): string =>
  k.startsWith('--') ? k : k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()).replace(/^(webkit|moz|ms)-/, '-$1-');

const UNITLESS = new Set([
  'opacity',
  'z-index',
  'flex',
  'flex-grow',
  'flex-shrink',
  'order',
  'font-weight',
  'line-height',
  'zoom',
  'fill-opacity',
  'stroke-opacity',
  'animation-iteration-count',
]);

/** CSS text for a style binding value (object or string literal), declarations whose value is not literal checked by name only. */
export function styleCss(node: any): string | null {
  if (node?.type === 'ObjectExpression') {
    const decls: string[] = [];
    for (const p of node.properties) {
      if (p.type !== 'Property' || p.computed) continue;
      const name = camelToKebab(p.key.type === 'Identifier' ? p.key.name : String(lit(p.key)));
      if (name.startsWith('--')) continue;
      let v = lit(p.value);
      if (typeof v === 'number') v = v === 0 || UNITLESS.has(name) ? String(v) : `${v}px`;
      decls.push(`${name}: ${typeof v === 'string' ? v : 'initial'}`);
    }
    return decls.length ? `x { ${decls.join('; ')} }` : null;
  }
  const s = lit(node);
  return typeof s === 'string' && s.trim() ? `x { ${s} }` : null;
}

// A bundle declaration that creates a signal handle: the compiler's signal declarations
// (`__signalAt(...)`, `__derivedAt(...)`), `useSignal$(...)`, or `scope.signal$(...)`.
// `action$` returns a plain function, which stays a valid handler.
export function isSignalHandleInit(init: any): boolean {
  while (init && (init.type === 'ParenthesizedExpression' || init.type === 'SequenceExpression'))
    init = init.type === 'SequenceExpression' ? init.expressions.at(-1) : init.expression;
  if (init?.type !== 'CallExpression') return false;
  const callee = init.callee;
  const name =
    callee.type === 'Identifier'
      ? callee.name
      : callee.type === 'MemberExpression' && !callee.computed
        ? callee.property.name
        : null;
  return (
    typeof name === 'string' &&
    /(?:__signalAt|__derivedAt|__queryAt|^signal\$|^derived\$|^query\$|^useSignal\$)$/.test(
      name.replace(/^_\$/, '').replace(/\$\d+$/, ''),
    )
  );
}
