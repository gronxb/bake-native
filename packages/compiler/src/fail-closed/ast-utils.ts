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
  '-webkit-line-clamp',
  'line-clamp',
]);

const encodeInvalidInlineCssVar = (raw: string): string =>
  `__bake_invalid_var__(${JSON.stringify(raw)
    .replaceAll('(', '\\u0028')
    .replaceAll(')', '\\u0029')
    .replaceAll('{', '\\u007b')
    .replaceAll('}', '\\u007d')
    .replaceAll(';', '\\u003b')})`;

function hasInvalidInlineCssSyntax(s: string): boolean {
  if (s.trim() === '') return true;
  let quote = 0;
  const stack: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 10 || c === 13) return true;
    if (quote !== 0) {
      if (c === 92) {
        if (i + 1 >= s.length) return true;
        i++;
        continue;
      }
      if (c === quote) quote = 0;
      continue;
    }
    if (c === 92) {
      if (i + 1 >= s.length) return true;
      i++;
      continue;
    }
    if (c === 47 && s.charCodeAt(i + 1) === 42) {
      const end = s.indexOf('*/', i + 2);
      if (end < 0) return true;
      i = end + 1;
      continue;
    }
    if (c === 34 || c === 39) quote = c;
    else if (c === 123 || c === 125) return true;
    else if (c === 40) stack.push(41);
    else if (c === 91) stack.push(93);
    else if (c === 41 || c === 93) {
      if (stack.pop() !== c) return true;
    } else if (c === 59 && stack.length === 0) return true;
  }
  return quote !== 0 || stack.length > 0;
}

function unwrapExpr(n: any): any {
  while (
    n &&
    (n.type === 'TSAsExpression' ||
      n.type === 'TSSatisfiesExpression' ||
      n.type === 'TSNonNullExpression' ||
      n.type === 'ParenthesizedExpression')
  ) {
    n = n.expression;
  }
  return n;
}

/** Stands for a value the build cannot know. No sheet declares the variable, so the linter treats the value as unknown. */
const UNKNOWN_VALUE = 'var(--bake-computed)';

/** The values an expression can have, as far as its own text shows: both sides of `on ? a : b`, `a ?? b`, `a || b`. */
function valueBranches(node: any): any[] {
  const n = unwrapExpr(node);
  if (n?.type === 'ConditionalExpression') return [...valueBranches(n.consequent), ...valueBranches(n.alternate)];
  if (n?.type === 'LogicalExpression') {
    return n.operator === '&&' ? valueBranches(n.right) : [...valueBranches(n.left), ...valueBranches(n.right)];
  }
  return [n];
}

/** The declaration for one value of a custom property, or null when the value leaves it unset. */
function customPropDecl(name: string, n: any): string | null {
  n = unwrapExpr(n);
  if (!n) return null;
  if (n.type === 'Literal' || (n.type === 'TemplateLiteral' && !n.expressions.length)) {
    const v = lit(n);
    if (v === null || v === '') return null;
    if (typeof v === 'number') {
      return Number.isFinite(v) ? `${name}: ${v}` : `${name}: ${encodeInvalidInlineCssVar(String(v))}`;
    }
    if (typeof v === 'string') {
      return hasInvalidInlineCssSyntax(v) ? `${name}: ${encodeInvalidInlineCssVar(v)}` : `${name}: ${v}`;
    }
    return `${name}: ${encodeInvalidInlineCssVar(String(v))}`;
  }
  if (n.type === 'Identifier') {
    if (n.name === 'undefined') return null;
    if (n.name === 'NaN' || n.name === 'Infinity') return `${name}: ${encodeInvalidInlineCssVar(n.name)}`;
    return `${name}: ${UNKNOWN_VALUE}`;
  }
  if (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+')) {
    if (n.argument?.type === 'Identifier' && n.argument.name === 'Infinity') {
      return `${name}: ${encodeInvalidInlineCssVar(`${n.operator}Infinity`)}`;
    }
    const num = lit(n.argument);
    if (typeof num === 'number') {
      const v = n.operator === '-' ? -num : +num;
      return Number.isFinite(v) ? `${name}: ${v}` : `${name}: ${encodeInvalidInlineCssVar(String(v))}`;
    }
    return `${name}: ${UNKNOWN_VALUE}`;
  }
  if (n.type === 'ObjectExpression') return `${name}: ${encodeInvalidInlineCssVar('[object Object]')}`;
  if (n.type === 'ArrayExpression') return `${name}: ${encodeInvalidInlineCssVar('[array]')}`;
  if (FUNCTION_TYPES.has(n.type)) return `${name}: ${encodeInvalidInlineCssVar('[function]')}`;
  return `${name}: ${UNKNOWN_VALUE}`;
}

const RN_NON_CSS_STYLE_KEYS = new Set([
  'shadowColor',
  'shadowOffset',
  'shadowOffsetX',
  'shadowOffsetY',
  'shadowRadius',
  'shadowOpacity',
  'elevation',
  'borderCurve',
  'filterBlur',
  'backdropBlur',
  'translateX',
  'translateY',
  'scaleX',
  'scaleY',
  'skewX',
  'skewY',
  'transformOriginX',
  'transformOriginY',
  'numberOfLines',
  'lineColor',
  'listItemCount',
  'listItemHeight',
  'listHorizontal',
  'listFlags',
  'gridColumns',
  'gridRows',
  'tintColor',
  'includeFontPadding',
  'textAlignVertical',
  'writingDirection',
  'borderTopStartRadius',
  'borderTopEndRadius',
  'borderBottomStartRadius',
  'borderBottomEndRadius',
]);

