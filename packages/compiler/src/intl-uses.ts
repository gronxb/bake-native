import { isFeatureTestPosition } from './fail-closed/binding-utils.ts';
import { deadBranches, walkLive } from './fail-closed/dead-branches.ts';
import { freeReferences, staticPropName } from './fail-closed/scope.ts';
import { unwrapExpr } from './fail-closed/guards.ts';
import { HERMES_INTL } from './intl.ts';

// How a program uses the global `Intl`. It reads the bundled chunks, after unused code is gone.

const GLOBALS = new Set(['globalThis', 'global', 'self', 'window']);
const RANGE_METHODS = new Set(['formatRange', 'formatRangeToParts']);

export interface IntlUse {
  name: string;
  start: number;
}

export interface IntlReport {
  /** Members read by name and without a feature test, the built-in ones included. */
  members: IntlUse[];
  /** Where `Intl` goes somewhere the build cannot follow, so any member may be read. */
  unknown: { start: number }[];
  /** `formatRange` and `formatRangeToParts` of a formatter, unless that very method is tested first. */
  ranges: IntlUse[];
  /** The same methods, untested, of an object the build does not know: a parameter, a field, a call's result. */
  hiddenRanges: { start: number }[];
}

const reports = new WeakMap<object, IntlReport>();

export function intlReport(program: any): IntlReport {
  let report = reports.get(program);
  if (!report) reports.set(program, (report = analyze(program)));
  return report;
}

/**
 * The Intl members a program reads, without Hermes' own ones by default: `Intl.PluralRules`,
 * `Intl['Segmenter']`, `const { ListFormat } = Intl`, `Reflect.get(Intl, 'Locale')`, and the same
 * through a variable that is never reassigned. Feature tests (`typeof Intl.PluralRules`,
 * `'Segmenter' in Intl`), code behind them, and dead template branches do not count.
 */
export function intlUses(program: any, includeBuiltins = false): IntlUse[] {
  const { members } = intlReport(program);
  return includeBuiltins ? members : members.filter(({ name }) => !HERMES_INTL.has(name));
}

