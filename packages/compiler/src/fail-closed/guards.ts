// Pure polarity-aware feature-guard extraction and control-flow exit detection.
// Separated from lexical scope walking so guard logic can be unit-tested in isolation.
import { lit } from './ast-utils.ts';

export interface GuardSets {
  whenTrue: Set<string>;
  whenFalse: Set<string>;
}

const EMPTY_GUARDS: GuardSets = { whenTrue: new Set(), whenFalse: new Set() };

export function unwrapExpr(node: any): any {
  while (
    node &&
    (node.type === 'ParenthesizedExpression' ||
      node.type === 'ChainExpression' ||
      node.type === 'TSAsExpression' ||
      node.type === 'TSNonNullExpression' ||
      node.type === 'TSSatisfiesExpression')
  ) {
    node = node.expression;
  }
  return node;
}

export function staticPropName(key: any, computed: boolean): string | undefined {
  if (!key) return undefined;
  if (!computed && key.type === 'Identifier') return key.name;
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
  if (key.type === 'TemplateLiteral' && !key.expressions.length) return key.quasis[0]?.value?.cooked;
  return undefined;
}

function unionSets(a: Set<string>, b: Set<string>): Set<string> {
  if (!a.size) return new Set(b);
  if (!b.size) return new Set(a);
  const out = new Set(a);
  for (const x of b) out.add(x);
  return out;
}

function intersectSets(a: Set<string>, b: Set<string>): Set<string> {
  if (!a.size || !b.size) return new Set();
  const out = new Set<string>();
  for (const x of a) if (b.has(x)) out.add(x);
  return out;
}

const EXIT_STATEMENTS = new Set(['ReturnStatement', 'ThrowStatement', 'BreakStatement', 'ContinueStatement']);

/** True when a statement unconditionally exits control flow (for early-return guard propagation). */
export function alwaysExits(stmt: any): boolean {
  if (!stmt) return false;
  if (EXIT_STATEMENTS.has(stmt.type)) return true;
  if (stmt.type === 'BlockStatement') {
    const body = stmt.body ?? [];
    return body.some((s: any) => alwaysExits(s));
  }
  if (stmt.type === 'IfStatement' && stmt.alternate) {
    return alwaysExits(stmt.consequent) && alwaysExits(stmt.alternate);
  }
  return false;
}

/** `null`, or `undefined`, which the bundler writes as `void 0`. */
export function isNullishNode(node: any): boolean {
  const n = unwrapExpr(node);
  return (
    (n?.type === 'Literal' && n.value === null) ||
    (n?.type === 'Identifier' && n.name === 'undefined') ||
    (n?.type === 'UnaryExpression' && n.operator === 'void')
  );
}

/**
 * A comparison of `typeof X` with a text, on either side: `typeof X !== 'undefined'`. A minifier writes that as
 * `typeof X < "u"`: of all answers of `typeof`, only "undefined" sorts after "u". That holds for no other text.
 */
export function typeofTest(node: any): { argument: any; text: string; equal: boolean } | undefined {
  const n = unwrapExpr(node);
  if (n?.type !== 'BinaryExpression') return;
  const [left, right] = [unwrapExpr(n.left), unwrapExpr(n.right)];
  const swapped = right?.type === 'UnaryExpression' && right.operator === 'typeof';
  const [question, text] = swapped ? [right, lit(left)] : [left, lit(right)];
  if (question?.type !== 'UnaryExpression' || question.operator !== 'typeof' || typeof text !== 'string') return;
  const { argument } = question;
  if (/^[!=]==?$/.test(n.operator)) return { argument, text, equal: n.operator.startsWith('=') };
  if (text === 'u' && (n.operator === '<' || n.operator === '>'))
    return { argument, text: 'undefined', equal: (n.operator === '>') !== swapped };
}

/**
 * Polarity-aware feature-guard extraction for a condition expression.
 * Returns `{ whenTrue, whenFalse }`: the set of global names (e.g. `window`) or dotted global
 * member paths (e.g. `performance.mark`, `Intl.PluralRules`) that are known to exist when the
 * condition evaluates to truthy (`whenTrue`) or falsy (`whenFalse`).
 */
