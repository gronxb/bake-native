// CSS an app hands to the native engine while it runs. The build cannot check it, so app code and
// its dependencies may not: only the compiler's own output registers a component's `<style>`.
// This file reads one module: which values it gets from where, and which of them could add a
// stylesheet. The build follows them through the app's other files to the package that makes them.
import { staticPropName, unwrapExpr } from '../fail-closed/guards.ts';

/** A value of another module: `name` of `source`, or something made from it. `*` is the whole
 *  module. A `null` source is the host's global. */
export interface ValueOrigin {
  source: string | null;
  name: string;
}

/** A place that adds a stylesheet if its value comes from BakeNative. */
export interface StylesheetUse {
  subject: string;
  start: number;
  from: ValueOrigin;
}

export interface StylesheetLinks {
  uses: StylesheetUse[];
  /** What the module exports by name; `null` for a value of its own. */
  exports: Map<string, ValueOrigin | null>;
  /** The sources of its `export * from`. */
  stars: string[];
}

/** The functions of BakeNative's packages that add a stylesheet to a native screen. */
export const STYLESHEET_FUNCTIONS: ReadonlySet<string> = new Set(['registerUniversalStyles', 'sendStyles']);
/** The function whose result has `addStylesheet`. */
export const SESSION_FUNCTION = 'createSignalSession';

const HOST: ValueOrigin = { source: null, name: '__bn' };
const GLOBAL_OBJECTS = new Set(['globalThis', 'global', 'self', 'window']);

/** A cheap first answer: false means the module has no use to follow. */
export const mayRegisterStylesheet = (code: string): boolean =>
  /\b(?:registerUniversalStyles|sendStyles|addStylesheet)\b/.test(code) ||
  (code.includes('__bn') && /\bstylesheet\b/.test(code));

export const runtimeStylesheetMessage = (subject: string): string =>
  `\`${subject}\` is not supported in an app on native targets: the build cannot check CSS that is added while the app runs. Instead: import the stylesheet (import './styles.css') or write a component <style> (css-runtime-stylesheet).`;

type Value = () => ValueOrigin | null;
/** The names a function or a block declares. */
interface Scope {
  names: Map<string, Value>;
  parent: Scope | null;
  /** `var` lands in the nearest one of these. */
  isFunction: boolean;
}

const nothing: Value = () => null;
const isFunction = (node: any) => /^(?:Arrow)?Function/.test(node.type);
const opensScope = (node: any) =>
  isFunction(node) ||
  /^(?:Program|BlockStatement|StaticBlock|JSXCodeBlock|CatchClause|For\w*Statement|SwitchStatement)$/.test(node.type);

/**
 * Follows a value by its name through the module: imports, `import()`, `require`, destructuring,
 * assignments and `.then(…)`. It does not follow one through a function's parameters or result, an
 * object the module builds, or a property name made at run time.
 */
