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

export function walkAst(node: any, visit: (node: any, parent: any) => void, parent: any = null): void {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  for (const k in node) {
    if (k === 'type' || k === 'start' || k === 'end') continue;
    const v = node[k];
    if (Array.isArray(v)) for (const c of v) walkAst(c, visit, node);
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