export function conditionGuards(
  expr: any,
  isGlobalObj: (node: any) => boolean,
  resolveAlias?: (id: any) => any,
  depth = 0,
): GuardSets {
  if (!expr || depth > 8) return EMPTY_GUARDS;
  const n = unwrapExpr(expr);
  if (!n) return EMPTY_GUARDS;

  if (n.type === 'Identifier' && resolveAlias) {
    const init = resolveAlias(n);
    if (init) return conditionGuards(init, isGlobalObj, resolveAlias, depth + 1);
  }

  const featurePath = (target: any, aliasDepth = 0): string | null => {
    const t = unwrapExpr(target);
    if (!t) return null;
    if (t.type === 'Identifier') {
      if (isGlobalObj(t)) return null;
      if (resolveAlias && aliasDepth < 4) {
        const init = resolveAlias(t);
        if (init) {
          const resolved = featurePath(init, aliasDepth + 1);
          if (resolved) return resolved;
        }
      }
      return t.name;
    }
    if (t.type === 'MemberExpression') {
      const prop = staticPropName(t.property, t.computed);
      if (!prop) return null;
      if (isGlobalObj(t.object)) return prop;
      const base = featurePath(t.object, aliasDepth);
      return base ? `${base}.${prop}` : null;
    }
    return null;
  };

  if (n.type === 'UnaryExpression' && n.operator === '!') {
    const inner = conditionGuards(n.argument, isGlobalObj, resolveAlias, depth + 1);
    return { whenTrue: inner.whenFalse, whenFalse: inner.whenTrue };
  }

  if (n.type === 'CallExpression' && n.callee?.type === 'Identifier' && n.callee.name === 'Boolean') {
    return conditionGuards(n.arguments?.[0], isGlobalObj, resolveAlias, depth + 1);
  }

  if (n.type === 'LogicalExpression') {
    const l = conditionGuards(n.left, isGlobalObj, resolveAlias, depth + 1);
    const r = conditionGuards(n.right, isGlobalObj, resolveAlias, depth + 1);
    if (n.operator === '&&') {
      return {
        whenTrue: unionSets(l.whenTrue, r.whenTrue),
        whenFalse: intersectSets(l.whenFalse, r.whenFalse),
      };
    }
    if (n.operator === '||') {
      return {
        whenTrue: intersectSets(l.whenTrue, r.whenTrue),
        whenFalse: unionSets(l.whenFalse, r.whenFalse),
      };
    }
    return EMPTY_GUARDS;
  }

  if (n.type === 'BinaryExpression') {
    if (n.operator === 'in') {
      const key = staticPropName(n.left, true);
      if (!key) return EMPTY_GUARDS;
      if (isGlobalObj(n.right)) return { whenTrue: new Set([key]), whenFalse: new Set() };
      const owner = featurePath(n.right);
      if (owner) return { whenTrue: new Set([`${owner}.${key}`]), whenFalse: new Set() };
      return EMPTY_GUARDS;
    }

    const question = typeofTest(n);
    if (question) {
      const path = featurePath(question.argument);
      if (!path) return EMPTY_GUARDS;
      const names = new Set<string>([path]);
      const exists = (question.text === 'undefined') !== question.equal;
      return exists ? { whenTrue: names, whenFalse: new Set() } : { whenTrue: new Set(), whenFalse: names };
    }

    if (/^[!=]==?$/.test(n.operator)) {
      const isEq = n.operator.startsWith('=');
      const matchNullish = (a: any, b: any): GuardSets | null => {
        if (!isNullishNode(b)) return null;
        let ua = unwrapExpr(a);
        // A variable may be compared; a bare global throws there when it is missing.
        for (let i = 0; i < 4 && ua?.type === 'Identifier'; i++) ua = unwrapExpr(resolveAlias?.(ua));
        if (ua?.type !== 'MemberExpression') return null;
        const path = featurePath(ua);
        if (!path) return null;
        const names = new Set<string>([path]);
        return isEq ? { whenTrue: new Set(), whenFalse: names } : { whenTrue: names, whenFalse: new Set() };
      };
      const nullish = matchNullish(n.left, n.right) ?? matchNullish(n.right, n.left);
      if (nullish) return nullish;
    }
    return EMPTY_GUARDS;
  }

  if (n.type === 'MemberExpression') {
    const path = featurePath(n);
    if (path) {
      const parts = path.split('.');
      const names = new Set<string>();
      for (let i = 1; i <= parts.length; i++) names.add(parts.slice(0, i).join('.'));
      return { whenTrue: names, whenFalse: new Set() };
    }
  }

  return EMPTY_GUARDS;
}