function analyze(program: any): IntlReport {
  const report: IntlReport = { members: [], unknown: [], ranges: [], hiddenRanges: [] };
  const dead = deadBranches(program);
  const scopes = new WeakMap<any, Set<string> | undefined>();
  const guardedPaths = new WeakMap<any, Set<string>>();
  const free = new Set(
    freeReferences(program, undefined, scopes, guardedPaths)
      .filter((r) => !r.member)
      .map((r) => r.node.start),
  );

  // Variables with one value for their whole life.
  const values = new Map<Set<string>, Map<string, any>>();
  const written: any[] = [];
  walkLive(
    program,
    (n) => {
      if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier' && n.init) {
        const scope = scopes.get(n.id);
        if (!scope) return;
        if (!values.has(scope)) values.set(scope, new Map());
        const names = values.get(scope)!;
        if (names.has(n.id.name)) written.push(n.id);
        else names.set(n.id.name, n.init);
      } else if (n.type === 'AssignmentExpression' || n.type === 'ForInStatement' || n.type === 'ForOfStatement') {
        written.push(...targets(n.left));
      } else if (n.type === 'UpdateExpression') written.push(...targets(n.argument));
    },
    dead,
  );
  for (const id of written) values.get(scopes.get(id)!)?.delete(id.name);

  const resolve = (node: any): any => {
    let cur = unwrapExpr(node);
    const seen = new Set<any>();
    while (cur?.type === 'Identifier' && !seen.has(cur)) {
      seen.add(cur);
      const scope = scopes.get(cur);
      const next = scope && values.get(scope)?.get(cur.name);
      if (!next) break;
      cur = unwrapExpr(next);
    }
    return cur;
  };
  const isGlobalObject = (node: any): boolean => {
    const n = resolve(node);
    return n?.type === 'Identifier' && GLOBALS.has(n.name) && free.has(n.start);
  };
  /** `Intl`, `globalThis.Intl`, a variable that holds it, or `test ? Intl : other`. */
  const isIntl = (node: any, depth = 0): boolean => {
    const n = resolve(node);
    if (!n || depth > 4) return false;
    if (n.type === 'Identifier') return n.name === 'Intl' && free.has(n.start);
    if (n.type === 'MemberExpression')
      return staticPropName(n.property, n.computed) === 'Intl' && isGlobalObject(n.object);
    if (n.type === 'ConditionalExpression') return isIntl(n.consequent, depth + 1) || isIntl(n.alternate, depth + 1);
    if (n.type === 'LogicalExpression') return isIntl(n.right, depth + 1) || isIntl(n.left, depth + 1);
    return false;
  };
  const nameOf = (key: any, computed: boolean): string | undefined =>
    staticPropName(key, computed) ?? (computed ? staticPropName(resolve(key), true) : undefined);
  const isReflectGet = (n: any): boolean =>
    n.type === 'CallExpression' &&
    n.callee?.type === 'MemberExpression' &&
    n.callee.object?.name === 'Reflect' &&
    free.has(n.callee.object.start) &&
    staticPropName(n.callee.property, n.callee.computed) === 'get';
  /** The API that made a formatter: `new Intl.DateTimeFormat()`, `Intl.NumberFormat()`, or a variable that holds one. */
  const formatterApi = (node: any): string | undefined => {
    const made = resolve(node);
    if (made?.type !== 'NewExpression' && made?.type !== 'CallExpression') return;
    const api = resolve(made.callee);
    if (api?.type !== 'MemberExpression' || !isIntl(api.object)) return;
    const name = nameOf(api.property, api.computed);
    return name === 'DateTimeFormat' || name === 'NumberFormat' ? name : undefined;
  };
  /** Behind a test of this very method, on this variable or on the prototype. */
  const rangeTested = (node: any, receiver: any, api: string, method: string): boolean => {
    const paths = guardedPaths.get(node);
    if (!paths) return false;
    if (paths.has(`Intl.${api}.prototype.${method}`)) return true;
    for (let n = unwrapExpr(receiver), i = 0; n?.type === 'Identifier' && i < 5; i++) {
      if (paths.has(`${n.name}.${method}`)) return true;
      n = unwrapExpr(values.get(scopes.get(n)!)?.get(n.name));
    }
    return false;
  };
  /** Of an object whose origin is not in sight, and without a test of this method on the same path. */
  const isHiddenRange = (node: any, method: string): boolean => {
    const origin = resolve(node.object);
    if (!['Identifier', 'MemberExpression', 'CallExpression'].includes(origin?.type)) return false;
    const path = pathOf(node.object);
    return !path || !guardedPaths.get(node)?.has(`${path}.${method}`);
  };
  // Every operand of a condition is a test: `typeof Intl !== 'undefined' && Intl.PluralRules`.
  const tests = new WeakSet<object>();
  const markTests = (node: any): void => {
    const n = unwrapExpr(node);
    if (n?.type !== 'LogicalExpression') return;
    for (const side of [n.left, n.right]) {
      tests.add(unwrapExpr(side));
      markTests(side);
    }
  };
  const isTest = (node: any, parent: any): boolean => tests.has(node) || isFeatureTestPosition(node, parent);
  const member = (name: string, start: number, node: any): void => {
    if (!guardedPaths.get(node)?.has(`Intl.${name}`)) report.members.push({ name, start });
  };

  /** What `parent` does with `node`, which is `Intl`. Members are recorded by the walk itself. */
  const isFollowed = (node: any, parent: any): boolean => {
    switch (parent?.type) {
      case 'MemberExpression':
        return parent.object !== node || nameOf(parent.property, parent.computed) !== undefined;
      case 'VariableDeclarator': {
        if (parent.init !== node) return true;
        if (parent.id.type === 'ObjectPattern')
          return parent.id.properties.every(
            (p: any) => p.type === 'Property' && nameOf(p.key, p.computed) !== undefined,
          );
        return parent.id.type === 'Identifier' && !!values.get(scopes.get(parent.id)!)?.has(parent.id.name);
      }
      case 'CallExpression':
        return isReflectGet(parent) && parent.arguments[0] === node && !!nameOf(parent.arguments[1], true);
      case 'AssignmentExpression':
        return parent.left === node;
      // The whole expression is `Intl` too, and is judged by what happens to it.
      case 'ConditionalExpression':
      case 'LogicalExpression':
      case 'ParenthesizedExpression':
      case 'ChainExpression':
      case 'ExpressionStatement':
        return true;
      default:
        return isTest(node, parent);
    }
  };

  const unknown = new Set<number>();
  walkLive(
    program,
    (node, parent) => {
      if (node.type === 'IfStatement' || node.type === 'ConditionalExpression' || node.type === 'WhileStatement')
        markTests(node.test);
      else if (node.type === 'UnaryExpression' && node.operator === '!') markTests(node.argument);
      else if (node.type === 'LogicalExpression') markTests(node.left);
      const bound = node.type === 'Identifier' && (scopes.get(node) || free.has(node.start));
      const composite =
        node.type === 'MemberExpression' || node.type === 'ConditionalExpression' || node.type === 'LogicalExpression';
      if ((bound || composite) && isIntl(node) && !isFollowed(node, parent)) unknown.add(node.start);

      if (node.type === 'MemberExpression') {
        const name = nameOf(node.property, node.computed);
        if (!name) return;
        if (isIntl(node.object)) {
          if (!isTest(node, parent)) member(name, node.property.start, node);
        } else if (RANGE_METHODS.has(name) && !isTest(node, parent)) {
          const api = formatterApi(node.object);
          if (api) {
            if (!rangeTested(node, node.object, api, name))
              report.ranges.push({ name: `${api}.${name}`, start: node.property.start });
          } else if (parent?.type === 'CallExpression' && parent.callee === node && isHiddenRange(node, name))
            report.hiddenRanges.push({ start: node.property.start });
        }
      } else if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && isIntl(node.init)) {
        for (const p of node.id.properties) {
          if (p.type !== 'Property' || p.value?.type === 'AssignmentPattern') continue;
          const name = nameOf(p.key, p.computed);
          if (name) member(name, p.key.start, node);
        }
      } else if (isReflectGet(node) && isIntl(node.arguments[0])) {
        const name = nameOf(node.arguments[1], true);
        if (name) member(name, node.arguments[1].start, node);
      }
    },
    dead,
  );
  report.unknown = [...unknown].map((start) => ({ start }));
  return report;
}

/** `a.b.c` as text, when every step is a plain name. */
function pathOf(node: any): string | undefined {
  const n = unwrapExpr(node);
  if (n?.type === 'Identifier') return n.name;
  if (n?.type === 'ThisExpression') return 'this';
  if (n?.type !== 'MemberExpression') return;
  const object = pathOf(n.object);
  const name = staticPropName(n.property, n.computed);
  return object && name ? `${object}.${name}` : undefined;
}

/** The variables an assignment writes. */
function targets(pattern: any): any[] {
  switch (pattern?.type) {
    case 'Identifier':
      return [pattern];
    case 'ObjectPattern':
      return pattern.properties.flatMap((p: any) => targets(p.type === 'RestElement' ? p.argument : p.value));
    case 'ArrayPattern':
      return pattern.elements.flatMap(targets);
    case 'AssignmentPattern':
      return targets(pattern.left);
    case 'RestElement':
      return targets(pattern.argument);
    default:
      return [];
  }
}