function collectStyleCssDecls(node: any, decls: string[], resolve?: (expr: any) => any[], seen = new Set<any>()): void {
  const n = unwrapExpr(node);
  if (!n || seen.has(n)) return;
  seen.add(n);
  if (n.type === 'ObjectExpression') {
    for (const p of n.properties) {
      if (p.type === 'SpreadElement') {
        collectStyleCssDecls(p.argument, decls, resolve, seen);
        continue;
      }
      if (p.type !== 'Property' || p.computed) continue;
      const rawKey = p.key.type === 'Identifier' ? p.key.name : String(lit(p.key));
      if (RN_NON_CSS_STYLE_KEYS.has(rawKey)) continue;
      const name = camelToKebab(rawKey);
      if (name.startsWith('--')) {
        const branches = resolve ? resolve(p.value) : [p.value];
        for (const branch of branches.flatMap(valueBranches)) {
          const decl = customPropDecl(name, branch);
          if (decl && !decls.includes(decl)) decls.push(decl);
        }
        continue;
      }
      if (name === 'filter') {
        // Refused unless it provably draws nothing, so its value counts, not only its name (#574).
        for (const branch of (resolve ? resolve(p.value) : [p.value]).flatMap(valueBranches)) {
          const v = lit(branch);
          const unset = v === null || v === '' || (branch?.type === 'Identifier' && branch.name === 'undefined');
          const decl = `filter: ${typeof v === 'string' && v ? v : unset ? 'initial' : UNKNOWN_VALUE}`;
          if (!decls.includes(decl)) decls.push(decl);
        }
        continue;
      }
      const valNode = unwrapExpr(p.value);
      let v = lit(valNode);
      if (v === undefined && valNode) {
        if (valNode.type === 'Identifier' && (valNode.name === 'NaN' || valNode.name === 'Infinity')) {
          v = valNode.name;
        } else if (valNode.type === 'UnaryExpression' && (valNode.operator === '-' || valNode.operator === '+')) {
          const argNode = unwrapExpr(valNode.argument);
          if (argNode?.type === 'Identifier' && argNode.name === 'Infinity') {
            v = `${valNode.operator}Infinity`;
          } else {
            const arg = lit(argNode);
            if (typeof arg === 'number') v = valNode.operator === '-' ? -arg : +arg;
          }
        }
      }
      if (rawKey === 'pointerEvents' && (v === 'box-none' || v === 'box-only')) continue;
      if (rawKey === 'textAlign' && v === 'auto') continue;
      if (typeof v === 'number' && /(?:^color$|Color$)/.test(rawKey)) continue;
      const fmtVal = (propName: string) => {
        if (typeof v === 'number') return v === 0 || UNITLESS.has(propName) ? String(v) : `${v}px`;
        return typeof v === 'string' ? v : 'initial';
      };
      if (rawKey === 'paddingHorizontal') {
        const fv = fmtVal('padding-left');
        decls.push(`padding-left: ${fv}`, `padding-right: ${fv}`);
      } else if (rawKey === 'paddingVertical') {
        const fv = fmtVal('padding-top');
        decls.push(`padding-top: ${fv}`, `padding-bottom: ${fv}`);
      } else if (rawKey === 'marginHorizontal') {
        const fv = fmtVal('margin-left');
        decls.push(`margin-left: ${fv}`, `margin-right: ${fv}`);
      } else if (rawKey === 'marginVertical') {
        const fv = fmtVal('margin-top');
        decls.push(`margin-top: ${fv}`, `margin-bottom: ${fv}`);
      } else if (rawKey === 'resizeMode') {
        const mapped = v === 'stretch' ? 'fill' : typeof v === 'string' ? v : 'initial';
        decls.push(`object-fit: ${mapped}`);
      } else {
        decls.push(`${name}: ${fmtVal(name)}`);
      }
    }
    return;
  }
  if (n.type === 'ArrayExpression') {
    for (const el of n.elements) {
      if (!el) continue;
      collectStyleCssDecls(el.type === 'SpreadElement' ? el.argument : el, decls, resolve, seen);
    }
    return;
  }
  if (n.type === 'ConditionalExpression') {
    collectStyleCssDecls(n.consequent, decls, resolve, seen);
    collectStyleCssDecls(n.alternate, decls, resolve, seen);
    return;
  }
  if (n.type === 'LogicalExpression') {
    if (n.operator === '&&') collectStyleCssDecls(n.right, decls, resolve, seen);
    else if (n.operator === '||' || n.operator === '??') {
      collectStyleCssDecls(n.left, decls, resolve, seen);
      collectStyleCssDecls(n.right, decls, resolve, seen);
    }
    return;
  }
  if ((n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression') && n.body) {
    if (n.body.type !== 'BlockStatement') collectStyleCssDecls(n.body, decls, resolve, seen);
    return;
  }
  const s = lit(n);
  if (typeof s === 'string' && s.trim()) decls.push(s.trim().replace(/;+$/, ''));
}

/** CSS text for a style binding value (object, array, conditional, Pressable fn, or string literal), declarations whose value is not literal checked by name only; a custom property or `filter` the build cannot know is passed on as unknown. */
export function styleCss(node: any, resolve?: (expr: any) => any[]): string | null {
  const decls: string[] = [];
  collectStyleCssDecls(node, decls, resolve);
  return decls.length ? `x { ${decls.join('; ')} }` : null;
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