export function stylesheetLinks(program: any): StylesheetLinks {
  const uses: StylesheetUse[] = [];
  const exports: StylesheetLinks['exports'] = new Map();
  const stars: string[] = [];
  const members: { node: any; scope: Scope }[] = [];
  const exported: { name: string; value: Value }[] = [];
  const patterns: { key: any; subject: string; value: Value }[] = [];
  const busy = new Set<Value>();

  const read = (value: Value): ValueOrigin | null => {
    if (busy.has(value)) return null;
    busy.add(value);
    try {
      return value();
    } finally {
      busy.delete(value);
    }
  };
  const lookup = (name: string, scope: Scope | null): Value | undefined => {
    for (; scope; scope = scope.parent) if (scope.names.has(name)) return scope.names.get(name);
    return undefined;
  };
  const property = (from: ValueOrigin | null, name: string | undefined): ValueOrigin | null =>
    from?.name === '*' && name !== undefined ? { ...from, name } : from;

  const origin = (expression: any, scope: Scope): ValueOrigin | null => {
    const node = unwrapExpr(expression);
    switch (node?.type) {
      case 'Identifier': {
        const value = lookup(node.name, scope);
        return value ? read(value) : node.name === '__bn' ? HOST : null;
      }
      case 'MemberExpression': {
        const name = staticPropName(node.property, node.computed);
        const object = unwrapExpr(node.object);
        if (name === '__bn' && GLOBAL_OBJECTS.has(object.name) && !lookup(object.name, scope)) return HOST;
        return property(origin(object, scope), name);
      }
      case 'AwaitExpression':
        return origin(node.argument, scope);
      case 'ImportExpression':
        return whole(node.source);
      case 'CallExpression':
        if (node.callee.type === 'Identifier' && node.callee.name === 'require' && !lookup('require', scope))
          return whole(node.arguments[0]);
        return origin(node.callee, scope);
      case 'LogicalExpression':
        return origin(node.left, scope) ?? origin(node.right, scope);
      case 'ConditionalExpression':
        return origin(node.consequent, scope) ?? origin(node.alternate, scope);
      default:
        return null;
    }
  };
  const whole = (source: any): ValueOrigin | null => {
    const name = staticPropName(source, true);
    return name === undefined ? null : { source: name, name: '*' };
  };

  const bind = (pattern: any, value: Value, scope: Scope): void => {
    switch (pattern?.type) {
      case 'Identifier':
        scope.names.set(pattern.name, value);
        break;
      case 'AssignmentPattern':
        bind(pattern.left, value, scope);
        break;
      case 'RestElement':
        bind(pattern.argument, value, scope);
        break;
      case 'ArrayPattern':
        for (const element of pattern.elements) bind(element, nothing, scope);
        break;
      case 'ObjectPattern':
        for (const entry of pattern.properties) {
          if (entry.type === 'RestElement') {
            bind(entry, value, scope);
            continue;
          }
          const name = staticPropName(entry.key, entry.computed);
          if (name !== undefined) patterns.push({ key: entry.key, subject: name, value });
          bind(entry.value, () => property(read(value), name), scope);
        }
    }
  };

  const importValue = (source: string, name: string): Value => {
    const value = { source, name };
    return () => value;
  };
  const candidate = (subject: string, start: number, from: ValueOrigin | null) => {
    if (!from) return;
    const adds =
      from.source === null ? subject === 'stylesheet' : from.name === subject && STYLESHEET_FUNCTIONS.has(subject);
    if (adds || (subject === 'addStylesheet' && from.source !== null && from.name !== '*'))
      uses.push({ subject, start, from });
  };

  const visit = (node: any, scope: Scope, parent: any): void => {
    if (!node || typeof node.type !== 'string') return;
    if (node.importKind === 'type' || node.exportKind === 'type') return;
    let inner = scope;
    if (opensScope(node)) {
      inner = { names: new Map(), parent: scope, isFunction: isFunction(node) || node.type === 'Program' };
      if (isFunction(node)) {
        if (node.id) (node.type === 'FunctionDeclaration' ? scope : inner).names.set(node.id.name, nothing);
        // `import(…).then((module) => …)`: the module is the callback's parameter.
        const then = parent?.type === 'CallExpression' && parent.arguments[0] === node && unwrapExpr(parent.callee);
        const module = then && staticPropName(then.property, then.computed) === 'then' ? then.object : null;
        (node.params?.items ?? node.params ?? []).forEach((param: any, i: number) =>
          bind(param, module && i === 0 ? () => origin(module, scope) : nothing, inner),
        );
      }
    }
    switch (node.type) {
      case 'ImportDeclaration':
        for (const { type, imported, local, importKind, start } of node.specifiers) {
          if (importKind === 'type') continue;
          const name =
            type === 'ImportNamespaceSpecifier' ? '*' : type === 'ImportSpecifier' ? nameOf(imported) : 'default';
          scope.names.set(local.name, importValue(node.source.value, name));
          candidate(name, start, { source: node.source.value, name });
        }
        return;
      case 'ExportAllDeclaration':
        if (node.exported) exports.set(nameOf(node.exported), { source: node.source.value, name: '*' });
        else stars.push(node.source.value);
        return;
      case 'ExportDefaultDeclaration':
        exported.push({ name: 'default', value: () => origin(node.declaration, scope) });
        break;
      case 'ExportNamedDeclaration':
        for (const { local, exported: as, start } of node.specifiers) {
          const name = nameOf(local);
          if (node.source) {
            exports.set(nameOf(as), { source: node.source.value, name });
            candidate(name, start, { source: node.source.value, name });
          } else exported.push({ name: nameOf(as), value: () => origin(local, scope) });
        }
        for (const { id } of node.declaration?.declarations ?? [])
          if (id.type === 'Identifier') exported.push({ name: id.name, value: () => origin(id, scope) });
        break;
      case 'VariableDeclaration': {
        let target = scope;
        while (node.kind === 'var' && !target.isFunction && target.parent) target = target.parent;
        for (const { id, init } of node.declarations) bind(id, init ? () => origin(init, scope) : nothing, target);
        break;
      }
      case 'ClassDeclaration':
        if (node.id) scope.names.set(node.id.name, nothing);
        break;
      case 'CatchClause':
        bind(node.param, nothing, inner);
        break;
      case 'AssignmentExpression':
        assignments.push(() => {
          if (node.left.type === 'Identifier') {
            for (let at: Scope | null = scope; at; at = at.parent) {
              const before = at.names.get(node.left.name);
              if (!before) continue;
              at.names.set(node.left.name, () => read(before) ?? origin(node.right, scope));
              break;
            }
          } else if (node.left.type === 'ObjectPattern')
            // Its names are declared elsewhere: only what it takes out counts.
            bind(node.left, () => origin(node.right, scope), { names: new Map(), parent: null, isFunction: false });
        });
        break;
      case 'MemberExpression':
        members.push({ node, scope });
    }
    for (const key in node) {
      const child = node[key];
      if (Array.isArray(child)) for (const item of child) visit(item, inner, node);
      else if (child && typeof child === 'object') visit(child, inner, node);
    }
  };
  const assignments: (() => void)[] = [];
  visit(program, { names: new Map(), parent: null, isFunction: true }, null);

  // Every name is known now: a function may use one that is declared below it.
  for (const assign of assignments) assign();
  for (const { node, scope } of members) {
    const subject = staticPropName(node.property, node.computed);
    if (subject === undefined) continue;
    const object = origin(node.object, scope);
    candidate(subject, node.property.start, STYLESHEET_FUNCTIONS.has(subject) ? property(object, subject) : object);
  }
  for (const { key, subject, value } of patterns) {
    const object = read(value);
    candidate(subject, key.start, STYLESHEET_FUNCTIONS.has(subject) ? property(object, subject) : object);
  }
  for (const { name, value } of exported) exports.set(name, read(value));
  return { uses, exports, stars };
}

/** The name of a module's export, which may be a string. */
const nameOf = (node: any): string => node.name ?? node.value;
